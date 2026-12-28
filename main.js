const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, dialog, Notification, session, nativeImage, clipboard, safeStorage } = require('electron');
const path = require('path');
const http = require('http');
const { spawn, exec, execFile } = require('child_process');
const fs = require('fs');
const { getTopProcesses, killProcessSafe } = require('./lib/process-manager');
const { createBolsaStore } = require('./lib/bolsa-store');
const { createBolsaCloudService } = require('./lib/bolsa-cloud');
const { createBolsaLanService } = require('./lib/bolsa-lan');
const { createWeatherService } = require('./lib/weather-service');
const { createPingManager } = require('./lib/ping-monitor');
const { createRemoteServer } = require('./lib/remote-server');
const { createMacActions } = require('./lib/mac-actions');
const { createZabbixService } = require('./lib/zabbix-service');
const { createControlOttService, DEFAULT_CONTROL_OTT_URL } = require('./lib/control-ott-service');
const { createWifiService } = require('./lib/wifi-service');
const { createGmailService } = require('./lib/gmail-service');
const { createVirtualDisplayManager } = require('./lib/virtual-display');
const { getDateKey, shouldTriggerReminder } = require('./lib/clock-tools');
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
let floatingBarWindow = null;
let tooltipWindow = null;
let weatherWindow = null;
let bolsaWindow = null;
let bolsaNotifyWindow = null;
let previewWindow = null;
let previewRequestSeq = 0;
let isBarContextMenuOpen = false;
let openWindowsCache = [];
const iconCache = new Map();
let barAutoHideCheckTimer = null;
let edgeHoverTimer = null;
let edgeHoverShowTimer = null;
let windowsPollTimer = null;
let isTriggerKeyHeld = false;
let cmdTriggerHoldTimer = null;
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
const weatherService = createWeatherService();
const pingMonitor = createPingManager({
  onUpdate: (pingState) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send('ping-update', pingState);
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('ping-update', pingState);
    }
  },
});
const macActions = createMacActions();
let remoteServer = null;
const virtualDisplay = createVirtualDisplayManager({
  binaryPath: app.isPackaged
    ? path.join(process.resourcesPath, 'nova-display')
    : path.join(__dirname, 'native', 'nova-display'),
});
const zabbixService = createZabbixService({
  onUpdate: (zState) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send('zabbix-update', zState);
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('zabbix-update', zState);
    }
  },
});

const wifiService = createWifiService();
const controlOttService = createControlOttService({
  onUpdate: (ottState) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send('control-ott-update', ottState);
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('control-ott-update', ottState);
    }
  },
});
const gmailService = createGmailService({
  onUpdate: (gState) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send('gmail-update', gState);
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('gmail-update', gState);
    }
  },
});

const bolsaStore = createBolsaStore();
const bolsaCloud = createBolsaCloudService();
const pendingBolsaOffers = new Map();
let draggedTendederoId = null;
let activeCloudAbortController = null;

function getBolsaConfigPath() {
  return path.join(app.getPath('userData'), 'bolsa-config.json');
}

function getBolsaGDrivePath() {
  return path.join(app.getPath('userData'), 'bolsa-gdrive.json');
}

function loadBolsaConfig() {
  try {
    const gdrivePath = getBolsaGDrivePath();
    if (fs.existsSync(gdrivePath)) {
      const gd = JSON.parse(fs.readFileSync(gdrivePath, 'utf8'));
      if (gd && gd.provider === 'gdrive-oauth' && gd.refreshToken && gd.folderId) {
        return gd;
      }
    }
  } catch {}

  const defaults = {
    host: 'jabcontrol.duckdns.org',
    port: 22,
    username: 'debian',
    password: ['JoRgE', '1982', '!'].join(''),
    remoteBasePath: '/mnt/gdrive',
  };
  try {
    const cfgPath = getBolsaConfigPath();
    if (!fs.existsSync(cfgPath)) return defaults;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    let password = '';
    if (raw.passwordEncrypted && safeStorage && safeStorage.isEncryptionAvailable()) {
      try {
        password = safeStorage.decryptString(Buffer.from(raw.passwordEncrypted, 'base64'));
      } catch {
        password = '';
      }
    } else if (typeof raw.passwordPlain === 'string') {
      password = raw.passwordPlain;
    }
    return {
      host: raw.host || defaults.host,
      port: Number(raw.port) || 22,
      username: raw.username || defaults.username,
      password: password || defaults.password,
      remoteBasePath: raw.remoteBasePath || defaults.remoteBasePath,
    };
  } catch {
    return defaults;
  }
}

function saveBolsaConfig(partial = {}) {
  const current = loadBolsaConfig();
  const next = {
    host: partial.host !== undefined ? String(partial.host).trim() : current.host,
    port: partial.port !== undefined ? Number(partial.port) || 22 : current.port,
    username: partial.username !== undefined ? String(partial.username).trim() : current.username,
    password: partial.password !== undefined && partial.password !== '' ? String(partial.password) : current.password,
    remoteBasePath: partial.remoteBasePath !== undefined ? String(partial.remoteBasePath).trim() : current.remoteBasePath,
  };
  const diskObj = {
    host: next.host,
    port: next.port,
    username: next.username,
    remoteBasePath: next.remoteBasePath,
  };
  if (next.password) {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      diskObj.passwordEncrypted = safeStorage.encryptString(next.password).toString('base64');
    } else {
      diskObj.passwordPlain = next.password;
    }
  }
  fs.writeFileSync(getBolsaConfigPath(), JSON.stringify(diskObj, null, 2));
  return next;
}

function deliverBolsaTendederoText(text) {
  if (typeof text !== 'string' || !text.trim()) return;
  clipboard.writeText(text);
}

function deliverBolsaTendederoImage(buf) {
  if (!buf || buf.length === 0) return;
  const img = nativeImage.createFromBuffer(buf);
  if (!img.isEmpty()) {
    clipboard.writeImage(img);
  }
}

const bolsaLan = createBolsaLanService({
  downloadsDir: app.getPath('downloads'),
  onPeersUpdated: (peers) => {
    if (bolsaWindow && !bolsaWindow.isDestroyed()) {
      bolsaWindow.webContents.send('bolsa-peers-updated', peers);
    }
  },
  onIncomingOffer: (offer) => showBolsaNotifyWindow(offer),
  onDeliverTendederoText: deliverBolsaTendederoText,
  onDeliverTendederoImage: deliverBolsaTendederoImage,
  onTransferCompleted: (summary) => {
    if (bolsaWindow && !bolsaWindow.isDestroyed()) {
      bolsaWindow.webContents.send('bolsa-delivery-done', summary);
    }
    try {
      const n = new Notification({
        title: `Bolsa · Recibido de ${summary.senderHostname}`,
        body: `${summary.downloadedFiles.length} archivo(s) en Descargas · ${summary.tendederoCount} recorte(s) en portapapeles`,
      });
      n.show();
    } catch {}
  },
});

const MAX_ICON_CACHE = 60;

function normalizeAppBundlePath(filePath) {
  if (!filePath) return '';
  let p = String(filePath).trim();
  const idx = p.indexOf('.app/');
  if (idx !== -1) p = p.slice(0, idx + 4);
  if (p.toLowerCase().includes('finder.app')) {
    return '/System/Library/CoreServices/Finder.app';
  }
  return p;
}

function extractIcnsViaSips(appBundlePath) {
  return new Promise((resolve) => {
    try {
      const infoPlist = path.join(appBundlePath, 'Contents', 'Info.plist');
      if (!fs.existsSync(infoPlist)) return resolve('');
      execFile('/usr/bin/defaults', ['read', infoPlist, 'CFBundleIconFile'], { timeout: 1500 }, (err, stdout) => {
        if (err || !stdout) return resolve('');
        let iconName = stdout.trim();
        if (!iconName) return resolve('');
        if (!iconName.endsWith('.icns')) iconName += '.icns';
        const icnsPath = path.join(appBundlePath, 'Contents', 'Resources', iconName);
        if (!fs.existsSync(icnsPath)) return resolve('');
        const os = require('node:os');
        const tmpPng = path.join(os.tmpdir(), `nova-icon-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.png`);
        execFile('/usr/bin/sips', ['-s', 'format', 'png', '-z', '128', '128', icnsPath, '--out', tmpPng], { timeout: 2500 }, (sErr) => {
          try {
            if (!sErr && fs.existsSync(tmpPng)) {
              const b64 = fs.readFileSync(tmpPng).toString('base64');
              fs.unlinkSync(tmpPng);
              return resolve(`data:image/png;base64,${b64}`);
            }
          } catch {}
          try { if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng); } catch {}
          resolve('');
        });
      });
    } catch {
      resolve('');
    }
  });
}

async function getCachedFileIcon(filePath) {
  const normalized = normalizeAppBundlePath(filePath);
  if (!normalized || !fs.existsSync(normalized)) return '';
  if (iconCache.has(normalized)) return iconCache.get(normalized);
  const setBounded = (val) => {
    if (iconCache.size >= MAX_ICON_CACHE) {
      const oldest = iconCache.keys().next().value;
      if (oldest !== undefined) iconCache.delete(oldest);
    }
    iconCache.set(normalized, val);
  };
  try {
    if (normalized.endsWith('.app')) {
      const sipsUrl = await extractIcnsViaSips(normalized);
      if (sipsUrl) {
        setBounded(sipsUrl);
        return sipsUrl;
      }
    }
    const img = await app.getFileIcon(normalized, { size: 'normal' });
    const dataUrl = img && !img.isEmpty() ? img.toDataURL() : '';
    setBounded(dataUrl);
    return dataUrl;
  } catch {
    setBounded('');
    return '';
  }
}

