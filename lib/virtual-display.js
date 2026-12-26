const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const RESOLUTIONS = {
  '960x540': { width: 960, height: 540 },
  '1024x600': { width: 1024, height: 600 },
  '1280x720': { width: 1280, height: 720 },
};

function parseFrameChunks(state, chunk, onFrame) {
  state.buf = Buffer.concat([state.buf, chunk]);
  while (state.buf.length >= 4) {
    const frameLen = state.buf.readUInt32BE(0);
    if (frameLen <= 0 || frameLen > 15 * 1024 * 1024) {
      state.buf = Buffer.alloc(0);
      break;
    }
    if (state.buf.length < 4 + frameLen) break;
    const jpeg = state.buf.subarray(4, 4 + frameLen);
    state.buf = state.buf.subarray(4 + frameLen);
    onFrame(jpeg);
  }
}

function createVirtualDisplayManager(options = {}) {
  const binaryPath =
    options.binaryPath || path.join(__dirname, '..', 'native', 'nova-display');
  const onStatusChange = options.onStatusChange || (() => {});

  let proc = null;
  let active = false;
  let resolution = '1024x600';
  let mirrorMain = false;
  let fps = 10;
  let lastFrame = null;
  const streamClients = new Set();
  const parserState = { buf: Buffer.alloc(0) };

  function broadcastFrame(jpeg) {
    lastFrame = jpeg;
    if (streamClients.size === 0) return;
    const header = Buffer.from(
      `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`,
      'ascii'
    );
    const footer = Buffer.from('\r\n', 'ascii');
    for (const res of streamClients) {
      if (res.writableEnded || res.destroyed) {
        streamClients.delete(res);
        continue;
      }
      try {
        res.write(header);
        res.write(jpeg);
        res.write(footer);
      } catch {
        streamClients.delete(res);
      }
    }
  }

  function start(opts = {}) {
    if (proc) stop();
    const resKey = RESOLUTIONS[opts.resolution] ? opts.resolution : resolution;
    resolution = resKey;
    mirrorMain = Boolean(opts.mirrorMain);
    const dims = RESOLUTIONS[resKey];
    fps = Math.max(4, Math.min(20, Number(opts.fps) || 10));

    if (!fs.existsSync(binaryPath)) {
      return { ok: false, error: 'Helper nova-display no encontrado.' };
    }

    parserState.buf = Buffer.alloc(0);
    lastFrame = null;
    const args = ['--width', String(dims.width), '--height', String(dims.height), '--fps', String(fps)];
    if (mirrorMain) args.push('--mirror-main');
    proc = spawn(binaryPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    active = true;
    onStatusChange(getState());

    proc.stdout.on('data', (chunk) => {
      parseFrameChunks(parserState, chunk, broadcastFrame);
    });

    proc.on('close', () => {
      proc = null;
      active = false;
      for (const res of streamClients) {
        try {
          res.end();
        } catch {}
      }
      streamClients.clear();
      onStatusChange(getState());
    });

    proc.on('error', () => {
      proc = null;
      active = false;
      onStatusChange(getState());
    });

    return { ok: true, state: getState() };
  }

  function stop() {
    if (proc) {
      try {
        proc.stdin.write('{"type":"stop"}\n');
      } catch {}
      try {
        proc.kill();
      } catch {}
      proc = null;
    }
    active = false;
    for (const res of streamClients) {
      try {
        res.end();
      } catch {}
    }
    streamClients.clear();
    onStatusChange(getState());
    return { ok: true, state: getState() };
  }

  function sendInput(payload = {}) {
    if (!proc || !active || !proc.stdin.writable) {
      return { ok: false, error: 'Monitor virtual inactivo.' };
    }
    const allowed = new Set(['move', 'click', 'doubleClick', 'rightClick']);
    const type = allowed.has(payload.type) ? payload.type : 'click';
    const x = Math.max(0, Math.min(1, Number(payload.x) || 0));
    const y = Math.max(0, Math.min(1, Number(payload.y) || 0));
    proc.stdin.write(`${JSON.stringify({ type, x, y })}\n`);
    return { ok: true };
  }

  function handleStreamRequest(req, res) {
    if (!active) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Monitor virtual apagado' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Connection: 'close',
      Pragma: 'no-cache',
    });
    streamClients.add(res);
    if (lastFrame) {
      const header = Buffer.from(
        `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${lastFrame.length}\r\n\r\n`,
        'ascii'
      );
      res.write(header);
      res.write(lastFrame);
      res.write(Buffer.from('\r\n', 'ascii'));
    }
    req.on('close', () => {
      streamClients.delete(res);
    });
  }

  function getState() {
    return {
      active,
      resolution,
      mirrorMain,
      fps,
      clients: streamClients.size,
      resolutions: Object.keys(RESOLUTIONS),
    };
  }

  return {
    start,
    stop,
    sendInput,
    handleStreamRequest,
    getState,
  };
}

module.exports = {
  RESOLUTIONS,
  parseFrameChunks,
  createVirtualDisplayManager,
};
