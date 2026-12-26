const { execFile } = require('node:child_process');

const MAX_PING_HISTORY = 60;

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

function runSinglePing(target) {
  const isWin = process.platform === 'win32';
  const cmd = isWin ? 'ping.exe' : '/sbin/ping';
  const args = isWin ? ['-n', '1', '-w', '1500', target] : ['-c', '1', '-W', '1500', target];
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: 3500 },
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

function createPingMonitor(options = {}) {
  const onUpdate = options.onUpdate || (() => {});
  let timer = null;
  let inFlight = false;

  let state = {
    active: false,
    target: '',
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
    state = {
      active: true,
      target,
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
    };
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
  }

  async function tick() {
    if (!state.active || inFlight) return;
    inFlight = true;
    try {
      const sample = await runSinglePing(state.target);
      if (!state.active) return;
      recordSample(sample);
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
    resetStats(clean);
    onUpdate(getState());
    tick();
    timer = setInterval(tick, 1000);
    return { ok: true, state: getState() };
  }

  function stop(emit = true) {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    state.active = false;
    if (emit) onUpdate(getState());
    return { ok: true, state: getState() };
  }

  function getState() {
    return {
      ...state,
      elapsedSec: state.active && state.startedAt ? Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000)) : state.elapsedSec,
      history: [...state.history],
    };
  }

  return {
    start,
    stop,
    getState,
    recordSample,
  };
}

module.exports = {
  normalizePingTarget,
  isValidPingTarget,
  parseWindowsPingOutput,
  createPingMonitor,
};
