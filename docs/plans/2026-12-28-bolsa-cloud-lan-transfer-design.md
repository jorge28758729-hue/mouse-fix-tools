# Diseño: Bolsa de Transferencias (Nube 48 h + Red Local)

**Fecha:** 2026-12-28  
**Estado:** Aprobado  
**Plataformas:** Windows y macOS (todas las PC/Mac participantes ejecutan MOUSE FIX)

---

## 1. Objetivo

Agregar a **MOUSE FIX** una ventana flotante **Bolsa** accesible desde la Barra Flotante donde el usuario puede acumular múltiples archivos de su PC/Mac e ítems del **Tendedero** (texto o capturas de pantalla) y enviarlos en bloque por dos canales:

1. **Nube (`creative.net.ar` vía SSH/SFTP → carpeta montada de Google Drive):** genera un código corto de 6 caracteres válido por **48 horas** para descargarlo desde la Bolsa de MOUSE FIX en cualquier otra PC o Mac.
2. **Red Local (LAN):** autodetecta otras PC/Mac ejecutando MOUSE FIX en la misma red usando el nombre del equipo (`hostname`), muestra una notificación interactiva de aceptación en el receptor y entrega cada ítem inteligentemente (**portapapeles** si proviene del Tendedero; carpeta **Descargas** si es un archivo).

---

## 2. Arquitectura General (Enfoque A)

SFTP directo desde Electron hacia `creative.net.ar` + descubrimiento LAN por UDP broadcast + transferencia directa por streaming HTTP local (sin servicios adicionales que desplegar ni mantener en el servidor).

```mermaid
flowchart LR
  subgraph Sender["MOUSE FIX (Emisor)"]
    Bar["FloatingTopBar"] --> BolsaUI["bolsa.html"]
    Tendedero["tendedero.html"] -->|"Drag & Drop / Botón → Bolsa"| BolsaUI
    OS["Explorador / Finder"] -->|"Drag & Drop"| BolsaUI
    BolsaUI --> Store["lib/bolsa-store.js"]
    Store --> Cloud["lib/bolsa-cloud.js (SFTP)"]
    Store --> LanTx["lib/bolsa-lan.js (UDP + HTTP)"]
  end

  Cloud -->|"SSH/SFTP + manifest.json (TTL 48h)"| VPS["creative.net.ar (Carpeta Google Drive montada)"]
  VPS -->|"Descargar por código"| ReceiverCloud["MOUSE FIX (Otra PC/Mac)"]

  LanTx -->|"UDP Broadcast :45891 (hostname)"| LanRx["MOUSE FIX en LAN (lib/bolsa-lan.js)"]
  LanTx -->|"POST /bolsa/offer + /bolsa/upload"| LanRx
  LanRx --> Notify["bolsa-notify.html (Aceptar/Rechazar)"]
  Notify -->|"Aceptado"| Deliver["Tendedero → Portapapeles | Archivo → Descargas"]
```

---

## 3. Interfaz de Usuario y Experiencia

### 3.1 Botón en Barra Flotante (`FloatingTopBar.jsx`)
- Nuevo botón **Bolsa** junto al botón del Tendedero, con badge numérico cuando hay elementos pendientes en la bolsa.
- Clic alterna la visibilidad de `bolsa.html`.

### 3.2 Ventana Flotante `bolsa.html`
- Estilo *Liquid Glass* oscuro coherente con `tendedero.html`, draggable y siempre visible cuando está abierta.
- **Zona de carga acumulable:**
  - Drag & Drop de uno o varios archivos desde Explorador/Finder + botón *"Agregar archivos..."*.
  - Drag & Drop directo desde `tendedero.html` (tarjetas de texto e imagen con `draggable="true"`) y botón rápido **"→ Bolsa"** en cada tarjeta del Tendedero.
  - Lista de ítems en la Bolsa con vista previa/ícono, nombre, tamaño, etiqueta de origen (`Tendedero` / `Archivo`), botón `×` individual y botón *"Vaciar"*.
- **Acciones:**
  - **Enviar a la Nube (48 h):** barra de progreso + código corto generado (ej. `7K9P2A`) con botón *"Copiar código"* y fecha/hora de expiración.
  - **Recibir por Código:** input compacto de código + botón *"Descargar"* dentro de `bolsa.html`.
  - **Equipos en Red Local:** lista en vivo de PC/Mac detectadas por `hostname` + ícono de SO; clic inicia envío LAN con indicador de espera de aceptación y progreso.
  - **Ajustes (engranaje):** configuración de `host`, `port`, `username`, `password`, `remoteBasePath` (carpeta montada de Google Drive) y botón *"Probar conexión"*.

### 3.3 Notificación de Recepción LAN (`bolsa-notify.html`)
- Ventana flotante no intrusiva en esquina inferior derecha (siempre encima).
- Muestra `senderHostname`, cantidad de ítems, tipos (archivos / recortes del Tendedero), peso total y botones **Aceptar** / **Rechazar** (timeout automático de 60 s).

---

## 4. Motor Nube (`lib/bolsa-cloud.js`)

