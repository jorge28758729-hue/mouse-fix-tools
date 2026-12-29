const { execFile, spawn } = require('node:child_process');
const dns = require('node:dns').promises;
const net = require('node:net');

const MAX_PING_HISTORY = 60;
const MAX_TRACEROUTE_HOPS = 20;

function normalizePingTarget(target) {
  if (typeof target !== 'string') return '';
  let clean = target.trim();
  clean = clean.replace(/^https?:\/\//i, '');
  clean = clean.split('/')[0];
  return clean.trim();
}

function isValidPingTarget(target) {
  const clean = normalizePingTarget(target);
  if (!clean || clean.length > 253) return false;
  return /^[a-zA-Z0-9.:-]+$/.test(clean);
}

function parseWindowsPingOutput(stdout) {
  if (!stdout) return { ok: false, ms: null };
  const match = stdout.match(/(?:tiempo|time)\s*([<=])\s*(\d+(?:\.\d+)?)\s*ms/i);
  if (match) {
    const val = Math.round(Number.parseFloat(match[2]));
    return { ok: true, ms: match[1] === '<' ? 1 : val };
  }
  return { ok: false, ms: null };
}

function parseTracerouteLine(line) {
  if (typeof line !== 'string') return null;
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Ignore header lines like "traceroute to ..." or "Traza a ..."
  const hopMatch = trimmed.match(/^(\d+)\s+(.+)$/);
  if (!hopMatch) return null;

  const hop = Number.parseInt(hopMatch[1], 10);
  if (!Number.isFinite(hop) || hop < 1 || hop > 64) return null;

  const rest = hopMatch[2].trim();
  if (/^\*(\s+\*)*(\s+.*)?$/.test(rest) && !/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(rest)) {
    return { hop, ip: null, ms: null, silent: true };
  }

  // Match IPv4 or IPv6 address in the line
  const ipv4Match = rest.match(/\b((?:\d{1,3}\.){3}\d{1,3})\b/);
  const ipv6Match = rest.match(/\b([0-9a-fA-F:]*:[0-9a-fA-F:]*)\b/);
  const ip = ipv4Match ? ipv4Match[1] : ipv6Match ? ipv6Match[1] : null;

  if (!ip) {
    return { hop, ip: null, ms: null, silent: true };
  }

  // Match latency like "6.554 ms" or "<1 ms"
  const msMatch = rest.match(/(?:<\s*)?(\d+(?:\.\d+)?)\s*ms/i);
  const ms = msMatch ? Math.max(1, Math.round(Number.parseFloat(msMatch[1]))) : null;

  return { hop, ip, ms, silent: false };
}

function runSinglePing(target, timeoutMs = 1500) {
  const isWin = process.platform === 'win32';
  const cmd = isWin ? 'ping.exe' : '/sbin/ping';
  const args = isWin
    ? ['-n', '1', '-w', String(timeoutMs), target]
    : ['-c', '1', '-W', String(timeoutMs), target];
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs + 2000 },
      (err, stdout) => {
        const parsed = parseWindowsPingOutput(stdout || '');
        if (!parsed.ok && err) {
          resolve({ ok: false, ms: null });
          return;
        }
        resolve(parsed);
      }
    );
  });
}

async function resolveTargetIp(target) {
  if (net.isIP(target) !== 0) {
    return { ip: target, isHostname: false, error: null };
  }
  try {
    const res = await dns.lookup(target, { family: 4 });
    return { ip: res.address, isHostname: true, error: null };
  } catch {
    try {
      const res = await dns.lookup(target);
      return { ip: res.address, isHostname: true, error: null };
    } catch {
      return { ip: null, isHostname: true, error: 'No se pudo resolver el dominio.' };
    }
  }
}

