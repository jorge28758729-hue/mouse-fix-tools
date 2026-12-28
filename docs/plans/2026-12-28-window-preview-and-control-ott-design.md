# Diseño: Preview de Ventanas y Monitoreo Control_OTT (TV) + Quitar Alarmas

**Fecha:** 2026-12-28
**Proyecto:** MOUSE FIX (Electron + React, Windows)

---

## 1. Preview de aplicaciones abiertas al pasar el mouse

### Objetivo
Al pasar el cursor sobre cualquier ícono de aplicación abierta en la barra flotante (`FloatingTopBar.jsx`), mostrar una miniatura visual estilo barra de tareas de Windows con el título y proceso de la ventana.

### Arquitectura
- **Renderer (`src/components/FloatingTopBar.jsx`):**
  - En los botones de ventanas abiertas (`openWindows`), reemplazar el tooltip de texto simple por un disparador con retardo (~200 ms) que llama a `window.electronAPI.showWindowPreview({ hwnd, title, proc, icon, screenX, screenY })`.
  - Al salir el cursor (`onMouseLeave`) o hacer clic/clic derecho, cancelar el timer pendiente y llamar a `window.electronAPI.hideWindowPreview()`.
- **Preload (`preload.js`):**
  - Exponer `showWindowPreview(payload)` y `hideWindowPreview()`.
- **Main Process (`main.js`):**
  - Gestionar una ventana ligera `previewWindow` (`frame: false`, `transparent: true`, `alwaysOnTop: true`, `skipTaskbar: true`, `focusable: false`, `ignoreMouseEvents: true`).
  - Al recibir `bar-show-window-preview`, usar `desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 320, height: 200 } })`.
  - Emparejar la fuente por `hwnd` (en Windows `source.id` sigue el formato `window:<hwnd>:0`, con fallback por coincidencia de título).
  - Si la ventana está minimizada o la miniatura está vacía, enviar un flag `minimized: true` junto al `icon` de la app para mostrar un estado visual limpio.
  - Posicionar `previewWindow` centrada horizontalmente respecto a `screenX` y por encima o debajo de `screenY` según la posición de la barra (`top`/`bottom`/`left`/`right`), acotada al área de trabajo del monitor (`screen.getDisplayNearestPoint`).
- **UI (`preview.html`):**
  - Documento HTML/CSS ligero estilo Liquid Glass oscuro que recibe los datos vía IPC (`preview-data`) o query params, mostrando encabezado (ícono + proceso + título) y la imagen miniatura (o placeholder si está minimizada).
  - Agregar `preview.html` a `package.json` (`build.files`) para empaquetado.

---

## 2. Monitoreo Control_OTT (Botón TV + Sonido + Fallas Activas + Quitar Alarmas)

### Objetivo
Integrar el sistema `Control_OTT` (`https://10.100.22.124:8080/`) de forma simétrica a Zabbix, con un botón `TV` en la barra flotante que se ponga en rojo y emita sonido ante fallas activas, muestre las **FALLAS ACTIVAS** al hacer clic, y permita **quitar alarmas** temporalmente (por incidente) tanto en Zabbix como en Control_OTT.

### Arquitectura

#### A. Servicio `lib/control-ott-service.js`
- Consulta periódica (`pollIntervalMs`, por defecto `15000` ms) a `GET <url>/api/channels` (por defecto `https://10.100.22.124:8080`, `allowInsecureTls: true` por certificado autofirmado).
- Filtra canales con falla activa: `status !== 'OK' && status !== 'PENDING' && status !== 'CHECKING' && status !== 'ENFOCANDO'`.
- Cada falla activa tiene un `incidentKey = "${channel.name}::${channel.status}"`.
- Mantiene un `Set` de `dismissedKeys` (en memoria y sincronizable con config si se desea persistir mientras dure el incidente).
- En cada refresh:
  - Limpia de `dismissedKeys` cualquier clave que ya no esté en falla activa (auto-rearme si el canal vuelve a `OK` y falla más adelante).
  - Calcula `activeProblems` (visibles, excluyendo `dismissedKeys`), `dismissedCount`, `totalProblems` (= `activeProblems.length`), `hasAlert` (= `activeProblems.length > 0`).
  - Expone métodos: `configure`, `refresh`, `startPolling`, `stopPolling`, `getState`, `dismissProblem(incidentKey)`, `restoreDismissed()`, `testConnection(cfg)`.

#### B. Quitar alarmas en `lib/zabbix-service.js`
- Agregar soporte simétrico de `dismissedEventIds` (`Set`) por `eventid` de problema:
  - En cada `refresh()`, limpiar de `dismissedEventIds` los `eventid` que ya no están en la lista de problemas activos de Zabbix.
  - Filtrar `problems` visibles excluyendo `dismissedEventIds`, manteniendo `dismissedCount` y recalculando `totalProblems`, `criticalCount` y `hasAlert` sobre los problemas visibles.
  - Exponer `dismissProblem(eventid)` y `restoreDismissed()`.

#### C. IPC y Configuración (`main.js`, `preload.js`)
- Config `controlOtt`: `{ enabled: true, url: 'https://10.100.22.124:8080', allowInsecureTls: true, pollIntervalSec: 15, soundEnabled: true }`.
- Canales IPC:
  - `control-ott-get-state`, `control-ott-get-config`, `control-ott-save-config`, `control-ott-test-connection`, `control-ott-refresh`, `control-ott-dismiss`, `control-ott-restore`.
  - `zabbix-dismiss`, `zabbix-restore`.
- Broadcast `control-ott-update` a `floatingBarWindow` y `popoverWindow`.

#### D. Botón `TV` y Sonido de Alerta (`src/components/FloatingTopBar.jsx`)
- Botón `TV` junto a `ZBX` (usando ícono `Tv` de `lucide-react`):
  - Verde/neutro cuando no hay fallas; rojo pulsante (`bg-rose-500/30 border-rose-400/80 text-rose-100 animate-pulse`) con `TV <N>` cuando `hasAlert` es `true`.
  - Clic abre `MonitorPopover` en la pestaña `'tv'`.
- **Sonido de alerta:**
  - Al recibir `control-ott-update`, comparar el conjunto de `incidentKey` activos visibles contra el estado anterior.
  - Si aparece al menos una **nueva** falla activa (y `soundEnabled !== false`), reproducir un doble tono de alerta mediante **Web Audio API** (`AudioContext`, oscilador suave a 880Hz → 660Hz).

#### E. Pestaña `TV` y Quitar Alarmas (`src/components/MonitorPopover.jsx`, `src/components/FloatingBarTab.jsx`)
- En `MonitorPopover.jsx`:
  - Agregar pestaña `'tv'` (`TV` con badge rojo si `hasAlert`).
  - Mostrar encabezado de estado de `Control_OTT`, botón refrescar, link para abrir `https://10.100.22.124:8080/` en el navegador, y botón `Restaurar ocultas (N)` cuando `dismissedCount > 0`.
  - Listar las **FALLAS ACTIVAS** con nombre del canal, badge de estado (`PANTALLA_NEGRA`, `SIN_AUDIO`, `SIN_BITRATE`, etc.), hora de último chequeo y botón **Quitar (`X`)**.
  - En la pestaña **Zabbix**, agregar el mismo botón **Quitar (`X`)** en cada alarma y el botón `Restaurar ocultas (N)` en el encabezado.
- En `FloatingBarTab.jsx`:
  - Agregar tarjeta de configuración de **Control_OTT (TV)** (activar/desactivar, URL, intervalo, sonido de alerta, probar conexión y guardar).