- **Transporte:** SFTP con `ssh2-sftp-client` hacia `creative.net.ar`.
- **Estructura remota:**
  ```text
  <remoteBasePath>/mousefix-bolsa/<CODE>/
    ├── manifest.json
    ├── 0-<nombre-saneado>
    └── ...
  ```
- **Código:** 6 caracteres alfanuméricos sin caracteres ambiguos (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`), validado con `^[A-Z0-9]{6}$`, insensible a mayúsculas al ingresarlo.
- **`manifest.json`:**
  ```json
  {
    "version": 1,
    "code": "7K9P2A",
    "createdAt": 1798473600000,
    "expiresAt": 1798646400000,
    "senderHostname": "PC-JORGE",
    "senderPlatform": "win32",
    "items": [
      {
        "id": "item-1",
        "kind": "file",
        "name": "documento.pdf",
        "remoteFile": "0-documento.pdf",
        "size": 1048576
      }
    ]
  }
  ```
  Tipos de `kind`: `"file"`, `"tendedero-text"`, `"tendedero-image"`.
- **Retención 48 h y limpieza:**
  - Al consultar/descargar: si `Date.now() > expiresAt`, se rechaza (*"Código expirado"*) y se elimina la carpeta remota.
  - Purga perezosa en segundo plano: en cada subida se escanean carpetas en `mousefix-bolsa/` y se eliminan las vencidas (>48 h).
  - Comando `cron` opcional documentado para el servidor:
    `0 * * * * find /ruta/gdrive/mousefix-bolsa -mindepth 1 -maxdepth 1 -mmin +2880 -exec rm -rf {} +`

---

## 5. Motor Red Local (`lib/bolsa-lan.js`)

### 5.1 Autodetección (UDP Broadcast)
- Puerto UDP `45891` (`reuseAddr: true`, broadcast habilitado en interfaces IPv4 LAN activas).
- Beacon cada 3 s: `{ app: "mouse-fix-bolsa", version: 1, id, hostname: os.hostname(), platform: process.platform, httpPort }`.
- Pulso `discover` al abrir la Bolsa para refresco inmediato.
- Expiración de peers inactivos tras 12 s. Se ignora el propio `id`.

### 5.2 Transferencia Directa (HTTP Streaming)
- Servidor HTTP local en puerto `45892` (o puerto libre asignado si está ocupado, publicado en el beacon).
- **Oferta:** `POST /bolsa/offer` con `{ transferId, senderHostname, senderPlatform, items: [{ id, kind, name, size }] }`.
- **Respuesta:** queda pendiente hasta decisión del usuario en `bolsa-notify.html` (máx. 60 s). Si acepta, responde `{ accepted: true, token }` (token aleatorio de 32 bytes de un solo uso ligado a `transferId`).
- **Envío:** `POST /bolsa/upload/:transferId/:index` con header `X-Bolsa-Token` y cuerpo binario en streaming, reportando progreso a emisor y receptor.
- **Finalización:** `POST /bolsa/complete/:transferId` dispara la entrega final y notificación de éxito.

### 5.3 Entrega Inteligente (Nube y LAN)
- `kind === "tendedero-text"`: `clipboard.writeText(text)` + agregado al Tendedero local.
- `kind === "tendedero-image"`: `clipboard.writeImage(nativeImage.createFromBuffer(buf))` + agregado al Tendedero local.
- `kind === "file"`: escritura por streaming en `app.getPath('downloads')` vía archivo temporal `.part` renombrado al completar; si el archivo ya existe, se genera sufijo incremental (`nombre (1).ext`).

---

## 6. Seguridad y Manejo de Errores

- **Credenciales:** almacenadas localmente en `userData` (`bolsa-config.json`), con `password` cifrada mediante `electron.safeStorage`. Nunca hardcodeadas en código ni commiteadas.
- **Saneamiento de rutas:** `path.basename` + filtrado de caracteres peligrosos y bloqueo de `..` en todos los nombres de archivo recibidos.
- **Validación de códigos:** regex estricta `^[A-Z0-9]{6}$` antes de operar en SFTP.
- **Autorización LAN:** cero escritura sin aceptación explícita + token efímero por transferencia.
- **Resiliencia:** limpieza automática de archivos `.part` ante cancelación o corte de red; la Bolsa conserva los ítems tras un error para permitir reintento inmediato; botón *"Probar conexión"* valida login SFTP y permisos de escritura en la ruta de Google Drive.

---

## 7. Plan de Pruebas

- `tests/bolsa-store.test.js`: gestión de cola, archivos + ítems de Tendedero, deduplicación y saneamiento de nombres.
- `tests/bolsa-cloud.test.js`: generación/validación de códigos, `manifest.json` 48 h, rechazo de expirados, purga automática y entrega (con mock SFTP).
- `tests/bolsa-lan.test.js`: registro y expiración de peers, flujo completo en loopback (oferta → aceptar/rechazar → streaming de archivos e ítems de Tendedero), rechazo de tokens inválidos y protección contra path traversal.
- Verificación manual end-to-end contra `creative.net.ar` y entre equipos en LAN.
