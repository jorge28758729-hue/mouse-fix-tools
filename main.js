const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, dialog } = require('electron');
const path = require('path');
const { spawn, exec, execFile } = require('child_process');
const fs = require('fs');
const { getTopProcesses, killProcessSafe } = require('./lib/process-manager');
const {
  isValidVideoFile,
  sanitizeWallpaperConfig,
  getCatalogWithStatus,
  downloadCatalogItem,
  deleteCatalogItem,
} = require('./lib/wallpaper-catalog');
const {
  sanitizeTrackpadGesturesConfig,
  buildTrackpadHandlerArgs,
} = require('./lib/trackpad-gestures');

// Disable GPU acceleration to fix black screen issues on some Macs
app.disableHardwareAcceleration();

let mainWindow;
let popoverWindow = null;
let tray;
let nativeHelper;
let barHelper = null;
let barStdoutBuffer = '';
let barRestartAttempts = 0;
let barStartedAt = 0;
let barRestartTimer = null;
let wallpaperHelper = null;
let wallpaperStdoutBuffer = '';
let wallpaperStatus = { status: 'stopped', reason: 'manual', message: '' };
const wallpapersDir = path.join(app.getPath('userData'), 'wallpapers');
let cachedConfig = null;
let activePopoverTab = 'cpu';
let lastPopoverBlurTime = 0;
let latestMetrics = null;
const networkHistory = [];
const MAX_NET_HISTORY = 60;
const APP_NAME = 'MOUSE FIX';
const configPath = path.join(app.getPath('userData'), 'button-config.json');
let lastExecutionTime = 0;
const EXECUTION_COOLDOWN = 1500; // ms
let lastModifierDownTime = 0; // Timestamp of last modifier key-down, used to gate Copilot detection
const COPILOT_MODIFIER_GATE_MS = 80; // ms — if a modifier was pressed more recently than this, ignore system-events

// Single Instance Lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else {
      createWindow(true);
    }
  });
}

// Interaction Tracking
const buttonStates = new Map(); // buttonId -> { lastDown, lastUp, clickCount, timer, startX, startY, isDragging }
const HOLD_THRESHOLD = 500;
const DOUBLE_CLICK_DELAY = 300;
const GESTURE_THRESHOLD = 50;

// Modifier Flags (macOS)
const MODIFIERS = {
  COMMAND: 1048576,
  SHIFT: 131072,
  ALT: 524288,
  CONTROL: 262144,
};

const VALID_BATTERY_MODES = ['off', 'menubar', 'touchbar', 'both'];

function loadConfig(forceReload = false) {
  if (cachedConfig && !forceReload) return cachedConfig;
  
  const defaults = {
    invertScroll: false,
    autoStart: false,
    showMenuBarMonitor: true,
    enableTouchBar: true,
    enableTendedero: true,
    batteryMode: 'both',
    wallpaper: sanitizeWallpaperConfig({}),
    trackpadGestures: sanitizeTrackpadGesturesConfig({}),
  };

  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      cachedConfig = { ...defaults, ...parsed };
      cachedConfig.wallpaper = sanitizeWallpaperConfig(parsed.wallpaper);
      cachedConfig.trackpadGestures = sanitizeTrackpadGesturesConfig(parsed.trackpadGestures);
      if (!VALID_BATTERY_MODES.includes(cachedConfig.batteryMode)) {
        cachedConfig.batteryMode = 'both';
      }
      return cachedConfig;
    }
  } catch (e) {
    console.error('Error loading config:', e);
  }
  cachedConfig = defaults;
  return cachedConfig;
}

function saveConfig(config, overwriteAssignments = false) {
  try {
    const current = { ...loadConfig() };
    let updated;
    
    if (overwriteAssignments) {
      // Remove all existing button/key assignments to allow deletions to persist
      for (const key in current) {
        if (key.startsWith('mouse-') || 
            key.startsWith('key-') || 
            key.startsWith('copilot-button') || 
            key.startsWith('system-button')) {
          delete current[key];
        }
      }
      updated = { ...current, ...config };
    } else {
      updated = { ...current, ...config };
    }
    
    fs.writeFileSync(configPath, JSON.stringify(updated, null, 2));
    cachedConfig = updated; // Update cache
  } catch (e) {
    console.error('Error saving config:', e);
  }
}

