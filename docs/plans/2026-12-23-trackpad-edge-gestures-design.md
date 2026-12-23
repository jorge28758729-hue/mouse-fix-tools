# Diseño: Gestos de Borde del Trackpad con Tecla Fn

**Fecha:** 2026-12-23  
**Estado:** Aprobado  

## Objetivo
Agregar 4 gestos en el trackpad activados al mantener presionada la tecla `Fn` y deslizar un dedo por los bordes físicos del trackpad, bloqueando el movimiento del cursor mientras el gesto está activo:

1. **Borde derecho (`Fn` + deslizar arriba/abajo):** Subir / bajar el volumen del sistema.
2. **Borde izquierdo (`Fn` + deslizar arriba/abajo):** Subir / bajar el brillo de la pantalla.
3. **Borde superior (`Fn` + deslizar izquierda/derecha):** Subir / bajar el brillo del teclado.
4. **Borde inferior (`Fn` + deslizar izquierda/derecha):** Adelantar / retroceder segundos en la reproducción multimedia actual (seek).

## Arquitectura (Enfoque A)

### 1. Motor Nativo (`native/nova-handler.swift`)
- **MultitouchSupport.framework:** Se enlaza el PrivateFramework de macOS para leer frames de contacto del trackpad (`MTDeviceCreateList`, `MTRegisterContactFrameCallback`, `MTDeviceStart`) con coordenadas normalizadas `[0.0, 1.0]` en X e Y (`normalizedVector.position`).
- **Detección de `Fn` y Bloqueo de Cursor:**
  - El `CGEventTap` existente detecta `CGEventFlags.maskSecondaryFn` en `flagsChanged`, `keyDown`, `keyUp`, `mouseMoved`, `leftMouseDragged` y `scrollWheel`.
  - Cuando `Fn` está presionada y hay **1 dedo** tocando dentro de una zona de borde habilitada, se activa el estado de gesto de borde (`activeEdge`).
  - Mientras `activeEdge` esté activo (o mientras `Fn` siga presionada con el dedo en el borde), `mouseMoved`, `leftMouseDragged` y `scrollWheel` son suprimidos (`return nil`) para mantener el cursor quieto.
- **Zonas de Borde (por defecto `edgeWidth = 0.12`, configurable):**
  - Derecho: `x >= 1.0 - edgeWidth` → eje vertical (`dy`).
  - Izquierdo: `x <= edgeWidth` → eje vertical (`dy`).
  - Superior: `y >= 1.0 - edgeWidth` → eje horizontal (`dx`).
  - Inferior: `y <= edgeWidth` → eje horizontal (`dx`).
- **Acumulador y Sensibilidad:**
  - El desplazamiento (`dx` o `dy`) se acumula frame a frame hasta superar un umbral (`stepThreshold`, derivado de la sensibilidad). Al superarlo, se dispara un paso y se descuenta el umbral del acumulador, permitiendo un control continuo y fluido.
- **Acciones Nativas Directas:**
  - Volumen, brillo de pantalla y brillo de teclado se envían mediante eventos de teclas multimedia del sistema (`NX_KEYTYPE_SOUND_UP/DOWN`, `NX_KEYTYPE_BRIGHTNESS_UP/DOWN`, `NX_KEYTYPE_ILLUMINATION_UP/DOWN`) vía `NSEvent.otherEvent(with: .systemDefined, ...)` / `CGEventPost`, mostrando el HUD nativo de macOS sin latencia.
- **Seek Multimedia:**
  - Para el borde inferior, `nova-handler` emite un evento JSON por `stdout` (`{"type":"trackpad-seek","direction":"forward"|"backward"}`) para que `main.js` ejecute el seek (`+5s` / `-5s`) sobre Spotify o Apple Music.

### 2. Puente IPC y Configuración (`main.js`, `preload.js`, `lib/trackpad-gestures.js`)
- `config.json` incorpora `trackpadGestures`:
  - `enabled` (bool, default `true`)
  - `edgeWidth` (number, default `0.12`, rango `0.06..0.22`)
  - `sensitivity` (number, default `1.0`, rango `0.5..2.0`)
  - `seekSeconds` (number, default `5`)
  - `edges`: `{ right: true, left: true, top: true, bottom: true }`
- `main.js` pasa la configuración a `nova-handler` por argumentos CLI al iniciarlo/reiniciarlo cuando cambia la configuración, y atiende el evento `trackpad-seek` ejecutando AppleScript sobre Spotify (si está abierto/reproduciendo) o Music.app.
- `package.json` actualiza `build:native` para compilar también `native/nova-handler.swift` con `-F "$(xcrun --show-sdk-path)/System/Library/PrivateFrameworks" -framework MultitouchSupport -framework AppKit -framework CoreGraphics -framework Foundation`.

### 3. Interfaz de Usuario (`src/App.jsx`)
- Nueva sección **"Gestos de Trackpad (Fn + Borde)"** con:
  - Toggle maestro de activación.
  - 4 toggles individuales (Borde Derecho: Volumen, Borde Izquierdo: Brillo Pantalla, Borde Superior: Brillo Teclado, Borde Inferior: Seek Multimedia).
  - Controles para grosor del borde y sensibilidad.

## Validación
- Pruebas unitarias en `tests/trackpad-gestures.test.js` (`node:test`) para normalización/validación de configuración y cálculo de parámetros CLI.
- Compilación nativa: `npm run build:native`.
- Lint y tests: `npm run lint && npm test`.
