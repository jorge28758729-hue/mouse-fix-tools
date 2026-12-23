# Trackpad Edge Gestures (Fn + Borde) Implementation Plan

> **For Antigravity:** REQUIRED SUB-SKILL: Load executing-plans to implement this plan task-by-task.

**Goal:** Agregar 4 gestos de borde en el trackpad activados con la tecla `Fn` (borde derecho: volumen, borde izquierdo: brillo pantalla, borde superior: brillo teclado, borde inferior: seek multimedia), bloqueando el movimiento del cursor mientras el gesto está activo y permitiendo configurarlos desde la UI de MOUSE FIX.

**Architecture:** `native/nova-handler.swift` se enlaza con `MultitouchSupport.framework` para leer la posición normalizada (`0..1`) de un único dedo en el trackpad y usa su `CGEventTap` para detectar `Fn` (`maskSecondaryFn`), bloquear `mouseMoved`/`leftMouseDragged`/`scrollWheel` durante el gesto, disparar teclas multimedia nativas (volumen, brillo pantalla, brillo teclado) y emitir eventos `trackpad-seek` por `stdout`. `main.js` lee/guarda la configuración mediante `lib/trackpad-gestures.js`, pasa los argumentos CLI a `nova-handler`, ejecuta el seek multimedia sobre Spotify/Music, y `src/components/TrackpadTab.jsx` expone los controles en la UI.

**Tech Stack:** Swift (`MultitouchSupport.framework`, `CoreGraphics`, `AppKit`), Node.js / Electron, React + Tailwind CSS v4, `node:test`.

---

### Task 1: Crear módulo de configuración y CLI args `lib/trackpad-gestures.js` con TDD

**Files:**
- Create: `lib/trackpad-gestures.js`
- Test: `tests/trackpad-gestures.test.js`

**Step 1: Escribir los tests unitarios que fallan**

Crear `tests/trackpad-gestures.test.js` probando `sanitizeTrackpadGesturesConfig` (valores por defecto, clamping de `edgeWidth` `0.06..0.22`, `sensitivity` `0.5..2.0`, `seekSeconds` `1..30`, booleanos de `edges`) y `buildTrackpadHandlerArgs` (generación de flags CLI `--trackpad-gestures`, `--edge-width`, `--edge-sensitivity`, `--edge-right`, `--edge-left`, `--edge-top`, `--edge-bottom`).

**Step 2: Ejecutar los tests para verificar que fallan**

Run: `node --test tests/trackpad-gestures.test.js`
Expected: FAIL (`Cannot find module '../lib/trackpad-gestures'`)

**Step 3: Implementar `lib/trackpad-gestures.js`**

Implementar `DEFAULT_TRACKPAD_GESTURES`, `sanitizeTrackpadGesturesConfig(raw)` y `buildTrackpadHandlerArgs(config)` con clamping y sanitización estricta.

**Step 4: Ejecutar los tests para verificar que pasan**

Run: `node --test tests/trackpad-gestures.test.js`
Expected: PASS (all tests passing)

---

### Task 2: Actualizar `package.json` (`build:native`) e implementar `MultitouchSupport` + Gestos en `native/nova-handler.swift`

**Files:**
- Modify: `package.json` (`scripts.build:native`)
- Modify: `native/nova-handler.swift`

**Step 1: Actualizar `build:native` en `package.json`**

Agregar la compilación de `native/nova-handler.swift` en `scripts.build:native` enlazando `-F "$(xcrun --show-sdk-path)/System/Library/PrivateFrameworks" -framework MultitouchSupport -framework AppKit -framework CoreGraphics -framework Foundation`.

**Step 2: Implementar puente `MultitouchSupport` y lógica de bordes en `native/nova-handler.swift`**

- Declarar las funciones C de `MultitouchSupport` vía `@_silgen_name` (`MTDeviceCreateList`, `MTRegisterContactFrameCallback`, `MTDeviceStart`, `MTDeviceStop`) y la estructura `MTFinger` (`frame`, `timestamp`, `identifier`, `state`, `foo3`, `foo4`, `normalizedVector` con `position: MTPoint`, `velocity: MTPoint`, etc.) compatible con `arm64`.
- Parsear argumentos CLI: `--trackpad-gestures`, `--edge-width <double>`, `--edge-sensitivity <double>`, `--edge-right <0|1>`, `--edge-left <0|1>`, `--edge-top <0|1>`, `--edge-bottom <0|1>`.
- Mantener estado thread-safe (`NSLock`) con `fnPressed`, `activeEdge` (`none`, `right`, `left`, `top`, `bottom`), `lastPoint`, `accumulator`, y `lastGestureTimestamp`.
- En el callback multitouch:
  - Si `!trackpadGesturesEnabled || !fnPressed` o `numFingers != 1` (contactos activos en estado touching/4): resetear `activeEdge` si no hay dedo en borde.
  - Si hay exactamente 1 dedo tocando:
    - Determinar borde si `activeEdge == .none` según `edgeWidth` y los bordes habilitados.
    - Si `activeEdge != .none`, acumular `dy` (para `right`/`left`) o `dx` (para `top`/`bottom`).
    - Al superar `stepThreshold = 0.045 / sensitivity`:
      - `right` (+dy / -dy): `postSystemMediaKey(NX_KEYTYPE_SOUND_UP / DOWN)` (72 / 73 o 0 / 1 según `NSEvent` `NX_KEYTYPE_SOUND_UP = 0`, `NX_KEYTYPE_SOUND_DOWN = 1`).
      - `left` (+dy / -dy): `NX_KEYTYPE_BRIGHTNESS_UP = 2`, `NX_KEYTYPE_BRIGHTNESS_DOWN = 3`.
      - `top` (+dx / -dx): `NX_KEYTYPE_ILLUMINATION_UP = 21`, `NX_KEYTYPE_ILLUMINATION_DOWN = 22`.
      - `bottom` (+dx / -dx): emitir `{"type":"trackpad-seek","direction":"forward"|"backward"}` por `stdout`.
