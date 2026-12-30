const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  SEVERITY_LABELS,
  normalizeZabbixUrl,
  parseKeywordFilter,
  matchesKeywordFilter,
  createZabbixService,
} = require('../lib/zabbix-service');

function startMockZabbixServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        handler(req, body, res);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('normalizeZabbixUrl normalizes base URLs, subpaths, and full endpoints', () => {
  assert.equal(normalizeZabbixUrl('http://192.168.1.50'), 'http://192.168.1.50/api_jsonrpc.php');
  assert.equal(normalizeZabbixUrl('http://192.168.1.50/'), 'http://192.168.1.50/api_jsonrpc.php');
  assert.equal(normalizeZabbixUrl('http://192.168.1.50/zabbix'), 'http://192.168.1.50/zabbix/api_jsonrpc.php');
  assert.equal(normalizeZabbixUrl('http://192.168.1.50/zabbix/'), 'http://192.168.1.50/zabbix/api_jsonrpc.php');
  assert.equal(
    normalizeZabbixUrl('https://zabbix.local/zabbix/api_jsonrpc.php'),
    'https://zabbix.local/zabbix/api_jsonrpc.php'
  );
  assert.equal(normalizeZabbixUrl('192.168.1.50/zabbix'), 'http://192.168.1.50/zabbix/api_jsonrpc.php');
  assert.equal(normalizeZabbixUrl(''), '');
});

test('SEVERITY_LABELS maps 0..5 in Spanish', () => {
  assert.equal(SEVERITY_LABELS[0], 'No clasificado');
  assert.equal(SEVERITY_LABELS[1], 'Información');
  assert.equal(SEVERITY_LABELS[2], 'Advertencia');
  assert.equal(SEVERITY_LABELS[3], 'Promedio');
  assert.equal(SEVERITY_LABELS[4], 'Alta');
  assert.equal(SEVERITY_LABELS[5], 'Desastre');
});

test('refresh authenticates with Bearer, enriches hosts via trigger.get, and computes alert summary', async (t) => {
  const seenAuthHeaders = [];
  const mock = await startMockZabbixServer((req, body, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (body.method === 'user.login') {
      assert.equal(body.params.username, 'admin');
      assert.equal(body.params.password, 'secret-pass');
      res.end(JSON.stringify({ jsonrpc: '2.0', result: 'tok-bearer-123', id: body.id }));
      return;
    }

    seenAuthHeaders.push(req.headers.authorization || null);
    assert.equal(req.headers.authorization, 'Bearer tok-bearer-123');

    if (body.method === 'problem.get') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          result: [
            {
              eventid: '101',
              objectid: '5001',
              clock: '1700000100',
              name: 'High CPU load',
              severity: '4',
              acknowledged: '0',
            },
            {
              eventid: '100',
              objectid: '5002',
              clock: '1700000000',
              name: 'Disk space low',
              severity: '2',
              acknowledged: '1',
            },
            {
              eventid: '99',
              objectid: '5003',
              clock: '1699999900',
              name: 'Service down',
              severity: '5',
              acknowledged: '0',
            },
          ],
          id: body.id,
        })
      );
      return;
    }

    if (body.method === 'trigger.get') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          result: [
            { triggerid: '5001', hosts: [{ host: 'srv-01', name: 'Web Server 01' }] },
            { triggerid: '5002', hosts: [{ host: 'db-01', name: '' }] },
          ],
          id: body.id,
        })
      );
      return;
    }

    res.statusCode = 400;
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { message: 'Unknown method' }, id: body.id }));
  });
  t.after(() => mock.close());

  const updates = [];
  const svc = createZabbixService({ onUpdate: (s) => updates.push(s) });
  svc.configure({
    enabled: true,
    url: `${mock.baseUrl}/zabbix`,
    username: 'admin',
    password: 'secret-pass',
    pollIntervalSec: 30,
  });

  const state = await svc.refresh();

  assert.equal(seenAuthHeaders.length, 2);
  assert.equal(updates.length, 1);
  assert.equal(state.enabled, true);
  assert.equal(state.configured, true);
  assert.equal(state.connected, true);
  assert.equal(state.lastError, null);
  assert.equal(typeof state.lastUpdated, 'number');
  assert.equal(state.totalProblems, 3);
  assert.equal(state.criticalCount, 2);
  assert.equal(state.hasAlert, true);

  assert.deepEqual(state.problems[0], {
    eventid: '101',
    name: 'High CPU load',
    host: 'Web Server 01',
    severity: 4,
    severityLabel: 'Alta',
    clock: 1700000100,
    acknowledged: false,
  });
  assert.equal(state.problems[1].host, 'db-01');
  assert.equal(state.problems[1].acknowledged, true);
  assert.equal(state.problems[2].host, '');
  assert.equal(state.problems[2].severityLabel, 'Desastre');

  // Sanitized getState() must never expose password or token
  const serialized = JSON.stringify(svc.getState());
  assert.equal('password' in svc.getState(), false);
  assert.equal('token' in svc.getState(), false);
  assert.equal(serialized.includes('secret-pass'), false);
  assert.equal(serialized.includes('tok-bearer-123'), false);
});

