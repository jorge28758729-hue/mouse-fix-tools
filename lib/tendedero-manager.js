const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

function createTendederoStore(dirPath, options = {}) {
  const nowFn = options.nowFn || (() => Date.now());
  const metaPath = path.join(dirPath, 'captures.json');

  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }

  let items = [];
  let lastImageHash = '';
  let lastTextHash = '';

  function isValidItem(it) {
    if (!it || !it.id) return false;
    if (it.kind === 'text') return typeof it.text === 'string' && it.text.length > 0;
    return Boolean(it.filePath && fs.existsSync(it.filePath));
  }

  function load() {
    try {
      if (fs.existsSync(metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (Array.isArray(parsed)) {
          items = parsed.filter(isValidItem);
        }
      }
    } catch {
      items = [];
    }
    pruneExpired();
  }

  function save() {
    try {
      fs.writeFileSync(metaPath, JSON.stringify(items, null, 2));
    } catch {}
  }

  function pruneExpired() {
    const cutoff = nowFn() - MAX_AGE_MS;
    const kept = [];
    for (const item of items) {
      if (item.createdAt >= cutoff && isValidItem(item)) {
        kept.push(item);
      } else if (item.filePath) {
        try {
          if (fs.existsSync(item.filePath)) fs.unlinkSync(item.filePath);
        } catch {}
      }
    }
    if (kept.length !== items.length) {
      items = kept;
      save();
    }
  }

  function addImageBuffer(pngBuffer) {
    if (!pngBuffer || pngBuffer.length === 0) return { added: false };
    const hash = crypto.createHash('sha1').update(pngBuffer).digest('hex');
    if (hash === lastImageHash || items.some((it) => it.kind !== 'text' && it.hash === hash)) {
      lastImageHash = hash;
      return { added: false };
    }
    lastImageHash = hash;

    const ts = nowFn();
    const id = `cap-${ts}-${hash.slice(0, 6)}`;
    const filePath = path.join(dirPath, `${id}.png`);
    fs.writeFileSync(filePath, pngBuffer);

    const capture = { id, kind: 'image', hash, createdAt: ts, filePath };
    items.unshift(capture);
    pruneExpired();
    save();
    return { added: true, capture };
  }

  function addText(rawText) {
    if (typeof rawText !== 'string') return { added: false };
    const trimmed = rawText.trim();
    if (!trimmed) return { added: false };
    const hash = crypto.createHash('sha1').update(rawText, 'utf8').digest('hex');
    if (hash === lastTextHash || items.some((it) => it.kind === 'text' && it.hash === hash)) {
      lastTextHash = hash;
      return { added: false };
    }
    lastTextHash = hash;

    const ts = nowFn();
    const id = `txt-${ts}-${hash.slice(0, 6)}`;
    const capture = { id, kind: 'text', hash, createdAt: ts, text: rawText.slice(0, 10000) };
    items.unshift(capture);
    pruneExpired();
    save();
    return { added: true, capture };
  }

  function listCaptures() {
    pruneExpired();
    return [...items].sort((a, b) => b.createdAt - a.createdAt);
  }

  function deleteCapture(id) {
    const idx = items.findIndex((it) => it.id === id);
    if (idx === -1) return false;
    const [removed] = items.splice(idx, 1);
    try {
      if (removed.filePath && fs.existsSync(removed.filePath)) {
        fs.unlinkSync(removed.filePath);
      }
    } catch {}
    save();
    return true;
  }

  function clearAll() {
    for (const it of items) {
      try {
        if (it.filePath && fs.existsSync(it.filePath)) fs.unlinkSync(it.filePath);
      } catch {}
    }
    items = [];
    lastImageHash = '';
    lastTextHash = '';
    save();
  }

  load();

  return {
    addImageBuffer,
    addText,
    listCaptures,
    deleteCapture,
    clearAll,
    pruneExpired,
  };
}

module.exports = {
  MAX_AGE_MS,
  createTendederoStore,
};
