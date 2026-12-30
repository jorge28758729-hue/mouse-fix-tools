const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, dialog, nativeImage, clipboard, Notification, desktopCapturer, safeStorage, session } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const { getTopProcesses, killProcessSafe, formatBytesPerSec } = require('./lib/process-manager');
const { createMetricsCollector } = require('./lib/windows-metrics');
const { createTendederoStore } = require('./lib/tendedero-manager');
const { createBolsaStore } = require('./lib/bolsa-store');
const { createBolsaCloudService } = require('./lib/bolsa-cloud');
const { createBolsaLanService } = require('./lib/bolsa-lan');
const { createWeatherService } = require('./lib/weather-service');
const { createDashboardStore } = require('./lib/dashboard-store');
const { createPingManager } = require('./lib/ping-monitor');
const { createRemoteServer } = require('./lib/remote-server');
const { createWindowsActions } = require('./lib/windows-actions');
const { createZabbixService } = require('./lib/zabbix-service');
const { createControlOttService, DEFAULT_CONTROL_OTT_URL } = require('./lib/control-ott-service');
const { createWilreaderService, DEFAULT_WILREADER_URL } = require('./lib/wilreader-service');
const { createWifiService } = require('./lib/wifi-service');
const { createGmailService } = require('./lib/gmail-service');
const { createWindowsScreenManager } = require('./lib/windows-screen');
const { getDateKey, shouldTriggerReminder } = require('./lib/clock-tools');
const {
  isValidVideoFile,
  sanitizeWallpaperConfig,
  getCatalogWithStatus,
  downloadCatalogItem,
  deleteCatalogItem,
} = require('./lib/wallpaper-catalog');

let mainWindow = null;
let popoverWindow = null;
let wallpaperWindow = null;
let tendederoWindow = null;
let bolsaWindow = null;
let bolsaNotifyWindow = null;
let floatingBarWindow = null;
let weatherWindow = null;
let dashboardWindow = null;
let tooltipWindow = null;
let previewWindow = null;
let previewRequestSeq = 0;
let nativeHelper = null;
let nativeStdoutBuffer = '';
let metricsTimer = null;
let tendederoTimer = null;
let windowsPollTimer = null;
let openWindowsCache = [];
let floatingBarHideTimer = null;
let edgeHoverShowTimer = null;
let winTriggerHoldTimer = null;
let barAutoHideCheckTimer = null;
let isTriggerKeyHeld = false;
let tendederoAutoHideTimer = null;
let isBarContextMenuOpen = false;
const iconCache = new Map();

async function getCachedFileIcon(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  if (iconCache.has(filePath)) return iconCache.get(filePath);
  try {
    let targetPath = filePath;
    if (filePath.toLowerCase().endsWith('.lnk')) {
      try {
        const shortcut = shell.readShortcutLink(filePath);
        const iconPath = String(shortcut?.icon || '').trim();
        const exeTarget = String(shortcut?.target || '').trim();
        if (iconPath && /\.(exe|ico|png)$/i.test(iconPath) && fs.existsSync(iconPath)) {
          targetPath = iconPath;
        } else if (exeTarget && fs.existsSync(exeTarget)) {
          targetPath = exeTarget;
        }
      } catch {}
    }
    const img = await app.getFileIcon(targetPath, { size: 'normal' });
    const dataUrl = img && !img.isEmpty() ? img.toDataURL() : '';
    iconCache.set(filePath, dataUrl);
    return dataUrl;
  } catch {
    iconCache.set(filePath, '');
    return '';
  }
}
const tendederoStore = createTendederoStore(path.join(app.getPath('userData'), 'tendedero-captures'));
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
  tendederoStore.addText(text);
  emitTendederoUpdate();
}

function deliverBolsaTendederoImage(buf) {
  if (!buf || buf.length === 0) return;
  const img = nativeImage.createFromBuffer(buf);
  if (!img.isEmpty()) {
    clipboard.writeImage(img);
  }
  tendederoStore.addImageBuffer(buf);
  emitTendederoUpdate();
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
const weatherService = createWeatherService();
const dashboardStore = createDashboardStore(path.join(app.getPath('userData'), 'dashboard-config.json'));

function sendToDashboard(channel, payload) {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.webContents.send(channel, payload);
  }
}
const pingMonitor = createPingManager({
  onUpdate: (pingState) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send('ping-update', pingState);
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('ping-update', pingState);
    }
    sendToDashboard('ping-update', pingState);
  },
});
const windowsActions = createWindowsActions();
const windowsScreen = createWindowsScreenManager();
const wifiService = createWifiService();
let remoteServer = null;
const zabbixService = createZabbixService({
  onUpdate: (zState) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send('zabbix-update', zState);
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('zabbix-update', zState);
    }
    sendToDashboard('zabbix-update', zState);
  },
});
const controlOttService = createControlOttService({
  onUpdate: (ottState) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send('control-ott-update', ottState);
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('control-ott-update', ottState);
    }
    sendToDashboard('control-ott-update', ottState);
  },
});

let prevWilreaderAlarmKeys = new Set();
let wilreaderInitialized = false;
const wilreaderService = createWilreaderService({
  onUpdate: (wrState) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send('wilreader-update', wrState);
    }
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('wilreader-update', wrState);
    }
    sendToDashboard('wilreader-update', wrState);

    const nextKeys = new Set((wrState.alarms || []).map((a) => a.alarmKey));
    if (wilreaderInitialized && wrState.enabled && wrState.notifyEnabled !== false && Notification.isSupported()) {
      const newAlarms = (wrState.alarms || []).filter((a) => !prevWilreaderAlarmKeys.has(a.alarmKey));
      if (newAlarms.length > 0) {
        const first = newAlarms[0];
        const body =
          newAlarms.length === 1
            ? `${first.streamName}: ${first.reasons.join(', ')}`
            : `${newAlarms.length} nuevas alarmas (ej. ${first.streamName}: ${first.reasons.join(', ')})`;
        try {
          new Notification({ title: 'WilReader · Alarma de Señal', body }).show();
        } catch {}
      }
    }
    prevWilreaderAlarmKeys = nextKeys;
    wilreaderInitialized = true;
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
    sendToDashboard('gmail-update', gState);
  },
});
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
const EXECUTION_COOLDOWN = 500; // ms

const metricsCollector = createMetricsCollector();
metricsCollector.setNetMonitorEnabled(Boolean(loadConfig().netMonitorEnabled));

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
const buttonStates = new Map();
const HOLD_THRESHOLD = 500;
const DOUBLE_CLICK_DELAY = 300;
const GESTURE_THRESHOLD = 50;

// Modifier Flags (matching native/nova-handler.ps1)
const MODIFIERS = {
  COMMAND: 1048576, // Win key
  SHIFT: 131072,
  ALT: 524288,
  CONTROL: 262144,
};

// Windows pure modifier virtual-key codes (Shift, Ctrl, Alt, Win)
const SYSTEM_MODIFIER_KEYS = [16, 17, 18, 91, 92, 160, 161, 162, 163, 164, 165];

function loadConfig(forceReload = false) {
  if (cachedConfig && !forceReload) return cachedConfig;

  const defaults = {
    invertScroll: false,
    autoStart: false,
    showMenuBarMonitor: true,
    enableTendedero: true,
    batteryMode: 'menubar',
    reminders: [],
    wallpaper: sanitizeWallpaperConfig({}),
    floatingBar: {
      enabled: true,
      alwaysVisible: false,
      triggerKey: 'lwin',
      edgeHover: true,
      position: 'top',
      tendederoPosition: 'top',
      showStartButton: true,
      showFavorites: true,
      showOpenWindows: true,
      webShowFavorites: true,
      webShowOpenWindows: true,
      hoverAnimation: 'levitate',
      clickAnimation: 'fireworks',
      opacity: 0.82,
      accentColor: '#22d3ee',
      showMetrics: true,
      metrics: { net: true, cpu: true, ram: true, battery: true },
      showClock: true,
      clockStyle: 'modern-digital',
      hideWindowsTaskbar: false,
      favorites: [],
    },
  };

  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      cachedConfig = { ...defaults, ...parsed };
      cachedConfig.wallpaper = sanitizeWallpaperConfig(parsed.wallpaper);
      cachedConfig.floatingBar = {
        ...defaults.floatingBar,
        ...(parsed.floatingBar || {}),
        metrics: { ...defaults.floatingBar.metrics, ...(parsed.floatingBar?.metrics || {}) },
      };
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
    if (overwriteAssignments) {
      for (const key in current) {
        if (
          key.startsWith('mouse-') ||
          key.startsWith('key-') ||
          key.startsWith('copilot-button') ||
          key.startsWith('system-button')
        ) {
          delete current[key];
        }
      }
    }
    const updated = { ...current, ...config };
    fs.writeFileSync(configPath, JSON.stringify(updated, null, 2));
    cachedConfig = updated;
  } catch (e) {
    console.error('Error saving config:', e);
  }
}

function refreshTrayMenu() {}
function createTray() {}

function toggleAutoStart(enabled) {
  saveConfig({ autoStart: enabled });
  const args = [];
  if (!app.isPackaged) {
    args.push(app.getAppPath());
  }
  if (enabled) {
    args.push('--hidden');
  }
  app.setLoginItemSettings({
    openAtLogin: enabled,
    path: app.getPath('exe'),
    args,
  });
  refreshTrayMenu();
}

function toggleInvertScroll(enabled) {
  saveConfig({ invertScroll: enabled });
  sendNativeCommand({ cmd: 'set-invert-scroll', enabled: Boolean(enabled) });
  refreshTrayMenu();
}

function updateBarSettings(settings) {
  const patch = {};
  if (typeof settings.showMenuBarMonitor === 'boolean') {
    patch.showMenuBarMonitor = settings.showMenuBarMonitor;
  }
  if (typeof settings.enableTendedero === 'boolean') {
    patch.enableTendedero = settings.enableTendedero;
  }
  if (typeof settings.batteryMode === 'string') {
    patch.batteryMode = settings.batteryMode;
  }
  saveConfig(patch);
  const updated = loadConfig();
  if (typeof patch.showMenuBarMonitor === 'boolean') {
    const nextFb = { ...(updated.floatingBar || {}), showMetrics: patch.showMenuBarMonitor };
    saveConfig({ floatingBar: nextFb });
    if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
      floatingBarWindow.webContents.send('floating-bar-config', nextFb);
    }
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bar-settings-updated', {
      showMenuBarMonitor: updated.showMenuBarMonitor !== false,
      enableTendedero: updated.enableTendedero !== false,
      batteryMode: updated.batteryMode,
    });
  }
  refreshTrayMenu();
}

