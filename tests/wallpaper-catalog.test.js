const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');

const {
  WALLPAPER_CATALOG,
  isValidVideoFile,
  sanitizeWallpaperConfig,
  getCatalogWithStatus,
  downloadCatalogItem,
  deleteCatalogItem,
} = require('../lib/wallpaper-catalog');

test('isValidVideoFile accepts mp4, mov, m4v case-insensitively and rejects others', () => {
  assert.equal(isValidVideoFile('/Users/test/video.mp4'), true);
  assert.equal(isValidVideoFile('/Users/test/video.MOV'), true);
  assert.equal(isValidVideoFile('/Users/test/clip.m4v'), true);
  assert.equal(isValidVideoFile('/Users/test/image.png'), false);
  assert.equal(isValidVideoFile('/Users/test/notes.txt'), false);
  assert.equal(isValidVideoFile(''), false);
  assert.equal(isValidVideoFile(null), false);
});

test('sanitizeWallpaperConfig normalizes defaults and invalid values', () => {
  const clean = sanitizeWallpaperConfig({
    enabled: 'yes',
    videoPath: 123,
    gravity: 'invalid-gravity',
    smartPause: false,
    activeCatalogId: 'aurora-boreal',
  });
  assert.deepEqual(clean, {
    enabled: false,
    videoPath: '',
    gravity: 'fill',
    smartPause: false,
    activeCatalogId: 'aurora-boreal',
  });
});

test('getCatalogWithStatus marks downloaded items based on non-empty .mp4 file', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-wp-test-'));
  try {
    assert.ok(Array.isArray(WALLPAPER_CATALOG) && WALLPAPER_CATALOG.length >= 4);
    const firstId = WALLPAPER_CATALOG[0].id;
    fs.writeFileSync(path.join(tmpDir, `${firstId}.mp4`), Buffer.from('fake-mp4-bytes'));

    const list = getCatalogWithStatus(tmpDir);
    const first = list.find((item) => item.id === firstId);
    const second = list.find((item) => item.id === WALLPAPER_CATALOG[1].id);

    assert.equal(first.downloaded, true);
    assert.equal(first.localPath, path.join(tmpDir, `${firstId}.mp4`));
    assert.equal(second.downloaded, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('downloadCatalogItem downloads file atomically with progress and deleteCatalogItem removes it', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-wp-dl-'));
  const payload = Buffer.alloc(1024 * 64, 0x41);

  const server = http.createServer((req, res) => {
    if (req.url === '/ok.mp4') {
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': String(payload.length),
      });
      res.end(payload);
    } else {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const firstId = WALLPAPER_CATALOG[0].id;
    const progressEvents = [];

    const result = await downloadCatalogItem(firstId, tmpDir, {
      overrideUrl: `http://127.0.0.1:${port}/ok.mp4`,
      onProgress: (pct) => progressEvents.push(pct),
    });

    assert.equal(result.ok, true);
    assert.equal(fs.existsSync(result.filePath), true);
    assert.equal(fs.existsSync(`${result.filePath}.tmp`), false);
    assert.equal(fs.readFileSync(result.filePath).length, payload.length);
    assert.ok(progressEvents.includes(100));

    const failResult = await downloadCatalogItem(firstId, tmpDir, {
      overrideUrl: `http://127.0.0.1:${port}/missing.mp4`,
    });
    assert.equal(failResult.ok, false);
    assert.equal(fs.existsSync(path.join(tmpDir, `${firstId}.mp4.tmp`)), false);

    const del = deleteCatalogItem(firstId, tmpDir);
    assert.equal(del.deleted, true);
    assert.equal(fs.existsSync(result.filePath), false);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
