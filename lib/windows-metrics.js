const os = require('node:os');
const { execFile } = require('node:child_process');

function sumCpuTimes(cpus) {
  let idle = 0;
  let total = 0;
  for (const cpu of cpus || []) {
    const t = cpu.times || {};
    idle += t.idle || 0;
    total += (t.user || 0) + (t.nice || 0) + (t.sys || 0) + (t.irq || 0) + (t.idle || 0);
  }
  return { idle, total };
}

function computeCpuPercent(prevCpus, currCpus) {
  const a = sumCpuTimes(prevCpus);
  const b = sumCpuTimes(currCpus);
  const totalDelta = b.total - a.total;
  const idleDelta = b.idle - a.idle;
  if (totalDelta <= 0) return 0;
  const pct = ((totalDelta - idleDelta) / totalDelta) * 100;
  return Math.max(0, Math.min(100, Number(pct.toFixed(1))));
}

function parseNetworkStats(adapters, prevSample, nowMs, sessionTotals) {
  const list = Array.isArray(adapters) ? adapters : adapters ? [adapters] : [];
  if (list.length === 0) {
    return {
      iface: 'N/A',
      rx: 0,
      tx: 0,
      downBps: 0,
      upBps: 0,
      totalDownBytes: sessionTotals.rx,
      totalUpBytes: sessionTotals.tx,
    };
  }

  let chosen = list[0];
  let maxSum = -1;
  for (const ad of list) {
    const sum = (Number(ad.ReceivedBytes) || 0) + (Number(ad.SentBytes) || 0);
    if (sum > maxSum) {
      maxSum = sum;
      chosen = ad;
    }
  }

  const iface = String(chosen.Name || 'Network');
  const rx = Number(chosen.ReceivedBytes) || 0;
  const tx = Number(chosen.SentBytes) || 0;
  let downBps = 0;
  let upBps = 0;
  let totalDownBytes = sessionTotals.rx;
  let totalUpBytes = sessionTotals.tx;

  if (prevSample && prevSample.iface === iface && nowMs > prevSample.ts) {
    const dtSec = (nowMs - prevSample.ts) / 1000;
    const dRx = Math.max(0, rx - prevSample.rx);
    const dTx = Math.max(0, tx - prevSample.tx);
    downBps = Math.round(dRx / dtSec);
    upBps = Math.round(dTx / dtSec);
    totalDownBytes += dRx;
    totalUpBytes += dTx;
  }

  return { iface, rx, tx, downBps, upBps, totalDownBytes, totalUpBytes };
}

function parseNetstatE(output) {
  const lines = String(output || '').split(/\r?\n/);
  for (const raw of lines) {
    const m = raw.trim().match(/^Bytes\s+(\d+)\s+(\d+)$/i);
    if (m) {
      return { rx: Number(m[1]) || 0, tx: Number(m[2]) || 0 };
    }
  }
  return null;
}

function pollNetstatE() {
  return new Promise((resolve, reject) => {
    execFile('netstat', ['-e'], { windowsHide: true, timeout: 1500 }, (err, stdout) => {
      if (err) return reject(err);
      const parsed = parseNetstatE(stdout);
      if (!parsed) return reject(new Error('netstat -e parse error'));
      resolve(parsed);
    });
  });
}

