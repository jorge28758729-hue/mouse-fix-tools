const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getAppStatus: () => ipcRenderer.invoke('get-app-status'),
  saveButtonConfig: (config) => ipcRenderer.invoke('save-button-config', config),
  setInvertScroll: (enabled) => ipcRenderer.invoke('set-invert-scroll', enabled),
  setTrackpadGestures: (settings) => ipcRenderer.invoke('set-trackpad-gestures', settings),
  listApps: () => ipcRenderer.invoke('list-apps'),
  openAccessibilitySettings: () => ipcRenderer.invoke('open-accessibility-settings'),
  setAutoStart: (enabled) => ipcRenderer.invoke('set-auto-start', enabled),
  setBarSettings: (settings) => ipcRenderer.invoke('set-bar-settings', settings),
  getSystemMetrics: () => ipcRenderer.invoke('get-system-metrics'),
  getProcesses: (opts) => ipcRenderer.invoke('get-processes', opts),
  killProcess: (opts) => ipcRenderer.invoke('kill-process', opts),
  checkPockStatus: () => ipcRenderer.invoke('check-pock-status'),
  quitPock: () => ipcRenderer.invoke('quit-pock'),
  checkTendederoStatus: () => ipcRenderer.invoke('check-tendedero-status'),
  quitTendedero: () => ipcRenderer.invoke('quit-tendedero'),
  openMacSai: () => ipcRenderer.invoke('open-mac-sai'),
  hidePopover: () => ipcRenderer.send('hide-popover'),
  closeWindow: () => ipcRenderer.send('close-window'),
  onNativeEvent: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('native-event', subscription);
    return () => ipcRenderer.removeListener('native-event', subscription);
  },
  onMetricsUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('metrics-update', subscription);
    return () => ipcRenderer.removeListener('metrics-update', subscription);
  },
  onPopoverTab: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('popover-tab', subscription);
    return () => ipcRenderer.removeListener('popover-tab', subscription);
  },
  onBarSettingsUpdated: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('bar-settings-updated', subscription);
    return () => ipcRenderer.removeListener('bar-settings-updated', subscription);
  },
  getWallpaperState: () => ipcRenderer.invoke('get-wallpaper-state'),
  selectLocalWallpaper: () => ipcRenderer.invoke('select-local-wallpaper'),
  setWallpaperConfig: (partial) => ipcRenderer.invoke('set-wallpaper-config', partial),
  getWallpaperCatalog: () => ipcRenderer.invoke('get-wallpaper-catalog'),
  downloadCatalogWallpaper: (opts) => ipcRenderer.invoke('download-catalog-wallpaper', opts),
  deleteCatalogWallpaper: (id) => ipcRenderer.invoke('delete-catalog-wallpaper', id),
  onWallpaperStatus: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('wallpaper-status', subscription);
    return () => ipcRenderer.removeListener('wallpaper-status', subscription);
  },
  onWallpaperDownloadProgress: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('wallpaper-download-progress', subscription);
    return () => ipcRenderer.removeListener('wallpaper-download-progress', subscription);
  },
});
