const test = require('node:test');
const assert = require('node:assert/strict');

const {
  computeCpuPercent,
  parseNetworkStats,
  createMetricsCollector,
} = require('../lib/windows-metrics');

test('computeCpuPercent calculates CPU percentage from two os.cpus() snapshots', () => {
  const prev = [{ times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } }];
  const curr = [{ times: { user: 150, nice: 0, sys: 100, idle: 1050, irq: 0 } }];
  // total delta = 300, idle delta = 200 -> busy = 100/300 = 33.3%
  const pct = computeCpuPercent(prev, curr);
  assert.equal(Math.round(pct), 33);
});

test('parseNetworkStats picks active adapter with highest traffic and computes delta B/s', () => {
  const adapters = [
    { Name: 'Ethernet', ReceivedBytes: 0, SentBytes: 0 },
    { Name: 'Wi-Fi', ReceivedBytes: 2048000, SentBytes: 512000 },
  ];
  const prev = { iface: 'Wi-Fi', rx: 1024000, tx: 256000, ts: 1000 };
  const res = parseNetworkStats(adapters, prev, 2000, { rx: 0, tx: 0 });
  assert.equal(res.iface, 'Wi-Fi');
  assert.equal(res.downBps, 1024000);
  assert.equal(res.upBps, 256000);
  assert.equal(res.totalDownBytes, 1024000);
  assert.equal(res.totalUpBytes, 256000);
});

test('createMetricsCollector returns all fields expected by MonitorPopover', async () => {
  const collector = createMetricsCollector({ skipExternalPoll: true });
  const m = await collector.collect();
  assert.equal(typeof m.cpuPct, 'number');
  assert.equal(typeof m.ramPct, 'number');
  assert.ok(m.ramTotalBytes > 0);
  assert.ok(m.ramUsedBytes > 0);
  assert.equal(typeof m.downBps, 'number');
  assert.equal(typeof m.upBps, 'number');
  assert.equal(typeof m.diskPct, 'number');
});

test('parseNetstatE parses Spanish and English netstat -e Bytes row', () => {
  const { parseNetstatE } = require('../lib/windows-metrics');
  const out = `
Estadísticas de interfaz

                                 Recibidos        Enviados

Bytes                           1179415776       170434954
Paquetes de unidifusión            6400676         6010520
`;
  assert.deepEqual(parseNetstatE(out), { rx: 1179415776, tx: 170434954 });
  assert.equal(parseNetstatE('invalid'), null);
});
