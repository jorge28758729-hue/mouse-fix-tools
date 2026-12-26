# Web Deck (Android 4.4.4+), Integración Zabbix y Escritorio Extendido — Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Implementar en 3 fases un servidor web con PIN aleatorio y Web Deck compatible con Android 4.4.4, integración de alarmas Zabbix en Mac y móvil, y extensión de escritorio virtual nativo en macOS con streaming MJPEG y control táctil.

**Architecture:** Servidor `node:http` integrado en `main.js` (`lib/remote-server.js`) que sirve una UI estática en `public/remote/` escrita en HTML5/CSS3 clásico + JS ES5 puro (compatible con Chromium 30 / Android 4.4.4). Un servicio `lib/zabbix-service.js` consulta Zabbix JSON-RPC en segundo plano y alimenta tanto `MonitorPopover.jsx` / `FloatingTopBar.jsx` como el Web Deck. En Fase 3, `native/nova-display.swift` crea un `CGVirtualDisplay`, captura frames JPEG y los transmite por MJPEG con inyección de eventos táctiles `CGEvent`.

**Tech Stack:** Node.js (`node:http`, `node:crypto`, `node:test`), Electron IPC, React 19 + Tailwind (`src/components/`), JS ES5 (`public/remote/`), Swift (`CoreGraphics` / `CGVirtualDisplay`).

---

## Fase 1: Servidor Web, PIN Aleatorio y Web Deck (Android 4.4.4+)

### Task 1: Módulo `lib/remote-server.js` (Auth por PIN, cookies, rate-limit, API `/api/state` y `/api/action`)

**Files:**
- Create: `lib/remote-server.js`
- Test: `tests/remote-server.test.js`

**Step 1: Write the failing test**
Crear `tests/remote-server.test.js` probando:
- `generatePin(length)` devuelve string numérico de 4-6 dígitos.
- `createRemoteServer({ port: 0, getState, onAction })` arranca en puerto efímero, genera PIN inicial, rechaza `/api/state` sin cookie (`401`), valida `POST /api/auth` con PIN correcto (`200` + `Set-Cookie`), bloquea tras 5 intentos fallidos (`429`), y `regeneratePin()` invalida cookies previas.
- `POST /api/action` autenticado invoca `onAction(action, payload)` y devuelve `200 { ok: true }`.

**Step 2: Run test to verify it fails**
Run: `node --test tests/remote-server.test.js`
Expected: FAIL (`Cannot find module '../lib/remote-server'`).

**Step 3: Write minimal implementation**
Implementar `lib/remote-server.js` usando solo módulos nativos (`node:http`, `node:fs`, `node:path`, `node:crypto`, `node:os`):
- `getLanIp()` para obtener la IPv4 local (no loopback).
- `generatePin(digits = 4)` con `crypto.randomInt`.
- Almacén de sesiones en `Map` (token aleatorio de 24 bytes) y contador de intentos fallidos por IP.
- Rutas:
  - `GET /` y archivos estáticos en `public/remote/` (sin caching agresivo).
  - `POST /api/auth` (`{ pin }`): valida PIN, setea cookie `nova_session=<token>; HttpOnly; Path=/; SameSite=Lax`.
  - `POST /api/logout`: limpia cookie.
  - `GET /api/state` (requiere cookie): retorna snapshot JSON de `getState()`.
  - `POST /api/action` (requiere cookie): delega en `onAction(body.action, body.payload)`.

**Step 4: Run test to verify it passes**
Run: `node --test tests/remote-server.test.js`
Expected: PASS (todas las pruebas verdes).

**Step 5: Commit**
```bash
git add lib/remote-server.js tests/remote-server.test.js
git commit -m "feat(remote): add HTTP server with random PIN auth, session cookies, and rate limit"
```

---

### Task 2: Acciones de Sistema para el Web Deck (`lib/mac-actions.js`)

**Files:**
- Create: `lib/mac-actions.js`
- Test: `tests/mac-actions.test.js`

**Step 1: Write the failing test**
Probar mapeo seguro de acciones (`media-play-pause`, `media-next`, `media-prev`, `vol-up`, `vol-down`, `vol-mute`, `lock-screen`, `optimize-chrome`) sin interpolación de shell (`execFile` con argumentos fijos).

**Step 2: Run test to verify it fails**
Run: `node --test tests/mac-actions.test.js`
Expected: FAIL.

**Step 3: Write minimal implementation**
Implementar `lib/mac-actions.js` con `osascript` / `pmset` / `killall` (para `optimize-chrome`: purgar cachés/tabs suspendibles o reiniciar helpers inactivos de Google Chrome sin cerrar ventanas principales, o usar `osascript` para descartar/limpiar según disponibilidad) y `open -a` para lanzar/enfocar apps de la barra de tareas.

