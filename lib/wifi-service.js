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

function rssiToPct(rssi) {
  if (!Number.isFinite(rssi)) return 0;
  return Math.min(100, Math.max(0, Math.round(2 * (rssi + 100))));
}

function execFileAsync(cmd, args, timeout = 12000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stdout || stderr || err.message || `Error ejecutando ${cmd}`).toString().trim();
        reject(new Error(msg));
        return;
      }
      resolve((stdout || '').toString());
    });
  });
}

function parseMacWifiData(profilerOut, currentSsidFallback = '', preferredListOut = '', ifaceName = 'en0') {
  const text = String(profilerOut || '');
  const savedSet = new Set();
  for (const raw of String(preferredListOut || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^Preferred networks on/i.test(line)) continue;
    savedSet.add(line);
  }

  let connected = /Status:\s*Connected/i.test(text);
  let connectedSsid = '';
  let signalPct = 0;
  let radioType = '';
  const networksMap = new Map();

  const lines = text.split(/\r?\n/);
  let section = ''; // 'current' | 'other'
  let currentNet = null;

  const commitNet = () => {
    if (!currentNet) return;
    if (section === 'current') {
      if (currentNet.ssid && currentNet.ssid !== '<redacted>') {
        connectedSsid = currentNet.ssid;
      }
      if (currentNet.signalPct) signalPct = currentNet.signalPct;
      if (currentNet.phyMode) radioType = currentNet.phyMode;
    }
    if (currentNet.ssid && currentNet.ssid !== '<redacted>') {
      const existing = networksMap.get(currentNet.ssid);
      if (!existing || currentNet.signalPct > existing.signalPct) {
        networksMap.set(currentNet.ssid, {
          ssid: currentNet.ssid,
          security: currentNet.security || '',
          secured: currentNet.secured !== false,
          signalPct: currentNet.signalPct || 0,
          connected: section === 'current' || (connectedSsid && currentNet.ssid === connectedSsid),
          saved: savedSet.has(currentNet.ssid),
        });
      }
    }
    currentNet = null;
  };

  for (const raw of lines) {
    if (/^\s*Current Network Information:\s*$/i.test(raw)) {
      commitNet();
      section = 'current';
      continue;
    }
    if (/^\s*Other Local Wi-Fi Networks:\s*$/i.test(raw)) {
      commitNet();
      section = 'other';
      continue;
    }
    if (!section) continue;

    // Network entry header has 12 spaces of indentation and ends with ':'
    const netHeader = raw.match(/^ {12}([^ ].*):\s*$/);
    if (netHeader) {
      commitNet();
      currentNet = {
        ssid: netHeader[1].trim(),
        security: '',
        secured: true,
        signalPct: 0,
        phyMode: '',
      };
      continue;
    }

    if (!currentNet) continue;
    const trimmed = raw.trim();
    const idx = trimmed.indexOf(':');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim().toLowerCase();
    const val = trimmed.slice(idx + 1).trim();

    if (key === 'phy mode') {
      currentNet.phyMode = val;
    } else if (key === 'security') {
      currentNet.security = val;
      currentNet.secured = !/^(none|open)$/i.test(val);
    } else if (key === 'signal / noise') {
      const m = val.match(/(-?\d+)\s*dBm/i);
      if (m) currentNet.signalPct = rssiToPct(Number(m[1]));
    }
  }
  commitNet();

  if (!connectedSsid && connected && currentSsidFallback) {
    connectedSsid = currentSsidFallback;
  }

  // If macOS redacted all SSIDs in system_profiler, include saved networks from preferred list
  if (connected && connectedSsid && !networksMap.has(connectedSsid)) {
    networksMap.set(connectedSsid, {
      ssid: connectedSsid,
      security: 'WPA2/WPA3',
      secured: true,
      signalPct: signalPct || 75,
      connected: true,
      saved: true,
    });
  }
  for (const savedSsid of savedSet) {
    if (!networksMap.has(savedSsid)) {
      networksMap.set(savedSsid, {
        ssid: savedSsid,
        security: 'Guardada',
        secured: true,
        signalPct: savedSsid === connectedSsid ? signalPct : 0,
        connected: savedSsid === connectedSsid,
        saved: true,
      });
    }
  }

  const networks = Array.from(networksMap.values()).sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    return b.signalPct - a.signalPct;
  });

  return {
    status: {
      available: true,
      connected,
      interfaceName: ifaceName,
      ssid: connected ? (connectedSsid || 'Wi-Fi conectada') : '',
      signalPct: connected ? signalPct : 0,
      radioType,
    },
    networks,
  };
}

