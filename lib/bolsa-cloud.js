const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const SftpClient = require('ssh2-sftp-client');
const { sanitizeFilename, resolveUniqueFilePath } = require('./bolsa-store');

const TTL_48H_MS = 48 * 60 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const BOLSA_SUBDIR = 'mousefix-bolsa';

function generateCode(randomBytesFn = crypto.randomBytes) {
  const bytes = randomBytesFn(6);
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function normalizeCode(rawCode) {
  if (typeof rawCode !== 'string') return null;
  const cleaned = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(cleaned)) return null;
  return cleaned;
}

function joinPosix(...parts) {
  const joined = parts
    .filter((p) => typeof p === 'string' && p.length > 0)
    .map((p, idx) => (idx === 0 ? p.replace(/\/+$/, '') : p.replace(/^\/+|\/+$/g, '')))
    .filter(Boolean)
    .join('/');
  return joined.startsWith('/') ? joined : `/${joined}`;
}

function normalizeRemoteBase(remoteBasePath) {
  const raw = typeof remoteBasePath === 'string' ? remoteBasePath.trim() : '';
  if (!raw) {
    throw new Error('Configura la ruta de la carpeta de Google Drive en Ajustes.');
  }
  return raw.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
}

function buildSftpConnectOpts(config) {
  if (!config || !config.host || !config.username) {
    throw new Error('Faltan datos de conexión SFTP (host o usuario).');
  }
  return {
    host: String(config.host).trim(),
    port: Number(config.port) || 22,
    username: String(config.username).trim(),
    password: config.password || '',
    readyTimeout: 15000,
  };
}

function buildMultipartBody(metadata, contentBuffer, mimeType = 'application/octet-stream') {
  const boundary = `mf_${crypto.randomBytes(12).toString('hex')}`;
  const header = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata
    )}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    'utf8'
  );
  const footer = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  return {
    boundary,
    body: Buffer.concat([header, contentBuffer, footer]),
  };
}

