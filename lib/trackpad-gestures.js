const DEFAULT_TRACKPAD_GESTURES = {
  enabled: true,
  edgeWidth: 0.12,
  sensitivity: 1.0,
  seekSeconds: 5,
  edges: {
    right: true,
    left: true,
    top: true,
    bottom: true,
  },
};

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeTrackpadGesturesConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawEdges = src.edges && typeof src.edges === 'object' ? src.edges : {};

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_TRACKPAD_GESTURES.enabled,
    edgeWidth: clampNumber(src.edgeWidth, 0.06, 0.22, DEFAULT_TRACKPAD_GESTURES.edgeWidth),
    sensitivity: clampNumber(src.sensitivity, 0.5, 2.0, DEFAULT_TRACKPAD_GESTURES.sensitivity),
    seekSeconds: Math.round(clampNumber(src.seekSeconds, 1, 30, DEFAULT_TRACKPAD_GESTURES.seekSeconds)),
    edges: {
      right: typeof rawEdges.right === 'boolean' ? rawEdges.right : DEFAULT_TRACKPAD_GESTURES.edges.right,
      left: typeof rawEdges.left === 'boolean' ? rawEdges.left : DEFAULT_TRACKPAD_GESTURES.edges.left,
      top: typeof rawEdges.top === 'boolean' ? rawEdges.top : DEFAULT_TRACKPAD_GESTURES.edges.top,
      bottom: typeof rawEdges.bottom === 'boolean' ? rawEdges.bottom : DEFAULT_TRACKPAD_GESTURES.edges.bottom,
    },
  };
}

function buildTrackpadHandlerArgs(rawConfig) {
  const cfg = sanitizeTrackpadGesturesConfig(rawConfig);
  if (!cfg.enabled) return [];

  return [
    '--trackpad-gestures',
    '--edge-width', String(cfg.edgeWidth),
    '--edge-sensitivity', String(cfg.sensitivity),
    '--edge-right', cfg.edges.right ? '1' : '0',
    '--edge-left', cfg.edges.left ? '1' : '0',
    '--edge-top', cfg.edges.top ? '1' : '0',
    '--edge-bottom', cfg.edges.bottom ? '1' : '0',
  ];
}

module.exports = {
  DEFAULT_TRACKPAD_GESTURES,
  sanitizeTrackpadGesturesConfig,
  buildTrackpadHandlerArgs,
};