**Step 4: Run test to verify it passes**
Run: `node --test tests/mac-actions.test.js`
Expected: PASS.

**Step 5: Commit**
```bash
git add lib/mac-actions.js tests/mac-actions.test.js
git commit -m "feat(remote): add macOS media, lock, app launch, and Chrome optimize actions"
```

---

### Task 3: Cliente Web ES5 para Android 4.4.4+ (`public/remote/`)

**Files:**
- Create: `public/remote/index.html`
- Create: `public/remote/styles.css`
- Create: `public/remote/app.js`

**Step 1: Implementar UI y JS ES5 puro**
- **Regla estricta Android 4.4.4**: usar solo `var`, `function`, `XMLHttpRequest`, `JSON.parse`, `JSON.stringify`, `document.getElementById`, `addEventListener`. Prohibido `let`, `const`, `=>`, `fetch`, `Promise`, `class`, template literals y CSS Grid/variables CSS.
- **Pantalla de Login**: teclado numérico táctil (`0–9`, borrar, entrar) + mensaje de error/bloqueo.
- **4 Pestañas**:
  1. `Inicio`: Reloj + Clima + tarjetas CPU/RAM/Batería/Red + Pings (resaltados en rojo si `hasAlert`) + widget Zabbix (cuando esté activo).
  2. `Controles`: Multimedia (Anterior, Play/Pause, Siguiente, Vol -, Vol +, Mute), Macros (*Optimizar Chrome*, *Captura Tendedero*, *Bloquear Mac*), y grilla de **Barra de Tareas** (apps fijadas).
  3. `Productividad`: Cronómetro (iniciar/pausar/reiniciar) y Recordatorios (listar/marcar/crear).
  4. `Monitores`: Detalle de Pings/Saltos, alarmas Zabbix y acceso a Pantalla Extendida (Fase 3).

**Step 2: Verificar sintaxis ES5**
Run: `node -e "const fs=require('fs'); const s=fs.readFileSync('public/remote/app.js','utf8'); if(/\\b(let|const|class|async|await)\\b|=>|\\bfetch\\s*\\(/.test(s)) throw new Error('Non-ES5 syntax found'); console.log('ES5 check OK');"`
Expected: `ES5 check OK`.

**Step 3: Commit**
```bash
git add public/remote/
git commit -m "feat(remote): add Android 4.4.4 compatible ES5 Web Deck UI"
```

---

### Task 4: Integración en `main.js`, `preload.js` y `FloatingBarTab.jsx` (Settings)

**Files:**
- Modify: `main.js`
- Modify: `preload.js`
- Modify: `src/components/FloatingBarTab.jsx`

**Step 1: Conectar `createRemoteServer` en `main.js` y exponer IPCs**
- Config en `button-config.json`: `remoteServer: { enabled: false, port: 38420 }`.
- IPCs: `remote-get-status`, `remote-toggle`, `remote-regenerate-pin`.
- `getState()` recolecta métricas actuales, `pingMonitor.getState()`, `weatherService.getState()`, `reminders`, `countdownState`, apps de la barra y `zabbixService.getState()`.

**Step 2: UI en Settings (`FloatingBarTab.jsx`)**
- Tarjeta **Control Remoto (Web Deck)**: switch Activar/Desactivar, URL local copiable (`http://192.168.x.x:38420`), PIN actual en grande y botón **Nuevo PIN**.

**Step 3: Run tests & build**
Run: `npm test && npm run build`
Expected: PASS y build sin errores.

**Step 4: Commit**
```bash
git add main.js preload.js src/components/FloatingBarTab.jsx
git commit -m "feat(remote): wire Web Deck server and PIN controls into Electron and Settings"
```

---

## Fase 2: Integración con Zabbix

### Task 5: Servicio `lib/zabbix-service.js`

**Files:**
- Create: `lib/zabbix-service.js`
- Test: `tests/zabbix-service.test.js`

**Step 1: Write the failing test**
Probar en `tests/zabbix-service.test.js` (con mock HTTP local):
- `login()` con Zabbix JSON-RPC (`user.login`).
- `fetchProblems()` con `Authorization: Bearer` y fallback `auth`, mapeando severidades (`0..5`) a etiquetas y colores, calculando `totalProblems`, `criticalCount`, `hasAlert`.
- Manejo de errores de red o credenciales inválidas sin crashear.

**Step 2: Run test to verify it fails**
Run: `node --test tests/zabbix-service.test.js`
Expected: FAIL.

**Step 3: Write minimal implementation**
Implementar `lib/zabbix-service.js` usando `node:http` / `node:https` (con `rejectUnauthorized: !allowInsecureTls`), polling configurable y sanitización de estado (sin exponer `password` ni `token` en `getState()`).

**Step 4: Run test to verify it passes**
Run: `node --test tests/zabbix-service.test.js`
Expected: PASS.