function refreshTrayMenu() {
  if (!tray) return;
  const cfg = loadConfig();
  const batteryMode = VALID_BATTERY_MODES.includes(cfg.batteryMode) ? cfg.batteryMode : 'both';
  const contextMenu = Menu.buildFromTemplate([
    { label: `Abrir ${APP_NAME}`, click: () => { if (mainWindow) mainWindow.show(); else createWindow(); } },
    { type: 'separator' },
    {
      label: 'Monitor Barra Superior',
      type: 'checkbox',
      checked: cfg.showMenuBarMonitor !== false,
      click: (item) => updateBarSettings({ showMenuBarMonitor: item.checked })
    },
    {
      label: 'Touch Bar (Dock + Monitor)',
      type: 'checkbox',
      checked: cfg.enableTouchBar !== false,
      click: (item) => updateBarSettings({ enableTouchBar: item.checked })
    },
    {
      label: 'Tendedero (Capturas en Soga + Touch Bar)',
      type: 'checkbox',
      checked: cfg.enableTendedero !== false,
      click: (item) => updateBarSettings({ enableTendedero: item.checked })
    },
    {
      label: 'Batería',
      submenu: [
        { label: 'Ambas (Barra + Touch Bar)', type: 'radio', checked: batteryMode === 'both', click: () => updateBarSettings({ batteryMode: 'both' }) },
        { label: 'Solo Barra Superior', type: 'radio', checked: batteryMode === 'menubar', click: () => updateBarSettings({ batteryMode: 'menubar' }) },
        { label: 'Solo Touch Bar', type: 'radio', checked: batteryMode === 'touchbar', click: () => updateBarSettings({ batteryMode: 'touchbar' }) },
        { label: 'Oculta', type: 'radio', checked: batteryMode === 'off', click: () => updateBarSettings({ batteryMode: 'off' }) },
      ]
    },
    { type: 'separator' },
    { label: 'Invertir Scroll', type: 'checkbox', checked: cfg.invertScroll, click: (item) => toggleInvertScroll(item.checked) },
    { label: 'Cargar al Inicio', type: 'checkbox', checked: cfg.autoStart, click: (item) => toggleAutoStart(item.checked) },
    { type: 'separator' },
    { label: 'Salir', click: () => app.quit() }
  ]);
  tray.setContextMenu(contextMenu);
}

function createTray() {
  const iconPath = path.join(__dirname, 'public', 'tray-icon.png'); 
  if (fs.existsSync(iconPath)) {
    tray = new Tray(iconPath);
    tray.setToolTip(APP_NAME);
    refreshTrayMenu();
    
    tray.on('click', () => {
      if (mainWindow) mainWindow.show();
    });
  }
}

function toggleAutoStart(enabled) {
  saveConfig({ autoStart: enabled });
  app.setLoginItemSettings({
    openAtLogin: enabled,
    path: app.getPath('exe'),
    args: enabled ? ['--hidden'] : []
  });
  refreshTrayMenu();
}

function toggleInvertScroll(enabled) {
  saveConfig({ invertScroll: enabled });
  startNativeHelper(); // Restart helper with new flag
  refreshTrayMenu();
}

function updateBarSettings(settings) {
  const patch = {};
  if (typeof settings.showMenuBarMonitor === 'boolean') {
    patch.showMenuBarMonitor = settings.showMenuBarMonitor;
  }
  if (typeof settings.enableTouchBar === 'boolean') {
    patch.enableTouchBar = settings.enableTouchBar;
  }
  if (typeof settings.enableTendedero === 'boolean') {
    patch.enableTendedero = settings.enableTendedero;
  }
  if (typeof settings.batteryMode === 'string' && VALID_BATTERY_MODES.includes(settings.batteryMode)) {
    patch.batteryMode = settings.batteryMode;
  }
  saveConfig(patch);
  const updated = loadConfig();
  const batteryMode = VALID_BATTERY_MODES.includes(updated.batteryMode) ? updated.batteryMode : 'both';
  sendBarCommand({
    cmd: 'config',
    showMenuBar: updated.showMenuBarMonitor !== false,
    enableTouchBar: updated.enableTouchBar !== false,
    enableTendedero: updated.enableTendedero !== false,
    batteryMode,
  });
  refreshTrayMenu();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bar-settings-updated', {
      showMenuBarMonitor: updated.showMenuBarMonitor !== false,
      enableTouchBar: updated.enableTouchBar !== false,
      enableTendedero: updated.enableTendedero !== false,
      batteryMode,
    });
  }
  return updated;
}

function createWindow(showOnReady = true) {
  if (mainWindow) {
    mainWindow.show();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1000,
    height: 850,
    show: false,
    frame: true, 
    transparent: false, 
    backgroundColor: '#0a0a0a',
    title: APP_NAME,
    icon: path.join(__dirname, 'icon.icns'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });

  if (!app.isPackaged) {
    mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    if (showOnReady) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.on('close', (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      mainWindow.hide();
    }
    return false;
  });
}

