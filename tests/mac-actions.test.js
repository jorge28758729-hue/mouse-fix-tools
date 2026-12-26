const test = require('node:test');
const assert = require('node:assert/strict');

const { createMacActions, SUPPORTED_ACTIONS } = require('../lib/mac-actions');

function createMockExecFile(impl) {
  const calls = [];
  const fn = (file, args, options, cb) => {
    calls.push({ file, args, options });
    if (impl) {
      return impl(file, args, options, cb);
    }
    cb(null, '', '');
  };
  return { fn, calls };
}

test('createMacActions exposes SUPPORTED_ACTIONS and executeAction', () => {
  const { fn } = createMockExecFile();
  const macActions = createMacActions({ execFileFn: fn });
  assert.ok(Array.isArray(macActions.SUPPORTED_ACTIONS));
  assert.deepEqual(macActions.SUPPORTED_ACTIONS, SUPPORTED_ACTIONS);
  assert.equal(typeof macActions.executeAction, 'function');
  for (const required of [
    'media-play-pause',
    'media-next',
    'media-prev',
    'vol-up',
    'vol-down',
    'vol-mute',
    'lock-screen',
    'optimize-chrome',
    'open-app',
  ]) {
    assert.ok(macActions.SUPPORTED_ACTIONS.includes(required));
  }
});

test('unknown or non-string actions are rejected with "Acción no soportada"', async () => {
  const { fn, calls } = createMockExecFile();
  const { executeAction } = createMacActions({ execFileFn: fn });

  const r1 = await executeAction('rm-rf-everything');
  assert.deepEqual(r1, { ok: false, error: 'Acción no soportada' });

  const r2 = await executeAction(null);
  assert.deepEqual(r2, { ok: false, error: 'Acción no soportada' });

  assert.equal(calls.length, 0);
});

test('media actions invoke osascript with fixed argument array', async () => {
  const { fn, calls } = createMockExecFile();
  const { executeAction } = createMacActions({ execFileFn: fn });

  for (const action of ['media-play-pause', 'media-next', 'media-prev']) {
    const res = await executeAction(action);
    assert.equal(res.ok, true);
    assert.equal(res.action, action);
  }

  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.file, 'osascript');
    assert.equal(call.args[0], '-e');
    assert.equal(typeof call.args[1], 'string');
  }
  assert.match(calls[0].args[1], /playpause/);
  assert.match(calls[1].args[1], /next track/);
  assert.match(calls[2].args[1], /previous track/);
});

test('volume actions invoke osascript to adjust output volume or mute', async () => {
  const { fn, calls } = createMockExecFile();
  const { executeAction } = createMacActions({ execFileFn: fn });

  assert.equal((await executeAction('vol-up')).ok, true);
  assert.equal((await executeAction('vol-down')).ok, true);
  assert.equal((await executeAction('vol-mute')).ok, true);

  assert.equal(calls.length, 3);
  assert.equal(calls[0].file, 'osascript');
  assert.match(calls[0].args[1], /output volume.*\+ 6/);
  assert.match(calls[1].args[1], /output volume.*- 6/);
  assert.match(calls[2].args[1], /output muted/);
});

test('lock-screen invokes pmset displaysleepnow', async () => {
  const { fn, calls } = createMockExecFile();
  const { executeAction } = createMacActions({ execFileFn: fn });

  const res = await executeAction('lock-screen');
  assert.equal(res.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'pmset');
  assert.deepEqual(calls[0].args, ['displaysleepnow']);
});

test('optimize-chrome restarts Chrome GPU helper and handles no-matching-process gracefully', async () => {
  const okMock = createMockExecFile();
  const resOk = await createMacActions({ execFileFn: okMock.fn }).executeAction('optimize-chrome');
  assert.equal(resOk.ok, true);
  assert.equal(typeof resOk.message, 'string');
  assert.ok(resOk.message.length > 0);
  assert.equal(okMock.calls[0].file, 'killall');
  assert.deepEqual(okMock.calls[0].args, ['Google Chrome Helper (GPU)']);

  const noneMock = createMockExecFile((_file, _args, _opts, cb) => {
    const err = new Error('Command failed');
    err.code = 1;
    cb(err, '', 'No matching processes belonging to you were found');
  });
  const resNone = await createMacActions({ execFileFn: noneMock.fn }).executeAction('optimize-chrome');
  assert.equal(resNone.ok, true);
  assert.equal(typeof resNone.message, 'string');
});

test('open-app validates name/appPath strictly and rejects metacharacters', async () => {
  const { fn, calls } = createMockExecFile();
  const { executeAction } = createMacActions({ execFileFn: fn });

  const validByName = await executeAction('open-app', { name: 'Google Chrome' });
  assert.equal(validByName.ok, true);
  assert.deepEqual(calls[0].file, 'open');
  assert.deepEqual(calls[0].args, ['-a', 'Google Chrome']);

  const validByPath = await executeAction('open-app', { appPath: '/Applications/Spotify.app' });
  assert.equal(validByPath.ok, true);
  assert.deepEqual(calls[1].file, 'open');
  assert.deepEqual(calls[1].args, ['/Applications/Spotify.app']);

  const badInputs = [
    {},
    { name: '' },
    { name: 'Safari; rm -rf /' },
    { name: 'Safari && whoami' },
    { name: '$(id)' },
    { name: '-aTerminal' },
    { appPath: '/Applications/Spotify.app; open /System' },
    { appPath: '/Applications/../../etc/passwd' },
    { appPath: 'relative/path.app' },
  ];

  for (const payload of badInputs) {
    const res = await executeAction('open-app', payload);
    assert.equal(res.ok, false);
  }

  assert.equal(calls.length, 2);
});

test('executeAction returns { ok: false, error } when execFileFn fails', async () => {
  const { fn } = createMockExecFile((_file, _args, _opts, cb) => {
    cb(new Error('osascript failed'));
  });
  const { executeAction } = createMacActions({ execFileFn: fn });
  const res = await executeAction('vol-up');
  assert.equal(res.ok, false);
  assert.equal(res.error, 'osascript failed');
});
