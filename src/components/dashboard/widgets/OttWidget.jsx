import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Tv,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
  ChevronDown,
  ChevronUp,
  PlugZap,
  Save,
  ExternalLink,
  WifiOff,
  Volume2,
  VolumeX,
  Pause,
  Play,
} from 'lucide-react';

function getIncidentStyle(status) {
  const s = String(status || '');
  const isCrit = s === 'SIN_BITRATE' || s.startsWith('CHECK_FAILED');
  if (isCrit) {
    return {
      card: 'bg-rose-500/15 border-rose-500/45 text-rose-100',
      badge: 'bg-rose-500/25 border-rose-400/50 text-rose-200',
      dot: 'bg-rose-400',
    };
  }
  return {
    card: 'bg-amber-500/12 border-amber-400/35 text-amber-100',
    badge: 'bg-amber-500/20 border-amber-400/45 text-amber-200',
    dot: 'bg-amber-400',
  };
}

function PlaymeWebview({ url, user, pass, muted = true, className = '' }) {
  const webviewRef = useRef(null);

  useEffect(() => {
    const el = webviewRef.current;
    if (!el) return;
    try {
      if (typeof el.setAudioMuted === 'function') {
        el.setAudioMuted(Boolean(muted));
      }
    } catch {}
  }, [muted]);

  useEffect(() => {
    const el = webviewRef.current;
    if (!el || !url) return;

    const handleDomReady = () => {
      try {
        if (typeof el.setAudioMuted === 'function') {
          el.setAudioMuted(Boolean(muted));
        }
      } catch {}
      if (!user || !pass) return;
      const u = JSON.stringify(user);
      const p = JSON.stringify(pass);
      el.executeJavaScript(`
        (function() {
          try {
            var passInput = document.querySelector('input[type="password"]');
            if (!passInput || passInput.dataset.mfFilled) return;
            var form = passInput.closest('form') || document;
            var userInput = form.querySelector('input[type="email"], input[type="text"], input[name*="user" i], input[name*="email" i]');
            if (userInput) {
              var setNative = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
              setNative.call(userInput, ${u});
              userInput.dispatchEvent(new Event('input', { bubbles: true }));
              userInput.dispatchEvent(new Event('change', { bubbles: true }));
            }
            var setPass = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setPass.call(passInput, ${p});
            passInput.dispatchEvent(new Event('input', { bubbles: true }));
            passInput.dispatchEvent(new Event('change', { bubbles: true }));
            passInput.dataset.mfFilled = '1';
            var btn = form.querySelector('button[type="submit"], input[type="submit"], button');
            if (btn) btn.click();
          } catch (e) {}
        })();
      `).catch(() => {});
    };

    el.addEventListener('dom-ready', handleDomReady);
    return () => {
      el.removeEventListener('dom-ready', handleDomReady);
    };
  }, [url, user, pass, muted]);

  if (!url) return null;
  return (
    <webview
      ref={webviewRef}
      src={url}
      partition="persist:playme"
      allowpopups="true"
      className={`w-full h-full ${className}`}
    />
  );
}

