const { execFile } = require('node:child_process');
const path = require('node:path');

const PROTECTED_NAMES = new Set([
  'kernel_task',
  'launchd',
  'WindowServer',
  'loginwindow',
  'TouchBarServer',
  'ControlStrip',
  'Dock',
  'Finder',
  'mds',
  'mds_stores',
  'logd',
  'configd',
  'UserEventAgent',
  'coreaudiod',
  'bluetoothd',
  'airportd',
  'distnoted',
  'cfprefsd',
  'notifyd',
  'securityd',
  'trustd',
  'syspolicyd',
  'nova-handler',
  'nova-bar',
  'MOUSE FIX',
]);

const ALLOWED_SIGNALS = new Set(['SIGTERM', 'SIGKILL']);

function extractProcessName(command) {
  const trimmed = command.trim();
  const appMatch = trimmed.match(/\/([^/]+)\.app\/Contents\/MacOS\/([^/]+)$/);
  if (appMatch) {
    return appMatch[2] || appMatch[1];
  }
  return path.basename(trimmed) || trimmed;
}

function isProtectedProcess(proc, options = {}) {
  const selfPids = options.selfPids || [];
  if (!proc || !Number.isInteger(proc.pid) || proc.pid <= 100) {
    return true;
  }
  if (selfPids.includes(proc.pid)) {
    return true;
  }
  if (proc.name && PROTECTED_NAMES.has(proc.name)) {
    return true;
  }
  return false;
}

function parsePsOutput(stdout, options = {}) {
  if (!stdout) return [];
  const lines = stdout.split(/\r?\n/);
  const results = [];

  for (const line of lines) {
    const match = line.match(/^\s*(\d+)\s+([\d.,]+)\s+(\d+)\s+(\S+)\s+(.+)$/);
    if (!match) continue;

    const pid = Number.parseInt(match[1], 10);
    const cpu = Number.parseFloat(match[2].replace(',', '.'));
    const rssKiB = Number.parseInt(match[3], 10);
    const user = match[4];
    const command = match[5].trim();
    const name = extractProcessName(command);
    const memBytes = rssKiB * 1024;
    const memMB = memBytes / (1024 * 1024);

    const row = {
      pid,
      name,
      command,
      user,
      cpu: Number.isFinite(cpu) ? cpu : 0,
      memBytes,
      memMB,
      protected: false,
    };
    row.protected = isProtectedProcess(row, options);
    results.push(row);
  }

  return results;
}

function execPs(args) {
  return new Promise((resolve, reject) => {
    execFile('/bin/ps', args, { maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err);
      resolve(stdout);
    });
  });
}

async function getTopProcesses(sortBy = 'cpu', limit = 25, options = {}) {
  const stdout = await execPs(['-axo', 'pid,pcpu,rss,user,comm']);
  const rows = parsePsOutput(stdout, options);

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
    const stdout = await execPs(['-p', String(pid), '-o', 'pid,pcpu,rss,user,comm']);
    const rows = parsePsOutput(stdout, options);
    return rows[0] || null;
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
  if (pid <= 100 || selfPids.includes(pid)) {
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
    process.kill(pid, signal);
    return { ok: true, pid, signal };
  } catch (err) {
    if (err.code === 'EPERM') {
      return {
        ok: false,
        code: 'EPERM',
        error: 'Permisos insuficientes para cerrar este proceso.',
      };
    }
    if (err.code === 'ESRCH') {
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
  parsePsOutput,
  getTopProcesses,
  killProcessSafe,
  formatBytesPerSec,
  formatBytes,
};