function loadAppPage(win, hash = '') {
  if (!win || win.isDestroyed()) return;
  const distPath = path.join(__dirname, 'dist', 'index.html');
  if (app.isPackaged) {
    win.loadFile(distPath, hash ? { hash } : undefined);
    return;
  }
  const url = hash ? `http://127.0.0.1:5173/#${hash}` : 'http://127.0.0.1:5173';
  win.webContents.once('did-fail-load', () => {
    if (!win.isDestroyed() && fs.existsSync(distPath)) {
      win.loadFile(distPath, hash ? { hash } : undefined);
    }
  });
  win.loadURL(url);
}

function createWindow(showOnReady = false) {
  if (mainWindow) {
    if (showOnReady) {
      mainWindow.show();
      mainWindow.focus();
    }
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
    icon: path.join(__dirname, 'mousefix.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    if (level >= 2) {
      console.error(`[Renderer ${level}] ${message} (${sourceId}:${line})`);
    }
  });

  loadAppPage(mainWindow);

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

function sendNativeCommand(payload) {
  if (!nativeHelper || nativeHelper.killed || !nativeHelper.stdin || nativeHelper.stdin.destroyed) {
    return;
  }
  try {
    nativeHelper.stdin.write(`${JSON.stringify(payload)}\n`);
  } catch (e) {
    console.error('Error writing to nova-handler stdin:', e);
  }
}

function executeAction(action) {
  if (!action) return;

  const now = Date.now();
  if (now - lastExecutionTime < EXECUTION_COOLDOWN) {
    return;
  }
  lastExecutionTime = now;

  switch (action.type) {
    case 'open-app':
      if (action.value) {
        shell.openPath(action.value);
      }
      break;
    case 'shortcut':
      if (action.keyCode) {
        sendNativeCommand({
          cmd: 'send-key',
          keyCode: action.keyCode,
          modifiers: action.modifiers || [],
        });
      }
      break;
    case 'browser-back':
      sendNativeCommand({ cmd: 'send-key', keyCode: 0x25, modifiers: ['alt'] });
      break;
    case 'browser-forward':
      sendNativeCommand({ cmd: 'send-key', keyCode: 0x27, modifiers: ['alt'] });
      break;
    case 'close-window':
      sendNativeCommand({ cmd: 'send-key', keyCode: 0x57, modifiers: ['ctrl'] });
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

function handleSystemAction(value) {
  const map = {
    'mission-control': () => sendNativeCommand({ cmd: 'system-action', action: 'task-view' }),
    desktop: () => sendNativeCommand({ cmd: 'system-action', action: 'show-desktop' }),
    spotlight: () => sendNativeCommand({ cmd: 'system-action', action: 'search' }),
    screenshot: () => sendNativeCommand({ cmd: 'system-action', action: 'screenshot' }),
    mute: () => sendNativeCommand({ cmd: 'system-action', action: 'volume-mute' }),
    'vol-up': () => sendNativeCommand({ cmd: 'system-action', action: 'volume-up' }),
    'vol-down': () => sendNativeCommand({ cmd: 'system-action', action: 'volume-down' }),
    copy: () => sendNativeCommand({ cmd: 'send-key', keyCode: 0x43, modifiers: ['ctrl'] }),
    paste: () => sendNativeCommand({ cmd: 'send-key', keyCode: 0x56, modifiers: ['ctrl'] }),
    'app-switcher': () => sendNativeCommand({ cmd: 'send-key', keyCode: 0x09, modifiers: ['alt'] }),
    'apps-folder': () => {
      const programsDir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
      shell.openPath(programsDir);
    },
  };
  if (map[value]) map[value]();
}

function handleInteraction(buttonId, eventType, flags, x, y, isRepeat = false) {
  const now = Date.now();
  if (isRepeat) return;

  const normalizedType = eventType.replace('key-', 'mouse-');
  let state = buttonStates.get(buttonId) || {
    lastDown: 0,
    lastUp: 0,
    clickCount: 0,
    timer: null,
    startX: 0,
    startY: 0,
    isDragging: false,
  };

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

    const config = loadConfig();
    let action = config[`${buttonId}:single`] || config[buttonId];
    if (buttonId === 'copilot-button') {
      action = action || config['copilot-button:single'] || config['copilot-button'];
    }

    if (action && action.type === 'open-app') {
      executeAction(action);
      state.clickCount = 0;
      if (state.timer) clearTimeout(state.timer);
    }
  } else if (eventType === 'mouse-drag') {
    if (!state.startX) return;
    const dx = x - state.startX;
    const dy = y - state.startY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist > GESTURE_THRESHOLD) {
      state.isDragging = true;
      if (state.timer) clearTimeout(state.timer);
    }
  } else if (normalizedType === 'mouse-up') {
    if (state.timer) clearTimeout(state.timer);

    if (state.isDragging) {
      const dx = x - state.startX;
      const dy = y - state.startY;
      const direction =
        Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';

      findAndExecuteAction(buttonId, `gest-${direction}`, flags);
      state.isDragging = false;
      state.clickCount = 0;
    } else {
      const duration = now - state.lastDown;
      if (duration < HOLD_THRESHOLD) {
        state.clickCount++;
        if (state.clickCount === 2) {
          findAndExecuteAction(buttonId, 'double', flags);
          state.clickCount = 0;
        } else {
          state.timer = setTimeout(() => {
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
  const activeModifiers = [];
  if (flags & MODIFIERS.COMMAND) activeModifiers.push('cmd');
  if (flags & MODIFIERS.SHIFT) activeModifiers.push('shift');
  if (flags & MODIFIERS.ALT) activeModifiers.push('alt');
  if (flags & MODIFIERS.CONTROL) activeModifiers.push('ctrl');

  const modifierString = activeModifiers.sort().join('+');
  let matchKey = `${buttonId}:${interactionType}:${modifierString}`;
  if (config[matchKey]) {
    executeAction(config[matchKey]);
    return;
  }

  matchKey = `${buttonId}:${interactionType}`;
  if (config[matchKey]) {
    executeAction(config[matchKey]);
    return;
  }

  if (interactionType === 'single' && config[buttonId]) {
    executeAction(config[buttonId]);
  }
}

function startNativeHelper() {
  if (nativeHelper && !nativeHelper.killed) {
    sendNativeCommand({ cmd: 'exit' });
    nativeHelper.kill();
  }

  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, 'nova-handler.ps1')
    : path.join(__dirname, 'native', 'nova-handler.ps1');

  if (!fs.existsSync(helperPath)) {
    console.error('Helper no encontrado en:', helperPath);
    return;
  }

  const config = loadConfig();
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helperPath];
  if (config.invertScroll) args.push('-InvertScroll');

  nativeHelper = spawn('powershell.exe', args, { windowsHide: true });

  nativeHelper.stdout.on('data', (data) => {
    nativeStdoutBuffer += data.toString();
    const lines = nativeStdoutBuffer.split(/\r?\n/);
    nativeStdoutBuffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('{')) continue;
      try {
        const event = JSON.parse(line);
        if (event.type === 'ready' || event.type === 'pong') {
          if (wallpaperWindow && !wallpaperWindow.isDestroyed()) {
            attachWallpaperWindow();
          }
          const fb = loadConfig().floatingBar || {};
          sendNativeCommand({
            cmd: 'set-mask-win-key',
            enabled: Boolean(fb.enabled && !fb.alwaysVisible && (fb.triggerKey || 'lwin') === 'lwin'),
          });
          if (fb.hideWindowsTaskbar) {
            sendNativeCommand({ cmd: 'set-taskbar-visible', enabled: false });
          }
          sendNativeCommand({ cmd: 'list-windows' });
          continue;
        }
        if (event.type === 'open-windows') {
          const rawWins = Array.isArray(event.windows) ? event.windows : [];
          Promise.all(
            rawWins.map(async (w) => ({
              ...w,
              icon: w.exe ? await getCachedFileIcon(w.exe) : '',
            }))
          ).then((enriched) => {
            openWindowsCache = enriched;
            if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
              floatingBarWindow.webContents.send('open-windows-update', openWindowsCache);
            }
          });
          continue;
        }
        if (event.type === 'ptp-edge') {
          if (event.side === 'left') {
            const delta = event.dir === 'up' ? 6 : -6;
            const script = `$b = (Get-CimInstance -Namespace root\\WMI -ClassName WmiMonitorBrightness).CurrentBrightness; $n = [Math]::Max(5, [Math]::Min(100, [int]$b + (${delta}))); (Get-CimInstance -Namespace root\\WMI -ClassName WmiMonitorBrightnessMethods) | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{Timeout=1; Brightness=$n} | Out-Null`;
            spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
          }
          continue;
        }
        if (event.type === 'edge-hover') {
          const fb = loadConfig().floatingBar || {};
          if (fb.enabled && !fb.alwaysVisible && fb.edgeHover !== false) {
            if (event.edge === (fb.position || 'top')) {
              if (floatingBarHideTimer) clearTimeout(floatingBarHideTimer);
              if (edgeHoverShowTimer) clearTimeout(edgeHoverShowTimer);
              edgeHoverShowTimer = setTimeout(() => {
                edgeHoverShowTimer = null;
                showFloatingBarWindow();
              }, 180);
            } else {
              if (edgeHoverShowTimer) {
                clearTimeout(edgeHoverShowTimer);
                edgeHoverShowTimer = null;
              }
              if (event.edge === '' && floatingBarWindow && !floatingBarWindow.isDestroyed() && floatingBarWindow.isVisible()) {
                if (floatingBarHideTimer) clearTimeout(floatingBarHideTimer);
                floatingBarHideTimer = setTimeout(() => {
                  if (floatingBarWindow && !floatingBarWindow.isDestroyed() && !floatingBarWindow.isFocused()) {
                    floatingBarWindow.hide();
                  }
                }, 1400);
              }
            }
          }
          continue;
        }

        // Trigger key for Floating Bar (hold to show, release to hide)
        if (event.type === 'key-down' || event.type === 'key-up') {
          const fb = loadConfig().floatingBar || {};
          if (fb.enabled && !fb.alwaysVisible && isFloatingBarTrigger(event, fb.triggerKey)) {
            const isWinKey = event.keyCode === 91 || event.keyCode === 92;
            if (event.type === 'key-down') {
              isTriggerKeyHeld = true;
              if (isWinKey) {
                if (!winTriggerHoldTimer) {
                  winTriggerHoldTimer = setTimeout(() => {
                    winTriggerHoldTimer = null;
                    showFloatingBarWindow();
                  }, 240);
                }
              } else {
                showFloatingBarWindow();
              }
            } else {
              isTriggerKeyHeld = false;
              if (winTriggerHoldTimer) {
                clearTimeout(winTriggerHoldTimer);
                winTriggerHoldTimer = null;
              }
              if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
                floatingBarWindow.hide();
              }
            }
          }
        }

        let buttonId;
        if (typeof event.button === 'number') {
          buttonId = `mouse-${event.button}`;
        } else if (typeof event.keyCode === 'number') {
          buttonId = `key-${event.keyCode}`;
        } else {
          continue;
        }

        // Windows Copilot key: VK_F23 (134) with Win+Shift
        const isCopilot = event.type === 'key-down' && event.keyCode === 134 && (event.flags & MODIFIERS.SHIFT);
        if (isCopilot) {
          buttonId = 'copilot-button';
        }

        const isModifierKey = SYSTEM_MODIFIER_KEYS.includes(event.keyCode);
        const cfgNow = loadConfig();
        const hasModifierBinding = Object.keys(cfgNow).some(
          (k) => k === buttonId || k.startsWith(`${buttonId}:`)
        );
        if (
          buttonId !== 'copilot-button' &&
          event.button === undefined &&
          isModifierKey &&
          !hasModifierBinding &&
          event.type === 'key-down'
        ) {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('native-event', { ...event, buttonId });
          }
          continue;
        }

        const mappedType =
          event.type === 'mouse-move'
            ? 'mouse-drag'
            : event.type === 'button-down'
            ? 'mouse-down'
            : event.type === 'button-up'
            ? 'mouse-up'
            : event.type;
        if (event.type === 'mouse-move') {
          for (const [activeId, st] of buttonStates.entries()) {
            if (st.lastDown > st.lastUp) {
              handleInteraction(activeId, 'mouse-drag', event.flags, event.x, event.y, false);
            }
          }
        } else {
          handleInteraction(buttonId, mappedType, event.flags, event.x, event.y, event.isRepeat);
        }

        if (mainWindow && !mainWindow.isDestroyed() && event.type !== 'mouse-move') {
          mainWindow.webContents.send('native-event', { ...event, buttonId });
        }
      } catch (e) {}
    }
  });

  nativeHelper.stderr.on('data', (errData) => {
    console.error('[nova-handler stderr]', errData.toString());
  });
}

