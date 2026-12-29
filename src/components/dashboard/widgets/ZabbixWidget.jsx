import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Settings,
  WifiOff,
  X,
  ChevronDown,
  ChevronUp,
  PlugZap,
  Save,
} from 'lucide-react';

function formatDuration(clockSec) {
  if (!clockSec || typeof clockSec !== 'number') return '--';
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - clockSec));
  if (diff < 60) return `${diff}s`;
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs > 0 ? `${days}d ${remHrs}h` : `${days}d`;
}

function getSeverityStyle(severity) {
  if (severity >= 4) {
    return {
      badge: 'bg-rose-500/20 border-rose-500/50 text-rose-200',
      dot: 'bg-rose-400',
      card: 'bg-rose-500/10 border-rose-500/35 text-rose-100',
    };
  }
  if (severity === 3) {
    return {
      badge: 'bg-orange-500/20 border-orange-400/50 text-orange-200',
      dot: 'bg-orange-400',
      card: 'bg-orange-500/10 border-orange-400/35 text-orange-100',
    };
  }
  if (severity === 2) {
    return {
      badge: 'bg-amber-500/20 border-amber-400/45 text-amber-200',
      dot: 'bg-amber-400',
      card: 'bg-amber-500/10 border-amber-400/30 text-amber-100',
    };
  }
  return {
    badge: 'bg-sky-500/20 border-sky-400/40 text-sky-200',
    dot: 'bg-sky-400',
    card: 'bg-sky-500/10 border-sky-400/30 text-sky-100',
  };
}

