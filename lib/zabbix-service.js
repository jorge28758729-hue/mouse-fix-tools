const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');

const SEVERITY_LABELS = Object.freeze({
  0: 'No clasificado',
  1: 'Información',
  2: 'Advertencia',
  3: 'Promedio',
  4: 'Alta',
  5: 'Desastre',
});

const DEFAULT_POLL_INTERVAL_SEC = 30;
const DEFAULT_TIMEOUT_MS = 8000;

/**
 * Parses a comma-separated keyword string into normalized lowercase terms.
 * @param {string} raw
 * @returns {string[]}
 */
function parseKeywordFilter(raw) {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Returns true if the problem matches any keyword (or if no keywords are set).
 * @param {{ host?: string, name?: string }} problem
 * @param {string[]} keywords
 * @returns {boolean}
 */
function matchesKeywordFilter(problem, keywords) {
  if (!Array.isArray(keywords) || keywords.length === 0) return true;
  const haystack = `${problem?.host || ''} ${problem?.name || ''}`.toLowerCase();
  return keywords.some((kw) => haystack.includes(kw));
}

/**
 * Normalizes a Zabbix base or endpoint URL into a full `.../api_jsonrpc.php` URL.
 * @param {string} rawUrl
 * @returns {string}
 */
function normalizeZabbixUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return '';
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const rpcPath = cleanPath.endsWith('/api_jsonrpc.php')
    ? cleanPath
    : `${cleanPath}/api_jsonrpc.php`;

  return `${parsed.origin}${rpcPath}`;
}

/**
 * Executes a single Zabbix JSON-RPC 2.0 request.
 */
function rpcCall(endpoint, method, params = {}, options = {}) {
  const {
    token = null,
    useBearer = true,
    allowInsecureTls = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    id = 1,
  } = options;

  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(endpoint);
    } catch {
      reject(new Error('URL de Zabbix inválida'));
      return;
    }

    const bodyObj = {
      jsonrpc: '2.0',
      method,
      params,
      id,
    };

    const headers = {
      'Content-Type': 'application/json-rpc',
    };

    if (token) {
      if (useBearer) {
        headers.Authorization = `Bearer ${token}`;
      } else {
        bodyObj.auth = token;
      }
    }

    const payload = JSON.stringify(bodyObj);
    headers['Content-Length'] = Buffer.byteLength(payload);

    const isHttps = parsed.protocol === 'https:';
    const client = isHttps ? https : http;
    const reqOptions = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      method: 'POST',
      headers,
      timeout: timeoutMs,
    };

    if (isHttps) {
      reqOptions.rejectUnauthorized = !allowInsecureTls;
    }

    const req = client.request(reqOptions, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        raw += chunk;
      });
      res.on('end', () => {
        let data = null;
        try {
          data = raw ? JSON.parse(raw) : null;
        } catch {
          reject(new Error(`Respuesta JSON inválida (HTTP ${res.statusCode})`));
          return;
        }

        if (data && data.error) {
          const msg = data.error.data || data.error.message || 'Error JSON-RPC de Zabbix';
          const err = new Error(msg);
          err.rpcError = data.error;
          err.statusCode = res.statusCode;
          reject(err);
          return;
        }

        if (res.statusCode && res.statusCode >= 400) {
          const err = new Error(`HTTP ${res.statusCode}`);
          err.statusCode = res.statusCode;
          reject(err);
          return;
        }

        resolve(data ? data.result : null);
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Timeout al conectar con Zabbix'));
    });

    req.write(payload);
    req.end();
  });
}

function isAuthOrBearerRejection(err) {
  if (!err) return false;
  if (err.statusCode === 400 || err.statusCode === 401 || err.statusCode === 403) return true;
  if (err.rpcError) return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('auth') || msg.includes('bearer') || msg.includes('session') || msg.includes('login');
}

async function callWithAuthFallback(endpoint, method, params, authState, allowInsecureTls) {
  const tryBearer = authState.authMode !== 'auth';
  try {
    return await rpcCall(endpoint, method, params, {
      token: authState.token,
      useBearer: tryBearer,
      allowInsecureTls,
    });
  } catch (err) {
    if (tryBearer && authState.token && isAuthOrBearerRejection(err)) {
      const result = await rpcCall(endpoint, method, params, {
        token: authState.token,
        useBearer: false,
        allowInsecureTls,
      });
      authState.authMode = 'auth';
      return result;
    }
    throw err;
  }
}

async function loginZabbix(endpoint, username, password, allowInsecureTls) {
  const token = await rpcCall(
    endpoint,
    'user.login',
    { username, password },
    { allowInsecureTls }
  );
  if (!token || typeof token !== 'string') {
    throw new Error('Token de autenticación inválido');
  }
  return token;
}

