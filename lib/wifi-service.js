const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function defaultRunNetsh(args) {
  return new Promise((resolve, reject) => {
    execFile('netsh', args, { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stdout || stderr || err.message || 'Error de netsh').toString().trim();
        reject(new Error(msg));
        return;
      }
      resolve((stdout || '').toString());
    });
  });
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseWifiInterfaces(output) {
  const text = String(output || '');
  if (!text.trim() || /no hay ninguna interfaz|there is no wireless interface/i.test(text)) {
    return {
      available: false,
      connected: false,
      interfaceName: '',
      ssid: '',
      signalPct: 0,
      radioType: '',
    };
  }

  let interfaceName = '';
  let stateStr = '';
  let ssid = '';
  let signalPct = 0;
  let radioType = '';

  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();

    if ((key === 'nombre' || key === 'name') && !interfaceName) {
      interfaceName = val;
    } else if (key === 'estado' || key === 'state') {
      stateStr = val.toLowerCase();
    } else if (key === 'ssid') {
      ssid = val;
    } else if (key === 'señal' || key === 'signal') {
      const m = val.match(/(\d+)/);
      if (m) signalPct = Math.min(100, Math.max(0, Number(m[1])));
    } else if (key === 'tipo de radio' || key === 'radio type') {
      radioType = val;
    }
  }

  const connected = stateStr === 'conectado' || stateStr === 'connected';
  return {
    available: true,
    connected,
    interfaceName,
    ssid: connected ? ssid : '',
    signalPct: connected ? signalPct : 0,
    radioType,
  };
}

function parseWifiProfiles(output) {
  const set = new Set();
  const lines = String(output || '').split(/\r?\n/);
  for (const raw of lines) {
    const m = raw.match(/^\s*(?:Perfil de todos los usuarios|All User Profile)\s*:\s*(.+)$/i);
    if (m && m[1]) {
      set.add(m[1].trim());
    }
  }
  return set;
}

function parseWifiNetworks(output, savedProfiles = new Set(), connectedSsid = '') {
  const map = new Map();
  let current = null;

  const commitCurrent = () => {
    if (!current || !current.ssid) return;
    const existing = map.get(current.ssid);
    if (!existing || current.signalPct > existing.signalPct) {
      map.set(current.ssid, current);
    }
  };

  const lines = String(output || '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    const ssidMatch = line.match(/^SSID\s+\d+\s*:\s*(.*)$/i);
    if (ssidMatch) {
      commitCurrent();
      const ssid = (ssidMatch[1] || '').trim();
      current = ssid
        ? {
            ssid,
            security: '',
            secured: true,
            signalPct: 0,
            connected: Boolean(connectedSsid && ssid === connectedSsid),
            saved: savedProfiles.has(ssid),
          }
        : null;
      continue;
    }

    if (!current) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();

    if (key === 'autenticación' || key === 'authentication') {
      current.security = val;
      current.secured = !/^(abierta|open)$/i.test(val);
    } else if (key === 'señal' || key === 'signal') {
      const m = val.match(/(\d+)/);
      if (m) {
        const sig = Math.min(100, Math.max(0, Number(m[1])));
        if (sig > current.signalPct) current.signalPct = sig;
      }
    }
  }
  commitCurrent();

  return Array.from(map.values()).sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    return b.signalPct - a.signalPct;
  });
}

function buildWlanProfileXml(ssid, password, isOpen = false) {
  const safeSsid = escapeXml(ssid);
  const safePass = escapeXml(password);

  if (isOpen) {
    return `<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>${safeSsid}</name>
  <SSIDConfig>
    <SSID>
      <name>${safeSsid}</name>
    </SSID>
  </SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>auto</connectionMode>
  <MSM>
    <security>
      <authEncryption>
        <authentication>open</authentication>
        <encryption>none</encryption>
        <useOneX>false</useOneX>
      </authEncryption>
    </security>
  </MSM>
</WLANProfile>`;
  }

  return `<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>${safeSsid}</name>
  <SSIDConfig>
    <SSID>
      <name>${safeSsid}</name>
    </SSID>
  </SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>auto</connectionMode>
  <MSM>
    <security>
      <authEncryption>
        <authentication>WPA2PSK</authentication>
        <encryption>AES</encryption>
        <useOneX>false</useOneX>
      </authEncryption>
      <sharedKey>
        <keyType>passPhrase</keyType>
        <protected>false</protected>
        <keyMaterial>${safePass}</keyMaterial>
      </sharedKey>
    </security>
  </MSM>
</WLANProfile>`;
}

