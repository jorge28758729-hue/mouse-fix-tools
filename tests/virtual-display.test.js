const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFrameChunks, createVirtualDisplayManager } = require('../lib/virtual-display');

test('parseFrameChunks extracts complete length-prefixed JPEG frames across split chunks', () => {
  const state = { buf: Buffer.alloc(0) };
  const frames = [];
  const payload = Buffer.from([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]);
  const header = Buffer.alloc(4);
  header.writeUInt32BE(payload.length, 0);
  const full = Buffer.concat([header, payload]);

  parseFrameChunks(state, full.subarray(0, 6), (f) => frames.push(f));
  assert.equal(frames.length, 0);

  parseFrameChunks(state, full.subarray(6), (f) => frames.push(f));
  assert.equal(frames.length, 1);
  assert.deepEqual(frames[0], payload);
  assert.equal(state.buf.length, 0);
});

test('createVirtualDisplayManager reports inactive state and rejects input when stopped', () => {
  const mgr = createVirtualDisplayManager({ binaryPath: '/nonexistent/nova-display' });
  assert.equal(mgr.getState().active, false);
  assert.equal(mgr.sendInput({ type: 'click', x: 0.5, y: 0.5 }).ok, false);
  assert.equal(mgr.start().ok, false);
});