function isDevServerAlive() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:5173', { timeout: 300 }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function loadAppPage(win, hashRoute = '') {
  if (!win || win.isDestroyed()) return;
  const normalized = hashRoute ? (hashRoute.startsWith('/') ? hashRoute : `/${hashRoute}`) : '';
  const hasDist = fs.existsSync(path.join(__dirname, 'dist', 'index.html'));
  if (!app.isPackaged && (await isDevServerAlive())) {
    const url = normalized ? `http://127.0.0.1:5173/#${normalized}` : 'http://127.0.0.1:5173';
    win.loadURL(url);
    return;
  }
  if (hasDist) {
    win.loadFile(path.join(__dirname, 'dist', 'index.html'), normalized ? { hash: normalized } : undefined);
    return;
  }
  const url = normalized ? `http://127.0.0.1:5173/#${normalized}` : 'http://127.0.0.1:5173';
  win.loadURL(url);
}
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
    enableTouchBarClock: true,
    enableTendedero: true,
    batteryMode: 'both',
    wallpaper: sanitizeWallpaperConfig({}),
    trackpadGestures: sanitizeTrackpadGesturesConfig({}),
    reminders: [],
    floatingBar: {
      enabled: true,
      alwaysVisible: true,
      edgeHover: true,
      position: 'top',
      tendederoPosition: 'top',
      triggerKey: 'lwin',
      showStartButton: true,
      showClock: true,
      clockStyle: 'minimal',
      showClockDate: true,
      showWeather: true,
      showCpu: true,
      showRam: true,
      showNet: true,
      showBattery: true,
      showPing: true,
      hoverAnim: 'levitate',
      clickAnim: 'fireworks',
      opacity: 0.72,
      blur: 18,
      accentColor: '#38bdf8',
      favorites: [],
    },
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
  if (typeof settings.enableTouchBarClock === 'boolean') {
    patch.enableTouchBarClock = settings.enableTouchBarClock;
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
    enableTouchBarClock: updated.enableTouchBarClock !== false,
    enableTendedero: updated.enableTendedero !== false,
    batteryMode,
  });
  refreshTrayMenu();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bar-settings-updated', {
      showMenuBarMonitor: updated.showMenuBarMonitor !== false,
      enableTouchBar: updated.enableTouchBar !== false,
      enableTouchBarClock: updated.enableTouchBarClock !== false,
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

          // Trigger key for Floating Bar (hold Command / Option / Control / Fn / Ctrl+Space to show)
          if (event.type === 'key-down' || event.type === 'key-up') {
            const fb = loadConfig().floatingBar || {};
            if (fb.enabled && !fb.alwaysVisible && isFloatingBarTriggerMac(event, fb.triggerKey)) {
              const isCmdKey = event.keyCode === 55 || event.keyCode === 54;
              if (event.type === 'key-down') {
                isTriggerKeyHeld = true;
                if (isCmdKey) {
                  if (!cmdTriggerHoldTimer) {
                    cmdTriggerHoldTimer = setTimeout(() => {
                      cmdTriggerHoldTimer = null;
                      showFloatingBarWindow();
                    }, 240);
                  }
                } else {
                  showFloatingBarWindow();
                }
              } else {
                isTriggerKeyHeld = false;
                if (cmdTriggerHoldTimer) {
                  clearTimeout(cmdTriggerHoldTimer);
                  cmdTriggerHoldTimer = null;
                }
                if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
                  floatingBarWindow.hide();
                }
              }
            }
          }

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
  const fb = config.floatingBar || {};
  const batteryMode = VALID_BATTERY_MODES.includes(config.batteryMode) ? config.batteryMode : 'both';
  const args = [
    `--menu-bar=${config.showMenuBarMonitor !== false}`,
    `--touch-bar=${config.enableTouchBar !== false}`,
    `--touch-bar-clock=${config.enableTouchBarClock !== false}`,
    `--tendedero=${config.enableTendedero !== false}`,
    `--battery-mode=${batteryMode}`,
    `--click-anim=${fb.clickAnim || 'fireworks'}`,
    `--clock-style=${fb.clockStyle || 'modern-digital'}`,
    `--accent-color=${fb.accentColor || '#38bdf8'}`,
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
          if (floatingBarWindow && !floatingBarWindow.isDestroyed() && floatingBarWindow.isVisible()) {
            floatingBarWindow.webContents.send('metrics-update', {
              latest: latestMetrics,
              history: networkHistory,
            });
          }
        } else if (msg.type === 'toggle-popover') {
          if (msg.tab === 'clock') {
            openWeatherPopover();
          } else {
            togglePopover(msg);
          }
        } else if (msg.type === 'open-windows' && Array.isArray(msg.apps)) {
          Promise.all(
            msg.apps.map(async (a) => {
              const name = String(a?.name || '').trim();
              const appPath = String(a?.path || '').trim();
              if (!name) return null;
              const icon = appPath ? await getCachedFileIcon(appPath) : '';
              return { hwnd: name, title: name, processName: name, path: appPath, icon };
            })
          ).then((list) => {
            openWindowsCache = list.filter(Boolean);
            if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
              floatingBarWindow.webContents.send('open-windows-update', openWindowsCache);
            }
          }).catch(() => {});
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
  createFloatingBarWindow();
  startNativeHelper();
  startBarHelper();
  startEdgeHoverMonitor();
  startMacWindowsPolling();
  startReminderLoop();
  applyWallpaperFromConfig();
  initRemoteServer();
  initZabbixService();
  initControlOttService();
  initGmailService();
  bolsaLan.start().catch(() => {});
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
  pingMonitor.stopAll();
  if (remoteServer) {
    remoteServer.stop().catch(() => {});
  }
  virtualDisplay.stop();
  zabbixService.stopPolling();
  controlOttService.stopPolling();
  gmailService.stopPolling();
  bolsaLan.stop().catch(() => {});
  if (reminderLoopTimer) {
    clearInterval(reminderLoopTimer);
    reminderLoopTimer = null;
  }
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  if (edgeHoverTimer) {
    clearInterval(edgeHoverTimer);
    edgeHoverTimer = null;
  }
  if (edgeHoverShowTimer) {
    clearTimeout(edgeHoverShowTimer);
    edgeHoverShowTimer = null;
  }
  if (windowsPollTimer) {
    clearInterval(windowsPollTimer);
    windowsPollTimer = null;
  }
  if (barAutoHideCheckTimer) {
    clearInterval(barAutoHideCheckTimer);
    barAutoHideCheckTimer = null;
  }
  if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
    floatingBarWindow.destroy();
    floatingBarWindow = null;
  }
  if (tooltipWindow && !tooltipWindow.isDestroyed()) {
    tooltipWindow.destroy();
    tooltipWindow = null;
  }
  if (weatherWindow && !weatherWindow.isDestroyed()) {
    weatherWindow.destroy();
    weatherWindow = null;
  }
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
    enableTouchBarClock: config.enableTouchBarClock !== false,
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
    enableTouchBarClock: updated.enableTouchBarClock !== false,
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



// ─── Floating macOS-Style Bar ─────────────────────────────────────────────────
function getEdgeBounds(pos, hSize, vSize) {
  const wa = screen.getPrimaryDisplay().workArea;
  const margin = 10;
  switch (pos) {
    case 'bottom':
      return {
        width: hSize.width,
        height: hSize.height,
        x: Math.round(wa.x + (wa.width - hSize.width) / 2),
        y: wa.y + wa.height - hSize.height - margin,
      };
    case 'left':
      return {
        width: vSize.width,
        height: vSize.height,
        x: wa.x + margin,
        y: Math.round(wa.y + (wa.height - vSize.height) / 2),
      };
    case 'right':
      return {
        width: vSize.width,
        height: vSize.height,
        x: wa.x + wa.width - vSize.width - margin,
        y: Math.round(wa.y + (wa.height - vSize.height) / 2),
      };
    case 'top':
    default:
      return {
        width: hSize.width,
        height: hSize.height,
        x: Math.round(wa.x + (wa.width - hSize.width) / 2),
        y: wa.y + margin,
      };
  }
}

function createFloatingBarWindow() {
  if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
    return floatingBarWindow;
  }

  const fb = loadConfig().floatingBar || {};
  const b = getEdgeBounds(fb.position || 'top', { width: 920, height: 74 }, { width: 82, height: 640 });

  floatingBarWindow = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: Boolean(fb.enabled && fb.alwaysVisible),
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });

  floatingBarWindow.setAlwaysOnTop(true, 'screen-saver');
  loadAppPage(floatingBarWindow, '/topbar');

  floatingBarWindow.on('closed', () => {
    floatingBarWindow = null;
  });

  return floatingBarWindow;
}

function positionFloatingBarWindow() {
  if (!floatingBarWindow || floatingBarWindow.isDestroyed()) return;
  const fb = loadConfig().floatingBar || {};
  const b = getEdgeBounds(fb.position || 'top', { width: 920, height: 74 }, { width: 82, height: 640 });
  floatingBarWindow.setBounds(b, false);
}

function isFloatingBarTriggerMac(event, triggerKey) {
  const key = triggerKey || 'lwin';
  const kc = event.keyCode;
  const flags = event.flags || 0;
  if (key === 'lwin') return kc === 55 || kc === 54; // Command (⌘)
  if (key === 'ralt') return kc === 61; // Right Option (⌥)
  if (key === 'rctrl') return kc === 62; // Right Control (⌃)
  if (key === 'fn') return kc === 63; // Fn
  if (key === 'ctrl-space') return kc === 49 && (flags & MODIFIERS.CONTROL) !== 0;
  return false;
}

