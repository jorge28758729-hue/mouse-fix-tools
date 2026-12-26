const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizePingTarget,
  isValidPingTarget,
  parseWindowsPingOutput,
  parseTracerouteLine,
  buildDiagnosis,
  computePingAlert,
  createPingMonitor,
  createPingManager,
} = require('../lib/ping-monitor');

test('isValidPingTarget accepts valid IPs and hostnames and rejects shell metacharacters', () => {
  assert.equal(normalizePingTarget('https://www.google.com/search'), 'www.google.com');
  assert.equal(isValidPingTarget('8.8.8.8'), true);
  assert.equal(isValidPingTarget('www.google.com'), true);
  assert.equal(isValidPingTarget('https://www.google.com/'), true);
  assert.equal(isValidPingTarget('192.168.1.1'), true);
  assert.equal(isValidPingTarget('8.8.8.8 & calc'), false);
  assert.equal(isValidPingTarget(''), false);
});

test('parseWindowsPingOutput parses Spanish and English ping.exe replies and timeouts', () => {
  const esOk = 'Respuesta desde 8.8.8.8: bytes=32 tiempo=14ms TTL=117';
  assert.deepEqual(parseWindowsPingOutput(esOk), { ok: true, ms: 14 });

  const enLess1 = 'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128';
  assert.deepEqual(parseWindowsPingOutput(enLess1), { ok: true, ms: 1 });

  const timeout = 'Tiempo de espera agotado para esta solicitud.';
  assert.deepEqual(parseWindowsPingOutput(timeout), { ok: false, ms: null });
});

test('parseTracerouteLine parses macOS traceroute, silent hops, Windows tracert, and ignores headers', () => {
  assert.equal(parseTracerouteLine('traceroute to 8.8.8.8 (8.8.8.8), 20 hops max, 40 byte packets'), null);
  assert.deepEqual(parseTracerouteLine(' 1  192.168.31.1  6.554 ms'), {
    hop: 1,
    ip: '192.168.31.1',
    ms: 7,
    silent: false,
  });
  assert.deepEqual(parseTracerouteLine(' 3  *'), {
    hop: 3,
    ip: null,
    ms: null,
    silent: true,
  });
  assert.deepEqual(parseTracerouteLine('  2     5 ms     4 ms     5 ms  10.0.0.1'), {
    hop: 2,
    ip: '10.0.0.1',
    ms: 5,
    silent: false,
  });
  assert.deepEqual(parseTracerouteLine('  4     *        *        *     Request timed out.'), {
    hop: 4,
    ip: null,
    ms: null,
    silent: true,
  });
});

test('createPingMonitor computes min, max, avg, jitter, lossPct, history, and hop stats', () => {
  const mon = createPingMonitor();
  mon.recordSample({ ok: true, ms: 10 }, 1000);
  mon.recordSample({ ok: true, ms: 20 }, 2000);
  mon.recordSample({ ok: false, ms: null }, 3000);
  mon.recordSample({ ok: true, ms: 30 }, 4000);

  mon.upsertHopFromTrace({ hop: 1, ip: '192.168.1.1', ms: 4, silent: false });
  mon.recordHopSample(1, { ok: true, ms: 6 });
  mon.recordHopSample(1, { ok: false, ms: null });

  const s = mon.getState();
  assert.equal(s.sent, 4);
  assert.equal(s.received, 3);
  assert.equal(s.lost, 1);
  assert.equal(s.lossPct, 25);
  assert.equal(s.minMs, 10);
  assert.equal(s.maxMs, 30);
  assert.equal(s.avgMs, 20);
  assert.equal(s.jitterMs, 10);
  assert.equal(s.lastMs, 30);
  assert.equal(s.history.length, 4);

  assert.equal(s.hops.length, 1);
  assert.equal(s.hops[0].sent, 3);
  assert.equal(s.hops[0].lost, 1);
  assert.equal(s.hops[0].lossPct, 33.3);
  assert.equal(s.hops[0].avgMs, 5);
});

