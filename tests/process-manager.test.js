const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const {
  PROTECTED_NAMES,
  isProtectedProcess,
  parsePsOutput,
  getTopProcesses,
  killProcessSafe,
  formatBytesPerSec,
  formatBytes,
} = require('../lib/process-manager');

const SAMPLE_PS = [
  '  PID  %CPU    RSS USER             COMM',
  '    1   0.2  19744 root             /sbin/launchd',
  '  150  12.4 512000 _windowserver    /System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer',
  '  549   2.4  13584 root             /usr/libexec/TouchBarServer',
  ' 1234  45.8 307200 jorge            /Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ' 2345   3.1 102400 jorge            /Applications/Spotify.app/Contents/MacOS/Spotify',
  ' 3456   0.5   4096 jorge            /usr/local/bin/node',
  ' 4567   1.2  20480 jorge            /Applications/MOUSE FIX.app/Contents/Resources/nova-bar',
].join('\n');

test('parsePsOutput parses ps rows including paths with spaces and computes memBytes/protected', () => {
  const rows = parsePsOutput(SAMPLE_PS, { selfPids: [4567] });
  assert.equal(rows.length, 7);

  const launchd = rows.find((r) => r.pid === 1);
  assert.equal(launchd.name, 'launchd');
  assert.equal(launchd.protected, true);
  assert.equal(launchd.cpu, 0.2);

  const chrome = rows.find((r) => r.pid === 1234);
  assert.equal(chrome.name, 'Google Chrome');
  assert.equal(chrome.cpu, 45.8);
  assert.equal(chrome.memBytes, 307200 * 1024);
  assert.equal(Math.round(chrome.memMB), 300);
  assert.equal(chrome.user, 'jorge');
  assert.equal(chrome.protected, false);

  const novaBar = rows.find((r) => r.pid === 4567);
  assert.equal(novaBar.name, 'nova-bar');
  assert.equal(novaBar.protected, true);
});

test('parsePsOutput supports comma decimal separators from non-US locales', () => {
  const localeSample = [
    '  PID  %CPU    RSS USER             COMM',
    ' 5555  14,5   2048 jorge            /bin/sleep',
  ].join('\n');
  const rows = parsePsOutput(localeSample);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cpu, 14.5);
  assert.equal(rows[0].memBytes, 2048 * 1024);
});

test('isProtectedProcess protects pid <= 100, critical daemons, and self PIDs', () => {
  assert.ok(PROTECTED_NAMES.has('WindowServer'));
  assert.equal(isProtectedProcess({ pid: 42, name: 'custom-daemon' }), true);
  assert.equal(isProtectedProcess({ pid: 220, name: 'WindowServer' }), true);
  assert.equal(isProtectedProcess({ pid: 700, name: 'TouchBarServer' }), true);
  assert.equal(isProtectedProcess({ pid: 999, name: 'nova-handler' }), true);
  assert.equal(isProtectedProcess({ pid: 8888, name: 'node' }, { selfPids: [8888] }), true);
  assert.equal(isProtectedProcess({ pid: 8889, name: 'Google Chrome' }, { selfPids: [8888] }), false);
});

test('killProcessSafe validates pid, signal, and blocks protected processes', async () => {
  const badPid = await killProcessSafe('abc', 'SIGTERM');
  assert.equal(badPid.ok, false);
  assert.equal(badPid.code, 'INVALID_PID');

  const lowPid = await killProcessSafe(1, 'SIGTERM');
  assert.equal(lowPid.ok, false);
  assert.equal(lowPid.code, 'PROTECTED');

  const badSig = await killProcessSafe(99999, 'SIGHUP');
  assert.equal(badSig.ok, false);
  assert.equal(badSig.code, 'INVALID_SIGNAL');

  const selfKill = await killProcessSafe(process.pid, 'SIGTERM', { selfPids: [process.pid] });
  assert.equal(selfKill.ok, false);
  assert.equal(selfKill.code, 'PROTECTED');

  const protectedDaemon = await killProcessSafe(999998, 'SIGTERM', {
    lookupProcess: async () => ({ pid: 999998, name: 'WindowServer', protected: true }),
  });
  assert.equal(protectedDaemon.ok, false);
  assert.equal(protectedDaemon.code, 'PROTECTED');
});

test('getTopProcesses returns live processes sorted by cpu or ram', async () => {
  const byCpu = await getTopProcesses('cpu', 10);
  assert.ok(byCpu.length > 0 && byCpu.length <= 10);
  for (let i = 1; i < byCpu.length; i++) {
    assert.ok(byCpu[i - 1].cpu >= byCpu[i].cpu);
  }

  const byRam = await getTopProcesses('ram', 10);
  assert.ok(byRam.length > 0 && byRam.length <= 10);
  for (let i = 1; i < byRam.length; i++) {
    assert.ok(byRam[i - 1].memBytes >= byRam[i].memBytes);
  }
});

test('killProcessSafe terminates a spawned harmless sleep process cleanly', async () => {
  const child = spawn('/bin/sleep', ['30']);
  assert.ok(child.pid > 100);

  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });

  const res = await killProcessSafe(child.pid, 'SIGTERM', { selfPids: [process.pid] });
  assert.equal(res.ok, true);

  const exitInfo = await exitPromise;
  assert.equal(exitInfo.signal, 'SIGTERM');
});

test('formatBytesPerSec and formatBytes produce clean compact strings', () => {
  assert.equal(formatBytesPerSec(0), '0 B/s');
  assert.equal(formatBytesPerSec(1536), '1.5 KB/s');
  assert.equal(formatBytesPerSec(12.4 * 1024 * 1024), '12.4 MB/s');
  assert.equal(formatBytes(512 * 1024 * 1024), '512 MB');
  assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024), '2.50 GB');
});