function findLatencyJump(hops) {
  const responding = hops.filter((h) => !h.silent && h.ip && typeof h.avgMs === 'number');
  let best = null;
  let prevMs = 0;
  for (const h of responding) {
    const delta = h.avgMs - prevMs;
    if (delta >= 40 && (!best || delta > best.delta)) {
      best = { hop: h.hop, ip: h.ip, delta: Math.round(delta) };
    }
    prevMs = h.avgMs;
  }
  return best;
}

function buildDiagnosis(state) {
  if (state.dnsError) {
    return {
      level: 'error',
      title: 'Error de resolución DNS',
      detail: 'No se pudo resolver el dominio a una IP. Verificá el nombre o tu servidor DNS.',
    };
  }

  const hops = state.hops || [];
  const respondingHops = hops.filter((h) => !h.silent && h.ip);
  const firstHop = respondingHops.find((h) => h.hop === 1);

  if (state.sent === 0) {
    return {
      level: 'info',
      title: 'Analizando ruta...',
      detail: 'Resolviendo saltos y midiendo latencia inicial.',
    };
  }

  const destTotalLoss = state.sent >= 2 && state.received === 0;
  if (destTotalLoss) {
    if (firstHop && firstHop.sent >= 2 && firstHop.lossPct >= 50) {
      return {
        level: 'error',
        title: 'Falla en red local (Salto #1)',
        detail: `Tu router (${firstHop.ip}) tiene ${firstHop.lossPct}% de pérdida. Revisá Wi‑Fi o cable.`,
      };
    }
    if (respondingHops.length > 0) {
      const lastResp = respondingHops[respondingHops.length - 1];
      return {
        level: 'error',
        title: 'Destino sin respuesta (100% pérdida)',
        detail: `La ruta llega hasta el salto #${lastResp.hop} (${lastResp.ip}), pero el destino no responde ICMP o está bloqueado.`,
      };
    }
    return {
      level: 'error',
      title: 'Sin conectividad',
      detail: 'Ningún salto responde. Verificá tu conexión a internet.',
    };
  }

  if (state.sent >= 2 && state.lossPct > 0) {
    if (firstHop && firstHop.sent >= 2 && firstHop.lossPct >= 5) {
      return {
        level: 'error',
        title: 'Pérdida en red local (Salto #1)',
        detail: `Pérdida del ${firstHop.lossPct}% desde el router (${firstHop.ip}), propagada al destino (${state.lossPct}%).`,
      };
    }
    const lossyHop = respondingHops.find(
      (h) => h.hop > 1 && h.ip !== state.resolvedIp && h.sent >= 2 && h.lossPct >= 5
    );
    if (lossyHop) {
      return {
        level: 'warn',
        title: `Pérdida desde salto #${lossyHop.hop}`,
        detail: `Se detecta ${lossyHop.lossPct}% de pérdida en ${lossyHop.ip} y ${state.lossPct}% en destino (posible congestión en ISP/ruta).`,
      };
    }
    return {
      level: 'warn',
      title: `Pérdida de paquetes (${state.lossPct}%)`,
      detail: 'Hay pérdida en el destino sin pérdida previa en saltos intermedios.',
    };
  }

  const highLatency =
    (state.avgMs !== null && state.avgMs > 120) ||
    (state.lastMs !== null && state.lastMs > 150);
  const highJitter = state.jitterMs > 30;

  if (highLatency || highJitter) {
    const jump = findLatencyJump(hops);
    const jumpNote = jump ? ` Mayor salto en #${jump.hop} (${jump.ip}): +${jump.delta}ms.` : '';
    return {
      level: 'warn',
      title: highJitter && !highLatency ? 'Conexión inestable (Jitter alto)' : 'Latencia elevada al destino',
      detail: `Promedio ${state.avgMs ?? state.lastMs ?? 0}ms, jitter ${state.jitterMs}ms.${jumpNote}`,
    };
  }

  const intermediateAlerts = hops.filter(
    (h) => h.ip !== state.resolvedIp && (h.silent || (h.sent >= 2 && h.lossPct >= 10))
  );
  if (intermediateAlerts.length > 0 && state.received > 0) {
    return {
      level: 'ok',
      title: 'Conexión estable (límite ICMP intermedio)',
      detail: `Destino sin pérdida (${state.avgMs ?? state.lastMs ?? 0}ms). Los "*" o pérdidas intermedias no afectan el tráfico final.`,
    };
  }

  return {
    level: 'ok',
    title: 'Conexión saludable',
    detail: `Sin pérdida de paquetes. Promedio ${state.avgMs ?? state.lastMs ?? 0}ms, jitter ${state.jitterMs}ms.`,
  };
}

