const http = require('node:http');
const https = require('node:https');

const DEFAULT_WILREADER_URL = 'http://172.20.2.23:5000';
const DEFAULT_POLL_INTERVAL_SEC = 10;
const REQUEST_TIMEOUT_MS = 8000;

function normalizeWilreaderUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) return '';
  const withScheme = /^https?:\/\//i.test(input) ? input : `http://${input}`;
  return withScheme
    .replace(/\/api\/(streams|streams_status|alarms\/history|settings\/alarm_globals).*$/i, '')
    .replace(/\/+$/, '');
}

function classifySeverity(reasons) {
  const joined = reasons.join(' ').toUpperCase();
  if (joined.includes('SIN BITRATE') || joined.includes('PANTALLA NEGRA')) return 'critical';
  if (joined.includes('CONGELADO') || joined.includes('CONTINUIDAD') || joined.includes('TIMEOUT')) return 'high';
  return 'medium';
}

function evaluateWilreaderAlarms(streams, statusesMap, ccThreshold = 10) {
  if (!Array.isArray(streams)) return [];
  const map = statusesMap && typeof statusesMap === 'object' ? statusesMap : {};
  const threshold = Number.isFinite(Number(ccThreshold)) ? Number(ccThreshold) : 10;
  const alarms = [];

  for (const stream of streams) {
    if (!stream || typeof stream !== 'object') continue;
    if (String(stream.status || '').toLowerCase() === 'paused') continue;
    if (stream.alarms_enabled === false) continue;

    const sid = stream.id;
    const stats = map[String(sid)] ?? map[sid];
    if (!stats || typeof stats !== 'object') continue;

    const triggers = stream.alarm_triggers || {};
    const reasons = [];

    const bitrate = Number.isFinite(Number(stats.bitrate)) ? Number(stats.bitrate) : -1;
    const ccDelta = Number(stats.cc_errors_delta) || 0;

    if (triggers.no_bitrate !== false && bitrate === 0) {
      reasons.push('Sin Bitrate');
    }
    if (triggers.cc_errors !== false && ccDelta > threshold) {
      reasons.push(`Errores de Continuidad (${ccDelta})`);
    }

    const videoStatus = String(stats.video_health || 'UNKNOWN').trim().toUpperCase();
    if (!['OK', 'UNKNOWN', 'PAUSED'].includes(videoStatus)) {
      if (videoStatus === 'BLACK_SCREEN') {
        if (triggers.black_screen !== false) reasons.push('Video: PANTALLA NEGRA');
      } else if (videoStatus === 'CONGELADO') {
        if (triggers.frozen_video !== false) reasons.push('Video: CONGELADO');
      } else if (videoStatus === 'TIMEOUT') {
        if (bitrate === 0) reasons.push('Video: TIMEOUT');
      } else {
        reasons.push(`Video: ${videoStatus.replace(/_/g, ' ')}`);
      }
    }

    const audioStatus = String(stats.audio_health || 'UNKNOWN').trim().toUpperCase();
    if (!['OK', 'NO_PID', 'UNKNOWN', 'PAUSED'].includes(audioStatus)) {
      if (audioStatus === 'SILENT') {
        if (triggers.silent_audio !== false) reasons.push('Audio: SILENCIOSO');
      } else if (audioStatus === 'TIMEOUT') {
        if (bitrate === 0) reasons.push('Audio: TIMEOUT');
      } else {
        reasons.push(`Audio: ${audioStatus.replace(/_/g, ' ')}`);
      }
    }

    if (reasons.length > 0) {
      const streamName = String(stream.name || `Stream ${sid}`).trim();
      alarms.push({
        alarmKey: `${sid}::${reasons.join('|')}`,
        streamId: sid,
        streamName,
        reasons,
        severity: classifySeverity(reasons),
        bitrate: bitrate >= 0 ? bitrate : null,
        ccErrorsDelta: ccDelta,
        videoHealth: videoStatus,
        audioHealth: audioStatus,
        irdIp: stream.ird_ip || '',
        irdComment: stream.ird_comment || '',
        comment: stream.comment || '',
      });
    }
  }

  return alarms;
}