export default function ZabbixWidget({ widget, isFullscreen, onUpdateConfig }) {
  const [zabbixState, setZabbixState] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [config, setConfig] = useState({
    enabled: false,
    url: '',
    username: '',
    password: '',
    hasPassword: false,
    pollIntervalSec: 30,
    allowInsecureTls: false,
    keywordFilter: '',
  });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await window.electronAPI?.getZabbixConfig?.();
      if (cfg) {
        setConfig((prev) => ({
          ...prev,
          enabled: Boolean(cfg.enabled),
          url: cfg.url || '',
          username: cfg.username || '',
          password: '',
          hasPassword: Boolean(cfg.hasPassword),
          pollIntervalSec: cfg.pollIntervalSec || 30,
          allowInsecureTls: Boolean(cfg.allowInsecureTls),
          keywordFilter: cfg.keywordFilter || '',
        }));
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let active = true;
    window.electronAPI?.getZabbixState?.().then((state) => {
      if (active && state) setZabbixState(state);
    }).catch(() => {});

    const off = window.electronAPI?.onZabbixUpdate?.((state) => {
      if (active && state) setZabbixState(state);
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
      const next = await window.electronAPI?.refreshZabbix?.();
      if (next) setZabbixState(next);
    } finally {
      setRefreshing(false);
    }
  };

  const handleRestore = async () => {
    const next = await window.electronAPI?.restoreZabbixProblems?.();
    if (next) setZabbixState(next);
  };

  const handleDismiss = async (eventid) => {
    const next = await window.electronAPI?.dismissZabbixProblem?.(eventid);
    if (next) setZabbixState(next);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.electronAPI?.testZabbixConnection?.({
        url: config.url,
        username: config.username,
        password: config.password,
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
      const nextState = await window.electronAPI?.saveZabbixConfig?.({
        enabled: config.enabled,
        url: config.url,
        username: config.username,
        password: config.password,
        pollIntervalSec: Number(config.pollIntervalSec) || 30,
        allowInsecureTls: config.allowInsecureTls,
        keywordFilter: config.keywordFilter,
      });
      if (nextState) setZabbixState(nextState);
      onUpdateConfig?.({ url: config.url, enabled: config.enabled });
      await loadConfig();
      setShowConfig(false);
    } finally {
      setSaving(false);
    }
  };

  const problems = zabbixState?.problems || [];
  const totalProblems = zabbixState?.totalProblems ?? problems.length;
  const maxSeverity = problems.reduce((max, p) => Math.max(max, Number(p.severity) || 0), 0);
  const sevStyle = getSeverityStyle(maxSeverity);

  const statusText = !zabbixState?.configured
    ? 'Sin configurar'
    : !zabbixState?.enabled
    ? 'Desactivado'
    : zabbixState?.lastError
    ? 'Error de conexión'
    : zabbixState?.connected
    ? 'Conectado'
    : 'Conectando...';

  if (!isFullscreen) {
    const topProblems = problems.slice(0, 3);
    return (
      <div className="h-full flex flex-col justify-between gap-2 min-h-0">
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                !zabbixState?.configured || !zabbixState?.enabled
                  ? 'bg-white/30'
                  : zabbixState?.lastError
                  ? 'bg-amber-400'
                  : zabbixState?.connected
                  ? 'bg-emerald-400'
                  : 'bg-white/30 animate-pulse'
              }`}
            />
            <span className="text-[11px] text-white/70 truncate">{statusText}</span>
          </div>

          <span
            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${
              totalProblems > 0
                ? sevStyle.badge
                : zabbixState?.connected
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-white/5 border-white/10 text-white/50'
            }`}
          >
            {totalProblems} {totalProblems === 1 ? 'alarma' : 'alarmas'}
          </span>
        </div>

        <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
          {!zabbixState?.configured ? (
            <div className="flex-1 flex items-center justify-center text-center text-[11px] text-white/45 bg-white/5 border border-white/10 rounded-xl px-3">
              Configurá Zabbix en vista expandida
            </div>
          ) : zabbixState?.lastError && topProblems.length === 0 ? (
            <div className="flex-1 flex items-center gap-2 text-[11px] text-amber-200/85 bg-amber-500/10 border border-amber-400/25 rounded-xl px-2.5 py-2">
              <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-300" />
              <span className="line-clamp-2">{zabbixState.lastError}</span>
            </div>
          ) : topProblems.length === 0 ? (
            <div className="flex-1 flex items-center justify-center gap-1.5 text-[11px] text-emerald-300/90 bg-emerald-500/10 border border-emerald-400/20 rounded-xl px-3">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Todo operativo</span>
            </div>
          ) : (
            topProblems.map((p) => {
              const pStyle = getSeverityStyle(p.severity);
              return (
                <div
                  key={p.eventid}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 min-w-0"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${pStyle.dot}`} />
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-white/90 truncate">{p.name}</div>
                      <div className="text-[10px] text-white/45 truncate">
                        {p.host || 'Host'} · {formatDuration(p.clock)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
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
                ? sevStyle.badge
                : zabbixState?.connected
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-white/5 border-white/10 text-white/50'
            }`}
          >
            {totalProblems > 0 ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <Activity className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">
                {!zabbixState?.configured
                  ? 'Zabbix sin configurar'
                  : !zabbixState?.enabled
                  ? 'Monitoreo desactivado'
                  : totalProblems > 0
                  ? `${totalProblems} alarma(s) activa(s)`
                  : zabbixState?.lastError
                  ? 'Error de conexión'
                  : 'Todo operativo (0 alarmas)'}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/5 border border-white/10 text-white/60">
                {statusText}
              </span>
            </div>
            {zabbixState?.lastError && (
              <p className="text-xs text-amber-300 mt-0.5 truncate">{zabbixState.lastError}</p>
            )}
            {zabbixState?.lastUpdated && !zabbixState?.lastError && (
              <p className="text-[11px] text-white/45 mt-0.5">
                Última actualización: {new Date(zabbixState.lastUpdated).toLocaleTimeString()}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {zabbixState?.dismissedCount > 0 && (
            <button
              type="button"
              onClick={handleRestore}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white/80 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar ({zabbixState.dismissedCount})</span>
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

      {/* Collapsible Configuration Panel */}
      {showConfig && (
        <form
          onSubmit={handleSaveConfig}
          className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-white/70">
              Configuración de Zabbix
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-white/55 mb-1">URL del servidor Zabbix</label>
              <input
                type="text"
                value={config.url}
                onChange={(e) => setConfig((c) => ({ ...c, url: e.target.value }))}
                placeholder="https://zabbix.ejemplo.com/zabbix"
                className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-white/55 mb-1">Usuario</label>
              <input
                type="text"
                value={config.username}
                onChange={(e) => setConfig((c) => ({ ...c, username: e.target.value }))}
                placeholder="Admin"
                className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-white/55 mb-1">
                Contraseña / Token {config.hasPassword ? '(guardada)' : ''}
              </label>
              <input
                type="password"
                value={config.password}
                onChange={(e) => setConfig((c) => ({ ...c, password: e.target.value }))}
                placeholder={config.hasPassword ? '•••••••• (dejar vacío para mantener)' : 'Contraseña'}
                className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-white/55 mb-1">Intervalo (seg)</label>
                <input
                  type="number"
                  min={5}
                  value={config.pollIntervalSec}
                  onChange={(e) => setConfig((c) => ({ ...c, pollIntervalSec: e.target.value }))}
                  className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-white/55 mb-1">Filtro palabra clave</label>
                <input
                  type="text"
                  value={config.keywordFilter}
                  onChange={(e) => setConfig((c) => ({ ...c, keywordFilter: e.target.value }))}
                  placeholder="Opcional"
                  className="w-full bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-white/70 cursor-pointer">
              <input
                type="checkbox"
                checked={config.allowInsecureTls}
                onChange={(e) => setConfig((c) => ({ ...c, allowInsecureTls: e.target.checked }))}
                className="accent-electric-indigo rounded"
              />
              <span>Permitir certificados TLS autofirmados</span>
            </label>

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
                ? `Conexión exitosa · ${testResult.totalProblems ?? 0} problema(s) detectado(s).`
                : `Error: ${testResult.error || 'No se pudo conectar'}`}
            </div>
          )}
        </form>
      )}

      {/* Full Problem List */}
      <div className="space-y-2">
        {problems.length === 0 ? (
          <div className="bg-white/5 border border-white/10 rounded-2xl p-8 text-center text-xs text-white/55">
            {!zabbixState?.configured
              ? 'Abrí "Configuración" para ingresar la URL, usuario y contraseña de tu servidor Zabbix.'
              : 'No hay problemas activos en este momento.'}
          </div>
        ) : (
          problems.map((p) => {
            const pStyle = getSeverityStyle(p.severity);
            return (
              <div
                key={p.eventid}
                className={`border rounded-2xl p-3.5 flex items-start justify-between gap-3 ${pStyle.card}`}
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wider ${pStyle.badge}`}>
                      {p.severityLabel || `Sev ${p.severity}`}
                    </span>
                    <span className="text-xs font-mono text-white/80 font-medium">
                      {p.host || 'Host desconocido'}
                    </span>
                    <span className="text-[11px] text-white/50">
                      · Duración: {formatDuration(p.clock)}
                    </span>
                    {p.acknowledged && (
                      <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-white/75">
                        ACK
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-medium text-white leading-snug">{p.name}</div>
                </div>

                <button
                  type="button"
                  onClick={() => handleDismiss(p.eventid)}
                  title="Descartar alarma"
                  className="p-1.5 rounded-lg bg-black/25 hover:bg-black/45 text-white/65 hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
