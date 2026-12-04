# MOUSE FIX Tools 🖱️✨

Utilidad nativa de productividad para **macOS (Apple Silicon `arm64`)** que combina remapeo avanzado de botones del mouse, monitor de sistema en tiempo real con gestor de procesos y un reemplazo nativo de **Pock** para la **Touch Bar** (con control completo de **Spotify**).

---

## 🚀 Características Principales

### 1. Control Avanzado de Mouse y Teclado
- **Grabador de Atajos**: Asigna combinaciones de teclas (`Cmd+C`, `Cmd+V`, `Cmd+Space`, etc.) a botones extra del mouse o teclas especiales.
- **Gestos de Movimiento**: Ejecuta acciones manteniendo presionado un botón y moviendo el mouse en 4 direcciones (Arriba, Abajo, Izquierda, Derecha), además de un clic, doble clic y mantener presionado.
- **Detección del Botón Copilot**: Reconoce la firma de hardware `Shift + Cmd` del botón físico Copilot sin interferir con atajos estándar como `Cmd+Tab`.
- **Scroll Inteligente Selectivo**: Invierte la dirección de la rueda únicamente en ratones externos discretos, dejando intacto el desplazamiento natural del Trackpad.
- **Acciones de Sistema**: Mission Control, App Exposé, Mostrar Escritorio, Launchpad, Captura de Pantalla al portapapeles, Spotlight, control de volumen y apertura instantánea de aplicaciones.

### 2. Monitor de Sistema en Barra de Menú & Modal Glassmorphic
Módulos nativos Retina en la barra de menú superior (`NSStatusBar`) con actualización cada 1 segundo vía C/Mach/IOKit:
- **Red (`↓` / `↑`)**: Velocidad instantánea de descarga y subida en tiempo real.
- **CPU (`%`)**: Uso total con barra y color dinámico según carga (`<50%` cian, `50–80%` ámbar, `>80%` rojo).
- **Memoria RAM (`%`)**: Memoria activa, wired y comprimida sobre el total físico.
- **Batería (`%` + Autonomía)**: Porcentaje, estado de carga (`⚡`), tiempo restante o de carga completa. Configurable desde la app o el menú de la bandeja en **`Oculta` | `Barra Superior` | `Touch Bar` | `Ambas`**.

Al hacer clic en cualquiera de los módulos superiores (o **mantener presionado** sobre las métricas en la Touch Bar) se abre un **popover flotante glassmorphic** con 4 pestañas:
- **CPU / RAM**: Top 25 procesos en vivo, buscador por nombre o PID, y botones **Matar (`SIGTERM`)** y **Forzar (`SIGKILL`)** con confirmación en 2 clics. Protege automáticamente procesos críticos de macOS (`PID <= 100`, `kernel_task`, `launchd`, `WindowServer`, `TouchBarServer`, `Dock`, `Finder`, etc.) y los propios procesos de la app.
- **Red**: Tarjetas de descarga/subida, totales de sesión, interfaz activa (`en0`) y gráfico SVG de los últimos 60 segundos.
- **Batería y Disco**: Estado de carga, autonomía, **Salud (%)**, **Ciclos**, adaptador conectado y tarjeta de **Disco Mac** (porcentaje y GB usados/libres; al tocarla abre **Mac Sai**).

### 3. Touch Bar Nativa (Reemplazo de Pock en `arm64`)
Implementada directamente en Swift con `DFRFoundation` (sin Rosetta):
- **Dock + Apps Abiertas**: Muestra las apps fijadas en tu Dock en orden real, seguidas de las apps abiertas no fijadas, con puntito indicador debajo (cian para la app activa, blanco tenue en segundo plano) y scroll táctil horizontal.
- **Métricas en Touch Bar**: Cápsulas compactas de Red, CPU, RAM y Batería fijas a la derecha.
- **Gestos en la Touch Bar**:
  - **Toque corto en un ícono del Dock**: abre o trae al frente la aplicación.
  - **Mantener presionado (~0.35s) cualquier ícono del Dock**: gira la Touch Bar al **Modo Spotify**.
  - **Toque corto en Red / CPU / RAM / Batería**: minimiza la barra para mostrar los **controles originales de macOS** (volumen, brillo, micrófono), dejando el ícono de MOUSE FIX en el Control Strip para volver con un toque.
  - **Mantener presionado (~0.38s) en Red / CPU / RAM / Batería**: abre el modal glassmorphic en pantalla directamente en esa pestaña.
- **Modo Spotify en Touch Bar**:
  - Botón **`←`** para volver al Dock.
  - **Portada real del álbum** + título y artista (tocar abre/enfoca Spotify).
  - **Ecualizador animado** en vivo mientras suena la música.
  - Controles **`⏮`**, **`▶ / ⏸`** y **`⏭`**.
  - **Barra de progreso táctil** amplia para adelantar o retroceder deslizando el dedo.
  - **Control de Volumen** (tocar el parlante silencia/reactiva; **mantener presionado** expande la barra de volumen a todo el ancho con porcentaje exacto para ajuste fino).
  - Botón **`EQ`** para abrir **eqMac**.

---

## 🏗️ Arquitectura del Proyecto

```text
nova-mouse/
├── main.js                   # Proceso principal Electron, IPC, ventana popover y ciclo de vida de helpers
├── preload.js                # Puente seguro contextBridge entre Electron y React
├── lib/
│   └── process-manager.js    # Listado seguro (ps) y terminación (SIGTERM/SIGKILL) con lista de protegidos
├── native/
│   ├── nova-handler.swift    # Motor CGEventTap para mouse, scroll selectivo, teclado y botón Copilot
│   ├── nova-bar-bridge.h     # Bridging header Objective-C para DFRFoundation (Touch Bar)
│   └── nova-bar.swift        # Helper nativo Swift arm64: NSStatusBar, Touch Bar, IOKit/Mach y Spotify
├── src/
│   ├── App.jsx               # Panel principal de configuración de MOUSE FIX
│   ├── components/
│   │   └── MonitorPopover.jsx# Popover glassmorphic (#/popover) para CPU, RAM, Red, Batería y Disco
│   ├── main.jsx              # Enrutador entre ventana principal y #/popover
│   └── index.css             # Estilos Tailwind CSS v4
├── tests/
│   └── process-manager.test.js # Pruebas unitarias y de integración (node:test)
└── docs/plans/               # Documentos de diseño e implementación
```

---

## 🛠️ Requisitos y Desarrollo

### Requisitos
- macOS en Apple Silicon (`arm64`)
- Xcode Command Line Tools (`swiftc`)
- Node.js v20+

### Comandos
```bash
# Instalar dependencias
npm install

# Ejecutar pruebas automatizadas
npm test

# Compilar helper nativo Swift (nova-bar)
npm run build:native

# Iniciar en modo desarrollo (Vite + Electron)
npm run dev

# Compilar instalador de producción (.dmg y .zip)
npm run dist
```

### Permisos en macOS
1. **Accesibilidad** (*Configuración del Sistema → Privacidad y seguridad → Accesibilidad*): necesario para que `nova-handler` intercepte botones del mouse, gestos y scroll.
2. **Automatización** (*Privacidad y seguridad → Automatización*): macOS lo solicita la primera vez para controlar **Spotify** y el volumen del sistema desde `nova-bar`.
3. **Pock**: Si tenés instalado `Pock.app`, MOUSE FIX lo detecta automáticamente y ofrece un botón **"Cerrar Pock y activar"** para evitar conflictos en la Touch Bar.