function createPopoverWindow() {
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    return popoverWindow;
  }

  popoverWindow = new BrowserWindow({
    width: 396,
    height: 500,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });

  popoverWindow.setAlwaysOnTop(true, 'screen-saver');

  popoverWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    if (level >= 2) {
      console.error(`[Popover ${level}] ${message} (${sourceId}:${line})`);
    }
  });

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    if (level >= 2) {
      console.error(`[Renderer ${level}] ${message} (${sourceId}:${line})`);
    }
  });

  loadAppPage(popoverWindow, '/popover');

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

function togglePopover({ tab = 'cpu' } = {}) {
  const win = createPopoverWindow();
  const validTab = ['cpu', 'ram', 'net', 'battery', 'zabbix', 'tv', 'gmail'].includes(tab) ? tab : 'cpu';

  if (win.isVisible() && activePopoverTab === validTab) {
    win.hide();
    return;
  }

  if (!win.isVisible() && Date.now() - lastPopoverBlurTime < 180 && activePopoverTab === validTab) {
    return;
  }

  const [winWidth, winHeight] = win.getSize();
  const cursor = screen.getCursorScreenPoint();
  const targetDisplay = screen.getDisplayNearestPoint(cursor);
  const wa = targetDisplay.workArea;
  const pos = (loadConfig().floatingBar || {}).position || 'top';

  let winX = Math.round(wa.x + (wa.width - winWidth) / 2);
  let winY = wa.y + 92;
  if (pos === 'bottom') {
    winY = Math.max(wa.y + 8, wa.y + wa.height - winHeight - 92);
  } else if (pos === 'left') {
    winX = wa.x + 100;
    winY = Math.round(wa.y + (wa.height - winHeight) / 2);
  } else if (pos === 'right') {
    winX = Math.max(wa.x + 8, wa.x + wa.width - winWidth - 100);
    winY = Math.round(wa.y + (wa.height - winHeight) / 2);
  }

  activePopoverTab = validTab;
  win.setPosition(winX, winY, false);
  const sendTabAndMetrics = () => {
    if (win.isDestroyed()) return;
    win.webContents.send('popover-tab', validTab);
    if (latestMetrics) {
      win.webContents.send('metrics-update', { latest: latestMetrics, history: networkHistory });
    }
  };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', sendTabAndMetrics);
  } else {
    sendTabAndMetrics();
  }
  win.setAlwaysOnTop(true, 'screen-saver');
  win.show();
  win.focus();
}

function startMetricsLoop() {
  if (metricsTimer) clearInterval(metricsTimer);
  const tick = async () => {
    const barVisible = floatingBarWindow && !floatingBarWindow.isDestroyed() && floatingBarWindow.isVisible();
    const popVisible = popoverWindow && !popoverWindow.isDestroyed() && popoverWindow.isVisible();
    const dashVisible = dashboardWindow && !dashboardWindow.isDestroyed() && dashboardWindow.isVisible();
    const webRunning = Boolean(remoteServer && remoteServer.getStatus && remoteServer.getStatus().running);
    if (!barVisible && !popVisible && !dashVisible && !webRunning) return;
    try {
      const m = await metricsCollector.collect();
      latestMetrics = m;
      networkHistory.push({
        ts: Date.now(),
        downBps: m.downBps || 0,
        upBps: m.upBps || 0,
      });
      if (networkHistory.length > MAX_NET_HISTORY) {
        networkHistory.shift();
      }

      if (popVisible) {
        popoverWindow.webContents.send('metrics-update', {
          latest: latestMetrics,
          history: networkHistory,
        });
      }
      if (barVisible) {
        floatingBarWindow.webContents.send('metrics-update', {
          latest: latestMetrics,
          history: networkHistory,
        });
      }
      if (dashVisible) {
        dashboardWindow.webContents.send('metrics-update', {
          latest: latestMetrics,
          history: networkHistory,
        });
      }
    } catch {}
  };
  tick();
  metricsTimer = setInterval(tick, 2000);
}

// ─── WebView / Electron Video Wallpaper (WorkerW) ─────────────────────────────
function emitWallpaperStatus(next) {
  wallpaperStatus = next;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('wallpaper-status', wallpaperStatus);
  }
}

function attachWallpaperWindow() {
  if (!wallpaperWindow || wallpaperWindow.isDestroyed()) return;
  try {
    const buf = wallpaperWindow.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
    sendNativeCommand({ cmd: 'attach-wallpaper', hwnd });
  } catch (e) {
    console.error('Error attaching wallpaper HWND:', e);
  }
}

function stopWallpaperWindow() {
  if (wallpaperWindow && !wallpaperWindow.isDestroyed()) {
    try {
      const buf = wallpaperWindow.getNativeWindowHandle();
      const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
      sendNativeCommand({ cmd: 'detach-wallpaper', hwnd });
    } catch {}
    wallpaperWindow.destroy();
  }
  wallpaperWindow = null;
  emitWallpaperStatus({ status: 'stopped', reason: 'manual', message: '' });
}

function applyWallpaperFromConfig() {
  const wp = sanitizeWallpaperConfig(loadConfig().wallpaper);
  if (!wp.enabled || !wp.videoPath) {
    stopWallpaperWindow();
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

  const primary = screen.getPrimaryDisplay().bounds;
  if (!wallpaperWindow || wallpaperWindow.isDestroyed()) {
    wallpaperWindow = new BrowserWindow({
      x: primary.x,
      y: primary.y,
      width: primary.width,
      height: primary.height,
      frame: false,
      transparent: false,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      movable: false,
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: false,
      },
    });
    wallpaperWindow.setIgnoreMouseEvents(true);
    wallpaperWindow.once('ready-to-show', () => {
      if (!wallpaperWindow || wallpaperWindow.isDestroyed()) return;
      wallpaperWindow.showInactive();
      attachWallpaperWindow();
      emitWallpaperStatus({ status: 'playing', reason: 'playing', message: '' });
    });
  }

  const htmlPath = path.join(__dirname, 'wallpaper.html');
  wallpaperWindow.loadFile(htmlPath, {
    query: { video: wp.videoPath, gravity: wp.gravity || 'cover' },
  });
}

function isFloatingBarTrigger(event, triggerKey) {
  // Always honor hardware Fn key if the keyboard exposes VK 255 (0xFF)
  if (event.keyCode === 255) return true;
  switch (triggerKey || 'lwin') {
    case 'lwin':
      return event.keyCode === 91 || event.keyCode === 92;
    case 'ralt':
      return event.keyCode === 165;
    case 'rctrl':
      return event.keyCode === 163;
    case 'fn':
      return event.keyCode === 255;
    case 'ctrl-space':
      return event.keyCode === 32 && (event.flags & MODIFIERS.CONTROL);
    default:
      return event.keyCode === 91 || event.keyCode === 92;
  }
}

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

// ─── Floating macOS-Style Bar ─────────────────────────────────────────────────
function getFloatingBarBounds(position = 'top') {
  const wa = screen.getPrimaryDisplay().workArea;
  const hWidth = Math.max(640, Math.round(wa.width * 0.94));
  const vHeight = Math.max(480, Math.round(wa.height * 0.9));
  return getEdgeBounds(position, { width: hWidth, height: 74 }, { width: 82, height: vHeight });
}

function createFloatingBarWindow() {
  if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
    return floatingBarWindow;
  }

  const fb = loadConfig().floatingBar || {};
  const b = getFloatingBarBounds(fb.position || 'top');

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
  const b = getFloatingBarBounds(fb.position || 'top');
  floatingBarWindow.setBounds(b, false);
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
    if (isBarContextMenuOpen) {
      awayCount = 0;
      return;
    }
    if (isCursorNearBarOrEdge(fb)) {
      awayCount = 0;
    } else {
      awayCount++;
      // Hide after ~450ms (3 ticks * 150ms) once cursor has left the bar & edge
      if (awayCount >= 3) {
        clearInterval(barAutoHideCheckTimer);
        barAutoHideCheckTimer = null;
        floatingBarWindow.hide();
        if (tooltipWindow && !tooltipWindow.isDestroyed() && tooltipWindow.isVisible()) {
          tooltipWindow.hide();
        }
        if (previewWindow && !previewWindow.isDestroyed() && previewWindow.isVisible()) {
          previewRequestSeq += 1;
          previewWindow.hide();
        }
      }
    }
  }, 150);
}

