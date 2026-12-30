const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getAppStatus: () => ipcRenderer.invoke('get-app-status'),
  saveButtonConfig: (config) => ipcRenderer.invoke('save-button-config', config),
  setInvertScroll: (enabled) => ipcRenderer.invoke('set-invert-scroll', enabled),
  listApps: () => ipcRenderer.invoke('list-apps'),
  setAutoStart: (enabled) => ipcRenderer.invoke('set-auto-start', enabled),
  setBarSettings: (settings) => ipcRenderer.invoke('set-bar-settings', settings),
  getSystemMetrics: () => ipcRenderer.invoke('get-system-metrics'),
  getProcesses: (opts) => ipcRenderer.invoke('get-processes', opts),
  killProcess: (opts) => ipcRenderer.invoke('kill-process', opts),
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
  getTendederoCaptures: () => ipcRenderer.invoke('tendedero-get-captures'),
  copyTendederoCapture: (id) => ipcRenderer.invoke('tendedero-copy-capture', id),
  deleteTendederoCapture: (id) => ipcRenderer.invoke('tendedero-delete-capture', id),
  clearTendederoCaptures: () => ipcRenderer.invoke('tendedero-clear-all'),
  hideTendedero: () => ipcRenderer.send('tendedero-hide'),
  onTendederoUpdated: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('tendedero-updated', subscription);
    return () => ipcRenderer.removeListener('tendedero-updated', subscription);
  },
  getFloatingBarState: () => ipcRenderer.invoke('floating-bar-get-state'),
  setFloatingBarConfig: (partial) => ipcRenderer.invoke('floating-bar-set-config', partial),
  openStartMenu: () => ipcRenderer.send('floating-bar-open-start'),
  launchFavoriteApp: (appPath) => ipcRenderer.send('floating-bar-launch-app', appPath),
  focusOpenWindow: (hwnd) => ipcRenderer.send('floating-bar-focus-window', hwnd),
  openBarContextMenu: (payload) => ipcRenderer.send('floating-bar-context-menu', payload),
  toggleTendederoWindow: () => ipcRenderer.send('floating-bar-toggle-tendedero'),
  toggleBolsaWindow: () => ipcRenderer.send('floating-bar-toggle-bolsa'),
  getPathForFile: (file) => (webUtils && typeof webUtils.getPathForFile === 'function' ? webUtils.getPathForFile(file) : file?.path || ''),
  bolsaGetState: () => ipcRenderer.invoke('bolsa-get-state'),
  bolsaAddFiles: (paths) => ipcRenderer.invoke('bolsa-add-files', paths),
  bolsaPickFiles: () => ipcRenderer.invoke('bolsa-pick-files'),
  bolsaAddTendederoItem: (captureId) => ipcRenderer.invoke('bolsa-add-tendedero-item', captureId),
  bolsaDropTendedero: (captureId) => ipcRenderer.invoke('bolsa-drop-tendedero', captureId),
  setDraggedTendederoId: (captureId) => ipcRenderer.send('tendedero-set-drag-id', captureId),
  bolsaRemoveItem: (id) => ipcRenderer.invoke('bolsa-remove-item', id),
  bolsaClear: () => ipcRenderer.invoke('bolsa-clear'),
  bolsaGetConfig: () => ipcRenderer.invoke('bolsa-get-config'),
  bolsaSaveConfig: (cfg) => ipcRenderer.invoke('bolsa-save-config', cfg),
  bolsaTestCloud: (cfg) => ipcRenderer.invoke('bolsa-test-cloud', cfg),
  bolsaSendCloud: () => ipcRenderer.invoke('bolsa-send-cloud'),
  bolsaCancelCloud: () => ipcRenderer.invoke('bolsa-cancel-cloud'),
  bolsaDownloadCode: (code) => ipcRenderer.invoke('bolsa-download-code', code),
  bolsaRefreshPeers: () => ipcRenderer.invoke('bolsa-refresh-peers'),
  bolsaSendLan: (peerId) => ipcRenderer.invoke('bolsa-send-lan', peerId),
  bolsaRespondOffer: (payload) => ipcRenderer.send('bolsa-offer-respond', payload),
  bolsaOpenDownloads: () => ipcRenderer.send('bolsa-open-downloads'),
  bolsaHide: () => ipcRenderer.send('bolsa-hide'),
  onBolsaUpdated: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('bolsa-updated', subscription);
    return () => ipcRenderer.removeListener('bolsa-updated', subscription);
  },
  onBolsaPeersUpdated: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('bolsa-peers-updated', subscription);
    return () => ipcRenderer.removeListener('bolsa-peers-updated', subscription);
  },
  onBolsaProgress: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('bolsa-progress', subscription);
    return () => ipcRenderer.removeListener('bolsa-progress', subscription);
  },
  onBolsaIncomingOffer: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('bolsa-incoming-offer', subscription);
    return () => ipcRenderer.removeListener('bolsa-incoming-offer', subscription);
  },
  onBolsaDeliveryDone: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('bolsa-delivery-done', subscription);
    return () => ipcRenderer.removeListener('bolsa-delivery-done', subscription);
  },
  openMonitorPopover: (tab) => ipcRenderer.send('floating-bar-open-popover', tab),
  openMainWindow: () => ipcRenderer.send('floating-bar-open-main'),
  showBarTooltip: (payload) => ipcRenderer.send('bar-show-tooltip', payload),
  hideBarTooltip: () => ipcRenderer.send('bar-hide-tooltip'),
  showWindowPreview: (payload) => ipcRenderer.send('bar-show-window-preview', payload),
  hideWindowPreview: () => ipcRenderer.send('bar-hide-window-preview'),
  onPreviewData: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('preview-data', subscription);
    return () => ipcRenderer.removeListener('preview-data', subscription);
  },
  trimChromeRam: () => ipcRenderer.invoke('trim-chrome-ram'),
  trimProcessRam: (payload) => ipcRenderer.invoke('trim-process-ram', payload),
  onFloatingBarConfig: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('floating-bar-config', subscription);
    return () => ipcRenderer.removeListener('floating-bar-config', subscription);
  },
  onOpenWindowsUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('open-windows-update', subscription);
    return () => ipcRenderer.removeListener('open-windows-update', subscription);
  },
  getWeather: (force) => ipcRenderer.invoke('weather-get', force),
  openWeatherPopover: () => ipcRenderer.send('weather-open-popover'),
  hideWeatherPopover: () => ipcRenderer.send('weather-hide-popover'),
  onWeatherUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('weather-update', subscription);
    return () => ipcRenderer.removeListener('weather-update', subscription);
  },
  getPingState: () => ipcRenderer.invoke('ping-get-state'),
  startPing: (target) => ipcRenderer.invoke('ping-start', target),
  stopPing: (id) => ipcRenderer.invoke('ping-stop', id),
  stopAllPings: () => ipcRenderer.invoke('ping-stop-all'),
  removePing: (id) => ipcRenderer.invoke('ping-remove', id),
  selectPing: (id) => ipcRenderer.invoke('ping-select', id),
  setPingTraceroute: (enabled) => ipcRenderer.invoke('ping-set-traceroute', enabled),
  onPingUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('ping-update', subscription);
    return () => ipcRenderer.removeListener('ping-update', subscription);
  },
  getReminders: () => ipcRenderer.invoke('reminders-get'),
  addReminder: (item) => ipcRenderer.invoke('reminders-add', item),
  toggleReminder: (id) => ipcRenderer.invoke('reminders-toggle', id),
  deleteReminder: (id) => ipcRenderer.invoke('reminders-delete', id),
  onRemindersUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('reminders-update', subscription);
    return () => ipcRenderer.removeListener('reminders-update', subscription);
  },
  getCountdownState: () => ipcRenderer.invoke('countdown-get'),
  startCountdown: (durationMs) => ipcRenderer.invoke('countdown-start', durationMs),
  pauseCountdown: () => ipcRenderer.invoke('countdown-pause'),
  resetCountdown: () => ipcRenderer.invoke('countdown-reset'),
  getRemoteStatus: () => ipcRenderer.invoke('remote-get-status'),
  toggleRemoteServer: (enabled) => ipcRenderer.invoke('remote-toggle', enabled),
  regenerateRemotePin: () => ipcRenderer.invoke('remote-regenerate-pin'),
  getZabbixState: () => ipcRenderer.invoke('zabbix-get-state'),
  getZabbixConfig: () => ipcRenderer.invoke('zabbix-get-config'),
  saveZabbixConfig: (cfg) => ipcRenderer.invoke('zabbix-save-config', cfg),
  testZabbixConnection: (cfg) => ipcRenderer.invoke('zabbix-test-connection', cfg),
  refreshZabbix: () => ipcRenderer.invoke('zabbix-refresh'),
  dismissZabbixProblem: (eventid) => ipcRenderer.invoke('zabbix-dismiss', eventid),
  restoreZabbixProblems: () => ipcRenderer.invoke('zabbix-restore'),
  setNetMonitorEnabled: (enabled) => ipcRenderer.invoke('metrics-set-net-monitor', enabled),
  onZabbixUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('zabbix-update', subscription);
    return () => ipcRenderer.removeListener('zabbix-update', subscription);
  },
  getControlOttState: () => ipcRenderer.invoke('control-ott-get-state'),
  getControlOttConfig: () => ipcRenderer.invoke('control-ott-get-config'),
  saveControlOttConfig: (cfg) => ipcRenderer.invoke('control-ott-save-config', cfg),
  testControlOttConnection: (cfg) => ipcRenderer.invoke('control-ott-test-connection', cfg),
  refreshControlOtt: () => ipcRenderer.invoke('control-ott-refresh'),
  dismissControlOttProblem: (incidentKey) => ipcRenderer.invoke('control-ott-dismiss', incidentKey),
  restoreControlOttProblems: () => ipcRenderer.invoke('control-ott-restore'),
  toggleControlOttPause: () => ipcRenderer.invoke('control-ott-toggle-pause'),
  focusControlOttChannel: (channel) => ipcRenderer.invoke('control-ott-focus-channel', channel),
  getWilreaderState: () => ipcRenderer.invoke('wilreader-get-state'),
  getWilreaderConfig: () => ipcRenderer.invoke('wilreader-get-config'),
  saveWilreaderConfig: (cfg) => ipcRenderer.invoke('wilreader-save-config', cfg),
  testWilreaderConnection: (cfg) => ipcRenderer.invoke('wilreader-test-connection', cfg),
  refreshWilreader: () => ipcRenderer.invoke('wilreader-refresh'),
  dismissWilreaderAlarm: (alarmKey) => ipcRenderer.invoke('wilreader-dismiss', alarmKey),
  restoreWilreaderAlarms: () => ipcRenderer.invoke('wilreader-restore'),
  getWilreaderHistory: (period) => ipcRenderer.invoke('wilreader-get-history', period),
  getWilreaderStreamHistory: (streamId) => ipcRenderer.invoke('wilreader-get-stream-history', streamId),
  toggleWilreaderStreamAlarms: (streamId) => ipcRenderer.invoke('wilreader-toggle-stream-alarms', streamId),
  captureWilreaderVideo: (streamId) => ipcRenderer.invoke('wilreader-capture-favorite-video', streamId),
  onWilreaderUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('wilreader-update', subscription);
    return () => ipcRenderer.removeListener('wilreader-update', subscription);
  },
  onControlOttUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('control-ott-update', subscription);
    return () => ipcRenderer.removeListener('control-ott-update', subscription);
  },
  openExternalUrl: (url) => ipcRenderer.invoke('open-external-url', url),
  getWifiStatus: () => ipcRenderer.invoke('wifi-get-status'),
  scanWifiNetworks: () => ipcRenderer.invoke('wifi-scan'),
  connectWifi: (payload) => ipcRenderer.invoke('wifi-connect', payload),
  disconnectWifi: () => ipcRenderer.invoke('wifi-disconnect'),
  openWindowsWifiSettings: () => ipcRenderer.invoke('wifi-open-settings'),
  getGmailState: () => ipcRenderer.invoke('gmail-get-state'),
  getGmailConfig: () => ipcRenderer.invoke('gmail-get-config'),
  saveGmailConfig: (cfg) => ipcRenderer.invoke('gmail-save-config', cfg),
  testGmailConnection: (creds) => ipcRenderer.invoke('gmail-test-connection', creds),
  disconnectGmail: () => ipcRenderer.invoke('gmail-disconnect'),
  refreshGmail: () => ipcRenderer.invoke('gmail-refresh'),
  dismissGmailMessage: (id) => ipcRenderer.invoke('gmail-dismiss', id),
  restoreGmailMessages: () => ipcRenderer.invoke('gmail-restore'),
  onGmailUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('gmail-update', subscription);
    return () => ipcRenderer.removeListener('gmail-update', subscription);
  },
  onCountdownUpdate: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('countdown-update', subscription);
    return () => ipcRenderer.removeListener('countdown-update', subscription);
  },
  openDashboard: () => ipcRenderer.send('dashboard-open'),
  hideDashboard: () => ipcRenderer.send('dashboard-hide'),
  minimizeDashboard: () => ipcRenderer.send('dashboard-minimize'),
  toggleMaximizeDashboard: () => ipcRenderer.send('dashboard-toggle-maximize'),
  toggleFullscreenDashboard: () => ipcRenderer.send('dashboard-toggle-fullscreen'),
  moveDashboardToOtherMonitor: () => ipcRenderer.invoke('dashboard-move-to-display'),
  getDashboardConfig: () => ipcRenderer.invoke('dashboard-get-config'),
  saveDashboardConfig: (partial) => ipcRenderer.invoke('dashboard-save-config', partial),
  searchWeatherCities: (query) => ipcRenderer.invoke('weather-search-cities', query),
  getWeatherForCity: (payload) => ipcRenderer.invoke('weather-get-city', payload),
  onDashboardMaximized: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('dashboard-maximized', subscription);
    return () => ipcRenderer.removeListener('dashboard-maximized', subscription);
  },
  onDashboardFullscreen: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('dashboard-fullscreen', subscription);
    return () => ipcRenderer.removeListener('dashboard-fullscreen', subscription);
  },
  onDashboardConfigUpdated: (callback) => {
    const subscription = (event, value) => callback(value);
    ipcRenderer.on('dashboard-config-updated', subscription);
    return () => ipcRenderer.removeListener('dashboard-config-updated', subscription);
  },
});