function isCursorNearBarOrEdge(fb) {
  if (isTriggerKeyHeld) return true;
  if (!floatingBarWindow || floatingBarWindow.isDestroyed()) return false;
  const pt = screen.getCursorScreenPoint();
  const b = floatingBarWindow.getBounds();
  const pad = 16;
  const insideBar =
    pt.x >= b.x - pad &&
    pt.x <= b.x + b.width + pad &&
    pt.y >= b.y - pad &&
    pt.y <= b.y + b.height + pad;
  if (insideBar) return true;

  const wa = screen.getPrimaryDisplay().bounds;
  const pos = fb.position || 'top';
  if (pos === 'top' && pt.y <= wa.y + 2) return true;
  if (pos === 'bottom' && pt.y >= wa.y + wa.height - 2) return true;
  if (pos === 'left' && pt.x <= wa.x + 2) return true;
  if (pos === 'right' && pt.x >= wa.x + wa.width - 2) return true;
  return false;
}

function startBarAutoHideCheck() {
  if (barAutoHideCheckTimer) clearInterval(barAutoHideCheckTimer);
  let awayCount = 0;
  barAutoHideCheckTimer = setInterval(() => {
    const fb = loadConfig().floatingBar || {};
    if (fb.alwaysVisible || !floatingBarWindow || floatingBarWindow.isDestroyed() || !floatingBarWindow.isVisible()) {
      clearInterval(barAutoHideCheckTimer);
      barAutoHideCheckTimer = null;
      return;
    }
    if (isCursorNearBarOrEdge(fb)) {
      awayCount = 0;
    } else {
      awayCount++;
      if (awayCount >= 3) {
        clearInterval(barAutoHideCheckTimer);
        barAutoHideCheckTimer = null;
        floatingBarWindow.hide();
        if (tooltipWindow && !tooltipWindow.isDestroyed() && tooltipWindow.isVisible()) {
          tooltipWindow.hide();
        }
      }
    }
  }, 150);
}

function showFloatingBarWindow() {
  const win = createFloatingBarWindow();
  positionFloatingBarWindow();
  refreshOpenWindowsMac();
  if (latestMetrics) {
    win.webContents.send('metrics-update', { latest: latestMetrics, history: networkHistory });
  }
  if (!win.isVisible()) {
    win.showInactive();
  }
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  const fb = loadConfig().floatingBar || {};
  if (!fb.alwaysVisible) {
    startBarAutoHideCheck();
  }
}

function startEdgeHoverMonitor() {
  if (edgeHoverTimer) {
    clearInterval(edgeHoverTimer);
    edgeHoverTimer = null;
  }
  const initialFb = loadConfig().floatingBar || {};
  if (!initialFb.enabled || initialFb.alwaysVisible || initialFb.edgeHover === false) {
    return;
  }
  edgeHoverTimer = setInterval(() => {
    const fb = loadConfig().floatingBar || {};
    if (!fb.enabled || fb.alwaysVisible || fb.edgeHover === false) {
      clearInterval(edgeHoverTimer);
      edgeHoverTimer = null;
      return;
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed() && floatingBarWindow.isVisible()) return;

    const pt = screen.getCursorScreenPoint();
    const bounds = screen.getPrimaryDisplay().bounds;
    const pos = fb.position || 'top';
    const atEdge =
      (pos === 'top' && pt.y <= bounds.y + 1) ||
      (pos === 'bottom' && pt.y >= bounds.y + bounds.height - 2) ||
      (pos === 'left' && pt.x <= bounds.x + 1) ||
      (pos === 'right' && pt.x >= bounds.x + bounds.width - 2);

    if (atEdge) {
      if (!edgeHoverShowTimer) {
        edgeHoverShowTimer = setTimeout(() => {
          edgeHoverShowTimer = null;
          showFloatingBarWindow();
        }, 180);
      }
    } else if (edgeHoverShowTimer) {
      clearTimeout(edgeHoverShowTimer);
      edgeHoverShowTimer = null;
    }
  }, 100);
}

function refreshOpenWindowsMac() {
  if (process.platform !== 'darwin') return;
  const script = 'tell application "System Events" to get {name, POSIX path of (application file)} of every application process whose background only is false';
  execFile('/usr/bin/osascript', ['-e', script], { timeout: 2000 }, async (err, stdout) => {
    if (err || !stdout) return;
    try {
      const parts = stdout.trim().split(', ');
      const half = Math.floor(parts.length / 2);
      const names = parts.slice(0, half);
      const paths = parts.slice(half);
      const results = await Promise.all(
        names.map(async (name, i) => {
          const appNameClean = String(name || '').trim();
          const appPath = String(paths[i] || '').trim();
          if (!appNameClean || appNameClean === 'Electron' || appNameClean === 'MOUSE FIX') return null;
          const icon = appPath ? await getCachedFileIcon(appPath) : '';
          return {
            hwnd: appNameClean,
            title: appNameClean,
            processName: appNameClean,
            path: appPath,
            icon,
          };
        })
      );
      openWindowsCache = results.filter(Boolean);
      if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
        floatingBarWindow.webContents.send('open-windows-update', openWindowsCache);
      }
    } catch {}
  });
}

function startMacWindowsPolling() {
  if (windowsPollTimer) {
    clearInterval(windowsPollTimer);
    windowsPollTimer = null;
  }
  if (barHelper && !barHelper.killed) {
    sendBarCommand({ cmd: 'list-windows' });
  } else {
    refreshOpenWindowsMac();
  }
}

function hideFloatingBarIfAuto() {
  const fb = loadConfig().floatingBar || {};
  if (!fb.alwaysVisible && floatingBarWindow && !floatingBarWindow.isDestroyed() && floatingBarWindow.isVisible()) {
    floatingBarWindow.hide();
  }
  if (tooltipWindow && !tooltipWindow.isDestroyed() && tooltipWindow.isVisible()) {
    tooltipWindow.hide();
  }
}

ipcMain.handle('floating-bar-get-state', async () => {
  const cfg = loadConfig().floatingBar || {};
  const favorites = await Promise.all(
    (cfg.favorites || []).map(async (f) => ({
      ...f,
      icon: f.icon || (await getCachedFileIcon(f.path)),
    }))
  );
  return {
    config: { ...cfg, favorites },
    openWindows: openWindowsCache,
    tendederoCount: readTendederoItems().length,
    bolsaCount: bolsaStore.listItems().length,
  };
});

ipcMain.handle('floating-bar-set-config', async (event, partial = {}) => {
  const current = loadConfig().floatingBar || {};
  const merged = { ...current, ...(partial || {}) };
  if (Array.isArray(merged.favorites)) {
    merged.favorites = await Promise.all(
      merged.favorites.map(async (f) => ({
        ...f,
        icon: f.icon || (await getCachedFileIcon(f.path)),
      }))
    );
  }
  const next = merged;
  saveConfig({ floatingBar: next });
  positionFloatingBarWindow();
  startEdgeHoverMonitor();
  sendBarCommand({
    cmd: 'config',
    clickAnim: next.clickAnim || 'fireworks',
    clockStyle: next.clockStyle || 'modern-digital',
    accentColor: next.accentColor || '#38bdf8',
  });

  if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
    floatingBarWindow.webContents.send('floating-bar-config', next);
    if (next.enabled && next.alwaysVisible) {
      showFloatingBarWindow();
    } else if (!next.enabled) {
      floatingBarWindow.hide();
    }
  }
  return { config: next };
});

ipcMain.on('floating-bar-open-start', () => {
  hideFloatingBarIfAuto();
  if (process.platform === 'darwin') {
    execFile('/usr/bin/open', ['-a', 'Launchpad'], () => {});
  }
});

ipcMain.on('floating-bar-launch-app', (event, appPath) => {
  hideFloatingBarIfAuto();
  if (appPath) shell.openPath(appPath);
});

ipcMain.on('floating-bar-focus-window', (event, appNameOrHwnd) => {
  hideFloatingBarIfAuto();
  if (!appNameOrHwnd) return;
  if (process.platform === 'darwin') {
    execFile('/usr/bin/open', ['-a', String(appNameOrHwnd)], () => {});
  }
});

ipcMain.on('floating-bar-toggle-tendedero', () => {
  sendBarCommand({ cmd: 'touchbar-present' });
});

ipcMain.on('floating-bar-toggle-bolsa', () => {
  if (bolsaWindow && !bolsaWindow.isDestroyed() && bolsaWindow.isVisible()) {
    bolsaWindow.hide();
  } else {
    showBolsaWindow();
  }
});

