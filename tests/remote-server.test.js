const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const {
  generatePin,
  getLanIp,
  createRemoteServer,
} = require('../lib/remote-server');

function extractSessionCookie(setCookieHeader) {
  if (!setCookieHeader) return null;
  const raw = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  const match = /nova_session=([^;]+)/.exec(raw);
  return match ? `nova_session=${match[1]}` : null;
}

function createTempStaticDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-remote-test-'));
  const publicDir = path.join(root, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<h1>Nova Remote</h1>', 'utf8');
  fs.writeFileSync(path.join(publicDir, 'app.js'), 'var x = 1;', 'utf8');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'TOP_SECRET', 'utf8');
  return { root, publicDir };
}

test('generatePin returns numeric string of requested length', () => {
  const pin4 = generatePin();
  assert.match(pin4, /^\d{4}$/);

  const pin6 = generatePin(6);
  assert.match(pin6, /^\d{6}$/);
});

test('getLanIp returns an IPv4 address string', () => {
  const ip = getLanIp();
  assert.match(ip, /^\d{1,3}(\.\d{1,3}){3}$/);
});

test('getLanIp prefers physical Wi-Fi/LAN RFC1918 over TAP/VPN and VirtualBox adapters', () => {
  const ip = getLanIp({
    'Conexión de área local': [
      { address: '172.33.0.13', family: 'IPv4', mac: '00:ff:f8:67:90:39', internal: false },
    ],
    'Ethernet 2': [
      { address: '192.168.56.1', family: 'IPv4', mac: '0a:00:27:00:00:0f', internal: false },
    ],
    'Wi-Fi': [
      { address: '192.168.88.248', family: 'IPv4', mac: 'ac:f2:3c:c7:a4:33', internal: false },
    ],
  });
  assert.equal(ip, '192.168.88.248');
});

test('server lifecycle: start, getStatus, and stop', async () => {
  const server = createRemoteServer({ port: 0, host: '127.0.0.1', pin: '0420' });
  const initialStatus = server.getStatus();
  assert.equal(initialStatus.running, false);
  assert.equal(initialStatus.activeSessions, 0);

  const started = await server.start();
  assert.equal(started.ok, true);
  assert.ok(started.port > 0);
  assert.equal(started.pin, '0420');
  assert.ok(started.url.endsWith(`:${started.port}`));

  const status = server.getStatus();
  assert.equal(status.running, true);
  assert.equal(status.port, started.port);
  assert.equal(status.pin, '0420');
  assert.equal(status.activeSessions, 0);

  await server.stop();
  const stoppedStatus = server.getStatus();
  assert.equal(stoppedStatus.running, false);
  assert.equal(stoppedStatus.activeSessions, 0);
});

test('static files are served with Cache-Control: no-store and path traversal is blocked', async (t) => {
  const { root, publicDir } = createTempStaticDir();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const server = createRemoteServer({
    port: 0,
    host: '127.0.0.1',
    staticDir: publicDir,
  });
  const { port } = await server.start();
  t.after(() => server.stop());

  const baseUrl = `http://127.0.0.1:${port}`;

  const indexRes = await fetch(`${baseUrl}/`);
  assert.equal(indexRes.status, 200);
  assert.equal(indexRes.headers.get('cache-control'), 'no-store');
  assert.match(indexRes.headers.get('content-type'), /text\/html/);
  assert.equal(await indexRes.text(), '<h1>Nova Remote</h1>');

  const jsRes = await fetch(`${baseUrl}/app.js`);
  assert.equal(jsRes.status, 200);
  assert.equal(jsRes.headers.get('cache-control'), 'no-store');
  assert.match(jsRes.headers.get('content-type'), /application\/javascript/);
  assert.equal(await jsRes.text(), 'var x = 1;');

  const traversalStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: '/%2e%2e/secret.txt', method: 'GET' },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      }
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(traversalStatus, 403);

  const rawDotDotStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: '/../secret.txt', method: 'GET' },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      }
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(rawDotDotStatus, 403);

  const missingRes = await fetch(`${baseUrl}/does-not-exist.html`);
  assert.equal(missingRes.status, 404);
});

