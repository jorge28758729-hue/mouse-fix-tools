# Diseño: Panel de Wi-Fi en Pestaña Red

**Fecha:** 2026-12-28
**Objetivo:** Permitir ver el estado Wi-Fi, escanear redes, conectar/desconectar y abrir la configuración de Wi-Fi de Windows desde la pestaña `Red` de `MonitorPopover.jsx`.

## Componentes
1. **`lib/wifi-service.js`**:
   - Parsers para `netsh wlan show interfaces`, `netsh wlan show networks mode=bssid`, y `netsh wlan show profiles` (soportando salida de Windows en español e inglés).
   - Generador de XML WLAN seguro (escape XML) para redes nuevas con WPA2/WPA3 o abiertas, ejecutado con `execFile('netsh', ...)` sin shell.
   - Métodos: `getWifiStatus()`, `scanWifiNetworks()`, `connectWifi({ ssid, password })`, `disconnectWifi()`.
2. **`main.js` & `preload.js`**:
   - IPC handlers: `wifi-get-status`, `wifi-scan`, `wifi-connect`, `wifi-disconnect`, `wifi-open-settings` (`shell.openExternal('ms-settings:network-wifi')`).
3. **`src/components/MonitorPopover.jsx`**:
   - Tarjeta **Wi-Fi** en la pestaña `net` con estado actual, botón **Configurar / Escanear**, **Desconectar**, **Windows Wi-Fi**, listado de redes y formulario inline de contraseña.
