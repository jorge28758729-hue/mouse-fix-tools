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

function createBolsaCloudService(options = {}) {
  const createSftpClient = options.createSftpClient || (() => new SftpClient());
  const nowFn = options.nowFn || (() => Date.now());
  const hostnameFn = options.hostnameFn || (() => os.hostname());
  const platformFn = options.platformFn || (() => process.platform);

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
    const baseExists = await client.exists(base);
    if (!baseExists) {
      throw new Error(`La ruta remota no existe: ${base}`);
    }
    const root = joinPosix(base, BOLSA_SUBDIR);
    if (!(await client.exists(root))) {
      await client.mkdir(root, true);
    }
    return root;
  }

  async function testConnection(config) {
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
      } catch {
        // Skip unreadable entries without aborting purge
      }
    }
    return purged;
  }

  async function purgeExpired(config) {
    return withClient(config, (client) => purgeExpiredWithClient(client, config));
  }

  async function uploadItems(config, items, { onProgress } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('La Bolsa está vacía.');
    }

    return withClient(config, async (client) => {
      const root = await ensureBolsaRoot(client, config);

      let code = generateCode();
      let transferDir = joinPosix(root, code);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        if (!(await client.exists(transferDir))) break;
        code = generateCode();
        transferDir = joinPosix(root, code);
      }
      await client.mkdir(transferDir, true);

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

      // Best-effort lazy cleanup of expired folders
      try {
        await purgeExpiredWithClient(client, config);
      } catch {}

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

    const downloadsDir = opts.downloadsDir;
    if (!downloadsDir) {
      throw new Error('Falta carpeta de destino (downloadsDir).');
    }

    return withClient(config, async (client) => {
      const base = normalizeRemoteBase(config.remoteBasePath);
      const transferDir = joinPosix(base, BOLSA_SUBDIR, code);
      const manifestPath = joinPosix(transferDir, 'manifest.json');

      if (!(await client.exists(manifestPath))) {
        const err = new Error(`No existe ningún envío con el código ${code}.`);
        err.code = 'CODE_NOT_FOUND';
        throw err;
      }

      const rawManifest = await client.get(manifestPath);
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