function executeAction(action) {
  if (!action) return;
  
  const now = Date.now();
  if (now - lastExecutionTime < EXECUTION_COOLDOWN) {
    console.log('Acción bloqueada por cooldown (prevención de repetición)');
    return;
  }
  
  lastExecutionTime = now;
  console.log('Ejecutando:', action.type, action.value);

  switch (action.type) {
    case 'open-app':
      if (action.value) {
        // Usar ruta absoluta y spawn para máxima velocidad
        const child = spawn('/usr/bin/open', ['-a', action.value], {
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      }
      break;
    case 'shortcut':
      handleShortcutAction(action);
      break;
    case 'browser-back':
      exec(`osascript -e 'tell application "System Events" to keystroke "[" using command down'`);
      break;
    case 'browser-forward':
      exec(`osascript -e 'tell application "System Events" to keystroke "]" using command down'`);
      break;
    case 'close-window':
      exec(`osascript -e 'tell application "System Events" to keystroke "w" using command down'`);
      break;
    case 'system':
      handleSystemAction(action.value);
      break;
    case 'copilot':
      shell.openExternal('https://copilot.microsoft.com');
      break;
    default:
      console.log('Acción desconocida:', action.type);
  }
}

function handleShortcutAction(action) {
  if (!action.value && !action.keyCode) return;
  
  // Custom recorded shortcut
  if (action.keyCode) {
    const rawMods = action.modifiers || [];
    // Normalize modifier names for AppleScript
    const mods = rawMods.map(m => {
      const lower = m.toLowerCase();
      if (lower === 'cmd' || lower === 'command') return 'command';
      if (lower === 'shift') return 'shift';
      if (lower === 'alt' || lower === 'option') return 'option';
      if (lower === 'ctrl' || lower === 'control') return 'control';
      return m;
    });

    let script;
    if (mods.length > 0) {
      // Use explicit key down/up to ensure modifiers are held before the key code is triggered
      const downCommands = mods.map(m => `key down ${m}`).join('\n      ');
      const upCommands = mods.map(m => `key up ${m}`).reverse().join('\n      ');
      script = `tell application "System Events"
      ${downCommands}
      key code ${action.keyCode}
      ${upCommands}
    end tell`;
    } else {
      script = `tell application "System Events" to key code ${action.keyCode}`;
    }
    exec(`osascript -e '${script}'`);
  } else {
    // Legacy keystroke
    const script = `tell application "System Events" to keystroke "${action.value}"`;
    exec(`osascript -e '${script}'`);
  }
}

function handleSystemAction(value) {
  const scripts = {
    'mission-control': "tell application \"System Events\" to key code 126 using control down",
    'desktop': "tell application \"System Events\" to key code 103",
    'launchpad': "do shell script \"open -a 'Launchpad'\"",
    'app-expose': "tell application \"System Events\" to key code 125 using control down",
    'next-space': "tell application \"System Events\" to key code 124 using control down",
    'prev-space': "tell application \"System Events\" to key code 123 using control down",
    'app-switcher': "tell application \"System Events\" to key code 48 using command down",
    'copy': "tell application \"System Events\" to keystroke \"c\" using command down",
    'paste': "tell application \"System Events\" to keystroke \"v\" using command down",
    'mute': "set volume with output muted",
    'vol-up': "set volume (output volume of (get volume settings) + 5)",
    'vol-down': "set volume (output volume of (get volume settings) - 5)",
    'screenshot': "tell application \"System Events\" to key code 21 using {command down, control down, shift down}",
    'spotlight': "tell application \"System Events\" to key code 49 using command down",
    'force-quit': "tell application \"System Events\" to key code 53 using {command down, option down}",
    'apps-folder': "do shell script \"open /Applications\"",
  };
  
  if (scripts[value]) {
    exec(`osascript -e '${scripts[value]}'`);
  }
}

function handleInteraction(buttonId, eventType, flags, x, y, isRepeat = false) {
  const now = Date.now();
  
  // Ignorar eventos de repetición automática para evitar bucles
  if (isRepeat) return;
  
  // Normalizar tipos de evento (teclado -> mouse) para reutilizar lógica
  const normalizedType = eventType.replace('key-', 'mouse-');
  let state = buttonStates.get(buttonId) || { lastDown: 0, lastUp: 0, clickCount: 0, timer: null, startX: 0, startY: 0, isDragging: false };

  if (normalizedType === 'mouse-down') {
    state.lastDown = now;
    state.startX = x;
    state.startY = y;
    state.isDragging = false;
    
    if (state.timer) clearTimeout(state.timer);
    
    state.timer = setTimeout(() => {
      if (!state.isDragging) {
        findAndExecuteAction(buttonId, 'hold', flags);
        state.clickCount = 0;
      }
    }, HOLD_THRESHOLD);
    
    // EJECUCIÓN INSTANTÁNEA PARA APPS:
    const config = loadConfig();
    let action = config[`${buttonId}:single`] || config[buttonId];
    
    if (buttonId === 'copilot-button') {
      action = action || config['copilot-button:single'] || config['copilot-button'];
    }
    
    console.log(`[Interaction] buttonId: ${buttonId}, action: ${action ? action.name : 'none'}, isRepeat: ${isRepeat}`);
    
    if (action && action.type === 'open-app' && !isRepeat) {
      const startTime = Date.now();
      console.log(`[Timer] Triggering instant action for ${buttonId}: ${action.name}`);
      executeAction(action);
      const duration = Date.now() - startTime;
      console.log(`[Timer] Instant execution call took ${duration}ms`);
      state.clickCount = 0;
      if (state.timer) clearTimeout(state.timer);
    }
    
  } else if (eventType === 'mouse-drag') {
    if (!state.startX) return;
    const dx = x - state.startX;
    const dy = y - state.startY;
    const dist = Math.sqrt(dx*dx + dy*dy);
    
    if (dist > GESTURE_THRESHOLD) {
      state.isDragging = true;
      if (state.timer) clearTimeout(state.timer);
    }
  } else if (normalizedType === 'mouse-up') {
    if (state.timer) clearTimeout(state.timer);
    
    if (state.isDragging) {
      const dx = x - state.startX;
      const dy = y - state.startY;
      
      let direction = '';
      if (Math.abs(dx) > Math.abs(dy)) {
        direction = dx > 0 ? 'right' : 'left';
      } else {
        direction = dy > 0 ? 'down' : 'up';
      }
      
      findAndExecuteAction(buttonId, `gest-${direction}`, flags);
      state.isDragging = false;
      state.clickCount = 0;
    } else {
      const duration = now - state.lastDown;
      if (duration < HOLD_THRESHOLD) {
        state.clickCount++;
        
        // Si el botón ya disparó una app en el down, el clickCount será 0
        if (state.clickCount === 0) {
          buttonStates.set(buttonId, state);
          return;
        }

        if (state.clickCount === 2) {
          findAndExecuteAction(buttonId, 'double', flags);
          state.clickCount = 0;
        } else {
          state.timer = setTimeout(() => {
            // Solo disparamos si no es una app (que ya se disparó en el down)
            const config = loadConfig();
            const action = config[`${buttonId}:single`] || config[buttonId];
            if (!action || action.type !== 'open-app') {
              findAndExecuteAction(buttonId, 'single', flags);
            }
            state.clickCount = 0;
          }, DOUBLE_CLICK_DELAY);
        }
      }
    }
  }
  
  buttonStates.set(buttonId, state);
}

function findAndExecuteAction(buttonId, interactionType, flags) {
  const config = loadConfig();
  
  let activeModifiers = [];
  if (flags & MODIFIERS.COMMAND) activeModifiers.push('cmd');
  if (flags & MODIFIERS.SHIFT) activeModifiers.push('shift');
  if (flags & MODIFIERS.ALT) activeModifiers.push('alt');
  if (flags & MODIFIERS.CONTROL) activeModifiers.push('ctrl');
  
  const modifierString = activeModifiers.sort().join('+');
  
  // Try matching with modifiers first
  let matchKey = `${buttonId}:${interactionType}:${modifierString}`;
  if (config[matchKey]) {
    executeAction(config[matchKey]);
    return;
  }
  
  // Try matching without modifiers
  matchKey = `${buttonId}:${interactionType}`;
  if (config[matchKey]) {
    executeAction(config[matchKey]);
    return;
  }
  
  if (interactionType === 'single' && config[buttonId]) {
    executeAction(config[buttonId]);
  }
}

// Mapa de teclas de sistema que no deben triggerear clics por sí solas
const SYSTEM_MODIFIER_KEYS = [54, 55, 56, 57, 58, 59, 60, 61, 62, 63];

function executeTrackpadSeek(direction, seconds) {
  const delta = direction === 'backward' ? -Math.abs(seconds || 5) : Math.abs(seconds || 5);
  const script = `
    if application "Spotify" is running then
      tell application "Spotify"
        set curPos to player position
        set nextPos to curPos + (${delta})
        if nextPos < 0 then set nextPos to 0
        set player position to nextPos
      end tell
    else if application "Music" is running then
      tell application "Music"
        set curPos to player position
        set nextPos to curPos + (${delta})
        if nextPos < 0 then set nextPos to 0
        set player position to nextPos
      end tell
    end if
  `;
  execFile('osascript', ['-e', script], (err) => {
    if (err) console.error('Trackpad seek error:', err.message);
  });
}

function startNativeHelper() {
  if (nativeHelper) nativeHelper.kill();

  const helperPath = app.isPackaged 
    ? path.join(process.resourcesPath, 'nova-handler') 
    : path.join(__dirname, 'native', 'nova-handler');

  if (!fs.existsSync(helperPath)) {
    console.error('Helper no encontrado en:', helperPath);
    return;
  }

  const config = loadConfig();
  const args = [
    ...(config.invertScroll ? ['--invert-scroll'] : []),
    ...buildTrackpadHandlerArgs(config.trackpadGestures),
  ];

  nativeHelper = spawn(helperPath, args);
  
  nativeHelper.stdout.on('data', (data) => {
    const output = data.toString().trim().split('\n');
    output.forEach(line => {
      if (line.startsWith('{')) {
        try {
          const event = JSON.parse(line);
          if (event.type === 'trackpad-seek') {
            const cfg = loadConfig();
            executeTrackpadSeek(event.direction, cfg.trackpadGestures?.seekSeconds || 5);
            return;
          }
          const ts = Date.now();
          console.log('Evento Nativo:', { ...event, _ts: ts }); // Debug log
          // Identificar el botón de forma robusta
          let buttonId;
          if (typeof event.button === 'number') {
            buttonId = `mouse-${event.button}`;
          } else if (typeof event.keyCode === 'number') {
            buttonId = `key-${event.keyCode}`;
          } else if (event.type === 'system-event') {
            buttonId = `system-${event.subtype || 0}-${event.data1 || 0}-${event.data2 || 0}`;
          } else {
            return; // Evento incompleto
          }
          
          // Registrar cuándo se presionó un modificador puro (para el gate de timing del Copilot)
          const isModifierKeyDown = SYSTEM_MODIFIER_KEYS.includes(event.keyCode) && event.type === 'key-down';
          if (isModifierKeyDown) {
            lastModifierDownTime = Date.now();
          }

          // ══════════════════════════════════════════════════════
          // DETECCIÓN DEFINITIVA: Botón Copilot
          //
          // El botón físico envía: Shift (56) → Cmd (55) en ~8ms (velocidad hardware)
          // La combinación Cmd+Tab manual envía: Cmd (55) → Tab (48), SIN Shift.
          //
          // Firma única del Copilot: keyCode 55 (Cmd) con flags que incluyen SHIFT.
          // Nunca ocurre en Cmd+Tab, Cmd+W, Cmd+C, ni ningún otro atajo normal.
          // ══════════════════════════════════════════════════════
          const isF23 = event.keyCode === 114 || event.keyCode === 121;
          const isCopilotHardware = event.type === 'key-down'
            && event.keyCode === 55   // Command key
            && (event.flags & MODIFIERS.COMMAND)  // Command activo
            && (event.flags & MODIFIERS.SHIFT);   // Shift activo (lo que lo distingue del Cmd+Tab)

          if (isF23 || isCopilotHardware) {
            console.log(`[Copilot] ✅ Match! keyCode:${event.keyCode} flags:${event.flags}`);
            buttonId = 'copilot-button';
          }

          // Filtrar ruido de keyCode 0 si no es el botón A deliberado
          // if (event.keyCode === 0 && (event.button === null || event.button === undefined)) return;

          // Ignorar modificadores puros para evitar ruido en la detección
          const isModifierKey = SYSTEM_MODIFIER_KEYS.includes(event.keyCode);
          if (buttonId !== 'copilot-button' && (event.button === null || event.button === undefined) && isModifierKey && event.type === 'key-down') {
            if (mainWindow) mainWindow.webContents.send('native-event', { ...event, buttonId });
            return;
          }

          
          // Siempre pasar por handleInteraction para mantener el estado unificado
          if (event.type === 'system-event') {
            // Solo simulamos down+up para eventos que no son de ratón (subtype != 0)
            // Los de ratón suelen venir en pares y es mejor que el usuario mapee el mouse-X directamente
            if (event.subtype !== 0) {
              handleInteraction(buttonId, 'key-down', event.flags, event.x, event.y, event.isRepeat);
              handleInteraction(buttonId, 'key-up', event.flags, event.x, event.y, event.isRepeat);
            } else {
              handleInteraction(buttonId, 'key-down', event.flags, event.x, event.y, event.isRepeat);
            }
          } else {
            handleInteraction(buttonId, event.type, event.flags, event.x, event.y, event.isRepeat);
          }

          if (mainWindow) {
            mainWindow.webContents.send('native-event', { ...event, buttonId });
          }
        } catch (e) {}
      }
    });
  });
}

function sendBarCommand(payload) {
  if (barHelper && !barHelper.killed && barHelper.stdin && barHelper.stdin.writable) {
    try {
      barHelper.stdin.write(`${JSON.stringify(payload)}\n`);
    } catch (e) {
      console.error('Error writing to nova-bar stdin:', e);
    }
  }
}

function getSelfPids() {
  const pids = [process.pid];
  if (nativeHelper && nativeHelper.pid) pids.push(nativeHelper.pid);
  if (barHelper && barHelper.pid) pids.push(barHelper.pid);
  return pids;
}

function createPopoverWindow() {
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    return popoverWindow;
  }

  popoverWindow = new BrowserWindow({
    width: 410,
    height: 520,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });

  popoverWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  popoverWindow.setAlwaysOnTop(true, 'pop-up-menu');

  if (!app.isPackaged) {
    popoverWindow.loadURL('http://127.0.0.1:5173/#/popover');
  } else {
    popoverWindow.loadFile(path.join(__dirname, 'dist', 'index.html'), { hash: '/popover' });
  }

  popoverWindow.on('blur', () => {
    lastPopoverBlurTime = Date.now();
    if (popoverWindow && !popoverWindow.isDestroyed() && popoverWindow.isVisible()) {
      popoverWindow.hide();
    }
  });

  popoverWindow.on('closed', () => {
    popoverWindow = null;
  });

  return popoverWindow;
}

function togglePopover({ tab = 'cpu', source = 'menubar', x, y } = {}) {
  const win = createPopoverWindow();
  const validTab = ['cpu', 'ram', 'net', 'battery'].includes(tab) ? tab : 'cpu';

  if (win.isVisible() && activePopoverTab === validTab) {
    win.hide();
    return;
  }

  // Prevent click-on-status-item blur-then-reopen flicker
  if (!win.isVisible() && Date.now() - lastPopoverBlurTime < 180 && activePopoverTab === validTab) {
    return;
  }

  const [winWidth] = win.getSize();
  let targetDisplay;
  let winX;
  let winY;

  if (source === 'menubar' && typeof x === 'number' && typeof y === 'number') {
    targetDisplay = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
    const wa = targetDisplay.workArea;
    winX = Math.max(wa.x + 8, Math.min(Math.round(x - winWidth / 2), wa.x + wa.width - winWidth - 8));
    winY = wa.y + 6;
  } else {
    const cursor = screen.getCursorScreenPoint();
    targetDisplay = screen.getDisplayNearestPoint(cursor);
    const wa = targetDisplay.workArea;
    winX = Math.round(wa.x + (wa.width - winWidth) / 2);
    winY = wa.y + 12;
  }

  activePopoverTab = validTab;
  win.setPosition(winX, winY, false);
  win.webContents.send('popover-tab', validTab);
  if (latestMetrics) {
    win.webContents.send('metrics-update', { latest: latestMetrics, history: networkHistory });
  }
  win.show();
  win.focus();
}

function startBarHelper() {
  if (barRestartTimer) {
    clearTimeout(barRestartTimer);
    barRestartTimer = null;
  }
  if (barHelper && !barHelper.killed) {
    sendBarCommand({ cmd: 'quit' });
    barHelper.kill();
    barHelper = null;
  }

  const barPath = app.isPackaged
    ? path.join(process.resourcesPath, 'nova-bar')
    : path.join(__dirname, 'native', 'nova-bar');

  if (!fs.existsSync(barPath)) {
    console.error('nova-bar helper no encontrado en:', barPath);
    return;
  }

  const config = loadConfig();
  const batteryMode = VALID_BATTERY_MODES.includes(config.batteryMode) ? config.batteryMode : 'both';
  const args = [
    `--menu-bar=${config.showMenuBarMonitor !== false}`,
    `--touch-bar=${config.enableTouchBar !== false}`,
    `--tendedero=${config.enableTendedero !== false}`,
    `--battery-mode=${batteryMode}`,
  ];

  barStartedAt = Date.now();
  barStdoutBuffer = '';
  barHelper = spawn(barPath, args);

  barHelper.stdout.on('data', (chunk) => {
    barStdoutBuffer += chunk.toString();
    const lines = barStdoutBuffer.split('\n');
    barStdoutBuffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('{')) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.type === 'metrics') {
          latestMetrics = msg;
          networkHistory.push({
            downBps: msg.downBps || 0,
            upBps: msg.upBps || 0,
            ts: Date.now(),
          });
          if (networkHistory.length > MAX_NET_HISTORY) {
            networkHistory.shift();
          }
          if (popoverWindow && !popoverWindow.isDestroyed() && popoverWindow.isVisible()) {
            popoverWindow.webContents.send('metrics-update', {
              latest: latestMetrics,
              history: networkHistory,
            });
          }
        } else if (msg.type === 'toggle-popover') {
          togglePopover(msg);
        }
      } catch (e) {
        console.error('Error parsing nova-bar output:', e);
      }
    }
  });

  barHelper.stderr.on('data', (errData) => {
    console.error('[nova-bar stderr]', errData.toString());
  });

  barHelper.on('exit', (code) => {
    barHelper = null;
    if (app.isQuiting) return;

    if (Date.now() - barStartedAt > 30000) {
      barRestartAttempts = 0;
    }

    if (barRestartAttempts < 5) {
      barRestartAttempts += 1;
      const delay = Math.min(5000, 500 * barRestartAttempts);
      console.warn(`nova-bar exited (code ${code}), restarting in ${delay}ms (attempt ${barRestartAttempts})`);
      barRestartTimer = setTimeout(() => {
        if (!app.isQuiting) startBarHelper();
      }, delay);
    } else {
      console.error('nova-bar exceeded max restart attempts.');
    }
  });
}

