const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  TTL_48H_MS,
  generateCode,
  normalizeCode,
  createBolsaCloudService,
} = require('../lib/bolsa-cloud');

function createMockSftp() {
  const dirs = new Set(['/gdrive']);
  const files = new Map();
  let connected = false;

  return {
    dirs,
    files,
    async connect() {
      connected = true;
    },
    async end() {
      connected = false;
    },
    async exists(p) {
      if (dirs.has(p)) return 'd';
      if (files.has(p)) return '-';
      return false;
    },
    async mkdir(p, recursive) {
      if (recursive) {
        const parts = p.split('/').filter(Boolean);
        let cur = '';
        for (const part of parts) {
          cur += `/${part}`;
          dirs.add(cur);
        }
      } else {
        const parent = p.slice(0, p.lastIndexOf('/')) || '/';
        if (!dirs.has(parent)) {
          throw new Error(`Parent directory does not exist: ${parent}`);
        }
        dirs.add(p);
      }
    },
    async put(src, remotePath) {
      if (!connected) throw new Error('Not connected');
      if (Buffer.isBuffer(src)) {
        files.set(remotePath, Buffer.from(src));
      } else if (typeof src === 'string') {
        files.set(remotePath, fs.readFileSync(src));
      } else {
        throw new Error('Unsupported put source');
      }
    },
    async get(remotePath, dst) {
      if (!connected) throw new Error('Not connected');
      if (!files.has(remotePath)) throw new Error(`No such file: ${remotePath}`);
      const buf = files.get(remotePath);
      if (typeof dst === 'string') {
        fs.writeFileSync(dst, buf);
        return dst;
      }
      return Buffer.from(buf);
    },
    async list(dirPath) {
      const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
      const seen = new Set();
      const entries = [];
      for (const d of dirs) {
        if (d.startsWith(prefix)) {
          const rest = d.slice(prefix.length);
          if (rest && !rest.includes('/') && !seen.has(rest)) {
            seen.add(rest);
            entries.push({ type: 'd', name: rest });
          }
        }
      }
      for (const f of files.keys()) {
        if (f.startsWith(prefix)) {
          const rest = f.slice(prefix.length);
          if (rest && !rest.includes('/') && !seen.has(rest)) {
            seen.add(rest);
            entries.push({ type: '-', name: rest });
          }
        }
      }
      return entries;
    },
    async rmdir(dirPath, recursive) {
      if (!recursive) {
        dirs.delete(dirPath);
        return;
      }
      const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
      for (const d of [...dirs]) {
        if (d === dirPath || d.startsWith(prefix)) dirs.delete(d);
      }
      for (const f of [...files.keys()]) {
        if (f.startsWith(prefix)) files.delete(f);
      }
    },
    async delete(filePath) {
      files.delete(filePath);
    },
  };
}

test('generateCode and normalizeCode enforce 6-char unambiguous uppercase codes', () => {
  const code = generateCode();
  assert.match(code, /^[A-Z0-9]{6}$/);
  assert.equal(normalizeCode('  7k9p2a '), '7K9P2A');
  assert.equal(normalizeCode('../etc'), null);
  assert.equal(normalizeCode('12345'), null);
  assert.equal(normalizeCode('1234567'), null);
  assert.equal(normalizeCode('AB-123'), null);
});