function createBolsaCloudService(options = {}) {
  const createSftpClient = options.createSftpClient || (() => new SftpClient());
  const fetchFn = options.fetchFn || globalThis.fetch;
  const nowFn = options.nowFn || (() => Date.now());
  const hostnameFn = options.hostnameFn || (() => os.hostname());
  const platformFn = options.platformFn || (() => process.platform);

  let cachedToken = null; // { key, accessToken, expiresAt }

  function isGDriveOAuth(config) {
    return Boolean(
      config &&
        config.provider === 'gdrive-oauth' &&
        config.clientId &&
        config.clientSecret &&
        config.refreshToken &&
        config.folderId
    );
  }

  async function getGDriveToken(config) {
    const key = `${config.clientId}:${config.refreshToken.slice(-8)}`;
    if (cachedToken && cachedToken.key === key && nowFn() < cachedToken.expiresAt - 60_000) {
      return cachedToken.accessToken;
    }
    const resp = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: config.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.access_token) {
      throw new Error(`Error OAuth Google Drive: ${data.error_description || data.error || resp.status}`);
    }
    cachedToken = {
      key,
      accessToken: data.access_token,
      expiresAt: nowFn() + (Number(data.expires_in) || 3600) * 1000,
    };
    return data.access_token;
  }

  async function gdriveJson(token, url, init = {}) {
    const resp = await fetchFn(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });
    if (resp.status === 204) return null;
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data?.error?.message || `Google Drive HTTP ${resp.status}`);
    }
    return data;
  }

  async function gdriveUploadFile(token, parentId, name, buf, mimeType = 'application/octet-stream') {
    const { boundary, body } = buildMultipartBody({ name, parents: [parentId] }, buf, mimeType);
    const resp = await fetchFn(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    const data = await resp.json();
    if (!resp.ok || !data.id) {
      throw new Error(data?.error?.message || `Error subiendo ${name} (HTTP ${resp.status})`);
    }
    return data;
  }

  async function gdriveDownloadBuffer(token, fileId) {
    const resp = await fetchFn(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!resp.ok) {
      throw new Error(`Error descargando archivo de Drive (HTTP ${resp.status})`);
    }
    return Buffer.from(await resp.arrayBuffer());
  }

  async function gdriveTestConnection(config) {
    const token = await getGDriveToken(config);
    const meta = await gdriveJson(
      token,
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(config.folderId)}?fields=id,name`
    );
    return { ok: true, remoteRoot: `gdrive://${meta.name || config.folderId}` };
  }

  async function gdrivePurgeExpired(config) {
    const token = await getGDriveToken(config);
    const q = `'${config.folderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const list = await gdriveJson(
      token,
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,createdTime)&pageSize=100`
    );
    const cutoff = nowFn() - TTL_48H_MS;
    let purged = 0;
    for (const folder of list.files || []) {
      if (!normalizeCode(folder.name)) continue;
      const created = folder.createdTime ? Date.parse(folder.createdTime) : NaN;
      if (!Number.isNaN(created) && created < cutoff) {
        try {
          await fetchFn(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folder.id)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          });
          purged += 1;
        } catch {}
      }
    }
    return purged;
  }

  async function gdriveUploadItems(config, items, { onProgress } = {}) {
    const token = await getGDriveToken(config);
    const code = generateCode();

    const folder = await gdriveJson(token, 'https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: code,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [config.folderId],
      }),
    });

    const createdAt = nowFn();
    const expiresAt = createdAt + TTL_48H_MS;
    const totalBytes = items.reduce((sum, it) => sum + (Number(it.size) || 0), 0);
    let transferredBytes = 0;
    const manifestItems = [];

    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      const safeName = sanitizeFilename(it.name || `item-${i}`);
      const remoteFile = `${i}-${safeName}`;

      let buf;
      let kind;
      let mime = 'application/octet-stream';

      if (it.kind === 'tendedero-text') {
        buf = Buffer.from(it.text || '', 'utf8');
        kind = 'tendedero-text';
        mime = 'text/plain; charset=utf-8';
      } else {
        if (!it.filePath || !fs.existsSync(it.filePath)) {
          throw new Error(`Archivo no encontrado: ${it.name || it.filePath}`);
        }
        buf = fs.readFileSync(it.filePath);
        kind = it.kind === 'tendedero-image' ? 'tendedero-image' : 'file';
        if (safeName.toLowerCase().endsWith('.png')) mime = 'image/png';
      }

      await gdriveUploadFile(token, folder.id, remoteFile, buf, mime);
      transferredBytes += buf.length;
      manifestItems.push({
        id: it.id || `item-${i}`,
        kind,
        name: safeName,
        remoteFile,
        size: buf.length,
      });

      if (typeof onProgress === 'function') {
        onProgress({
          phase: 'upload',
          index: i + 1,
          totalItems: items.length,
          transferredBytes,
          totalBytes: Math.max(totalBytes, transferredBytes, 1),
          percent: Math.min(100, Math.round((transferredBytes / Math.max(totalBytes, 1)) * 100)),
        });
      }
    }

    const manifest = {
      version: 1,
      code,
      createdAt,
      expiresAt,
      senderHostname: hostnameFn(),
      senderPlatform: platformFn(),
      items: manifestItems,
    };
    await gdriveUploadFile(
      token,
      folder.id,
      'manifest.json',
      Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
      'application/json'
    );

    return {
      code,
      createdAt,
      expiresAt,
      itemCount: manifestItems.length,
      totalBytes: transferredBytes,
    };
  }

  async function gdriveDownloadByCode(config, code, opts = {}) {
    const downloadsDir = opts.downloadsDir;
    if (!downloadsDir) throw new Error('Falta carpeta de destino (downloadsDir).');

    const token = await getGDriveToken(config);
    const fq = `'${config.folderId}' in parents and name = '${code}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const fList = await gdriveJson(
      token,
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(fq)}&fields=files(id,name)&pageSize=5`
    );
    const folder = (fList.files || [])[0];
    if (!folder) {
      const err = new Error(`No existe ningún envío con el código ${code}.`);
      err.code = 'CODE_NOT_FOUND';
      throw err;
    }

    const cq = `'${folder.id}' in parents and trashed = false`;
    const childrenRes = await gdriveJson(
      token,
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(cq)}&fields=files(id,name,size)&pageSize=100`
    );
    const byName = new Map((childrenRes.files || []).map((f) => [f.name, f]));
    const manifestEntry = byName.get('manifest.json');
    if (!manifestEntry) {
      const err = new Error(`No existe ningún envío con el código ${code}.`);
      err.code = 'CODE_NOT_FOUND';
      throw err;
    }

    const manifestBuf = await gdriveDownloadBuffer(token, manifestEntry.id);
    const manifest = JSON.parse(manifestBuf.toString('utf8'));

    if (typeof manifest.expiresAt === 'number' && nowFn() > manifest.expiresAt) {
      try {
        await fetchFn(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folder.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {}
      const err = new Error(`El código ${code} expiró (más de 48 horas).`);
      err.code = 'CODE_EXPIRED';
      throw err;
    }

    const items = Array.isArray(manifest.items) ? manifest.items : [];
    const totalBytes = items.reduce((sum, it) => sum + (Number(it.size) || 0), 0);
    let transferredBytes = 0;
    const downloadedFiles = [];
    let tendederoCount = 0;

    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      const remoteFile = sanitizeFilename(it.remoteFile || '');
      const entry = byName.get(remoteFile);
      if (!entry) {
        throw new Error(`Archivo faltante en Drive: ${remoteFile}`);
      }

      const buf = await gdriveDownloadBuffer(token, entry.id);
      transferredBytes += buf.length;

      if (it.kind === 'tendedero-text') {
        if (typeof opts.onDeliverTendederoText === 'function') {
          await opts.onDeliverTendederoText(buf.toString('utf8'));
        }
        tendederoCount += 1;
      } else if (it.kind === 'tendedero-image') {
        if (typeof opts.onDeliverTendederoImage === 'function') {
          await opts.onDeliverTendederoImage(buf);
        }
        tendederoCount += 1;
      } else {
        const targetPath = resolveUniqueFilePath(downloadsDir, it.name || remoteFile);
        const tmpPart = `${targetPath}.part`;
        try {
          fs.writeFileSync(tmpPart, buf);
          fs.renameSync(tmpPart, targetPath);
        } catch (err) {
          if (fs.existsSync(tmpPart)) {
            try { fs.unlinkSync(tmpPart); } catch {}
          }
          throw err;
        }
        downloadedFiles.push({
          name: path.basename(targetPath),
          path: targetPath,
          size: buf.length,
        });
      }

      if (typeof opts.onProgress === 'function') {
        opts.onProgress({
          phase: 'download',
          index: i + 1,
          totalItems: items.length,
          transferredBytes,
          totalBytes: Math.max(totalBytes, transferredBytes, 1),
          percent: Math.min(100, Math.round((transferredBytes / Math.max(totalBytes, 1)) * 100)),
        });
      }
    }

    return {
      code,
      senderHostname: manifest.senderHostname || 'Desconocido',
      downloadedFiles,
      tendederoCount,
    };
  }

  // ─── SFTP Fallback ──────────────────────────────────────────────────────────
  async function withClient(config, fn) {
    const client = createSftpClient();
    await client.connect(buildSftpConnectOpts(config));
    try {
      return await fn(client);
    } finally {
      try {
        await client.end();
      } catch {}
    }
  }

  async function ensureBolsaRoot(client, config) {
    const base = normalizeRemoteBase(config.remoteBasePath);
    const root = joinPosix(base, BOLSA_SUBDIR);
    try {
      await client.mkdir(root, true);
    } catch {}
    return root;
  }

  async function testConnection(config) {
    if (isGDriveOAuth(config)) {
      return gdriveTestConnection(config);
    }
    return withClient(config, async (client) => {
      const root = await ensureBolsaRoot(client, config);
      const probePath = joinPosix(root, `.probe-${Date.now()}.tmp`);
      await client.put(Buffer.from('ok'), probePath);
      await client.delete(probePath);
      return { ok: true, remoteRoot: root };
    });
  }

  async function purgeExpiredWithClient(client, config) {
    const base = normalizeRemoteBase(config.remoteBasePath);
    const root = joinPosix(base, BOLSA_SUBDIR);
    if (!(await client.exists(root))) return 0;

    const entries = await client.list(root);
    const now = nowFn();
    let purged = 0;

    for (const entry of entries) {
      if (entry.type !== 'd' || !normalizeCode(entry.name)) continue;
      const folder = joinPosix(root, entry.name);
      const manifestPath = joinPosix(folder, 'manifest.json');
      try {
        if (!(await client.exists(manifestPath))) continue;
        const raw = await client.get(manifestPath);
        const manifest = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
        if (typeof manifest.expiresAt === 'number' && now > manifest.expiresAt) {
          await client.rmdir(folder, true);
          purged += 1;
        }
      } catch {}
    }
    return purged;
  }

  async function purgeExpired(config) {
    if (isGDriveOAuth(config)) {
      return gdrivePurgeExpired(config);
    }
    return withClient(config, (client) => purgeExpiredWithClient(client, config));
  }

  async function uploadItems(config, items, opts = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('La Bolsa está vacía.');
    }
    if (isGDriveOAuth(config)) {
      return gdriveUploadItems(config, items, opts);
    }

    const { onProgress } = opts;
    return withClient(config, async (client) => {
      const base = normalizeRemoteBase(config.remoteBasePath);
      const root = joinPosix(base, BOLSA_SUBDIR);
      const code = generateCode();
      const transferDir = joinPosix(root, code);
      try {
        await client.mkdir(transferDir, false);
      } catch {
        try {
          await client.mkdir(root, false);
        } catch {}
        await client.mkdir(transferDir, false);
      }

      const createdAt = nowFn();
      const expiresAt = createdAt + TTL_48H_MS;
      const totalBytes = items.reduce((sum, it) => sum + (Number(it.size) || 0), 0);
      let transferredBytes = 0;

      const manifestItems = [];

      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        const safeName = sanitizeFilename(it.name || `item-${i}`);
        const remoteFile = `${i}-${safeName}`;
        const remotePath = joinPosix(transferDir, remoteFile);

        if (it.kind === 'tendedero-text') {
          const buf = Buffer.from(it.text || '', 'utf8');
          await client.put(buf, remotePath);
          transferredBytes += buf.length;
          manifestItems.push({
            id: it.id || `item-${i}`,
            kind: 'tendedero-text',
            name: safeName,
            remoteFile,
            size: buf.length,
          });
        } else {
          if (!it.filePath || !fs.existsSync(it.filePath)) {
            throw new Error(`Archivo no encontrado: ${it.name || it.filePath}`);
          }
          await client.put(it.filePath, remotePath);
          const statSize = fs.statSync(it.filePath).size;
          transferredBytes += statSize;
          manifestItems.push({
            id: it.id || `item-${i}`,
            kind: it.kind === 'tendedero-image' ? 'tendedero-image' : 'file',
            name: safeName,
            remoteFile,
            size: statSize,
          });
        }

        if (typeof onProgress === 'function') {
          onProgress({
            phase: 'upload',
            index: i + 1,
            totalItems: items.length,
            transferredBytes,
            totalBytes: Math.max(totalBytes, transferredBytes, 1),
            percent: Math.min(100, Math.round((transferredBytes / Math.max(totalBytes, 1)) * 100)),
          });
        }
      }

      const manifest = {
        version: 1,
        code,
        createdAt,
        expiresAt,
        senderHostname: hostnameFn(),
        senderPlatform: platformFn(),
        items: manifestItems,
      };
      await client.put(Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), joinPosix(transferDir, 'manifest.json'));

      return {
        code,
        createdAt,
        expiresAt,
        itemCount: manifestItems.length,
        totalBytes: transferredBytes,
      };
    });
  }

  async function downloadByCode(config, rawCode, opts = {}) {
    const code = normalizeCode(rawCode);
    if (!code) {
      const err = new Error('Código inválido. Debe tener 6 caracteres alfanuméricos.');
      err.code = 'INVALID_CODE';
      throw err;
    }

    if (isGDriveOAuth(config)) {
      return gdriveDownloadByCode(config, code, opts);
    }

    const downloadsDir = opts.downloadsDir;
    if (!downloadsDir) {
      throw new Error('Falta carpeta de destino (downloadsDir).');
    }

    return withClient(config, async (client) => {
      const base = normalizeRemoteBase(config.remoteBasePath);
      const transferDir = joinPosix(base, BOLSA_SUBDIR, code);
      const manifestPath = joinPosix(transferDir, 'manifest.json');

      let rawManifest;
      try {
        rawManifest = await client.get(manifestPath);
      } catch {
        const err = new Error(`No existe ningún envío con el código ${code}.`);
        err.code = 'CODE_NOT_FOUND';
        throw err;
      }
      const manifest = JSON.parse(
        Buffer.isBuffer(rawManifest) ? rawManifest.toString('utf8') : String(rawManifest)
      );

      if (typeof manifest.expiresAt === 'number' && nowFn() > manifest.expiresAt) {
        try {
          await client.rmdir(transferDir, true);
        } catch {}
        const err = new Error(`El código ${code} expiró (más de 48 horas).`);
        err.code = 'CODE_EXPIRED';
        throw err;
      }

      const items = Array.isArray(manifest.items) ? manifest.items : [];
      const totalBytes = items.reduce((sum, it) => sum + (Number(it.size) || 0), 0);
      let transferredBytes = 0;

      const downloadedFiles = [];
      let tendederoCount = 0;

      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        const remoteFile = sanitizeFilename(it.remoteFile || '');
        const remotePath = joinPosix(transferDir, remoteFile);

        if (it.kind === 'tendedero-text') {
          const buf = await client.get(remotePath);
          const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
          transferredBytes += Buffer.byteLength(text, 'utf8');
          if (typeof opts.onDeliverTendederoText === 'function') {
            await opts.onDeliverTendederoText(text);
          }
          tendederoCount += 1;
        } else if (it.kind === 'tendedero-image') {
          const rawBuf = await client.get(remotePath);
          const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
          transferredBytes += buf.length;
          if (typeof opts.onDeliverTendederoImage === 'function') {
            await opts.onDeliverTendederoImage(buf);
          }
          tendederoCount += 1;
        } else {
          const targetPath = resolveUniqueFilePath(downloadsDir, it.name || remoteFile);
          const tmpPart = `${targetPath}.part`;
          try {
            await client.get(remotePath, tmpPart);
            fs.renameSync(tmpPart, targetPath);
          } catch (err) {
            if (fs.existsSync(tmpPart)) {
              try { fs.unlinkSync(tmpPart); } catch {}
            }
            throw err;
          }
          const statSize = fs.existsSync(targetPath) ? fs.statSync(targetPath).size : (Number(it.size) || 0);
          transferredBytes += statSize;
          downloadedFiles.push({ name: path.basename(targetPath), path: targetPath, size: statSize });
        }

        if (typeof opts.onProgress === 'function') {
          opts.onProgress({
            phase: 'download',
            index: i + 1,
            totalItems: items.length,
            transferredBytes,
            totalBytes: Math.max(totalBytes, transferredBytes, 1),
            percent: Math.min(100, Math.round((transferredBytes / Math.max(totalBytes, 1)) * 100)),
          });
        }
      }

      return {
        code,
        senderHostname: manifest.senderHostname || 'Desconocido',
        downloadedFiles,
        tendederoCount,
      };
    });
  }

  return {
    testConnection,
    uploadItems,
    downloadByCode,
    purgeExpired,
  };
}

module.exports = {
  TTL_48H_MS,
  BOLSA_SUBDIR,
  generateCode,
  normalizeCode,
  createBolsaCloudService,
};