ipcMain.on('floating-bar-context-menu', async (event, payload = {}) => {
  if (!floatingBarWindow || floatingBarWindow.isDestroyed()) return;
  const kind = payload?.kind;
  const template = [];

  if (kind === 'favorite') {
    const appPath = String(payload.path || '').trim();
    const appName = String(payload.name || 'Aplicación').trim();
    if (!appPath) return;
    template.push(
      {
        label: `Abrir ${appName}`,
        click: () => {
          shell.openPath(appPath);
        },
      },
      {
        label: 'Mostrar en Finder',
        enabled: fs.existsSync(appPath),
        click: () => {
          shell.showItemInFolder(appPath);
        },
      },
      { type: 'separator' },
      {
        label: 'Quitar de favoritas',
        click: () => {
          const fb = loadConfig().floatingBar || {};
          const nextFavs = (fb.favorites || []).filter((f) => f.path !== appPath);
          const next = { ...fb, favorites: nextFavs };
          saveConfig({ floatingBar: next });
          if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
            floatingBarWindow.webContents.send('floating-bar-config', next);
          }
        },
      }
    );
  } else if (kind === 'window') {
    const targetName = String(payload.proc || payload.title || 'Ventana').trim();
    const appPath = String(payload.exe || payload.path || '').trim();
    const fb = loadConfig().floatingBar || {};
    const alreadyPinned = appPath && (fb.favorites || []).some((f) => String(f.path || '').toLowerCase() === appPath.toLowerCase());
    template.push({
      label: 'Traer al frente',
      click: () => {
        if (targetName) execFile('/usr/bin/open', ['-a', targetName], () => {});
      },
    });
    if (appPath && fs.existsSync(appPath)) {
      template.push({ type: 'separator' });
      template.push({
        label: alreadyPinned ? 'Ya está en favoritas' : 'Fijar en favoritas',
        enabled: !alreadyPinned,
        click: async () => {
          const curFb = loadConfig().floatingBar || {};
          const icon = await getCachedFileIcon(appPath);
          const nextFavs = [...(curFb.favorites || []), { name: targetName, path: appPath, icon }];
          const next = { ...curFb, favorites: nextFavs };
          saveConfig({ floatingBar: next });
          if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
            floatingBarWindow.webContents.send('floating-bar-config', next);
          }
        },
      });
      template.push({
        label: 'Mostrar en Finder',
        click: () => {
          shell.showItemInFolder(appPath);
        },
      });
    }
  } else if (kind === 'start') {
    template.push(
      {
        label: 'Monitor de Actividad',
        click: () => {
          execFile('/usr/bin/open', ['-a', 'Activity Monitor'], () => {});
        },
      },
      {
        label: 'Ajustes de Pantalla',
        click: () => {
          shell.openExternal('x-apple.systempreferences:com.apple.Displays-Settings.extension');
        },
      },
      { type: 'separator' },
      {
        label: 'Abrir configuración de MOUSE FIX',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      }
    );
  }

  if (template.length === 0) return;
  const menu = Menu.buildFromTemplate(template);
  isBarContextMenuOpen = true;
  menu.popup({
    window: floatingBarWindow,
    callback: () => {
      isBarContextMenuOpen = false;
    },
  });
});

ipcMain.on('floating-bar-open-popover', (event, tab) => {
  togglePopover({ tab: tab || 'cpu' });
});

ipcMain.on('floating-bar-open-main', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else {
    createWindow(true);
  }
});

// ─── Floating Bar Tooltip Window ──────────────────────────────────────────────
function createTooltipWindow() {
  if (tooltipWindow && !tooltipWindow.isDestroyed()) return tooltipWindow;
  tooltipWindow = new BrowserWindow({
    width: 320,
    height: 36,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  tooltipWindow.setIgnoreMouseEvents(true);
  tooltipWindow.setAlwaysOnTop(true, 'screen-saver');
  tooltipWindow.on('closed', () => { tooltipWindow = null; });
  return tooltipWindow;
}

ipcMain.on('bar-show-tooltip', (event, { text, screenX, screenY } = {}) => {
  if (!text) return;
  const win = createTooltipWindow();
  const wa = screen.getPrimaryDisplay().workArea;
  const [w, h] = win.getSize();
  const x = Math.max(wa.x + 6, Math.min(Math.round((screenX || wa.x + wa.width / 2) - w / 2), wa.x + wa.width - w - 6));
  const pos = (loadConfig().floatingBar || {}).position || 'top';
  const y = pos === 'bottom'
    ? Math.max(wa.y + 6, Math.round((screenY || wa.y + wa.height - 84) - h - 6))
    : Math.min(wa.y + wa.height - h - 6, Math.round((screenY || wa.y + 84) + 6));
  win.setPosition(x, y, false);
  win.loadFile(path.join(__dirname, 'tooltip.html'), { query: { text: String(text) } });
  if (!win.isVisible()) win.showInactive();
});

ipcMain.on('bar-hide-tooltip', () => {
  if (tooltipWindow && !tooltipWindow.isDestroyed() && tooltipWindow.isVisible()) {
    tooltipWindow.hide();
  }
});

// ─── Floating Bar Window Hover Preview ───────────────────────────────────────
function createPreviewWindow() {
  if (previewWindow && !previewWindow.isDestroyed()) return previewWindow;
  previewWindow = new BrowserWindow({
    width: 248,
    height: 172,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  previewWindow.setIgnoreMouseEvents(true);
  previewWindow.setAlwaysOnTop(true, 'screen-saver');
  previewWindow.loadFile(path.join(__dirname, 'preview.html'));
  previewWindow.on('closed', () => { previewWindow = null; });
  return previewWindow;
}

ipcMain.on('bar-show-window-preview', async (event, payload = {}) => {
  const { title, proc, screenX, screenY } = payload || {};
  const seq = ++previewRequestSeq;
  if (tooltipWindow && !tooltipWindow.isDestroyed() && tooltipWindow.isVisible()) {
    tooltipWindow.hide();
  }
  const win = createPreviewWindow();
  const wa = screen.getPrimaryDisplay().workArea;
  const [w, h] = win.getSize();
  const fbPos = (loadConfig().floatingBar || {}).position || 'top';
  let x = Math.round((screenX || wa.x + wa.width / 2) - w / 2);
  let y = fbPos === 'bottom'
    ? Math.round((screenY || wa.y + wa.height - 84) - h - 10)
    : Math.round((screenY || wa.y + 84) + 10);
  if (fbPos === 'left') {
    x = Math.round((screenX || wa.x + 88) + 12);
    y = Math.round((screenY || wa.y + wa.height / 2) - h / 2);
  } else if (fbPos === 'right') {
    x = Math.round((screenX || wa.x + wa.width - 88) - w - 12);
    y = Math.round((screenY || wa.y + wa.height / 2) - h / 2);
  }
  x = Math.max(wa.x + 6, Math.min(x, wa.x + wa.width - w - 6));
  y = Math.max(wa.y + 6, Math.min(y, wa.y + wa.height - h - 6));
  win.setPosition(x, y, false);

  if (seq !== previewRequestSeq || win.isDestroyed()) return;
  const sendPayload = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('preview-data', { title: title || proc || 'Ventana', proc: proc || '', imageDataUrl: '' });
      if (!win.isVisible()) win.showInactive();
    }
  };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', sendPayload);
  } else {
    sendPayload();
  }
});

ipcMain.on('bar-hide-window-preview', () => {
  previewRequestSeq += 1;
  if (previewWindow && !previewWindow.isDestroyed() && previewWindow.isVisible()) {
    previewWindow.hide();
  }
});

ipcMain.handle('trim-chrome-ram', async () => {
  try {
    if (process.platform === 'darwin') {
      execFile('/usr/bin/memory_pressure', ['-S', '-l', 'warn', '-s', '2'], { timeout: 4000 }, () => {});
    }
    await session.defaultSession.clearCache();
  } catch {}
  return { ok: true };
});

ipcMain.handle('trim-process-ram', async () => {
  try {
    if (process.platform === 'darwin') {
      execFile('/usr/bin/memory_pressure', ['-S', '-l', 'warn', '-s', '2'], { timeout: 4000 }, () => {});
    }
    await session.defaultSession.clearCache();
  } catch {}
  return { ok: true };
});

// ─── Bolsa (Cloud 48h + LAN Transfer) ─────────────────────────────────────────
function getBolsaBounds() {
  const fb = loadConfig().floatingBar || {};
  const pos = fb.tendederoPosition || 'top';
  const b = getEdgeBounds(pos, { width: 520, height: 520 }, { width: 460, height: 540 });
  const barVisible =
    fb.enabled &&
    (fb.alwaysVisible || (floatingBarWindow && !floatingBarWindow.isDestroyed() && floatingBarWindow.isVisible()));
  if (barVisible && (fb.position || 'top') === pos) {
    if (pos === 'top') b.y += 84;
    else if (pos === 'bottom') b.y -= 84;
    else if (pos === 'left') b.x += 92;
    else if (pos === 'right') b.x -= 92;
  }
  return b;
}

function createBolsaWindow() {
  if (bolsaWindow && !bolsaWindow.isDestroyed()) return bolsaWindow;
  const b = getBolsaBounds();
  bolsaWindow = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });
  bolsaWindow.setAlwaysOnTop(true, 'floating');
  bolsaWindow.loadFile(path.join(__dirname, 'bolsa.html'));
  bolsaWindow.on('closed', () => {
    bolsaWindow = null;
  });
  return bolsaWindow;
}

function showBolsaWindow() {
  const win = createBolsaWindow();
  bolsaLan.discoverNow();
  emitBolsaUpdate();
  if (!win.isVisible()) {
    win.show();
  }
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
}

function emitBolsaUpdate() {
  const items = bolsaStore.listItems();
  if (bolsaWindow && !bolsaWindow.isDestroyed()) {
    bolsaWindow.webContents.send('bolsa-updated', items);
  }
  if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
    floatingBarWindow.webContents.send('bolsa-updated', items);
  }
}

function showBolsaNotifyWindow(offer) {
  return new Promise((resolve) => {
    if (bolsaNotifyWindow && !bolsaNotifyWindow.isDestroyed()) {
      try { bolsaNotifyWindow.destroy(); } catch {}
      bolsaNotifyWindow = null;
    }
    const { workArea } = screen.getPrimaryDisplay();
    const width = 370;
    const height = 190;
    const x = workArea.x + workArea.width - width - 18;
    const y = workArea.y + workArea.height - height - 18;
    pendingBolsaOffers.set(offer.transferId, resolve);

    bolsaNotifyWindow = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      hasShadow: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    bolsaNotifyWindow.setAlwaysOnTop(true, 'screen-saver');
    bolsaNotifyWindow.loadFile(path.join(__dirname, 'bolsa-notify.html'));
    bolsaNotifyWindow.webContents.once('did-finish-load', () => {
      if (bolsaNotifyWindow && !bolsaNotifyWindow.isDestroyed()) {
        bolsaNotifyWindow.webContents.send('bolsa-incoming-offer', offer);
        bolsaNotifyWindow.showInactive();
      }
    });
    bolsaNotifyWindow.on('closed', () => {
      bolsaNotifyWindow = null;
      const pending = pendingBolsaOffers.get(offer.transferId);
      if (pending) {
        pendingBolsaOffers.delete(offer.transferId);
        pending(false);
      }
    });
  });
}

