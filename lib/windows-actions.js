const { execFile } = require('node:child_process');

const SUPPORTED_ACTIONS = [
  'media-play-pause',
  'media-next',
  'media-prev',
  'vol-up',
  'vol-down',
  'vol-mute',
  'lock-screen',
  'optimize-chrome',
  'open-app',
];

function validateAppName(name) {
  if (typeof name !== 'string') return '';
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 128) return '';
  if (!/^[a-zA-Z0-9 ._\-()+]+$/.test(trimmed)) return '';
  return trimmed;
}

function validateAppPath(appPath) {
  if (typeof appPath !== 'string') return '';
  const trimmed = appPath.trim();
  if (!trimmed || trimmed.length > 512) return '';
  if (trimmed.includes('..') || /[\0\r\n`$&|;<>]/.test(trimmed)) return '';
  return trimmed;
}

function runCommand(execFileFn, cmd, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFileFn(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, error: err.message, stdout: stdout || '', stderr: stderr || '' });
        return;
      }
      resolve({ ok: true, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

function sendVirtualKeyScript(vkCode) {
  return [
    'Add-Type -TypeDefinition @"',
    'using System; using System.Runtime.InteropServices;',
    'public class K { [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo); }',
    '"@;',
    `[K]::keybd_event(${vkCode}, 0, 0, [UIntPtr]::Zero);`,
    `[K]::keybd_event(${vkCode}, 0, 2, [UIntPtr]::Zero);`,
  ].join(' ');
}

function createWindowsActions(options = {}) {
  const execFileFn = options.execFileFn || execFile;

  async function executeAction(action, payload = {}) {
    if (typeof action !== 'string' || !SUPPORTED_ACTIONS.includes(action)) {
      return { ok: false, error: 'Acción no soportada' };
    }

    switch (action) {
      case 'media-play-pause': {
        const res = await runCommand(execFileFn, 'powershell.exe', ['-NoProfile', '-Command', sendVirtualKeyScript(0xB3)]);
        return res.ok ? { ok: true, action, message: 'Play / Pause' } : { ok: false, error: res.error };
      }
      case 'media-next': {
        const res = await runCommand(execFileFn, 'powershell.exe', ['-NoProfile', '-Command', sendVirtualKeyScript(0xB0)]);
        return res.ok ? { ok: true, action, message: 'Siguiente' } : { ok: false, error: res.error };
      }
      case 'media-prev': {
        const res = await runCommand(execFileFn, 'powershell.exe', ['-NoProfile', '-Command', sendVirtualKeyScript(0xB1)]);
        return res.ok ? { ok: true, action, message: 'Anterior' } : { ok: false, error: res.error };
      }
      case 'vol-up': {
        const res = await runCommand(execFileFn, 'powershell.exe', ['-NoProfile', '-Command', sendVirtualKeyScript(0xAF)]);
        return res.ok ? { ok: true, action, message: 'Volumen +' } : { ok: false, error: res.error };
      }
      case 'vol-down': {
        const res = await runCommand(execFileFn, 'powershell.exe', ['-NoProfile', '-Command', sendVirtualKeyScript(0xAE)]);
        return res.ok ? { ok: true, action, message: 'Volumen -' } : { ok: false, error: res.error };
      }
      case 'vol-mute': {
        const res = await runCommand(execFileFn, 'powershell.exe', ['-NoProfile', '-Command', sendVirtualKeyScript(0xAD)]);
        return res.ok ? { ok: true, action, message: 'Silencio alternado' } : { ok: false, error: res.error };
      }
      case 'lock-screen': {
        const res = await runCommand(execFileFn, 'rundll32.exe', ['user32.dll,LockWorkStation']);
        return res.ok ? { ok: true, action, message: 'Pantalla bloqueada' } : { ok: false, error: res.error };
      }
      case 'optimize-chrome': {
        const script =
          "$procs = Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -match '--type=renderer' -and $_.WorkingSetSize -gt 150MB } | Select-Object -First 3; " +
          'if ($procs) { $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; "Chrome optimizado" } else { "Chrome ya optimizado" }';
        const res = await runCommand(execFileFn, 'powershell.exe', ['-NoProfile', '-Command', script], 8000);
        return res.ok
          ? { ok: true, action, message: (res.stdout || '').trim() || 'Chrome optimizado' }
          : { ok: false, error: res.error };
      }
      case 'open-app': {
        const appPath = validateAppPath(payload?.appPath);
        const appName = validateAppName(payload?.name);
        if (appPath) {
          const res = await runCommand(execFileFn, 'explorer.exe', [appPath]);
          return res.ok ? { ok: true, action, message: `Abriendo ${appName || appPath}` } : { ok: false, error: res.error };
        }
        if (appName) {
          const res = await runCommand(execFileFn, 'cmd.exe', ['/c', 'start', '', appName]);
          return res.ok ? { ok: true, action, message: `Abriendo ${appName}` } : { ok: false, error: res.error };
        }
        return { ok: false, error: 'Aplicación inválida' };
      }
      default:
        return { ok: false, error: 'Acción no soportada' };
    }
  }

  return { SUPPORTED_ACTIONS, executeAction };
}

module.exports = {
  SUPPORTED_ACTIONS,
  validateAppName,
  validateAppPath,
  createWindowsActions,
};
