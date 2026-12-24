const { execFile } = require('node:child_process');
const os = require('node:os');

const PROTECTED_NAMES = new Set([
  'system',
  'system idle process',
  'registry',
  'memory compression',
  'smss.exe',
  'csrss.exe',
  'wininit.exe',
  'services.exe',
  'lsass.exe',
  'lsm.exe',
  'svchost.exe',
  'fontdrvhost.exe',
  'winlogon.exe',
  'dwm.exe',
  'explorer.exe',
  'audiodg.exe',
  'spoolsv.exe',
  'sihost.exe',
  'taskhostw.exe',
  'ctfmon.exe',
  'runtimebroker.exe',
  'securityhealthservice.exe',
  'psanhost.exe',
  'psuasvc.exe',
  'electron.exe',
  'mouse fix.exe',
  'powershell.exe',
]);

const ALLOWED_SIGNALS = new Set(['SIGTERM', 'SIGKILL']);

// Track previous CPU time samples per PID to compute CPU %
const prevCpuSamples = new Map();
let prevSampleTimeMs = 0;

function isProtectedProcess(proc, options = {}) {
  const selfPids = options.selfPids || [];
  if (!proc || !Number.isInteger(proc.pid) || proc.pid <= 4) {
    return true;
  }
  if (selfPids.includes(proc.pid)) {
    return true;
  }
  if (proc.name && PROTECTED_NAMES.has(String(proc.name).toLowerCase())) {
    return true;
  }
  return false;
}

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

function parseTasklistCsv(stdout, options = {}) {
  if (!stdout) return [];
  const lines = stdout.split(/\r?\n/);
  const results = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = parseCsvLine(line);
    if (cols.length < 5) continue;

    const name = cols[0].trim();
    const pid = Number.parseInt(cols[1].trim(), 10);
    if (!Number.isInteger(pid) || pid < 0) continue;

    const session = cols[2].trim();
    const memDigits = cols[4].replace(/[^\d]/g, '');
    const rssKiB = Number.parseInt(memDigits || '0', 10);
    const memBytes = rssKiB * 1024;
    const memMB = memBytes / (1024 * 1024);

    const row = {
      pid,
      name,
      command: name,
      user: session || 'Windows',
      cpu: 0,
      memBytes,
      memMB,
      protected: false,
    };
    row.protected = isProtectedProcess(row, options);
    results.push(row);
  }

  return results;
}

function execPowerShellProcesses() {
  const script =
    'Get-Process | Select-Object Id,ProcessName,@{N="WS";E={$_.WorkingSet64}},@{N="CPU";E={if($_.CPU){[double]$_.CPU}else{0}}} | ConvertTo-Json -Compress';
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { maxBuffer: 8 * 1024 * 1024, timeout: 4000 },
      (err, stdout) => {
        if (err) return reject(err);
        resolve(stdout);
      }
    );
  });
}

function execTasklist(args = ['/FO', 'CSV', '/NH']) {
  return new Promise((resolve, reject) => {
    execFile('tasklist.exe', args, { maxBuffer: 4 * 1024 * 1024, timeout: 4000 }, (err, stdout) => {
      if (err) return reject(err);
      resolve(stdout);
    });
  });
}

