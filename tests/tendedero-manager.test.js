const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createTendederoStore } = require('../lib/tendedero-manager');

test('createTendederoStore saves, deduplicates, sorts newest-first, and prunes >24h captures', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tendedero-test-'));
  try {
    let now = 1_700_000_000_000;
    const store = createTendederoStore(tmpDir, { nowFn: () => now });

    const imgA = Buffer.from('fake-png-A');
    const imgB = Buffer.from('fake-png-B');

    const added1 = store.addImageBuffer(imgA);
    assert.equal(added1.added, true);

    // Duplicate buffer should be ignored
    const dup = store.addImageBuffer(imgA);
    assert.equal(dup.added, false);

    now += 5000;
    const added2 = store.addImageBuffer(imgB);
    assert.equal(added2.added, true);

    const list = store.listCaptures();
    assert.equal(list.length, 2);
    // Newest first
    assert.ok(list[0].createdAt >= list[1].createdAt);
    assert.equal(list[0].id, added2.capture.id);

    // Advance > 24h and prune
    now += 24 * 60 * 60 * 1000 + 1000;
    store.pruneExpired();
    assert.equal(store.listCaptures().length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createTendederoStore deletes single capture and clears all', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tendedero-del-'));
  try {
    const store = createTendederoStore(tmpDir);
    const a = store.addImageBuffer(Buffer.from('img1'));
    const b = store.addImageBuffer(Buffer.from('img2'));
    assert.equal(store.listCaptures().length, 2);

    assert.equal(store.deleteCapture(a.capture.id), true);
    assert.equal(store.listCaptures().length, 1);
    assert.equal(store.listCaptures()[0].id, b.capture.id);

    store.clearAll();
    assert.equal(store.listCaptures().length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
