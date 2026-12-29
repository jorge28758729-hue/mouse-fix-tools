# Diseño: Ventana de Dashboard para Segundo Monitor (`#/dashboard`)

**Fecha:** 2026-12-29  
**Estado:** Aprobado  

## 1. Objetivo
Crear una ventana dedicada en MOUSE FIX pensada para el segundo monitor, manteniendo el estilo visual actual (`obsidian`, `glass-card`, `electric-indigo`, Framer Motion, Lucide), que reúna toda la información y herramientas del ecosistema en una sola pantalla personalizable, con soporte para expandir cualquier módulo a pantalla completa dentro de la misma ventana.

## 2. Arquitectura General
Se agrega una nueva ruta React `#/dashboard` en `src/main.jsx` cargada por un `BrowserWindow` dedicado en `main.js`.
- **Reutilización total:** Comparte Tailwind v4, `index.css`, animaciones Framer Motion y toda la API IPC expuesta en `preload.js` (`window.electronAPI`).
- **Ventana sin bordes (`frame: false`):**
  - Barra superior propia arrastrable (`-webkit-app-region: drag`) con botones no-drag: título/estado, **"Enviar a Monitor 2"** (mueve y maximiza en la pantalla secundaria cuando hay más de un monitor), **Editar Diseño**, **Agregar Widget (+)**, **Maximizar / Pantalla Completa**, **Minimizar** y **Cerrar/Ocultar**.
  - Acceso rápido desde `FloatingTopBar.jsx` y `App.jsx`.
  - Persistencia de geometría (`x`, `y`, `width`, `height`, `isMaximized`) en archivo de configuración para reabrir en el mismo monitor y tamaño.

## 3. Grilla Personalizable, Redimensionamiento Libre y Multi-Instancia
- **Grilla CSS de 12 columnas** con altura de fila modular (`grid-auto-rows`) y tarjetas `glass-card`.
- **Estructura de cada widget en el layout:**
  ```json
  {
    "id": "weather-1735481000",
    "type": "weather",
    "colSpan": 4,
    "rowSpan": 2,
    "config": { "city": "Buenos Aires", "lat": -34.61, "lon": -58.38, "timezone": "America/Argentina/Buenos_Aires" }
  }
  ```
- **Modo "Editar Diseño":**
  - **Reordenar:** Drag & drop de tarjetas para cambiar su posición en la grilla.
  - **Redimensionamiento libre:** Tirador en la esquina inferior derecha de cada tarjeta que permite ajustar `colSpan` (2–12) y `rowSpan` (1–6) arrastrando con el mouse, con feedback visual en vivo.
  - **Agregar / Quitar:** Botón `✕` para quitar un widget y un panel **"Catálogo de Widgets (+)"** para agregar módulos disponibles (incluyendo múltiples instancias de **Clima** por ciudad).
- **Persistencia:** Se guarda automáticamente vía IPC (`dashboard-get-config` / `dashboard-save-config`) en `userData`.

## 4. Módulos Disponibles (Vista Resumen + Pantalla Completa)
Al hacer clic en cualquier tarjeta (fuera del modo edición), la grilla transiciona con `AnimatePresence` a la vista **Pantalla Completa** de ese módulo dentro de la misma ventana, con barra superior **← Volver al Dashboard** (y atajo `Esc`):

1. **Tendedero:** Últimas capturas en grilla / galería completa con copiar, eliminar, limpiar todo y drag hacia Bolsa.
2. **Bolsa:** Estado de cola y transferencias / envío LAN (peers) y Cloud (Google Drive / código), historial y descargas.
3. **Mail (Gmail):** Contador y últimos correos / lista completa, refrescar, descartar/restaurar y configuración de cuenta.
4. **Zabbix:** Resumen de alertas activas / tabla completa de problemas, severidades, descartar/restaurar y configuración de servidor.
5. **TV / Control OTT:** Estado de canales/servicios / lista completa de incidentes, acciones y configuración.
6. **Ping:** Latencia actual y mini sparkline / múltiples targets simultáneos, gráficos detallados, agregar/detener/eliminar targets.
7. **Sistema & Procesos:** CPU, RAM, Red / métricas detalladas + lista de procesos con Kill y Trim Chrome RAM.
8. **Clima (Multi-ciudad):**
   - **Extensión de `lib/weather-service.js`:** Búsqueda de ciudades (Open-Meteo Geocoding API) y obtención de clima + pronóstico horario por coordenadas y zona horaria (`timezone=auto`), manteniendo la ubicación automática por defecto.
   - **Tarjeta compacta:** Ciudad configurada, temperatura, icono, condición y hora local. Permite elegir/cambiar ciudad.
   - **Vista Pantalla Completa:** Hora actual en vivo (reloj en tiempo real según la zona horaria de la ciudad), clima actual detallado, pronóstico horario del **resto del día actual** y pronóstico extendido de los próximos días.
9. **Reloj / Recordatorios / Timer:** Hora, próximos recordatorios y timer activo / gestión completa de recordatorios, estilos de reloj y temporizador.
10. **Wi-Fi:** Red conectada y señal / escaneo de redes, conectar/desconectar y acceso a ajustes.
11. **Control Remoto:** Estado ON/OFF y PIN / activación, regeneración de PIN y URL de conexión.
