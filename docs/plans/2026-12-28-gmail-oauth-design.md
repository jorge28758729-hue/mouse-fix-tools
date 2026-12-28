# Diseño: Control de Correos Gmail (OAuth2)

**Fecha:** 2026-12-28

## Arquitectura
1. **`lib/gmail-service.js`**:
   - OAuth2 loopback (`http://127.0.0.1:<port>/oauth2callback`) con `gmail.readonly`, `access_type=offline`, `prompt=consent`.
   - Auto-refresh de `access_token` vía `refresh_token`.
   - Polling a `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:unread+in:inbox&maxResults=15` + metadata (`From`, `Subject`, `Date`).
   - Descarte temporal por mensaje (`dismissMessage(id)`, `restoreDismissed()`).
2. **`main.js` & `preload.js`**:
   - Canales IPC `gmail-get-state`, `gmail-get-config`, `gmail-save-config`, `gmail-connect-oauth`, `gmail-disconnect`, `gmail-refresh`, `gmail-dismiss`, `gmail-restore`, broadcast `gmail-update`.
3. **UI Escritorio & Web Deck**:
   - `FloatingTopBar.jsx`: botón `MAIL` rojo pulsante + sonido cuando entra un correo nuevo.
   - `MonitorPopover.jsx`: pestaña `Mail` con correos no leídos, Quitar (`X`), Restaurar (`N`) y Abrir Gmail.
   - `FloatingBarTab.jsx`: configuración OAuth2 (`Client ID`, `Client Secret`, intervalo, sonido, Conectar con Google / Desconectar).
   - `public/remote/`: tarjeta resumen `Gmail` en Inicio + listado `Correos Gmail` en Monitores.