function mapProblem(problem, hostByTriggerId) {
  const rawSeverity = Number(problem.severity);
  const severity = Number.isInteger(rawSeverity) && rawSeverity >= 0 && rawSeverity <= 5 ? rawSeverity : 0;
  const triggerId = problem.objectid != null ? String(problem.objectid) : '';
  return {
    eventid: problem.eventid != null ? String(problem.eventid) : '',
    name: String(problem.name || ''),
    host: hostByTriggerId.get(triggerId) || '',
    severity,
    severityLabel: SEVERITY_LABELS[severity] || SEVERITY_LABELS[0],
    clock: Number(problem.clock) || 0,
    acknowledged: problem.acknowledged === '1' || problem.acknowledged === 1 || problem.acknowledged === true,
  };
}

async function callAuthenticatedMethod(cfg, authState, method, params) {
  const endpoint = normalizeZabbixUrl(cfg.url);
  if (!endpoint) {
    throw new Error('URL de Zabbix no configurada');
  }
  if (!cfg.username) {
    throw new Error('Usuario de Zabbix no configurado');
  }

  let loggedInFresh = false;
  if (!authState.token) {
    authState.token = await loginZabbix(endpoint, cfg.username, cfg.password, cfg.allowInsecureTls);
    loggedInFresh = true;
  }

  try {
    const result = await callWithAuthFallback(
      endpoint,
      method,
      params,
      authState,
      cfg.allowInsecureTls
    );
    return { result, endpoint };
  } catch (err) {
    if (!loggedInFresh && isAuthOrBearerRejection(err)) {
      authState.token = await loginZabbix(endpoint, cfg.username, cfg.password, cfg.allowInsecureTls);
      const result = await callWithAuthFallback(
        endpoint,
        method,
        params,
        authState,
        cfg.allowInsecureTls
      );
      return { result, endpoint };
    }
    throw err;
  }
}

async function closeProblemWithAuth(cfg, authState, eventid) {
  await callAuthenticatedMethod(cfg, authState, 'event.acknowledge', {
    eventids: [String(eventid)],
    action: 1,
  });
}

async function fetchProblemsWithAuth(cfg, authState) {
  const problemParams = {
    output: ['eventid', 'objectid', 'clock', 'name', 'severity', 'acknowledged'],
    recent: false,
    sortfield: ['eventid'],
    sortorder: 'DESC',
    limit: 50,
  };

  const { result: rawProblems, endpoint } = await callAuthenticatedMethod(
    cfg,
    authState,
    'problem.get',
    problemParams
  );

  const list = Array.isArray(rawProblems) ? rawProblems : [];
  const triggerIds = Array.from(
    new Set(list.map((p) => (p && p.objectid != null ? String(p.objectid) : '')).filter(Boolean))
  );

  const hostByTriggerId = new Map();
  if (triggerIds.length > 0) {
    try {
      const triggers = await callWithAuthFallback(
        endpoint,
        'trigger.get',
        {
          triggerids: triggerIds,
          output: ['triggerid'],
          selectHosts: ['host', 'name'],
        },
        authState,
        cfg.allowInsecureTls
      );
      if (Array.isArray(triggers)) {
        for (const t of triggers) {
          const tid = t && t.triggerid != null ? String(t.triggerid) : '';
          const firstHost = Array.isArray(t?.hosts) && t.hosts.length > 0 ? t.hosts[0] : null;
          const hostName = firstHost ? firstHost.name || firstHost.host || '' : '';
          if (tid && hostName) {
            hostByTriggerId.set(tid, String(hostName));
          }
        }
      }
    } catch {
      // Host enrichment is optional; keep problems even if trigger.get fails.
    }
  }

  return list.map((p) => mapProblem(p, hostByTriggerId));
}