app.whenReady().then(() => {
  const loginItemSettings = app.getLoginItemSettings();
  const wasOpenedAtLogin = process.platform === 'darwin' && loginItemSettings.wasOpenedAtLogin;
  const hasHiddenFlag = process.argv.includes('--hidden');
  
  const shouldStartHidden = wasOpenedAtLogin || hasHiddenFlag;
  
  createWindow(!shouldStartHidden);
  createPopoverWindow();
  startNativeHelper();
  startBarHelper();
  applyWallpaperFromConfig();
  createTray();
});

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow(true);
  } else {
    mainWindow.show();
  }
});

app.on('before-quit', () => {
  app.isQuiting = true;
  if (barRestartTimer) {
    clearTimeout(barRestartTimer);
    barRestartTimer = null;
  }
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    popoverWindow.destroy();
    popoverWindow = null;
  }
  if (nativeHelper && !nativeHelper.killed) {
    nativeHelper.kill();
  }
  if (barHelper && !barHelper.killed) {
    const helperRef = barHelper;
    sendBarCommand({ cmd: 'quit' });
    setTimeout(() => {
      if (helperRef && !helperRef.killed) {
        helperRef.kill('SIGKILL');
      }
    }, 300);
  }
  if (wallpaperHelper && !wallpaperHelper.killed) {
    const wpRef = wallpaperHelper;
    sendWallpaperCommand({ cmd: 'quit' });
    setTimeout(() => {
      if (wpRef && !wpRef.killed) {
        wpRef.kill('SIGKILL');
      }
    }, 300);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('get-app-status', () => {
  const config = loadConfig();
  return { 
    status: 'ready', 
    version: '1.5.0', 
    config, 
    appName: APP_NAME,
    invertScroll: config.invertScroll,
    autoStart: config.autoStart,
    showMenuBarMonitor: config.showMenuBarMonitor !== false,
    enableTouchBar: config.enableTouchBar !== false,
    enableTendedero: config.enableTendedero !== false,
    batteryMode: VALID_BATTERY_MODES.includes(config.batteryMode) ? config.batteryMode : 'both',
    trackpadGestures: sanitizeTrackpadGesturesConfig(config.trackpadGestures),
  };
});

ipcMain.handle('set-trackpad-gestures', (event, settings) => {
  const current = loadConfig().trackpadGestures || {};
  const merged = {
    ...current,
    ...(settings || {}),
    edges: {
      ...(current.edges || {}),
      ...((settings && settings.edges) || {}),
    },
  };
  const trackpadGestures = sanitizeTrackpadGesturesConfig(merged);
  saveConfig({ trackpadGestures });
  startNativeHelper();
  return { success: true, trackpadGestures };
});

ipcMain.handle('save-button-config', (event, config) => {
  saveConfig(config, true);
  return { success: true };
});

ipcMain.handle('set-invert-scroll', (event, enabled) => {
  toggleInvertScroll(enabled);
  return { success: true };
});

ipcMain.handle('set-auto-start', (event, enabled) => {
  toggleAutoStart(enabled);
  return { success: true };
});

ipcMain.handle('set-bar-settings', (event, settings) => {
  const updated = updateBarSettings(settings || {});
  return {
    success: true,
    showMenuBarMonitor: updated.showMenuBarMonitor !== false,
    enableTouchBar: updated.enableTouchBar !== false,
    enableTendedero: updated.enableTendedero !== false,
    batteryMode: VALID_BATTERY_MODES.includes(updated.batteryMode) ? updated.batteryMode : 'both',
  };
});

ipcMain.handle('get-system-metrics', () => {
  return {
    latest: latestMetrics,
    history: networkHistory,
  };
});

ipcMain.handle('get-processes', async (event, { sortBy = 'cpu', limit = 25 } = {}) => {
  try {
    const processes = await getTopProcesses(sortBy, limit, { selfPids: getSelfPids() });
    return { ok: true, processes };
  } catch (e) {
    return { ok: false, error: e.message || 'Error al listar procesos', processes: [] };
  }
});

ipcMain.handle('kill-process', async (event, { pid, signal = 'SIGTERM' } = {}) => {
  return killProcessSafe(pid, signal, { selfPids: getSelfPids() });
});

ipcMain.handle('check-pock-status', () => {
  return new Promise((resolve) => {
    execFile('/usr/bin/pgrep', ['-x', 'Pock'], (err) => {
      resolve({ running: !err });
    });
  });
});

ipcMain.handle('quit-pock', () => {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', 'tell application "Pock" to quit'], (err) => {
      const finish = () => {
        setTimeout(() => {
          sendBarCommand({ cmd: 'touchbar-present' });
          resolve({ success: true });
        }, 400);
      };
      if (err) {
        execFile('/usr/bin/pkill', ['-x', 'Pock'], () => finish());
      } else {
        finish();
      }
    });
  });
});