- En el callback de `CGEventTap`:
  - Incluir `mouseMoved` (`1 << CGEventType.mouseMoved.rawValue`) y `leftMouseDragged` (`1 << CGEventType.leftMouseDragged.rawValue`) en `eventMask`.
  - Actualizar `fnPressed = event.flags.contains(.maskSecondaryFn)` en cada evento.
  - Si `trackpadGesturesEnabled && fnPressed && isEdgeGestureActive()`: suprimir (`return nil`) `mouseMoved`, `leftMouseDragged` y `scrollWheel` para bloquear el cursor.

**Step 3: Compilar binario nativo**

Run: `npm run build:native`
Expected: Exit code 0, `native/nova-handler` compilado sin errores.

---

### Task 3: Integrar configuración, argumentos CLI y seek multimedia en `main.js` y `preload.js`

**Files:**
- Modify: `main.js`
- Modify: `preload.js`

**Step 1: Conectar `lib/trackpad-gestures.js` en `main.js`**

- Importar `sanitizeTrackpadGesturesConfig` y `buildTrackpadHandlerArgs` de `./lib/trackpad-gestures`.
- Incluir `trackpadGestures: sanitizeTrackpadGesturesConfig({})` en `defaults` de `loadConfig`, y sanitizar `parsed.trackpadGestures` al cargar.
- Incluir `trackpadGestures` en la respuesta de `get-app-status`.
- Agregar IPC `set-trackpad-gestures` que guarda la config sanitizada, reinicia `startNativeHelper()` y retorna el estado actualizado.
- En `startNativeHelper()`: agregar `...buildTrackpadHandlerArgs(config.trackpadGestures)` a `args`.

**Step 2: Manejar evento `trackpad-seek` en `main.js`**

- Cuando `nova-handler` emite `event.type === 'trackpad-seek'`, llamar a `executeTrackpadSeek(event.direction, config.trackpadGestures.seekSeconds)`:
  - Ejecuta `osascript` para adelantar/retroceder `seekSeconds` en **Spotify** si está corriendo y reproduciendo (`player position of track` / `set player position`), o en **Music** como fallback.

**Step 3: Exponer API en `preload.js`**

- Agregar `setTrackpadGestures: (settings) => ipcRenderer.invoke('set-trackpad-gestures', settings)`.

---

### Task 4: Crear `src/components/TrackpadTab.jsx` e integrarlo en `src/App.jsx`

**Files:**
- Create: `src/components/TrackpadTab.jsx`
- Modify: `src/App.jsx`

**Step 1: Crear `src/components/TrackpadTab.jsx`**

- Componente React con estilo glassmorphic consistente con `App.jsx` y `WallpaperTab.jsx`.
- Toggle maestro: **Gestos de Trackpad con Fn**.
- 4 tarjetas/toggles para los bordes:
  - Borde Derecho (`↑↓`) → Subir / Bajar Volumen
  - Borde Izquierdo (`↑↓`) → Subir / Bajar Brillo de Pantalla
  - Borde Superior (`←→`) → Subir / Bajar Brillo del Teclado
  - Borde Inferior (`←→`) → Adelantar / Retroceder Multimedia (Seek)
- Sliders para **Grosor del borde** (`6%` a `22%`), **Sensibilidad** (`0.5x` a `2.0x`) y **Salto de Seek** (`2s` a `15s`).

**Step 2: Integrar pestaña `Trackpad (Fn)` en `src/App.jsx`**

- Cargar `trackpadGestures` desde `getAppStatus()`.
- Agregar botón de pestaña `Trackpad (Fn)` junto a `Mouse & Barra` y `Fondo de Video`.
- Renderizar `<TrackpadTab ... />` cuando `activeSection === 'trackpad'`.

---

### Task 5: Verificación final completa

**Step 1: Ejecutar pruebas unitarias, lint y build**

Run: `npm test && npm run lint && npm run build:native && npm run build`
Expected: Todos los tests pasan, 0 errores de lint, binarios nativos compilados y bundle Vite generado sin errores.
