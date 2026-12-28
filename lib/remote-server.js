const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const DEFAULT_PORT = 38420;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_STATIC_DIR = path.join(__dirname, '..', 'public', 'remote');
const SESSION_COOKIE_NAME = 'nova_session';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Generates a numeric PIN string of the given length using crypto.randomInt.
 * @param {number} [digits=4]
 * @returns {string}
 */
function getMdnsHost() {
  const raw = (os.hostname() || '').trim().replace(/\.local$/i, '');
  if (!raw) return 'localhost';
  return `${raw}.local`;
}

function generatePin(digits = 4) {
  const len = Number.isInteger(digits) && digits > 0 ? digits : 4;
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String(crypto.randomInt(0, 10));
  }
  return out;
}

const VIRTUAL_IFACE_RE =
  /vethernet|wsl|docker|vmware|virtualbox|vbox|hamachi|tailscale|zerotier|wireguard|openvpn|npcap|loopback|\b(wg|tun|tap|utun)\d*\b/i;
const VIRTUAL_MAC_PREFIXES = ['0a:00:27:', '00:ff:', '00:15:5d:', '00:50:56:', '00:0c:29:', '02:42:'];

function scoreLanCandidate(name, iface) {
  let score = 0;
  const addr = String(iface.address || '');
  const mac = String(iface.mac || '').toLowerCase();
  const ifaceName = String(name || '');

  if (VIRTUAL_IFACE_RE.test(ifaceName)) score -= 100;
  if (VIRTUAL_MAC_PREFIXES.some((prefix) => mac.startsWith(prefix))) score -= 100;

  if (/^192\.168\.56\./.test(addr)) score -= 60;
  else if (/^192\.168\./.test(addr)) score += 40;
  else if (/^10\./.test(addr)) score += 25;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) score += 10;
  else score -= 50; // Non-RFC1918 (e.g. VPN/CGNAT/virtual)

  if (/wi-?fi|wlan|\ben0\b/i.test(ifaceName)) score += 50;
  else if (/ethernet|\beth\d*\b|\ben\d+\b/i.test(ifaceName)) score += 35;

  return score;
}

/**
 * Returns the best non-internal IPv4 LAN address (preferring physical Wi-Fi/Ethernet
 * over virtual/VPN/host-only adapters), or '127.0.0.1' if none found.
 * @param {NodeJS.Dict<os.NetworkInterfaceInfo[]>} [interfacesOverride]
 * @returns {string}
 */
function getLanIp(interfacesOverride) {
  const interfaces = interfacesOverride || os.networkInterfaces();
  let best = null;
  let fallback = null;

  for (const name of Object.keys(interfaces)) {
    const entries = interfaces[name];
    if (!Array.isArray(entries)) continue;
    for (const iface of entries) {
      const isIpv4 = iface.family === 'IPv4' || iface.family === 4;
      if (!isIpv4 || iface.internal) continue;
      if (iface.address.startsWith('169.254.')) {
        if (!fallback) fallback = iface.address;
        continue;
      }
      const score = scoreLanCandidate(name, iface);
      if (!best || score > best.score) {
        best = { address: iface.address, score };
      }
    }
  }

  return (best && best.address) || fallback || '127.0.0.1';
}

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function parseCookies(cookieHeader) {
  const cookies = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      cookies[key] = val;
    }
  }
  return cookies;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      reject(err);
    });
  });
}

function getClientIp(req) {
  return req.socket?.remoteAddress || 'unknown';
}