test('retries once with legacy auth param when server rejects Bearer header', async (t) => {
  let problemCalls = 0;
  const mock = await startMockZabbixServer((req, body, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (body.method === 'user.login') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: 'legacy-tok-999', id: body.id }));
      return;
    }
    if (body.method === 'problem.get') {
      problemCalls++;
      if (req.headers.authorization) {
        res.statusCode = 400;
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32602, message: 'Invalid params', data: 'Session terminated, re-login' },
            id: body.id,
          })
        );
        return;
      }
      assert.equal(body.auth, 'legacy-tok-999');
      res.end(JSON.stringify({ jsonrpc: '2.0', result: [], id: body.id }));
      return;
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', result: [], id: body.id }));
  });
  t.after(() => mock.close());

  const svc = createZabbixService();
  svc.configure({
    enabled: true,
    url: mock.baseUrl,
    username: 'monitor',
    password: 'pw',
  });

  const state = await svc.refresh();
  assert.equal(problemCalls, 2);
  assert.equal(state.connected, true);
  assert.equal(state.totalProblems, 0);
  assert.equal(state.criticalCount, 0);
  assert.equal(state.hasAlert, false);
});

test('handles invalid credentials gracefully without crashing', async (t) => {
  const mock = await startMockZabbixServer((req, body, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (body.method === 'user.login') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32602,
            message: 'Invalid params.',
            data: 'Incorrect user name or password or account is temporarily blocked.',
          },
          id: body.id,
        })
      );
      return;
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', result: [], id: body.id }));
  });
  t.after(() => mock.close());

  const svc = createZabbixService();
  svc.configure({
    enabled: true,
    url: mock.baseUrl,
    username: 'baduser',
    password: 'badpassword',
  });

  const state = await svc.refresh();
  assert.equal(state.connected, false);
  assert.match(state.lastError, /Incorrect user name or password/);

  const testResult = await svc.testConnection({ password: 'still-bad' });
  assert.equal(testResult.ok, false);
  assert.equal(testResult.totalProblems, 0);
  assert.match(testResult.error, /Incorrect user name or password/);
});

test('testConnection succeeds with configOverride without mutating saved state', async (t) => {
  const mock = await startMockZabbixServer((req, body, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (body.method === 'user.login') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: 'tok-test', id: body.id }));
      return;
    }
    if (body.method === 'problem.get') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          result: [{ eventid: '1', objectid: '2', clock: '1700000000', name: 'Ping', severity: '3', acknowledged: '0' }],
          id: body.id,
        })
      );
      return;
    }
    if (body.method === 'trigger.get') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: [], id: body.id }));
      return;
    }
  });
  t.after(() => mock.close());

  const svc = createZabbixService();
  const res = await svc.testConnection({
    url: mock.baseUrl,
    username: 'admin',
    password: 'pw',
  });

  assert.deepEqual(res, { ok: true, totalProblems: 1, error: null });
  assert.equal(svc.getState().configured, false);
  assert.equal(svc.getState().connected, false);
});

test('dismissProblem falls back to local hide when Zabbix rejects manual close', async (t) => {
  let activeList = [
    { eventid: '10', objectid: '100', clock: '1700000100', name: 'CPU high', severity: '4', acknowledged: '0' },
    { eventid: '11', objectid: '101', clock: '1700000050', name: 'Disk warn', severity: '2', acknowledged: '0' },
  ];
  const mock = await startMockZabbixServer((req, body, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (body.method === 'user.login') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: 'tok-d', id: body.id }));
      return;
    }
    if (body.method === 'problem.get') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: activeList, id: body.id }));
      return;
    }
    if (body.method === 'trigger.get') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: [], id: body.id }));
      return;
    }
    if (body.method === 'event.acknowledge') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32500, message: 'Cannot close problem' },
          id: body.id,
        })
      );
      return;
    }
  });
  t.after(() => mock.close());

  const svc = createZabbixService();
  svc.configure({ enabled: true, url: mock.baseUrl, username: 'admin', password: 'pw' });
  await svc.refresh();

  assert.equal(svc.getState().totalProblems, 2);
  assert.equal(svc.getState().dismissedCount, 0);

  let s = await svc.dismissProblem('10');
  assert.equal(s.totalProblems, 1);
  assert.equal(s.criticalCount, 0);
  assert.equal(s.dismissedCount, 1);
  assert.equal(s.hasAlert, true);
  assert.equal(s.problems[0].eventid, '11');

  s = await svc.dismissProblem('11');
  assert.equal(s.totalProblems, 0);
  assert.equal(s.dismissedCount, 2);
  assert.equal(s.hasAlert, false);

  s = svc.restoreDismissed();
  assert.equal(s.totalProblems, 2);
  assert.equal(s.dismissedCount, 0);
  assert.equal(s.hasAlert, true);

  // Dismiss '10', resolve it on server, then have it return later -> should re-alert
  await svc.dismissProblem('10');
  activeList = [activeList[1]];
  s = await svc.refresh();
  assert.equal(s.dismissedCount, 0);

  activeList = [
    { eventid: '10', objectid: '100', clock: '1700000200', name: 'CPU high', severity: '4', acknowledged: '0' },
    activeList[0],
  ];
  s = await svc.refresh();
  assert.equal(s.totalProblems, 2);
  assert.equal(s.dismissedCount, 0);
});

