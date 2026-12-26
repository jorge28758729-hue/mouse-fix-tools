# Diseño: Web Deck (Android 4.4.4+), Integración Zabbix y Escritorio Extendido

**Fecha:** 2026-12-26  
**Proyecto:** MOUSE FIX (`nova-mouse`)  
**Enfoque elegido:** Servidor HTTP nativo (`node:http`) + Cliente web ES5 puro + Helper Swift (`CGVirtualDisplay`)

---

## Objetivo

Convertir cualquier celular o tablet —incluyendo dispositivos antiguos como **Android 4.4.4 (KitKat / Chromium 30)**— en un **Web Deck** de control remoto y monitoreo para macOS con autenticación por **PIN aleatorio**, integración con **Zabbix** (alarmas en Mac y móvil) y **extensión de escritorio** mediante monitor virtual nativo.

---

## Fases de Implementación

### Fase 1: Servidor Web, PIN y Web Deck (Android 4.4.4+)
- **Backend (`lib/remote-server.js`)**:
  - Servidor `node:http` en `0.0.0.0:38420`, configurable (encendido/apagado desde Settings o barra flotante).
  - Muestra URL local (`http://<IP-LAN>:38420`), PIN aleatorio de 4–6 dígitos y botón **Nuevo PIN** (invalida sesiones previas).
  - `POST /api/auth`: valida el PIN con protección contra fuerza bruta (bloqueo temporal tras 5 intentos fallidos) y emite cookie `HttpOnly; SameSite=Lax`.
  - `GET /api/state`: estado unificado en vivo (CPU, RAM, Batería, Red, Pings con alertas, Clima, Reloj, Recordatorios, Cronómetro, Zabbix, Apps de la barra).
  - `POST /api/action`: acciones multimedia (Play/Pause, Anterior, Siguiente, Vol +/-, Mute), **Optimizar Chrome**, Bloquear pantalla, Captura al Tendedero, lanzar/enfocar apps, gestionar recordatorios y cronómetro.
- **Frontend móvil (`public/remote/`)**:
  - HTML5 + CSS3 clásico (`inline-block` / `-webkit-box`, sin CSS Grid ni variables CSS) + JavaScript **ES5 puro** (`var`, `function`, `XMLHttpRequest`, sin `fetch`/`Promise`/arrow functions).
  - Estética oscura/glass consistente con `MonitorPopover` y `WeatherPopover`, organizada en 4 pestañas: **Inicio**, **Controles & Macros**, **Productividad** y **Monitores**.

### Fase 2: Integración con Zabbix
- **Servicio (`lib/zabbix-service.js`)**:
  - Configuración en `button-config.json` (URL/IP, usuario, contraseña, intervalo de polling, opción de TLS local autofirmado). Las credenciales nunca se envían al renderer ni al Web Deck.
  - Cliente JSON-RPC (`api_jsonrpc.php`) con `user.login`, soporte `Authorization: Bearer` (Zabbix 6.4/7+) y fallback `auth` (Zabbix 5/6), re-login automático ante expiración.
  - Consulta `problem.get` / `trigger.get` / `host.get` y calcula `totalProblems`, `criticalCount`, `hasAlert` y `lastError`.
- **UI**:
  - Nueva pestaña **Zabbix** en `MonitorPopover.jsx` con punto rojo pulsante cuando hay alarmas activas.
  - Botón con alerta roja en `FloatingTopBar.jsx` mostrando cantidad de alarmas.
  - Tarjeta widget de Zabbix en el Dashboard del Web Deck móvil.

### Fase 3: Extensión de Escritorio Virtual en macOS
- **Helper nativo (`native/nova-display.swift`)**:
  - Crea/destruye un monitor virtual usando `CGVirtualDisplay` (aparece en *Ajustes del Sistema > Pantallas* sin dongle físico), con resoluciones aptas para tablets/celulares (`1280x720`, `1024x600`, `960x540`).
  - Captura frames del `CGDirectDisplayID` virtual (~8–15 FPS, JPEG comprimido) para servirlos por **`GET /api/screen/stream`** como **MJPEG (`multipart/x-mixed-replace`)**, 100% compatible con Android 4.4.4 sin WebRTC.
  - Recibe eventos táctiles (`POST /api/screen/input`) con coordenadas normalizadas `0..1` (`tap`, `doubleTap`, `rightClick`) y los traduce a eventos `CGEvent` mapeados al monitor virtual.
- **UI**:
  - Controles para activar/desactivar y elegir resolución desde Settings y desde el Web Deck (pestaña **Pantalla** en modo pantalla completa).
