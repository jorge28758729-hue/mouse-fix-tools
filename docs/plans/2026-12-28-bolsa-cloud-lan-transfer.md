# Bolsa de Transferencias (Nube 48 h + Red Local) Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Add a floating "Bolsa" (Drop Bag) window to MOUSE FIX where users can accumulate PC/Mac files and Tendedero items (text/screenshots) and send them either to `creative.net.ar` (SFTP into the mounted Google Drive folder with a 48-hour short code) or to another MOUSE FIX instance auto-discovered on the same LAN by hostname (with receiver confirmation and smart delivery to clipboard or Downloads).

**Architecture:** Three pure CommonJS modules in `lib/` (`bolsa-store.js`, `bolsa-cloud.js`, `bolsa-lan.js`) wired into Electron's `main.js` and `preload.js`, paired with two lightweight Liquid Glass HTML windows (`bolsa.html`, `bolsa-notify.html`), drag/button integration in `tendedero.html`, and a quick-toggle button with item badge in `src/components/FloatingTopBar.jsx`. Cloud credentials are persisted locally in `userData` with the password encrypted via Electron `safeStorage`.

**Tech Stack:** Electron 41, Node.js (`node:test`, `node:dgram`, `node:http`, `node:crypto`, `node:fs`, `node:os`), `ssh2-sftp-client`, React 19 + Tailwind CSS + Lucide icons (`FloatingTopBar.jsx`).

---

## Path Convention

- Core modules: `lib/bolsa-*.js` (CommonJS)
- Unit/integration tests: `tests/bolsa-*.test.js` (`node --test`)
- Floating Electron windows: `bolsa.html`, `bolsa-notify.html` in project root (matching `tendedero.html`, `tooltip.html`, `preview.html`)
- Floating bar button: `src/components/FloatingTopBar.jsx`

---

### Task 1: Add `ssh2-sftp-client` Dependency and Packaging Entries

**Files:**
- Modify: `package.json`

**Step 1: Install `ssh2-sftp-client`**

Run: `npm install ssh2-sftp-client`
Expected: `ssh2-sftp-client` added under `dependencies` in `package.json` with exit code 0.

**Step 2: Register `bolsa.html` and `bolsa-notify.html` in `package.json` `build.files`**

Edit `package.json` so `build.files` includes `"bolsa.html"` and `"bolsa-notify.html"` right after `"tendedero.html"`.

**Step 3: Verify existing test suite still passes**

Run: `npm test`
Expected: All existing tests in `tests/*.test.js` pass.

**Step 4: Commit**

```powershell
git add package.json package-lock.json
git commit -m "chore(bolsa): add ssh2-sftp-client dependency and build entries"
```

---

### Task 2: Build `lib/bolsa-store.js` (Queue, Sanitization & Unique Download Paths)

**Files:**
- Create: `lib/bolsa-store.js`
- Test: `tests/bolsa-store.test.js`

**Step 1: Write the failing test**

Create `tests/bolsa-store.test.js`:

```js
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
```

**Step 2: Run test to verify it fails**

Run: `node --test tests/bolsa-store.test.js`
Expected: FAIL (`Cannot find module '../lib/bolsa-store'`).

**Step 3: Implement `lib/bolsa-store.js`**

Create `lib/bolsa-store.js` implementing:
- `sanitizeFilename(rawName)` — extracts basename across both `/` and `\`, replaces `<>:"/\|?*` and control chars with `_`, trims dots/spaces, falls back to `'archivo'`.
- `resolveUniqueFilePath(dirPath, rawFilename)` — sanitizes filename and returns `<dir>/<base>.<ext>` or `<dir>/<base> (N).<ext>` if taken.
- `createBolsaStore()` — in-memory ordered queue with `addFile(filePath)`, `addTendederoItem(capture)`, `listItems()`, `removeItem(id)`, `clear()`, `getTotalSize()`.

**Step 4: Run test to verify it passes**

Run: `node --test tests/bolsa-store.test.js`
Expected: PASS (3/3 tests passing).

**Step 5: Commit**

```powershell
git add lib/bolsa-store.js tests/bolsa-store.test.js
git commit -m "feat(bolsa): add bolsa-store queue, filename sanitization, and unique path resolver"
```

---

### Task 3: Build `lib/bolsa-cloud.js` (SFTP 48h Upload, Download, Expiry & Purge)