test('uploadItems and downloadByCode transfer files and tendedero items with 48h TTL', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolsa-cloud-'));
  const mockSftp = createMockSftp();
  let now = 1_700_000_000_000;

  try {
    const srcFile = path.join(tmpDir, 'contrato.txt');
    fs.writeFileSync(srcFile, 'contenido del contrato');
    const imgFile = path.join(tmpDir, 'captura.png');
    fs.writeFileSync(imgFile, Buffer.from('png-binary-data'));

    const cloud = createBolsaCloudService({
      createSftpClient: () => mockSftp,
      nowFn: () => now,
      hostnameFn: () => 'PC-EMISOR',
      platformFn: () => 'win32',
    });

    const cfg = {
      host: 'creative.net.ar',
      port: 22,
      username: 'debian',
      password: 'secret',
      remoteBasePath: '/gdrive',
    };

    const items = [
      { id: '1', kind: 'file', name: 'contrato.txt', filePath: srcFile, size: 22 },
      { id: '2', kind: 'tendedero-text', name: 'nota.txt', text: 'texto del tendedero', size: 19 },
      { id: '3', kind: 'tendedero-image', name: 'captura.png', filePath: imgFile, size: 15 },
    ];

    const progressEvents = [];
    const uploaded = await cloud.uploadItems(cfg, items, {
      onProgress: (p) => progressEvents.push(p),
    });

    assert.match(uploaded.code, /^[A-Z0-9]{6}$/);
    assert.equal(uploaded.expiresAt, now + TTL_48H_MS);
    assert.equal(uploaded.itemCount, 3);
    assert.ok(progressEvents.length > 0);

    const downloadsDir = path.join(tmpDir, 'downloads');
    fs.mkdirSync(downloadsDir);

    const deliveredTexts = [];
    const deliveredImages = [];

    const downloaded = await cloud.downloadByCode(cfg, uploaded.code.toLowerCase(), {
      downloadsDir,
      onDeliverTendederoText: async (txt) => deliveredTexts.push(txt),
      onDeliverTendederoImage: async (buf) => deliveredImages.push(buf),
    });

    assert.equal(downloaded.code, uploaded.code);
    assert.equal(downloaded.senderHostname, 'PC-EMISOR');
    assert.equal(downloaded.downloadedFiles.length, 1);
    assert.equal(
      fs.readFileSync(downloaded.downloadedFiles[0].path, 'utf8'),
      'contenido del contrato'
    );
    assert.deepEqual(deliveredTexts, ['texto del tendedero']);
    assert.equal(deliveredImages.length, 1);
    assert.equal(deliveredImages[0].toString(), 'png-binary-data');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('downloadByCode rejects expired codes (>48h) and deletes remote folder, and purgeExpired cleans old folders', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolsa-exp-'));
  const mockSftp = createMockSftp();
  let now = 1_700_000_000_000;

  try {
    const srcFile = path.join(tmpDir, 'old.txt');
    fs.writeFileSync(srcFile, 'old');

    const cloud = createBolsaCloudService({
      createSftpClient: () => mockSftp,
      nowFn: () => now,
      hostnameFn: () => 'PC-A',
      platformFn: () => 'darwin',
    });

    const cfg = {
      host: 'creative.net.ar',
      port: 22,
      username: 'debian',
      password: 'secret',
      remoteBasePath: '/gdrive',
    };

    const up1 = await cloud.uploadItems(cfg, [
      { id: '1', kind: 'file', name: 'old.txt', filePath: srcFile, size: 3 },
    ]);

    // Advance 49 hours -> expired
    now += TTL_48H_MS + 3600_000;

    await assert.rejects(
      () => cloud.downloadByCode(cfg, up1.code, { downloadsDir: tmpDir }),
      (err) => err.code === 'CODE_EXPIRED'
    );
    assert.equal(mockSftp.dirs.has(`/gdrive/mousefix-bolsa/${up1.code}`), false);

    // Upload two more: one expires, one stays valid
    const upOld = await cloud.uploadItems(cfg, [
      { id: '2', kind: 'file', name: 'old.txt', filePath: srcFile, size: 3 },
    ]);
    now += TTL_48H_MS - 1000;
    const upFresh = await cloud.uploadItems(cfg, [
      { id: '3', kind: 'file', name: 'old.txt', filePath: srcFile, size: 3 },
    ]);
    now += 2000; // upOld is now expired, upFresh is valid

    const purged = await cloud.purgeExpired(cfg);
    assert.equal(purged, 1);
    assert.equal(mockSftp.dirs.has(`/gdrive/mousefix-bolsa/${upOld.code}`), false);
    assert.equal(mockSftp.dirs.has(`/gdrive/mousefix-bolsa/${upFresh.code}`), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
