import { useCallback, useEffect, useState } from 'react';
import {
  Mail,
  RefreshCw,
  RotateCcw,
  Trash2,
  Settings,
  CheckCircle2,
  AlertCircle,
  PlugZap,
  Unplug,
  ChevronDown,
  ChevronUp,
  Loader2,
} from 'lucide-react';

function formatSender(from) {
  const raw = String(from || 'Remitente desconocido').trim();
  const match = raw.match(/^"?([^"<]+)"?\s*<[^>]+>$/);
  return match ? match[1].trim() : raw;
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleString('es-AR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function GmailWidget({ isFullscreen }) {
  const [state, setState] = useState({
    enabled: false,
    configured: false,
    connected: false,
    email: '',
    soundEnabled: true,
    lastUpdated: null,
    lastError: null,
    unreadCount: 0,
    dismissedCount: 0,
    hasAlert: false,
    messages: [],
  });
  const [loading, setLoading] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [config, setConfig] = useState({
    enabled: false,
    email: '',
    appPassword: '',
    hasPassword: false,
    pollIntervalSec: 30,
    soundEnabled: true,
  });
  const [testStatus, setTestStatus] = useState(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await window.electronAPI?.getGmailConfig?.();
      if (cfg) {
        setConfig((prev) => ({
          ...prev,
          enabled: Boolean(cfg.enabled),
          email: cfg.email || '',
          appPassword: '',
          hasPassword: Boolean(cfg.hasPassword),
          pollIntervalSec: cfg.pollIntervalSec || 30,
          soundEnabled: cfg.soundEnabled !== false,
        }));
      }
    } catch {}
  }, []);

  useEffect(() => {
    let mounted = true;
    window.electronAPI?.getGmailState?.().then((s) => {
      if (mounted && s) setState(s);
    }).catch(() => {});

    const unsub = window.electronAPI?.onGmailUpdate?.((next) => {
      if (mounted && next) setState(next);
    });

    return () => {
      mounted = false;
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  useEffect(() => {
    if (isFullscreen) {
      loadConfig();
    }
  }, [isFullscreen, loadConfig]);

  const handleRefresh = async () => {
    setLoading(true);
    try {
      const next = await window.electronAPI?.refreshGmail?.();
      if (next) setState(next);
    } finally {
      setLoading(false);
    }
  };

  const handleRestore = async () => {
    const next = await window.electronAPI?.restoreGmailMessages?.();
    if (next) setState(next);
  };

  const handleDismiss = async (id) => {
    const next = await window.electronAPI?.dismissGmailMessage?.(id);
    if (next) setState(next);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestStatus(null);
    try {
      const res = await window.electronAPI?.testGmailConnection?.({
        email: config.email,
        appPassword: config.appPassword,
      });
      if (res?.ok) {
        setTestStatus({ ok: true, text: 'Conexión IMAP exitosa.' });
      } else {
        setTestStatus({ ok: false, text: res?.error || 'No se pudo conectar.' });
      }
    } catch (err) {
      setTestStatus({ ok: false, text: err?.message || 'Error al probar conexión.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveConfig = async (e) => {
    e?.preventDefault();
    setSaving(true);
    setTestStatus(null);
    try {
      const next = await window.electronAPI?.saveGmailConfig?.({
        enabled: config.enabled,
        email: config.email,
        appPassword: config.appPassword,
        pollIntervalSec: Number(config.pollIntervalSec) || 30,
        soundEnabled: config.soundEnabled,
      });
      if (next) setState(next);
      await loadConfig();
      setTestStatus({ ok: true, text: 'Configuración guardada.' });
    } catch (err) {
      setTestStatus({ ok: false, text: err?.message || 'Error al guardar.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setSaving(true);
    setTestStatus(null);
    try {
      const next = await window.electronAPI?.disconnectGmail?.();
      if (next) setState(next);
      await loadConfig();
      setTestStatus({ ok: true, text: 'Cuenta desconectada.' });
    } finally {
      setSaving(false);
    }
  };

  const messages = Array.isArray(state.messages) ? state.messages : [];
  const statusDot = state.lastError
    ? 'bg-rose-400'
    : state.connected && state.enabled
      ? 'bg-emerald-400'
      : state.configured
        ? 'bg-amber-400'
        : 'bg-white/30';

  const statusLabel = state.lastError
    ? 'Error'
    : state.connected && state.enabled
      ? 'Conectado'
      : state.configured
        ? 'Pausado'
        : 'Sin configurar';

  if (!isFullscreen) {
    const preview = messages.slice(0, 3);
    return (
      <div className="h-full flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot}`} />
            <span className="text-xs text-white/70 truncate">
              {state.email || statusLabel}
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-electric-indigo/20 text-electric-indigo border border-electric-indigo/30 shrink-0">
            {state.unreadCount ?? 0} sin leer
          </span>
        </div>

        <div className="flex-1 min-h-0 flex flex-col justify-center gap-1.5">
          {!state.configured ? (
            <div className="text-xs text-white/45 text-center py-2">
              Cuenta Gmail no configurada. Click para configurar.
            </div>
          ) : state.lastError ? (
            <div className="text-xs text-rose-300/90 bg-rose-500/10 border border-rose-500/20 rounded-lg px-2.5 py-1.5 line-clamp-2">
              {state.lastError}
            </div>
          ) : preview.length === 0 ? (
            <div className="text-xs text-white/45 text-center py-2">
              Bandeja al día — sin correos nuevos.
            </div>
          ) : (
            preview.map((msg) => (
              <div
                key={msg.id}
                className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 flex flex-col gap-0.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-white/85 truncate">
                    {formatSender(msg.from)}
                  </span>
                </div>
                <span className="text-[11px] text-white/55 truncate">
                  {msg.subject || '(Sin asunto)'}
                </span>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-white/40 pt-1 border-t border-white/5">
          <span>{statusLabel}</span>
          {state.lastUpdated && (
            <span>{formatDate(state.lastUpdated)}</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      {/* Top toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-xl p-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-electric-indigo/15 border border-electric-indigo/30 flex items-center justify-center text-electric-indigo shrink-0">
            <Mail className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${statusDot}`} />
              <span className="text-sm font-semibold text-white truncate">
                {state.email || 'Cuenta Gmail'}
              </span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-white/70">
                {statusLabel}
              </span>
            </div>
            <p className="text-xs text-white/45 mt-0.5">
              {state.unreadCount ?? 0} activos
              {state.dismissedCount > 0 ? ` · ${state.dismissedCount} descartados` : ''}
              {state.lastUpdated ? ` · Act. ${formatDate(state.lastUpdated)}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-electric-indigo/15 text-electric-indigo border border-electric-indigo/30 hover:bg-electric-indigo hover:text-white transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>

          {state.dismissedCount > 0 && (
            <button
              type="button"
              onClick={handleRestore}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 text-white/80 border border-white/10 hover:bg-white/10 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restaurar ({state.dismissedCount})
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 text-white/80 border border-white/10 hover:bg-white/10 transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
            Cuenta IMAP
            {showConfig ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible Config Panel */}
      {showConfig && (
        <form
          onSubmit={handleSaveConfig}
          className="bg-white/5 border border-white/10 rounded-xl p-4 flex flex-col gap-3 shrink-0"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-xs text-white/70">
              <span>Correo Gmail</span>
              <input
                type="email"
                value={config.email}
                onChange={(e) => setConfig((c) => ({ ...c, email: e.target.value }))}
                placeholder="usuario@gmail.com"
                className="px-3 py-2 rounded-lg bg-black/30 border border-white/10 text-white text-xs focus:outline-none focus:border-electric-indigo"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-white/70">
              <span>Contraseña de aplicación</span>
              <input
                type="password"
                value={config.appPassword}
                onChange={(e) => setConfig((c) => ({ ...c, appPassword: e.target.value }))}
                placeholder={config.hasPassword ? '•••••••• (guardada)' : 'xxxx xxxx xxxx xxxx'}
                className="px-3 py-2 rounded-lg bg-black/30 border border-white/10 text-white text-xs focus:outline-none focus:border-electric-indigo"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs text-white/70">
              <span>Intervalo de sondeo (seg)</span>
              <input
                type="number"
                min={10}
                max={3600}
                value={config.pollIntervalSec}
                onChange={(e) => setConfig((c) => ({ ...c, pollIntervalSec: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-black/30 border border-white/10 text-white text-xs focus:outline-none focus:border-electric-indigo"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-4 text-xs text-white/75">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(e) => setConfig((c) => ({ ...c, enabled: e.target.checked }))}
                  className="accent-electric-indigo"
                />
                <span>Activar monitoreo</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.soundEnabled}
                  onChange={(e) => setConfig((c) => ({ ...c, soundEnabled: e.target.checked }))}
                  className="accent-electric-indigo"
                />
                <span>Sonido de alerta</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 text-white/80 border border-white/10 hover:bg-white/10 transition-colors disabled:opacity-50"
              >
                {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}
                Probar conexión
              </button>

              {state.configured && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={saving}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/10 text-rose-300 border border-rose-500/20 hover:bg-rose-500/20 transition-colors disabled:opacity-50"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  Desconectar
                </button>
              )}

              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-lg text-xs font-medium bg-electric-indigo text-white hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </div>

          {testStatus && (
            <div
              className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg border ${
                testStatus.ok
                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/20 text-rose-300'
              }`}
            >
              {testStatus.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{testStatus.text}</span>
            </div>
          )}
        </form>
      )}

      {state.lastError && (
        <div className="flex items-center gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3.5 py-2.5 shrink-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{state.lastError}</span>
        </div>
      )}

      {/* Email list */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col gap-2 pr-0.5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 bg-white/5 border border-white/10 rounded-xl">
            <Mail className="w-8 h-8 text-white/25 mb-2" />
            <p className="text-sm text-white/70 font-medium">
              {state.configured ? 'No hay correos no leídos' : 'Configurá tu cuenta Gmail IMAP'}
            </p>
            <p className="text-xs text-white/40 mt-1">
              {state.configured
                ? 'Tu bandeja de entrada está al día.'
                : 'Usá el botón "Cuenta IMAP" arriba para ingresar tu correo y contraseña de aplicación.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-white/5 border border-white/10 hover:bg-white/[0.07] transition-colors"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white truncate">
                    {formatSender(msg.from)}
                  </span>
                  {msg.date && (
                    <span className="text-[11px] text-white/40 shrink-0">
                      {formatDate(msg.date)}
                    </span>
                  )}
                </div>
                <p className="text-sm text-white/90 font-medium mt-0.5 truncate">
                  {msg.subject || '(Sin asunto)'}
                </p>
                {msg.snippet && (
                  <p className="text-xs text-white/55 mt-1 line-clamp-2">
                    {msg.snippet}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleDismiss(msg.id)}
                title="Descartar mensaje"
                className="p-2 rounded-lg bg-white/5 border border-white/10 text-white/50 hover:text-rose-300 hover:bg-rose-500/15 hover:border-rose-500/30 transition-colors shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
