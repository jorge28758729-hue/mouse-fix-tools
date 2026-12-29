import { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Trash2,
  FolderOpen,
  CloudUpload,
  CloudDownload,
  RefreshCw,
  Laptop,
  X,
  Copy,
  Check,
  Settings,
  ChevronDown,
  ChevronUp,
  PlugZap,
  File as FileIcon,
  Image as ImageIcon,
  FileText,
  Loader2,
} from 'lucide-react';

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function ItemIcon({ kind }) {
  if (kind === 'tendedero-image') return <ImageIcon className="w-4 h-4 text-electric-indigo shrink-0" />;
  if (kind === 'tendedero-text') return <FileText className="w-4 h-4 text-sky-400 shrink-0" />;
  return <FileIcon className="w-4 h-4 text-white/60 shrink-0" />;
}

export default function BolsaWidget({ isFullscreen }) {
  const [items, setItems] = useState([]);
  const [peers, setPeers] = useState([]);
  const [progress, setProgress] = useState(null);
  const [statusMsg, setStatusMsg] = useState(null);
  const [cloudCode, setCloudCode] = useState(null);
  const [downloadCode, setDownloadCode] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [uploadingCloud, setUploadingCloud] = useState(false);
  const [downloadingCloud, setDownloadingCloud] = useState(false);

  const [showConfig, setShowConfig] = useState(false);
  const [cloudCfg, setCloudCfg] = useState({
    host: '',
    port: 22,
    username: '',
    password: '',
    hasPassword: false,
    remoteBasePath: '',
  });
  const [testingCloud, setTestingCloud] = useState(false);
  const [savingCloud, setSavingCloud] = useState(false);
  const [configFeedback, setConfigFeedback] = useState(null);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await window.electronAPI?.bolsaGetConfig?.();
      if (cfg) {
        setCloudCfg((prev) => ({
          ...prev,
          host: cfg.host || '',
          port: cfg.port || 22,
          username: cfg.username || '',
          password: '',
          hasPassword: Boolean(cfg.hasPassword),
          remoteBasePath: cfg.remoteBasePath || '',
        }));
      }
    } catch {}
  }, []);

  useEffect(() => {
    let mounted = true;
    window.electronAPI?.bolsaGetState?.().then((st) => {
      if (!mounted || !st) return;
      if (Array.isArray(st.items)) setItems(st.items);
      if (Array.isArray(st.peers)) setPeers(st.peers);
    }).catch(() => {});

    const unsubItems = window.electronAPI?.onBolsaUpdated?.((nextItems) => {
      if (mounted && Array.isArray(nextItems)) setItems(nextItems);
    });
    const unsubPeers = window.electronAPI?.onBolsaPeersUpdated?.((nextPeers) => {
      if (mounted && Array.isArray(nextPeers)) setPeers(nextPeers);
    });
    const unsubProg = window.electronAPI?.onBolsaProgress?.((p) => {
      if (!mounted) return;
      if (p && typeof p.percent === 'number') {
        setProgress(p);
      } else if (p?.state === 'waiting-accept') {
        setStatusMsg({ ok: true, text: `Esperando que ${p.hostname} acepte...` });
      }
    });

    return () => {
      mounted = false;
      if (typeof unsubItems === 'function') unsubItems();
      if (typeof unsubPeers === 'function') unsubPeers();
      if (typeof unsubProg === 'function') unsubProg();
    };
  }, []);

  useEffect(() => {
    if (isFullscreen) {
      loadConfig();
    }
  }, [isFullscreen, loadConfig]);

  const handlePickFiles = async () => {
    const res = await window.electronAPI?.bolsaPickFiles?.();
    if (res?.items) setItems(res.items);
  };

  const handleRemoveItem = async (id) => {
    const res = await window.electronAPI?.bolsaRemoveItem?.(id);
    if (res?.items) setItems(res.items);
  };

  const handleClear = async () => {
    await window.electronAPI?.bolsaClear?.();
    setItems([]);
    setCloudCode(null);
    setStatusMsg({ ok: true, text: 'Bolsa vaciada.' });
  };

  const handleRefreshPeers = async () => {
    const list = await window.electronAPI?.bolsaRefreshPeers?.();
    if (Array.isArray(list)) setPeers(list);
    setStatusMsg({ ok: true, text: 'Buscando equipos en la red local...' });
  };

  const handleSendLan = async (peer) => {
    if (items.length === 0) {
      setStatusMsg({ ok: false, text: 'Agregá al menos un archivo primero.' });
      return;
    }
    setStatusMsg({ ok: true, text: `Enviando a ${peer.hostname}...` });
    setProgress({ percent: 5, phase: 'lan' });
    try {
      const res = await window.electronAPI?.bolsaSendLan?.(peer.id);
      if (!res?.ok) {
        setStatusMsg({ ok: false, text: res?.error || 'Error al enviar por red local.' });
      } else if (!res.accepted) {
        setStatusMsg({ ok: false, text: `${peer.hostname} rechazó o no respondió.` });
      } else {
        setStatusMsg({ ok: true, text: `Enviado a ${peer.hostname} (${res.sentCount} ítem/s).` });
      }
    } finally {
      setProgress(null);
    }
  };

  const handleSendCloud = async () => {
    if (items.length === 0) {
      setStatusMsg({ ok: false, text: 'La Bolsa está vacía.' });
      return;
    }
    setUploadingCloud(true);
    setCloudCode(null);
    setProgress({ percent: 2, phase: 'upload' });
    setStatusMsg({ ok: true, text: 'Subiendo a la nube...' });
    try {
      const res = await window.electronAPI?.bolsaSendCloud?.();
      if (res?.cancelled) {
        setStatusMsg({ ok: false, text: 'Subida cancelada.' });
      } else if (!res?.ok) {
        setStatusMsg({ ok: false, text: res?.error || 'Error al subir a la nube.' });
      } else {
        setCloudCode({ code: res.code, expiresAt: res.expiresAt });
        setStatusMsg({ ok: true, text: `Subido correctamente. Código: ${res.code}` });
      }
    } finally {
      setUploadingCloud(false);
      setProgress(null);
    }
  };

  const handleCancelCloud = async () => {
    await window.electronAPI?.bolsaCancelCloud?.();
  };

  const handleDownloadCode = async (e) => {
    e?.preventDefault();
    const code = downloadCode.trim();
    if (!code) {
      setStatusMsg({ ok: false, text: 'Ingresá un código de descarga.' });
      return;
    }
    setDownloadingCloud(true);
    setProgress({ percent: 10, phase: 'download' });
    setStatusMsg({ ok: true, text: `Descargando código ${code.toUpperCase()}...` });
    try {
      const res = await window.electronAPI?.bolsaDownloadCode?.(code);
      if (res?.cancelled) {
        setStatusMsg({ ok: false, text: 'Descarga cancelada.' });
      } else if (!res?.ok) {
        setStatusMsg({ ok: false, text: res?.error || 'No se pudo descargar.' });
      } else {
        const filesCount = res.downloadedFiles?.length || 0;
        const tendCount = res.tendederoCount || 0;
        setStatusMsg({
          ok: true,
          text: `Listo: ${filesCount} archivo(s) en Descargas, ${tendCount} recorte(s) al portapapeles.`,
        });
        setDownloadCode('');
      }
    } finally {
      setDownloadingCloud(false);
      setProgress(null);
    }
  };

  const handleTestCloud = async () => {
    setTestingCloud(true);
    setConfigFeedback(null);
    try {
      const res = await window.electronAPI?.bolsaTestCloud?.({
        host: cloudCfg.host,
        port: Number(cloudCfg.port) || 22,
        username: cloudCfg.username,
        password: cloudCfg.password,
        remoteBasePath: cloudCfg.remoteBasePath,
      });
      if (res?.ok) {
        setConfigFeedback({ ok: true, text: `Conectado (${res.remoteRoot || 'OK'}).` });
      } else {
        setConfigFeedback({ ok: false, text: res?.error || 'Error de conexión SFTP.' });
      }
    } finally {
      setTestingCloud(false);
    }
  };

  const handleSaveCloud = async (e) => {
    e?.preventDefault();
    setSavingCloud(true);
    setConfigFeedback(null);
    try {
      const res = await window.electronAPI?.bolsaSaveConfig?.({
        host: cloudCfg.host,
        port: Number(cloudCfg.port) || 22,
        username: cloudCfg.username,
        password: cloudCfg.password,
        remoteBasePath: cloudCfg.remoteBasePath,
      });
      if (res?.ok) {
        await loadConfig();
        setConfigFeedback({ ok: true, text: 'Configuración guardada.' });
      }
    } finally {
      setSavingCloud(false);
    }
  };

  const totalSize = items.reduce((acc, it) => acc + (Number(it.size) || 0), 0);

  if (!isFullscreen) {
    return (
      <div className="h-full flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-white">{items.length}</span>
            <span className="text-xs text-white/55">
              {items.length === 1 ? 'ítem en Bolsa' : 'ítems en Bolsa'}
            </span>
          </div>
          <span className="text-xs text-white/45">{formatBytes(totalSize)}</span>
        </div>

        {progress && typeof progress.percent === 'number' ? (
          <div className="flex flex-col gap-1">
            <div className="flex justify-between text-[11px] text-white/70">
              <span>{progress.phase === 'download' ? 'Descargando...' : 'Transfiriendo...'}</span>
              <span>{Math.round(progress.percent)}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-electric-indigo transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="text-xs text-white/45 truncate">
            {peers.length > 0
              ? `${peers.length} equipo(s) LAN disponible(s)`
              : 'Listo para enviar por LAN o Nube'}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={handlePickFiles}
            className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-electric-indigo/15 text-electric-indigo border border-electric-indigo/30 hover:bg-electric-indigo hover:text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Agregar archivos
          </button>
          <button
            type="button"
            onClick={() => window.electronAPI?.bolsaOpenDownloads?.()}
            className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/5 text-white/80 border border-white/10 hover:bg-white/10 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Abrir descargas
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      {/* Top status & progress */}
      {(statusMsg || (progress && typeof progress.percent === 'number')) && (
        <div className="bg-white/5 border border-white/10 rounded-xl p-3 flex flex-col gap-2 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <span className={`text-xs ${statusMsg?.ok === false ? 'text-rose-300' : 'text-white/85'}`}>
              {statusMsg?.text || 'Transfiriendo...'}
            </span>
            {(uploadingCloud || downloadingCloud) && (
              <button
                type="button"
                onClick={handleCancelCloud}
                className="px-2.5 py-1 rounded-lg text-xs bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25"
              >
                Cancelar
              </button>
            )}
          </div>
          {progress && typeof progress.percent === 'number' && (
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-electric-indigo transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Main 2-col workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-hidden">
        {/* Left: File Queue */}
        <div className="lg:col-span-7 bg-white/5 border border-white/10 rounded-xl p-3.5 flex flex-col gap-3 min-h-0">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Cola de archivos ({items.length})
              </h3>
              <p className="text-[11px] text-white/45">Total: {formatBytes(totalSize)}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePickFiles}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-electric-indigo/15 text-electric-indigo border border-electric-indigo/30 hover:bg-electric-indigo hover:text-white transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar archivos
              </button>
              <button
                type="button"
                onClick={handleClear}
                disabled={items.length === 0}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/5 text-white/70 border border-white/10 hover:text-rose-300 hover:bg-rose-500/15 disabled:opacity-40 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpiar
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col gap-1.5">
            {items.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6 text-white/45 text-xs">
                La Bolsa está vacía. Agregá archivos o enviá recortes desde el Tendedero.
              </div>
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white/5 border border-white/10"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ItemIcon kind={item.kind} />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{item.name}</p>
                      <p className="text-[11px] text-white/45">{formatBytes(item.size)}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveItem(item.id)}
                    className="p-1.5 rounded-md text-white/45 hover:text-rose-300 hover:bg-rose-500/15 transition-colors shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: LAN & Cloud */}
        <div className="lg:col-span-5 flex flex-col gap-3 min-h-0 overflow-y-auto no-scrollbar">
          {/* LAN Peers */}
          <div className="bg-white/5 border border-white/10 rounded-xl p-3.5 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Equipos en Red Local (LAN)</span>
              <button
                type="button"
                onClick={handleRefreshPeers}
                className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] bg-white/5 border border-white/10 text-white/70 hover:text-white"
              >
                <RefreshCw className="w-3 h-3" />
                Buscar
              </button>
            </div>
            {peers.length === 0 ? (
              <p className="text-xs text-white/45">Ningún equipo detectado en la red local.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {peers.map((peer) => (
                  <button
                    key={peer.id}
                    type="button"
                    onClick={() => handleSendLan(peer)}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 hover:border-electric-indigo/50 hover:bg-electric-indigo/15 text-xs text-white transition-colors"
                  >
                    <Laptop className="w-3.5 h-3.5 text-electric-indigo" />
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white/70 font-semibold">
                      {peer.platform === 'darwin' ? 'MAC' : 'WIN'}
                    </span>
                    <span>{peer.hostname}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Cloud Send & Download */}
          <div className="bg-white/5 border border-white/10 rounded-xl p-3.5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Nube & Código</span>
              <button
                type="button"
                onClick={() => window.electronAPI?.bolsaOpenDownloads?.()}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] bg-white/5 border border-white/10 text-white/80 hover:bg-white/10"
              >
                <FolderOpen className="w-3 h-3" />
                Abrir Descargas
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSendCloud}
                disabled={uploadingCloud || items.length === 0}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-electric-indigo text-white hover:opacity-90 disabled:opacity-40 transition-opacity"
              >
                {uploadingCloud ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
                Enviar a la Nube
              </button>
              {uploadingCloud && (
                <button
                  type="button"
                  onClick={handleCancelCloud}
                  className="px-3 py-2 rounded-lg text-xs bg-rose-500/15 text-rose-300 border border-rose-500/30"
                >
                  Cancelar
                </button>
              )}
            </div>

            {cloudCode && (
              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-electric-indigo/15 border border-electric-indigo/30">
                <div>
                  <span className="text-[11px] text-white/60 block">Código generado</span>
                  <span className="text-base font-mono font-bold tracking-widest text-white">
                    {cloudCode.code}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(cloudCode.code);
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 1400);
                  }}
                  className="p-2 rounded-lg bg-white/10 text-white hover:bg-white/20"
                >
                  {copiedCode ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            )}

            <form onSubmit={handleDownloadCode} className="flex items-center gap-2 pt-1 border-t border-white/10">
              <input
                type="text"
                value={downloadCode}
                onChange={(e) => setDownloadCode(e.target.value.toUpperCase())}
                placeholder="Código (ej: A1B2C3)"
                maxLength={12}
                className="flex-1 px-3 py-1.5 rounded-lg bg-black/30 border border-white/10 text-xs font-mono text-white placeholder:text-white/35 focus:outline-none focus:border-electric-indigo"
              />
              <button
                type="submit"
                disabled={downloadingCloud}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/10 border border-white/15 text-white hover:bg-white/15 disabled:opacity-40"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                Descargar
              </button>
            </form>
          </div>

          {/* Collapsible Cloud Config */}
          <div className="bg-white/5 border border-white/10 rounded-xl p-3.5 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => setShowConfig((v) => !v)}
              className="flex items-center justify-between text-xs font-semibold text-white/85 w-full"
            >
              <span className="flex items-center gap-1.5">
                <Settings className="w-3.5 h-3.5 text-white/60" />
                Configuración Nube / SFTP
              </span>
              {showConfig ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {showConfig && (
              <form onSubmit={handleSaveCloud} className="flex flex-col gap-2 pt-1">
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={cloudCfg.host}
                    onChange={(e) => setCloudCfg((c) => ({ ...c, host: e.target.value }))}
                    placeholder="Host SFTP"
                    className="col-span-2 px-2.5 py-1.5 rounded-lg bg-black/30 border border-white/10 text-xs text-white focus:outline-none focus:border-electric-indigo"
                  />
                  <input
                    type="number"
                    value={cloudCfg.port}
                    onChange={(e) => setCloudCfg((c) => ({ ...c, port: e.target.value }))}
                    placeholder="22"
                    className="px-2.5 py-1.5 rounded-lg bg-black/30 border border-white/10 text-xs text-white focus:outline-none focus:border-electric-indigo"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={cloudCfg.username}
                    onChange={(e) => setCloudCfg((c) => ({ ...c, username: e.target.value }))}
                    placeholder="Usuario"
                    className="px-2.5 py-1.5 rounded-lg bg-black/30 border border-white/10 text-xs text-white focus:outline-none focus:border-electric-indigo"
                  />
                  <input
                    type="password"
                    value={cloudCfg.password}
                    onChange={(e) => setCloudCfg((c) => ({ ...c, password: e.target.value }))}
                    placeholder={cloudCfg.hasPassword ? '••••••••' : 'Contraseña'}
                    className="px-2.5 py-1.5 rounded-lg bg-black/30 border border-white/10 text-xs text-white focus:outline-none focus:border-electric-indigo"
                  />
                </div>
                <input
                  type="text"
                  value={cloudCfg.remoteBasePath}
                  onChange={(e) => setCloudCfg((c) => ({ ...c, remoteBasePath: e.target.value }))}
                  placeholder="Ruta remota base (ej: /bolsa)"
                  className="px-2.5 py-1.5 rounded-lg bg-black/30 border border-white/10 text-xs text-white focus:outline-none focus:border-electric-indigo"
                />
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleTestCloud}
                    disabled={testingCloud}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-white/5 border border-white/10 text-white/80 hover:bg-white/10"
                  >
                    <PlugZap className="w-3 h-3" />
                    {testingCloud ? 'Probando...' : 'Probar'}
                  </button>
                  <button
                    type="submit"
                    disabled={savingCloud}
                    className="px-3 py-1 rounded-lg text-xs font-medium bg-electric-indigo text-white hover:opacity-90"
                  >
                    {savingCloud ? 'Guardando...' : 'Guardar'}
                  </button>
                </div>
                {configFeedback && (
                  <p className={`text-[11px] ${configFeedback.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {configFeedback.text}
                  </p>
                )}
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