ipcMain.handle('check-tendedero-status', () => {
  return new Promise((resolve) => {
    execFile('/usr/bin/pgrep', ['-x', 'Tendedero'], (err) => {
      resolve({ running: !err });
    });
  });
});

ipcMain.handle('quit-tendedero', () => {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', 'tell application "Tendedero" to quit'], (err) => {
      const finish = () => resolve({ success: true });
      if (err) {
        execFile('/usr/bin/pkill', ['-x', 'Tendedero'], () => finish());
      } else {
        setTimeout(finish, 300);
      }
    });
  });
});

ipcMain.on('hide-popover', () => {
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    popoverWindow.hide();
  }
});

ipcMain.handle('open-mac-sai', () => {
  const child = spawn('/usr/bin/open', ['-a', 'Mac Sai'], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    popoverWindow.hide();
  }
  return { success: true };
});


function emitWallpaperStatus(nextStatus) {
  wallpaperStatus = nextStatus;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wallpaper-status', wallpaperStatus);
  }
}

function sendWallpaperCommand(payload) {
  if (!wallpaperHelper || wallpaperHelper.killed || !wallpaperHelper.stdin.writable) {
    return false;
  }
  try {
    wallpaperHelper.stdin.write(JSON.stringify(payload) + '\n');
    return true;
  } catch (e) {
    console.error('Error writing to nova-wallpaper stdin:', e);
    return false;
  }
}

