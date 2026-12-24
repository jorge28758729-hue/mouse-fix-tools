const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const {
  PROTECTED_NAMES,
  isProtectedProcess,
  parseTasklistCsv,
  getTopProcesses,
  killProcessSafe,
  formatBytesPerSec,
  formatBytes,
} = require('../lib/process-manager');

const SAMPLE_TASKLIST = [
  '"System Idle Process","0","Services","0","8 KB"',
  '"System","4","Services","0","96 KB"',
  '"csrss.exe","540","Services","0","5.400 KB"',
  '"explorer.exe","3120","Console","1","120.000 KB"',
  '"chrome.exe","4560","Console","1","307.200 KB"',
  '"Spotify.exe","6780","Console","1","102,400 KB"',
  '"electron.exe","8888","Console","1","85.000 KB"',
].join('\r\n');

test('parseTasklistCsv parses Windows tasklist CSV rows across locales and computes memBytes/protected', () => {
  const rows = parseTasklistCsv(SAMPLE_TASKLIST, { selfPids: [8888] });
  assert.equal(rows.length, 7);

  const systemProc = rows.find((r) => r.pid === 4);
  assert.equal(systemProc.name, 'System');
  assert.equal(systemProc.protected, true);

  const csrss = rows.find((r) => r.pid === 540);
  assert.equal(csrss.protected, true);

  const chrome = rows.find((r) => r.pid === 4560);
  assert.equal(chrome.name, 'chrome.exe');
  assert.equal(chrome.memBytes, 307200 * 1024);
  assert.equal(Math.round(chrome.memMB), 300);
  assert.equal(chrome.protected, false);

  const spotify = rows.find((r) => r.pid === 6780);
  assert.equal(spotify.memBytes, 102400 * 1024);
  assert.equal(spotify.protected, false);

  const electron = rows.find((r) => r.pid === 8888);
  assert.equal(electron.protected, true);
});

test('isProtectedProcess protects pid <= 4, critical Windows processes, and self PIDs', () => {
  assert.ok(PROTECTED_NAMES.has('csrss.exe'));
  assert.ok(PROTECTED_NAMES.has('explorer.exe'));
  assert.equal(isProtectedProcess({ pid: 4, name: 'System' }), true);
  assert.equal(isProtectedProcess({ pid: 540, name: 'CSRSS.EXE' }), true);
  assert.equal(isProtectedProcess({ pid: 700, name: 'dwm.exe' }), true);
  assert.equal(isProtectedProcess({ pid: 8888, name: 'custom.exe' }, { selfPids: [8888] }), true);
  assert.equal(isProtectedProcess({ pid: 8889, name: 'chrome.exe' }, { selfPids: [8888] }), false);
});

test('killProcessSafe validates pid, signal, and blocks protected processes', async () => {
  const badPid = await killProcessSafe('abc', 'SIGTERM');
  assert.equal(badPid.ok, false);
  assert.equal(badPid.code, 'INVALID_PID');

  const lowPid = await killProcessSafe(4, 'SIGTERM');
  assert.equal(lowPid.ok, false);
  assert.equal(lowPid.code, 'PROTECTED');

  const badSig = await killProcessSafe(99999, 'SIGHUP');
  assert.equal(badSig.ok, false);
  assert.equal(badSig.code, 'INVALID_SIGNAL');

  const selfKill = await killProcessSafe(process.pid, 'SIGTERM', { selfPids: [process.pid] });
  assert.equal(selfKill.ok, false);
  assert.equal(selfKill.code, 'PROTECTED');

  const protectedDaemon = await killProcessSafe(999998, 'SIGTERM', {
    lookupProcess: async () => ({ pid: 999998, name: 'csrss.exe', protected: true }),
  });
  assert.equal(protectedDaemon.ok, false);
  assert.equal(protectedDaemon.code, 'PROTECTED');
});

test('getTopProcesses returns live Windows processes sorted by ram or cpu', async () => {
  const byRam = await getTopProcesses('ram', 10);
  assert.ok(byRam.length > 0 && byRam.length <= 10);
  for (let i = 1; i < byRam.length; i++) {
    assert.ok(byRam[i - 1].memBytes >= byRam[i].memBytes);
  }
});

test('killProcessSafe terminates a spawned harmless node sleep process cleanly', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
  assert.ok(child.pid > 4);

  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });

  const res = await killProcessSafe(child.pid, 'SIGKILL', { selfPids: [process.pid] });
  assert.equal(res.ok, true);

  await exitPromise;
});

test('formatBytesPerSec and formatBytes produce clean compact strings', () => {
  assert.equal(formatBytesPerSec(0), '0 B/s');
  assert.equal(formatBytesPerSec(1536), '1.5 KB/s');
  assert.equal(formatBytesPerSec(12.4 * 1024 * 1024), '12.4 MB/s');
  assert.equal(formatBytes(512 * 1024 * 1024), '512 MB');
  assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024), '2.50 GB');
});