test('auth, session cookie, state, action, logout, and regeneratePin', async (t) => {
  let receivedAction = null;
  const server = createRemoteServer({
    port: 0,
    host: '127.0.0.1',
    getState: () => ({ cpu: 42, pings: [] }),
    onAction: async (action, payload) => {
      receivedAction = { action, payload };
      return { executed: action };
    },
  });

  const { port, pin } = await server.start();
  t.after(() => server.stop());
  const baseUrl = `http://127.0.0.1:${port}`;

  // Unauthenticated requests are rejected
  const unauthState = await fetch(`${baseUrl}/api/state`);
  assert.equal(unauthState.status, 401);

  const invalidCookieState = await fetch(`${baseUrl}/api/state`, {
    headers: { Cookie: 'nova_session=invalidtoken' },
  });
  assert.equal(invalidCookieState.status, 401);

  const unauthAction = await fetch(`${baseUrl}/api/action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'vol-up' }),
  });
  assert.equal(unauthAction.status, 401);

  // Wrong PIN fails
  const badAuth = await fetch(`${baseUrl}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: pin === '0000' ? '9999' : '0000' }),
  });
  assert.equal(badAuth.status, 401);

  // Correct PIN succeeds and sets HttpOnly cookie
  const goodAuth = await fetch(`${baseUrl}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  assert.equal(goodAuth.status, 200);
  const authBody = await goodAuth.json();
  assert.equal(authBody.ok, true);
  assert.ok(typeof authBody.token === 'string' && authBody.token.length > 0);

  const rawSetCookie = goodAuth.headers.get('set-cookie');
  assert.match(rawSetCookie, /nova_session=[a-f0-9]+/);
  assert.match(rawSetCookie, /HttpOnly/);
  assert.match(rawSetCookie, /Path=\//);
  assert.match(rawSetCookie, /SameSite=Lax/);
  const cookie = extractSessionCookie(rawSetCookie);
  assert.ok(cookie);
  assert.equal(server.getStatus().activeSessions, 1);

  // Authenticated GET /api/state
  const stateRes = await fetch(`${baseUrl}/api/state`, {
    headers: { Cookie: cookie },
  });
  assert.equal(stateRes.status, 200);
  assert.deepEqual(await stateRes.json(), { cpu: 42, pings: [] });

  // Authenticated POST /api/action
  const actionRes = await fetch(`${baseUrl}/api/action`, {
    method: 'POST',
    headers: {
      Cookie: cookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ action: 'media-play-pause', payload: { source: 'deck' } }),
  });
  assert.equal(actionRes.status, 200);
  assert.deepEqual(await actionRes.json(), { ok: true, executed: 'media-play-pause' });
  assert.deepEqual(receivedAction, {
    action: 'media-play-pause',
    payload: { source: 'deck' },
  });

  // regeneratePin clears active sessions
  const regen = server.regeneratePin();
  assert.match(regen.pin, /^\d{4}$/);
  assert.equal(server.getStatus().activeSessions, 0);

  const staleStateRes = await fetch(`${baseUrl}/api/state`, {
    headers: { Cookie: cookie },
  });
  assert.equal(staleStateRes.status, 401);

  // Authenticate with new PIN and then logout
  const reAuth = await fetch(`${baseUrl}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: regen.pin }),
  });
  assert.equal(reAuth.status, 200);
  const cookie2 = extractSessionCookie(reAuth.headers.get('set-cookie'));
  assert.equal(server.getStatus().activeSessions, 1);

  const logoutRes = await fetch(`${baseUrl}/api/logout`, {
    method: 'POST',
    headers: { Cookie: cookie2 },
  });
  assert.equal(logoutRes.status, 200);
  assert.match(logoutRes.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal(server.getStatus().activeSessions, 0);

  const afterLogoutState = await fetch(`${baseUrl}/api/state`, {
    headers: { Cookie: cookie2 },
  });
  assert.equal(afterLogoutState.status, 401);
});

test('POST /api/auth rate-limits after 5 failed attempts with 429', async (t) => {
  const server = createRemoteServer({
    port: 0,
    host: '127.0.0.1',
    pin: '1357',
  });
  const { port } = await server.start();
  t.after(() => server.stop());
  const baseUrl = `http://127.0.0.1:${port}`;

  for (let i = 0; i < 5; i += 1) {
    const res = await fetch(`${baseUrl}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '0000' }),
    });
    assert.equal(res.status, 401);
  }

  // Even with the correct PIN, the 6th attempt is rate-limited
  const blockedRes = await fetch(`${baseUrl}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1357' }),
  });
  assert.equal(blockedRes.status, 429);
  assert.ok(Number(blockedRes.headers.get('retry-after')) > 0);
});

test('screen stream and input routes return 501 when disabled and delegate when enabled', async (t) => {
  const disabledServer = createRemoteServer({
    port: 0,
    host: '127.0.0.1',
    pin: '2468',
  });
  const { port: p1 } = await disabledServer.start();
  t.after(() => disabledServer.stop());
  const url1 = `http://127.0.0.1:${p1}`;

  // Unauthenticated -> 401
  assert.equal((await fetch(`${url1}/api/screen/stream`)).status, 401);
  assert.equal(
    (await fetch(`${url1}/api/screen/input`, { method: 'POST', body: '{}' })).status,
    401
  );

  const auth1 = await fetch(`${url1}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '2468' }),
  });
  const cookie1 = extractSessionCookie(auth1.headers.get('set-cookie'));

  const stream501 = await fetch(`${url1}/api/screen/stream`, {
    headers: { Cookie: cookie1 },
  });
  assert.equal(stream501.status, 501);
  assert.deepEqual(await stream501.json(), { ok: false, error: 'Not enabled' });

  const input501 = await fetch(`${url1}/api/screen/input`, {
    method: 'POST',
    headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
    body: JSON.stringify({ x: 0.5, y: 0.5, type: 'click' }),
  });
  assert.equal(input501.status, 501);
  assert.deepEqual(await input501.json(), { ok: false, error: 'Not enabled' });

  // Enabled handlers
  let receivedInput = null;
  const enabledServer = createRemoteServer({
    port: 0,
    host: '127.0.0.1',
    pin: '2468',
    onScreenStream: (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('stream-ok');
    },
    onScreenInput: (body) => {
      receivedInput = body;
      return { accepted: true };
    },
  });
  const { port: p2 } = await enabledServer.start();
  t.after(() => enabledServer.stop());
  const url2 = `http://127.0.0.1:${p2}`;

  const auth2 = await fetch(`${url2}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '2468' }),
  });
  const cookie2 = extractSessionCookie(auth2.headers.get('set-cookie'));

  const streamOk = await fetch(`${url2}/api/screen/stream`, {
    headers: { Cookie: cookie2 },
  });
  assert.equal(streamOk.status, 200);
  assert.equal(await streamOk.text(), 'stream-ok');

  const inputOk = await fetch(`${url2}/api/screen/input`, {
    method: 'POST',
    headers: { Cookie: cookie2, 'Content-Type': 'application/json' },
    body: JSON.stringify({ x: 0.25, y: 0.75, type: 'click' }),
  });
  assert.equal(inputOk.status, 200);
  assert.deepEqual(await inputOk.json(), { ok: true, accepted: true });
  assert.deepEqual(receivedInput, { x: 0.25, y: 0.75, type: 'click' });
});
