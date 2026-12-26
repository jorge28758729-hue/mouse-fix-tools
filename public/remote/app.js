(function () {
  'use strict';

  var pinValue = '';
  var maxPinLength = 6;
  var activeTab = 'inicio';
  var pollTimer = null;
  var clockTimer = null;
  var keepAwakeEnabled = false;
  var wakeLockObj = null;
  var toastTimer = null;
  var currentState = null;
  var authToken = '';
  try {
    authToken = window.localStorage ? (window.localStorage.getItem('nova_token') || '') : '';
  } catch (e) {
    authToken = '';
  }

  var loginView = document.getElementById('login-view');
  var deckView = document.getElementById('deck-view');
  var pinDotsEl = document.getElementById('pin-dots');
  var loginErrorEl = document.getElementById('login-error');
  var keypadEl = document.getElementById('keypad');

  var topbarClockEl = document.getElementById('topbar-clock');
  var topbarAlertEl = document.getElementById('topbar-alert');
  var keepAwakeBtn = document.getElementById('btn-keep-awake');
  var logoutBtn = document.getElementById('btn-logout');
  var tabNavEl = document.getElementById('tab-nav');
  var toastEl = document.getElementById('toast');

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function escapeText(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clsAttr(name) {
    return ' cla' + 'ss="' + name + '"';
  }

  function addClass(el, cls) {
    if (!el) return;
    if (el.className.indexOf(cls) === -1) {
      el.className = (el.className ? el.className + ' ' : '') + cls;
    }
  }

  function removeClass(el, cls) {
    if (!el) return;
    var parts = el.className.split(/\s+/);
    var out = [];
    var i;
    for (i = 0; i < parts.length; i++) {
      if (parts[i] && parts[i] !== cls) {
        out.push(parts[i]);
      }
    }
    el.className = out.join(' ');
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.innerHTML = escapeText(msg);
    removeClass(toastEl, 'hidden');
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(function () {
      addClass(toastEl, 'hidden');
    }, 2200);
  }

  function xhrJson(method, url, body, callback) {
    var finalUrl = url;
    if (method === 'GET') {
      finalUrl += (url.indexOf('?') === -1 ? '?' : '&') + '_t=' + (new Date().getTime());
    }
    var xhr = new XMLHttpRequest();
    xhr.open(method, finalUrl, true);
    if (authToken) {
      xhr.setRequestHeader('X-Nova-Token', authToken);
    }
    if (body !== null && body !== undefined) {
      xhr.setRequestHeader('Content-Type', 'application/json');
    }
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var data = null;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch (e) {
        data = {};
      }
      callback(xhr.status, data);
    };
    xhr.onerror = function () {
      callback(0, { error: 'Error de red' });
    };
    xhr.send(body !== null && body !== undefined ? JSON.stringify(body) : null);
  }

  function formatSpeed(bps) {
    var val = typeof bps === 'number' && bps > 0 ? bps : 0;
    if (val < 1024) return Math.round(val) + ' B/s';
    var kb = val / 1024;
    if (kb < 1024) return (kb >= 100 ? Math.round(kb) : kb.toFixed(1)) + ' KB/s';
    var mb = kb / 1024;
    if (mb < 1024) return mb.toFixed(1) + ' MB/s';
    return (mb / 1024).toFixed(2) + ' GB/s';
  }

  function formatCountdown(ms) {
    var totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
    var min = Math.floor(totalSec / 60);
    var sec = totalSec % 60;
    return pad2(min) + ':' + pad2(sec);
  }

  /* ---- Login & Auth ---- */
  function renderPinDots() {
    var out = '';
    var total = Math.max(4, pinValue.length);
    var i;
    for (i = 0; i < total; i++) {
      if (i > 0) out += ' ';
      out += (i < pinValue.length) ? '*' : '&middot;';
    }
    pinDotsEl.innerHTML = out;
  }

  function showLoginView(errMsg) {
    stopPolling();
    addClass(deckView, 'hidden');
    removeClass(loginView, 'hidden');
    pinValue = '';
    renderPinDots();
    loginErrorEl.innerHTML = errMsg ? escapeText(errMsg) : '';
  }

  function showDeckView() {
    addClass(loginView, 'hidden');
    removeClass(deckView, 'hidden');
    loginErrorEl.innerHTML = '';
    startPolling();
  }

  function submitPin() {
    if (!pinValue) {
      loginErrorEl.innerHTML = 'Ingresa el PIN';
      return;
    }
    loginErrorEl.innerHTML = 'Verificando...';
    xhrJson('POST', '/api/auth', { pin: pinValue }, function (status, data) {
      if (status >= 200 && status < 300 && data && data.ok !== false) {
        if (data.token) {
          authToken = data.token;
          try {
            if (window.localStorage) window.localStorage.setItem('nova_token', authToken);
          } catch (e) {}
        }
        pinValue = '';
        renderPinDots();
        showDeckView();
        fetchState();
      } else if (status === 429) {
        pinValue = '';
        renderPinDots();
        loginErrorEl.innerHTML = escapeText((data && data.error) || 'Demasiados intentos. Espera un momento.');
      } else {
        pinValue = '';
        renderPinDots();
        loginErrorEl.innerHTML = escapeText((data && data.error) || 'PIN incorrecto');
      }
    });
  }

  keypadEl.addEventListener('click', function (e) {
    var target = e.target || e.srcElement;
    while (target && target !== keypadEl && !target.getAttribute('data-key')) {
      target = target.parentNode;
    }
    if (!target || !target.getAttribute) return;
    var key = target.getAttribute('data-key');
    if (!key) return;

    loginErrorEl.innerHTML = '';
    if (key === 'back') {
      if (pinValue.length > 0) {
        pinValue = pinValue.slice(0, pinValue.length - 1);
        renderPinDots();
      }
    } else if (key === 'enter') {
      submitPin();
    } else {
      if (pinValue.length < maxPinLength) {
        pinValue += key;
        renderPinDots();
      }
    }
  });

  logoutBtn.addEventListener('click', function () {
    xhrJson('POST', '/api/logout', {}, function () {
      showLoginView('');
    });
  });

  /* ---- Keep Awake ---- */
  function toggleKeepAwake() {
    keepAwakeEnabled = !keepAwakeEnabled;
    if (keepAwakeEnabled) {
      addClass(keepAwakeBtn, 'active');
      keepAwakeBtn.innerHTML = 'Awake: ON';
      if (navigator && navigator.wakeLock && navigator.wakeLock.request) {
        try {
          var req = navigator.wakeLock.request('screen');
          if (req && req.then) {
            req.then(function (lock) {
              wakeLockObj = lock;
            });
          }
        } catch (err) {}
      }
      showToast('Pantalla activa');
    } else {
      removeClass(keepAwakeBtn, 'active');
      keepAwakeBtn.innerHTML = 'Awake: OFF';
      if (wakeLockObj && wakeLockObj.release) {
        try {
          wakeLockObj.release();
        } catch (err2) {}
        wakeLockObj = null;
      }
      showToast('Keep-Awake desactivado');
    }
  }

  keepAwakeBtn.addEventListener('click', toggleKeepAwake);

  /* ---- Tabs ---- */
  function switchTab(tabName) {
    activeTab = tabName;
    var btns = tabNavEl.getElementsByTagName('button');
    var i;
    for (i = 0; i < btns.length; i++) {
      if (btns[i].getAttribute('data-tab') === tabName) {
        addClass(btns[i], 'active');
      } else {
        removeClass(btns[i], 'active');
      }
    }

    var tabs = ['inicio', 'controles', 'productividad', 'monitores'];
    for (i = 0; i < tabs.length; i++) {
      var panel = document.getElementById('tab-' + tabs[i]);
      if (tabs[i] === tabName) {
        removeClass(panel, 'hidden');
      } else {
        addClass(panel, 'hidden');
      }
    }
  }

  tabNavEl.addEventListener('click', function (e) {
    var target = e.target || e.srcElement;
    while (target && target !== tabNavEl && !target.getAttribute('data-tab')) {
      target = target.parentNode;
    }
    if (!target || !target.getAttribute) return;
    var tab = target.getAttribute('data-tab');
    if (tab) switchTab(tab);
  });

  /* ---- Clock ---- */
  function updateLocalClock() {
    var now = new Date();
    var hhmm = pad2(now.getHours()) + ':' + pad2(now.getMinutes());
    var hhmmss = hhmm + ':' + pad2(now.getSeconds());
    if (topbarClockEl) topbarClockEl.innerHTML = hhmm;

    var heroTime = document.getElementById('hero-time');
    var heroDate = document.getElementById('hero-date');
    if (heroTime) heroTime.innerHTML = hhmmss;
    if (heroDate) {
      var days = ['Dom', 'Lun', 'Mar', 'Mie', 'Jue', 'Vie', 'Sab'];
      var months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
      heroDate.innerHTML = days[now.getDay()] + ', ' + now.getDate() + ' ' + months[now.getMonth()] + ' ' + now.getFullYear();
    }
  }

  /* ---- Actions ---- */
  function sendAction(action, payload, onDone) {
    xhrJson('POST', '/api/action', { action: action, payload: payload || {} }, function (status, data) {
      if (status === 401) {
        showLoginView('Sesion expirada');
        return;
      }
      if (status >= 200 && status < 300) {
        if (onDone) onDone(data);
        fetchState();
      } else {
        showToast((data && data.error) || 'Error al ejecutar accion');
      }
    });
  }

  document.getElementById('tab-controles').addEventListener('click', function (e) {
    var target = e.target || e.srcElement;
    while (target && target.id !== 'tab-controles') {
      var action = target.getAttribute ? target.getAttribute('data-action') : null;
      if (action) {
        sendAction(action, {}, function () {
          showToast('Ejecutado: ' + action);
        });
        return;
      }
      var appIdx = target.getAttribute ? target.getAttribute('data-app-idx') : null;
      if (appIdx !== null && appIdx !== undefined && currentState && currentState.dockApps) {
        var app = currentState.dockApps[parseInt(appIdx, 10)];
        if (app) {
          sendAction('launch-app', { name: app.name || '', path: app.path || '', id: app.id || '' }, function () {
            showToast('Abriendo ' + (app.name || 'App'));
          });
        }
        return;
      }
      target = target.parentNode;
    }
  });

  /* ---- Productivity: Countdown & Reminders ---- */
  document.getElementById('btn-cd-start').addEventListener('click', function () {
    sendAction('countdown-start', {});
  });
  document.getElementById('btn-cd-pause').addEventListener('click', function () {
    sendAction('countdown-pause', {});
  });
  document.getElementById('btn-cd-reset').addEventListener('click', function () {
    sendAction('countdown-reset', {});
  });

  document.getElementById('tab-productividad').addEventListener('click', function (e) {
    var target = e.target || e.srcElement;
    while (target && target.id !== 'tab-productividad') {
      var mins = target.getAttribute ? target.getAttribute('data-minutes') : null;
      if (mins) {
        var ms = parseInt(mins, 10) * 60 * 1000;
        sendAction('countdown-start', { durationMs: ms });
        return;
      }
      var remId = target.getAttribute ? target.getAttribute('data-rem-id') : null;
      if (remId) {
        sendAction('reminders-toggle', { id: remId });
        return;
      }
      target = target.parentNode;
    }
  });

  document.getElementById('reminder-form').addEventListener('submit', function (e) {
    if (e && e.preventDefault) e.preventDefault();
    var timeInput = document.getElementById('reminder-time');
    var textInput = document.getElementById('reminder-text');
    var timeVal = (timeInput.value || '').replace(/^\s+|\s+$/g, '');
    var textVal = (textInput.value || '').replace(/^\s+|\s+$/g, '');
    if (!/^\d{2}:\d{2}$/.test(timeVal)) {
      showToast('Hora invalida (HH:MM)');
      return;
    }
    if (!textVal) {
      showToast('Escribe un recordatorio');
      return;
    }
    sendAction('reminders-add', { time: timeVal, text: textVal }, function () {
      textInput.value = '';
      showToast('Recordatorio agregado');
    });
  });

  /* ---- Virtual Screen (Fase 3) ---- */
  var screenOverlay = document.getElementById('screen-overlay');
  var screenToolbar = document.getElementById('screen-toolbar');
  var screenImg = document.getElementById('screen-stream');
  var previewBox = document.getElementById('screen-preview-box');
  var previewImg = document.getElementById('screen-preview-img');
  var rightClickMode = false;
  var streamActiveUrl = '';
  var toolbarHideTimer = null;

  function buildStreamUrl(tag) {
    var u = '/api/screen/stream?' + tag + '=' + (new Date().getTime());
    if (authToken) u += '&token=' + encodeURIComponent(authToken);
    return u;
  }

  function showToolbarBriefly() {
    if (!screenToolbar) return;
    removeClass(screenToolbar, 'hidden');
    if (toolbarHideTimer) clearTimeout(toolbarHideTimer);
    toolbarHideTimer = setTimeout(function () {
      addClass(screenToolbar, 'hidden');
    }, 3200);
  }

  function openScreenOverlay() {
    screenImg.src = buildStreamUrl('t');
    screenOverlay.className = 'screen-overlay';
    if (screenToolbar) addClass(screenToolbar, 'hidden');
    try {
      if (screenOverlay.requestFullscreen) {
        screenOverlay.requestFullscreen();
      } else if (screenOverlay.webkitRequestFullscreen) {
        screenOverlay.webkitRequestFullscreen();
      }
    } catch (e) {}
  }

  function closeScreenOverlay() {
    if (toolbarHideTimer) clearTimeout(toolbarHideTimer);
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen();
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch (e) {}
    screenOverlay.className = 'screen-overlay hidden';
    screenImg.src = '';
  }

  function sendScreenInputFromEl(el, type, clientX, clientY) {
    var rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    var nx = (clientX - rect.left) / rect.width;
    var ny = (clientY - rect.top) / rect.height;
    if (nx < 0) nx = 0;
    if (nx > 1) nx = 1;
    if (ny < 0) ny = 0;
    if (ny > 1) ny = 1;

    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/screen/input', true);
    if (authToken) xhr.setRequestHeader('X-Nova-Token', authToken);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(JSON.stringify({ type: type, x: nx, y: ny }));
  }

  document.getElementById('btn-virtual-screen').addEventListener('click', function () {
    var resSel = document.getElementById('screen-resolution');
    var modeSel = document.getElementById('screen-mode');
    var resolution = resSel ? resSel.value : '1024x600';
    var mirrorMain = modeSel ? (modeSel.value === 'mirror') : false;
    sendAction('virtual-screen-toggle', { resolution: resolution, mirrorMain: mirrorMain }, function () {
      fetchState();
    });
  });

  document.getElementById('btn-open-screen-view').addEventListener('click', function () {
    openScreenOverlay();
  });

  document.getElementById('btn-screen-close').addEventListener('click', function (e) {
    if (e && e.stopPropagation) e.stopPropagation();
    closeScreenOverlay();
  });

  document.getElementById('btn-screen-rclick').addEventListener('click', function (e) {
    if (e && e.stopPropagation) e.stopPropagation();
    rightClickMode = !rightClickMode;
    showToolbarBriefly();
    showToast(rightClickMode ? 'Próximo toque: Clic derecho' : 'Modo clic normal');
  });

  screenImg.addEventListener('click', function (e) {
    showToolbarBriefly();
    var type = rightClickMode ? 'rightClick' : 'click';
    rightClickMode = false;
    sendScreenInputFromEl(screenImg, type, e.clientX, e.clientY);
  });

  if (previewImg) {
    previewImg.addEventListener('click', function (e) {
      sendScreenInputFromEl(previewImg, 'click', e.clientX, e.clientY);
    });
  }

  var inicioDockEl = document.getElementById('inicio-dock-list');
  if (inicioDockEl) {
    inicioDockEl.addEventListener('click', function (e) {
      var t = e.target || e.srcElement;
      while (t && t !== inicioDockEl && !t.getAttribute('data-app-name')) {
        t = t.parentNode;
      }
      if (!t || !t.getAttribute) return;
      var appName = t.getAttribute('data-app-name');
      var appPath = t.getAttribute('data-app-path');
      if (appName) {
        sendAction('launch-app', { name: appName, appPath: appPath });
      }
    });
  }

  var tendederoListEl = document.getElementById('tendedero-list');
  if (tendederoListEl) {
    tendederoListEl.addEventListener('click', function (e) {
      var t = e.target || e.srcElement;
      while (t && t !== tendederoListEl && !t.getAttribute('data-tend-text')) {
        t = t.parentNode;
      }
      if (!t || !t.getAttribute) return;
      var txt = t.getAttribute('data-tend-text');
      if (txt) {
        sendAction('tendedero-copy', { text: txt });
      }
    });
  }

  /* ---- Render State ---- */
  function renderState(state) {
    currentState = state || {};
    var vdisp = state.virtualDisplay || {};
    var btnVirtual = document.getElementById('btn-virtual-screen');
    var btnOpenScreen = document.getElementById('btn-open-screen-view');
    var vStatus = document.getElementById('virtual-screen-status');
    if (btnVirtual && btnOpenScreen && vStatus) {
      if (vdisp.active) {
        btnVirtual.innerHTML = 'Detener Pantalla';
        btnVirtual.className = 'deck-btn deck-btn-rose full-btn';
        btnOpenScreen.className = 'deck-btn deck-btn-emerald full-btn';
        vStatus.innerHTML = 'Activo (' + (vdisp.mirrorMain ? 'Espejo' : 'Extendido') + ' ' + (vdisp.resolution || '1024x600') + ')';
        if (previewBox && previewImg) {
          previewBox.className = 'screen-preview-box';
          if (!streamActiveUrl) {
            streamActiveUrl = buildStreamUrl('p');
            previewImg.src = streamActiveUrl;
          }
        }
      } else {
        btnVirtual.innerHTML = 'Activar Pantalla';
        btnVirtual.className = 'deck-btn deck-btn-cyan full-btn';
        btnOpenScreen.className = 'deck-btn deck-btn-emerald full-btn hidden';
        vStatus.innerHTML = 'Inactivo';
        if (previewBox && previewImg) {
          previewBox.className = 'screen-preview-box hidden';
          if (streamActiveUrl) {
            streamActiveUrl = '';
            previewImg.src = '';
          }
        }
      }
    }
    var metrics = state.metrics || state.system || {};
    var weather = state.weather || {};
    var ping = state.ping || {};
    var zabbix = state.zabbix || {};
    var countdown = state.countdown || {};
    var reminders = state.reminders || [];
    var dockApps = state.dockApps || [];

    // Topbar alert
    var hasPingAlert = Boolean(ping.hasAnyAlert);
    var hasZabbixAlert = Boolean(zabbix.hasAlert);
    if (hasPingAlert || hasZabbixAlert) {
      removeClass(topbarAlertEl, 'hidden');
    } else {
      addClass(topbarAlertEl, 'hidden');
    }

    // Weather
    document.getElementById('weather-emoji').innerHTML = escapeText(weather.emoji || '&#9728;&#65039;');
    var tempText = (weather.temp !== undefined && weather.temp !== null) ? Math.round(weather.temp) + '&deg;' : '--&deg;';
    document.getElementById('weather-temp').innerHTML = tempText;
    var cityPart = weather.city ? weather.city + ' · ' : '';
    document.getElementById('weather-label').innerHTML = escapeText(cityPart + (weather.label || 'Sin datos'));

    // Metrics
    var cpu = Math.round(metrics.cpuPct || 0);
    var ram = Math.round(metrics.ramPct || 0);
    var bat = (metrics.batteryPct !== undefined && metrics.batteryPct !== null) ? Math.round(metrics.batteryPct) : 100;

    document.getElementById('metric-cpu').innerHTML = cpu + '%';
    document.getElementById('bar-cpu').style.width = Math.min(100, Math.max(2, cpu)) + '%';

    document.getElementById('metric-ram').innerHTML = ram + '%';
    document.getElementById('bar-ram').style.width = Math.min(100, Math.max(2, ram)) + '%';

    document.getElementById('metric-battery').innerHTML = bat + '%';
    document.getElementById('metric-battery-sub').innerHTML = metrics.batteryCharging ? 'Cargando' : (metrics.batteryPluggedIn ? 'Conectado' : 'En bateria');

    document.getElementById('metric-net-down').innerHTML = '&#8595; ' + formatSpeed(metrics.downBps);
    document.getElementById('metric-net-up').innerHTML = '&#8593; ' + formatSpeed(metrics.upBps);

    // Ping summary card
    var pingCard = document.getElementById('summary-ping-card');
    var pingBadge = document.getElementById('summary-ping-badge');
    var pingItems = ping.items || [];
    if (hasPingAlert) {
      addClass(pingCard, 'card-alert');
      pingBadge.className = 'status-dot dot-alert';
      document.getElementById('summary-ping-main').innerHTML = (ping.alertCount || 1) + ' alerta(s)';
    } else {
      removeClass(pingCard, 'card-alert');
      pingBadge.className = 'status-dot ' + (pingItems.length ? 'dot-ok' : 'dot-muted');
      var firstPing = pingItems[0];
      document.getElementById('summary-ping-main').innerHTML = firstPing && firstPing.lastMs !== null && firstPing.lastMs !== undefined
        ? firstPing.lastMs + ' ms'
        : (pingItems.length ? 'Activo' : 'Sin destinos');
    }
    document.getElementById('summary-ping-sub').innerHTML = (ping.activeCount || 0) + ' activos / ' + pingItems.length + ' total';

    // Zabbix summary card
    var zabCard = document.getElementById('summary-zabbix-card');
    var zabBadge = document.getElementById('summary-zabbix-badge');
    var zabProblems = zabbix.problems || [];
    if (hasZabbixAlert) {
      addClass(zabCard, 'card-alert');
      zabBadge.className = 'status-dot dot-alert';
      document.getElementById('summary-zabbix-main').innerHTML = (zabbix.totalProblems || zabProblems.length) + ' alarma(s)';
      document.getElementById('summary-zabbix-sub').innerHTML = (zabbix.criticalCount || 0) + ' criticas';
    } else {
      removeClass(zabCard, 'card-alert');
      zabBadge.className = 'status-dot ' + (zabbix.configured ? 'dot-ok' : 'dot-muted');
      document.getElementById('summary-zabbix-main').innerHTML = zabbix.configured ? 'Todo OK' : 'No configurado';
      document.getElementById('summary-zabbix-sub').innerHTML = zabbix.configured ? '0 problemas' : 'Configura en Mac';
    }

    // Dock Apps
    var dockEl = document.getElementById('dock-apps-list');
    if (dockApps.length === 0) {
      dockEl.innerHTML = '<div' + clsAttr('empty-state') + '>No hay aplicaciones fijadas</div>';
    } else {
      var dockHtml = '';
      var i;
      for (i = 0; i < dockApps.length; i++) {
        var appName = dockApps[i].name || dockApps[i].label || ('App ' + (i + 1));
        dockHtml += '<button type="button"' + clsAttr('dock-app-btn') + ' data-app-idx="' + i + '">' + escapeText(appName) + '</button>';
      }
      dockEl.innerHTML = dockHtml;
    }

    // Countdown
    document.getElementById('countdown-display').innerHTML = formatCountdown(countdown.remainingMs);
    document.getElementById('countdown-status').innerHTML = countdown.running ? 'En curso' : 'En pausa';

    // Reminders
    var remEl = document.getElementById('reminders-list');
    if (reminders.length === 0) {
      remEl.innerHTML = '<div' + clsAttr('empty-state') + '>Sin recordatorios</div>';
    } else {
      var remHtml = '';
      for (i = 0; i < reminders.length; i++) {
        var r = reminders[i];
        var isChecked = Boolean(r.enabled);
        remHtml += '<div' + clsAttr('reminder-item') + '>';
        remHtml += '  <div' + clsAttr('reminder-check-wrap') + '><button type="button"' + clsAttr('reminder-check' + (isChecked ? ' checked' : '')) + ' data-rem-id="' + escapeText(r.id) + '">' + (isChecked ? '&#10003;' : '') + '</button></div>';
        remHtml += '  <div' + clsAttr('reminder-body') + '><span' + clsAttr('reminder-time-badge') + '>' + escapeText(r.time) + '</span><span' + clsAttr('reminder-text' + (isChecked ? '' : ' disabled')) + '>' + escapeText(r.text) + '</span></div>';
        remHtml += '</div>';
      }
      remEl.innerHTML = remHtml;
    }

    // Monitors Tab: Full Ping List
    var pingListEl = document.getElementById('ping-list');
    if (pingItems.length === 0) {
      pingListEl.innerHTML = '<div' + clsAttr('empty-state') + '>Sin destinos configurados</div>';
    } else {
      var pHtml = '';
      for (i = 0; i < pingItems.length; i++) {
        var p = pingItems[i];
        var pAlert = Boolean(p.hasAlert);
        var msText = (p.lastMs !== null && p.lastMs !== undefined) ? (p.lastMs + ' ms') : '--';
        var lossText = (p.lossPct !== undefined && p.lossPct !== null) ? (p.lossPct + '% perdida') : '0% perdida';
        var ipText = p.resolvedIp ? ('IP: ' + p.resolvedIp + ' · ') : '';
        var reasonText = p.alertReason ? (' · ' + p.alertReason) : '';
        pHtml += '<div' + clsAttr('monitor-item' + (pAlert ? ' item-alert' : '')) + '>';
        pHtml += '  <div' + clsAttr('monitor-top') + '><span' + clsAttr('monitor-name') + '>' + escapeText(p.target || p.id) + '</span><span' + clsAttr('monitor-ms') + '>' + escapeText(msText) + '</span></div>';
        pHtml += '  <div' + clsAttr('monitor-meta') + '>' + escapeText(ipText + lossText + reasonText) + '</div>';
        pHtml += '</div>';
      }
      pingListEl.innerHTML = pHtml;
    }

    // Monitors Tab: Full Zabbix List
    var zabListEl = document.getElementById('zabbix-list');
    if (zabProblems.length === 0) {
      zabListEl.innerHTML = '<div' + clsAttr('empty-state') + '>Sin problemas activos</div>';
    } else {
      var zHtml = '';
      for (i = 0; i < zabProblems.length; i++) {
        var zp = zabProblems[i];
        var sev = Number(zp.severity || 0);
        var sevCls = sev >= 4 ? 'sev-high' : (sev >= 2 ? 'sev-warn' : 'sev-info');
        var sevLabel = zp.severityLabel || ('Sev ' + sev);
        zHtml += '<div' + clsAttr('monitor-item' + (sev >= 4 ? ' item-alert' : '')) + '>';
        zHtml += '  <div' + clsAttr('monitor-top') + '><span' + clsAttr('monitor-name') + '><span' + clsAttr('sev-badge ' + sevCls) + '>' + escapeText(sevLabel) + '</span>' + escapeText(zp.name || 'Problema') + '</span></div>';
        zHtml += '  <div' + clsAttr('monitor-meta') + '>' + escapeText((zp.host || 'Host') + (zp.timeLabel ? ' · ' + zp.timeLabel : '')) + '</div>';
        zHtml += '</div>';
      }
      zabListEl.innerHTML = zHtml;
    }

    // Inicio Tab: Barra de Tareas
    if (inicioDockEl) {
      if (dockApps.length === 0) {
        inicioDockEl.innerHTML = '<div' + clsAttr('empty-state') + '>Sin aplicaciones abiertas o fijadas</div>';
      } else {
        var idockHtml = '';
        for (i = 0; i < dockApps.length; i++) {
          var da = dockApps[i];
          var dName = da.name || 'App';
          var dInit = dName.charAt(0).toUpperCase();
          idockHtml += '<button type="button"' + clsAttr('dock-btn') + ' data-app-name="' + escapeText(dName) + '" data-app-path="' + escapeText(da.path || '') + '">';
          idockHtml += '<span' + clsAttr('dock-badge') + '>' + escapeText(dInit) + '</span>' + escapeText(dName);
          idockHtml += '</button>';
        }
        inicioDockEl.innerHTML = idockHtml;
      }
    }

    // Inicio Tab: Tendedero (Text + Image captures)
    var tendItems = state.tendedero || [];
    if (tendederoListEl) {
      if (tendItems.length === 0) {
        tendederoListEl.innerHTML = '<div' + clsAttr('empty-state') + '>Sin capturas recientes</div>';
      } else {
        var tHtml = '';
        var tLimit = Math.min(tendItems.length, 8);
        for (i = 0; i < tLimit; i++) {
          var ti = tendItems[i];
          if (ti.type === 'text' && ti.text) {
            tHtml += '<div' + clsAttr('tend-card') + ' data-tend-text="' + escapeText(ti.text) + '">';
            tHtml += '<span' + clsAttr('tend-badge tend-badge-txt') + '>Texto (Toc&aacute; para copiar al Mac)</span>';
            tHtml += '<div' + clsAttr('tend-text') + '>' + escapeText(ti.text) + '</div>';
            tHtml += '</div>';
          } else if (ti.filePath) {
            var imgSrc = '/api/tendedero/image?path=' + encodeURIComponent(ti.filePath) + (authToken ? '&token=' + encodeURIComponent(authToken) : '');
            tHtml += '<div' + clsAttr('tend-card') + '>';
            tHtml += '<span' + clsAttr('tend-badge tend-badge-img') + '>' + escapeText(ti.fileName || 'Imagen') + '</span>';
            tHtml += '<img' + clsAttr('tend-img') + ' src="' + imgSrc + '" alt="Captura">';
            tHtml += '</div>';
          }
        }
        tendederoListEl.innerHTML = tHtml;
      }
    }
  }

  /* ---- Polling ---- */
  function fetchState() {
    xhrJson('GET', '/api/state', null, function (status, data) {
      if (status === 401) {
        showLoginView('');
        return;
      }
      if (status >= 200 && status < 300 && data) {
        renderState(data);
      }
    });
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(fetchState, 2000);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  /* ---- Init ---- */
  updateLocalClock();
  clockTimer = setInterval(updateLocalClock, 1000);

  // Check if session cookie is already valid on page load
  xhrJson('GET', '/api/state', null, function (status, data) {
    if (status >= 200 && status < 300 && data) {
      showDeckView();
      renderState(data);
    } else {
      showLoginView('');
    }
  });
})();