function startWallpaperHelper() {
  if (wallpaperHelper && !wallpaperHelper.killed) return true;

  const wpPath = app.isPackaged
    ? path.join(process.resourcesPath, 'nova-wallpaper')
    : path.join(__dirname, 'native', 'nova-wallpaper');

  if (!fs.existsSync(wpPath)) {
    console.error('nova-wallpaper helper no encontrado en:', wpPath);
    emitWallpaperStatus({ status: 'error', reason: 'file_error', message: 'Helper nova-wallpaper no encontrado' });
    return false;
  }

  wallpaperStdoutBuffer = '';
  wallpaperHelper = spawn(wpPath, []);

  wallpaperHelper.stdout.on('data', (chunk) => {
    wallpaperStdoutBuffer += chunk.toString();
    const lines = wallpaperStdoutBuffer.split('\n');
    wallpaperStdoutBuffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('{')) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.type === 'status') {
          emitWallpaperStatus({
            status: msg.status || 'stopped',
            reason: msg.reason || 'ok',
            message: msg.message || '',
          });
        }
      } catch (e) {
        console.error('Error parsing nova-wallpaper output:', e);
      }
    }
  });

  wallpaperHelper.stderr.on('data', (errData) => {
    console.error('[nova-wallpaper stderr]', errData.toString());
  });

  wallpaperHelper.on('exit', () => {
    wallpaperHelper = null;
    if (!app.isQuiting) {
      emitWallpaperStatus({ status: 'stopped', reason: 'manual', message: '' });
    }
  });

  return true;
}