**Step 5: Commit**
```bash
git add lib/zabbix-service.js tests/zabbix-service.test.js
git commit -m "feat(zabbix): add JSON-RPC service with problem polling and alert summary"
```

---

### Task 6: UI de Zabbix en `MonitorPopover.jsx`, `FloatingTopBar.jsx`, Settings y Web Deck

**Files:**
- Modify: `main.js`
- Modify: `preload.js`
- Modify: `src/components/MonitorPopover.jsx`
- Modify: `src/components/FloatingTopBar.jsx`
- Modify: `src/components/FloatingBarTab.jsx`
- Modify: `public/remote/app.js`

**Step 1: Conectar IPCs y configuración en `main.js` / `preload.js` / `FloatingBarTab.jsx`**
- Formulario en Settings: URL Zabbix, Usuario, Contraseña, Intervalo (s), checkbox TLS autofirmado, botón **Probar conexión**.
- IPCs: `zabbix-get-state`, `zabbix-save-config`, `zabbix-test-connection`, `zabbix-refresh`, evento `zabbix-update`.

**Step 2: Agregar pestaña `Zabbix` en `MonitorPopover.jsx` y botón en `FloatingTopBar.jsx`**
- Pestaña `Zabbix` con punto rojo pulsante cuando `hasAlert` es verdadero y lista scrolleable de problemas por severidad.
- Botón en `FloatingTopBar.jsx` con badge rojo pulsante cuando hay alarmas activas.
- Tarjeta widget de Zabbix en `public/remote/app.js` (Dashboard + Monitores).

**Step 3: Run tests & build**
Run: `npm test && npm run build`
Expected: PASS.

**Step 4: Commit**
```bash
git add main.js preload.js src/components/MonitorPopover.jsx src/components/FloatingTopBar.jsx src/components/FloatingBarTab.jsx public/remote/app.js
git commit -m "feat(zabbix): integrate Zabbix alerts UI in MonitorPopover, FloatingTopBar, Settings, and Web Deck"
```

---

## Fase 3: Extensión de Escritorio Virtual en macOS

### Task 7: Helper Swift `native/nova-display.swift` (`CGVirtualDisplay` + captura JPEG + `CGEvent`)

**Files:**
- Create: `native/nova-display.swift`
- Modify: `package.json` (agregar compilación de `nova-display` en `build:native` y `extraResources`)

**Step 1: Implementar `native/nova-display.swift`**
- Crea `CGVirtualDisplay` con resolución configurable (`1280x720`, `1024x600`, `960x540`).
- Loop de captura del `CGDirectDisplayID` virtual (`CGDisplayCreateImage` -> `NSBitmapImageRep` JPEG calidad ~0.55 a 8-12 FPS) enviando frames binarios con header de longitud por stdout (o socket UNIX).
- Escucha comandos JSON por stdin para inyectar `CGEvent` (`move`, `click`, `rightClick`, `doubleClick`) mapeados a los bounds del display virtual.

**Step 2: Compilar helper nativo**
Run: `swiftc -O -framework AppKit -framework CoreGraphics -framework Foundation native/nova-display.swift -o native/nova-display`
Expected: compilación exitosa sin errores.

**Step 3: Commit**
```bash
git add native/nova-display.swift package.json
git commit -m "feat(display): add Swift CGVirtualDisplay helper with JPEG capture and touch injection"
```

---

### Task 8: Streaming MJPEG y Vista Táctil en Web Deck (`lib/remote-server.js` + `public/remote/`)

**Files:**
- Modify: `lib/remote-server.js`
- Modify: `main.js`
- Modify: `public/remote/index.html`
- Modify: `public/remote/app.js`

**Step 1: Endpoint MJPEG e input táctil en `lib/remote-server.js`**
- `GET /api/screen/stream` (autenticado): responde `Content-Type: multipart/x-mixed-replace; boundary=frame` enviando cada frame JPEG recibido del helper `nova-display`.
- `POST /api/screen/input` (autenticado): valida `{ x, y, type }` en rango `[0, 1]` y lo reenvía al stdin de `nova-display`.

**Step 2: Pestaña `Pantalla` en `public/remote/`**
- Botón activar/desactivar monitor virtual + selector de resolución.
- Visor `<img id="screen-stream" src="/api/screen/stream">` a pantalla completa con listener `touchstart` / `click` ES5 que calcula coordenadas normalizadas y envía `POST /api/screen/input`.

**Step 3: Verificación final**
Run: `npm test && npm run dist`
Expected: todos los tests pasan y el paquete `.app` incluye `nova-display` y `public/remote`.

**Step 4: Commit**
```bash
git add lib/remote-server.js main.js public/remote/
git commit -m "feat(display): stream virtual display over MJPEG with ES5 touch input"
```
