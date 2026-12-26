const { spawn, execFile } = require('node:child_process');

const RESOLUTIONS = {
  '960x540': { width: 960, height: 540 },
  '1024x600': { width: 1024, height: 600 },
  '1280x720': { width: 1280, height: 720 },
};

function createWindowsScreenManager() {
  let proc = null;
  let active = false;
  let resolution = '1024x600';
  let fps = 8;
  let lastFrame = null;
  const streamClients = new Set();
  let buf = '';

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
    if (process.platform !== 'win32') {
      return { ok: false, error: 'Solo disponible en Windows.' };
    }
    const resKey = RESOLUTIONS[opts.resolution] ? opts.resolution : resolution;
    resolution = resKey;
    const dims = RESOLUTIONS[resKey];
    fps = Math.max(2, Math.min(15, Number(opts.fps) || 8));

    const psScript = `
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$scaled = New-Object System.Drawing.Bitmap(${dims.width}, ${dims.height})
$sg = [System.Drawing.Graphics]::FromImage($scaled)
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 55L)
$delay = [int](1000 / ${fps})
while ($true) {
  $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $sg.DrawImage($bmp, 0, 0, ${dims.width}, ${dims.height})
  $ms = New-Object System.IO.MemoryStream
  $scaled.Save($ms, $enc, $ep)
  [Console]::Out.WriteLine([Convert]::ToBase64String($ms.ToArray()))
  $ms.Dispose()
  Start-Sleep -Milliseconds $delay
}
`;
    buf = '';
    lastFrame = null;
    proc = spawn('powershell.exe', ['-NoProfile', '-Command', psScript], {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    active = true;

    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('ascii');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          broadcastFrame(Buffer.from(trimmed, 'base64'));
        } catch {}
      }
    });

    proc.on('close', () => {
      proc = null;
      active = false;
      for (const res of streamClients) {
        try { res.end(); } catch {}
      }
      streamClients.clear();
    });

    return { ok: true, state: getState() };
  }

  function stop() {
    if (proc) {
      try { proc.kill(); } catch {}
      proc = null;
    }
    active = false;
    for (const res of streamClients) {
      try { res.end(); } catch {}
    }
    streamClients.clear();
    return { ok: true, state: getState() };
  }

  function sendInput(payload = {}) {
    if (!active || process.platform !== 'win32') {
      return { ok: false, error: 'Pantalla inactiva.' };
    }
    const nx = Math.max(0, Math.min(1, Number(payload.x) || 0));
    const ny = Math.max(0, Math.min(1, Number(payload.y) || 0));
    const type = payload.type === 'rightClick' ? 'rightClick' : 'click';
    const flags = type === 'rightClick' ? '0x0008, 0x0010' : '0x0002, 0x0004';
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class M { [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo); }'
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$x = [int]($b.X + ${nx} * $b.Width)
$y = [int]($b.Y + ${ny} * $b.Height)
[M]::SetCursorPos($x, $y) | Out-Null
${flags.split(',').map((f) => `[M]::mouse_event(${f.trim()}, 0, 0, 0, [UIntPtr]::Zero)`).join('; ')}
`;
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 2000, windowsHide: true }, () => {});
    return { ok: true };
  }

  function handleStreamRequest(req, res) {
    if (!active) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Pantalla apagada' }));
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
    req.on('close', () => streamClients.delete(res));
  }

  function getState() {
    return {
      active,
      resolution,
      mirrorMain: true,
      fps,
      clients: streamClients.size,
      resolutions: Object.keys(RESOLUTIONS),
    };
  }

  return { start, stop, sendInput, handleStreamRequest, getState };
}

module.exports = { createWindowsScreenManager };
