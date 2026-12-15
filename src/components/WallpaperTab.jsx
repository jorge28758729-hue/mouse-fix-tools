import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Film,
  FolderOpen,
  Download,
  Trash2,
  Check,
  Pause,
  Play,
  AlertCircle,
  Sparkles,
  BatteryCharging,
} from 'lucide-react';

const GRAVITY_OPTIONS = [
  { id: 'fill', label: 'Llenar (Cover)' },
  { id: 'fit', label: 'Ajustar (Contain)' },
  { id: 'stretch', label: 'Estirar' },
];

function getStatusBadge(statusObj) {
  const s = statusObj?.status || 'stopped';
  const r = statusObj?.reason || 'manual';

  if (s === 'playing') {
    return {
      text: 'Reproduciendo en escritorio',
      dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]',
      pill: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    };
  }
  if (s === 'paused') {
    const reasonText =
      r === 'fullscreen_app'
        ? 'Pausado (App en pantalla completa)'
        : r === 'low_battery'
          ? 'Pausado (Batería baja / Ahorro)'
          : 'Pausado';
    return {
      text: reasonText,
      dot: 'bg-amber-400',
      pill: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    };
  }
  if (s === 'error') {
    return {
      text: statusObj?.message || 'Error al cargar el video',
      dot: 'bg-red-500',
      pill: 'border-red-500/30 bg-red-500/10 text-red-300',
    };
  }
  return {
    text: 'Desactivado',
    dot: 'bg-white/30',
    pill: 'border-white/10 bg-white/5 text-white/50',
  };
}