function createPingMonitor(options = {}) {
  const onUpdate = options.onUpdate || (() => {});
  let timer = null;
  let inFlight = false;
  let runId = 0;
  let tracerouteProc = null;
  let hopAccumulators = new Map();

  let state = {
    active: false,
    target: '',
    resolvedIp: null,
    isHostname: false,
    dnsError: null,
    startedAt: null,
    elapsedSec: 0,
    sent: 0,
    received: 0,
    lost: 0,
    lossPct: 0,
    lastMs: null,
    minMs: null,
    maxMs: null,
    avgMs: null,
    jitterMs: 0,
    history: [],
    traceStatus: 'idle',
    hops: [],
    diagnosis: null,
  };

  let sumMs = 0;
  let prevOkMs = null;
  let jitterSum = 0;
  let jitterCount = 0;

  function resetStats(target) {
    sumMs = 0;
    prevOkMs = null;
    jitterSum = 0;
    jitterCount = 0;
    hopAccumulators = new Map();
    state = {
      active: true,
      target,
      resolvedIp: net.isIP(target) !== 0 ? target : null,
      isHostname: net.isIP(target) === 0,
      dnsError: null,
      startedAt: Date.now(),
      elapsedSec: 0,
      sent: 0,
      received: 0,
      lost: 0,
      lossPct: 0,
      lastMs: null,
      minMs: null,
      maxMs: null,
      avgMs: null,
      jitterMs: 0,
      history: [],
      traceStatus: 'discovering',
      hops: [],
      diagnosis: null,
    };
    state.diagnosis = buildDiagnosis(state);
  }

  function recordSample(sample, ts = Date.now()) {
    state.sent += 1;
    if (sample.ok && typeof sample.ms === 'number') {
      state.received += 1;
      state.lastMs = sample.ms;
      sumMs += sample.ms;
      state.minMs = state.minMs === null ? sample.ms : Math.min(state.minMs, sample.ms);
      state.maxMs = state.maxMs === null ? sample.ms : Math.max(state.maxMs, sample.ms);
      state.avgMs = Math.round(sumMs / state.received);

      if (prevOkMs !== null) {
        jitterSum += Math.abs(sample.ms - prevOkMs);
        jitterCount += 1;
        state.jitterMs = Math.round(jitterSum / jitterCount);
      }
      prevOkMs = sample.ms;
    } else {
      state.lost += 1;
      state.lastMs = null;
    }

    state.lossPct = state.sent > 0 ? Number(((state.lost / state.sent) * 100).toFixed(1)) : 0;
    if (state.startedAt) {
      state.elapsedSec = Math.max(0, Math.floor((ts - state.startedAt) / 1000));
    }

    state.history.push({ ts, ok: sample.ok, ms: sample.ms });
    if (state.history.length > MAX_PING_HISTORY) {
      state.history.shift();
    }
    state.diagnosis = buildDiagnosis(state);
  }

  function upsertHopFromTrace(parsed) {
    if (!parsed) return;
    const existingIdx = state.hops.findIndex((h) => h.hop === parsed.hop);
    const hopObj = {
      hop: parsed.hop,
      ip: parsed.ip,
      silent: parsed.silent,
      sent: parsed.silent ? 0 : 1,
      received: parsed.silent ? 0 : parsed.ms !== null ? 1 : 0,
      lost: parsed.silent ? 0 : parsed.ms === null ? 1 : 0,
      lossPct: 0,
      lastMs: parsed.ms,
      minMs: parsed.ms,
      maxMs: parsed.ms,
      avgMs: parsed.ms,
    };

    if (!parsed.silent && parsed.ms !== null) {
      hopAccumulators.set(parsed.hop, { sumMs: parsed.ms });
    } else {
      hopAccumulators.set(parsed.hop, { sumMs: 0 });
    }

    if (existingIdx >= 0) {
      state.hops[existingIdx] = hopObj;
    } else {
      state.hops.push(hopObj);
      state.hops.sort((a, b) => a.hop - b.hop);
    }
    state.diagnosis = buildDiagnosis(state);
  }

  function recordHopSample(hopNumber, sample) {
    const hop = state.hops.find((h) => h.hop === hopNumber);
    if (!hop || hop.silent || !hop.ip) return;

    hop.sent += 1;
    const acc = hopAccumulators.get(hopNumber) || { sumMs: 0 };
    if (sample.ok && typeof sample.ms === 'number') {
      hop.received += 1;
      hop.lastMs = sample.ms;
      acc.sumMs += sample.ms;
      hop.minMs = hop.minMs === null ? sample.ms : Math.min(hop.minMs, sample.ms);
      hop.maxMs = hop.maxMs === null ? sample.ms : Math.max(hop.maxMs, sample.ms);
      hop.avgMs = Math.round(acc.sumMs / hop.received);
    } else {
      hop.lost += 1;
      hop.lastMs = null;
    }
    hopAccumulators.set(hopNumber, acc);
    hop.lossPct = hop.sent > 0 ? Number(((hop.lost / hop.sent) * 100).toFixed(1)) : 0;
  }

  function stopTraceroute() {
    if (tracerouteProc) {
      try {
        tracerouteProc.kill();
      } catch {
        // ignore
      }
      tracerouteProc = null;
    }
  }

  function startTraceroute(currentRunId, traceTarget) {
    stopTraceroute();
    const isWin = process.platform === 'win32';
    const cmd = isWin ? 'tracert.exe' : '/usr/sbin/traceroute';
    const args = isWin
      ? ['-d', '-h', String(MAX_TRACEROUTE_HOPS), '-w', '800', traceTarget]
      : ['-n', '-q', '1', '-w', '1', '-m', String(MAX_TRACEROUTE_HOPS), traceTarget];

    let buffer = '';
    try {
      const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      tracerouteProc = proc;

      proc.stdout.on('data', (chunk) => {
        if (currentRunId !== runId || !state.active) return;
        buffer += chunk.toString('utf8');
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        let changed = false;
        for (const line of lines) {
          const parsed = parseTracerouteLine(line);
          if (parsed) {
            upsertHopFromTrace(parsed);
            changed = true;
          }
        }
        if (changed) onUpdate(getState());
      });

      proc.on('close', () => {
        if (tracerouteProc === proc) tracerouteProc = null;
        if (currentRunId !== runId || !state.active) return;
        if (buffer.trim()) {
          const parsed = parseTracerouteLine(buffer);
          if (parsed) upsertHopFromTrace(parsed);
        }
        state.traceStatus = state.hops.length > 0 ? 'done' : 'error';
        state.diagnosis = buildDiagnosis(state);
        onUpdate(getState());
      });

      proc.on('error', () => {
        if (tracerouteProc === proc) tracerouteProc = null;
        if (currentRunId !== runId || !state.active) return;
        state.traceStatus = 'error';
        state.diagnosis = buildDiagnosis(state);
        onUpdate(getState());
      });
    } catch {
      state.traceStatus = 'error';
      state.diagnosis = buildDiagnosis(state);
    }
  }

  let tickCount = 0;

  async function tick(currentRunId) {
    if (!state.active || inFlight || currentRunId !== runId) return;
    inFlight = true;
    tickCount += 1;
    try {
      const pingHost = state.resolvedIp || state.target;
      // Only re-ping traceroute hops every 4th tick (~8s) instead of every tick
      const shouldPingHops = state.tracerouteEnabled && tickCount % 4 === 1;
      const hopsToPing = shouldPingHops
        ? state.hops.filter((h) => !h.silent && h.ip).map((h) => ({ hop: h.hop, ip: h.ip }))
        : [];

      const [targetSample, ...hopResults] = await Promise.all([
        runSinglePing(pingHost, 1500),
        ...hopsToPing.map(async (h) => ({
          hop: h.hop,
          sample: await runSinglePing(h.ip, 1200),
        })),
      ]);

      if (!state.active || currentRunId !== runId) return;
      recordSample(targetSample);
      for (const hr of hopResults) {
        recordHopSample(hr.hop, hr.sample);
      }
      state.diagnosis = buildDiagnosis(state);
      onUpdate(getState());
    } finally {
      inFlight = false;
    }
  }

  function start(target) {
    const clean = normalizePingTarget(target);
    if (!isValidPingTarget(clean)) {
      return { ok: false, error: 'Dirección IP o dominio inválido.' };
    }
    stop(false);
    runId += 1;
    const currentRunId = runId;
    resetStats(clean);
    onUpdate(getState());

    (async () => {
      const dnsRes = await resolveTargetIp(clean);
      if (currentRunId !== runId || !state.active) return;
      state.resolvedIp = dnsRes.ip;
      state.isHostname = dnsRes.isHostname;
      state.dnsError = dnsRes.error;
      state.diagnosis = buildDiagnosis(state);
      onUpdate(getState());

      if (!dnsRes.error) {
        if (state.tracerouteEnabled) {
          startTraceroute(currentRunId, dnsRes.ip || clean);
        }
        tickCount = 0;
        tick(currentRunId);
        timer = setInterval(() => tick(currentRunId), 2000);
      } else {
        state.traceStatus = 'error';
        onUpdate(getState());
      }
    })();

    return { ok: true, state: getState() };
  }

  function stop(emit = true) {
    runId += 1;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    stopTraceroute();
    state.active = false;
    if (state.traceStatus === 'discovering') {
      state.traceStatus = state.hops.length > 0 ? 'done' : 'idle';
    }
    if (emit) onUpdate(getState());
    return { ok: true, state: getState() };
  }

  function getState() {
    return {
      ...state,
      elapsedSec:
        state.active && state.startedAt
          ? Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000))
          : state.elapsedSec,
      history: [...state.history],
      hops: state.hops.map((h) => ({ ...h })),
      diagnosis: state.diagnosis ? { ...state.diagnosis } : null,
    };
  }

  function setTracerouteEnabled(enabled) {
    state.tracerouteEnabled = Boolean(enabled);
    if (!state.tracerouteEnabled) {
      stopTraceroute();
      state.traceStatus = 'idle';
    } else if (state.active && !state.dnsError) {
      startTraceroute(runId, state.resolvedIp || state.target);
    }
    onUpdate(getState());
    return state.tracerouteEnabled;
  }

  return {
    start,
    stop,
    setTracerouteEnabled,
    getState,
    recordSample,
    upsertHopFromTrace,
    recordHopSample,
  };
}

