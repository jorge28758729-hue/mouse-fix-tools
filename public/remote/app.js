(() => {
  'use strict';

  let pinValue = '';
  const maxPinLength = 6;
  let activeTab = 'inicio';
  let pollTimer = null;
  let clockTimer = null;
  let keepAwakeEnabled = false;
  let wakeLockObj = null;
  let toastTimer = null;
  let authToken = '';
  try {
    authToken = localStorage.getItem('nova_token') || '';
  } catch {}

  const loginView = document.getElementById('login-view');
  const deckView = document.getElementById('deck-view');
  const pinDotsEl = document.getElementById('pin-dots');
  const loginErrorEl = document.getElementById('login-error');
  const keypadEl = document.getElementById('keypad');

  const topbarClockEl = document.getElementById('topbar-clock');
  const topbarWeatherEl = document.getElementById('topbar-weather');
  const topbarAlertEl = document.getElementById('topbar-alert');
  const keepAwakeBtn = document.getElementById('btn-keep-awake');
  const logoutBtn = document.getElementById('btn-logout');
  const tabNavEl = document.getElementById('tab-nav');
  const floatingDockEl = document.getElementById('floating-dock');
  const dockWrapperEl = document.getElementById('dock-wrapper');
  const tendederoListEl = document.getElementById('tendedero-list');
  const tendederoPanelEl = document.getElementById('tendedero-panel');
  const tendederoModalEl = document.getElementById('tendedero-modal');
  const tmGridEl = document.getElementById('tm-grid');
  const toastEl = document.getElementById('toast');
  const weatherModalEl = document.getElementById('weather-modal');
  let dockHideTimer = null;
  let latestWeatherData = null;
  let latestTendederoItems = [];
  let selectedWeatherDayIdx = 0;

  const pad2 = (n) => (n < 10 ? `0${n}` : String(n));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2200);
  }

  async function apiJson(method, url, body) {
    const finalUrl = method === 'GET' ? `${url}${url.includes('?') ? '&' : '?'}_t=${Date.now()}` : url;
    const headers = {};
    if (authToken) headers['X-Nova-Token'] = authToken;
    if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json';

    try {
      const res = await fetch(finalUrl, {
        method,
        headers,
        body: body !== undefined && body !== null ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data };
    } catch {
      return { status: 0, data: { error: 'Error de red' } };
    }
  }

  function formatSpeed(bps) {
    const val = typeof bps === 'number' && bps > 0 ? bps : 0;
    if (val < 1024) return `${Math.round(val)} B/s`;
    const kb = val / 1024;
    if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB/s`;
    const mb = kb / 1024;
    if (mb < 1024) return `${mb.toFixed(1)} MB/s`;
    return `${(mb / 1024).toFixed(2)} GB/s`;
  }

  function formatCountdown(ms) {
    const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${pad2(min)}:${pad2(sec)}`;
  }

  /* ---- Login & PIN ---- */
  function renderPinDots() {
    const total = Math.max(4, pinValue.length);
    const chars = [];
    for (let i = 0; i < total; i++) {
      chars.push(i < pinValue.length ? '*' : '·');
    }
    pinDotsEl.textContent = chars.join(' ');
  }

  function showLoginView(errMsg = '') {
    stopPolling();
    deckView.classList.add('hidden');
    loginView.classList.remove('hidden');
    pinValue = '';
    renderPinDots();
    loginErrorEl.textContent = errMsg;
  }

  function showDeckView() {
    loginView.classList.add('hidden');
    deckView.classList.remove('hidden');
    loginErrorEl.textContent = '';
    startPolling();
  }

  async function submitPin() {
    if (!pinValue) {
      loginErrorEl.textContent = 'Ingresá el PIN';
      return;
    }
    loginErrorEl.textContent = 'Verificando...';
    const { status, data } = await apiJson('POST', '/api/auth', { pin: pinValue });
    pinValue = '';
    renderPinDots();
    if (status >= 200 && status < 300 && data?.ok !== false) {
      if (data?.token) {
        authToken = data.token;
        try { localStorage.setItem('nova_token', authToken); } catch {}
      }
      showDeckView();
      fetchState();
    } else {
      loginErrorEl.textContent = data?.error || (status === 429 ? 'Demasiados intentos.' : 'PIN incorrecto');
    }
  }

  keypadEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-key]');
    if (!btn) return;
    const key = btn.getAttribute('data-key');
    if (key === 'back') {
      pinValue = pinValue.slice(0, -1);
      renderPinDots();
    } else if (key === 'enter') {
      submitPin();
    } else if (pinValue.length < maxPinLength) {
      pinValue += key;
      renderPinDots();
    }
  });

  /* ---- Actions & Tabs ---- */
  async function sendAction(action, payload = {}, cb) {
    const { status, data } = await apiJson('POST', '/api/action', { action, payload });
    if (status === 401) {
      showLoginView('Sesión expirada');
      return;
    }
    if (status >= 200 && status < 300 && data?.ok !== false) {
      showToast(data?.message || 'Listo');
      if (cb) cb(data);
    } else {
      showToast(data?.error || 'Error al ejecutar');
    }
  }

  function switchTab(nextTab) {
    if (!nextTab) return;
    activeTab = nextTab;
    tabNavEl.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-tab') === activeTab);
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('hidden', p.id !== `tab-${activeTab}`);
    });
  }

  tabNavEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    switchTab(btn.getAttribute('data-tab'));
  });

  const monitorModalEl = document.getElementById('monitor-modal');
  const mmBodyEl = document.getElementById('mm-body');
  let latestMetricsState = {};
  let monitorModalTab = 'cpu';
  let mmProcesses = [];
  let mmWifiStatus = null;
  let mmWifiNetworks = [];
  let mmWifiPromptSsid = '';

  function formatBytesMem(bytes) {
    const v = Number(bytes) || 0;
    const mb = v / (1024 * 1024);
    if (mb < 1024) return `${Math.round(mb)} MB`;
    return `${(mb / 1024).toFixed(2)} GB`;
  }

  function renderMonitorModal() {
    if (!monitorModalEl || monitorModalEl.classList.contains('hidden')) return;
    monitorModalEl.querySelectorAll('[data-mm-tab]').forEach((b) => {
      const active = b.getAttribute('data-mm-tab') === monitorModalTab;
      b.style.background = active ? 'rgba(34,211,238,0.28)' : '';
      b.style.borderColor = active ? 'rgba(34,211,238,0.6)' : '';
      b.style.color = active ? '#fff' : '';
    });

    const m = latestMetricsState || {};
    if (monitorModalTab === 'cpu' || monitorModalTab === 'ram') {
      const isCpu = monitorModalTab === 'cpu';
      const pct = Math.round(isCpu ? (m.cpuPct || 0) : (m.ramPct || 0));
      const sub = isCpu
        ? 'Uso total de CPU'
        : `${formatBytesMem(m.ramUsedBytes)} / ${formatBytesMem(m.ramTotalBytes)}`;
      const extraBtn = !isCpu
        ? `<button type="button" class="mini-btn" id="mm-trim-chrome">Liberar Chrome</button>`
        : '';
      const rows = mmProcesses.length === 0
        ? '<div class="empty-state">Cargando procesos...</div>'
        : mmProcesses.map((p) => `
          <div class="monitor-item" style="padding:8px 10px;">
            <div class="monitor-top">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.name || 'Proceso')} <span style="opacity:.5;font-size:10px;">#${p.pid}</span></span>
              <span style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                <span>${isCpu ? `${(Number(p.cpuPct) || 0).toFixed(1)}%` : formatBytesMem(p.memBytes)}</span>
                ${p.protected ? '' : `<button type="button" class="mini-btn mini-btn-rose" data-mm-kill="${esc(p.pid)}">×</button>`}
              </span>
            </div>
          </div>
        `).join('');
      mmBodyEl.innerHTML = `
        <div class="monitor-item">
          <div class="monitor-top"><span>${esc(sub)}</span><span>${pct}% ${extraBtn}</span></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">${rows}</div>
      `;
      return;
    }

    if (monitorModalTab === 'battery') {
      const pct = m.batteryPct ?? 100;
      const st = m.batteryCharging ? 'Cargando' : (m.batteryPluggedIn ? 'Conectado' : 'En batería');
      const rem = m.batteryTimeRemainingMin > 0
        ? `${Math.floor(m.batteryTimeRemainingMin / 60)}h ${String(m.batteryTimeRemainingMin % 60).padStart(2, '0')}m restantes`
        : st;
      mmBodyEl.innerHTML = `
        <div class="monitor-item">
          <div class="monitor-top"><span>Batería</span><span>${pct}%</span></div>
          <div class="monitor-meta">${esc(rem)}</div>
        </div>
        <div class="monitor-item">
          <div class="monitor-top"><span>Estado</span><span>${esc(st)}</span></div>
          <div class="monitor-meta">Salud: ${m.batteryHealthPct ?? 100}% · Ciclos: ${m.batteryCycleCount ?? 0}</div>
        </div>
      `;
      return;
    }

    // net & wifi
    const wifiTitle = mmWifiStatus?.connected
      ? `${mmWifiStatus.ssid} (${mmWifiStatus.signalPct}%)`
      : (mmWifiStatus?.available === false ? 'Sin adaptador Wi-Fi' : 'Desconectado');
    const netItems = mmWifiNetworks.map((n) => `
      <div class="monitor-item" style="padding:8px 10px;">
        <div class="monitor-top">
          <span>${n.secured ? '🔒 ' : ''}${esc(n.ssid)} ${n.connected ? '<span style="color:#34d399;font-size:10px;">(Conectada)</span>' : (n.saved ? '<span style="opacity:.6;font-size:10px;">(Guardada)</span>' : '')}</span>
          <span>${n.signalPct}% ${n.connected ? '' : `<button type="button" class="mini-btn" data-wifi-conn="${esc(n.ssid)}" data-wifi-saved="${n.saved ? '1' : '0'}" data-wifi-sec="${n.secured ? '1' : '0'}">Conectar</button>`}</span>
        </div>
        ${mmWifiPromptSsid === n.ssid ? `
          <div style="display:flex;gap:6px;margin-top:6px;">
            <input type="password" id="mm-wifi-pass" class="text-input" placeholder="Contraseña Wi-Fi" style="margin-bottom:0;flex:1;">
            <button type="button" class="deck-btn deck-btn-emerald" id="mm-wifi-join" data-ssid="${esc(n.ssid)}">Unirse</button>
          </div>
        ` : ''}
      </div>
    `).join('');

    mmBodyEl.innerHTML = `
      <div class="monitor-item">
        <div class="monitor-top"><span>Velocidad</span><span>↓ ${esc(formatSpeed(m.downBps))} · ↑ ${esc(formatSpeed(m.upBps))}</span></div>
        <div class="monitor-meta">Interfaz: ${esc(m.iface || 'en0')} · Sesión: ↓ ${esc(formatBytesMem(m.totalDownBytes))} / ↑ ${esc(formatBytesMem(m.totalUpBytes))}</div>
      </div>
      <div class="monitor-item">
        <div class="monitor-top">
          <span>Wi-Fi: ${esc(wifiTitle)}</span>
          <span style="display:flex;gap:6px;">
            ${mmWifiStatus?.connected ? '<button type="button" class="mini-btn mini-btn-rose" id="mm-wifi-disc">Desconectar</button>' : ''}
            <button type="button" class="mini-btn" id="mm-wifi-scan">Escanear</button>
          </span>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">${netItems}</div>
    `;
  }

  async function loadMonitorModalData() {
    if (monitorModalTab === 'cpu' || monitorModalTab === 'ram') {
      const res = await apiJson('POST', '/api/action', { action: 'get-processes', payload: { sortBy: monitorModalTab } });
      if (res.data?.ok && Array.isArray(res.data.processes)) {
        mmProcesses = res.data.processes;
        renderMonitorModal();
      }
    } else if (monitorModalTab === 'net') {
      const res = await apiJson('POST', '/api/action', { action: 'wifi-get-status', payload: {} });
      if (res.data) {
        mmWifiStatus = res.data;
        renderMonitorModal();
      }
    }
  }

  function openMonitorModal(tab) {
    monitorModalTab = tab || 'cpu';
    mmProcesses = [];
    mmWifiPromptSsid = '';
    monitorModalEl?.classList.remove('hidden');
    renderMonitorModal();
    loadMonitorModalData();
  }

  document.getElementById('metric-card-cpu')?.addEventListener('click', () => openMonitorModal('cpu'));
  document.getElementById('metric-card-ram')?.addEventListener('click', () => openMonitorModal('ram'));
  document.getElementById('metric-card-battery')?.addEventListener('click', () => openMonitorModal('battery'));
  document.getElementById('metric-card-net')?.addEventListener('click', () => openMonitorModal('net'));

  document.getElementById('btn-mm-close')?.addEventListener('click', () => monitorModalEl?.classList.add('hidden'));
  monitorModalEl?.addEventListener('click', async (e) => {
    if (e.target === monitorModalEl) {
      monitorModalEl.classList.add('hidden');
      return;
    }
    const tabBtn = e.target.closest('[data-mm-tab]');
    if (tabBtn) {
      monitorModalTab = tabBtn.getAttribute('data-mm-tab');
      mmProcesses = [];
      renderMonitorModal();
      loadMonitorModalData();
      return;
    }
    if (e.target.id === 'mm-trim-chrome') {
      sendAction('optimize-chrome', {}, () => loadMonitorModalData());
      return;
    }
    const killBtn = e.target.closest('[data-mm-kill]');
    if (killBtn) {
      const pid = Number(killBtn.getAttribute('data-mm-kill'));
      sendAction('kill-process', { pid }, () => loadMonitorModalData());
      return;
    }
    if (e.target.id === 'mm-wifi-scan') {
      showToast('Escaneando Wi-Fi...');
      const res = await apiJson('POST', '/api/action', { action: 'wifi-scan', payload: {} });
      if (res.data?.status) mmWifiStatus = res.data.status;
      if (Array.isArray(res.data?.networks)) mmWifiNetworks = res.data.networks;
      renderMonitorModal();
      return;
    }
    if (e.target.id === 'mm-wifi-disc') {
      const res = await apiJson('POST', '/api/action', { action: 'wifi-disconnect', payload: {} });
      if (res.data?.status) mmWifiStatus = res.data.status;
      mmWifiNetworks = mmWifiNetworks.map((n) => ({ ...n, connected: false }));
      renderMonitorModal();
      return;
    }
    const connBtn = e.target.closest('[data-wifi-conn]');
    if (connBtn) {
      const ssid = connBtn.getAttribute('data-wifi-conn');
      const saved = connBtn.getAttribute('data-wifi-saved') === '1';
      const secured = connBtn.getAttribute('data-wifi-sec') === '1';
      if (!saved && secured) {
        mmWifiPromptSsid = mmWifiPromptSsid === ssid ? '' : ssid;
        renderMonitorModal();
        return;
      }
      const res = await apiJson('POST', '/api/action', { action: 'wifi-connect', payload: { ssid, isOpen: !secured } });
      if (res.data?.ok) {
        showToast(`Conectado a ${ssid}`);
        mmWifiStatus = res.data.status || mmWifiStatus;
        const sc = await apiJson('POST', '/api/action', { action: 'wifi-scan', payload: {} });
        if (Array.isArray(sc.data?.networks)) mmWifiNetworks = sc.data.networks;
        renderMonitorModal();
      } else {
        showToast(res.data?.error || 'Error al conectar');
      }
      return;
    }
    if (e.target.id === 'mm-wifi-join') {
      const ssid = e.target.getAttribute('data-ssid');
      const password = document.getElementById('mm-wifi-pass')?.value || '';
      const res = await apiJson('POST', '/api/action', { action: 'wifi-connect', payload: { ssid, password, isOpen: false } });
      if (res.data?.ok) {
        mmWifiPromptSsid = '';
        showToast(`Conectado a ${ssid}`);
        mmWifiStatus = res.data.status || mmWifiStatus;
        const sc = await apiJson('POST', '/api/action', { action: 'wifi-scan', payload: {} });
        if (Array.isArray(sc.data?.networks)) mmWifiNetworks = sc.data.networks;
        renderMonitorModal();
      } else {
        showToast(res.data?.error || 'Error al conectar');
      }
    }
  });

  ['summary-ping-card', 'summary-zabbix-card', 'summary-ott-card', 'summary-gmail-card'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => switchTab('monitores'));
  });

  document.getElementById('gmail-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-gmail-dismiss]');
    if (btn) {
      sendAction('gmail-dismiss', { id: btn.getAttribute('data-gmail-dismiss') }, () => fetchState());
    }
  });

  document.getElementById('btn-gmail-restore')?.addEventListener('click', () => {
    sendAction('gmail-restore', {}, () => fetchState());
  });

  deckView.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    sendAction(btn.getAttribute('data-action'), {});
  });

  async function acquireWakeLock() {
    if (!navigator.wakeLock?.request) return false;
    try {
      wakeLockObj = await navigator.wakeLock.request('screen');
      return true;
    } catch {
      return false;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && keepAwakeEnabled) {
      acquireWakeLock();
    }
  });

  keepAwakeBtn.addEventListener('click', async () => {
    keepAwakeEnabled = !keepAwakeEnabled;
    keepAwakeBtn.classList.toggle('active', keepAwakeEnabled);
    if (keepAwakeEnabled) {
      const ok = await acquireWakeLock();
      showToast(ok ? 'Pantalla activa' : 'WakeLock requiere HTTPS en móvil');
    } else {
      try { await wakeLockObj?.release(); } catch {}
      wakeLockObj = null;
      showToast('Awake desactivado');
    }
  });

  logoutBtn.addEventListener('click', async () => {
    await apiJson('POST', '/api/logout', {});
    authToken = '';
    try { localStorage.removeItem('nova_token'); } catch {}
    showLoginView('');
  });

  /* ---- Auto-hide Floating Dock ---- */
  function revealDock() {
    if (!dockWrapperEl) return;
    dockWrapperEl.classList.remove('dock-hidden');
    if (dockHideTimer) clearTimeout(dockHideTimer);
    dockHideTimer = setTimeout(() => {
      dockWrapperEl.classList.add('dock-hidden');
    }, 3500);
  }
  ['touchstart', 'pointerdown', 'mousemove', 'click'].forEach((evt) => {
    document.addEventListener(evt, revealDock, { passive: true });
  });

  /* ---- Fullscreen Whole Deck ---- */
  document.getElementById('btn-deck-fullscreen')?.addEventListener('click', () => {
    const docEl = document.documentElement;
    const isFs = document.fullscreenElement || document.webkitFullscreenElement;
    const reqFs = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
    const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
    if (!reqFs) {
      showToast('En iPhone: Compartir → Agregar a Inicio para pantalla completa');
      return;
    }
    try {
      if (!isFs) {
        reqFs.call(docEl);
      } else if (exitFs) {
        exitFs.call(document);
      }
    } catch {
      showToast('En iPhone: Compartir → Agregar a Inicio');
    }
  });

  /* ---- 10-Day & Hourly Weather Modal ---- */
  function renderWeatherModal() {
    const days = latestWeatherData?.daily || [];
    const wmCity = document.getElementById('wm-city');
    const wmDays = document.getElementById('wm-days');
    const wmHourly = document.getElementById('wm-hourly');
    const wmHourlyTitle = document.getElementById('wm-hourly-title');
    wmCity.textContent = `${latestWeatherData?.city || 'Clima'} · 10 días`;
    if (days.length === 0) {
      wmDays.innerHTML = '<div class="empty-state">Cargando pronóstico...</div>';
      wmHourly.innerHTML = '';
      return;
    }
    if (selectedWeatherDayIdx >= days.length) selectedWeatherDayIdx = 0;
    wmDays.innerHTML = days.map((d, idx) => {
      const dateObj = new Date(`${d.date}T12:00:00`);
      const label = idx === 0 ? 'Hoy' : dateObj.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' });
      return `<div class="wm-day-card${idx === selectedWeatherDayIdx ? ' active' : ''}" data-day-idx="${idx}"><div class="wm-day-name">${esc(label)}</div><div class="wm-day-emoji">${esc(d.emoji || '☀️')}</div><div class="wm-day-temps">${d.tempMax}° / <span style="opacity:.6">${d.tempMin}°</span></div></div>`;
    }).join('');

    const selDay = days[selectedWeatherDayIdx];
    const hours = selDay?.hourly || [];
    wmHourlyTitle.textContent = `Por hora (${selDay?.date || ''})`;
    wmHourly.innerHTML = hours.length === 0
      ? '<div class="empty-state">Sin datos por hora</div>'
      : hours.map((h) => `<div class="wm-hour-card"><div class="wm-hour-time">${esc(h.time)}</div><div class="wm-day-emoji">${esc(h.emoji || '☀️')}</div><div class="wm-hour-temp">${h.temp}°</div><div class="wm-hour-rain">${h.precipProb > 0 ? `💧${h.precipProb}%` : ''}</div></div>`).join('');
  }

  function openWeatherModal() {
    selectedWeatherDayIdx = 0;
    renderWeatherModal();
    weatherModalEl.classList.remove('hidden');
  }

  document.getElementById('hero-weather-card')?.addEventListener('click', openWeatherModal);
  topbarWeatherEl?.addEventListener('click', openWeatherModal);
  document.getElementById('btn-wm-close')?.addEventListener('click', () => weatherModalEl.classList.add('hidden'));
  weatherModalEl?.addEventListener('click', (e) => {
    if (e.target === weatherModalEl) weatherModalEl.classList.add('hidden');
    const dayEl = e.target.closest('[data-day-idx]');
    if (dayEl) {
      selectedWeatherDayIdx = Number(dayEl.getAttribute('data-day-idx')) || 0;
      renderWeatherModal();
    }
  });

  /* ---- Floating Liquid Glass Dock ---- */
  floatingDockEl.addEventListener('click', (e) => {
    const item = e.target.closest('[data-app-name]');
    if (!item) return;
    sendAction('launch-app', {
      name: item.getAttribute('data-app-name'),
      appPath: item.getAttribute('data-app-path') || '',
    });
  });

  /* ---- Tendedero Click & All-Captures Modal ---- */
  function renderTendederoCards(items) {
    if (!items || items.length === 0) {
      return '<div class="empty-state">Sin capturas recientes</div>';
    }
    return items.map((ti) => {
      if ((ti.type === 'text' || ti.kind === 'text') && ti.text) {
        return `<div class="tend-card" data-tend-text="${esc(ti.text)}"><span class="tend-badge tend-badge-txt">Texto · Tocá para copiar</span><div class="tend-text">${esc(ti.text)}</div></div>`;
      }
      if (ti.filePath) {
        const imgSrc = `/api/tendedero/image?path=${encodeURIComponent(ti.filePath)}${authToken ? `&token=${encodeURIComponent(authToken)}` : ''}`;
        return `<div class="tend-card" data-tend-file="${esc(ti.filePath)}"><span class="tend-badge tend-badge-img">${esc(ti.fileName || 'Imagen')} · Copiar</span><img class="tend-img" src="${imgSrc}" alt="Captura"></div>`;
      }
      return '';
    }).join('');
  }

  function handleTendederoCopyClick(e) {
    const card = e.target.closest('[data-tend-text], [data-tend-file]');
    if (!card) return false;
    e.stopPropagation();
    const txt = card.getAttribute('data-tend-text');
    const filePath = card.getAttribute('data-tend-file');
    if (txt) {
      sendAction('tendedero-copy', { text: txt });
    } else if (filePath) {
      sendAction('tendedero-copy', { filePath });
    }
    return true;
  }

  tendederoPanelEl?.addEventListener('click', (e) => {
    if (handleTendederoCopyClick(e)) return;
    tmGridEl.innerHTML = renderTendederoCards(latestTendederoItems);
    tendederoModalEl.classList.remove('hidden');
  });

  document.getElementById('btn-tm-close')?.addEventListener('click', () => {
    tendederoModalEl.classList.add('hidden');
  });

  tendederoModalEl?.addEventListener('click', (e) => {
    if (e.target === tendederoModalEl) {
      tendederoModalEl.classList.add('hidden');
      return;
    }
    handleTendederoCopyClick(e);
  });

  /* ---- Countdown & Reminders ---- */
  document.getElementById('btn-cd-start').addEventListener('click', () => {
    sendAction('countdown-start', {}, () => fetchState());
  });
  document.getElementById('btn-cd-pause').addEventListener('click', () => {
    sendAction('countdown-pause', {}, () => fetchState());
  });
  document.getElementById('btn-cd-reset').addEventListener('click', () => {
    sendAction('countdown-reset', {}, () => fetchState());
  });
  document.getElementById('tab-productividad').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cd-min]');
    if (!btn) return;
    const min = Number(btn.getAttribute('data-cd-min'));
    if (min > 0) sendAction('countdown-start', { durationMs: min * 60 * 1000 }, () => fetchState());
  });
  document.getElementById('reminders-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rem-id]');
    if (!btn) return;
    sendAction('reminder-toggle', { id: btn.getAttribute('data-rem-id') }, () => fetchState());
  });
  document.getElementById('reminder-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const timeVal = document.getElementById('rem-time').value.trim();
    const textInput = document.getElementById('rem-text');
    const textVal = textInput.value.trim();
    if (!/^\d{2}:\d{2}$/.test(timeVal) || !textVal) {
      showToast('Usá formato HH:MM y texto');
      return;
    }
    sendAction('reminder-add', { time: timeVal, text: textVal }, () => {
      textInput.value = '';
      fetchState();
    });
  });

  /* ---- Ping Add & Controls ---- */
  document.getElementById('ping-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = document.getElementById('ping-target-input');
    const val = inp?.value.trim();
    if (!val) return;
    sendAction('ping-start', { target: val }, () => {
      inp.value = '';
      fetchState();
    });
  });

  document.getElementById('ping-list')?.addEventListener('click', (e) => {
    const stopBtn = e.target.closest('[data-ping-stop]');
    if (stopBtn) {
      sendAction('ping-stop', { id: stopBtn.getAttribute('data-ping-stop') }, () => fetchState());
      return;
    }
    const startBtn = e.target.closest('[data-ping-start]');
    if (startBtn) {
      sendAction('ping-start', { target: startBtn.getAttribute('data-ping-start') }, () => fetchState());
      return;
    }
    const remBtn = e.target.closest('[data-ping-remove]');
    if (remBtn) {
      sendAction('ping-remove', { id: remBtn.getAttribute('data-ping-remove') }, () => fetchState());
    }
  });

  document.getElementById('zabbix-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-zbx-dismiss]');
    if (btn) {
      sendAction('zabbix-dismiss', { eventid: btn.getAttribute('data-zbx-dismiss') }, () => fetchState());
    }
  });

  document.getElementById('btn-zbx-restore')?.addEventListener('click', () => {
    sendAction('zabbix-restore', {}, () => fetchState());
  });

  document.getElementById('ott-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ott-dismiss]');
    if (btn) {
      sendAction('control-ott-dismiss', { incidentKey: btn.getAttribute('data-ott-dismiss') }, () => fetchState());
    }
  });

  document.getElementById('btn-ott-restore')?.addEventListener('click', () => {
    sendAction('control-ott-restore', {}, () => fetchState());
  });

  /* ---- Virtual Screen & True Fullscreen ---- */
  const screenOverlay = document.getElementById('screen-overlay');
  const screenToolbar = document.getElementById('screen-toolbar');
  const screenImg = document.getElementById('screen-stream');
  const previewBox = document.getElementById('screen-preview-box');
  const previewImg = document.getElementById('screen-preview-img');
  let rightClickMode = false;
  let streamActiveUrl = '';
  let toolbarHideTimer = null;

  const buildStreamUrl = (tag) =>
    `/api/screen/stream?${tag}=${Date.now()}${authToken ? `&token=${encodeURIComponent(authToken)}` : ''}`;

  function showToolbarBriefly() {
    screenToolbar.classList.remove('hidden');
    if (toolbarHideTimer) clearTimeout(toolbarHideTimer);
    toolbarHideTimer = setTimeout(() => screenToolbar.classList.add('hidden'), 3200);
  }

  function openScreenOverlay() {
    screenImg.src = buildStreamUrl('t');
    screenOverlay.classList.remove('hidden');
    screenToolbar.classList.add('hidden');
    try {
      (screenOverlay.requestFullscreen || screenOverlay.webkitRequestFullscreen)?.call(screenOverlay);
    } catch {}
  }

  function closeScreenOverlay() {
    if (toolbarHideTimer) clearTimeout(toolbarHideTimer);
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
      }
    } catch {}
    screenOverlay.classList.add('hidden');
    screenImg.src = '';
  }

  async function sendScreenInputFromEl(el, type, clientX, clientY) {
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const headers = { 'Content-Type': 'application/json' };
    if (authToken) headers['X-Nova-Token'] = authToken;
    fetch('/api/screen/input', {
      method: 'POST',
      headers,
      body: JSON.stringify({ type, x, y }),
      credentials: 'same-origin',
    }).catch(() => {});
  }

  document.getElementById('btn-virtual-screen').addEventListener('click', async () => {
    const btnVirtual = document.getElementById('btn-virtual-screen');
    const vStatus = document.getElementById('virtual-screen-status');
    const resolution = document.getElementById('screen-resolution')?.value || '1024x600';
    const mirrorMain = document.getElementById('screen-mode')?.value === 'mirror';
    if (btnVirtual) {
      btnVirtual.disabled = true;
      btnVirtual.textContent = 'Procesando...';
    }
    if (vStatus) vStatus.textContent = 'Conectando pantalla...';
    try {
      const { status, data } = await apiJson('POST', '/api/action', {
        action: 'virtual-screen-toggle',
        payload: { resolution, mirrorMain },
      });
      if (status === 401) {
        showLoginView('Sesión expirada');
        return;
      }
      if (status >= 200 && status < 300 && data?.ok !== false) {
        showToast(data?.message || 'Listo');
        await fetchState();
      } else {
        const errMsg = data?.error || 'Error al activar pantalla';
        showToast(errMsg);
        if (vStatus) vStatus.textContent = `Error: ${errMsg}`;
      }
    } finally {
      if (btnVirtual) btnVirtual.disabled = false;
    }
  });
  document.getElementById('btn-open-screen-view').addEventListener('click', openScreenOverlay);
  document.getElementById('btn-screen-close').addEventListener('click', (e) => {
    e.stopPropagation();
    closeScreenOverlay();
  });
  document.getElementById('btn-screen-rclick').addEventListener('click', (e) => {
    e.stopPropagation();
    rightClickMode = !rightClickMode;
    showToolbarBriefly();
    showToast(rightClickMode ? 'Próximo toque: Clic derecho' : 'Modo clic normal');
  });
  screenImg.addEventListener('click', (e) => {
    showToolbarBriefly();
    const type = rightClickMode ? 'rightClick' : 'click';
    rightClickMode = false;
    sendScreenInputFromEl(screenImg, type, e.clientX, e.clientY);
  });
  previewImg?.addEventListener('click', (e) => {
    sendScreenInputFromEl(previewImg, 'click', e.clientX, e.clientY);
  });

  /* ---- Render State ---- */
  function updateLocalClock() {
    const now = new Date();
    const hhmm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    topbarClockEl.textContent = hhmm;
    document.getElementById('hero-time').textContent = `${hhmm}:${pad2(now.getSeconds())}`;
    document.getElementById('hero-date').textContent = now.toLocaleDateString('es-AR', {
      weekday: 'short', day: 'numeric', month: 'short',
    });
  }

  function renderState(state = {}) {
    const metrics = state.metrics || {};
    latestMetricsState = metrics;
    renderMonitorModal();
    const weather = state.weather;
    latestWeatherData = weather || latestWeatherData;
    const ping = state.ping || {};
    const zabbix = state.zabbix || {};
    const controlOtt = state.controlOtt || {};
    const gmail = state.gmail || {};
    const countdown = state.countdown || {};
    const reminders = state.reminders || [];
    const dockApps = state.dockApps || [];
    const tendItems = state.tendedero || [];
    const vdisp = state.virtualDisplay || {};

    // Topbar alerts & weather pill
    const hasPingAlert = Boolean(ping.hasAnyAlert);
    const hasZabbixAlert = Boolean(zabbix.hasAlert);
    const hasOttAlert = Boolean(controlOtt.hasAlert);
    const hasGmailAlert = Boolean(gmail.hasAlert);
    topbarAlertEl.classList.toggle('hidden', !(hasPingAlert || hasZabbixAlert || hasOttAlert || hasGmailAlert));

    if (weather && weather.temp !== undefined && weather.temp !== null) {
      const tempRounded = Math.round(weather.temp);
      document.getElementById('weather-emoji').textContent = weather.emoji || '☀️';
      document.getElementById('weather-temp').textContent = `${tempRounded}°`;
      document.getElementById('weather-label').textContent = `${weather.city ? `${weather.city} · ` : ''}${weather.label || ''}`;
      topbarWeatherEl.textContent = `${weather.emoji || '☀️'} ${tempRounded}°`;
      topbarWeatherEl.classList.remove('hidden');
    } else {
      document.getElementById('weather-label').textContent = 'Actualizando clima...';
      topbarWeatherEl.classList.add('hidden');
    }

    // System metrics
    const cpu = Math.round(metrics.cpuPct || 0);
    const ram = Math.round(metrics.ramPct || 0);
    const bat = metrics.batteryPct !== undefined && metrics.batteryPct !== null ? Math.round(metrics.batteryPct) : 100;
    document.getElementById('metric-cpu').textContent = `${cpu}%`;
    document.getElementById('bar-cpu').style.width = `${Math.min(100, Math.max(2, cpu))}%`;
    document.getElementById('metric-ram').textContent = `${ram}%`;
    document.getElementById('bar-ram').style.width = `${Math.min(100, Math.max(2, ram))}%`;
    document.getElementById('metric-battery').textContent = `${bat}%`;
    document.getElementById('metric-battery-sub').textContent = metrics.batteryCharging ? 'Cargando' : (metrics.batteryPluggedIn ? 'Conectado' : 'Batería');
    document.getElementById('metric-net-down').textContent = `↓ ${formatSpeed(metrics.downBps)}`;
    document.getElementById('metric-net-up').textContent = `↑ ${formatSpeed(metrics.upBps)}`;

    // Summary cards
    const pingCard = document.getElementById('summary-ping-card');
    const pingBadge = document.getElementById('summary-ping-badge');
    const pingItems = ping.items || [];
    pingCard.classList.toggle('card-alert', hasPingAlert);
    pingBadge.className = `status-dot ${hasPingAlert ? 'dot-alert' : 'dot-ok'}`;
    document.getElementById('summary-ping-main').textContent = hasPingAlert
      ? `${ping.alertCount || 1} alerta(s)`
      : (pingItems[0]?.lastMs !== null && pingItems[0]?.lastMs !== undefined ? `${pingItems[0].lastMs} ms` : 'Sin destinos');
    document.getElementById('summary-ping-sub').textContent = `${ping.activeCount || 0} activo(s)`;

    const zabCard = document.getElementById('summary-zabbix-card');
    const zabBadge = document.getElementById('summary-zabbix-badge');
    const zabProblems = zabbix.problems || [];
    zabCard.classList.toggle('card-alert', hasZabbixAlert);
    zabBadge.className = `status-dot ${hasZabbixAlert ? 'dot-alert' : (zabbix.connected ? 'dot-ok' : 'dot-muted')}`;
    document.getElementById('summary-zabbix-main').textContent = hasZabbixAlert
      ? `${zabbix.totalProblems || zabProblems.length} alarma(s)`
      : (zabbix.configured ? 'Sin alertas' : 'Sin configurar');
    document.getElementById('summary-zabbix-sub').textContent = zabbix.lastError || (zabbix.connected ? 'Conectado' : 'En espera');

    const ottCard = document.getElementById('summary-ott-card');
    const ottBadge = document.getElementById('summary-ott-badge');
    const ottFailures = controlOtt.failures || [];
    if (ottCard && ottBadge) {
      ottCard.classList.toggle('card-alert', hasOttAlert);
      ottBadge.className = `status-dot ${hasOttAlert ? 'dot-alert' : (controlOtt.connected ? 'dot-ok' : 'dot-muted')}`;
      document.getElementById('summary-ott-main').textContent = hasOttAlert
        ? `${controlOtt.totalProblems || ottFailures.length} falla(s)`
        : (controlOtt.enabled === false ? 'Desactivado' : 'Sin fallas');
      document.getElementById('summary-ott-sub').textContent = controlOtt.lastError || (controlOtt.connected ? `${controlOtt.totalChannels || 0} señales` : 'En espera');
    }

    const gmailCard = document.getElementById('summary-gmail-card');
    const gmailBadge = document.getElementById('summary-gmail-badge');
    const gmailMessages = gmail.messages || [];
    if (gmailCard && gmailBadge) {
      gmailCard.classList.toggle('card-alert', hasGmailAlert);
      gmailBadge.className = `status-dot ${hasGmailAlert ? 'dot-alert' : (gmail.connected ? 'dot-ok' : 'dot-muted')}`;
      document.getElementById('summary-gmail-main').textContent = hasGmailAlert
        ? `${gmail.unreadCount || gmailMessages.length} nuevo(s)`
        : (gmail.configured ? 'Sin nuevos' : 'Sin vincular');
      document.getElementById('summary-gmail-sub').textContent = gmail.lastError || gmail.email || 'En espera';
    }

    // Monitors Tab badge
    const monTabBtn = tabNavEl.querySelector('[data-tab="monitores"]');
    monTabBtn?.classList.toggle('tab-alert', hasPingAlert || hasZabbixAlert || hasOttAlert || hasGmailAlert);

    // Floating Liquid Glass Dock (Barra de Tareas con Iconos Reales + Efectos)
    const dockEnabled = state.dockEnabled !== false;
    if (dockWrapperEl) {
      dockWrapperEl.classList.toggle('hidden', !dockEnabled);
    }
    if (!dockEnabled) {
      floatingDockEl.innerHTML = '';
    } else if (dockApps.length === 0) {
      floatingDockEl.innerHTML = '<div class="empty-state">Sin aplicaciones abiertas o fijadas</div>';
    } else {
      floatingDockEl.innerHTML = dockApps.map((app) => {
        const name = app.name || 'App';
        const iconHtml = app.icon
          ? `<img class="dock-icon-img" src="${esc(app.icon)}" alt="">`
          : `<span class="dock-icon-fallback">${esc(name.charAt(0).toUpperCase())}</span>`;
        return `<button type="button" class="dock-item" data-app-name="${esc(name)}" data-app-path="${esc(app.path || '')}">${iconHtml}<span class="dock-label">${esc(name)}</span></button>`;
      }).join('');
    }

    // Tendedero
    latestTendederoItems = tendItems;
    const tendBadge = document.getElementById('tendedero-count-badge');
    if (tendBadge) tendBadge.textContent = `${tendItems.length} · Ver todas`;
    tendederoListEl.innerHTML = renderTendederoCards(tendItems.slice(0, 4));
    if (tendederoModalEl && !tendederoModalEl.classList.contains('hidden')) {
      tmGridEl.innerHTML = renderTendederoCards(tendItems);
    }

    // Countdown & Reminders
    document.getElementById('countdown-display').textContent = formatCountdown(countdown.remainingMs);
    const remEl = document.getElementById('reminders-list');
    remEl.innerHTML = reminders.length === 0
      ? '<div class="empty-state">Sin recordatorios</div>'
      : reminders.map((r) => `<div class="reminder-item"><button type="button" class="mini-btn" data-rem-id="${esc(r.id)}">${r.enabled ? '✓' : '○'}</button> <strong>${esc(r.time)}</strong> ${esc(r.text)}</div>`).join('');

    // Monitors Tab lists (with Diagnosis + Live Traceroute Hops)
    const pingListEl = document.getElementById('ping-list');
    pingListEl.innerHTML = pingItems.length === 0
      ? '<div class="empty-state">Sin destinos configurados</div>'
      : pingItems.map((p) => {
          const ms = p.lastMs !== null && p.lastMs !== undefined ? `${p.lastMs}ms` : (p.sent > 0 ? 'ERR' : '--');
          const ipPart = p.isHostname ? (p.dnsError ? ' · Error DNS' : (p.resolvedIp ? ` → ${p.resolvedIp}` : ' · Resolviendo...')) : '';
          const diag = p.diagnosis;
          const diagCls = diag?.level === 'error' ? 'diag-error' : diag?.level === 'warn' ? 'diag-warn' : diag?.level === 'ok' ? 'diag-ok' : '';
          const diagHtml = diag ? `<div class="diag-box ${diagCls}"><strong>${esc(diag.title)}</strong><div>${esc(diag.detail)}</div></div>` : '';
          const hops = p.hops || [];
          const hopsHtml = (hops.length > 0 || p.traceStatus === 'discovering')
            ? `<div class="hops-box">
                <div class="hop-row hop-head"><span>#</span><span>IP</span><span style="text-align:right">Últ/Prom</span><span style="text-align:right">Pérd</span></div>
                ${hops.map((h) => h.silent
                  ? `<div class="hop-row"><span style="opacity:.5">${h.hop}</span><span style="grid-column:2/5;opacity:.45;font-style:italic">* Sin respuesta</span></div>`
                  : `<div class="hop-row">
                      <span style="opacity:.5">${h.hop}</span>
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${p.resolvedIp && h.ip === p.resolvedIp ? 'color:#34d399;font-weight:700' : ''}">${esc(h.ip)}</span>
                      <span style="text-align:right">${h.lastMs !== null ? `${h.lastMs}` : (h.sent > 0 ? 'ERR' : '--')}/${h.avgMs ?? '--'}</span>
                      <span style="text-align:right;font-weight:700;color:${h.lossPct >= 10 ? '#fb7185' : h.lossPct > 0 ? '#fbbf24' : '#34d399'}">${h.lossPct}%</span>
                    </div>`
                ).join('')}
              </div>`
            : '';
          const toggleBtn = p.active
            ? `<button type="button" class="mini-btn" data-ping-stop="${esc(p.id)}">■</button>`
            : `<button type="button" class="mini-btn" data-ping-start="${esc(p.target)}">▶</button>`;
          return `<div class="monitor-item${p.hasAlert ? ' item-alert' : ''}">
            <div class="monitor-top">
              <span>${esc(p.target || p.id)}<span style="font-weight:400;opacity:.7;font-size:10.5px">${esc(ipPart)}</span></span>
              <span>${esc(ms)} ${toggleBtn} <button type="button" class="mini-btn mini-btn-rose" data-ping-remove="${esc(p.id)}">×</button></span>
            </div>
            <div class="monitor-meta">Prom ${p.avgMs ?? '--'}ms · Mín/Máx ${p.minMs ?? '--'}/${p.maxMs ?? '--'}ms · Jit ${p.jitterMs ?? 0}ms · ${p.sent}/${p.lost} (${p.lossPct}%)</div>
            ${diagHtml}
            ${hopsHtml}
          </div>`;
        }).join('');

    const btnZbxRestore = document.getElementById('btn-zbx-restore');
    if (btnZbxRestore) {
      const dc = Number(zabbix.dismissedCount) || 0;
      btnZbxRestore.classList.toggle('hidden', dc <= 0);
      btnZbxRestore.textContent = `Restaurar (${dc})`;
    }

    const zabListEl = document.getElementById('zabbix-list');
    zabListEl.innerHTML = zabProblems.length === 0
      ? '<div class="empty-state">Sin problemas activos</div>'
      : zabProblems.map((zp) => `<div class="monitor-item${Number(zp.severity) >= 4 ? ' item-alert' : ''}"><div class="monitor-top"><span>${esc(zp.severityLabel || 'Alarma')}</span><span>${esc(zp.host || '')} <button type="button" class="mini-btn mini-btn-rose" data-zbx-dismiss="${esc(zp.eventid)}">×</button></span></div><div class="monitor-meta">${esc(zp.name || '')}</div></div>`).join('');

    const btnOttRestore = document.getElementById('btn-ott-restore');
    if (btnOttRestore) {
      const dc = Number(controlOtt.dismissedCount) || 0;
      btnOttRestore.classList.toggle('hidden', dc <= 0);
      btnOttRestore.textContent = `Restaurar (${dc})`;
    }

    const ottListEl = document.getElementById('ott-list');
    if (ottListEl) {
      ottListEl.innerHTML = ottFailures.length === 0
        ? '<div class="empty-state">Sin fallas activas</div>'
        : ottFailures.map((f) => `<div class="monitor-item item-alert"><div class="monitor-top"><span>${esc((f.status || '').replace(/_/g, ' '))}</span><span><button type="button" class="mini-btn mini-btn-rose" data-ott-dismiss="${esc(f.incidentKey)}">×</button></span></div><div class="monitor-meta">${esc(f.name || '')}</div></div>`).join('');
    }

    const btnGmailRestore = document.getElementById('btn-gmail-restore');
    if (btnGmailRestore) {
      const dc = Number(gmail.dismissedCount) || 0;
      btnGmailRestore.classList.toggle('hidden', dc <= 0);
      btnGmailRestore.textContent = `Restaurar (${dc})`;
    }

    const gmailListEl = document.getElementById('gmail-list');
    if (gmailListEl) {
      gmailListEl.innerHTML = gmailMessages.length === 0
        ? '<div class="empty-state">Sin correos nuevos</div>'
        : gmailMessages.map((gm) => `<div class="monitor-item item-alert"><div class="monitor-top"><span>${esc(gm.from || '')}</span><span><button type="button" class="mini-btn mini-btn-rose" data-gmail-dismiss="${esc(gm.id)}">×</button></span></div><div class="monitor-meta">${esc(gm.subject || '')}</div></div>`).join('');
    }

    // Virtual Screen controls & preview
    const btnVirtual = document.getElementById('btn-virtual-screen');
    const btnOpenScreen = document.getElementById('btn-open-screen-view');
    const vStatus = document.getElementById('virtual-screen-status');
    if (vdisp.active) {
      btnVirtual.textContent = 'Detener Pantalla';
      btnVirtual.className = 'deck-btn deck-btn-rose full-btn';
      btnOpenScreen.className = 'deck-btn deck-btn-emerald full-btn';
      vStatus.textContent = vdisp.note
        ? `Activo (${vdisp.mirrorMain ? 'Espejo' : 'Extendido'} ${vdisp.resolution || '1024x600'}) · ${vdisp.note}`
        : `Activo (${vdisp.mirrorMain ? 'Espejo' : 'Extendido'} ${vdisp.resolution || '1024x600'})`;
      previewBox.classList.remove('hidden');
      if (!streamActiveUrl) {
        streamActiveUrl = buildStreamUrl('p');
        previewImg.src = streamActiveUrl;
      }
    } else {
      btnVirtual.textContent = 'Activar Pantalla';
      btnVirtual.className = 'deck-btn deck-btn-cyan full-btn';
      btnOpenScreen.className = 'deck-btn deck-btn-emerald full-btn hidden';
      vStatus.textContent = vdisp.lastError ? `Error: ${vdisp.lastError}` : 'Inactivo';
      previewBox.classList.add('hidden');
      if (streamActiveUrl) {
        streamActiveUrl = '';
        previewImg.src = '';
      }
    }
  }

  /* ---- Polling & Init ---- */
  async function fetchState() {
    const { status, data } = await apiJson('GET', '/api/state');
    if (status === 401) {
      showLoginView('');
      return;
    }
    if (status >= 200 && status < 300 && data) {
      renderState(data);
    }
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

  updateLocalClock();
  clockTimer = setInterval(updateLocalClock, 1000);

  apiJson('GET', '/api/state').then(({ status, data }) => {
    if (status >= 200 && status < 300 && data) {
      showDeckView();
      renderState(data);
    } else {
      showLoginView('');
    }
  });
})();