function showFloatingBarWindow() {
  const win = createFloatingBarWindow();
  positionFloatingBarWindow();
  sendNativeCommand({ cmd: 'list-windows' });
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

function startWindowsPolling() {
  if (windowsPollTimer) clearInterval(windowsPollTimer);
  windowsPollTimer = setInterval(() => {
    if (floatingBarWindow && !floatingBarWindow.isDestroyed() && floatingBarWindow.isVisible()) {
      sendNativeCommand({ cmd: 'list-windows' });
    }
  }, 3500);
}

// ─── Tendedero (Clipboard Image + Text Captures) ─────────────────────────────
function getTendederoBounds() {
  const fb = loadConfig().floatingBar || {};
  const pos = fb.tendederoPosition || 'top';
  const b = getEdgeBounds(pos, { width: 650, height: 350 }, { width: 420, height: 520 });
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

function positionTendederoWindow() {
  if (!tendederoWindow || tendederoWindow.isDestroyed()) return;
  tendederoWindow.setBounds(getTendederoBounds(), false);
}

function createTendederoWindow() {
  if (tendederoWindow && !tendederoWindow.isDestroyed()) {
    return tendederoWindow;
  }

  const fb = loadConfig().floatingBar || {};
  const pos = fb.tendederoPosition || 'top';
  const b = getTendederoBounds();

  tendederoWindow = new BrowserWindow({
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

  tendederoWindow.setAlwaysOnTop(true, 'floating');
  tendederoWindow.loadFile(path.join(__dirname, 'tendedero.html'), { query: { pos } });
  tendederoWindow.on('closed', () => {
    tendederoWindow = null;
  });
  return tendederoWindow;
}

function showTendederoWindow({ autoHideMs = 0 } = {}) {
  if (tendederoAutoHideTimer) {
    clearTimeout(tendederoAutoHideTimer);
    tendederoAutoHideTimer = null;
  }
  const win = createTendederoWindow();
  win.webContents.send('tendedero-updated', tendederoStore.listCaptures());
  if (!win.isVisible()) {
    win.showInactive();
  }
  layoutTendederoAndBolsa();
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  if (autoHideMs > 0) {
    tendederoAutoHideTimer = setTimeout(() => {
      tendederoAutoHideTimer = null;
      if (tendederoWindow && !tendederoWindow.isDestroyed() && tendederoWindow.isVisible()) {
        tendederoWindow.hide();
        layoutTendederoAndBolsa();
      }
    }, autoHideMs);
  }
}

function emitTendederoUpdate() {
  if (tendederoWindow && !tendederoWindow.isDestroyed()) {
    tendederoWindow.webContents.send('tendedero-updated', tendederoStore.listCaptures());
  }
  if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
    floatingBarWindow.webContents.send('tendedero-updated', tendederoStore.listCaptures());
  }
  sendToDashboard('tendedero-updated', tendederoStore.listCaptures());
}

function startTendederoWatcher() {
  if (tendederoTimer) clearInterval(tendederoTimer);
  try {
    const initialImg = clipboard.readImage();
    if (initialImg && !initialImg.isEmpty()) tendederoStore.addImageBuffer(initialImg.toPNG());
    const initialTxt = clipboard.readText();
    if (initialTxt && initialTxt.trim()) tendederoStore.addText(initialTxt);
  } catch {}

  tendederoTimer = setInterval(() => {
    if (loadConfig().enableTendedero === false) return;
    try {
      const formats = clipboard.availableFormats();
      if (!formats || formats.length === 0) return;
      const hasImage = formats.some((f) => f.startsWith('image/'));
      if (hasImage) {
        const img = clipboard.readImage();
        if (img && !img.isEmpty()) {
          const res = tendederoStore.addImageBuffer(img.toPNG());
          if (res.added) {
            showTendederoWindow({ autoHideMs: 5000 });
            emitTendederoUpdate();
            return;
          }
        }
      }
      if (formats.some((f) => f.startsWith('text/'))) {
        const txt = clipboard.readText();
        if (txt && txt.trim()) {
          const resTxt = tendederoStore.addText(txt);
          if (resTxt.added) {
            showTendederoWindow({ autoHideMs: 5000 });
            emitTendederoUpdate();
          }
        }
      }
    } catch {}
  }, 2500);
}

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

function layoutTendederoAndBolsa() {
  const tendVisible = Boolean(tendederoWindow && !tendederoWindow.isDestroyed() && tendederoWindow.isVisible());
  const bolsaVisible = Boolean(bolsaWindow && !bolsaWindow.isDestroyed() && bolsaWindow.isVisible());
  if (!tendVisible && !bolsaVisible) return;

  const tendB = getTendederoBounds();
  const bolsaB = getBolsaBounds();

  if (tendVisible && !bolsaVisible) {
    tendederoWindow.setBounds(tendB, false);
    return;
  }
  if (!tendVisible && bolsaVisible) {
    bolsaWindow.setBounds(bolsaB, false);
    return;
  }

  // Both visible: place side-by-side (or stacked if screen is too narrow) so they never overlap
  const fb = loadConfig().floatingBar || {};
  const pos = fb.tendederoPosition || 'top';
  const wa = screen.getPrimaryDisplay().workArea;
  const gap = 12;

  if (pos === 'left') {
    const bx = Math.min(wa.x + wa.width - bolsaB.width - 10, tendB.x + tendB.width + gap);
    tendederoWindow.setBounds(tendB, false);
    bolsaWindow.setBounds({ ...bolsaB, x: bx }, false);
    return;
  }
  if (pos === 'right') {
    const bx = Math.max(wa.x + 10, tendB.x - bolsaB.width - gap);
    tendederoWindow.setBounds(tendB, false);
    bolsaWindow.setBounds({ ...bolsaB, x: bx }, false);
    return;
  }

  const combinedW = tendB.width + gap + bolsaB.width;
  if (wa.width >= combinedW + 20) {
    const startX = Math.round(wa.x + (wa.width - combinedW) / 2);
    tendederoWindow.setBounds({ ...tendB, x: startX }, false);
    bolsaWindow.setBounds({ ...bolsaB, x: startX + tendB.width + gap, y: tendB.y }, false);
  } else {
    const nextY = pos === 'bottom'
      ? Math.max(wa.y + 10, tendB.y - bolsaB.height - gap)
      : Math.min(wa.y + wa.height - bolsaB.height - 10, tendB.y + 150 + gap);
    tendederoWindow.setBounds(tendB, false);
    bolsaWindow.setBounds({ ...bolsaB, y: nextY }, false);
  }
}

function showBolsaWindow() {
  const win = createBolsaWindow();
  bolsaLan.discoverNow();
  emitBolsaUpdate();
  if (!win.isVisible()) {
    win.show();
  }
  layoutTendederoAndBolsa();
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
  sendToDashboard('bolsa-updated', items);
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

// ─── App Lifecycle ────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  const hasHiddenFlag = process.argv.includes('--hidden');
  createWindow(!hasHiddenFlag);
  createPopoverWindow();
  createTendederoWindow();
  createFloatingBarWindow();
  startNativeHelper();
  startMetricsLoop();
  startTendederoWatcher();
  startWindowsPolling();
  startReminderLoop();
  applyWallpaperFromConfig();
  initRemoteServer();
  initZabbixService();
  initControlOttService();
  initWilreaderService();
  initGmailService();
  bolsaLan.start().catch(() => {});

  // Allow self-signed TLS for Control OTT subresources (<img src="/api/screenshot">) when allowInsecureTls is enabled
  try {
    session.defaultSession.setCertificateVerifyProc((request, callback) => {
      try {
        const cfg = loadConfig().controlOtt || {};
        const allow = cfg.allowInsecureTls !== false;
        const ottUrl = cfg.url || DEFAULT_CONTROL_OTT_URL;
        if (allow && ottUrl) {
          const ottHost = new URL(ottUrl.startsWith('http') ? ottUrl : `https://${ottUrl}`).hostname;
          if (request.hostname === ottHost) {
            callback(0);
            return;
          }
        }
      } catch {}
      callback(-3); // use Chromium default verification
    });
  } catch {}
});

app.on('activate', () => {
  if (!mainWindow) createWindow(true);
  else mainWindow.show();
});

app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
  try {
    const cfg = loadConfig().controlOtt || {};
    const allow = cfg.allowInsecureTls !== false;
    const ottUrl = cfg.url || DEFAULT_CONTROL_OTT_URL;
    if (allow && ottUrl) {
      const ottHost = new URL(ottUrl.startsWith('http') ? ottUrl : `https://${ottUrl}`).hostname;
      const reqHost = new URL(url).hostname;
      if (reqHost === ottHost) {
        event.preventDefault();
        callback(true);
        return;
      }
    }
  } catch {}
  callback(false);
});

app.on('login', (event, webContents, details, authInfo, callback) => {
  try {
    const cfg = loadConfig().controlOtt;
    if (cfg?.playmeUser && cfg?.playmePass) {
      event.preventDefault();
      callback(cfg.playmeUser, cfg.playmePass);
      return;
    }
  } catch {}
});

app.on('before-quit', () => {
  app.isQuiting = true;
  pingMonitor.stopAll();
  if (remoteServer) remoteServer.stop().catch(() => {});
  windowsScreen.stop();
  zabbixService.stopPolling();
  controlOttService.stopPolling();
  wilreaderService.stopPolling();
  gmailService.stopPolling();
  sendNativeCommand({ cmd: 'set-taskbar-visible', enabled: true });
  if (metricsTimer) clearInterval(metricsTimer);
  if (tendederoTimer) clearInterval(tendederoTimer);
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    popoverWindow.destroy();
    popoverWindow = null;
  }
  if (tendederoWindow && !tendederoWindow.isDestroyed()) {
    tendederoWindow.destroy();
    tendederoWindow = null;
  }
  if (bolsaWindow && !bolsaWindow.isDestroyed()) {
    bolsaWindow.destroy();
    bolsaWindow = null;
  }
  if (bolsaNotifyWindow && !bolsaNotifyWindow.isDestroyed()) {
    bolsaNotifyWindow.destroy();
    bolsaNotifyWindow = null;
  }
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.destroy();
    dashboardWindow = null;
  }
  bolsaLan.stop().catch(() => {});
  stopWallpaperWindow();
  if (nativeHelper && !nativeHelper.killed) {
    sendNativeCommand({ cmd: 'exit' });
    setTimeout(() => {
      if (nativeHelper && !nativeHelper.killed) nativeHelper.kill();
    }, 250);
  }
});

app.on('window-all-closed', () => {
  // Keep running in Windows System Tray unless explicitly quitting
});

// ─── IPC Handlers ─────────────────────────────────────────────────────────────
ipcMain.handle('get-app-status', () => {
  const config = loadConfig();
  return {
    platform: 'win32',
    version: app.getVersion(),
    appName: APP_NAME,
    isTrusted: true,
    invertScroll: config.invertScroll,
    autoStart: config.autoStart,
    showMenuBarMonitor: config.showMenuBarMonitor !== false,
    enableTendedero: config.enableTendedero !== false,
    batteryMode: config.batteryMode || 'menubar',
    config,
    buttonConfig: config,
    wallpaper: sanitizeWallpaperConfig(config.wallpaper),
    wallpaperStatus,
    floatingBar: config.floatingBar,
  };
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
  updateBarSettings(settings || {});
  const updated = loadConfig();
  return {
    success: true,
    showMenuBarMonitor: updated.showMenuBarMonitor !== false,
    enableTendedero: updated.enableTendedero !== false,
    batteryMode: updated.batteryMode,
  };
});

