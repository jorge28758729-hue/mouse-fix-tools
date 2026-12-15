# Diseño: Fondo de Pantalla con Video en macOS (`nova-wallpaper`)

**Fecha:** 2026-12-15  
**Proyecto:** MOUSE FIX (`nova-mouse`)  
**Enfoque aprobado:** Helper nativo dedicado en Swift (`native/nova-wallpaper.swift`) + gestor de catálogo/descargas en Electron + pestaña **Fondo** en la UI principal.

---

## 1. Objetivo y Alcance

Permitir al usuario usar archivos de video locales (`.mp4`, `.mov`, `.m4v`) o videos descargados desde un catálogo curado integrado en **MOUSE FIX** como fondo de escritorio en macOS, con reproducción silenciada por defecto, acelerada por hardware y pausa inteligente ante apps en pantalla completa o batería baja.

Los controles vivirán únicamente en la ventana principal de MOUSE FIX (sin controles extra en la barra de menú).

---

## 2. Arquitectura y Componentes

### 2.1 Helper nativo Swift (`native/nova-wallpaper.swift` → `native/nova-wallpaper`)
- Compilado en `npm run build:native` como binario `arm64` e incluido en `extraResources` de `package.json`.
- **Ventanas de escritorio**:
  - Crea una `NSWindow` sin bordes (`borderless`) por cada pantalla en `NSScreen.screens`, actualizándose ante `NSApplication.didChangeScreenParametersNotification`.
  - Nivel de ventana: `CGWindowLevelForKey(.desktopWindow)`.
  - `ignoresMouseEvents = true`.
  - `collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]`.
- **Reproducción de video (`AVFoundation`)**:
  - `AVQueuePlayer` + `AVPlayerLooper` + `AVPlayerLayer` por ventana, siempre silenciado (`isMuted = true`).
  - Modos de `videoGravity`:
    - `fill` → `.resizeAspectFill` (por defecto)
    - `fit` → `.resizeAspect`
    - `stretch` → `.resize`
- **Pausa inteligente**:
  - **Pantalla completa**: detecta si una ventana de otra app ocupa la pantalla completa (mediante `CGWindowListCopyWindowInfo` / `NSWorkspace`) y pausa el reproductor, reanudando al salir.
  - **Batería baja**: consulta `IOPSGetPowerSourceDescription` / `ProcessInfo.processInfo.isLowPowerModeEnabled`; si está en batería y `<= 20%` (o en modo de bajo consumo), pausa automáticamente.
- **Protocolo IPC por `stdin`/`stdout` (JSON por línea)**:
  - Entrantes: `set_video` (`path`, `gravity`, `smartPause`), `pause`, `resume`, `stop`.
  - Salientes: `status` (`playing` | `paused` | `stopped` | `error`), `reason` (`fullscreen_app` | `low_battery` | `manual` | `file_error` | `ok`).

### 2.2 Proceso Principal Electron (`main.js`, `lib/wallpaper-catalog.js`, `preload.js`)
- **Persistencia en `config.json`**:
  - Sección `wallpaper`: `{ enabled, videoPath, gravity, smartPause, activeCatalogId }`.
  - Si `enabled` es `true` y `videoPath` existe al iniciar la app, inicia `nova-wallpaper` automáticamente.
  - Al cerrar (`will-quit`), termina limpiamente `nova-wallpaper`.
- **Catálogo y Descargas (`lib/wallpaper-catalog.js`)**:
  - Lista curada de videos loop gratuitos (CC0 / libre uso) con `id`, `title`, `category`, `duration`, `url` (MP4 directo) y metadatos visuales.
  - Descarga por HTTPS con seguimiento de redirecciones y archivo temporal (`.tmp` → `.mp4`) dentro de `app.getPath('userData')/wallpapers/<id>.mp4`.
  - Emite eventos de progreso `wallpaper-download-progress` hacia la ventana principal.
  - Permite eliminar videos descargados del caché local.
- **Canales IPC (`preload.js`)**:
  - `getWallpaperState`, `selectLocalWallpaper`, `setWallpaperConfig`, `getWallpaperCatalog`, `downloadCatalogWallpaper`, `deleteCatalogWallpaper`, más listeners `onWallpaperStatus` y `onWallpaperDownloadProgress`.

### 2.3 Interfaz de Usuario (`src/App.jsx`)
- Nueva pestaña **"Fondo"** en la ventana principal:
  - Toggle principal Activar/Desactivar + estado en vivo (`Reproduciendo`, `Pausado por pantalla completa`, `Pausado por batería baja`, etc.).
  - Selector de video local (`.mp4`, `.mov`, `.m4v`) vía `dialog.showOpenDialog`.
  - Selector de ajuste de pantalla (`Llenar`, `Ajustar`, `Estirar`) y toggle de **Pausa Inteligente**.
  - Grilla del **Catálogo de Videos** con descarga en un clic, barra de progreso, botón de aplicar y botón de eliminar del caché.

---

## 3. Manejo de Errores y Casos Borde
- Archivo local movido o eliminado: `nova-wallpaper` reporta `file_error` y la UI muestra un aviso claro sin crashear.
- Error de red o timeout al descargar del catálogo: se elimina el `.tmp` parcial y se muestra el error con opción de reintentar.
- Múltiples pantallas: cada `NSScreen` recibe su propia ventana de fondo sincronizada.

---

## 4. Pruebas y Verificación
- Pruebas unitarias en `tests/` (`node --test tests/*.test.js`) para validación de configuración, catálogo y gestor de descargas/archivos.
- Compilación real de `npm run build:native`, `npm run build` y `npm test`.
- Verificación manual en macOS (nivel detrás de íconos, Mission Control, pausa en pantalla completa).