function stopWallpaperHelper() {
  if (wallpaperHelper && !wallpaperHelper.killed) {
    sendWallpaperCommand({ cmd: 'stop' });
  }
  emitWallpaperStatus({ status: 'stopped', reason: 'manual', message: '' });
}

function applyWallpaperFromConfig() {
  const wp = sanitizeWallpaperConfig(loadConfig().wallpaper);
  if (!wp.enabled || !wp.videoPath) {
    stopWallpaperHelper();
    return;
  }
  if (!fs.existsSync(wp.videoPath) || !isValidVideoFile(wp.videoPath)) {
    emitWallpaperStatus({
      status: 'error',
      reason: 'file_error',
      message: 'El archivo de video no existe o no es compatible.',
    });
    return;
  }
  if (!startWallpaperHelper()) return;
  sendWallpaperCommand({
    cmd: 'set_video',
    path: wp.videoPath,
    gravity: wp.gravity,
    smartPause: wp.smartPause,
  });
}

ipcMain.handle('get-wallpaper-state', () => {
  const wp = sanitizeWallpaperConfig(loadConfig().wallpaper);
  return { config: wp, status: wallpaperStatus };
});

ipcMain.handle('select-local-wallpaper', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Elegir video de fondo de pantalla',
    properties: ['openFile'],
    filters: [{ name: 'Videos compatibles', extensions: ['mp4', 'mov', 'm4v'] }],
  });
  if (result.canceled || !result.filePaths.length) {
    return { canceled: true, config: sanitizeWallpaperConfig(loadConfig().wallpaper) };
  }
  const chosenPath = result.filePaths[0];
  if (!isValidVideoFile(chosenPath)) {
    return { canceled: false, error: 'Formato no compatible. Usá .mp4, .mov o .m4v.' };
  }
  const next = sanitizeWallpaperConfig({
    ...loadConfig().wallpaper,
    enabled: true,
    videoPath: chosenPath,
    activeCatalogId: '',
  });
  saveConfig({ wallpaper: next });
  applyWallpaperFromConfig();
  return { canceled: false, config: next, status: wallpaperStatus };
});

