const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { createBolsaLanService } = require('../lib/bolsa-lan');

test('peer registry tracks peers, ignores self, and expires stale peers after 12s', () => {
  let now = 1_700_000_000_000;
  const updates = [];
  const lan = createBolsaLanService({
    udpEnabled: false,
    httpPort: 0,
    nowFn: () => now,
    hostnameFn: () => 'MY-PC',
    onPeersUpdated: (peers) => updates.push(peers),
  });

  // Ignore self
  lan.handleBeacon({ id: lan.id, hostname: 'MY-PC', platform: 'win32', httpPort: 45892 }, '192.168.1.10');
  assert.equal(lan.listPeers().length, 0);

  // Add remote Mac peer
  lan.handleBeacon({ id: 'peer-mac-1', hostname: 'MacBook-Pro', platform: 'darwin', httpPort: 45892 }, '192.168.1.25');
  assert.equal(lan.listPeers().length, 1);
  assert.equal(lan.listPeers()[0].hostname, 'MacBook-Pro');
  assert.equal(lan.listPeers()[0].ip, '192.168.1.25');

  // Advance 13s -> expires
  now += 13_000;
  lan.prunePeers();
  assert.equal(lan.listPeers().length, 0);
});

test('LAN loopback transfer delivers files to downloadsDir and tendedero items to clipboard callbacks', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolsa-lan-'));
  const downloadsDir = path.join(tmpDir, 'downloads');
  fs.mkdirSync(downloadsDir);

  const deliveredTexts = [];
  const deliveredImages = [];
  const completedEvents = [];

  const sender = createBolsaLanService({
    udpEnabled: false,
    httpPort: 0,
    hostnameFn: () => 'PC-EMISOR',
    platformFn: () => 'win32',
    downloadsDir,
  });

  const receiver = createBolsaLanService({
    udpEnabled: false,
    httpPort: 0,
    hostnameFn: () => 'MAC-RECEPTOR',
    platformFn: () => 'darwin',
    downloadsDir,
    onIncomingOffer: async () => true,
    onDeliverTendederoText: async (t) => deliveredTexts.push(t),
    onDeliverTendederoImage: async (b) => deliveredImages.push(b),
    onTransferCompleted: (info) => completedEvents.push(info),
  });

  try {
    await sender.start();
    const rxInfo = await receiver.start();

    const sampleFile = path.join(tmpDir, 'presentacion.pdf');
    fs.writeFileSync(sampleFile, 'PDF-FAKE-BYTES-12345');
    const imgFile = path.join(tmpDir, 'clip.png');
    fs.writeFileSync(imgFile, Buffer.from('PNG-BYTES-XYZ'));

    const peer = {
      id: receiver.id,
      hostname: 'MAC-RECEPTOR',
      platform: 'darwin',
      ip: '127.0.0.1',
      httpPort: rxInfo.httpPort,
    };

    const items = [
      { id: '1', kind: 'file', name: '../../presentacion.pdf', filePath: sampleFile, size: 20 },
      { id: '2', kind: 'tendedero-text', name: 'nota.txt', text: 'copiado desde tendedero', size: 23 },
      { id: '3', kind: 'tendedero-image', name: 'clip.png', filePath: imgFile, size: 13 },
    ];

    const result = await sender.sendToPeer(peer, items);
    assert.equal(result.accepted, true);
    assert.equal(result.sentCount, 3);

    // File must be sanitized inside downloadsDir (no traversal)
    const savedPath = path.join(downloadsDir, 'presentacion.pdf');
    assert.equal(fs.existsSync(savedPath), true);
    assert.equal(fs.readFileSync(savedPath, 'utf8'), 'PDF-FAKE-BYTES-12345');
    assert.equal(fs.existsSync(`${savedPath}.part`), false);

    assert.deepEqual(deliveredTexts, ['copiado desde tendedero']);
    assert.equal(deliveredImages.length, 1);
    assert.equal(deliveredImages[0].toString(), 'PNG-BYTES-XYZ');
    assert.equal(completedEvents.length, 1);
  } finally {
    await sender.stop();
    await receiver.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LAN transfer rejects when user declines offer or token is invalid', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolsa-lan-rej-'));
  const receiver = createBolsaLanService({
    udpEnabled: false,
    httpPort: 0,
    downloadsDir: tmpDir,
    onIncomingOffer: async () => false,
  });
  const sender = createBolsaLanService({
    udpEnabled: false,
    httpPort: 0,
    downloadsDir: tmpDir,
  });

  try {
    await sender.start();
    const rxInfo = await receiver.start();
    const peer = {
      id: receiver.id,
      hostname: 'RX',
      platform: 'win32',
      ip: '127.0.0.1',
      httpPort: rxInfo.httpPort,
    };

    const res = await sender.sendToPeer(peer, [
      { id: '1', kind: 'tendedero-text', name: 'a.txt', text: 'hola', size: 4 },
    ]);
    assert.equal(res.accepted, false);

    // Direct upload without valid token returns 403
    const statusCode = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: rxInfo.httpPort,
          path: '/bolsa/upload/fake-id/0',
          method: 'POST',
          headers: { 'X-Bolsa-Token': 'bad-token' },
        },
        (resp) => resolve(resp.statusCode)
      );
      req.on('error', reject);
      req.end('data');
    });
    assert.equal(statusCode, 403);
  } finally {
    await sender.stop();
    await receiver.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
