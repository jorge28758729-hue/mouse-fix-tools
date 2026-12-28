const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/**
 * Sanitize an incoming filename so it cannot escape the target directory
 * or contain OS-illegal characters.
 */
function sanitizeFilename(rawName) {
  if (typeof rawName !== 'string') return 'archivo';
  // Handle both POSIX and Windows separators regardless of host OS
  const parts = rawName.split(/[\\/]+/);
  let base = parts[parts.length - 1] || '';
  base = base.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/^\.+|\.+$/g, '').trim();
  if (!base || base === '.' || base === '..') return 'archivo';
  return base.slice(0, 180);
}

/**
 * Resolve a collision-free path inside `dirPath` by appending " (1)", " (2)", etc.
 */
function resolveUniqueFilePath(dirPath, rawFilename) {
  const safeName = sanitizeFilename(rawFilename);
  const ext = path.extname(safeName);
  const stem = ext ? safeName.slice(0, -ext.length) : safeName;

  let candidate = path.join(dirPath, safeName);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dirPath, `${stem} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

/**
 * In-memory queue for the Bolsa drop bag (local files + Tendedero captures).
 */
function createBolsaStore() {
  const items = [];

  function addFile(filePath) {
    if (typeof filePath !== 'string' || !filePath.trim()) return { added: false, reason: 'INVALID_PATH' };
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) return { added: false, reason: 'NOT_FOUND' };

    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return { added: false, reason: 'NOT_A_FILE' };

    if (items.some((it) => it.kind === 'file' && it.filePath === resolved)) {
      return { added: false, reason: 'DUPLICATE' };
    }

    const id = `file-${crypto.randomUUID()}`;
    const item = {
      id,
      kind: 'file',
      name: sanitizeFilename(path.basename(resolved)),
      filePath: resolved,
      size: stat.size,
      addedAt: Date.now(),
    };
    items.push(item);
    return { added: true, item };
  }

  function addTendederoItem(capture) {
    if (!capture || !capture.id) return { added: false, reason: 'INVALID_CAPTURE' };

    if (capture.kind === 'text') {
      const text = typeof capture.text === 'string' ? capture.text : '';
      if (!text.trim()) return { added: false, reason: 'EMPTY_TEXT' };

      if (items.some((it) => it.kind === 'tendedero-text' && it.sourceId === capture.id)) {
        return { added: false, reason: 'DUPLICATE' };
      }

      const preview = text.trim().replace(/\s+/g, ' ').slice(0, 48);
      const bufSize = Buffer.byteLength(text, 'utf8');
      const item = {
        id: `tend-${crypto.randomUUID()}`,
        sourceId: capture.id,
        kind: 'tendedero-text',
        name: preview ? `${preview}.txt` : 'recorte.txt',
        text,
        size: bufSize,
        addedAt: Date.now(),
      };
      items.push(item);
      return { added: true, item };
    }

    if (capture.kind === 'image' && capture.filePath && fs.existsSync(capture.filePath)) {
      if (items.some((it) => it.kind === 'tendedero-image' && it.sourceId === capture.id)) {
        return { added: false, reason: 'DUPLICATE' };
      }

      const stat = fs.statSync(capture.filePath);
      const item = {
        id: `tend-${crypto.randomUUID()}`,
        sourceId: capture.id,
        kind: 'tendedero-image',
        name: sanitizeFilename(path.basename(capture.filePath)),
        filePath: capture.filePath,
        size: stat.size,
        addedAt: Date.now(),
      };
      items.push(item);
      return { added: true, item };
    }

    return { added: false, reason: 'UNSUPPORTED_CAPTURE' };
  }

  function listItems() {
    return items.map((it) => ({ ...it }));
  }

  function removeItem(id) {
    const idx = items.findIndex((it) => it.id === id);
    if (idx === -1) return false;
    items.splice(idx, 1);
    return true;
  }

  function clear() {
    items.length = 0;
  }

  function getTotalSize() {
    return items.reduce((acc, it) => acc + (Number(it.size) || 0), 0);
  }

  return {
    addFile,
    addTendederoItem,
    listItems,
    removeItem,
    clear,
    getTotalSize,
  };
}

module.exports = {
  createBolsaStore,
  sanitizeFilename,
  resolveUniqueFilePath,
};