ipcMain.handle('get-system-metrics', () => ({
  latest: latestMetrics,
  history: networkHistory,
}));

ipcMain.handle('get-processes', async (event, { sortBy = 'cpu', limit = 25 } = {}) => {
  try {
    const selfPids = [process.pid, nativeHelper?.pid].filter(Boolean);
    const processes = await getTopProcesses(sortBy, limit, { selfPids });
    return { ok: true, processes };
  } catch (err) {
    return { ok: false, error: err.message || 'No se pudieron obtener los procesos.' };
  }
});

ipcMain.handle('kill-process', async (event, { pid, signal = 'SIGTERM' } = {}) => {
  const selfPids = [process.pid, nativeHelper?.pid].filter(Boolean);
  return killProcessSafe(pid, signal, { selfPids });
});

ipcMain.on('hide-popover', () => {
  if (popoverWindow && !popoverWindow.isDestroyed() && popoverWindow.isVisible()) {
    popoverWindow.hide();
  }
});

ipcMain.handle('get-wallpaper-state', () => {
  const wp = sanitizeWallpaperConfig(loadConfig().wallpaper);
  return { config: wp, status: wallpaperStatus };
});

ipcMain.handle('select-local-wallpaper', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Elegir video de fondo de pantalla',
    properties: ['openFile'],
    filters: [{ name: 'Videos compatibles', extensions: ['mp4', 'mov', 'm4v', 'webm'] }],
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
  applyWallpaperFromConfig();
  return { config: next, status: wallpaperStatus };
});

ipcMain.handle('get-wallpaper-catalog', () => getCatalogWithStatus(wallpapersDir));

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
    stopWallpaperWindow();
  }
  const res = deleteCatalogItem(id, wallpapersDir);
  return {
    ...res,
    catalog: getCatalogWithStatus(wallpapersDir),
    config: sanitizeWallpaperConfig(loadConfig().wallpaper),
    status: wallpaperStatus,
  };
});

function scanStartMenuShortcuts(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanStartMenuShortcuts(fullPath, out);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.lnk')) {
        out.push({
          name: path.basename(entry.name, '.lnk'),
          path: fullPath,
        });
      }
    }
  } catch {}
  return out;
}

ipcMain.handle('list-apps', async () => {
  const dirs = [
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
  const seen = new Map();
  for (const d of dirs) {
    for (const item of scanStartMenuShortcuts(d)) {
      if (!seen.has(item.name)) seen.set(item.name, item);
    }
  }
  try {
    const stdout = await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-Command', 'Get-StartApps | ConvertTo-Json -Compress'],
        { timeout: 6000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
        (err, out) => resolve(err ? '' : String(out || ''))
      );
    });
    if (stdout.trim()) {
      const parsed = JSON.parse(stdout);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const app of list) {
        const name = String(app?.Name || '').trim();
        const appId = String(app?.AppID || '').trim();
        if (!name || !appId) continue;
        if (!seen.has(name)) {
          seen.set(name, { name, path: `shell:AppsFolder\\${appId}` });
        }
      }
    }
  } catch {}
  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
});

ipcMain.on('close-window', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
});

ipcMain.handle('tendedero-get-captures', () => tendederoStore.listCaptures());

ipcMain.handle('tendedero-copy-capture', (event, id) => {
  const cap = tendederoStore.listCaptures().find((c) => c.id === id);
  if (!cap) return { ok: false };
  if (cap.kind === 'text') {
    clipboard.writeText(cap.text || '');
    return { ok: true };
  }
  if (!cap.filePath || !fs.existsSync(cap.filePath)) return { ok: false };
  const img = nativeImage.createFromPath(cap.filePath);
  clipboard.writeImage(img);
  return { ok: true };
});

ipcMain.handle('tendedero-delete-capture', (event, id) => {
  const ok = tendederoStore.deleteCapture(id);
  emitTendederoUpdate();
  return { ok };
});

ipcMain.handle('tendedero-clear-all', () => {
  tendederoStore.clearAll();
  emitTendederoUpdate();
  return { ok: true };
});

ipcMain.on('tendedero-hide', () => {
  if (tendederoAutoHideTimer) {
    clearTimeout(tendederoAutoHideTimer);
    tendederoAutoHideTimer = null;
  }
  if (tendederoWindow && !tendederoWindow.isDestroyed()) {
    tendederoWindow.hide();
    layoutTendederoAndBolsa();
  }
});

ipcMain.on('tendedero-set-drag-id', (event, id) => {
  draggedTendederoId = id || null;
});

// ─── Bolsa IPCs ───────────────────────────────────────────────────────────────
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
  const cap = tendederoStore.listCaptures().find((c) => c.id === captureId);
  if (!cap) return { ok: false, reason: 'NOT_FOUND' };
  const res = bolsaStore.addTendederoItem(cap);
  if (res.added) emitBolsaUpdate();
  return { ok: res.added, reason: res.reason, items: bolsaStore.listItems() };
});

ipcMain.handle('bolsa-drop-tendedero', (event, captureId) => {
  const targetId = captureId || draggedTendederoId;
  draggedTendederoId = null;
  if (!targetId) return { ok: false, reason: 'NO_ID', items: bolsaStore.listItems() };
  const cap = tendederoStore.listCaptures().find((c) => c.id === targetId);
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
    // Purge expired folders in background without blocking the UI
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
    layoutTendederoAndBolsa();
  }
});

// ─── Floating Bar IPCs ────────────────────────────────────────────────────────
ipcMain.handle('floating-bar-get-state', async () => {
  const cfg = loadConfig().floatingBar || {};
  const favorites = await Promise.all(
    (cfg.favorites || []).map(async (f) => {
      const resolvedIcon = f.path ? await getCachedFileIcon(f.path) : '';
      return {
        ...f,
        icon: resolvedIcon || f.icon || '',
      };
    })
  );
  return {
    config: { ...cfg, favorites },
    openWindows: openWindowsCache,
    tendederoCount: tendederoStore.listCaptures().length,
    bolsaCount: bolsaStore.listItems().length,
  };
});

