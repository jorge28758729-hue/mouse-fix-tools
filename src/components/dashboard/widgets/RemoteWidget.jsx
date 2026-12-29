import { useEffect, useState } from 'react';
import {
  Smartphone,
  Power,
  RefreshCw,
  Copy,
  Check,
  Globe,
  KeyRound,
} from 'lucide-react';

export default function RemoteWidget({ isFullscreen }) {
  const [status, setStatus] = useState({
    running: false,
    port: 38420,
    pin: '----',
    lanIp: '',
    url: '',
    mdnsUrl: '',
    activeSessions: 0,
  });
  const [toggling, setToggling] = useState(false);
  const [copiedKey, setCopiedKey] = useState(null);

  useEffect(() => {
    let mounted = true;
    window.electronAPI?.getRemoteStatus?.().then((s) => {
      if (mounted && s) setStatus(s);
    }).catch(() => {});

    return () => {
      mounted = false;
    };
  }, []);

  const handleToggle = async () => {
    setToggling(true);
    try {
      const next = await window.electronAPI?.toggleRemoteServer?.(!status.running);
      if (next) setStatus(next);
    } finally {
      setToggling(false);
    }
  };

  const handleRegeneratePin = async () => {
    const next = await window.electronAPI?.regenerateRemotePin?.();
    if (next) setStatus(next);
  };

  const handleCopy = (key, value) => {
    if (!value) return;
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1400);
  };

  if (!isFullscreen) {
    return (
      <div className="h-full flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
              status.running
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-white/5 text-white/50 border-white/10'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                status.running ? 'bg-emerald-400' : 'bg-white/40'
              }`}
            />
            {status.running ? 'ACTIVO' : 'INACTIVO'}
          </span>

          <button
            type="button"
            onClick={handleToggle}
            disabled={toggling}
            title={status.running ? 'Apagar servidor' : 'Encender servidor'}
            className={`p-1.5 rounded-lg border transition-colors ${
              status.running
                ? 'bg-electric-indigo/20 border-electric-indigo/40 text-electric-indigo hover:bg-electric-indigo hover:text-white'
                : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-between bg-white/5 border border-white/10 rounded-xl px-3 py-2">
          <span className="text-[11px] text-white/50 uppercase tracking-wider">PIN</span>
          <span className="text-lg font-mono font-bold tracking-[0.25em] text-white">
            {status.pin || '----'}
          </span>
        </div>

        <div className="text-[11px] text-white/55 truncate pt-1 border-t border-white/5">
          {status.running && status.url
            ? status.url
            : 'Servidor apagado · Click para configurar'}
        </div>
      </div>
    );
  }

  const urls = [
    { key: 'lan', label: 'URL Red Local (IP)', value: status.url },
    { key: 'mdns', label: 'URL mDNS', value: status.mdnsUrl },
  ].filter((u) => Boolean(u.value));

  return (
    <div className="h-full flex flex-col gap-4 overflow-y-auto no-scrollbar">
      {/* Server Toggle Header */}
      <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center border ${
              status.running
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-white/5 border-white/10 text-white/40'
            }`}
          >
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-white">Servidor Control Remoto</h3>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                  status.running
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-white/5 text-white/50 border-white/10'
                }`}
              >
                {status.running ? 'ON' : 'OFF'}
              </span>
            </div>
            <p className="text-xs text-white/50 mt-0.5">
              Puerto {status.port || 38420} · {status.activeSessions || 0} sesión(es) activa(s)
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleToggle}
          disabled={toggling}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border transition-all ${
            status.running
              ? 'bg-rose-500/15 text-rose-300 border-rose-500/30 hover:bg-rose-500/25'
              : 'bg-electric-indigo text-white border-electric-indigo hover:opacity-90'
          }`}
        >
          <Power className="w-4 h-4" />
          {status.running ? 'Apagar Servidor' : 'Encender Servidor'}
        </button>
      </div>

      {/* Large PIN Card */}
      <div className="bg-white/5 border border-white/10 rounded-2xl p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <KeyRound className="w-6 h-6 text-electric-indigo" />
          <div>
            <span className="text-xs text-white/55 uppercase tracking-wider block">
              PIN de acceso
            </span>
            <span className="text-4xl font-mono font-bold tracking-[0.35em] text-white">
              {status.pin || '----'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRegeneratePin}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-electric-indigo/15 text-electric-indigo border border-electric-indigo/30 hover:bg-electric-indigo hover:text-white transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Regenerar PIN
        </button>
      </div>

      {/* Local Network URLs */}
      <div className="bg-white/5 border border-white/10 rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-white">
          <Globe className="w-4 h-4 text-electric-indigo" />
          <span>URLs de conexión (teléfono o navegador)</span>
        </div>

        {!status.running ? (
          <p className="text-xs text-white/45">
            Encendé el servidor para habilitar las URLs de acceso en red local.
          </p>
        ) : urls.length === 0 ? (
          <p className="text-xs text-white/45">No se detectó una dirección IP local.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {urls.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/10"
              >
                <div className="min-w-0">
                  <span className="text-[11px] text-white/45 block">{item.label}</span>
                  <span className="text-sm font-mono text-white/90 truncate block">
                    {item.value}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(item.key, item.value)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white/80 hover:bg-white/10 shrink-0"
                >
                  {copiedKey === item.key ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copiar
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