ipcMain.handle('set-wallpaper-config', (event, partial = {}) => {
  const current = sanitizeWallpaperConfig(loadConfig().wallpaper);
  const next = sanitizeWallpaperConfig({ ...current, ...(partial || {}) });
  saveConfig({ wallpaper: next });

  const onlyOptionsChanged =
    next.enabled &&
    current.enabled &&
    next.videoPath === current.videoPath &&
    wallpaperHelper &&
    !wallpaperHelper.killed;

  if (onlyOptionsChanged) {
    sendWallpaperCommand({
      cmd: 'set_options',
      gravity: next.gravity,
      smartPause: next.smartPause,
    });
  } else {
    applyWallpaperFromConfig();
  }
  return { config: next, status: wallpaperStatus };
});

ipcMain.handle('get-wallpaper-catalog', () => {
  return getCatalogWithStatus(wallpapersDir);
});

ipcMain.handle('download-catalog-wallpaper', async (event, { id, applyAfter = true } = {}) => {
  const res = await downloadCatalogItem(id, wallpapersDir, {
    onProgress: (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('wallpaper-download-progress', { id, progress });
      }
    },
  });

  if (res.ok && applyAfter) {
    const next = sanitizeWallpaperConfig({
      ...loadConfig().wallpaper,
      enabled: true,
      videoPath: res.filePath,
      activeCatalogId: id,
    });
    saveConfig({ wallpaper: next });
    applyWallpaperFromConfig();
  }

  return {
    ...res,
    catalog: getCatalogWithStatus(wallpapersDir),
    config: sanitizeWallpaperConfig(loadConfig().wallpaper),
    status: wallpaperStatus,
  };
});

ipcMain.handle('delete-catalog-wallpaper', (event, id) => {
  const current = sanitizeWallpaperConfig(loadConfig().wallpaper);
  if (current.activeCatalogId === id) {
    const next = sanitizeWallpaperConfig({
      ...current,
      enabled: false,
      videoPath: '',
      activeCatalogId: '',
    });
    saveConfig({ wallpaper: next });
    stopWallpaperHelper();
  }
  const res = deleteCatalogItem(id, wallpapersDir);
  return {
    ...res,
    catalog: getCatalogWithStatus(wallpapersDir),
    config: sanitizeWallpaperConfig(loadConfig().wallpaper),
    status: wallpaperStatus,
  };
});

ipcMain.handle('list-apps', async () => {
  return new Promise((resolve) => {
    const cmd = "find /Applications -maxdepth 2 -name '*.app' | head -n 100";
    exec(cmd, (err, stdout) => {
      if (err) return resolve([]);
      const apps = stdout.split('\n')
        .filter(p => p.trim())
        .map(p => ({
          name: path.basename(p, '.app'),
          path: p
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      resolve(apps);
    });
  });
});

ipcMain.on('close-window', () => {
  mainWindow.hide();
});

ipcMain.handle('open-accessibility-settings', () => {
  exec('open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"');
  return { success: true };
});

