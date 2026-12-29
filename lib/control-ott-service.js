const http = require('http');
const https = require('https');

const DEFAULT_CONTROL_OTT_URL = 'https://10.100.22.124:8080';
const DEFAULT_POLL_INTERVAL_SEC = 15;
const REQUEST_TIMEOUT_MS = 8000;
const NON_FAILURE_STATUSES = new Set(['OK', 'PENDING', 'CHECKING', 'ENFOCANDO', 'OMITIDO']);

/**
 * Normalizes a Control_OTT base URL into a full `.../api/channels` endpoint.
 * @param {string} rawUrl
 * @returns {string}
 */
function normalizeControlOttUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) return '';
  const withScheme = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  const noTrailing = withScheme.replace(/\/+$/, '');
  if (/\/api\/channels$/i.test(noTrailing)) {
    return noTrailing;
  }
  return `${noTrailing}/api/channels`;
}

/**
 * Extracts active failures from the Control_OTT `/api/channels` list.
 * @param {Array<object>} channels
 * @returns {Array<object>}
 */
function extractActiveFailures(channels) {
  if (!Array.isArray(channels)) return [];
  return channels
    .filter((c) => {
      if (!c || typeof c !== 'object') return false;
      const status = String(c.status || '').trim().toUpperCase();
      return status.length > 0 && !NON_FAILURE_STATUSES.has(status);
    })
    .map((c) => {
      const name = String(c.name || 'Canal desconocido').trim();
      const status = String(c.status || 'ERROR').trim();
      return {
        incidentKey: `${name}::${status}`,
        name,
        status,
        lastCheck: Number.isFinite(Number(c.last_check)) ? Number(c.last_check) : null,
        url: String(c.url || ''),
      };
    });
}

function requestJson(endpoint, options = {}) {
  const { method = 'GET', body = null, allowInsecureTls = true } = options;
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(endpoint);
    } catch {
      reject(new Error('URL de Control_OTT inválida'));
      return;
    }

    const payload = body != null ? JSON.stringify(body) : null;
    const headers = { Accept: 'application/json' };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const transport = parsed.protocol === 'https:' ? https : http;
    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
        rejectUnauthorized: parsed.protocol === 'https:' ? !allowInsecureTls : undefined,
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`HTTP ${res.statusCode} desde Control_OTT`));
            return;
          }
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error('Respuesta inválida (no JSON) de Control_OTT'));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Timeout al conectar con Control_OTT'));
    });
    req.on('error', (err) => {
      reject(err);
    });
    if (payload) req.write(payload);
    req.end();
  });
}

function fetchJson(endpoint, allowInsecureTls) {
  return requestJson(endpoint, { method: 'GET', allowInsecureTls });
}

function deriveBaseUrl(rawUrl) {
  const endpoint = normalizeControlOttUrl(rawUrl);
  if (!endpoint) return '';
  return endpoint.replace(/\/api\/channels$/i, '');
}