function createZabbixService(options = {}) {
  const onUpdate = typeof options.onUpdate === 'function' ? options.onUpdate : null;

  const config = {
    enabled: false,
    url: '',
    username: '',
    password: '',
    pollIntervalSec: DEFAULT_POLL_INTERVAL_SEC,
    allowInsecureTls: false,
    keywordFilter: '',
  };

  const authState = {
    token: null,
    authMode: 'bearer',
  };

  const state = {
    enabled: false,
    configured: false,
    connected: false,
    lastUpdated: null,
    lastError: null,
    totalProblems: 0,
    criticalCount: 0,
    dismissedCount: 0,
    hasAlert: false,
    problems: [],
  };

  let rawProblems = [];
  const dismissedEventIds = new Set();
  let pollTimer = null;
  let refreshInFlight = null;

  function recomputeVisibleProblems() {
    const activeIds = new Set(rawProblems.map((p) => String(p.eventid)));
    for (const id of Array.from(dismissedEventIds)) {
      if (!activeIds.has(id)) {
        dismissedEventIds.delete(id);
      }
    }
    const keywords = parseKeywordFilter(config.keywordFilter);
    const matched = rawProblems.filter((p) => matchesKeywordFilter(p, keywords));
    const visible = matched.filter((p) => !dismissedEventIds.has(String(p.eventid)));
    state.problems = visible;
    state.totalProblems = visible.length;
    state.criticalCount = visible.filter((p) => p.severity >= 3).length;
    state.dismissedCount = matched.length - visible.length;
    state.hasAlert = state.totalProblems > 0;
  }

  function getState() {
    return {
      enabled: state.enabled,
      configured: state.configured,
      connected: state.connected,
      lastUpdated: state.lastUpdated,
      lastError: state.lastError,
      totalProblems: state.totalProblems,
      criticalCount: state.criticalCount,
      dismissedCount: state.dismissedCount,
      hasAlert: state.hasAlert,
      problems: state.problems.map((p) => ({ ...p })),
    };
  }

  function emitUpdate() {
    if (onUpdate) {
      onUpdate(getState());
    }
  }

  function configure(nextConfig = {}) {
    const prevUrl = config.url;
    const prevUser = config.username;
    const prevPass = config.password;
    const prevTls = config.allowInsecureTls;

    if (nextConfig.enabled !== undefined) config.enabled = Boolean(nextConfig.enabled);
    if (nextConfig.url !== undefined) config.url = String(nextConfig.url || '').trim();
    if (nextConfig.username !== undefined) config.username = String(nextConfig.username || '').trim();
    if (nextConfig.password !== undefined) config.password = String(nextConfig.password || '');
    if (nextConfig.allowInsecureTls !== undefined) config.allowInsecureTls = Boolean(nextConfig.allowInsecureTls);
    if (nextConfig.keywordFilter !== undefined) config.keywordFilter = String(nextConfig.keywordFilter || '').trim();
    if (nextConfig.pollIntervalSec !== undefined) {
      const sec = Number(nextConfig.pollIntervalSec);
      config.pollIntervalSec = Number.isFinite(sec) && sec >= 1 ? sec : DEFAULT_POLL_INTERVAL_SEC;
    }

    if (
      config.url !== prevUrl ||
      config.username !== prevUser ||
      config.password !== prevPass ||
      config.allowInsecureTls !== prevTls
    ) {
      authState.token = null;
      authState.authMode = 'bearer';
    }

    state.enabled = config.enabled;
    state.configured = Boolean(normalizeZabbixUrl(config.url) && config.username);
    recomputeVisibleProblems();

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
        const problems = await fetchProblemsWithAuth(config, authState);
        state.connected = true;
        state.lastUpdated = Date.now();
        state.lastError = null;
        rawProblems = problems;
        recomputeVisibleProblems();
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
    const tempCfg = {
      ...config,
      ...configOverride,
      url: configOverride.url !== undefined ? String(configOverride.url || '').trim() : config.url,
      username:
        configOverride.username !== undefined ? String(configOverride.username || '').trim() : config.username,
      password: configOverride.password !== undefined ? String(configOverride.password || '') : config.password,
      allowInsecureTls:
        configOverride.allowInsecureTls !== undefined
          ? Boolean(configOverride.allowInsecureTls)
          : config.allowInsecureTls,
    };

    const tempAuth = { token: null, authMode: 'bearer' };
    try {
      const problems = await fetchProblemsWithAuth(tempCfg, tempAuth);
      return {
        ok: true,
        totalProblems: problems.length,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        totalProblems: 0,
        error: err ? err.message : 'Error desconocido',
      };
    }
  }

  function startPolling() {
    stopPolling();
    const intervalMs = Math.max(1000, (config.pollIntervalSec || DEFAULT_POLL_INTERVAL_SEC) * 1000);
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

  async function dismissProblem(eventid) {
    if (eventid !== undefined && eventid !== null) {
      const id = String(eventid);
      let closedInZabbix = false;
      if (state.configured) {
        try {
          await closeProblemWithAuth(config, authState, id);
          closedInZabbix = true;
        } catch {
          // If Zabbix rejects manual close (e.g. trigger doesn't allow it), fall back to local hide.
        }
      }
      if (closedInZabbix) {
        rawProblems = rawProblems.filter((p) => String(p.eventid) !== id);
        dismissedEventIds.delete(id);
      } else {
        dismissedEventIds.add(id);
      }
      recomputeVisibleProblems();
      emitUpdate();
    }
    return getState();
  }

  function restoreDismissed() {
    if (dismissedEventIds.size > 0) {
      dismissedEventIds.clear();
      recomputeVisibleProblems();
      emitUpdate();
    }
    return getState();
  }

  return {
    configure,
    testConnection,
    refresh,
    startPolling,
    stopPolling,
    getState,
    dismissProblem,
    restoreDismissed,
  };
}

module.exports = {
  SEVERITY_LABELS,
  normalizeZabbixUrl,
  parseKeywordFilter,
  matchesKeywordFilter,
  createZabbixService,
};