test('dismissProblem closes problem in Zabbix via event.acknowledge with action 1', async (t) => {
  const ackCalls = [];
  let activeList = [
    { eventid: '10', objectid: '100', clock: '1700000100', name: 'CPU high', severity: '4', acknowledged: '0' },
    { eventid: '11', objectid: '101', clock: '1700000050', name: 'Disk warn', severity: '2', acknowledged: '0' },
  ];
  const mock = await startMockZabbixServer((req, body, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (body.method === 'user.login') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: 'tok-ack', id: body.id }));
      return;
    }
    if (body.method === 'problem.get') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: activeList, id: body.id }));
      return;
    }
    if (body.method === 'trigger.get') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: [], id: body.id }));
      return;
    }
    if (body.method === 'event.acknowledge') {
      ackCalls.push(body.params);
      activeList = activeList.filter((p) => !body.params.eventids.includes(p.eventid));
      res.end(JSON.stringify({ jsonrpc: '2.0', result: { eventids: body.params.eventids }, id: body.id }));
      return;
    }
  });
  t.after(() => mock.close());

  const svc = createZabbixService();
  svc.configure({ enabled: true, url: mock.baseUrl, username: 'admin', password: 'pw' });
  await svc.refresh();

  const s = await svc.dismissProblem('10');
  assert.equal(ackCalls.length, 1);
  assert.deepEqual(ackCalls[0], { eventids: ['10'], action: 1 });
  assert.equal(s.totalProblems, 1);
  assert.equal(s.dismissedCount, 0);
  assert.equal(s.problems[0].eventid, '11');
});

test('parseKeywordFilter and matchesKeywordFilter match host or problem name case-insensitively', () => {
  assert.deepEqual(parseKeywordFilter(''), []);
  assert.deepEqual(parseKeywordFilter(' TV , flor , '), ['tv', 'flor']);

  const kws = parseKeywordFilter('TV, FLOR');
  assert.equal(matchesKeywordFilter({ host: 'Encoder-TV-01', name: 'Down' }, kws), true);
  assert.equal(matchesKeywordFilter({ host: 'Router-01', name: 'Enlace Flor caido' }, kws), true);
  assert.equal(matchesKeywordFilter({ host: 'DB-01', name: 'CPU high' }, kws), false);
  assert.equal(matchesKeywordFilter({ host: 'DB-01', name: 'CPU high' }, []), true);
});

test('createZabbixService filters problems by keywordFilter and updates immediately on configure', async (t) => {
  const mock = await startMockZabbixServer((req, body, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (body.method === 'user.login') {
      res.end(JSON.stringify({ jsonrpc: '2.0', result: 'tok-kw', id: body.id }));
      return;
    }
    if (body.method === 'problem.get') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          result: [
            { eventid: '1', objectid: '101', clock: '1700000100', name: 'Signal loss', severity: '4', acknowledged: '0' },
            { eventid: '2', objectid: '102', clock: '1700000101', name: 'FLOR link down', severity: '3', acknowledged: '0' },
            { eventid: '3', objectid: '103', clock: '1700000102', name: 'Disk full', severity: '2', acknowledged: '0' },
          ],
          id: body.id,
        })
      );
      return;
    }
    if (body.method === 'trigger.get') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          result: [
            { triggerid: '101', hosts: [{ host: 'TV-Headend', name: 'TV-Headend' }] },
            { triggerid: '102', hosts: [{ host: 'Core-SW', name: 'Core-SW' }] },
            { triggerid: '103', hosts: [{ host: 'Backup-Srv', name: 'Backup-Srv' }] },
          ],
          id: body.id,
        })
      );
      return;
    }
  });
  t.after(() => mock.close());

  const svc = createZabbixService();
  svc.configure({
    enabled: true,
    url: mock.baseUrl,
    username: 'admin',
    password: 'pw',
    keywordFilter: 'TV, FLOR',
  });

  let state = await svc.refresh();
  assert.equal(state.totalProblems, 2);
  assert.deepEqual(state.problems.map((p) => p.eventid), ['1', '2']);

  state = svc.configure({ keywordFilter: 'TV' });
  assert.equal(state.totalProblems, 1);
  assert.deepEqual(state.problems.map((p) => p.eventid), ['1']);

  state = svc.configure({ keywordFilter: '' });
  assert.equal(state.totalProblems, 3);
});