ipcMain.on('tendedero-set-drag-id', (event, id) => {
  draggedTendederoId = id || null;
});

ipcMain.handle('bolsa-get-state', () => ({
  items: bolsaStore.listItems(),
  peers: bolsaLan.listPeers(),
}));

ipcMain.handle('bolsa-add-files', (event, filePaths) => {
  const list = Array.isArray(filePaths) ? filePaths : [];
  let addedCount = 0;
  for (const fp of list) {
    const res = bolsaStore.addFile(fp);
    if (res.added) addedCount += 1;
  }
  if (addedCount > 0) emitBolsaUpdate();
  return { ok: true, addedCount, items: bolsaStore.listItems() };
});

ipcMain.handle('bolsa-pick-files', async () => {
  const res = await dialog.showOpenDialog(bolsaWindow || mainWindow, {
    properties: ['openFile', 'multiSelections'],
    title: 'Agregar archivos a la Bolsa',
  });
  if (res.canceled || !Array.isArray(res.filePaths)) return { ok: false, items: bolsaStore.listItems() };
  let addedCount = 0;
  for (const fp of res.filePaths) {
    const addRes = bolsaStore.addFile(fp);
    if (addRes.added) addedCount += 1;
  }
  if (addedCount > 0) emitBolsaUpdate();
  return { ok: true, addedCount, items: bolsaStore.listItems() };
});

ipcMain.handle('bolsa-add-tendedero-item', (event, captureId) => {
  const cap = readTendederoItems().find((c) => c.id === captureId);
  if (!cap) return { ok: false, reason: 'NOT_FOUND' };
  const res = bolsaStore.addTendederoItem(cap);
  if (res.added) emitBolsaUpdate();
  return { ok: res.added, reason: res.reason, items: bolsaStore.listItems() };
});

ipcMain.handle('bolsa-drop-tendedero', (event, captureId) => {
  const targetId = captureId || draggedTendederoId;
  draggedTendederoId = null;
  if (!targetId) return { ok: false, reason: 'NO_ID', items: bolsaStore.listItems() };
  const cap = readTendederoItems().find((c) => c.id === targetId);
  if (!cap) return { ok: false, reason: 'NOT_FOUND', items: bolsaStore.listItems() };
  const res = bolsaStore.addTendederoItem(cap);
  if (res.added) emitBolsaUpdate();
  return { ok: res.added, reason: res.reason, items: bolsaStore.listItems() };
});

ipcMain.handle('bolsa-remove-item', (event, id) => {
  const ok = bolsaStore.removeItem(id);
  if (ok) emitBolsaUpdate();
  return { ok, items: bolsaStore.listItems() };
});

ipcMain.handle('bolsa-clear', () => {
  bolsaStore.clear();
  emitBolsaUpdate();
  return { ok: true, items: [] };
});

ipcMain.handle('bolsa-get-config', () => {
  const cfg = loadBolsaConfig();
  return {
    host: cfg.host,
    port: cfg.port,
    username: cfg.username,
    hasPassword: Boolean(cfg.password),
    remoteBasePath: cfg.remoteBasePath,
  };
});

ipcMain.handle('bolsa-save-config', (event, partial) => {
  const next = saveBolsaConfig(partial);
  return {
    ok: true,
    config: {
      host: next.host,
      port: next.port,
      username: next.username,
      hasPassword: Boolean(next.password),
      remoteBasePath: next.remoteBasePath,
    },
  };
});

ipcMain.handle('bolsa-test-cloud', async (event, overrideCfg) => {
  const saved = loadBolsaConfig();
  const cfg = {
    ...saved,
    ...(overrideCfg || {}),
    password: overrideCfg?.password ? overrideCfg.password : saved.password,
  };
  try {
    const res = await bolsaCloud.testConnection(cfg);
    return { ok: true, remoteRoot: res.remoteRoot };
  } catch (err) {
    return { ok: false, error: err.message || 'Error de conexión SFTP' };
  }
});

ipcMain.handle('bolsa-send-cloud', async () => {
  const items = bolsaStore.listItems();
  if (items.length === 0) return { ok: false, error: 'La Bolsa está vacía.' };
  const cfg = loadBolsaConfig();
  if (activeCloudAbortController) {
    try { activeCloudAbortController.abort(); } catch {}
  }
  activeCloudAbortController = new AbortController();
  try {
    const result = await bolsaCloud.uploadItems(cfg, items, {
      signal: activeCloudAbortController.signal,
      onProgress: (p) => {
        if (bolsaWindow && !bolsaWindow.isDestroyed()) {
          bolsaWindow.webContents.send('bolsa-progress', p);
        }
      },
    });
    bolsaCloud.purgeExpired(cfg).catch(() => {});
    return { ok: true, ...result };
  } catch (err) {
    if (err && (err.code === 'CANCELLED' || err.name === 'AbortError')) {
      return { ok: false, cancelled: true, error: 'Subida cancelada.' };
    }
    return { ok: false, error: err.message || 'Error al subir a la nube' };
  } finally {
    activeCloudAbortController = null;
  }
});

ipcMain.handle('bolsa-cancel-cloud', () => {
  if (activeCloudAbortController) {
    try { activeCloudAbortController.abort(); } catch {}
    return { ok: true };
  }
  return { ok: false };
});

ipcMain.handle('bolsa-download-code', async (event, rawCode) => {
  const cfg = loadBolsaConfig();
  if (activeCloudAbortController) {
    try { activeCloudAbortController.abort(); } catch {}
  }
  activeCloudAbortController = new AbortController();
  try {
    const res = await bolsaCloud.downloadByCode(cfg, rawCode, {
      signal: activeCloudAbortController.signal,
      downloadsDir: app.getPath('downloads'),
      onProgress: (p) => {
        if (bolsaWindow && !bolsaWindow.isDestroyed()) {
          bolsaWindow.webContents.send('bolsa-progress', p);
        }
      },
      onDeliverTendederoText: deliverBolsaTendederoText,
      onDeliverTendederoImage: deliverBolsaTendederoImage,
    });
    return { ok: true, ...res };
  } catch (err) {
    if (err && (err.code === 'CANCELLED' || err.name === 'AbortError')) {
      return { ok: false, cancelled: true, error: 'Descarga cancelada.' };
    }
    return { ok: false, error: err.message || 'Error al descargar código', code: err.code };
  } finally {
    activeCloudAbortController = null;
  }
});

ipcMain.handle('bolsa-refresh-peers', () => {
  bolsaLan.discoverNow();
  return bolsaLan.listPeers();
});

ipcMain.handle('bolsa-send-lan', async (event, peerId) => {
  const items = bolsaStore.listItems();
  if (items.length === 0) return { ok: false, error: 'La Bolsa está vacía.' };
  const peer = bolsaLan.listPeers().find((p) => p.id === peerId);
  if (!peer) return { ok: false, error: 'El equipo ya no está disponible en la red.' };
  try {
    const res = await bolsaLan.sendToPeer(peer, items, {
      onStatus: (st) => {
        if (bolsaWindow && !bolsaWindow.isDestroyed()) {
          bolsaWindow.webContents.send('bolsa-progress', st);
        }
      },
      onProgress: (p) => {
        if (bolsaWindow && !bolsaWindow.isDestroyed()) {
          bolsaWindow.webContents.send('bolsa-progress', p);
        }
      },
    });
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err.message || 'Error al enviar por red local' };
  }
});

ipcMain.on('bolsa-offer-respond', (event, { transferId, accepted }) => {
  const resolver = pendingBolsaOffers.get(transferId);
  if (resolver) {
    pendingBolsaOffers.delete(transferId);
    resolver(Boolean(accepted));
  }
  if (bolsaNotifyWindow && !bolsaNotifyWindow.isDestroyed()) {
    bolsaNotifyWindow.close();
  }
});

ipcMain.on('bolsa-open-downloads', () => {
  shell.openPath(app.getPath('downloads'));
});

ipcMain.on('bolsa-hide', () => {
  if (bolsaWindow && !bolsaWindow.isDestroyed()) {
    bolsaWindow.hide();
  }
});