function computePingAlert(item) {
  if (!item) return { hasAlert: false, alertReason: null };
  if (item.dnsError) {
    return { hasAlert: true, alertReason: 'Error DNS' };
  }
  if (item.sent > 0 && item.received === 0) {
    return { hasAlert: true, alertReason: 'Sin respuesta' };
  }
  if (item.sent > 0 && item.lastMs === null) {
    return { hasAlert: true, alertReason: `Timeout (${item.lossPct}%)` };
  }
  if (item.sent > 0 && item.lost > 0) {
    return { hasAlert: true, alertReason: `Pérdida ${item.lossPct}%` };
  }
  if (item.diagnosis?.level === 'error') {
    return { hasAlert: true, alertReason: item.diagnosis.title || 'Error' };
  }
  return { hasAlert: false, alertReason: null };
}

function createPingManager(options = {}) {
  const onUpdate = options.onUpdate || (() => {});
  const maxTargets = options.maxTargets || 8;
  const monitors = new Map();
  let selectedId = null;

  function buildItemState(id, mon) {
    const raw = mon.getState();
    const alert = computePingAlert(raw);
    return {
      id,
      ...raw,
      ...alert,
    };
  }

  function getState() {
    const items = [];
    for (const [id, mon] of monitors.entries()) {
      items.push(buildItemState(id, mon));
    }
    const resolvedSelectedId =
      selectedId && monitors.has(selectedId) ? selectedId : items[0]?.id || null;
    selectedId = resolvedSelectedId;
    const activeCount = items.filter((i) => i.active).length;
    const alertCount = items.filter((i) => i.hasAlert).length;

    return {
      items,
      selectedId: resolvedSelectedId,
      active: activeCount > 0,
      activeCount,
      alertCount,
      hasAnyAlert: alertCount > 0,
    };
  }

  function emit() {
    onUpdate(getState());
  }

  function start(target) {
    const clean = normalizePingTarget(target);
    if (!isValidPingTarget(clean)) {
      return { ok: false, error: 'Dirección IP o dominio inválido.' };
    }

    if (monitors.has(clean)) {
      selectedId = clean;
      const existing = monitors.get(clean);
      if (!existing.getState().active) {
        existing.start(clean);
      } else {
        emit();
      }
      return { ok: true, id: clean, state: getState() };
    }

    if (monitors.size >= maxTargets) {
      return { ok: false, error: `Máximo ${maxTargets} pings simultáneos.` };
    }

    const mon = createPingMonitor({
      onUpdate: () => emit(),
    });
    monitors.set(clean, mon);
    selectedId = clean;
    const res = mon.start(clean);
    if (!res.ok) {
      monitors.delete(clean);
      selectedId = monitors.size > 0 ? Array.from(monitors.keys())[0] : null;
      return res;
    }
    emit();
    return { ok: true, id: clean, state: getState() };
  }

  function stop(id) {
    if (!id) return stopAll();
    const mon = monitors.get(id);
    if (!mon) return { ok: false, error: 'Destino no encontrado.' };
    mon.stop(false);
    emit();
    return { ok: true, state: getState() };
  }

  function stopAll() {
    for (const mon of monitors.values()) {
      mon.stop(false);
    }
    emit();
    return { ok: true, state: getState() };
  }

  function remove(id) {
    const mon = monitors.get(id);
    if (!mon) return { ok: false, error: 'Destino no encontrado.' };
    mon.stop(false);
    monitors.delete(id);
    if (selectedId === id) {
      selectedId = monitors.size > 0 ? Array.from(monitors.keys())[0] : null;
    }
    emit();
    return { ok: true, state: getState() };
  }

  function select(id) {
    if (!monitors.has(id)) return { ok: false, error: 'Destino no encontrado.' };
    selectedId = id;
    emit();
    return { ok: true, state: getState() };
  }

  let tracerouteEnabled = false;

  function setTracerouteEnabled(enabled) {
    tracerouteEnabled = Boolean(enabled);
    for (const mon of monitors.values()) {
      mon.setTracerouteEnabled?.(tracerouteEnabled);
    }
    emit();
    return { ok: true, tracerouteEnabled, state: getState() };
  }

  return {
    start,
    stop,
    stopAll,
    remove,
    select,
    setTracerouteEnabled,
    getState: () => ({ ...getState(), tracerouteEnabled }),
  };
}

module.exports = {
  normalizePingTarget,
  isValidPingTarget,
  parseWindowsPingOutput,
  parseTracerouteLine,
  buildDiagnosis,
  computePingAlert,
  createPingMonitor,
  createPingManager,
};