function createWifiService(options = {}) {
  const runNetsh = typeof options.runNetsh === 'function' ? options.runNetsh : defaultRunNetsh;

  async function getWifiStatus() {
    try {
      const out = await runNetsh(['wlan', 'show', 'interfaces']);
      return { ok: true, ...parseWifiInterfaces(out), error: null };
    } catch (err) {
      return {
        ok: false,
        available: false,
        connected: false,
        interfaceName: '',
        ssid: '',
        signalPct: 0,
        radioType: '',
        error: err ? err.message : 'No se pudo consultar Wi-Fi',
      };
    }
  }

  async function scanWifiNetworks() {
    try {
      const [ifaceOut, netOut, profOut] = await Promise.all([
        runNetsh(['wlan', 'show', 'interfaces']).catch(() => ''),
        runNetsh(['wlan', 'show', 'networks', 'mode=bssid']),
        runNetsh(['wlan', 'show', 'profiles']).catch(() => ''),
      ]);
      const status = parseWifiInterfaces(ifaceOut);
      const profiles = parseWifiProfiles(profOut);
      const networks = parseWifiNetworks(netOut, profiles, status.ssid);
      return {
        ok: true,
        status,
        networks,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        status: { available: false, connected: false, ssid: '', signalPct: 0 },
        networks: [],
        error: err ? err.message : 'No se pudieron escanear redes Wi-Fi',
      };
    }
  }

  async function connectWifi({ ssid, password, isOpen } = {}) {
    const cleanSsid = String(ssid || '').trim();
    if (!cleanSsid || /[\r\n]/.test(cleanSsid)) {
      return { ok: false, error: 'Nombre de red (SSID) inválido' };
    }

    try {
      const profOut = await runNetsh(['wlan', 'show', 'profiles']).catch(() => '');
      const profiles = parseWifiProfiles(profOut);
      const hasProfile = profiles.has(cleanSsid);
      const hasPassword = typeof password === 'string' && password.length > 0;

      if (!hasProfile || hasPassword) {
        if (!isOpen && !hasPassword && !hasProfile) {
          return { ok: false, needsPassword: true, error: 'Ingresá la contraseña para esta red' };
        }
        const xml = buildWlanProfileXml(cleanSsid, password || '', Boolean(isOpen && !hasPassword));
        const tmpFile = path.join(os.tmpdir(), `mf-wlan-${Date.now()}.xml`);
        fs.writeFileSync(tmpFile, xml, 'utf8');
        try {
          await runNetsh(['wlan', 'add', 'profile', `filename=${tmpFile}`, 'user=current']);
        } finally {
          try { fs.unlinkSync(tmpFile); } catch {}
        }
      }

      await runNetsh(['wlan', 'connect', `name=${cleanSsid}`]);
      const status = await getWifiStatus();
      return { ok: true, status, error: null };
    } catch (err) {
      return { ok: false, error: err ? err.message : 'No se pudo conectar a la red' };
    }
  }

  async function disconnectWifi() {
    try {
      await runNetsh(['wlan', 'disconnect']);
      const status = await getWifiStatus();
      return { ok: true, status, error: null };
    } catch (err) {
      return { ok: false, error: err ? err.message : 'No se pudo desconectar' };
    }
  }

  return {
    getWifiStatus,
    scanWifiNetworks,
    connectWifi,
    disconnectWifi,
  };
}

module.exports = {
  parseWifiInterfaces,
  parseWifiProfiles,
  parseWifiNetworks,
  buildWlanProfileXml,
  createWifiService,
};