function pollWindowsHardware() {
  const script = [
    '$net = Get-NetAdapterStatistics | Select-Object Name,ReceivedBytes,SentBytes;',
    '$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus;',
    '$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID=\'C:\'" -ErrorAction SilentlyContinue | Select-Object FreeSpace,Size;',
    '@{ net = @($net); bat = $bat; disk = $disk } | ConvertTo-Json -Compress -Depth 3',
  ].join(' ');

  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { maxBuffer: 1024 * 1024, timeout: 4000 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          resolve(JSON.parse(stdout || '{}'));
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

function createMetricsCollector(options = {}) {
  let prevCpus = os.cpus();
  let prevNet = null;
  const sessionTotals = { rx: 0, tx: 0 };
  let lastHwPoll = 0;
  let hwPending = null;
  let cachedHw = {
    iface: 'Wi-Fi',
    downBps: 0,
    upBps: 0,
    totalDownBytes: 0,
    totalUpBytes: 0,
    batteryPct: null,
    batteryCharging: false,
    batteryPluggedIn: true,
    batteryHealthPct: null,
    batteryCycleCount: null,
    batteryAdapterName: 'AC Adapter',
    batteryAdapterWatts: null,
    diskTotalBytes: 0,
    diskUsedBytes: 0,
    diskFreeBytes: 0,
    diskPct: 0,
  };

  let netMonitorEnabled = Boolean(options.netMonitorEnabled);

  function setNetMonitorEnabled(enabled) {
    netMonitorEnabled = Boolean(enabled);
    if (!netMonitorEnabled) {
      prevNet = null;
      cachedHw.downBps = 0;
      cachedHw.upBps = 0;
    }
    return netMonitorEnabled;
  }

  function isNetMonitorEnabled() {
    return netMonitorEnabled;
  }

  async function refreshNetFast() {
    if (options.skipExternalPoll || !netMonitorEnabled) return;
    try {
      const sample = await pollNetstatE();
      const now = Date.now();
      if (prevNet && now > prevNet.ts) {
        const dtSec = (now - prevNet.ts) / 1000;
        const dRx = Math.max(0, sample.rx - prevNet.rx);
        const dTx = Math.max(0, sample.tx - prevNet.tx);
        cachedHw.downBps = Math.round(dRx / dtSec);
        cachedHw.upBps = Math.round(dTx / dtSec);
        sessionTotals.rx += dRx;
        sessionTotals.tx += dTx;
        cachedHw.totalDownBytes = sessionTotals.rx;
        cachedHw.totalUpBytes = sessionTotals.tx;
      }
      prevNet = { rx: sample.rx, tx: sample.tx, ts: now };
    } catch {
      // Fallback handled by hardware poll
    }
  }

  async function refreshHardware() {
    if (options.skipExternalPoll || hwPending) return;
    hwPending = pollWindowsHardware()
      .then((data) => {
        const list = Array.isArray(data.net) ? data.net : data.net ? [data.net] : [];
        if (list.length > 0) {
          let chosen = list[0];
          let maxSum = -1;
          for (const ad of list) {
            const sum = (Number(ad.ReceivedBytes) || 0) + (Number(ad.SentBytes) || 0);
            if (sum > maxSum) {
              maxSum = sum;
              chosen = ad;
            }
          }
          if (chosen?.Name) cachedHw.iface = String(chosen.Name);
        }

        if (data.bat) {
          const pct = Number(data.bat.EstimatedChargeRemaining);
          const status = Number(data.bat.BatteryStatus);
          cachedHw.batteryPct = Number.isFinite(pct) ? pct : null;
          // BatteryStatus: 2 = AC, 6 = Charging, 7/8/9 = Charging states
          cachedHw.batteryPluggedIn = status === 2 || status >= 6;
          cachedHw.batteryCharging = status >= 6 || (status === 2 && pct < 100);
        }

        if (data.disk && Number(data.disk.Size) > 0) {
          const total = Number(data.disk.Size);
          const free = Number(data.disk.FreeSpace) || 0;
          const used = Math.max(0, total - free);
          cachedHw.diskTotalBytes = total;
          cachedHw.diskFreeBytes = free;
          cachedHw.diskUsedBytes = used;
          cachedHw.diskPct = Number(((used / total) * 100).toFixed(1));
        }

        lastHwPoll = Date.now();
      })
      .catch(() => {})
      .finally(() => {
        hwPending = null;
      });
    await hwPending;
  }

  async function collect() {
    const currCpus = os.cpus();
    const cpuPct = computeCpuPercent(prevCpus, currCpus);
    prevCpus = currCpus;

    const ramTotalBytes = os.totalmem();
    const ramFreeBytes = os.freemem();
    const ramUsedBytes = Math.max(0, ramTotalBytes - ramFreeBytes);
    const ramPct = ramTotalBytes > 0 ? Number(((ramUsedBytes / ramTotalBytes) * 100).toFixed(1)) : 0;

    if (!options.skipExternalPoll) {
      if (netMonitorEnabled) {
        await refreshNetFast();
      }
      if (Date.now() - lastHwPoll >= 15000) {
        if (lastHwPoll === 0) {
          await refreshHardware();
        } else {
          refreshHardware();
        }
      }
    }

    return {
      cpuPct,
      ramPct,
      ramTotalBytes,
      ramUsedBytes,
      netMonitorEnabled,
      ...cachedHw,
    };
  }

  return { collect, setNetMonitorEnabled, isNetMonitorEnabled };
}

module.exports = {
  computeCpuPercent,
  parseNetworkStats,
  parseNetstatE,
  createMetricsCollector,
};