async function detectMacWifiInterface() {
  try {
    const out = await execFileAsync('networksetup', ['-listallhardwareports'], 5000);
    const match = out.match(/Hardware Port:\s*Wi-Fi[\s\S]*?Device:\s*(\S+)/i);
    if (match && match[1]) return match[1].trim();
  } catch {}
  return 'en0';
}

async function getMacCurrentSsid(iface) {
  try {
    const out = await execFileAsync('networksetup', ['-getairportnetwork', iface], 5000);
    const m = out.match(/Current Wi-Fi Network:\s*(.+)/i);
    if (m && m[1] && !/you are not associated/i.test(m[1])) {
      return m[1].trim();
    }
  } catch {}
  try {
    const out = await execFileAsync('ipconfig', ['getsummary', iface], 5000);
    const m = out.match(/^\s*SSID\s*:\s*(.+)$/im);
    if (m && m[1] && m[1].trim() !== '<redacted>') {
      return m[1].trim();
    }
  } catch {}
  return '';
}

function createMacWifiService() {
  async function getWifiStatus() {
    try {
      const iface = await detectMacWifiInterface();
      const [profilerOut, ssidFallback] = await Promise.all([
        execFileAsync('system_profiler', ['SPAirPortDataType'], 10000).catch(() => ''),
        getMacCurrentSsid(iface),
      ]);
      const parsed = parseMacWifiData(profilerOut, ssidFallback, '', iface);
      return { ok: true, ...parsed.status, error: null };
    } catch (err) {
      return {
        ok: false,
        available: false,
        connected: false,
        interfaceName: 'en0',
        ssid: '',
        signalPct: 0,
        radioType: '',
        error: err ? err.message : 'No se pudo consultar Wi-Fi',
      };
    }
  }

  async function scanWifiNetworks() {
    try {
      const iface = await detectMacWifiInterface();
      const [profilerOut, ssidFallback, preferredOut] = await Promise.all([
        execFileAsync('system_profiler', ['SPAirPortDataType'], 12000),
        getMacCurrentSsid(iface),
        execFileAsync('networksetup', ['-listpreferredwirelessnetworks', iface], 5000).catch(() => ''),
      ]);
      const parsed = parseMacWifiData(profilerOut, ssidFallback, preferredOut, iface);
      return {
        ok: true,
        status: parsed.status,
        networks: parsed.networks,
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
      const iface = await detectMacWifiInterface();
      const args = ['-setairportnetwork', iface, cleanSsid];
      if (typeof password === 'string' && password.length > 0) {
        args.push(password);
      } else if (!isOpen) {
        // networksetup uses keychain if saved; if it fails, ask for password
      }
      await execFileAsync('networksetup', args, 15000);
      const status = await getWifiStatus();
      return { ok: true, status, error: null };
    } catch (err) {
      const msg = err ? err.message : 'No se pudo conectar a la red';
      const needsPassword = /password|passphrase|keychain|authentication|could not find/i.test(msg);
      return { ok: false, needsPassword, error: msg };
    }
  }

  async function disconnectWifi() {
    try {
      const iface = await detectMacWifiInterface();
      await execFileAsync('networksetup', ['-setairportpower', iface, 'off'], 5000);
      await execFileAsync('networksetup', ['-setairportpower', iface, 'on'], 5000);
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

function createWifiService(options = {}) {
  if (process.platform === 'darwin' && typeof options.runNetsh !== 'function') {
    return createMacWifiService();
  }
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