**Files:**
- Create: `lib/bolsa-cloud.js`
- Test: `tests/bolsa-cloud.test.js`

**Step 1: Write the failing test**

Create `tests/bolsa-cloud.test.js` using an in-memory mock SFTP client (injected via `createSftpClient` factory option) covering:
1. `generateCode()` produces 6-char unambiguous uppercase codes and `normalizeCode()` validates `^[A-Z0-9]{6}$` (rejects `../bad`, too short, symbols).
2. `uploadItems()` creates `<remoteBasePath>/mousefix-bolsa/<CODE>/`, uploads each item (`file`, `tendedero-text`, `tendedero-image`) and `manifest.json` with `expiresAt === createdAt + 48h`, and calls `onProgress`.
3. `downloadByCode()` downloads items, writes files to `downloadsDir` (using `resolveUniqueFilePath`), calls `onDeliverTendederoText` / `onDeliverTendederoImage` for tendedero items, and returns summary.
4. `downloadByCode()` rejects with `CODE_EXPIRED` when `now > expiresAt` and deletes the expired remote folder.
5. `purgeExpired()` scans `<remoteBasePath>/mousefix-bolsa/` and removes only folders whose `manifest.json` has `expiresAt < now`.

**Step 2: Run test to verify it fails**

Run: `node --test tests/bolsa-cloud.test.js`
Expected: FAIL (`Cannot find module '../lib/bolsa-cloud'`).

**Step 3: Implement `lib/bolsa-cloud.js`**

Create `lib/bolsa-cloud.js` exporting:
- `TTL_48H_MS = 48 * 60 * 60 * 1000`
- `generateCode(randomBytesFn)`
- `normalizeCode(input)`
- `createBolsaCloudService({ createSftpClient, nowFn, hostnameFn, platformFn })`:
  - `testConnection(config)` — connects via SFTP, verifies `remoteBasePath` exists (or creates `mousefix-bolsa` probe), checks write permission, disconnects cleanly.
  - `uploadItems(config, items, { onProgress })` — connects, ensures `<remoteBasePath>/mousefix-bolsa/<CODE>`, uploads items & `manifest.json`, triggers non-blocking `purgeExpired()`, returns `{ code, expiresAt, itemCount, totalBytes }`.
  - `downloadByCode(config, rawCode, { downloadsDir, onProgress, onDeliverTendederoText, onDeliverTendederoImage })` — validates code, reads `manifest.json`, checks `expiresAt`, downloads/delivers each item, returns `{ code, senderHostname, downloadedFiles, tendederoCount }`.
  - `purgeExpired(config, existingClient)` — removes expired transfer folders.

**Step 4: Run test to verify it passes**

Run: `node --test tests/bolsa-cloud.test.js`
Expected: PASS (all tests passing).

**Step 5: Commit**

```powershell
git add lib/bolsa-cloud.js tests/bolsa-cloud.test.js
git commit -m "feat(bolsa): add SFTP cloud transfer service with 48h TTL and auto-purge"
```

---

### Task 4: Build `lib/bolsa-lan.js` (UDP Auto-Discovery + HTTP Offer/Accept/Stream)

**Files:**
- Create: `lib/bolsa-lan.js`
- Test: `tests/bolsa-lan.test.js`

**Step 1: Write the failing test**

Create `tests/bolsa-lan.test.js` testing:
1. Peer registry: adding/updating peers from UDP beacon payloads, ignoring self `id`, pruning peers older than 12 s.
2. End-to-end loopback HTTP transfer between two `createBolsaLanService` instances (`udpEnabled: false`, ephemeral HTTP port `0`):
   - Offer accepted → streams a real file to receiver's temp `downloadsDir` AND a `tendedero-text` item + `tendedero-image` item → verifies file bytes match, clipboard callbacks fire, and `.part` temp file is cleaned up.
   - Offer rejected → sender receives `{ accepted: false }` and nothing is written.
   - Invalid/missing `X-Bolsa-Token` → HTTP `403`.
   - Path traversal filename in offer (`../../evil.txt`) → sanitized to `evil.txt` inside `downloadsDir`.

**Step 2: Run test to verify it fails**

Run: `node --test tests/bolsa-lan.test.js`
Expected: FAIL (`Cannot find module '../lib/bolsa-lan'`).