test('buildDiagnosis produces accurate real-time diagnostics across scenarios', () => {
  // Healthy
  const okDiag = buildDiagnosis({
    sent: 5,
    received: 5,
    lossPct: 0,
    avgMs: 22,
    lastMs: 20,
    jitterMs: 3,
    resolvedIp: '8.8.8.8',
    hops: [
      { hop: 1, ip: '192.168.1.1', silent: false, sent: 5, lossPct: 0, avgMs: 3 },
      { hop: 2, ip: '8.8.8.8', silent: false, sent: 5, lossPct: 0, avgMs: 22 },
    ],
  });
  assert.equal(okDiag.level, 'ok');
  assert.match(okDiag.title, /saludable/i);

  // Intermediate ICMP rate-limit without destination loss
  const icmpDiag = buildDiagnosis({
    sent: 5,
    received: 5,
    lossPct: 0,
    avgMs: 24,
    lastMs: 24,
    jitterMs: 2,
    resolvedIp: '8.8.8.8',
    hops: [
      { hop: 1, ip: '192.168.1.1', silent: false, sent: 5, lossPct: 0, avgMs: 3 },
      { hop: 2, ip: null, silent: true, sent: 0, lossPct: 0, avgMs: null },
      { hop: 3, ip: '8.8.8.8', silent: false, sent: 5, lossPct: 0, avgMs: 24 },
    ],
  });
  assert.equal(icmpDiag.level, 'ok');
  assert.match(icmpDiag.title, /ICMP/i);

  // Local router loss (hop 1)
  const localLoss = buildDiagnosis({
    sent: 5,
    received: 3,
    lossPct: 40,
    avgMs: 25,
    lastMs: 25,
    jitterMs: 5,
    resolvedIp: '8.8.8.8',
    hops: [
      { hop: 1, ip: '192.168.1.1', silent: false, sent: 5, lossPct: 40, avgMs: 4 },
      { hop: 2, ip: '8.8.8.8', silent: false, sent: 5, lossPct: 40, avgMs: 25 },
    ],
  });
  assert.equal(localLoss.level, 'error');
  assert.match(localLoss.title, /Salto #1/i);

  // High latency jump
  const highLat = buildDiagnosis({
    sent: 4,
    received: 4,
    lossPct: 0,
    avgMs: 180,
    lastMs: 185,
    jitterMs: 8,
    resolvedIp: '8.8.8.8',
    hops: [
      { hop: 1, ip: '192.168.1.1', silent: false, sent: 4, lossPct: 0, avgMs: 4 },
      { hop: 2, ip: '200.1.1.1', silent: false, sent: 4, lossPct: 0, avgMs: 175 },
    ],
  });
  assert.equal(highLat.level, 'warn');
  assert.match(highLat.detail, /#2 \(200\.1\.1\.1\)/);

  // DNS error
  const dnsErr = buildDiagnosis({ dnsError: 'No se pudo resolver', sent: 0, hops: [] });
  assert.equal(dnsErr.level, 'error');
  assert.match(dnsErr.title, /DNS/i);
});

test('computePingAlert flags packet loss, timeouts, and DNS errors', () => {
  assert.deepEqual(computePingAlert({ sent: 4, received: 4, lost: 0, lastMs: 15 }), {
    hasAlert: false,
    alertReason: null,
  });
  assert.deepEqual(computePingAlert({ dnsError: 'No se pudo resolver', sent: 0 }), {
    hasAlert: true,
    alertReason: 'Error DNS',
  });
  assert.deepEqual(computePingAlert({ sent: 3, received: 0, lost: 3, lossPct: 100, lastMs: null }), {
    hasAlert: true,
    alertReason: 'Sin respuesta',
  });
  assert.deepEqual(computePingAlert({ sent: 4, received: 3, lost: 1, lossPct: 25, lastMs: 18 }), {
    hasAlert: true,
    alertReason: 'Pérdida 25%',
  });
});

test('createPingManager manages multiple concurrent targets, selection, stop, and remove', () => {
  const mgr = createPingManager({ maxTargets: 3 });
  const r1 = mgr.start('8.8.8.8');
  const r2 = mgr.start('1.1.1.1');
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);

  let s = mgr.getState();
  assert.equal(s.items.length, 2);
  assert.equal(s.activeCount, 2);
  assert.equal(s.selectedId, '1.1.1.1');

  mgr.select('8.8.8.8');
  assert.equal(mgr.getState().selectedId, '8.8.8.8');

  mgr.stop('8.8.8.8');
  s = mgr.getState();
  assert.equal(s.activeCount, 1);
  assert.equal(s.items.find((i) => i.id === '8.8.8.8').active, false);

  mgr.remove('8.8.8.8');
  s = mgr.getState();
  assert.equal(s.items.length, 1);
  assert.equal(s.selectedId, '1.1.1.1');

  mgr.stopAll();
  assert.equal(mgr.getState().active, false);
  assert.equal(mgr.getState().activeCount, 0);
});
