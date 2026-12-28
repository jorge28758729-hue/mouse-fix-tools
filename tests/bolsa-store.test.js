const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createBolsaStore,
  sanitizeFilename,
  resolveUniqueFilePath,
} = require('../lib/bolsa-store');

test('sanitizeFilename strips directory traversal and unsafe characters', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('C:\\Windows\\System32\\cmd.exe'), 'cmd.exe');
  assert.equal(sanitizeFilename('report:final*?.pdf'), 'report_final__.pdf');
  assert.equal(sanitizeFilename('   '), 'archivo');
  assert.equal(sanitizeFilename('..'), 'archivo');
});

test('resolveUniqueFilePath appends incremental suffixes when file exists', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolsa-uniq-'));
  try {
    const p1 = resolveUniqueFilePath(tmpDir, 'foto.png');
    assert.equal(p1, path.join(tmpDir, 'foto.png'));
    fs.writeFileSync(p1, '1');

    const p2 = resolveUniqueFilePath(tmpDir, 'foto.png');
    assert.equal(p2, path.join(tmpDir, 'foto (1).png'));
    fs.writeFileSync(p2, '2');

    const p3 = resolveUniqueFilePath(tmpDir, 'foto.png');
    assert.equal(p3, path.join(tmpDir, 'foto (2).png'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createBolsaStore accumulates files and tendedero items, deduplicates, removes, and clears', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolsa-store-'));
  try {
    const sampleFile = path.join(tmpDir, 'hola.txt');
    fs.writeFileSync(sampleFile, 'contenido de prueba');

    const store = createBolsaStore();

    const f1 = store.addFile(sampleFile);
    assert.equal(f1.added, true);
    assert.equal(f1.item.kind, 'file');
    assert.equal(f1.item.name, 'hola.txt');
    assert.equal(f1.item.size, Buffer.byteLength('contenido de prueba'));

    // Duplicate file ignored
    assert.equal(store.addFile(sampleFile).added, false);

    // Tendedero text item
    const t1 = store.addTendederoItem({ id: 'txt-1', kind: 'text', text: 'hola mundo' });
    assert.equal(t1.added, true);
    assert.equal(t1.item.kind, 'tendedero-text');
    assert.equal(store.addTendederoItem({ id: 'txt-1', kind: 'text', text: 'hola mundo' }).added, false);

    // Tendedero image item
    const imgPath = path.join(tmpDir, 'cap-1.png');
    fs.writeFileSync(imgPath, Buffer.from('fake-png'));
    const i1 = store.addTendederoItem({ id: 'cap-1', kind: 'image', filePath: imgPath });
    assert.equal(i1.added, true);
    assert.equal(i1.item.kind, 'tendedero-image');

    assert.equal(store.listItems().length, 3);

    assert.equal(store.removeItem(t1.item.id), true);
    assert.equal(store.listItems().length, 2);

    store.clear();
    assert.equal(store.listItems().length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