**Step 3: Implement `lib/bolsa-lan.js`**

Create `lib/bolsa-lan.js` exporting `createBolsaLanService(options)`:
- UDP socket on port `45891` (`reuseAddr: true`, `setBroadcast(true)`), computing subnet broadcast addresses from `os.networkInterfaces()` IPv4 non-internal interfaces + `255.255.255.255`.
- Beacon every 3 s + `discoverNow()` method; peer TTL 12 s; emits `peers-updated`.
- HTTP server on preferred port `45892` (fallback `0` if `EADDRINUSE`):
  - `POST /bolsa/offer` — validates payload, invokes `onIncomingOffer(offer)` (Promise with 60 s timeout), issues 32-byte hex token if accepted.
  - `POST /bolsa/upload/:transferId/:index` — verifies `X-Bolsa-Token`, streams `file` to `<downloadsDir>/<unique>.part` then renames on end (cleans `.part` on error/abort), or buffers `tendedero-text` / `tendedero-image` (max 25 MB) for delivery.
  - `POST /bolsa/complete/:transferId` — delivers tendedero items via callbacks, emits transfer completion summary, clears transfer state.
- `sendToPeer(peer, items, { onStatus, onProgress })` — executes offer → sequential streaming uploads → complete.
- `start()` and `stop()` cleanly close HTTP server, UDP socket, and timers.

**Step 4: Run test to verify it passes**

Run: `node --test tests/bolsa-lan.test.js`
Expected: PASS (all tests passing).

**Step 5: Commit**

```powershell
git add lib/bolsa-lan.js tests/bolsa-lan.test.js
git commit -m "feat(bolsa): add LAN UDP peer discovery and HTTP streaming transfer service"
```

---

### Task 5: Wire Bolsa Services, SafeStorage Config, Windows & IPC in `main.js` and `preload.js`

**Files:**
- Modify: `main.js`
- Modify: `preload.js`

**Step 1: Add Bolsa config helpers (with `safeStorage`) in `main.js`**
- Store config in `path.join(app.getPath('userData'), 'bolsa-config.json')`.
- Fields: `{ host, port, username, passwordEncrypted, remoteBasePath }` (default `host: 'creative.net.ar'`, `port: 22`, `username: 'debian'`, `remoteBasePath: ''`).
- Use `safeStorage.encryptString` / `safeStorage.decryptString` when `safeStorage.isEncryptionAvailable()`, falling back cleanly if unavailable. Never expose plaintext password back to renderer except masked/hasPassword flag (only accept new password when user edits it).

**Step 2: Instantiate `bolsaStore`, `bolsaCloud`, and `bolsaLan` in `main.js`**
- Wire delivery callbacks:
  - `onDeliverTendederoText(text)` → `clipboard.writeText(text)` + `tendederoStore.addText(text)` + `emitTendederoUpdate()`.
  - `onDeliverTendederoImage(buf)` → `clipboard.writeImage(nativeImage.createFromBuffer(buf))` + `tendederoStore.addImageBuffer(buf)` + `emitTendederoUpdate()`.
  - `onIncomingOffer(offer)` → open `bolsa-notify.html` (bottom-right corner, `alwaysOnTop`, `skipTaskbar`) and resolve Promise when user clicks Accept/Reject or after 60 s.
- Start `bolsaLan.start()` on `app.whenReady()` and stop it on `before-quit`.

**Step 3: Create `bolsaWindow` and `bolsaNotifyWindow` + register IPC handlers**
- IPC handlers in `main.js` and exposed in `preload.js`:
  - `bolsa-get-state`, `bolsa-add-files`, `bolsa-pick-files`, `bolsa-add-tendedero-item`, `bolsa-remove-item`, `bolsa-clear`
  - `bolsa-get-config`, `bolsa-save-config`, `bolsa-test-cloud`
  - `bolsa-send-cloud`, `bolsa-download-code`
  - `bolsa-refresh-peers`, `bolsa-send-lan`
  - `bolsa-offer-respond` (from `bolsa-notify.html`)
  - `bolsa-open-downloads`, `bolsa-hide`, `floating-bar-toggle-bolsa`
- Push events: `bolsa-updated`, `bolsa-peers-updated`, `bolsa-progress`, `bolsa-incoming-offer`, `bolsa-delivery-done`.

**Step 4: Run tests to verify no regressions**

