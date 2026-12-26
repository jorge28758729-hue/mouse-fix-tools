const test = require('node:test');
const assert = require('node:assert/strict');
const { createWindowsActions, SUPPORTED_ACTIONS } = require('../lib/windows-actions');

test('createWindowsActions rejects unknown actions and runs media/lock/open-app safely', async () => {
  const calls = [];
  const execFileFn = (cmd, args, opts, cb) => {
    calls.push({ cmd, args });
    cb(null, 'OK', '');
  };
  const actions = createWindowsActions({ execFileFn });

  assert.ok(SUPPORTED_ACTIONS.includes('optimize-chrome'));

  const bad = await actions.executeAction('rm-rf');
  assert.equal(bad.ok, false);

  const lock = await actions.executeAction('lock-screen');
  assert.equal(lock.ok, true);
  assert.equal(calls[0].cmd, 'rundll32.exe');

  const media = await actions.executeAction('media-play-pause');
  assert.equal(media.ok, true);
  assert.equal(calls[1].cmd, 'powershell.exe');

  const badApp = await actions.executeAction('open-app', { name: 'calc & dir' });
  assert.equal(badApp.ok, false);

  const goodApp = await actions.executeAction('open-app', { appPath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', name: 'Chrome' });
  assert.equal(goodApp.ok, true);
  assert.equal(calls[2].cmd, 'explorer.exe');
});