export default function OttWidget({ widget, isFullscreen, onUpdateConfig }) {
  const [ottState, setOttState] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [config, setConfig] = useState({
    enabled: true,
    url: '',
    pollIntervalSec: 15,
    allowInsecureTls: true,
    soundEnabled: true,
    playmeUrl: 'https://vivo.playme.com.ar',
    playmeUser: '',
    playmePass: '',
  });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await window.electronAPI?.getControlOttConfig?.();
      if (cfg) {
        setConfig({
          enabled: cfg.enabled !== false,
          url: cfg.url || '',
          pollIntervalSec: cfg.pollIntervalSec || 15,
          allowInsecureTls: cfg.allowInsecureTls !== false,
          soundEnabled: cfg.soundEnabled !== false,
          playmeUrl: cfg.playmeUrl || 'https://vivo.playme.com.ar',
          playmeUser: cfg.playmeUser || '',
          playmePass: cfg.playmePass || '',
        });
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let active = true;
    window.electronAPI?.getControlOttState?.().then((state) => {
      if (active && state) setOttState(state);
    }).catch(() => {});

    const off = window.electronAPI?.onControlOttUpdate?.((state) => {
      if (active && state) setOttState(state);
    });

    if (isFullscreen) {
      loadConfig();
    }

    return () => {
      active = false;
      off?.();
    };
  }, [isFullscreen, loadConfig]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const next = await window.electronAPI?.refreshControlOtt?.();
      if (next) setOttState(next);
    } finally {
      setRefreshing(false);
    }
  };

  const handleRestore = async () => {
    const next = await window.electronAPI?.restoreControlOttProblems?.();
    if (next) setOttState(next);
  };

  const handleDismiss = async (incidentKey) => {
    const next = await window.electronAPI?.dismissControlOttProblem?.(incidentKey);
    if (next) setOttState(next);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.electronAPI?.testControlOttConnection?.({
        url: config.url,
        allowInsecureTls: config.allowInsecureTls,
      });
      setTestResult(res || { ok: false, error: 'Sin respuesta' });
    } catch (err) {
      setTestResult({ ok: false, error: err?.message || 'Error al probar conexión' });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    setSaving(true);
    setTestResult(null);
    try {
      const nextState = await window.electronAPI?.saveControlOttConfig?.({
        enabled: config.enabled,
        url: config.url,
        pollIntervalSec: Number(config.pollIntervalSec) || 15,
        allowInsecureTls: config.allowInsecureTls,
        soundEnabled: config.soundEnabled,
        playmeUrl: config.playmeUrl,
        playmeUser: config.playmeUser,
        playmePass: config.playmePass,
      });
      if (nextState) setOttState(nextState);
      onUpdateConfig?.({ url: config.url, enabled: config.enabled });
      await loadConfig();
      setShowConfig(false);
    } finally {
      setSaving(false);
    }
  };

  const failures = ottState?.failures || [];
  const channels = ottState?.channels || [];
  const recentHistory = ottState?.recentHistory || [];
  const activeScan = ottState?.activeScan || null;
  const isPaused = Boolean(activeScan?.isPaused);
  const totalProblems = ottState?.totalProblems ?? failures.length;
  const totalChannels = ottState?.totalChannels ?? channels.length;
  const okCount = Math.max(0, totalChannels - totalProblems);

  const rawPlaymeUrl = String(config.playmeUrl || 'https://vivo.playme.com.ar').trim();
  const playmeBaseUrl = rawPlaymeUrl
    ? (/^https?:\/\//i.test(rawPlaymeUrl) ? rawPlaymeUrl : `https://${rawPlaymeUrl}`)
    : 'https://vivo.playme.com.ar';
  const [selectedChannelUrl, setSelectedChannelUrl] = useState('');
  const [selectedScreenshotUrl, setSelectedScreenshotUrl] = useState('');
  const [selectedChannelName, setSelectedChannelName] = useState('');
  const [playerMode, setPlayerMode] = useState('gif'); // 'gif' (Control OTT live stream capture) | 'web' (Playme webview)
  const [isMuted, setIsMuted] = useState(true);
  const [togglingPause, setTogglingPause] = useState(false);

  const firstChannelWithUrl = channels.find((c) => c.url)?.url || '';
  const activeVideoUrl = selectedChannelUrl || activeScan?.playerUrl || playmeBaseUrl || firstChannelWithUrl;
  const activeScreenshotUrl = selectedScreenshotUrl || activeScan?.screenshotUrl || recentHistory[0]?.screenshotUrl || '';
  const activeDisplayChannel = selectedChannelName || activeScan?.channel || recentHistory[0]?.channel || '';

  const handleTogglePause = async (e) => {
    e?.stopPropagation?.();
    setTogglingPause(true);
    try {
      const next = await window.electronAPI?.toggleControlOttPause?.();
      if (next) setOttState(next);
    } finally {
      setTogglingPause(false);
    }
  };

  const handleFocusChannel = async (channel) => {
    if (!channel) return;
    setSelectedChannelUrl(channel.url || '');
    setSelectedScreenshotUrl(channel.screenshotUrl || '');
    setSelectedChannelName(channel.name || channel.channel || '');
    try {
      const next = await window.electronAPI?.focusControlOttChannel?.(channel.name || channel.channel);
      if (next) setOttState(next);
    } catch {}
  };

  const statusLabel =
    ottState?.enabled === false
      ? 'Desactivado'
      : ottState?.lastError
      ? 'Error de conexión'
      : ottState?.connected
      ? `${totalChannels} señales`
      : 'Conectando...';

  if (!isFullscreen) {
    const topIncident = failures[0];
    return (
      <div className="h-full flex flex-col justify-between gap-1.5 min-h-0">
        {/* Video / Stream Preview */}
        <div
          data-no-expand="true"
          className="flex-1 min-h-0 rounded-2xl overflow-hidden bg-black/50 border border-white/15 relative flex items-center justify-center"
        >
          {playerMode === 'web' && activeVideoUrl ? (
            <PlaymeWebview
              url={activeVideoUrl}
              user={config.playmeUser}
              pass={config.playmePass}
              muted={isMuted}
            />
          ) : activeScreenshotUrl ? (
            <img
              src={activeScreenshotUrl}
              alt={activeDisplayChannel || 'Control OTT'}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-xs text-white/45 px-3 text-center">
              Esperando captura en vivo de Control OTT...
            </div>
          )}

          {activeDisplayChannel && (
            <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-lg bg-black/70 border border-white/15 text-[10px] font-semibold text-white/90 truncate max-w-[70%] pointer-events-none">
              {activeDisplayChannel}
            </div>
          )}

          {/* Top-right compact video controls */}
          <div className="absolute top-2 right-2 flex items-center gap-1 z-10">
            {playerMode === 'web' && (
              <button
                type="button"
                data-no-expand="true"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsMuted((m) => !m);
                }}
                title={isMuted ? 'Activar audio' : 'Silenciar audio'}
                className={`p-1.5 rounded-xl backdrop-blur-md border text-white transition-colors cursor-pointer ${
                  isMuted
                    ? 'bg-black/65 border-white/20 text-white/80 hover:text-white'
                    : 'bg-sky-500/40 border-sky-300/50 text-white'
                }`}
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            )}
            <button
              type="button"
              data-no-expand="true"
              disabled={togglingPause}
              onClick={handleTogglePause}
              title={isPaused ? 'Reanudar análisis en Control OTT' : 'Pausar análisis en Control OTT'}
              className={`p-1.5 rounded-xl backdrop-blur-md border transition-colors cursor-pointer disabled:opacity-50 ${
                isPaused
                  ? 'bg-amber-500/40 border-amber-300/60 text-amber-100'
                  : 'bg-black/65 border-white/20 text-emerald-300 hover:text-white'
              }`}
            >
              {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Compact Análisis Bar */}
        <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-white/[0.07] border border-white/15 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isPaused
                  ? 'bg-amber-400'
                  : ottState?.enabled === false
                  ? 'bg-white/30'
                  : ottState?.lastError
                  ? 'bg-amber-400'
                  : ottState?.connected
                  ? 'bg-emerald-400 animate-pulse'
                  : 'bg-white/30'
              }`}
            />
            <span className="text-[10px] font-semibold text-white/85 truncate">
              {activeScan?.channel
                ? `${isPaused ? 'Pausado' : 'Analizando'}: ${activeScan.channel}`
                : 'Análisis'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-semibold tabular-nums">
            <span className="text-emerald-300">{okCount} OK</span>
            <span className="text-white/30">·</span>
            <span className={totalProblems > 0 ? 'text-rose-300' : 'text-white/60'}>
              {totalProblems} {totalProblems === 1 ? 'falla' : 'fallas'}
            </span>
            {topIncident && (
              <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/40 text-[9px] font-bold text-rose-200 truncate max-w-[95px]">
                {topIncident.name}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-4 overflow-y-auto no-scrollbar p-1">
      {/* Status & Actions Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl p-4">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
              totalProblems > 0
                ? 'bg-rose-500/20 border-rose-500/45 text-rose-200'
                : ottState?.connected
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-white/5 border-white/10 text-white/50'
            }`}
          >
            {totalProblems > 0 ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <Tv className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">
                {ottState?.enabled === false
                  ? 'Control OTT desactivado'
                  : totalProblems > 0
                  ? `${totalProblems} falla(s) activa(s)`
                  : ottState?.lastError
                  ? 'Error de conexión'
                  : `Todo operativo (${totalChannels} señales)`}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/5 border border-white/10 text-white/60">
                {statusLabel}
              </span>
            </div>
            {ottState?.lastError && (
              <p className="text-xs text-amber-300 mt-0.5 truncate">{ottState.lastError}</p>
            )}
            {ottState?.lastUpdated && !ottState?.lastError && (
              <p className="text-[11px] text-white/45 mt-0.5">
                Última actualización: {new Date(ottState.lastUpdated).toLocaleTimeString()}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {playerMode === 'web' && (
            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                isMuted
                  ? 'bg-white/5 hover:bg-white/10 border-white/10 text-white/80'
                  : 'bg-sky-500/20 border-sky-400/45 text-sky-100'
              }`}
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>{isMuted ? 'Sin audio' : 'Audio activo'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={togglingPause}
            onClick={handleTogglePause}
            className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
              isPaused
                ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400/45 text-emerald-100'
                : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/45 text-amber-100'
            }`}
          >
            {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{isPaused ? 'Reanudar análisis' : 'Pausar análisis'}</span>
          </button>

          {ottState?.dismissedCount > 0 && (
            <button
              type="button"
              onClick={handleRestore}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white/80 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar ({ottState.dismissedCount})</span>
            </button>
          )}
          {ottState?.url && (
            <button
              type="button"
              onClick={() => window.electronAPI?.openExternalUrl?.(ottState.url)}
              title="Abrir Control OTT en el navegador"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 transition-colors cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white/85 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              showConfig
                ? 'bg-electric-indigo/20 border-electric-indigo/50 text-white'
                : 'bg-white/5 hover:bg-white/10 border-white/10 text-white/85'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Configuración</span>
            {showConfig ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible Configuration & Test Panel */}
      {showConfig && (
        <form
          onSubmit={handleSaveConfig}
          className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-white/70">
              Configuración de Control OTT
            </h4>
            <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => setConfig((c) => ({ ...c, enabled: e.target.checked }))}
                className="accent-electric-indigo rounded"
              />
              <span>Habilitado</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-[11px] text-white/55 mb-1">URL del endpoint Control OTT</label>
              <input
                type="text"
                value={config.url}
                onChange={(e) => setConfig((c) => ({ ...c, url: e.target.value }))}
                placeholder="https://10.100.22.124:8080/api/channels"
                className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-white/55 mb-1">Intervalo (seg)</label>
              <input
                type="number"
                min={3}
                value={config.pollIntervalSec}
                onChange={(e) => setConfig((c) => ({ ...c, pollIntervalSec: e.target.value }))}
                className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-white/55 mb-1">URL de Playme (Video)</label>
              <input
                type="text"
                value={config.playmeUrl}
                onChange={(e) => setConfig((c) => ({ ...c, playmeUrl: e.target.value }))}
                placeholder="https://vivo.playme.com.ar"
                className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-white/55 mb-1">Usuario Playme</label>
              <input
                type="text"
                value={config.playmeUser}
                onChange={(e) => setConfig((c) => ({ ...c, playmeUser: e.target.value }))}
                placeholder="usuario"
                className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-white/55 mb-1">Contraseña Playme</label>
              <input
                type="password"
                value={config.playmePass}
                onChange={(e) => setConfig((c) => ({ ...c, playmePass: e.target.value }))}
                placeholder="••••••••"
                className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-white/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.allowInsecureTls}
                  onChange={(e) => setConfig((c) => ({ ...c, allowInsecureTls: e.target.checked }))}
                  className="accent-electric-indigo rounded"
                />
                <span>Permitir TLS autofirmado</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-white/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.soundEnabled}
                  onChange={(e) => setConfig((c) => ({ ...c, soundEnabled: e.target.checked }))}
                  className="accent-electric-indigo rounded"
                />
                <span>Alerta sonora</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing}
                className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white/85 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <PlugZap className="w-3.5 h-3.5" />
                <span>{testing ? 'Probando...' : 'Probar conexión'}</span>
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-xl bg-electric-indigo hover:bg-electric-indigo/90 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Guardando...' : 'Guardar'}</span>
              </button>
            </div>
          </div>

          {testResult && (
            <div
              className={`rounded-xl px-3 py-2 text-xs border ${
                testResult.ok
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                  : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
              }`}
            >
              {testResult.ok
                ? `Conexión exitosa · ${testResult.totalChannels ?? 0} canales (${testResult.totalProblems ?? 0} fallas).`
                : `Error: ${testResult.error || 'No se pudo conectar'}`}
            </div>
          )}
        </form>
      )}

      {/* Video + Compact Analysis Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-h-0">
        {/* Live Video Player */}
        <div className="lg:col-span-8 flex flex-col gap-2 min-h-[340px]">
          <div className="flex-1 min-h-0 rounded-2xl overflow-hidden bg-black/60 border border-white/15 relative flex items-center justify-center">
            {playerMode === 'web' && activeVideoUrl ? (
              <PlaymeWebview
                url={activeVideoUrl}
                user={config.playmeUser}
                pass={config.playmePass}
                muted={isMuted}
              />
            ) : activeScreenshotUrl ? (
              <img
                src={activeScreenshotUrl}
                alt={activeDisplayChannel || 'Control OTT'}
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-white/45">
                Esperando captura en vivo de Control OTT...
              </div>
            )}

            <div className="absolute top-3 left-3 flex items-center gap-2 z-10">
              {activeDisplayChannel && (
                <span className="px-2.5 py-1 rounded-xl bg-black/70 border border-white/15 text-xs font-semibold text-white">
                  {activeDisplayChannel}
                </span>
              )}
              <button
                type="button"
                onClick={() => setPlayerMode((m) => (m === 'gif' ? 'web' : 'gif'))}
                className="px-2.5 py-1 rounded-xl bg-black/70 hover:bg-black/85 border border-white/20 text-[11px] text-white/85 cursor-pointer"
                title="Cambiar entre captura en vivo de Control OTT o reproductor web Playme"
              >
                {playerMode === 'gif' ? 'Vista: Captura en vivo' : 'Vista: Playme Web'}
              </button>
              {activeVideoUrl && (
                <button
                  type="button"
                  onClick={() => window.electronAPI?.openExternalUrl?.(activeVideoUrl)}
                  className="px-2.5 py-1 rounded-xl bg-indigo-500/80 hover:bg-indigo-500 text-[11px] font-semibold text-white flex items-center gap-1 cursor-pointer"
                  title="Abrir este canal en Chrome/Edge (con Widevine y audio)"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Abrir en Playme</span>
                </button>
              )}
            </div>
          </div>

          {recentHistory.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
              {recentHistory.map((h) => (
                <button
                  key={`${h.channel}-${h.timestamp}`}
                  type="button"
                  onClick={() => handleFocusChannel({ name: h.channel, screenshotUrl: h.screenshotUrl })}
                  className={`flex items-center gap-2 px-2 py-1 rounded-xl border shrink-0 cursor-pointer transition-colors ${
                    activeDisplayChannel === h.channel
                      ? 'bg-indigo-500/25 border-indigo-400/50 text-white'
                      : 'bg-white/5 border-white/10 text-white/70 hover:text-white'
                  }`}
                >
                  {h.screenshotUrl && (
                    <img src={h.screenshotUrl} alt={h.channel} className="w-10 h-6 rounded object-cover bg-black/40" />
                  )}
                  <span className="text-[11px] truncate max-w-[120px]">{h.channel}</span>
                </button>
              ))}
            </div>
          )}

          {channels.some((c) => c.url) && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedChannelUrl('');
                  setSelectedScreenshotUrl('');
                  setSelectedChannelName('');
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] border shrink-0 cursor-pointer ${
                  !selectedChannelName
                    ? 'bg-indigo-500/25 border-indigo-400/50 text-white'
                    : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                }`}
              >
                Auto (en análisis)
              </button>
              {channels
                .filter((c) => c.url)
                .map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => handleFocusChannel(c)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border shrink-0 cursor-pointer ${
                      (selectedChannelUrl === c.url || (!selectedChannelUrl && activeScan?.channel === c.name))
                        ? 'bg-indigo-500/25 border-indigo-400/50 text-white'
                        : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
            </div>
          )}
        </div>

        {/* Compact Análisis Sidebar */}
        <div className="lg:col-span-4 flex flex-col gap-3 min-h-0 bg-white/5 border border-white/10 rounded-2xl p-3.5 overflow-hidden">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs font-bold uppercase tracking-wider text-white/75">
              Análisis
            </span>
            <div className="flex items-center gap-1.5 text-[10px] font-semibold tabular-nums">
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                {okCount} OK
              </span>
              <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-200 border border-rose-400/30">
                {totalProblems} fallas
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto no-scrollbar space-y-2">
            {failures.length === 0 ? (
              <div className="bg-emerald-500/10 border border-emerald-400/20 rounded-xl p-4 text-center text-xs text-emerald-200">
                Todas las señales operativas ({totalChannels})
              </div>
            ) : (
              failures.map((f) => {
                const style = getIncidentStyle(f.status);
                return (
                  <div
                    key={f.incidentKey}
                    className={`border rounded-xl p-2.5 flex items-start justify-between gap-2 ${style.card}`}
                  >
                    <div className="min-w-0 space-y-1">
                      <span className={`inline-block px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${style.badge}`}>
                        {String(f.status || 'FALLA').replace(/_/g, ' ')}
                      </span>
                      <div className="text-xs font-medium text-white leading-snug truncate">
                        {f.name}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDismiss(f.incidentKey)}
                      title="Descartar incidente"
                      className="p-1 rounded-lg bg-black/25 hover:bg-black/45 text-white/65 hover:text-white transition-colors shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