ipcMain.handle('floating-bar-set-config', async (event, partial = {}) => {
  const current = loadConfig().floatingBar || {};
  const merged = { ...current, ...(partial || {}) };
  if (Array.isArray(merged.favorites)) {
    merged.favorites = await Promise.all(
      merged.favorites.map(async (f) => {
        const resolvedIcon = f.path ? await getCachedFileIcon(f.path) : '';
        return {
          ...f,
          icon: resolvedIcon || f.icon || '',
        };
      })
    );
  }
  const next = merged;
  saveConfig({ floatingBar: next });

  positionFloatingBarWindow();
  sendNativeCommand({
    cmd: 'set-mask-win-key',
    enabled: Boolean(next.enabled && !next.alwaysVisible && (next.triggerKey || 'lwin') === 'lwin'),
  });
  sendNativeCommand({
    cmd: 'set-taskbar-visible',
    enabled: !next.hideWindowsTaskbar,
  });
  if (tendederoWindow && !tendederoWindow.isDestroyed()) {
    tendederoWindow.loadFile(path.join(__dirname, 'tendedero.html'), {
      query: { pos: next.tendederoPosition || 'top' },
    });
    positionTendederoWindow();
  }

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

function hideFloatingBarIfAuto() {
  const fb = loadConfig().floatingBar || {};
  if (!fb.alwaysVisible && floatingBarWindow && !floatingBarWindow.isDestroyed() && floatingBarWindow.isVisible()) {
    floatingBarWindow.hide();
  }
  if (tooltipWindow && !tooltipWindow.isDestroyed() && tooltipWindow.isVisible()) {
    tooltipWindow.hide();
  }
  if (previewWindow && !previewWindow.isDestroyed() && previewWindow.isVisible()) {
    previewRequestSeq += 1;
    previewWindow.hide();
  }
}

ipcMain.on('floating-bar-open-start', () => {
  hideFloatingBarIfAuto();
  sendNativeCommand({ cmd: 'open-start-menu' });
});

ipcMain.on('floating-bar-launch-app', (event, appPath) => {
  hideFloatingBarIfAuto();
  if (appPath) shell.openPath(appPath);
});

ipcMain.on('floating-bar-focus-window', (event, hwnd) => {
  hideFloatingBarIfAuto();
  if (hwnd) sendNativeCommand({ cmd: 'focus-window', hwnd });
});

function resolveShortcutTarget(filePath) {
  if (!filePath) return '';
  if (String(filePath).toLowerCase().endsWith('.lnk')) {
    try {
      const info = shell.readShortcutLink(filePath);
      if (info?.target && fs.existsSync(info.target)) return info.target;
    } catch {}
  }
  return filePath;
}

ipcMain.on('floating-bar-context-menu', async (event, payload = {}) => {
  if (!floatingBarWindow || floatingBarWindow.isDestroyed()) return;
  const kind = payload?.kind;
  const template = [];

  if (kind === 'favorite') {
    const appPath = String(payload.path || '').trim();
    const appName = String(payload.name || 'Aplicación').trim();
    const targetPath = resolveShortcutTarget(appPath);
    if (!appPath) return;

    template.push(
      {
        label: `Abrir ${appName}`,
        click: () => {
          hideFloatingBarIfAuto();
          shell.openPath(appPath);
        },
      },
      {
        label: 'Ejecutar como administrador',
        click: () => {
          hideFloatingBarIfAuto();
          const { execFile } = require('node:child_process');
          const escaped = String(targetPath || appPath).replace(/'/g, "''");
          execFile('powershell.exe', ['-NoProfile', '-Command', `Start-Process -FilePath '${escaped}' -Verb RunAs`], { windowsHide: true }, () => {});
        },
      },
      {
        label: 'Abrir ubicación del archivo',
        enabled: Boolean(targetPath && fs.existsSync(targetPath)),
        click: () => {
          hideFloatingBarIfAuto();
          shell.showItemInFolder(targetPath);
        },
      },
      { type: 'separator' },
      {
        label: 'Quitar de favoritas',
        click: async () => {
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
    const hwnd = Number(payload.hwnd);
    const exePath = String(payload.exe || '').trim();
    const procName = String(payload.proc || payload.title || 'Ventana').trim();
    if (!hwnd) return;

    const fb = loadConfig().floatingBar || {};
    const alreadyPinned = exePath && (fb.favorites || []).some((f) => String(f.path || '').toLowerCase() === exePath.toLowerCase());

    template.push(
      {
        label: 'Traer al frente',
        click: () => {
          hideFloatingBarIfAuto();
          sendNativeCommand({ cmd: 'focus-window', hwnd });
        },
      },
      {
        label: 'Minimizar',
        click: () => {
          hideFloatingBarIfAuto();
          sendNativeCommand({ cmd: 'window-action', hwnd, action: 'minimize' });
        },
      },
      {
        label: 'Maximizar / Restaurar',
        click: () => {
          hideFloatingBarIfAuto();
          sendNativeCommand({ cmd: 'window-action', hwnd, action: 'toggle-maximize' });
        },
      }
    );

    if (exePath && fs.existsSync(exePath)) {
      template.push({ type: 'separator' });
      template.push({
        label: alreadyPinned ? 'Ya está en favoritas' : 'Fijar en favoritas',
        enabled: !alreadyPinned,
        click: async () => {
          const curFb = loadConfig().floatingBar || {};
          const icon = await getCachedFileIcon(exePath);
          const nextFavs = [...(curFb.favorites || []), { name: procName, path: exePath, icon }];
          const next = { ...curFb, favorites: nextFavs };
          saveConfig({ floatingBar: next });
          if (floatingBarWindow && !floatingBarWindow.isDestroyed()) {
            floatingBarWindow.webContents.send('floating-bar-config', next);
          }
        },
      });
      template.push({
        label: 'Abrir ubicación del archivo',
        click: () => {
          hideFloatingBarIfAuto();
          shell.showItemInFolder(exePath);
        },
      });
    }

    template.push(
      { type: 'separator' },
      {
        label: 'Cerrar ventana',
        click: () => {
          hideFloatingBarIfAuto();
          sendNativeCommand({ cmd: 'window-action', hwnd, action: 'close' });
          setTimeout(() => sendNativeCommand({ cmd: 'list-open-windows' }), 250);
        },
      }
    );
  } else if (kind === 'start') {
    const { execFile } = require('node:child_process');
    template.push(
      {
        label: 'Administrador de tareas',
        click: () => {
          hideFloatingBarIfAuto();
          execFile('taskmgr.exe', [], { windowsHide: true }, () => {});
        },
      },
      {
        label: 'Configuración de pantalla',
        click: () => {
          hideFloatingBarIfAuto();
          shell.openExternal('ms-settings:display');
        },
      },
      { type: 'separator' },
      {
        label: 'Abrir configuración de MOUSE FIX',
        click: () => {
          hideFloatingBarIfAuto();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      }
    );
  }

  if (template.length === 0) return;
  isBarContextMenuOpen = true;
  const menu = Menu.buildFromTemplate(template);
  menu.popup({
    window: floatingBarWindow,
    callback: () => {
      isBarContextMenuOpen = false;
    },
  });
});

ipcMain.on('floating-bar-toggle-tendedero', () => {
  if (tendederoAutoHideTimer) {
    clearTimeout(tendederoAutoHideTimer);
    tendederoAutoHideTimer = null;
  }
  if (tendederoWindow && !tendederoWindow.isDestroyed() && tendederoWindow.isVisible()) {
    tendederoWindow.hide();
    layoutTendederoAndBolsa();
  } else {
    showTendederoWindow({ autoHideMs: 0 });
  }
});

ipcMain.on('floating-bar-toggle-bolsa', () => {
  if (bolsaWindow && !bolsaWindow.isDestroyed() && bolsaWindow.isVisible()) {
    bolsaWindow.hide();
    layoutTendederoAndBolsa();
  } else {
    showBolsaWindow();
  }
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

// ─── Floating Bar Window Preview ──────────────────────────────────────────────
function createPreviewWindow() {
  if (previewWindow && !previewWindow.isDestroyed()) return previewWindow;
  previewWindow = new BrowserWindow({
    width: 280,
    height: 196,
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
  const { hwnd, title, proc, icon, screenX, screenY } = payload;
  const seq = ++previewRequestSeq;

  if (tooltipWindow && !tooltipWindow.isDestroyed() && tooltipWindow.isVisible()) {
    tooltipWindow.hide();
  }

  let thumbnailDataUrl = null;
  try {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 320, height: 200 },
      fetchWindowIcons: false,
    });
    if (seq !== previewRequestSeq) return;

    const hwndStr = hwnd !== undefined && hwnd !== null ? String(hwnd) : '';
    let match = hwndStr
      ? sources.find((s) => s.id && (s.id.startsWith(`window:${hwndStr}:`) || s.id === `window:${hwndStr}`))
      : null;

    if (!match && title) {
      const lowerTitle = String(title).trim().toLowerCase();
      match = sources.find((s) => (s.name || '').trim().toLowerCase() === lowerTitle)
        || sources.find((s) => lowerTitle && (s.name || '').toLowerCase().includes(lowerTitle));
    }

    if (match && match.thumbnail && !match.thumbnail.isEmpty()) {
      const sz = match.thumbnail.getSize();
      if (sz.width > 10 && sz.height > 10) {
        thumbnailDataUrl = match.thumbnail.toDataURL();
      }
    }
  } catch {
    // Fallback to icon-only card
  }

  if (seq !== previewRequestSeq) return;

  const win = createPreviewWindow();
  const display = screen.getDisplayNearestPoint({
    x: Math.round(screenX || 0),
    y: Math.round(screenY || 0),
  });
  const wa = display.workArea;
  const [w, h] = win.getSize();
  const pos = (loadConfig().floatingBar || {}).position || 'top';

  let x = Math.round((screenX || wa.x + wa.width / 2) - w / 2);
  let y;
  if (pos === 'bottom') {
    y = Math.round((screenY || wa.y + wa.height - 84) - h - 8);
  } else if (pos === 'left') {
    x = Math.round((screenX || wa.x + 84) + 8);
    y = Math.round((screenY || wa.y + wa.height / 2) - h / 2);
  } else if (pos === 'right') {
    x = Math.round((screenX || wa.x + wa.width - 84) - w - 8);
    y = Math.round((screenY || wa.y + wa.height / 2) - h / 2);
  } else {
    y = Math.round((screenY || wa.y + 84) + 8);
  }

  x = Math.max(wa.x + 6, Math.min(x, wa.x + wa.width - w - 6));
  y = Math.max(wa.y + 6, Math.min(y, wa.y + wa.height - h - 6));

  win.setPosition(x, y, false);
  const sendPayload = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('preview-data', { hwnd, title, proc, icon, thumbnailDataUrl });
    }
  };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', sendPayload);
  } else {
    sendPayload();
  }
  if (!win.isVisible()) win.showInactive();
});

ipcMain.on('bar-hide-window-preview', () => {
  previewRequestSeq += 1;
  if (previewWindow && !previewWindow.isDestroyed() && previewWindow.isVisible()) {
    previewWindow.hide();
  }
});

ipcMain.handle('trim-chrome-ram', () => {
  sendNativeCommand({ cmd: 'trim-chrome-ram' });
  return { ok: true };
});

ipcMain.handle('trim-process-ram', (event, { pid, name } = {}) => {
  const numPid = Number.isInteger(pid) ? pid : parseInt(pid, 10);
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if ((!Number.isInteger(numPid) || numPid <= 4) && !cleanName) {
    return { ok: false, error: 'PID o nombre de proceso inválido.' };
  }
  const { isProtectedProcess } = require('./lib/process-manager');
  if (isProtectedProcess({ pid: Number.isInteger(numPid) ? numPid : 999999, name: cleanName }, { selfPids: [process.pid] })) {
    return { ok: false, error: 'No se puede modificar un proceso protegido del sistema.' };
  }
  sendNativeCommand({
    cmd: 'trim-process-ram',
    pid: Number.isInteger(numPid) && numPid > 4 ? numPid : 0,
    name: cleanName,
  });
  return { ok: true };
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
  if (data) sendToDashboard('weather-update', data);
  return data;
});

function createDashboardWindow() {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    return dashboardWindow;
  }

  const cfg = dashboardStore.getConfig();
  const savedBounds = cfg.bounds && cfg.bounds.v === 2 ? cfg.bounds : null;
  const displays = screen.getAllDisplays();
  const isBoundsVisible =
    savedBounds &&
    displays.some((d) => {
      const wa = d.workArea;
      const cx = savedBounds.x + Math.round(savedBounds.width / 2);
      const cy = savedBounds.y + Math.round(savedBounds.height / 2);
      return cx >= wa.x && cx <= wa.x + wa.width && cy >= wa.y && cy <= wa.y + wa.height;
    });

  let winBounds;
  if (isBoundsVisible) {
    winBounds = {
      x: savedBounds.x,
      y: savedBounds.y,
      width: savedBounds.width,
      height: savedBounds.height,
    };
  } else {
    const primary = screen.getPrimaryDisplay();
    const wa = primary.workArea;
    const width = Math.min(1280, Math.max(900, wa.width - 120));
    const height = Math.min(820, Math.max(620, wa.height - 100));
    winBounds = {
      x: wa.x + Math.round((wa.width - width) / 2),
      y: wa.y + Math.round((wa.height - height) / 2),
      width,
      height,
    };
  }

  dashboardWindow = new BrowserWindow({
    ...winBounds,
    minWidth: 720,
    minHeight: 520,
    show: true,
    frame: true,
    autoHideMenuBar: true,
    transparent: false,
    fullscreenable: true,
    backgroundColor: '#07080d',
    title: 'MOUSE FIX — Dashboard',
    icon: path.join(__dirname, 'mousefix.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
      webviewTag: true,
    },
  });

  dashboardWindow.setMenuBarVisibility(false);

  dashboardWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    if (level >= 2) {
      console.error(`[Dashboard Renderer ${level}] ${message} (${sourceId}:${line})`);
    }
  });

  loadAppPage(dashboardWindow, '/dashboard');

  let saveBoundsTimer = null;
  const scheduleSaveBounds = () => {
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => {
      saveBoundsTimer = null;
      if (!dashboardWindow || dashboardWindow.isDestroyed()) return;
      const isMaximized = dashboardWindow.isMaximized();
      const b = isMaximized ? dashboardWindow.getNormalBounds() : dashboardWindow.getBounds();
      dashboardStore.saveConfig({
        bounds: { v: 2, x: b.x, y: b.y, width: b.width, height: b.height, isMaximized },
      });
    }, 300);
  };

  dashboardWindow.once('ready-to-show', () => {
    if (!dashboardWindow || dashboardWindow.isDestroyed()) return;
    if (isBoundsVisible && savedBounds?.isMaximized) {
      dashboardWindow.maximize();
    }
    dashboardWindow.show();
    dashboardWindow.setAlwaysOnTop(true);
    dashboardWindow.focus();
    dashboardWindow.setAlwaysOnTop(false);
    dashboardWindow.webContents.send('dashboard-maximized', dashboardWindow.isMaximized());
    dashboardWindow.webContents.send('dashboard-fullscreen', dashboardWindow.isFullScreen());
  });

  dashboardWindow.on('move', scheduleSaveBounds);
  dashboardWindow.on('resize', scheduleSaveBounds);
  dashboardWindow.on('enter-full-screen', () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('dashboard-fullscreen', true);
    }
  });
  dashboardWindow.on('leave-full-screen', () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('dashboard-fullscreen', false);
    }
  });
  dashboardWindow.on('maximize', () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('dashboard-maximized', true);
    }
    scheduleSaveBounds();
  });
  dashboardWindow.on('unmaximize', () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('dashboard-maximized', false);
    }
    scheduleSaveBounds();
  });

  dashboardWindow.on('closed', () => {
    if (saveBoundsTimer) {
      clearTimeout(saveBoundsTimer);
      saveBoundsTimer = null;
    }
    dashboardWindow = null;
  });

  return dashboardWindow;
}