Run: `npm test`
Expected: PASS.

**Step 5: Commit**

```powershell
git add main.js preload.js
git commit -m "feat(bolsa): wire Electron IPC, safeStorage config, windows, and LAN/cloud lifecycle"
```

---

### Task 6: Build UI (`bolsa.html`, `bolsa-notify.html`, `tendedero.html` Drag/Button & `FloatingTopBar.jsx` Toggle)

**Files:**
- Create: `bolsa.html`
- Create: `bolsa-notify.html`
- Modify: `tendedero.html`
- Modify: `src/components/FloatingTopBar.jsx`

**Step 1: Create `bolsa.html`**
- Liquid Glass floating window matching `tendedero.html`:
  - Header with title `Bolsa (<count>)`, Settings gear toggle, `Vaciar`, `Ocultar`.
  - Drag & drop zone accepting both OS files (`e.dataTransfer.files`, extracting paths via Electron `webUtils.getPathForFile` exposed in `preload.js`) AND dragged Tendedero cards (`application/x-mousefix-tendedero` payload) + button *"Agregar archivos"*.
  - Item list with thumbnail/icon, name, size, origin badge (`Tendedero` / `Archivo`), and `×` remove button.
  - Action sections:
    - **Nube (48 h):** *"Enviar a la Nube"* button, progress bar, generated code box with *"Copiar código"* button + expiry timestamp, and compact *"Recibir por código"* input + *"Descargar"* button.
    - **Red Local (LAN):** live list of discovered PCs/Macs (`hostname` + Windows/macOS icon) with click-to-send and *"Refrescar"* button.
    - **Ajustes (collapsible panel):** `Host`, `Puerto`, `Usuario`, `Contraseña`, `Carpeta Google Drive` + *"Probar conexión"* & *"Guardar"*.

**Step 2: Create `bolsa-notify.html`**
- Compact Liquid Glass notification card showing sender `hostname`, item count/summary/size, 60 s countdown bar, and **Aceptar** / **Rechazar** buttons.

**Step 3: Update `tendedero.html`**
- Add `draggable="true"` on `.pin-card` setting `dataTransfer.setData('application/x-mousefix-tendedero', cap.id)`.
- Add a hover button **"→ Bolsa"** on each card calling `window.electronAPI.addTendederoToBolsa(cap.id)` with toast feedback *"Agregado a la Bolsa"*.

**Step 4: Update `src/components/FloatingTopBar.jsx`**
- Import `ShoppingBag` (or `Package`) from `lucide-react`.
- Subscribe to `window.electronAPI?.onBolsaUpdated` to track `bolsaCount`.
- Add the **Bolsa** button right next to the Tendedero button with hover tooltip `Bolsa (${bolsaCount})`, click handler `toggleBolsaWindow()`, and badge when `bolsaCount > 0`.

**Step 5: Build frontend & verify**

Run: `npm run build`
Expected: Vite production build succeeds with 0 errors.

**Step 6: Commit**

```powershell
git add bolsa.html bolsa-notify.html tendedero.html src/components/FloatingTopBar.jsx
git commit -m "feat(bolsa): add Bolsa UI, LAN notification popup, Tendedero drag/send, and FloatingTopBar button"
```

---

### Task 7: Final Verification (Tests, Lint, Build)

**Files:**
- None (verification only)

**Step 1: Run full automated test suite**

Run: `npm test`
Expected: All tests pass (0 failures).

**Step 2: Run linter and production build**

Run: `npm run lint; if ($?) { npm run build }`
Expected: Clean lint and successful `dist/` build.

**Step 3: Manual End-to-End Verification Checklist**
- Open MOUSE FIX → click **Bolsa** in Floating Bar → configure `creative.net.ar` credentials & Google Drive path → click **Probar conexión** (green OK).
- Drag a file from Windows Explorer + drag/send a screenshot & text from **Tendedero** into **Bolsa**.
- Click **Enviar a la Nube (48 h)** → confirm 6-char code is generated & folder appears in Google Drive mount on `creative.net.ar`.
- Enter the 6-char code on another PC/Mac (or same machine) → verify file downloads to `Downloads` and Tendedero item copies to clipboard.
- On two machines in the same LAN → verify hostname auto-appears in **Red Local** → send → verify notification popup → click **Aceptar** → verify clipboard (Tendedero) and `Downloads` (file).
