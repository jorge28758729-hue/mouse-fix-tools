const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_TRACKPAD_GESTURES,
  sanitizeTrackpadGesturesConfig,
  buildTrackpadHandlerArgs,
} = require('../lib/trackpad-gestures');

test('sanitizeTrackpadGesturesConfig returns defaults for empty or invalid input', () => {
  assert.deepEqual(sanitizeTrackpadGesturesConfig(null), DEFAULT_TRACKPAD_GESTURES);
  assert.deepEqual(sanitizeTrackpadGesturesConfig(undefined), DEFAULT_TRACKPAD_GESTURES);
  assert.deepEqual(sanitizeTrackpadGesturesConfig({}), DEFAULT_TRACKPAD_GESTURES);
});

test('sanitizeTrackpadGesturesConfig clamps numeric values and preserves booleans', () => {
  const result = sanitizeTrackpadGesturesConfig({
    enabled: false,
    edgeWidth: 0.9,
    sensitivity: 0.1,
    seekSeconds: 100,
    edges: {
      right: false,
      left: true,
      top: false,
      bottom: true,
    },
  });

  assert.equal(result.enabled, false);
  assert.equal(result.edgeWidth, 0.22);
  assert.equal(result.sensitivity, 0.5);
  assert.equal(result.seekSeconds, 30);
  assert.deepEqual(result.edges, {
    right: false,
    left: true,
    top: false,
    bottom: true,
  });
});

test('sanitizeTrackpadGesturesConfig clamps lower bounds properly', () => {
  const result = sanitizeTrackpadGesturesConfig({
    edgeWidth: 0.01,
    sensitivity: 5,
    seekSeconds: 0,
  });

  assert.equal(result.edgeWidth, 0.06);
  assert.equal(result.sensitivity, 2.0);
  assert.equal(result.seekSeconds, 1);
});

test('buildTrackpadHandlerArgs generates expected CLI flags when enabled', () => {
  const args = buildTrackpadHandlerArgs({
    enabled: true,
    edgeWidth: 0.15,
    sensitivity: 1.25,
    edges: { right: true, left: false, top: true, bottom: false },
  });

  assert.deepEqual(args, [
    '--trackpad-gestures',
    '--edge-width', '0.15',
    '--edge-sensitivity', '1.25',
    '--edge-right', '1',
    '--edge-left', '0',
    '--edge-top', '1',
    '--edge-bottom', '0',
  ]);
});

test('buildTrackpadHandlerArgs returns empty array when disabled', () => {
  assert.deepEqual(buildTrackpadHandlerArgs({ enabled: false }), []);
});