function openDashboardWindow() {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    if (dashboardWindow.isMinimized()) dashboardWindow.restore();
    if (!dashboardWindow.isVisible()) dashboardWindow.show();
    dashboardWindow.setAlwaysOnTop(true);
    dashboardWindow.focus();
    dashboardWindow.setAlwaysOnTop(false);
    return dashboardWindow;
  }
  return createDashboardWindow();
}

ipcMain.on('dashboard-open', () => openDashboardWindow());
ipcMain.on('dashboard-hide', () => {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.close();
  }
});
ipcMain.on('dashboard-minimize', () => {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.minimize();
  }
});
ipcMain.on('dashboard-toggle-maximize', () => {
  if (!dashboardWindow || dashboardWindow.isDestroyed()) return;
  if (dashboardWindow.isFullScreen()) {
    dashboardWindow.setFullScreen(false);
    return;
  }
  if (dashboardWindow.isMaximized()) {
    dashboardWindow.unmaximize();
  } else {
    dashboardWindow.maximize();
  }
});
ipcMain.on('dashboard-toggle-fullscreen', () => {
  if (!dashboardWindow || dashboardWindow.isDestroyed()) return;
  dashboardWindow.setFullScreen(!dashboardWindow.isFullScreen());
});
ipcMain.handle('dashboard-move-to-display', () => {
  const displays = screen.getAllDisplays();
  const displayCount = displays.length;
  if (!dashboardWindow || dashboardWindow.isDestroyed() || displayCount <= 1) {
    return { moved: false, displayCount };
  }
  const currentDisplay = screen.getDisplayMatching(dashboardWindow.getBounds());
  const currentIdx = displays.findIndex((d) => d.id === currentDisplay.id);
  const nextDisplay = displays[(currentIdx + 1) % displayCount];
  if (!nextDisplay) {
    return { moved: false, displayCount };
  }
  const wasFullScreen = dashboardWindow.isFullScreen();
  if (wasFullScreen) dashboardWindow.setFullScreen(false);
  if (dashboardWindow.isMaximized()) {
    dashboardWindow.unmaximize();
  }
  const wa = nextDisplay.workArea;
  dashboardWindow.setBounds({ x: wa.x, y: wa.y, width: wa.width, height: wa.height });
  if (wasFullScreen) {
    dashboardWindow.setFullScreen(true);
  } else {
    dashboardWindow.maximize();
  }
  dashboardWindow.focus();
  return { moved: true, displayCount };
});
ipcMain.handle('dashboard-get-config', () => dashboardStore.getConfig());
ipcMain.handle('dashboard-save-config', (e, partial) => {
  const saved = dashboardStore.saveConfig(partial);
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.webContents.send('dashboard-config-updated', saved);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('dashboard-config-updated', saved);
  }
  return saved;
});
ipcMain.handle('weather-search-cities', (e, query) => weatherService.searchCities(query));
ipcMain.handle('weather-get-city', (e, payload) => weatherService.getWeatherForCity(payload));

ipcMain.on('weather-open-popover', async () => {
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
  if (data) win.webContents.send('weather-update', data);
  win.show();
  win.focus();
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
ipcMain.handle('ping-set-traceroute', (event, enabled) => pingMonitor.setTracerouteEnabled(Boolean(enabled)));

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
  sendToDashboard('reminders-update', list);
}

function getCountdownSnapshot() {
  if (countdownState.running && countdownState.endAt) {
    const rem = Math.max(0, countdownState.endAt - Date.now());
    return { ...countdownState, remainingMs: rem };
  }
  return { ...countdownState };
}

function emitCountdown() {
  const snapshot = getCountdownSnapshot();
  if (weatherWindow && !weatherWindow.isDestroyed()) {
    weatherWindow.webContents.send('countdown-update', snapshot);
  }
  sendToDashboard('countdown-update', snapshot);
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
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: #93c5fd;
    letter-spacing: 0.02em;
  }
  .time {
    font-size: 13px;
    font-weight: 600;
    color: #cbd5e1;
    background: rgba(255, 255, 255, 0.08);
    padding: 4px 10px;
    border-radius: 999px;
  }
  .body {
    font-size: 18px;
    font-weight: 600;
    line-height: 1.4;
    color: #ffffff;
    word-break: break-word;
    margin: 12px 0;
  }
  .footer {
    display: flex;
    justify-content: flex-end;
    -webkit-app-region: no-drag;
  }
  button {
    background: #3b82f6;
    color: #ffffff;
    border: none;
    border-radius: 10px;
    padding: 9px 20px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s ease;
  }
  button:hover { background: #2563eb; }
  button:active { background: #1d4ed8; }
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

ipcMain.handle('countdown-reset', () => {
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
});

// ─── Web Deck & Zabbix (Windows) ──────────────────────────────────────────────
function serveTendederoImage(filePath, res) {
  const allowedDir = path.resolve(app.getPath('userData'), 'tendedero-captures');
  const resolved = path.resolve(String(filePath || ''));
  const inAllowedDir = process.platform === 'win32'
    ? resolved.toLowerCase().startsWith((allowedDir + path.sep).toLowerCase())
    : resolved.startsWith(allowedDir + path.sep);
  if (!inAllowedDir || !/\.(png|jpe?g)$/i.test(resolved) || !fs.existsSync(resolved)) {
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
  const fb = cfg.floatingBar || {};
  const showWebFavs = fb.webShowFavorites !== false;
  const showWebOpen = fb.webShowOpenWindows !== false;
  if (showWebFavs) {
    (fb.favorites || []).forEach(pushApp);
  }
  if (showWebOpen) {
    (openWindowsCache || []).forEach((w) =>
      pushApp({ name: w.processName || w.title || w.name, path: w.exe || w.path || '', icon: w.icon || '' })
    );
  }

  const dockApps = await Promise.all(
    rawApps.slice(0, 16).map(async (item) => {
      const isLnk = String(item.path || '').toLowerCase().endsWith('.lnk');
      if (item.icon && !isLnk) return item;
      const icon = item.path ? await getCachedFileIcon(item.path) : '';
      return { name: item.name, path: item.path, icon: icon || item.icon || '' };
    })
  );

  const favoriteApps = await Promise.all(
    (fb.favorites || []).slice(0, 24).map(async (item) => {
      const p = item.path || '';
      const isLnk = String(p).toLowerCase().endsWith('.lnk');
      const icon = (item.icon && !isLnk) ? item.icon : (p ? await getCachedFileIcon(p) : '');
      return {
        name: item.name || path.basename(p, path.extname(p)) || 'App',
        path: p,
        icon: icon || item.icon || '',
      };
    })
  );

  const openApps = await Promise.all(
    (openWindowsCache || []).slice(0, 24).map(async (w) => {
      const p = w.exe || w.path || '';
      const icon = w.icon || (p ? await getCachedFileIcon(p) : '');
      return {
        hwnd: w.hwnd || '',
        name: w.processName || w.title || w.name || 'Ventana',
        title: w.title || w.processName || w.name || '',
        path: p,
        icon: icon || '',
      };
    })
  );

  let w = weatherService.getCachedWeather ? weatherService.getCachedWeather() : null;
  if (!w) weatherService.getWeather(false).catch(() => {});
  const weatherSummary = w && w.current
    ? {
        city: w.city || '',
        temp: w.current.temp,
        emoji: w.current.emoji,
        label: w.current.label,
        daily: Array.isArray(w.daily) ? w.daily : [],
      }
    : null;

  const captures = tendederoStore.listCaptures().slice(0, 24).map((c) => ({
    id: c.id,
    type: c.kind || c.type || (c.text ? 'text' : 'image'),
    kind: c.kind || c.type || (c.text ? 'text' : 'image'),
    text: c.text || '',
    filePath: c.filePath || '',
    fileName: c.fileName || path.basename(c.filePath || ''),
    modifiedAt: c.createdAt || Date.now(),
  }));

  return {
    now: Date.now(),
    metrics: latestMetrics || {},
    ping: pingMonitor.getState(),
    weather: weatherSummary,
    reminders: cfg.reminders || [],
    countdown: getCountdownSnapshot(),
    dockEnabled: showWebFavs || showWebOpen,
    dockApps,
    favoriteApps,
    openApps,
    tendedero: captures,
    zabbix: zabbixService.getState(),
    controlOtt: controlOttService.getState(),
    gmail: gmailService.getState(),
    virtualDisplay: windowsScreen.getState(),
  };
}

async function handleRemoteAction(action, payload = {}) {
  switch (action) {
    case 'capture-tendedero':
      try {
        const sources = await require('electron').desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 1920, height: 1080 },
        });
        if (sources && sources[0]?.thumbnail && !sources[0].thumbnail.isEmpty()) {
          tendederoStore.addImageBuffer(sources[0].thumbnail.toPNG());
          emitTendederoUpdate();
          return { ok: true, message: 'Captura agregada al Tendedero' };
        }
      } catch {}
      return { ok: false, error: 'No se pudo capturar pantalla' };
    case 'tendedero-copy':
      if (payload?.text) {
        clipboard.writeText(String(payload.text));
        return { ok: true, message: 'Texto copiado al portapapeles' };
      }
      if (payload?.filePath && fs.existsSync(String(payload.filePath))) {
        const img = nativeImage.createFromPath(String(payload.filePath));
        if (!img.isEmpty()) {
          clipboard.writeImage(img);
          return { ok: true, message: 'Imagen copiada al portapapeles' };
        }
      }
      return { ok: false, error: 'Sin contenido para copiar' };
    case 'launch-app':
      return windowsActions.executeAction('open-app', payload);
    case 'focus-window':
      if (payload?.hwnd) {
        sendNativeCommand({ cmd: 'focus-window', hwnd: payload.hwnd });
        return { ok: true };
      }
      return { ok: false, error: 'Sin hwnd' };
    case 'ping-start':
      return pingMonitor.start(payload?.target);
    case 'ping-stop':
      return pingMonitor.stop(payload?.id);
    case 'ping-remove':
      return pingMonitor.remove(payload?.id);
    case 'ping-select':
      return pingMonitor.select(payload?.id);
    case 'countdown-start':
      return { ok: true, countdown: { remainingMs: Number(payload?.durationMs) || 300000 } };
    case 'countdown-pause':
      if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
      countdownState = { ...getCountdownSnapshot(), running: false, endAt: null };
      emitCountdown();
      return { ok: true, countdown: countdownState };
    case 'countdown-reset':
      if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
      countdownState = { running: false, remainingMs: countdownState.totalMs || 300000, totalMs: countdownState.totalMs || 300000, endAt: null };
      emitCountdown();
      return { ok: true, countdown: countdownState };
    case 'reminder-toggle': {
      const list = (loadConfig().reminders || []).map((r) => (r.id === payload?.id ? { ...r, enabled: !r.enabled } : r));
      saveConfig({ reminders: list });
      emitReminders(list);
      return { ok: true, reminders: list };
    }
    case 'reminder-add': {
      const cleanText = String(payload?.text || '').trim();
      if (!/^\d{2}:\d{2}$/.test(String(payload?.time || '')) || !cleanText) return { ok: false, error: 'Formato inválido' };
      const list = [...(loadConfig().reminders || []), { id: `${Date.now()}`, time: String(payload.time), text: cleanText, enabled: true, lastFiredDate: '' }];
      saveConfig({ reminders: list });
      emitReminders(list);
      return { ok: true, reminders: list };
    }
    case 'zabbix-refresh':
      await zabbixService.refresh();
      return { ok: true, zabbix: zabbixService.getState() };
    case 'zabbix-dismiss':
      return { ok: true, zabbix: await zabbixService.dismissProblem(payload?.eventid) };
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
    case 'virtual-screen-toggle':
      if (windowsScreen.getState().active) return windowsScreen.stop();
      return windowsScreen.start({ resolution: payload?.resolution, fps: payload?.fps, mirrorMain: payload?.mirrorMain });
    case 'virtual-screen-start':
      return windowsScreen.start({ resolution: payload?.resolution, fps: payload?.fps, mirrorMain: payload?.mirrorMain });
    case 'virtual-screen-stop':
      return windowsScreen.stop();
    default:
      return windowsActions.executeAction(action, payload);
  }
}

function ensureRemoteServer() {
  if (!remoteServer) {
    const cfg = loadConfig();
    remoteServer = createRemoteServer({
      port: cfg.remoteServer?.port || 38420,
      staticDir: path.join(__dirname, 'public', 'remote'),
      getState: getRemoteDeckState,
      onAction: handleRemoteAction,
      onScreenStream: (req, res) => windowsScreen.handleStreamRequest(req, res),
      onScreenInput: (payload) => windowsScreen.sendInput(payload),
      onTendederoImage: (filePath, res) => serveTendederoImage(filePath, res),
    });
  }
  return remoteServer;
}

async function initRemoteServer() {
  const cfg = loadConfig();
  if (cfg.remoteServer?.enabled) {
    try { await ensureRemoteServer().start(); } catch {}
  }
}

ipcMain.handle('remote-get-status', () => ensureRemoteServer().getStatus());
ipcMain.handle('remote-toggle', async (event, enabled) => {
  const srv = ensureRemoteServer();
  const nextEnabled = typeof enabled === 'boolean' ? enabled : !srv.getStatus().running;
  if (nextEnabled) await srv.start();
  else await srv.stop();
  const cfg = loadConfig();
  saveConfig({ remoteServer: { ...(cfg.remoteServer || {}), enabled: nextEnabled, port: srv.getStatus().port || 38420 } });
  return srv.getStatus();
});
ipcMain.handle('remote-regenerate-pin', () => {
  const srv = ensureRemoteServer();
  srv.regeneratePin();
  return srv.getStatus();
});

function initZabbixService() {
  const z = loadConfig().zabbix || {};
  zabbixService.configure(z);
  if (z.enabled && z.url && z.username) zabbixService.startPolling();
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
  const prevZ = loadConfig().zabbix || {};
  const merged = {
    enabled: Boolean(nextZ.enabled),
    url: String(nextZ.url || '').trim(),
    username: String(nextZ.username || '').trim(),
    password: typeof nextZ.password === 'string' && nextZ.password.length > 0 ? nextZ.password : prevZ.password || '',
    pollIntervalSec: Number(nextZ.pollIntervalSec) || 30,
    allowInsecureTls: Boolean(nextZ.allowInsecureTls),
    keywordFilter: String(nextZ.keywordFilter || '').trim(),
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
    password: typeof testCfg.password === 'string' && testCfg.password.length > 0 ? testCfg.password : prevZ.password || '',
    allowInsecureTls: typeof testCfg.allowInsecureTls === 'boolean' ? testCfg.allowInsecureTls : Boolean(prevZ.allowInsecureTls),
  });
});
ipcMain.handle('zabbix-refresh', async () => {
  await zabbixService.refresh();
  return zabbixService.getState();
});
ipcMain.handle('zabbix-dismiss', (event, eventid) => zabbixService.dismissProblem(eventid));
ipcMain.handle('zabbix-restore', () => zabbixService.restoreDismissed());
ipcMain.handle('metrics-set-net-monitor', (event, enabled) => {
  const next = metricsCollector.setNetMonitorEnabled(Boolean(enabled));
  saveConfig({ netMonitorEnabled: next });
  if (latestMetrics) {
    latestMetrics = { ...latestMetrics, netMonitorEnabled: next, ...(next ? {} : { downBps: 0, upBps: 0 }) };
  }
  return { ok: true, netMonitorEnabled: next };
});

