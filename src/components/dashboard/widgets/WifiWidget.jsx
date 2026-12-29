import { useCallback, useEffect, useState } from 'react';
import {
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';

function SignalBars({ signalPct = 0 }) {
  const activeBars = signalPct >= 75 ? 4 : signalPct >= 50 ? 3 : signalPct >= 25 ? 2 : signalPct > 0 ? 1 : 0;
  return (
    <div className="flex items-end gap-[2px] h-3.5 shrink-0" title={`${signalPct}%`}>
      {[1, 2, 3, 4].map((bar) => (
        <span
          key={bar}
          style={{ height: `${bar * 25}%` }}
          className={`w-1 rounded-xs transition-colors ${
            bar <= activeBars ? 'bg-electric-indigo' : 'bg-white/15'
          }`}
        />
      ))}
    </div>
  );
}

export default function WifiWidget({ widget, isFullscreen, onUpdateConfig }) {
  const [wifiStatus, setWifiStatus] = useState(null);
  const [networks, setNetworks] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [connectingSsid, setConnectingSsid] = useState('');
  const [promptSsid, setPromptSsid] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const status = await window.electronAPI?.getWifiStatus?.();
      if (status) setWifiStatus(status);
    } catch {
      // ignore
    }
  }, []);

  const handleScan = useCallback(async () => {
    setScanning(true);
    setMessage('');
    try {
      const res = await window.electronAPI?.scanWifiNetworks?.();
      if (res?.status) setWifiStatus(res.status);
      if (Array.isArray(res?.networks)) setNetworks(res.networks);
      if (res && !res.ok && res.error) setMessage(res.error);
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    if (isFullscreen) {
      handleScan();
    }
  }, [isFullscreen, loadStatus, handleScan]);

  const handleDisconnect = async () => {
    setMessage('');
    const res = await window.electronAPI?.disconnectWifi?.();
    if (res?.status) setWifiStatus(res.status);
    setNetworks((prev) => prev.map((n) => ({ ...n, connected: false })));
  };

  const handleConnect = async (net, pwd) => {
    setMessage('');
    if (!net.saved && net.secured && pwd === undefined) {
      setPromptSsid(promptSsid === net.ssid ? '' : net.ssid);
      setPassword('');
      return;
    }

    setConnectingSsid(net.ssid);
    try {
      const payload = {
        ssid: net.ssid,
        isOpen: !net.secured,
      };
      if (pwd !== undefined) {
        payload.password = pwd;
      }
      const res = await window.electronAPI?.connectWifi?.(payload);
      if (res?.ok) {
        setPromptSsid('');
        setPassword('');
        if (res.status) setWifiStatus(res.status);
        onUpdateConfig?.({ lastSsid: net.ssid });
        await handleScan();
      } else {
        setMessage(res?.error || 'Error al conectar');
      }
    } finally {
      setConnectingSsid('');
    }
  };

  if (!isFullscreen) {
    const connected = Boolean(wifiStatus?.connected);
    const unavailable = wifiStatus?.available === false;
    return (
      <div className="h-full flex items-center justify-between gap-3 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center border shrink-0 ${
              connected
                ? 'bg-electric-indigo/15 border-electric-indigo/35 text-electric-indigo'
                : 'bg-white/5 border-white/10 text-white/40'
            }`}
          >
            {connected ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">
              {connected
                ? wifiStatus.ssid
                : unavailable
                ? 'Sin adaptador Wi-Fi'
                : 'Desconectado'}
            </div>
            <div className="text-[10px] text-white/50 truncate">
              {connected
                ? [wifiStatus.radioType, wifiStatus.ip, wifiStatus.interfaceName].filter(Boolean).join(' · ') || 'Conectado'
                : 'Sin conexión activa'}
            </div>
          </div>
        </div>

        {connected && (
          <div className="flex items-center gap-2 shrink-0">
            <SignalBars signalPct={wifiStatus.signalPct} />
            <span className="text-xs font-mono font-bold text-white/85 tabular-nums">
              {wifiStatus.signalPct}%
            </span>
          </div>
        )}
      </div>
    );
  }

  const connected = Boolean(wifiStatus?.connected);
  const unavailable = wifiStatus?.available === false;

  return (
    <div className="h-full flex flex-col gap-4 overflow-y-auto no-scrollbar p-1">
      {/* Current Connection Card */}
      <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center border shrink-0 ${
              connected
                ? 'bg-electric-indigo/20 border-electric-indigo/40 text-electric-indigo'
                : 'bg-white/5 border-white/10 text-white/40'
            }`}
          >
            {connected ? <Wifi className="w-5 h-5" /> : <WifiOff className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white truncate">
                {connected
                  ? wifiStatus.ssid
                  : unavailable
                  ? 'Sin adaptador Wi-Fi'
                  : 'Desconectado'}
              </span>
              {connected && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[10px] font-bold">
                  {wifiStatus.signalPct}% señal
                </span>
              )}
            </div>
            <div className="text-xs text-white/55 mt-0.5 truncate">
              {connected
                ? [wifiStatus.interfaceName, wifiStatus.radioType, wifiStatus.ip].filter(Boolean).join(' · ') || 'Red inalámbrica conectada'
                : 'Seleccioná una red disponible para conectarte'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {connected && (
            <button
              type="button"
              onClick={handleDisconnect}
              className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-semibold text-rose-200 cursor-pointer transition-colors"
            >
              Desconectar
            </button>
          )}
          <button
            type="button"
            onClick={() => window.electronAPI?.openWindowsWifiSettings?.()}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white/85 flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Ajustes Windows</span>
          </button>
        </div>
      </div>

      {/* Scan Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-white/60">
          Redes disponibles ({networks.length})
        </span>
        <button
          type="button"
          onClick={handleScan}
          disabled={scanning}
          className="px-3 py-1.5 rounded-xl bg-electric-indigo/20 hover:bg-electric-indigo/30 border border-electric-indigo/40 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
          <span>{scanning ? 'Escaneando...' : 'Escanear redes'}</span>
        </button>
      </div>

      {message && (
        <div className="bg-amber-500/15 border border-amber-400/35 rounded-xl px-3 py-2 text-xs text-amber-200">
          {message}
        </div>
      )}

      {/* Available Networks List */}
      <div className="space-y-2">
        {networks.length === 0 ? (
          <div className="bg-white/5 border border-white/10 rounded-2xl p-8 text-center text-xs text-white/50">
            {scanning ? 'Buscando redes Wi-Fi cercanas...' : 'No se encontraron redes disponibles.'}
          </div>
        ) : (
          networks.map((net) => (
            <div
              key={net.ssid}
              className={`bg-white/5 border rounded-2xl p-3 space-y-2.5 transition-colors ${
                net.connected ? 'border-electric-indigo/50 bg-electric-indigo/10' : 'border-white/10'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <SignalBars signalPct={net.signalPct} />
                  <span className="text-xs font-semibold text-white truncate">{net.ssid}</span>
                  {net.secured ? (
                    <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] text-white/60 flex items-center gap-1 shrink-0">
                      <Lock className="w-2.5 h-2.5" />
                      <span>Segura</span>
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-[10px] text-amber-200 shrink-0">
                      Abierta
                    </span>
                  )}
                  {net.connected && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold shrink-0">
                      Conectada
                    </span>
                  )}
                  {!net.connected && net.saved && (
                    <span className="px-1.5 py-0.5 rounded bg-white/10 text-white/65 text-[10px] flex items-center gap-1 shrink-0">
                      <ShieldCheck className="w-2.5 h-2.5" />
                      <span>Guardada</span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="text-xs font-mono text-white/60 tabular-nums">{net.signalPct}%</span>
                  {!net.connected && (
                    <button
                      type="button"
                      onClick={() => handleConnect(net)}
                      disabled={connectingSsid === net.ssid}
                      className="px-3 py-1.5 rounded-xl bg-electric-indigo hover:bg-electric-indigo/90 text-xs font-semibold text-white cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {connectingSsid === net.ssid ? 'Conectando...' : 'Conectar'}
                    </button>
                  )}
                </div>
              </div>

              {promptSsid === net.ssid && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleConnect(net, password);
                  }}
                  className="flex items-center gap-2 pt-2 border-t border-white/10"
                >
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Contraseña de la red Wi-Fi"
                    autoFocus
                    className="flex-1 bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-1.5 text-xs text-white outline-none"
                  />
                  <button
                    type="submit"
                    disabled={connectingSsid === net.ssid || !password}
                    className="px-3 py-1.5 rounded-xl bg-electric-indigo hover:bg-electric-indigo/90 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    Conectar
                  </button>
                </form>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
