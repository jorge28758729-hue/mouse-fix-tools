const { execFile } = require('node:child_process');

const SUPPORTED_ACTIONS = Object.freeze([
  'media-play-pause',
  'media-next',
  'media-prev',
  'vol-up',
  'vol-down',
  'vol-mute',
  'lock-screen',
  'optimize-chrome',
  'open-app',
]);

const SAFE_APP_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9 ._\-()+]{0,119}$/;
const SAFE_APP_PATH_RE = /^\/[a-zA-Z0-9 /._\-()+]{1,511}$/;

const MEDIA_SCRIPTS = Object.freeze({
  'media-play-pause': [
    'if application "Spotify" is running then',
    '  tell application "Spotify" to playpause',
    'else if application "Music" is running then',
    '  tell application "Music" to playpause',
    'else',
    '  tell application "System Events" to key code 16',
    'end if',
  ].join('\n'),
  'media-next': [
    'if application "Spotify" is running then',
    '  tell application "Spotify" to next track',
    'else if application "Music" is running then',
    '  tell application "Music" to next track',
    'else',
    '  tell application "System Events" to key code 17',
    'end if',
  ].join('\n'),
  'media-prev': [
    'if application "Spotify" is running then',
    '  tell application "Spotify" to previous track',
    'else if application "Music" is running then',
    '  tell application "Music" to previous track',
    'else',
    '  tell application "System Events" to key code 18',
    'end if',
  ].join('\n'),
});

const VOLUME_SCRIPTS = Object.freeze({
  'vol-up': 'set volume output volume ((output volume of (get volume settings)) + 6)',
  'vol-down': 'set volume output volume ((output volume of (get volume settings)) - 6)',
  'vol-mute': 'set volume output muted (not (output muted of (get volume settings)))',
});

function runExecFile(execFileFn, file, args) {
  return new Promise((resolve, reject) => {
    execFileFn(file, args, { timeout: 10000 }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout || '';
        err.stderr = stderr || '';
        return reject(err);
      }
      resolve({ stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

function validateAppName(name) {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (!SAFE_APP_NAME_RE.test(trimmed)) return null;
  return trimmed;
}

function validateAppPath(appPath) {
  if (typeof appPath !== 'string') return null;
  const trimmed = appPath.trim();
  if (!SAFE_APP_PATH_RE.test(trimmed)) return null;
  if (trimmed.includes('..')) return null;
  return trimmed;
}

function createMacActions({ execFileFn = execFile } = {}) {
  async function executeAction(action, payload = {}) {
    if (typeof action !== 'string' || !SUPPORTED_ACTIONS.includes(action)) {
      return { ok: false, error: 'Acción no soportada' };
    }

    try {
      if (MEDIA_SCRIPTS[action]) {
        await runExecFile(execFileFn, 'osascript', ['-e', MEDIA_SCRIPTS[action]]);
        return { ok: true, action };
      }

      if (VOLUME_SCRIPTS[action]) {
        await runExecFile(execFileFn, 'osascript', ['-e', VOLUME_SCRIPTS[action]]);
        return { ok: true, action };
      }

      if (action === 'lock-screen') {
        await runExecFile(execFileFn, 'pmset', ['displaysleepnow']);
        return { ok: true, action };
      }

      if (action === 'optimize-chrome') {
        try {
          await runExecFile(execFileFn, 'killall', ['Google Chrome Helper (GPU)']);
          return { ok: true, action, message: 'Procesos auxiliares de Chrome reiniciados' };
        } catch (err) {
          const detail = `${err.stderr || ''} ${err.message || ''}`;
          if (/No matching processes/i.test(detail) || err.code === 1) {
            return { ok: true, action, message: 'Chrome optimizado (sin procesos auxiliares activos)' };
          }
          throw err;
        }
      }

      if (action === 'open-app') {
        const safePayload = payload && typeof payload === 'object' ? payload : {};
        if (safePayload.appPath !== undefined) {
          const validPath = validateAppPath(safePayload.appPath);
          if (!validPath) {
            return { ok: false, error: 'Ruta de aplicación inválida' };
          }
          await runExecFile(execFileFn, 'open', [validPath]);
          return { ok: true, action, target: validPath };
        }

        const validName = validateAppName(safePayload.name);
        if (!validName) {
          return { ok: false, error: 'Nombre de aplicación inválido' };
        }
        await runExecFile(execFileFn, 'open', ['-a', validName]);
        return { ok: true, action, target: validName };
      }

      return { ok: false, error: 'Acción no soportada' };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Error ejecutando acción' };
    }
  }

  return {
    SUPPORTED_ACTIONS,
    executeAction,
  };
}

module.exports = {
  SUPPORTED_ACTIONS,
  createMacActions,
  validateAppName,
  validateAppPath,
};