function initControlOttService() {
  const saved = loadConfig().controlOtt;
  const cfg = saved || {
    enabled: true,
    url: DEFAULT_CONTROL_OTT_URL,
    pollIntervalSec: 15,
    allowInsecureTls: true,
    soundEnabled: true,
  };
  controlOttService.configure(cfg);
  if (cfg.enabled !== false && cfg.url) {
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
      playmeUrl: 'https://vivo.playme.com.ar',
      playmeUser: '',
      playmePass: '',
    };
  }
  return {
    enabled: c.enabled !== false,
    url: c.url || DEFAULT_CONTROL_OTT_URL,
    pollIntervalSec: c.pollIntervalSec || 15,
    allowInsecureTls: c.allowInsecureTls !== false,
    soundEnabled: c.soundEnabled !== false,
    playmeUrl: c.playmeUrl || 'https://vivo.playme.com.ar',
    playmeUser: c.playmeUser || '',
    playmePass: c.playmePass || '',
  };
});
ipcMain.handle('control-ott-save-config', async (event, nextC = {}) => {
  const merged = {
    enabled: nextC.enabled !== false,
    url: String(nextC.url || DEFAULT_CONTROL_OTT_URL).trim(),
    pollIntervalSec: Number(nextC.pollIntervalSec) || 15,
    allowInsecureTls: nextC.allowInsecureTls !== false,
    soundEnabled: nextC.soundEnabled !== false,
    playmeUrl: String(nextC.playmeUrl || 'https://vivo.playme.com.ar').trim(),
    playmeUser: String(nextC.playmeUser || '').trim(),
    playmePass: String(nextC.playmePass || ''),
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
ipcMain.handle('control-ott-toggle-pause', () => controlOttService.togglePause());
ipcMain.handle('control-ott-focus-channel', (e, channel) => controlOttService.focusChannel(channel));

function readWilreaderConfigDecrypted() {
  const c = loadConfig().wilreader || {};
  let password = '';
  if (c.passwordEncrypted && safeStorage && safeStorage.isEncryptionAvailable()) {
    try {
      password = safeStorage.decryptString(Buffer.from(c.passwordEncrypted, 'base64'));
    } catch {
      password = '';
    }
  } else if (typeof c.password === 'string') {
    password = c.password;
  }
  return {
    enabled: c.enabled !== false,
    url: c.url || DEFAULT_WILREADER_URL,
    username: c.username || '',
    password,
    pollIntervalSec: c.pollIntervalSec || 10,
    soundEnabled: c.soundEnabled !== false,
    notifyEnabled: c.notifyEnabled !== false,
  };
}

function initWilreaderService() {
  const cfg = readWilreaderConfigDecrypted();
  wilreaderService.configure(cfg);
  if (cfg.enabled !== false && cfg.url && cfg.username && cfg.password) {
    wilreaderService.startPolling();
  }
}

ipcMain.handle('wilreader-get-state', () => wilreaderService.getState());
ipcMain.handle('wilreader-get-config', () => readWilreaderConfigDecrypted());
ipcMain.handle('wilreader-save-config', async (event, nextC = {}) => {
  const prev = readWilreaderConfigDecrypted();
  const password = nextC.password !== undefined ? String(nextC.password) : prev.password;
  const diskObj = {
    enabled: nextC.enabled !== false,
    url: String(nextC.url || DEFAULT_WILREADER_URL).trim(),
    username: String(nextC.username || '').trim(),
    pollIntervalSec: Number(nextC.pollIntervalSec) || 10,
    soundEnabled: nextC.soundEnabled !== false,
    notifyEnabled: nextC.notifyEnabled !== false,
  };
  if (password) {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      diskObj.passwordEncrypted = safeStorage.encryptString(password).toString('base64');
    } else {
      diskObj.password = password;
    }
  }
  saveConfig({ wilreader: diskObj });
  const fullCfg = { ...diskObj, password };
  wilreaderService.configure(fullCfg);
  if (fullCfg.enabled && fullCfg.url && fullCfg.username && fullCfg.password) {
    await wilreaderService.refresh();
    wilreaderService.startPolling();
  } else {
    wilreaderService.stopPolling();
  }
  return wilreaderService.getState();
});
ipcMain.handle('wilreader-test-connection', async (event, testCfg = {}) => {
  const prev = readWilreaderConfigDecrypted();
  return wilreaderService.testConnection({
    url: String(testCfg.url || prev.url || DEFAULT_WILREADER_URL).trim(),
    username: testCfg.username !== undefined ? String(testCfg.username).trim() : prev.username,
    password: testCfg.password !== undefined ? String(testCfg.password) : prev.password,
  });
});
ipcMain.handle('wilreader-refresh', () => wilreaderService.refresh());
ipcMain.handle('wilreader-dismiss', (event, alarmKey) => wilreaderService.dismissAlarm(alarmKey));
ipcMain.handle('wilreader-restore', () => wilreaderService.restoreDismissed());
ipcMain.handle('wilreader-get-history', (event, period) => wilreaderService.fetchHistory(period));
ipcMain.handle('wilreader-get-stream-history', (event, streamId) => wilreaderService.fetchStreamHistory(streamId));
ipcMain.handle('wilreader-toggle-stream-alarms', (event, streamId) => wilreaderService.toggleStreamAlarms(streamId));
ipcMain.handle('wilreader-capture-favorite-video', (event, streamId) => wilreaderService.captureFavoriteVideo(streamId));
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
  await shell.openExternal('ms-settings:network-wifi');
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