function timingSafePinEqual(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || a.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * Creates a remote HTTP server with PIN auth, session cookies, and rate limiting.
 * @param {object} [options]
 */
function createRemoteServer(options = {}) {
  const configuredPort = options.port !== undefined ? options.port : DEFAULT_PORT;
  const host = options.host || DEFAULT_HOST;
  const staticDir = path.resolve(options.staticDir || DEFAULT_STATIC_DIR);
  const getState = typeof options.getState === 'function' ? options.getState : () => ({});
  const onAction = typeof options.onAction === 'function' ? options.onAction : () => ({});
  const onScreenStream = typeof options.onScreenStream === 'function' ? options.onScreenStream : null;
  const onScreenInput = typeof options.onScreenInput === 'function' ? options.onScreenInput : null;
  const onTendederoImage = typeof options.onTendederoImage === 'function' ? options.onTendederoImage : null;

  let pin = options.pin ? String(options.pin) : null;
  let server = null;
  let running = false;
  let activePort = configuredPort;

  const sessions = new Map();
  const failedAttempts = new Map();
  const sockets = new Set();

  function extractSessionToken(req) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[SESSION_COOKIE_NAME]) return cookies[SESSION_COOKIE_NAME];
    const headerToken = req.headers['x-nova-token'];
    if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
    const rawUrl = req.url || '';
    const qIdx = rawUrl.indexOf('?');
    if (qIdx !== -1) {
      const params = new URLSearchParams(rawUrl.slice(qIdx + 1));
      const qToken = params.get('token');
      if (qToken) return qToken;
    }
    return null;
  }

  function requireSession(req, res) {
    const token = extractSessionToken(req);
    if (!token || !sessions.has(token)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return null;
    }
    return token;
  }

  function handleStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Bad request' });
      return;
    }

    if (decoded.includes('\0')) {
      sendJson(res, 400, { ok: false, error: 'Bad request' });
      return;
    }

    const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const targetPath = path.resolve(staticDir, relPath);

    if (targetPath !== staticDir && !targetPath.startsWith(staticDir + path.sep)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden' });
      return;
    }

    fs.stat(targetPath, (statErr, stats) => {
      if (statErr || !stats.isFile()) {
        sendJson(res, 404, { ok: false, error: 'Not found' });
        return;
      }

      const ext = path.extname(targetPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      fs.readFile(targetPath, (readErr, data) => {
        if (readErr) {
          sendJson(res, 500, { ok: false, error: 'Failed to read file' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': data.length,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          res.end(data);
        }
      });
    });
  }

  async function handleAuth(req, res) {
    const ip = getClientIp(req);
    const now = Date.now();
    let entry = failedAttempts.get(ip);

    if (entry && entry.lockedUntil > now) {
      const retryAfter = Math.ceil((entry.lockedUntil - now) / 1000);
      sendJson(
        res,
        429,
        { ok: false, error: 'Too many failed attempts', retryAfter },
        { 'Retry-After': String(retryAfter) }
      );
      return;
    }

    if (entry && entry.lockedUntil > 0 && entry.lockedUntil <= now) {
      failedAttempts.delete(ip);
      entry = null;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      return;
    }

    const candidate = body && body.pin !== undefined && body.pin !== null ? String(body.pin) : '';
    if (!timingSafePinEqual(candidate, pin)) {
      const nextCount = (entry ? entry.count : 0) + 1;
      const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0;
      failedAttempts.set(ip, { count: nextCount, lockedUntil });
      sendJson(res, 401, { ok: false, error: 'Invalid PIN' });
      return;
    }

    failedAttempts.delete(ip);
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, { createdAt: Date.now(), ip });

    sendJson(
      res,
      200,
      { ok: true, token },
      { 'Set-Cookie': `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Path=/; SameSite=Lax` }
    );
  }

  function handleLogout(req, res) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (token) {
      sessions.delete(token);
    }
    sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0` }
    );
  }

  async function handleState(req, res) {
    if (!requireSession(req, res)) return;
    try {
      const state = await getState();
      sendJson(res, 200, state ?? {});
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message || 'Internal error' });
    }
  }

  async function handleAction(req, res) {
    if (!requireSession(req, res)) return;

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      return;
    }

    if (!body || typeof body.action !== 'string' || !body.action.trim()) {
      sendJson(res, 400, { ok: false, error: 'Missing action' });
      return;
    }

    try {
      const result = await onAction(body.action, body.payload);
      const payload = result && typeof result === 'object' ? { ok: true, ...result } : { ok: true };
      sendJson(res, 200, payload);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message || 'Action failed' });
    }
  }

  async function handleScreenStream(req, res) {
    if (!requireSession(req, res)) return;
    if (!onScreenStream) {
      sendJson(res, 501, { ok: false, error: 'Not enabled' });
      return;
    }
    try {
      await onScreenStream(req, res);
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: err.message || 'Stream error' });
      }
    }
  }

  async function handleScreenInput(req, res) {
    if (!requireSession(req, res)) return;
    if (!onScreenInput) {
      sendJson(res, 501, { ok: false, error: 'Not enabled' });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      return;
    }

    try {
      const result = await onScreenInput(body, req, res);
      if (!res.headersSent) {
        const payload = result && typeof result === 'object' ? { ok: true, ...result } : { ok: true };
        sendJson(res, 200, payload);
      }
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: err.message || 'Input error' });
      }
    }
  }

  function handleRequest(req, res) {
    const rawUrl = req.url || '/';
    const qIdx = rawUrl.indexOf('?');
    const pathname = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);

    if (req.method === 'POST' && pathname === '/api/auth') {
      handleAuth(req, res);
      return;
    }
    if (req.method === 'POST' && pathname === '/api/logout') {
      handleLogout(req, res);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/state') {
      handleState(req, res);
      return;
    }
    if (req.method === 'POST' && pathname === '/api/action') {
      handleAction(req, res);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/tendedero/image') {
      if (!requireSession(req, res)) return;
      if (!onTendederoImage) {
        sendJson(res, 501, { ok: false, error: 'Not enabled' });
        return;
      }
      const params = new URLSearchParams(qIdx === -1 ? '' : rawUrl.slice(qIdx + 1));
      onTendederoImage(params.get('path') || '', res);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/screen/stream') {
      handleScreenStream(req, res);
      return;
    }
    if (req.method === 'POST' && pathname === '/api/screen/input') {
      handleScreenInput(req, res);
      return;
    }

    handleStatic(req, res, pathname);
  }

  function buildUrl(lanIp) {
    return running ? `http://${lanIp}:${activePort}` : null;
  }

  function buildMdnsUrl() {
    return running ? `http://${getMdnsHost()}:${activePort}` : null;
  }

  function start() {
    if (running && server) {
      const lanIp = getLanIp();
      return Promise.resolve({
        ok: true,
        port: activePort,
        pin,
        url: buildUrl(lanIp),
        lanIp,
      });
    }

    if (!pin) {
      pin = generatePin(4);
    }

    return new Promise((resolve, reject) => {
      const srv = http.createServer(handleRequest);
      srv.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
      });

      const onError = (err) => {
        srv.removeListener('listening', onListening);
        reject(err);
      };

      const onListening = () => {
        srv.removeListener('error', onError);
        const addr = srv.address();
        activePort = addr && typeof addr === 'object' ? addr.port : configuredPort;
        server = srv;
        running = true;
        const lanIp = getLanIp();
        resolve({
          ok: true,
          port: activePort,
          pin,
          url: buildUrl(lanIp),
          mdnsUrl: buildMdnsUrl(),
          lanIp,
        });
      };

      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(configuredPort, host);
    });
  }

  function stop() {
    sessions.clear();
    failedAttempts.clear();

    if (!server) {
      running = false;
      return Promise.resolve({ ok: true });
    }

    const srv = server;
    server = null;
    running = false;

    for (const socket of sockets) {
      socket.destroy();
    }
    sockets.clear();

    return new Promise((resolve) => {
      if (typeof srv.closeAllConnections === 'function') {
        srv.closeAllConnections();
      }
      srv.close(() => {
        resolve({ ok: true });
      });
    });
  }

  function regeneratePin() {
    pin = generatePin(4);
    sessions.clear();
    return { ok: true, pin };
  }

  function getStatus() {
    const lanIp = getLanIp();
    return {
      running,
      port: activePort,
      pin,
      lanIp,
      url: buildUrl(lanIp),
      mdnsUrl: buildMdnsUrl(),
      activeSessions: sessions.size,
    };
  }

  return {
    start,
    stop,
    regeneratePin,
    getStatus,
  };
}

module.exports = {
  generatePin,
  getLanIp,
  createRemoteServer,
};