// ─── 10-Day Weather Popover ───────────────────────────────────────────────────
function createWeatherWindow() {
  if (weatherWindow && !weatherWindow.isDestroyed()) return weatherWindow;

  weatherWindow = new BrowserWindow({
    width: 360,
    height: 480,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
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

  weatherWindow.setAlwaysOnTop(true, 'pop-up-menu');
  loadAppPage(weatherWindow, '/weather');

  weatherWindow.on('blur', () => {
    if (weatherWindow && !weatherWindow.isDestroyed() && weatherWindow.isVisible()) {
      weatherWindow.hide();
    }
  });
  weatherWindow.on('closed', () => {
    weatherWindow = null;
  });
  return weatherWindow;
}

ipcMain.handle('weather-get', async (event, force = false) => {
  const data = await weatherService.getWeather(Boolean(force));
  if (data && floatingBarWindow && !floatingBarWindow.isDestroyed()) {
    floatingBarWindow.webContents.send('weather-update', data);
  }
  if (data?.current) {
    sendBarCommand({
      cmd: 'weather',
      emoji: data.current.emoji || '',
      temp: typeof data.current.temp === 'number' ? Math.round(data.current.temp) : null,
    });
  }
  return data;
});

async function openWeatherPopover() {
  const win = createWeatherWindow();
  if (win.isVisible()) {
    win.hide();
    return;
  }
  const wa = screen.getPrimaryDisplay().workArea;
  const [w, h] = win.getSize();
  const pos = (loadConfig().floatingBar || {}).position || 'top';
  let x = Math.max(wa.x + 8, wa.x + wa.width - w - 16);
  let y = wa.y + 92;
  if (pos === 'bottom') y = Math.max(wa.y + 8, wa.y + wa.height - h - 92);
  else if (pos === 'left') { x = wa.x + 100; y = Math.round(wa.y + (wa.height - h) / 2); }
  else if (pos === 'right') { x = Math.max(wa.x + 8, wa.x + wa.width - w - 100); y = Math.round(wa.y + (wa.height - h) / 2); }

  win.setPosition(x, y, false);
  const data = await weatherService.getWeather(false);
  if (data) {
    win.webContents.send('weather-update', data);
    if (data.current) {
      sendBarCommand({
        cmd: 'weather',
        emoji: data.current.emoji || '',
        temp: typeof data.current.temp === 'number' ? Math.round(data.current.temp) : null,
      });
    }
  }
  win.show();
  win.focus();
}

ipcMain.on('weather-open-popover', () => {
  openWeatherPopover();
});

ipcMain.on('weather-hide-popover', () => {
  if (weatherWindow && !weatherWindow.isDestroyed()) {
    weatherWindow.hide();
  }
});

// ─── Ping Monitor IPCs ────────────────────────────────────────────────────────
ipcMain.handle('ping-get-state', () => pingMonitor.getState());
ipcMain.handle('ping-start', (event, target) => pingMonitor.start(target));
ipcMain.handle('ping-stop', (event, id) => pingMonitor.stop(id));
ipcMain.handle('ping-stop-all', () => pingMonitor.stopAll());
ipcMain.handle('ping-remove', (event, id) => pingMonitor.remove(id));
ipcMain.handle('ping-select', (event, id) => pingMonitor.select(id));

// ─── Reminders & Countdown ────────────────────────────────────────────────────
let reminderLoopTimer = null;
let countdownTimer = null;
let countdownState = {
  running: false,
  remainingMs: 5 * 60 * 1000,
  totalMs: 5 * 60 * 1000,
  endAt: null,
};

function emitReminders(list) {
  if (weatherWindow && !weatherWindow.isDestroyed()) {
    weatherWindow.webContents.send('reminders-update', list);
  }
}

function getCountdownSnapshot() {
  if (countdownState.running && countdownState.endAt) {
    const rem = Math.max(0, countdownState.endAt - Date.now());
    return { ...countdownState, remainingMs: rem };
  }
  return { ...countdownState };
}

function emitCountdown() {
  if (weatherWindow && !weatherWindow.isDestroyed()) {
    weatherWindow.webContents.send('countdown-update', getCountdownSnapshot());
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showReminderWindow(reminder) {
  try {
    const timeText = escapeHtml(reminder?.time || '');
    const bodyText = escapeHtml(reminder?.text || 'Recordatorio de MOUSE FIX');
    const win = new BrowserWindow({
      width: 420,
      height: 220,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      center: true,
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: 100%;
    background: transparent;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    user-select: none;
    overflow: hidden;
  }
  .card {
    width: 100%; height: 100%;
    background: rgba(18, 22, 31, 0.96);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 16px;
    padding: 22px 24px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    color: #f3f6fc;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
    -webkit-app-region: drag;
  }
  .header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .badge { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: #93c5fd; }
  .time { font-size: 13px; font-weight: 600; color: #cbd5e1; background: rgba(255,255,255,0.08); padding: 4px 10px; border-radius: 999px; }
  .body { font-size: 18px; font-weight: 600; line-height: 1.4; color: #ffffff; word-break: break-word; margin: 12px 0; }
  .footer { display: flex; justify-content: flex-end; -webkit-app-region: no-drag; }
  button { background: #3b82f6; color: #ffffff; border: none; border-radius: 10px; padding: 9px 20px; font-size: 14px; font-weight: 600; cursor: pointer; }
  button:hover { background: #2563eb; }
</style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div class="badge">⏰ Recordatorio</div>
      <div class="time">${timeText}</div>
    </div>
    <div class="body">${bodyText}</div>
    <div class="footer">
      <button id="okBtn" autofocus>Aceptar</button>
    </div>
  </div>
  <script>
    const closeWin = () => window.close();
    document.getElementById('okBtn').addEventListener('click', closeWin);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') closeWin();
    });
  </script>
</body>
</html>`;

    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      win.setAlwaysOnTop(true, 'screen-saver');
      win.show();
      win.moveTop();
      win.focus();
    });
  } catch {}
}

function startReminderLoop() {
  if (reminderLoopTimer) clearInterval(reminderLoopTimer);
  reminderLoopTimer = setInterval(() => {
    const cfg = loadConfig();
    const list = Array.isArray(cfg.reminders) ? cfg.reminders : [];
    const now = new Date();
    const today = getDateKey(now);
    let changed = false;

    const updated = list.map((r) => {
      if (shouldTriggerReminder(r, now)) {
        changed = true;
        showReminderWindow(r);
        try {
          if (Notification.isSupported()) {
            new Notification({
              title: `⏰ Recordatorio (${r.time})`,
              body: r.text || 'Recordatorio de MOUSE FIX',
            }).show();
          }
        } catch {}
        return { ...r, lastFiredDate: today };
      }
      return r;
    });

    if (changed) {
      saveConfig({ reminders: updated });
      emitReminders(updated);
    }
  }, 5000);
}

ipcMain.handle('reminders-get', () => loadConfig().reminders || []);

ipcMain.handle('reminders-add', (event, { time, text } = {}) => {
  const cleanText = String(text || '').trim();
  if (!/^\d{2}:\d{2}$/.test(String(time || '')) || !cleanText) {
    return { ok: false, reminders: loadConfig().reminders || [] };
  }
  const list = [...(loadConfig().reminders || [])];
  list.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: String(time),
    text: cleanText,
    enabled: true,
    lastFiredDate: '',
  });
  list.sort((a, b) => a.time.localeCompare(b.time));
  saveConfig({ reminders: list });
  emitReminders(list);
  return { ok: true, reminders: list };
});

ipcMain.handle('reminders-toggle', (event, id) => {
  const list = (loadConfig().reminders || []).map((r) =>
    r.id === id ? { ...r, enabled: !r.enabled } : r
  );
  saveConfig({ reminders: list });
  emitReminders(list);
  return { ok: true, reminders: list };
});

ipcMain.handle('reminders-delete', (event, id) => {
  const list = (loadConfig().reminders || []).filter((r) => r.id !== id);
  saveConfig({ reminders: list });
  emitReminders(list);
  return { ok: true, reminders: list };
});

ipcMain.handle('countdown-get', () => getCountdownSnapshot());

ipcMain.handle('countdown-start', (event, durationMs) => {
  if (countdownTimer) clearInterval(countdownTimer);
  const ms = typeof durationMs === 'number' && durationMs > 0 ? durationMs : countdownState.remainingMs;
  if (ms <= 0) return getCountdownSnapshot();

  countdownState = {
    running: true,
    remainingMs: ms,
    totalMs: typeof durationMs === 'number' && durationMs > 0 ? durationMs : countdownState.totalMs,
    endAt: Date.now() + ms,
  };

  countdownTimer = setInterval(() => {
    const rem = Math.max(0, countdownState.endAt - Date.now());
    if (rem <= 0) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      countdownState = { ...countdownState, running: false, remainingMs: 0, endAt: null };
      try {
        if (Notification.isSupported()) {
          new Notification({
            title: '⏳ Cuenta Regresiva Finalizada',
            body: 'El temporizador llegó a 00:00.',
          }).show();
        }
      } catch {}
    }
    emitCountdown();
  }, 250);

  emitCountdown();
  return getCountdownSnapshot();
});

ipcMain.handle('countdown-pause', () => {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  const snap = getCountdownSnapshot();
  countdownState = { ...snap, running: false, endAt: null };
  emitCountdown();
  return countdownState;
});

// ─── Web Deck Remote Server & Shared Helpers ──────────────────────────────────
function addReminderItem(time, text) {
  const cleanText = String(text || '').trim();
  if (!/^\d{2}:\d{2}$/.test(String(time || '')) || !cleanText) {
    return { ok: false, reminders: loadConfig().reminders || [] };
  }
  const list = [...(loadConfig().reminders || [])];
  list.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: String(time),
    text: cleanText,
    enabled: true,
    lastFiredDate: '',
  });
  list.sort((a, b) => a.time.localeCompare(b.time));
  saveConfig({ reminders: list });
  emitReminders(list);
  return { ok: true, reminders: list };
}

function toggleReminderItem(id) {
  const list = (loadConfig().reminders || []).map((r) =>
    r.id === id ? { ...r, enabled: !r.enabled } : r
  );
  saveConfig({ reminders: list });
  emitReminders(list);
  return { ok: true, reminders: list };
}

function startCountdownTimer(durationMs) {
  if (countdownTimer) clearInterval(countdownTimer);
  const ms = typeof durationMs === 'number' && durationMs > 0 ? durationMs : countdownState.remainingMs;
  if (ms <= 0) return getCountdownSnapshot();

  countdownState = {
    running: true,
    remainingMs: ms,
    totalMs: typeof durationMs === 'number' && durationMs > 0 ? durationMs : countdownState.totalMs,
    endAt: Date.now() + ms,
  };

  countdownTimer = setInterval(() => {
    const rem = Math.max(0, countdownState.endAt - Date.now());
    if (rem <= 0) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      countdownState = { ...countdownState, running: false, remainingMs: 0, endAt: null };
      try {
        if (Notification.isSupported()) {
          new Notification({
            title: '⏳ Cuenta Regresiva Finalizada',
            body: 'El temporizador llegó a 00:00.',
          }).show();
        }
      } catch {}
    }
    emitCountdown();
  }, 250);

  emitCountdown();
  return getCountdownSnapshot();
}

function pauseCountdownTimer() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  const snap = getCountdownSnapshot();
  countdownState = { ...snap, running: false, endAt: null };
  emitCountdown();
  return countdownState;
}

function resetCountdownTimer() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  countdownState = {
    running: false,
    remainingMs: countdownState.totalMs || 5 * 60 * 1000,
    totalMs: countdownState.totalMs || 5 * 60 * 1000,
    endAt: null,
  };
  emitCountdown();
  return countdownState;
}

function readTendederoItems() {
  const os = require('node:os');
  const baseDir = path.join(os.homedir(), 'Library', 'Application Support', 'Tendedero');
  const indexPath = path.join(baseDir, 'index.json');
  try {
    if (fs.existsSync(indexPath)) {
      const raw = fs.readFileSync(indexPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  try {
    const ssDir = path.join(baseDir, 'Screenshots');
    if (fs.existsSync(ssDir)) {
      const files = fs.readdirSync(ssDir)
        .filter((f) => /\.(png|jpe?g)$/i.test(f))
        .map((f) => {
          const full = path.join(ssDir, f);
          const st = fs.statSync(full);
          return {
            id: f,
            type: 'image',
            filePath: full,
            fileName: f,
            modifiedAt: st.mtimeMs,
          };
        })
        .sort((a, b) => b.modifiedAt - a.modifiedAt)
        .slice(0, 16);
      return files;
    }
  } catch {}
  return [];
}

function serveTendederoImage(filePath, res) {
  const os = require('node:os');
  const allowedDir = path.resolve(os.homedir(), 'Library', 'Application Support', 'Tendedero', 'Screenshots');
  const desktopDir = path.resolve(os.homedir(), 'Desktop');
  const resolved = path.resolve(String(filePath || ''));
  const inAllowed =
    resolved.startsWith(allowedDir + path.sep) ||
    resolved.startsWith(desktopDir + path.sep);
  if (!inAllowed || !/\.(png|jpe?g)$/i.test(resolved) || !fs.existsSync(resolved)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Imagen no encontrada' }));
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    'Content-Type': ext === '.png' ? 'image/png' : 'image/jpeg',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(resolved).pipe(res);
}

async function getRemoteDeckState() {
  const cfg = loadConfig();
  const seen = new Set();
  const rawApps = [];
  const pushApp = (item) => {
    const name = String(item?.name || '').trim();
    const appPath = String(item?.path || '').trim();
    if (!name || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    rawApps.push({ name, path: appPath, icon: item?.icon || '' });
  };
  (cfg.floatingBar?.favorites || []).forEach(pushApp);
  (openWindowsCache || []).forEach((w) =>
    pushApp({ name: w.processName || w.title || w.name, path: w.path || '', icon: w.icon || '' })
  );

  const dockApps = await Promise.all(
    rawApps.slice(0, 16).map(async (item) => {
      let resolvedPath = item.path || '';
      const appIdx = resolvedPath.indexOf('.app/');
      if (appIdx !== -1) {
        resolvedPath = resolvedPath.slice(0, appIdx + 4);
      }
      if (!resolvedPath || !fs.existsSync(resolvedPath) || !resolvedPath.endsWith('.app')) {
        const nameLower = item.name.toLowerCase();
        if (nameLower === 'finder') {
          resolvedPath = '/System/Library/CoreServices/Finder.app';
        } else {
          const candidates = [
            `/Applications/${item.name}.app`,
            `/System/Applications/${item.name}.app`,
            `/System/Applications/Utilities/${item.name}.app`,
          ];
          resolvedPath = candidates.find((c) => fs.existsSync(c)) || resolvedPath;
        }
      }
      const icon = resolvedPath ? await getCachedFileIcon(resolvedPath) : item.icon;
      return { name: item.name, path: resolvedPath || item.path, icon };
    })
  );

  let w = weatherService.getCachedWeather ? weatherService.getCachedWeather() : null;
  if (!w) {
    weatherService.getWeather(false).catch(() => {});
  }
  const weatherSummary = w && w.current
    ? {
        city: w.city || '',
        temp: w.current.temp,
        emoji: w.current.emoji,
        label: w.current.label,
        daily: Array.isArray(w.daily) ? w.daily : [],
      }
    : null;

  return {
    now: Date.now(),
    metrics: latestMetrics || {},
    ping: pingMonitor.getState(),
    weather: weatherSummary,
    reminders: cfg.reminders || [],
    countdown: getCountdownSnapshot(),
    dockApps,
    tendedero: readTendederoItems(),
    zabbix: zabbixService.getState(),
    controlOtt: controlOttService.getState(),
    gmail: gmailService.getState(),
    virtualDisplay: virtualDisplay.getState(),
  };
}

async function handleRemoteAction(action, payload = {}) {
  switch (action) {
    case 'capture-tendedero':
      return new Promise((resolve) => {
        execFile('/usr/sbin/screencapture', ['-x', '-c'], { timeout: 5000 }, (err) => {
          if (err) return resolve({ ok: false, error: err.message });
          resolve({ ok: true, message: 'Captura copiada al portapapeles / Tendedero' });
        });
      });
    case 'launch-app':
      return macActions.executeAction('open-app', payload);
    case 'ping-start':
      return pingMonitor.start(payload?.target);
    case 'ping-stop':
      return pingMonitor.stop(payload?.id);
    case 'ping-remove':
      return pingMonitor.remove(payload?.id);
    case 'ping-select':
      return pingMonitor.select(payload?.id);
    case 'countdown-start':
      return { ok: true, countdown: startCountdownTimer(Number(payload?.durationMs) || 0) };
    case 'countdown-pause':
      return { ok: true, countdown: pauseCountdownTimer() };
    case 'countdown-reset':
      return { ok: true, countdown: resetCountdownTimer() };
    case 'reminder-toggle':
      return toggleReminderItem(payload?.id);
    case 'reminder-add':
      return addReminderItem(payload?.time, payload?.text);
    case 'zabbix-refresh':
      await zabbixService.refresh();
      return { ok: true, zabbix: zabbixService.getState() };
    case 'zabbix-dismiss':
      return { ok: true, zabbix: zabbixService.dismissProblem(payload?.eventid) };
    case 'zabbix-restore':
      return { ok: true, zabbix: zabbixService.restoreDismissed() };
    case 'control-ott-refresh':
      await controlOttService.refresh();
      return { ok: true, controlOtt: controlOttService.getState() };
    case 'control-ott-dismiss':
      return { ok: true, controlOtt: controlOttService.dismissProblem(payload?.incidentKey) };
    case 'control-ott-restore':
      return { ok: true, controlOtt: controlOttService.restoreDismissed() };
    case 'gmail-refresh':
      await gmailService.refresh();
      return { ok: true, gmail: gmailService.getState() };
    case 'gmail-dismiss':
      return { ok: true, gmail: gmailService.dismissMessage(payload?.id) };
    case 'gmail-restore':
      return { ok: true, gmail: gmailService.restoreDismissed() };
    case 'get-processes': {
      const sortBy = payload?.sortBy === 'ram' ? 'ram' : 'cpu';
      const processes = await getTopProcesses({ sortBy, limit: 20 });
      return { ok: true, processes };
    }
    case 'kill-process':
      return killProcessSafe({ pid: payload?.pid, signal: payload?.signal || 'SIGTERM' });
    case 'wifi-get-status':
      return wifiService.getWifiStatus();
    case 'wifi-scan':
      return wifiService.scanWifiNetworks();
    case 'wifi-connect':
      return wifiService.connectWifi(payload);
    case 'wifi-disconnect':
      return wifiService.disconnectWifi();
    case 'virtual-screen-start':
      return virtualDisplay.start({ resolution: payload?.resolution, fps: payload?.fps, mirrorMain: payload?.mirrorMain });
    case 'virtual-screen-toggle':
      if (virtualDisplay.getState().active) {
        return virtualDisplay.stop();
      }
      return virtualDisplay.start({ resolution: payload?.resolution, fps: payload?.fps, mirrorMain: payload?.mirrorMain });
    case 'tendedero-copy': {
      const { clipboard, nativeImage } = require('electron');
      if (payload?.text) {
        clipboard.writeText(String(payload.text));
        return { ok: true, message: 'Texto copiado al portapapeles del Mac' };
      }
      if (payload?.filePath) {
        const os = require('node:os');
        const allowedDir = path.resolve(os.homedir(), 'Library', 'Application Support', 'Tendedero', 'Screenshots');
        const desktopDir = path.resolve(os.homedir(), 'Desktop');
        const resolved = path.resolve(String(payload.filePath));
        const inAllowed =
          resolved.startsWith(allowedDir + path.sep) ||
          resolved.startsWith(desktopDir + path.sep);
        if (!inAllowed || !fs.existsSync(resolved)) {
          return { ok: false, error: 'Imagen no encontrada' };
        }
        const img = nativeImage.createFromPath(resolved);
        if (img.isEmpty()) {
          return { ok: false, error: 'No se pudo leer la imagen' };
        }
        clipboard.writeImage(img);
        return { ok: true, message: 'Imagen copiada al portapapeles del Mac' };
      }
      return { ok: false, error: 'Sin contenido para copiar' };
    }
    case 'virtual-screen-stop':
      return virtualDisplay.stop();
    default:
      return macActions.executeAction(action, payload);
  }
}

function ensureRemoteServer() {
  if (!remoteServer) {
    const cfg = loadConfig();
    const port = cfg.remoteServer?.port || 38420;
    remoteServer = createRemoteServer({
      port,
      staticDir: path.join(__dirname, 'public', 'remote'),
      getState: getRemoteDeckState,
      onAction: handleRemoteAction,
      onScreenStream: (req, res) => virtualDisplay.handleStreamRequest(req, res),
      onScreenInput: (payload) => virtualDisplay.sendInput(payload),
      onTendederoImage: (filePath, res) => serveTendederoImage(filePath, res),
    });
  }
  return remoteServer;
}

async function initRemoteServer() {
  const cfg = loadConfig();
  if (cfg.remoteServer?.enabled) {
    try {
      await ensureRemoteServer().start();
    } catch (err) {
      console.error('Failed to start remote server:', err);
    }
  }
}

ipcMain.handle('remote-get-status', () => ensureRemoteServer().getStatus());

ipcMain.handle('remote-toggle', async (event, enabled) => {
  const srv = ensureRemoteServer();
  const nextEnabled = typeof enabled === 'boolean' ? enabled : !srv.getStatus().running;
  if (nextEnabled) {
    await srv.start();
  } else {
    await srv.stop();
  }
  const cfg = loadConfig();
  saveConfig({
    remoteServer: {
      ...(cfg.remoteServer || {}),
      enabled: nextEnabled,
      port: srv.getStatus().port || 38420,
    },
  });
  return srv.getStatus();
});

ipcMain.handle('remote-regenerate-pin', () => {
  const srv = ensureRemoteServer();
  srv.regeneratePin();
  return srv.getStatus();
});

// ─── Zabbix Integration ───────────────────────────────────────────────────────
function initZabbixService() {
  const cfg = loadConfig();
  const z = cfg.zabbix || {};
  zabbixService.configure(z);
  if (z.enabled && z.url && z.username) {
    zabbixService.startPolling();
  }
}

ipcMain.handle('zabbix-get-state', () => zabbixService.getState());

ipcMain.handle('zabbix-get-config', () => {
  const z = loadConfig().zabbix || {};
  return {
    enabled: Boolean(z.enabled),
    url: z.url || '',
    username: z.username || '',
    hasPassword: Boolean(z.password),
    pollIntervalSec: z.pollIntervalSec || 30,
    allowInsecureTls: Boolean(z.allowInsecureTls),
    keywordFilter: z.keywordFilter || '',
  };
});

ipcMain.handle('zabbix-save-config', async (event, nextZ = {}) => {
  const cfg = loadConfig();
  const prevZ = cfg.zabbix || {};
  const merged = {
    enabled: Boolean(nextZ.enabled),
    url: String(nextZ.url || '').trim(),
    username: String(nextZ.username || '').trim(),
    password:
      typeof nextZ.password === 'string' && nextZ.password.length > 0
        ? nextZ.password
        : prevZ.password || '',
    pollIntervalSec: Number(nextZ.pollIntervalSec) || 30,
    allowInsecureTls: Boolean(nextZ.allowInsecureTls),
    keywordFilter: nextZ.keywordFilter !== undefined ? String(nextZ.keywordFilter || '').trim() : prevZ.keywordFilter || '',
  };
  saveConfig({ zabbix: merged });
  zabbixService.configure(merged);
  if (merged.enabled && merged.url && merged.username) {
    await zabbixService.refresh();
    zabbixService.startPolling();
  } else {
    zabbixService.stopPolling();
  }
  return zabbixService.getState();
});

ipcMain.handle('zabbix-test-connection', async (event, testCfg = {}) => {
  const prevZ = loadConfig().zabbix || {};
  return zabbixService.testConnection({
    url: String(testCfg.url || prevZ.url || '').trim(),
    username: String(testCfg.username || prevZ.username || '').trim(),
    password:
      typeof testCfg.password === 'string' && testCfg.password.length > 0
        ? testCfg.password
        : prevZ.password || '',
    allowInsecureTls:
      typeof testCfg.allowInsecureTls === 'boolean'
        ? testCfg.allowInsecureTls
        : Boolean(prevZ.allowInsecureTls),
  });
});

ipcMain.handle('zabbix-refresh', async () => {
  await zabbixService.refresh();
  return zabbixService.getState();
});

ipcMain.handle('zabbix-dismiss', (event, eventid) => zabbixService.dismissProblem(eventid));
ipcMain.handle('zabbix-restore', () => zabbixService.restoreDismissed());

function initControlOttService() {
  const c = loadConfig().controlOtt;
  const effective = c
    ? {
        enabled: c.enabled !== false,
        url: c.url || DEFAULT_CONTROL_OTT_URL,
        pollIntervalSec: c.pollIntervalSec || 15,
        allowInsecureTls: c.allowInsecureTls !== false,
      }
    : {
        enabled: true,
        url: DEFAULT_CONTROL_OTT_URL,
        pollIntervalSec: 15,
        allowInsecureTls: true,
      };
  controlOttService.configure(effective);
  if (effective.enabled && effective.url) {
    controlOttService.startPolling();
  }
}

ipcMain.handle('control-ott-get-state', () => controlOttService.getState());
ipcMain.handle('control-ott-get-config', () => {
  const c = loadConfig().controlOtt;
  if (!c) {
    return {
      enabled: true,
      url: DEFAULT_CONTROL_OTT_URL,
      pollIntervalSec: 15,
      allowInsecureTls: true,
      soundEnabled: true,
    };
  }
  return {
    enabled: c.enabled !== false,
    url: c.url || DEFAULT_CONTROL_OTT_URL,
    pollIntervalSec: c.pollIntervalSec || 15,
    allowInsecureTls: c.allowInsecureTls !== false,
    soundEnabled: c.soundEnabled !== false,
  };
});
ipcMain.handle('control-ott-save-config', async (event, nextC = {}) => {
  const merged = {
    enabled: nextC.enabled !== false,
    url: String(nextC.url || DEFAULT_CONTROL_OTT_URL).trim(),
    pollIntervalSec: Number(nextC.pollIntervalSec) || 15,
    allowInsecureTls: nextC.allowInsecureTls !== false,
    soundEnabled: nextC.soundEnabled !== false,
  };
  saveConfig({ controlOtt: merged });
  controlOttService.configure(merged);
  if (merged.enabled && merged.url) {
    await controlOttService.refresh();
    controlOttService.startPolling();
  } else {
    controlOttService.stopPolling();
  }
  return controlOttService.getState();
});
ipcMain.handle('control-ott-test-connection', async (event, testCfg = {}) => {
  const prev = loadConfig().controlOtt || {};
  return controlOttService.testConnection({
    url: String(testCfg.url || prev.url || DEFAULT_CONTROL_OTT_URL).trim(),
    allowInsecureTls:
      typeof testCfg.allowInsecureTls === 'boolean'
        ? testCfg.allowInsecureTls
        : prev.allowInsecureTls !== false,
  });
});
ipcMain.handle('control-ott-refresh', async () => {
  await controlOttService.refresh();
  return controlOttService.getState();
});
ipcMain.handle('control-ott-dismiss', (event, incidentKey) => controlOttService.dismissProblem(incidentKey));
ipcMain.handle('control-ott-restore', () => controlOttService.restoreDismissed());
ipcMain.handle('open-external-url', async (event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
    return { ok: true };
  }
  return { ok: false };
});

ipcMain.handle('wifi-get-status', () => wifiService.getWifiStatus());
ipcMain.handle('wifi-scan', () => wifiService.scanWifiNetworks());
ipcMain.handle('wifi-connect', (event, payload) => wifiService.connectWifi(payload));
ipcMain.handle('wifi-disconnect', () => wifiService.disconnectWifi());
ipcMain.handle('wifi-open-settings', async () => {
  await shell.openExternal('x-apple.systempreferences:com.apple.wifi-settings-extension');
  return { ok: true };
});

function initGmailService() {
  const g = loadConfig().gmail || {};
  gmailService.configure(g);
  if (g.enabled && g.email && g.appPassword) {
    gmailService.startPolling();
  }
}

ipcMain.handle('gmail-get-state', () => gmailService.getState());
ipcMain.handle('gmail-get-config', () => {
  const g = loadConfig().gmail || {};
  return {
    enabled: Boolean(g.enabled),
    email: g.email || '',
    hasPassword: Boolean(g.appPassword),
    connected: Boolean(g.email && g.appPassword),
    pollIntervalSec: g.pollIntervalSec || 30,
    soundEnabled: g.soundEnabled !== false,
  };
});
ipcMain.handle('gmail-save-config', async (event, nextG = {}) => {
  const prev = loadConfig().gmail || {};
  const merged = {
    enabled: Boolean(nextG.enabled),
    email: String(nextG.email !== undefined ? nextG.email : prev.email || '').trim(),
    appPassword:
      typeof nextG.appPassword === 'string' && nextG.appPassword.trim().length > 0
        ? nextG.appPassword.trim()
        : prev.appPassword || '',
    pollIntervalSec: Number(nextG.pollIntervalSec) || 30,
    soundEnabled: nextG.soundEnabled !== false,
  };
  saveConfig({ gmail: merged });
  gmailService.configure(merged);
  if (merged.enabled && merged.email && merged.appPassword) {
    await gmailService.refresh();
    gmailService.startPolling();
  } else {
    gmailService.stopPolling();
  }
  return gmailService.getState();
});
ipcMain.handle('gmail-test-connection', async (event, creds = {}) => {
  const prev = loadConfig().gmail || {};
  return gmailService.testConnection({
    email: String(creds.email || prev.email || '').trim(),
    appPassword:
      typeof creds.appPassword === 'string' && creds.appPassword.trim().length > 0
        ? creds.appPassword.trim()
        : prev.appPassword || '',
  });
});
ipcMain.handle('gmail-disconnect', () => {
  const prev = loadConfig().gmail || {};
  saveConfig({
    gmail: {
      ...prev,
      enabled: false,
      email: '',
      appPassword: '',
    },
  });
  return gmailService.disconnect();
});
ipcMain.handle('gmail-refresh', async () => {
  await gmailService.refresh();
  return gmailService.getState();
});
ipcMain.handle('gmail-dismiss', (event, id) => gmailService.dismissMessage(id));
ipcMain.handle('gmail-restore', () => gmailService.restoreDismissed());