async function getTopProcesses(sortBy = 'cpu', limit = 25, options = {}) {
  let rows = [];
  const now = Date.now();
  const numCpus = Math.max(1, os.cpus().length);

  try {
    const stdout = await execPowerShellProcesses();
    const parsed = JSON.parse(stdout || '[]');
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const dtSec = prevSampleTimeMs > 0 ? Math.max(0.2, (now - prevSampleTimeMs) / 1000) : 0;
    const nextSamples = new Map();

    for (const item of list) {
      const pid = Number(item.Id);
      if (!Number.isInteger(pid) || pid < 0) continue;
      const rawName = String(item.ProcessName || 'unknown');
      const name = pid <= 4 ? rawName : `${rawName}.exe`;
      const memBytes = Number(item.WS) || 0;
      const cpuTotalSec = Number(item.CPU) || 0;
      nextSamples.set(pid, cpuTotalSec);

      let cpuPct = 0;
      if (dtSec > 0 && prevCpuSamples.has(pid)) {
        const deltaCpu = Math.max(0, cpuTotalSec - prevCpuSamples.get(pid));
        cpuPct = Math.min(100, (deltaCpu / (dtSec * numCpus)) * 100);
      }

      const row = {
        pid,
        name,
        command: name,
        user: 'Windows',
        cpu: Number(cpuPct.toFixed(1)),
        memBytes,
        memMB: memBytes / (1024 * 1024),
        protected: false,
      };
      row.protected = isProtectedProcess(row, options);
      rows.push(row);
    }

    prevCpuSamples.clear();
    for (const [k, v] of nextSamples.entries()) {
      prevCpuSamples.set(k, v);
    }
    prevSampleTimeMs = now;
  } catch {
    const stdout = await execTasklist();
    rows = parseTasklistCsv(stdout, options);
  }

  rows.sort((a, b) => {
    if (sortBy === 'ram') {
      return b.memBytes - a.memBytes || b.cpu - a.cpu;
    }
    return b.cpu - a.cpu || b.memBytes - a.memBytes;
  });

  const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 25;
  return rows.slice(0, safeLimit);
}

async function defaultLookupProcess(pid, options = {}) {
  try {
    const stdout = await execTasklist(['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
    const rows = parseTasklistCsv(stdout, options);
    return rows.find((r) => r.pid === pid) || null;
  } catch {
    return null;
  }
}

async function killProcessSafe(pid, signal = 'SIGTERM', options = {}) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return { ok: false, code: 'INVALID_PID', error: 'PID inválido.' };
  }

  if (!ALLOWED_SIGNALS.has(signal)) {
    return { ok: false, code: 'INVALID_SIGNAL', error: 'Señal no permitida.' };
  }

  const selfPids = options.selfPids || [];
  if (pid <= 4 || selfPids.includes(pid)) {
    return {
      ok: false,
      code: 'PROTECTED',
      error: 'Este proceso crítico del sistema o de MOUSE FIX está protegido.',
    };
  }

  const lookup = options.lookupProcess || ((id) => defaultLookupProcess(id, options));
  const proc = await lookup(pid);
  if (!proc) {
    return { ok: false, code: 'ESRCH', error: 'El proceso ya cerró.' };
  }

  if (proc.protected || isProtectedProcess(proc, options)) {
    return {
      ok: false,
      code: 'PROTECTED',
      error: `${proc.name} es un proceso protegido del sistema.`,
    };
  }

  try {
    if (signal === 'SIGKILL') {
      await new Promise((resolve, reject) => {
        execFile('taskkill.exe', ['/PID', String(pid), '/F'], (err) => {
          if (err) return reject(err);
          resolve();
        });
      });
    } else {
      process.kill(pid, 'SIGTERM');
    }
    return { ok: true, pid, signal };
  } catch (err) {
    const msg = String(err.message || '');
    if (err.code === 'EPERM' || /access is denied|acceso denegado/i.test(msg)) {
      return {
        ok: false,
        code: 'EPERM',
        error: 'Permisos insuficientes para cerrar este proceso.',
      };
    }
    if (err.code === 'ESRCH' || /not found|no se encontr/i.test(msg)) {
      return { ok: false, code: 'ESRCH', error: 'El proceso ya no existe.' };
    }
    return {
      ok: false,
      code: err.code || 'KILL_FAILED',
      error: err.message || 'No se pudo terminar el proceso.',
    };
  }
}

function formatBytesPerSec(bps) {
  const val = Number.isFinite(bps) && bps > 0 ? bps : 0;
  if (val < 1024) return `${Math.round(val)} B/s`;
  const kb = val / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB/s`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB/s`;
}

function formatBytes(bytes) {
  const val = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (val < 1024) return `${Math.round(val)} B`;
  const kb = val / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

module.exports = {
  PROTECTED_NAMES,
  isProtectedProcess,
  parseTasklistCsv,
  getTopProcesses,
  killProcessSafe,
  formatBytesPerSec,
  formatBytes,
};
