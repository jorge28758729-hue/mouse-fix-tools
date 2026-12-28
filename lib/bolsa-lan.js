const dgram = require('node:dgram');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { sanitizeFilename, resolveUniqueFilePath } = require('./bolsa-store');

const UDP_PORT = 45891;
const DEFAULT_HTTP_PORT = 45892;
const PEER_TTL_MS = 12_000;
const BEACON_INTERVAL_MS = 3_000;
const OFFER_TIMEOUT_MS = 60_000;
const MAX_TENDEDERO_ITEM_BYTES = 25 * 1024 * 1024; // 25 MB

function getBroadcastAddresses() {
  const addresses = new Set(['255.255.255.255']);
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!Array.isArray(list)) continue;
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal || !info.address || !info.netmask) continue;
      const ipParts = info.address.split('.').map(Number);
      const maskParts = info.netmask.split('.').map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const bcast = ipParts.map((octet, idx) => (octet | (~maskParts[idx] & 255))).join('.');
        addresses.add(bcast);
      }
    }
  }
  return [...addresses];
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function readRawBody(req, maxBytes = MAX_TENDEDERO_ITEM_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function createBolsaLanService(options = {}) {
  const id = options.id || crypto.randomUUID();
  const nowFn = options.nowFn || (() => Date.now());
  const hostnameFn = options.hostnameFn || (() => os.hostname());
  const platformFn = options.platformFn || (() => process.platform);
  const udpEnabled = options.udpEnabled !== false;
  const preferredHttpPort = options.httpPort !== undefined ? options.httpPort : DEFAULT_HTTP_PORT;
  const udpPort = options.udpPort || UDP_PORT;
  const downloadsDir = options.downloadsDir || os.tmpdir();

  const peers = new Map();
  const activeTransfers = new Map();

  let httpServer = null;
  let actualHttpPort = 0;
  let udpSocket = null;
  let beaconTimer = null;
  let pruneTimer = null;

  function emitPeers() {
    if (typeof options.onPeersUpdated === 'function') {
      options.onPeersUpdated(listPeers());
    }
  }

  function listPeers() {
    return [...peers.values()]
      .sort((a, b) => a.hostname.localeCompare(b.hostname))
      .map((p) => ({ ...p }));
  }

  function handleBeacon(msg, rinfoAddress) {
    if (!msg || msg.id === id) return;
    if (!msg.hostname || !msg.httpPort) return;

    const existing = peers.get(msg.id);
    const next = {
      id: String(msg.id),
      hostname: String(msg.hostname).slice(0, 80),
      platform: String(msg.platform || 'unknown'),
      ip: rinfoAddress || msg.ip || '',
      httpPort: Number(msg.httpPort),
      lastSeen: nowFn(),
    };

    const changed =
      !existing ||
      existing.hostname !== next.hostname ||
      existing.ip !== next.ip ||
      existing.httpPort !== next.httpPort;

    peers.set(next.id, next);
    if (changed) emitPeers();
  }

  function prunePeers() {
    const cutoff = nowFn() - PEER_TTL_MS;
    let removed = false;
    for (const [peerId, peer] of peers.entries()) {
      if (peer.lastSeen < cutoff) {
        peers.delete(peerId);
        removed = true;
      }
    }
    if (removed) emitPeers();
  }

  function sendBeacon(type = 'beacon') {
    if (!udpSocket || !actualHttpPort) return;
    const payload = Buffer.from(
      JSON.stringify({
        app: 'mouse-fix-bolsa',
        version: 1,
        type,
        id,
        hostname: hostnameFn(),
        platform: platformFn(),
        httpPort: actualHttpPort,
      })
    );
    for (const addr of getBroadcastAddresses()) {
      try {
        udpSocket.send(payload, 0, payload.length, udpPort, addr);
      } catch {}
    }
  }

  function discoverNow() {
    sendBeacon('discover');
  }

  async function handleHttpRequest(req, res) {
    const urlPath = (req.url || '').split('?')[0];

    if (req.method === 'POST' && urlPath === '/bolsa/offer') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: 'INVALID_JSON' });
        return;
      }

      const items = Array.isArray(body.items) ? body.items : [];
      if (!body.transferId || items.length === 0) {
        sendJson(res, 400, { error: 'INVALID_OFFER' });
        return;
      }

      const sanitizedItems = items.map((it, idx) => ({
        id: String(it.id || idx),
        kind:
          it.kind === 'tendedero-text' || it.kind === 'tendedero-image'
            ? it.kind
            : 'file',
        name: sanitizeFilename(it.name || `archivo-${idx}`),
        size: Number(it.size) || 0,
      }));

      const totalBytes = sanitizedItems.reduce((s, it) => s + it.size, 0);
      const offer = {
        transferId: String(body.transferId),
        senderHostname: String(body.senderHostname || 'Equipo desconocido').slice(0, 80),
        senderPlatform: String(body.senderPlatform || 'unknown'),
        items: sanitizedItems,
        totalBytes,
      };

      let accepted = false;
      if (typeof options.onIncomingOffer === 'function') {
        let offerTimer = null;
        try {
          accepted = await Promise.race([
            Promise.resolve(options.onIncomingOffer(offer)),
            new Promise((resolve) => {
              offerTimer = setTimeout(() => resolve(false), OFFER_TIMEOUT_MS);
            }),
          ]);
        } catch {
          accepted = false;
        } finally {
          if (offerTimer) clearTimeout(offerTimer);
        }
      }

      if (!accepted) {
        sendJson(res, 200, { accepted: false });
        return;
      }

      const token = crypto.randomBytes(32).toString('hex');
      activeTransfers.set(offer.transferId, {
        token,
        offer,
        createdAt: nowFn(),
        downloadedFiles: [],
        tendederoTexts: [],
        tendederoImages: [],
      });

      sendJson(res, 200, { accepted: true, token });
      return;
    }

    const uploadMatch = urlPath.match(/^\/bolsa\/upload\/([^/]+)\/(\d+)$/);
    if (req.method === 'POST' && uploadMatch) {
      const transferId = decodeURIComponent(uploadMatch[1]);
      const index = Number(uploadMatch[2]);
      const transfer = activeTransfers.get(transferId);
      const token = req.headers['x-bolsa-token'];

      if (!transfer || !token || token !== transfer.token) {
        sendJson(res, 403, { error: 'FORBIDDEN' });
        return;
      }

      const itemMeta = transfer.offer.items[index];
      if (!itemMeta) {
        sendJson(res, 404, { error: 'ITEM_NOT_FOUND' });
        return;
      }

      if (itemMeta.kind === 'tendedero-text') {
        try {
          const buf = await readRawBody(req);
          transfer.tendederoTexts.push(buf.toString('utf8'));
          sendJson(res, 200, { ok: true });
        } catch {
          sendJson(res, 400, { error: 'UPLOAD_FAILED' });
        }
        return;
      }

      if (itemMeta.kind === 'tendedero-image') {
        try {
          const buf = await readRawBody(req);
          transfer.tendederoImages.push(buf);
          sendJson(res, 200, { ok: true });
        } catch {
          sendJson(res, 400, { error: 'UPLOAD_FAILED' });
        }
        return;
      }

      // Regular file -> stream directly to downloadsDir via .part temp file
      const targetPath = resolveUniqueFilePath(downloadsDir, itemMeta.name);
      const tmpPart = `${targetPath}.part`;

      await new Promise((resolve) => {
        const ws = fs.createWriteStream(tmpPart);
        let settled = false;

        function cleanup(err) {
          if (settled) return;
          settled = true;
          try { ws.destroy(); } catch {}
          if (fs.existsSync(tmpPart)) {
            try { fs.unlinkSync(tmpPart); } catch {}
          }
          sendJson(res, 500, { error: err ? err.message : 'STREAM_ERROR' });
          resolve();
        }

        req.on('aborted', () => cleanup(new Error('ABORTED')));
        req.on('error', cleanup);
        ws.on('error', cleanup);
        ws.on('finish', () => {
          if (settled) return;
          settled = true;
          try {
            fs.renameSync(tmpPart, targetPath);
            const statSize = fs.statSync(targetPath).size;
            transfer.downloadedFiles.push({
              name: path.basename(targetPath),
              path: targetPath,
              size: statSize,
            });
            sendJson(res, 200, { ok: true, name: path.basename(targetPath) });
          } catch (err) {
            if (fs.existsSync(tmpPart)) {
              try { fs.unlinkSync(tmpPart); } catch {}
            }
            sendJson(res, 500, { error: err.message });
          }
          resolve();
        });

        req.pipe(ws);
      });
      return;
    }

    const completeMatch = urlPath.match(/^\/bolsa\/complete\/([^/]+)$/);
    if (req.method === 'POST' && completeMatch) {
      const transferId = decodeURIComponent(completeMatch[1]);
      const transfer = activeTransfers.get(transferId);
      const token = req.headers['x-bolsa-token'];

      if (!transfer || !token || token !== transfer.token) {
        sendJson(res, 403, { error: 'FORBIDDEN' });
        return;
      }

      activeTransfers.delete(transferId);

      for (const txt of transfer.tendederoTexts) {
        if (typeof options.onDeliverTendederoText === 'function') {
          await options.onDeliverTendederoText(txt);
        }
      }
      for (const imgBuf of transfer.tendederoImages) {
        if (typeof options.onDeliverTendederoImage === 'function') {
          await options.onDeliverTendederoImage(imgBuf);
        }
      }

      const summary = {
        transferId,
        senderHostname: transfer.offer.senderHostname,
        downloadedFiles: transfer.downloadedFiles,
        tendederoCount: transfer.tendederoTexts.length + transfer.tendederoImages.length,
      };

      if (typeof options.onTransferCompleted === 'function') {
        options.onTransferCompleted(summary);
      }

      sendJson(res, 200, { ok: true, summary });
      return;
    }

    sendJson(res, 404, { error: 'NOT_FOUND' });
  }

  function postJson(ip, port, urlPath, bodyObj) {
    return new Promise((resolve, reject) => {
      const payload = JSON.stringify(bodyObj);
      const req = http.request(
        {
          hostname: ip,
          port,
          path: urlPath,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(payload),
          },
          timeout: OFFER_TIMEOUT_MS + 5000,
        },
        (resp) => {
          const chunks = [];
          resp.on('data', (c) => chunks.push(c));
          resp.on('end', () => {
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
              resolve({ statusCode: resp.statusCode, data: parsed });
            } catch (err) {
              reject(err);
            }
          });
        }
      );
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('TIMEOUT')));
      req.write(payload);
      req.end();
    });
  }

  function uploadItemStream(ip, port, urlPath, token, item, onChunk) {
    return new Promise((resolve, reject) => {
      let bodyBuffer = null;
      let contentLength = 0;

      if (item.kind === 'tendedero-text') {
        bodyBuffer = Buffer.from(item.text || '', 'utf8');
        contentLength = bodyBuffer.length;
      } else {
        if (!item.filePath || !fs.existsSync(item.filePath)) {
          reject(new Error(`Archivo no encontrado: ${item.name}`));
          return;
        }
        contentLength = fs.statSync(item.filePath).size;
      }

      const req = http.request(
        {
          hostname: ip,
          port,
          path: urlPath,
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': contentLength,
            'X-Bolsa-Token': token,
          },
        },
        (resp) => {
          const chunks = [];
          resp.on('data', (c) => chunks.push(c));
          resp.on('end', () => {
            if (resp.statusCode >= 200 && resp.statusCode < 300) {
              resolve();
            } else {
              reject(new Error(`HTTP ${resp.statusCode}: ${Buffer.concat(chunks).toString('utf8')}`));
            }
          });
        }
      );

      req.on('error', reject);

      if (bodyBuffer !== null) {
        req.write(bodyBuffer);
        req.end();
        if (typeof onChunk === 'function') onChunk(bodyBuffer.length);
      } else {
        const rs = fs.createReadStream(item.filePath);
        rs.on('data', (chunk) => {
          if (typeof onChunk === 'function') onChunk(chunk.length);
        });
        rs.on('error', (err) => req.destroy(err));
        rs.pipe(req);
      }
    });
  }

  async function sendToPeer(peer, items, { onStatus, onProgress } = {}) {
    if (!peer || !peer.ip || !peer.httpPort) {
      throw new Error('Equipo destino inválido.');
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('La Bolsa está vacía.');
    }

    const transferId = crypto.randomUUID();
    const offerPayload = {
      transferId,
      senderHostname: hostnameFn(),
      senderPlatform: platformFn(),
      items: items.map((it) => ({
        id: it.id,
        kind: it.kind,
        name: it.name,
        size: Number(it.size) || 0,
      })),
    };

    if (typeof onStatus === 'function') {
      onStatus({ state: 'waiting-accept', hostname: peer.hostname });
    }

    const offerResp = await postJson(peer.ip, peer.httpPort, '/bolsa/offer', offerPayload);
    if (offerResp.statusCode !== 200 || !offerResp.data?.accepted || !offerResp.data?.token) {
      return { accepted: false, sentCount: 0 };
    }

    const token = offerResp.data.token;
    const totalBytes = Math.max(
      items.reduce((sum, it) => sum + (Number(it.size) || 0), 0),
      1
    );
    let sentBytes = 0;

    for (let i = 0; i < items.length; i += 1) {
      await uploadItemStream(
        peer.ip,
        peer.httpPort,
        `/bolsa/upload/${encodeURIComponent(transferId)}/${i}`,
        token,
        items[i],
        (delta) => {
          sentBytes += delta;
          if (typeof onProgress === 'function') {
            onProgress({
              phase: 'lan-upload',
              index: i + 1,
              totalItems: items.length,
              transferredBytes: sentBytes,
              totalBytes: Math.max(totalBytes, sentBytes),
              percent: Math.min(100, Math.round((sentBytes / Math.max(totalBytes, sentBytes)) * 100)),
            });
          }
        }
      );
    }

    // Complete transfer
    await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: peer.ip,
          port: peer.httpPort,
          path: `/bolsa/complete/${encodeURIComponent(transferId)}`,
          method: 'POST',
          headers: { 'X-Bolsa-Token': token, 'Content-Length': 0 },
        },
        (resp) => {
          resp.resume();
          resp.on('end', () => {
            if (resp.statusCode >= 200 && resp.statusCode < 300) resolve();
            else reject(new Error(`HTTP ${resp.statusCode}`));
          });
        }
      );
      req.on('error', reject);
      req.end();
    });

    return { accepted: true, sentCount: items.length, totalBytes: sentBytes };
  }

  function startHttpServer(portToTry) {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        handleHttpRequest(req, res).catch((err) => {
          try {
            sendJson(res, 500, { error: err.message });
          } catch {}
        });
      });

      srv.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && portToTry !== 0) {
          startHttpServer(0).then(resolve, reject);
        } else {
          reject(err);
        }
      });

      srv.listen(portToTry, '0.0.0.0', () => {
        httpServer = srv;
        const addr = srv.address();
        actualHttpPort = typeof addr === 'object' && addr ? addr.port : portToTry;
        resolve(actualHttpPort);
      });
    });
  }

  async function start() {
    if (httpServer) return { id, httpPort: actualHttpPort };
    await startHttpServer(preferredHttpPort);

    if (udpEnabled) {
      udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      udpSocket.on('message', (buf, rinfo) => {
        try {
          const msg = JSON.parse(buf.toString('utf8'));
          if (msg && msg.app === 'mouse-fix-bolsa') {
            handleBeacon(msg, rinfo.address);
            if (msg.type === 'discover' && msg.id !== id) {
              sendBeacon('beacon');
            }
          }
        } catch {}
      });
      udpSocket.on('error', () => {});
      await new Promise((resolve) => {
        udpSocket.bind(udpPort, () => {
          try {
            udpSocket.setBroadcast(true);
          } catch {}
          resolve();
        });
      });
      sendBeacon('discover');
      beaconTimer = setInterval(() => sendBeacon('beacon'), BEACON_INTERVAL_MS);
      pruneTimer = setInterval(prunePeers, 4000);
    }

    return { id, httpPort: actualHttpPort };
  }

  async function stop() {
    if (beaconTimer) {
      clearInterval(beaconTimer);
      beaconTimer = null;
    }
    if (pruneTimer) {
      clearInterval(pruneTimer);
      pruneTimer = null;
    }
    if (udpSocket) {
      try { udpSocket.close(); } catch {}
      udpSocket = null;
    }
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
      httpServer = null;
      actualHttpPort = 0;
    }
  }

  return {
    id,
    start,
    stop,
    listPeers,
    discoverNow,
    handleBeacon,
    prunePeers,
    sendToPeer,
  };
}

module.exports = {
  UDP_PORT,
  DEFAULT_HTTP_PORT,
  PEER_TTL_MS,
  createBolsaLanService,
};