function sendHttpRequest(url, options = {}) {
  const { method = 'GET', headers = {}, body = null, timeoutMs = REQUEST_TIMEOUT_MS } = options;
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      reject(new Error('URL de WilReader inválida'));
      return;
    }

    const reqHeaders = { ...headers };
    if (body !== null && reqHeaders['Content-Length'] === undefined) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body);
    }

    const transport = parsed.protocol === 'https:' ? https : http;
    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: reqHeaders,
        rejectUnauthorized: false,
        timeout: timeoutMs,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers || {},
            body: raw,
          });
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error('Timeout al conectar con WilReader')));
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function createWilreaderService(options = {}) {
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;

  const config = {
    enabled: true,
    url: DEFAULT_WILREADER_URL,
    username: '',
    password: '',
    pollIntervalSec: DEFAULT_POLL_INTERVAL_SEC,
    soundEnabled: true,
    notifyEnabled: true,
  };

  const state = {
    enabled: true,
    configured: false,
    connected: false,
    url: DEFAULT_WILREADER_URL,
    soundEnabled: true,
    notifyEnabled: true,
    lastUpdated: null,
    lastError: null,
    totalStreams: 0,
    totalProblems: 0,
    dismissedCount: 0,
    hasAlert: false,
    ccThreshold: 10,
    alarms: [],
    favorites: [],
  };

  let cookieJar = new Map();
  let rawAlarms = [];
  const dismissedKeys = new Set();
  let pollTimer = null;
  let refreshInFlight = null;

  function absorbCookies(setCookieHeaders) {
    const list = Array.isArray(setCookieHeaders)
      ? setCookieHeaders
      : setCookieHeaders
      ? [setCookieHeaders]
      : [];
    for (const raw of list) {
      const pair = String(raw).split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const k = pair.slice(0, eq).trim();
        const v = pair.slice(eq + 1).trim();
        if (k) cookieJar.set(k, v);
      }
    }
  }

  function buildCookieHeader() {
    if (cookieJar.size === 0) return '';
    return Array.from(cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async function loginWithCreds(baseUrl, username, password) {
    if (!username || !password) {
      throw new Error('Faltan credenciales de WilReader (usuario y contraseña)');
    }
    const formBody = new URLSearchParams({ username, password }).toString();
    const res = await sendHttpRequest(`${baseUrl}/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(buildCookieHeader() ? { Cookie: buildCookieHeader() } : {}),
      },
      body: formBody,
    });
    absorbCookies(res.headers['set-cookie']);
    const loc = String(res.headers.location || '');
    if (res.statusCode === 200 && res.body.toLowerCase().includes('inválid')) {
      throw new Error('Usuario o contraseña de WilReader inválidos');
    }
    if ((res.statusCode === 302 || res.statusCode === 301) && loc.includes('/login')) {
      throw new Error('Usuario o contraseña de WilReader inválidos');
    }
    if (cookieJar.size === 0 && res.statusCode >= 400) {
      throw new Error(`Error de login WilReader (HTTP ${res.statusCode})`);
    }
  }

  async function authedJson(baseUrl, apiPath, reqOpts = {}, credsOverride = null) {
    const username = credsOverride?.username ?? config.username;
    const password = credsOverride?.password ?? config.password;

    const doReq = () =>
      sendHttpRequest(`${baseUrl}${apiPath}`, {
        method: reqOpts.method || 'GET',
        timeoutMs: reqOpts.timeoutMs || REQUEST_TIMEOUT_MS,
        headers: {
          Accept: 'application/json',
          ...(reqOpts.body ? { 'Content-Type': 'application/json' } : {}),
          ...(buildCookieHeader() ? { Cookie: buildCookieHeader() } : {}),
        },
        body: reqOpts.body ? JSON.stringify(reqOpts.body) : null,
      });

    let res = await doReq();
    absorbCookies(res.headers['set-cookie']);

    const redirectedToLogin =
      (res.statusCode === 302 || res.statusCode === 301) &&
      String(res.headers.location || '').includes('/login');

    if (redirectedToLogin || res.statusCode === 401) {
      await loginWithCreds(baseUrl, username, password);
      res = await doReq();
      absorbCookies(res.headers['set-cookie']);
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`HTTP ${res.statusCode} desde WilReader (${apiPath})`);
    }

    try {
      return JSON.parse(res.body || '{}');
    } catch {
      throw new Error(`Respuesta inválida (no JSON) desde WilReader (${apiPath})`);
    }
  }

  function recomputeVisibleAlarms() {
    const activeKeys = new Set(rawAlarms.map((a) => a.alarmKey));
    for (const key of Array.from(dismissedKeys)) {
      if (!activeKeys.has(key)) {
        dismissedKeys.delete(key);
      }
    }
    const visible = rawAlarms.filter((a) => !dismissedKeys.has(a.alarmKey));
    state.alarms = visible;
    state.totalProblems = visible.length;
    state.dismissedCount = rawAlarms.length - visible.length;
    state.hasAlert = state.totalProblems > 0;
  }

  function getState() {
    return {
      enabled: state.enabled,
      configured: state.configured,
      connected: state.connected,
      url: state.url,
      soundEnabled: state.soundEnabled,
      notifyEnabled: state.notifyEnabled,
      lastUpdated: state.lastUpdated,
      lastError: state.lastError,
      totalStreams: state.totalStreams,
      totalProblems: state.totalProblems,
      dismissedCount: state.dismissedCount,
      hasAlert: state.hasAlert,
      ccThreshold: state.ccThreshold,
      alarms: state.alarms.map((a) => ({ ...a, reasons: [...a.reasons] })),
      favorites: state.favorites.map((f) => ({ ...f })),
    };
  }

  function emitUpdate() {
    if (onUpdate) onUpdate(getState());
  }

  function configure(nextConfig = {}) {
    const prevUrl = config.url;
    const prevUser = config.username;
    const prevPass = config.password;

    if (nextConfig.enabled !== undefined) config.enabled = Boolean(nextConfig.enabled);
    if (nextConfig.url !== undefined) {
      config.url = normalizeWilreaderUrl(nextConfig.url) || DEFAULT_WILREADER_URL;
    }
    if (nextConfig.username !== undefined) config.username = String(nextConfig.username || '').trim();
    if (nextConfig.password !== undefined) config.password = String(nextConfig.password || '');
    if (nextConfig.soundEnabled !== undefined) config.soundEnabled = Boolean(nextConfig.soundEnabled);
    if (nextConfig.notifyEnabled !== undefined) config.notifyEnabled = Boolean(nextConfig.notifyEnabled);
    if (nextConfig.pollIntervalSec !== undefined) {
      const sec = Number(nextConfig.pollIntervalSec);
      config.pollIntervalSec = Number.isFinite(sec) && sec >= 3 ? sec : DEFAULT_POLL_INTERVAL_SEC;
    }

    if (config.url !== prevUrl || config.username !== prevUser || config.password !== prevPass) {
      cookieJar.clear();
    }

    state.enabled = config.enabled;
    state.url = config.url;
    state.soundEnabled = config.soundEnabled;
    state.notifyEnabled = config.notifyEnabled;
    state.configured = Boolean(config.url && config.username && config.password);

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
        const baseUrl = normalizeWilreaderUrl(config.url);
        if (!baseUrl) throw new Error('URL de WilReader no configurada');
        if (!config.username || !config.password) {
          throw new Error('Configurá usuario y contraseña de WilReader');
        }

        const [streams, statuses, globals, providers] = await Promise.all([
          authedJson(baseUrl, '/api/streams'),
          authedJson(baseUrl, '/api/streams_status'),
          authedJson(baseUrl, '/api/settings/alarm_globals').catch(() => ({ global_cc_threshold: 10 })),
          authedJson(baseUrl, '/api/providers').catch(() => []),
        ]);

        const providerMap = new Map();
        if (Array.isArray(providers)) {
          for (const p of providers) {
            if (p && p.id != null) providerMap.set(String(p.id), p);
          }
        }

        const threshold = Number.isFinite(Number(globals?.global_cc_threshold))
          ? Number(globals.global_cc_threshold)
          : 10;

        state.connected = true;
        state.lastUpdated = Date.now();
        state.lastError = null;
        state.ccThreshold = threshold;
        state.totalStreams = Array.isArray(streams) ? streams.length : 0;
        const statusMap = statuses && typeof statuses === 'object' ? statuses : {};
        state.favorites = Array.isArray(streams)
          ? streams
              .filter((s) => s && s.favorite && String(s.status || '').toLowerCase() === 'running')
              .map((s) => {
                const st = statusMap[String(s.id)] ?? statusMap[s.id] ?? {};
                const prov = s.provider_id != null ? providerMap.get(String(s.provider_id)) : null;
                return {
                  id: s.id,
                  name: String(s.name || `Stream ${s.id}`).trim(),
                  bitrate: Number.isFinite(Number(st.bitrate)) ? Number(st.bitrate) : null,
                  ccErrorsDelta: Number(st.cc_errors_delta) || 0,
                  videoHealth: String(st.video_health || 'UNKNOWN').trim().toUpperCase(),
                  audioHealth: String(st.audio_health || 'UNKNOWN').trim().toUpperCase(),
                  resolution: String(s.resolution || '').trim(),
                  videoPid: s.video_pid ?? null,
                  irdIp: String(s.ird_ip || '').trim(),
                  irdComment: String(s.ird_comment || '').trim(),
                  comment: String(s.comment || '').trim(),
                  providerName: prov ? String(prov.name || '').trim() : '',
                  providerDetails: prov ? String(prov.details || prov.satellite || prov.contact || '').trim() : '',
                };
              })
          : [];

        rawAlarms = evaluateWilreaderAlarms(streams, statuses, threshold);
        recomputeVisibleAlarms();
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
    const baseUrl = normalizeWilreaderUrl(configOverride.url || config.url);
    const username = configOverride.username !== undefined ? String(configOverride.username).trim() : config.username;
    const password = configOverride.password !== undefined ? String(configOverride.password) : config.password;

    try {
      if (!baseUrl) throw new Error('URL de WilReader no configurada');
      if (!username || !password) throw new Error('Ingresá usuario y contraseña');
      const savedCookies = new Map(cookieJar);
      cookieJar.clear();
      try {
        const [streams, statuses, globals] = await Promise.all([
          authedJson(baseUrl, '/api/streams', {}, { username, password }),
          authedJson(baseUrl, '/api/streams_status', {}, { username, password }),
          authedJson(baseUrl, '/api/settings/alarm_globals', {}, { username, password }).catch(() => ({ global_cc_threshold: 10 })),
        ]);
        const threshold = Number.isFinite(Number(globals?.global_cc_threshold))
          ? Number(globals.global_cc_threshold)
          : 10;
        const alarms = evaluateWilreaderAlarms(streams, statuses, threshold);
        return {
          ok: true,
          totalStreams: Array.isArray(streams) ? streams.length : 0,
          totalProblems: alarms.length,
          error: null,
        };
      } finally {
        cookieJar = savedCookies;
      }
    } catch (err) {
      return {
        ok: false,
        totalStreams: 0,
        totalProblems: 0,
        error: err ? err.message : 'Error desconocido',
      };
    }
  }

  async function fetchHistory(period = 'hour') {
    const baseUrl = normalizeWilreaderUrl(config.url);
    if (!baseUrl || !config.username || !config.password) return [];
    const safePeriod = ['hour', 'today', 'yesterday'].includes(period) ? period : 'hour';
    const data = await authedJson(baseUrl, `/api/alarms/history?period=${safePeriod}`);
    return Array.isArray(data) ? data : [];
  }

  async function toggleStreamAlarms(streamId) {
    const baseUrl = normalizeWilreaderUrl(config.url);
    if (!baseUrl) throw new Error('URL de WilReader no configurada');
    const res = await authedJson(baseUrl, `/api/stream/${Number(streamId)}/toggle_alarms`, {
      method: 'POST',
    });
    await refresh();
    return res;
  }

  const videoCache = new Map();

  async function captureFavoriteVideo(streamId) {
    const sid = Number(streamId);
    const cached = videoCache.get(sid);
    if (cached && Date.now() - cached.ts < 45000) {
      return cached.data;
    }
    const baseUrl = normalizeWilreaderUrl(config.url);
    if (!baseUrl) throw new Error('URL de WilReader no configurada');
    const data = await authedJson(baseUrl, `/api/capture_video/${sid}`, {
      method: 'POST',
      timeoutMs: 45000,
    });
    const rel = String(data?.video_url || '');
    const videoUrl = rel
      ? (/^https?:\/\//i.test(rel) ? rel : `${baseUrl}${rel.startsWith('/') ? '' : '/'}${rel}`)
      : '';
    const result = {
      streamId: sid,
      videoUrl,
      audioLevels: Array.isArray(data?.audio_levels) ? data.audio_levels : [],
    };
    if (videoUrl) {
      videoCache.set(sid, { ts: Date.now(), data: result });
    }
    return result;
  }

  function dismissAlarm(alarmKey) {
    if (alarmKey) {
      dismissedKeys.add(String(alarmKey));
      recomputeVisibleAlarms();
      emitUpdate();
    }
    return getState();
  }

  function restoreDismissed() {
    if (dismissedKeys.size > 0) {
      dismissedKeys.clear();
      recomputeVisibleAlarms();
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

  async function fetchStreamHistory(streamId) {
    const baseUrl = normalizeWilreaderUrl(config.url);
    if (!baseUrl || !config.username || !config.password) return [];
    const data = await authedJson(baseUrl, `/api/history/${Number(streamId)}`);
    return Array.isArray(data) ? data.slice(-60) : [];
  }

  return {
    configure,
    refresh,
    testConnection,
    fetchHistory,
    fetchStreamHistory,
    toggleStreamAlarms,
    captureFavoriteVideo,
    startPolling,
    stopPolling,
    getState,
    dismissAlarm,
    restoreDismissed,
  };
}

module.exports = {
  DEFAULT_WILREADER_URL,
  normalizeWilreaderUrl,
  evaluateWilreaderAlarms,
  createWilreaderService,
};