export default function WallpaperTab() {
  const [config, setConfig] = useState({
    enabled: false,
    videoPath: '',
    gravity: 'fill',
    smartPause: true,
    activeCatalogId: '',
  });
  const [wpStatus, setWpStatus] = useState({ status: 'stopped', reason: 'manual', message: '' });
  const [catalog, setCatalog] = useState([]);
  const [downloadProgress, setDownloadProgress] = useState({});
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let mounted = true;
    const api = window.electronAPI;
    if (!api) return undefined;

    Promise.all([api.getWallpaperState?.(), api.getWallpaperCatalog?.()]).then(([stateRes, catRes]) => {
      if (!mounted) return;
      if (stateRes?.config) setConfig(stateRes.config);
      if (stateRes?.status) setWpStatus(stateRes.status);
      if (Array.isArray(catRes)) setCatalog(catRes);
    });

    const offStatus = api.onWallpaperStatus?.((next) => {
      if (mounted && next) setWpStatus(next);
    });

    const offProgress = api.onWallpaperDownloadProgress?.(({ id, progress }) => {
      if (!mounted) return;
      setDownloadProgress((prev) => ({ ...prev, [id]: progress }));
    });

    return () => {
      mounted = false;
      if (offStatus) offStatus();
      if (offProgress) offProgress();
    };
  }, []);

  const updateConfig = async (partial) => {
    setErrorMsg('');
    const res = await window.electronAPI?.setWallpaperConfig?.(partial);
    if (res?.config) setConfig(res.config);
    if (res?.status) setWpStatus(res.status);
  };

  const handleSelectLocal = async () => {
    setErrorMsg('');
    const res = await window.electronAPI?.selectLocalWallpaper?.();
    if (!res || res.canceled) return;
    if (res.error) {
      setErrorMsg(res.error);
      return;
    }
    if (res.config) setConfig(res.config);
    if (res.status) setWpStatus(res.status);
  };

  const handleDownloadAndApply = async (item) => {
    setErrorMsg('');
    setDownloadProgress((prev) => ({ ...prev, [item.id]: 1 }));
    const res = await window.electronAPI?.downloadCatalogWallpaper?.({ id: item.id, applyAfter: true });
    setDownloadProgress((prev) => {
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });

    if (!res?.ok) {
      setErrorMsg(res?.error || `No se pudo descargar "${item.title}"`);
      return;
    }
    if (Array.isArray(res.catalog)) setCatalog(res.catalog);
    if (res.config) setConfig(res.config);
    if (res.status) setWpStatus(res.status);
  };

  const handleUseDownloaded = async (item) => {
    if (!item.localPath) return;
    await updateConfig({
      enabled: true,
      videoPath: item.localPath,
      activeCatalogId: item.id,
    });
  };

  const handleDeleteDownloaded = async (id) => {
    setErrorMsg('');
    const res = await window.electronAPI?.deleteCatalogWallpaper?.(id);
    if (Array.isArray(res?.catalog)) setCatalog(res.catalog);
    if (res?.config) setConfig(res.config);
    if (res?.status) setWpStatus(res.status);
  };

  const badge = getStatusBadge(wpStatus);
  const currentFileName = config.videoPath ? config.videoPath.split('/').pop() : 'Ningún video seleccionado';

  return (
    <div className="flex-1 overflow-y-auto pr-1 space-y-5">
      {/* Control Principal */}
      <section className="bg-[#0a0a0a] rounded-[2rem] border border-white/5 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
              <Film size={22} />
            </div>
            <div>
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-bold tracking-tight">Fondo de Pantalla con Video</h2>
                <span className={`px-2.5 py-1 rounded-full border text-[10px] font-bold flex items-center gap-1.5 ${badge.pill}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
                  {badge.text}
                </span>
              </div>
              <p className="text-xs text-white/40 mt-0.5 truncate max-w-md" title={config.videoPath || ''}>
                Video actual: <span className="text-white/70 font-medium">{currentFileName}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={handleSelectLocal}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold flex items-center gap-2 transition-colors"
            >
              <FolderOpen size={14} className="text-blue-400" />
              Elegir archivo local
            </button>

            <button
              onClick={() => updateConfig({ enabled: !config.enabled })}
              disabled={!config.videoPath && !config.enabled}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
                config.enabled
                  ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-[0_0_20px_rgba(79,70,229,0.35)]'
                  : 'bg-white/10 hover:bg-white/15 text-white/80 disabled:opacity-30 disabled:cursor-not-allowed'
              }`}
            >
              {config.enabled ? <Pause size={14} /> : <Play size={14} />}
              {config.enabled ? 'Desactivar' : 'Activar'}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-300">
            <AlertCircle size={14} className="shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="pt-4 border-t border-white/5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-white/40 mr-1">Ajuste:</span>
            <div className="inline-flex p-1 bg-white/5 border border-white/10 rounded-xl gap-1">
              {GRAVITY_OPTIONS.map((opt) => {
                const active = config.gravity === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() => updateConfig({ gravity: opt.id })}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all ${
                      active ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-400/30' : 'text-white/50 hover:text-white/80'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            onClick={() => updateConfig({ smartPause: !config.smartPause })}
            className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <BatteryCharging size={14} className={config.smartPause ? 'text-emerald-400' : 'text-white/40'} />
            <span className="text-xs font-semibold text-white/75">Pausa inteligente (Pantalla completa y batería baja)</span>
            <div className={`w-8 h-4 rounded-full transition-colors relative ${config.smartPause ? 'bg-emerald-500' : 'bg-white/10'}`}>
              <motion.div animate={{ x: config.smartPause ? 18 : 2 }} className="w-3 h-3 bg-white rounded-full mt-0.5" />
            </div>
          </button>
        </div>
      </section>

      {/* Catálogo de Videos */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Sparkles size={15} className="text-indigo-400" />
            <h3 className="text-xs font-black uppercase tracking-widest text-white/50">
              Catálogo de Videos Gratuitos (Descarga directa)
            </h3>
          </div>
          <span className="text-[11px] text-white/35">Se guardan localmente para no consumir internet</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {catalog.map((item) => {
            const progress = downloadProgress[item.id];
            const isDownloading = typeof progress === 'number';
            const isActive = config.enabled && config.activeCatalogId === item.id;

            return (
              <div
                key={item.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-4 transition-all bg-gradient-to-br ${item.accent} ${
                  isActive ? 'border-indigo-400/50 shadow-[0_0_24px_rgba(99,102,241,0.18)]' : 'border-white/10 hover:border-white/20'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/50">
                      {item.category} · {item.sizeLabel}
                    </span>
                    <h4 className="text-sm font-bold text-white mt-0.5">{item.title}</h4>
                  </div>
                  {isActive && (
                    <span className="px-2 py-0.5 rounded-full bg-indigo-500/25 border border-indigo-400/40 text-[10px] font-bold text-indigo-200 flex items-center gap-1">
                      <Check size={10} /> En uso
                    </span>
                  )}
                </div>

                {isDownloading ? (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[11px] font-bold text-white/75">
                      <span>Descargando...</span>
                      <span>{progress}%</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
                      <div
                        className="h-full bg-indigo-400 transition-all duration-200"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>
                ) : item.downloaded ? (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleUseDownloaded(item)}
                      className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                        isActive
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white/10 hover:bg-white/20 text-white'
                      }`}
                    >
                      <Play size={12} />
                      {isActive ? 'Activo' : 'Usar fondo'}
                    </button>
                    <button
                      onClick={() => handleDeleteDownloaded(item.id)}
                      title="Eliminar descarga local"
                      className="p-2 rounded-xl bg-black/30 hover:bg-red-500/20 border border-white/10 hover:border-red-500/30 text-white/60 hover:text-red-300 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => handleDownloadAndApply(item)}
                    className="w-full py-2 px-3 rounded-xl bg-black/35 hover:bg-black/50 border border-white/10 text-xs font-bold text-white flex items-center justify-center gap-2 transition-colors"
                  >
                    <Download size={13} className="text-indigo-300" />
                    Descargar y usar
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