function extractPlayerUrlFromChannel(c) {
  const id = c?.browser_details?.playme_channel_id || c?.details?.playme_channel_id;
  if (id) return `https://vivo.playme.com.ar/web/playme/?t=${Date.now()}#/player/channel/${id}`;
  const rawLog = String(c?.details?.raw_log || c?.raw_log || '');
  const match = rawLog.match(/https:\/\/vivo\.playme\.com\.ar\/web\/playme\/#\/player\/channel\/(\d+)/i);
  if (match) return `https://vivo.playme.com.ar/web/playme/?t=${Date.now()}#/player/channel/${match[1]}`;
  return '';
}

function createControlOttService(options = {}) {
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;

  const config = {
    enabled: true,
    url: DEFAULT_CONTROL_OTT_URL,
    pollIntervalSec: DEFAULT_POLL_INTERVAL_SEC,
    allowInsecureTls: true,
    soundEnabled: true,
  };

  const state = {
    enabled: true,
    configured: true,
    connected: false,
    url: DEFAULT_CONTROL_OTT_URL,
    soundEnabled: true,
    lastUpdated: null,
    lastError: null,
    totalChannels: 0,
    totalProblems: 0,
    dismissedCount: 0,
    hasAlert: false,
    failures: [],
    channels: [],
    activeScan: null,
    recentHistory: [],
  };

  let rawFailures = [];
  const dismissedKeys = new Set();
  let pollTimer = null;
  let refreshInFlight = null;

  function recomputeVisibleFailures() {
    const activeKeys = new Set(rawFailures.map((f) => f.incidentKey));
    for (const key of Array.from(dismissedKeys)) {
      if (!activeKeys.has(key)) {
        dismissedKeys.delete(key);
      }
    }
    const visible = rawFailures.filter((f) => !dismissedKeys.has(f.incidentKey));
    state.failures = visible;
    state.totalProblems = visible.length;
    state.dismissedCount = rawFailures.length - visible.length;
    state.hasAlert = state.totalProblems > 0;
  }

  function getState() {
    return {
      enabled: state.enabled,
      configured: state.configured,
      connected: state.connected,
      url: state.url,
      soundEnabled: state.soundEnabled,
      lastUpdated: state.lastUpdated,
      lastError: state.lastError,
      totalChannels: state.totalChannels,
      totalProblems: state.totalProblems,
      dismissedCount: state.dismissedCount,
      hasAlert: state.hasAlert,
      failures: state.failures.map((f) => ({ ...f })),
      channels: state.channels.map((c) => ({ ...c })),
      activeScan: state.activeScan ? { ...state.activeScan } : null,
      recentHistory: state.recentHistory.map((h) => ({ ...h })),
    };
  }

  function emitUpdate() {
    if (onUpdate) onUpdate(getState());
  }

  function configure(nextConfig = {}) {
    if (nextConfig.enabled !== undefined) config.enabled = Boolean(nextConfig.enabled);
    if (nextConfig.url !== undefined) config.url = String(nextConfig.url || '').trim() || DEFAULT_CONTROL_OTT_URL;
    if (nextConfig.allowInsecureTls !== undefined) config.allowInsecureTls = Boolean(nextConfig.allowInsecureTls);
    if (nextConfig.soundEnabled !== undefined) config.soundEnabled = Boolean(nextConfig.soundEnabled);
    if (nextConfig.pollIntervalSec !== undefined) {
      const sec = Number(nextConfig.pollIntervalSec);
      config.pollIntervalSec = Number.isFinite(sec) && sec >= 3 ? sec : DEFAULT_POLL_INTERVAL_SEC;
    }

    state.enabled = config.enabled;
    state.url = config.url;
    state.soundEnabled = config.soundEnabled;
    state.configured = Boolean(normalizeControlOttUrl(config.url));

    if (!config.enabled) {
      stopPolling();
    } else if (pollTimer) {
      startPolling();
    }

    return getState();
  }

  async function refresh() {
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
      try {
        const endpoint = normalizeControlOttUrl(config.url);
        if (!endpoint) throw new Error('URL de Control_OTT no configurada');
        const base = deriveBaseUrl(config.url);
        const [data, scanData, historyData] = await Promise.all([
          fetchJson(endpoint, config.allowInsecureTls),
          base
            ? fetchJson(`${base}/api/active_scan`, config.allowInsecureTls).catch(() => null)
            : Promise.resolve(null),
          base
            ? fetchJson(`${base}/api/recent_history`, config.allowInsecureTls).catch(() => null)
            : Promise.resolve(null),
        ]);
        const channels = Array.isArray(data?.channels) ? data.channels : [];
        state.connected = true;
        state.lastUpdated = Date.now();
        state.lastError = null;
        const activeChannels = channels.filter(
          (c) => c && typeof c === 'object' && String(c.status || '').trim().toUpperCase() !== 'OMITIDO'
        );
        state.totalChannels = activeChannels.length;
        state.channels = activeChannels
          .map((c) => {
            const name = String(c.name || 'Canal').trim();
            return {
              name,
              status: String(c.status || 'UNKNOWN').trim(),
              url: extractPlayerUrlFromChannel(c) || String(c.url || ''),
              screenshotUrl: base ? `${base}/api/screenshot?channel=${encodeURIComponent(name)}&t=${Math.floor(Date.now() / 15000)}` : '',
              lastCheck: Number.isFinite(Number(c.last_check)) ? Number(c.last_check) : null,
            };
          });
        if (scanData && typeof scanData === 'object') {
          const scanChannel = String(scanData.channel || '').trim();
          state.activeScan = {
            channel: scanChannel,
            status: String(scanData.status || '').trim(),
            progress: String(scanData.progress || '').trim(),
            isPaused: Boolean(scanData.is_paused),
            playerUrl: extractPlayerUrlFromChannel(scanData) || String(scanData.url || ''),
            screenshotUrl: base && scanChannel
              ? `${base}/api/screenshot?channel=${encodeURIComponent(scanChannel)}&t=${Math.floor(Date.now() / 15000)}`
              : '',
          };
        }
        if (Array.isArray(historyData?.history)) {
          state.recentHistory = historyData.history
            .filter((h) => String(h?.status || '').trim().toUpperCase() !== 'OMITIDO')
            .slice(0, 12)
            .map((h) => ({
            channel: String(h.channel || '').trim(),
            status: String(h.status || 'OK').trim(),
            timestamp: Number(h.timestamp) || 0,
            screenshotUrl: h.screenshot_url && base ? `${base}${h.screenshot_url}` : '',
          }));
        }
        rawFailures = extractActiveFailures(channels);
        recomputeVisibleFailures();
      } catch (err) {
        state.connected = false;
        state.lastUpdated = Date.now();
        state.lastError = err ? err.message : 'Error desconocido';
      } finally {
        refreshInFlight = null;
        emitUpdate();
      }
      return getState();
    })();

    return refreshInFlight;
  }

  async function testConnection(configOverride = {}) {
    const endpoint = normalizeControlOttUrl(configOverride.url || config.url);
    const allowInsecureTls =
      configOverride.allowInsecureTls !== undefined
        ? Boolean(configOverride.allowInsecureTls)
        : config.allowInsecureTls;

    try {
      if (!endpoint) throw new Error('URL de Control_OTT no configurada');
      const data = await fetchJson(endpoint, allowInsecureTls);
      const channels = Array.isArray(data?.channels) ? data.channels : [];
      const failures = extractActiveFailures(channels);
      return {
        ok: true,
        totalChannels: channels.length,
        totalProblems: failures.length,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        totalChannels: 0,
        totalProblems: 0,
        error: err ? err.message : 'Error desconocido',
      };
    }
  }

  function dismissProblem(incidentKey) {
    if (incidentKey) {
      dismissedKeys.add(String(incidentKey));
      recomputeVisibleFailures();
      emitUpdate();
    }
    return getState();
  }

  function restoreDismissed() {
    if (dismissedKeys.size > 0) {
      dismissedKeys.clear();
      recomputeVisibleFailures();
      emitUpdate();
    }
    return getState();
  }

  function startPolling() {
    stopPolling();
    const intervalMs = Math.max(3000, (config.pollIntervalSec || DEFAULT_POLL_INTERVAL_SEC) * 1000);
    refresh();
    pollTimer = setInterval(() => {
      refresh();
    }, intervalMs);
    if (typeof pollTimer.unref === 'function') {
      pollTimer.unref();
    }
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  async function togglePause() {
    const base = deriveBaseUrl(config.url);
    if (!base) throw new Error('URL de Control_OTT no configurada');
    const res = await requestJson(`${base}/api/toggle_pause`, {
      method: 'POST',
      allowInsecureTls: config.allowInsecureTls,
    });
    state.activeScan = {
      ...(state.activeScan || {}),
      isPaused: Boolean(res?.is_paused),
    };
    emitUpdate();
    await refresh();
    return getState();
  }

  async function focusChannel(channelName) {
    const base = deriveBaseUrl(config.url);
    if (!base) throw new Error('URL de Control_OTT no configurada');
    const res = await requestJson(`${base}/api/focus_channel`, {
      method: 'POST',
      body: { channel: String(channelName || '') },
      allowInsecureTls: config.allowInsecureTls,
    });
    state.activeScan = {
      ...(state.activeScan || {}),
      channel: String(channelName || state.activeScan?.channel || ''),
      isPaused: Boolean(res?.is_paused),
    };
    emitUpdate();
    await refresh();
    return getState();
  }

  return {
    configure,
    refresh,
    testConnection,
    togglePause,
    focusChannel,
    startPolling,
    stopPolling,
    getState,
    dismissProblem,
    restoreDismissed,
  };
}

module.exports = {
  DEFAULT_CONTROL_OTT_URL,
  normalizeControlOttUrl,
  extractActiveFailures,
  createControlOttService,
};
