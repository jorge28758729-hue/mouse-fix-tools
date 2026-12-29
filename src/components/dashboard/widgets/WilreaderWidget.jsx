import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  History,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Star,
  WifiOff,
  X,
} from 'lucide-react';

const SEVERITY_BADGE = {
  critical: 'bg-rose-500/25 border-rose-400/50 text-rose-200',
  high: 'bg-amber-500/25 border-amber-400/50 text-amber-200',
  medium: 'bg-sky-500/20 border-sky-400/40 text-sky-200',
};

const FILTER_OPTIONS = [
  { id: 'all', label: 'Todas' },
  { id: 'no_bitrate', label: 'Sin Bitrate' },
  { id: 'black_screen', label: 'Pantalla Negra' },
  { id: 'cc', label: 'Continuidad (CC)' },
  { id: 'frozen', label: 'Congelado' },
  { id: 'silent', label: 'Silencio' },
];

function playAlarmTone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [740, 587].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.1, now + idx * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.17);
    });
    setTimeout(() => ctx.close().catch(() => {}), 500);
  } catch {}
}

function matchesFilter(alarm, filterId) {
  if (filterId === 'all') return true;
  const joined = (alarm.reasons || []).join(' ').toUpperCase();
  if (filterId === 'no_bitrate') return joined.includes('SIN BITRATE');
  if (filterId === 'black_screen') return joined.includes('PANTALLA NEGRA');
  if (filterId === 'cc') return joined.includes('CONTINUIDAD');
  if (filterId === 'frozen') return joined.includes('CONGELADO');
  if (filterId === 'silent') return joined.includes('SILENCIOSO');
  return true;
}

function formatBitrateMbps(mbps) {
  const n = Number(mbps);
  if (!Number.isFinite(n) || n < 0) return '--';
  return `${n.toFixed(2)} Mbps`;
}

function MiniAreaChart({ values = [], stroke = '#fb7185', fill = 'rgba(251,113,133,0.22)', minFloor = 1 }) {
  const pts = values.length >= 2 ? values : [0, 0];
  const w = 220;
  const h = 34;
  let max = minFloor;
  for (const v of pts) {
    if (v > max) max = v;
  }
  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * w;
    const y = h - (Math.max(0, v) / max) * (h - 6) - 3;
    return [x, y];
  });
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${w},${h} L0,${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-7 overflow-visible">
      <path d={area} fill={fill} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="1.8" />
    </svg>
  );
}

function FavoriteTelemetryCard({ favorites = [], compact = false }) {
  const [index, setIndex] = useState(0);
  const [streamHist, setStreamHist] = useState([]);

  const safeIdx = favorites.length > 0 ? index % favorites.length : 0;
  const fav = favorites[safeIdx] || null;

  useEffect(() => {
    if (favorites.length <= 1) return;
    const rot = setInterval(() => {
      setIndex((i) => (i + 1) % favorites.length);
    }, 60000); // 1 minuto por señal
    return () => clearInterval(rot);
  }, [favorites.length]);

  useEffect(() => {
    if (!fav?.id) {
      setStreamHist([]);
      return;
    }
    let active = true;
    window.electronAPI?.getWilreaderStreamHistory?.(fav.id)
      .then((rows) => {
        if (active && Array.isArray(rows)) setStreamHist(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fav?.id, fav?.bitrate]);

  if (!fav) {
    return (
      <div className="flex-1 flex items-center justify-center gap-1.5 text-[11px] text-emerald-300/90 bg-emerald-500/10 border border-emerald-400/20 rounded-xl px-3">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Sin alarmas activas</span>
      </div>
    );
  }

  const videoOk = fav.videoHealth === 'OK';
  const audioOk = fav.audioHealth === 'OK' || fav.audioHealth === 'NO_PID';
  const bitrateSeries = streamHist.map((r) => Number(r.bitrate) || 0);
  if (bitrateSeries.length === 0 && fav.bitrate != null) bitrateSeries.push(fav.bitrate, fav.bitrate);

  const ccDeltas = [];
  for (let i = 0; i < streamHist.length; i++) {
    if (i === 0) ccDeltas.push(0);
    else ccDeltas.push(Math.max(0, (Number(streamHist[i].cc_errors) || 0) - (Number(streamHist[i - 1].cc_errors) || 0)));
  }
  if (ccDeltas.length === 0) ccDeltas.push(fav.ccErrorsDelta, fav.ccErrorsDelta);

  const timelineSlices = streamHist.slice(-40);

  return (
    <div
      className={`rounded-xl bg-[#0e1528]/80 border border-white/15 flex flex-col justify-between gap-2 ${
        compact ? 'flex-1 min-h-0 p-2.5' : 'p-4'
      }`}
    >
      {/* Header + Metadata */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Star className="w-3.5 h-3.5 text-amber-300 fill-amber-300 shrink-0" />
          <span className={`${compact ? 'text-xs' : 'text-sm'} font-bold text-white truncate`}>
            {fav.name}
          </span>
          {fav.providerName && (
            <span className="text-[10px] text-white/55 truncate hidden sm:inline">
              · {fav.providerName}
            </span>
          )}
          {fav.irdIp && (
            <span className="text-[10px] font-mono text-sky-300/80 shrink-0">
              · {fav.irdIp}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span
            className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${
              videoOk
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-rose-500/20 border-rose-400/40 text-rose-200'
            }`}
          >
            {videoOk ? 'Vid OK' : fav.videoHealth}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${
              audioOk
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-amber-500/20 border-amber-400/40 text-amber-200'
            }`}
          >
            {audioOk ? 'Aud OK' : fav.audioHealth}
          </span>
          {favorites.length > 1 && (
            <span className="text-[10px] font-mono text-white/45 ml-0.5">
              {safeIdx + 1}/{favorites.length}
            </span>
          )}
        </div>
      </div>

      {/* Tráfico & Errores de Continuidad Cards with Charts */}
      <div className="grid grid-cols-2 gap-2 flex-1 min-h-0">
        <div className="rounded-xl bg-[#111a33]/90 border border-white/10 px-2.5 py-1.5 flex flex-col justify-between min-w-0">
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-[10px] text-white/60">Tráfico</span>
            <span className={`${compact ? 'text-sm' : 'text-xl'} font-bold text-white tabular-nums`}>
              {formatBitrateMbps(fav.bitrate)}
            </span>
          </div>
          <MiniAreaChart
            values={bitrateSeries}
            stroke="#fb7185"
            fill="rgba(251, 113, 133, 0.22)"
            minFloor={5}
          />
        </div>

        <div className="rounded-xl bg-[#111a33]/90 border border-white/10 px-2.5 py-1.5 flex flex-col justify-between min-w-0">
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-[10px] text-white/60">Continuidad</span>
            <span
              className={`${compact ? 'text-sm' : 'text-xl'} font-bold tabular-nums ${
                fav.ccErrorsDelta > 0 ? 'text-amber-300' : 'text-white'
              }`}
            >
              {fav.ccErrorsDelta} <span className="text-[9px] font-normal text-white/50">e/min</span>
            </span>
          </div>
          <MiniAreaChart
            values={ccDeltas}
            stroke="#f59e0b"
            fill="rgba(245, 158, 11, 0.18)"
            minFloor={5}
          />
        </div>
      </div>

      {/* Línea de Tiempo del Historial */}
      <div className="space-y-1 shrink-0">
        <div className="flex items-center justify-between text-[9px] text-white/45">
          <span>Línea de Tiempo del Historial</span>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-xs bg-emerald-400" />OK</span>
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-xs bg-amber-400" />CC</span>
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-xs bg-rose-500" />Sin Bitrate</span>
          </div>
        </div>
        <div className="h-2.5 w-full rounded bg-white/10 overflow-hidden flex gap-px">
          {timelineSlices.length === 0 ? (
            <div className={`w-full h-full ${fav.bitrate === 0 ? 'bg-rose-500' : 'bg-emerald-400/80'}`} />
          ) : (
            timelineSlices.map((r, i) => {
              const prevCc = i > 0 ? Number(timelineSlices[i - 1].cc_errors) || 0 : Number(r.cc_errors) || 0;
              const delta = (Number(r.cc_errors) || 0) - prevCc;
              const color =
                Number(r.bitrate) === 0
                  ? 'bg-rose-500'
                  : delta > 0
                  ? 'bg-amber-400'
                  : 'bg-emerald-400/85';
              return <div key={i} className={`flex-1 h-full ${color}`} />;
            })
          )}
        </div>
      </div>

      {!compact && favorites.length > 1 && (
        <div className="flex items-center gap-1 flex-wrap pt-1 border-t border-white/10">
          {favorites.map((f, i) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setIndex(i)}
              className={`px-2 py-0.5 rounded-md text-[11px] border cursor-pointer ${
                i === safeIdx
                  ? 'bg-indigo-500/30 border-indigo-400/50 text-white font-semibold'
                  : 'bg-white/5 border-white/10 text-white/65 hover:text-white'
              }`}
            >
              {f.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function WilreaderWidget({ isFullscreen }) {
  const [wrState, setWrState] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [activeTab, setActiveTab] = useState('alarms');
  const [historyPeriod, setHistoryPeriod] = useState('hour');
  const [historyItems, setHistoryItems] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [config, setConfig] = useState({
    enabled: true,
    url: 'http://172.20.2.23:5000',
    username: '',
    password: '',
    pollIntervalSec: 10,
    soundEnabled: true,
    notifyEnabled: true,
  });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const prevKeysRef = useRef(new Set());
  const initializedRef = useRef(false);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await window.electronAPI?.getWilreaderConfig?.();
      if (cfg) setConfig(cfg);
    } catch {}
  }, []);

  useEffect(() => {
    let active = true;
    const api = window.electronAPI;
    api?.getWilreaderState?.().then((s) => {
      if (active && s) {
        setWrState(s);
        prevKeysRef.current = new Set((s.alarms || []).map((a) => a.alarmKey));
        initializedRef.current = true;
      }
    }).catch(() => {});
    loadConfig();

    const unsub = api?.onWilreaderUpdate?.((s) => {
      if (!active || !s) return;
      setWrState(s);
      const nextKeys = new Set((s.alarms || []).map((a) => a.alarmKey));
      if (initializedRef.current && s.enabled && s.soundEnabled !== false) {
        const hasNew = Array.from(nextKeys).some((k) => !prevKeysRef.current.has(k));
        if (hasNew) playAlarmTone();
      }
      prevKeysRef.current = nextKeys;
      initializedRef.current = true;
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, [loadConfig]);

  const loadHistory = useCallback(async (period) => {
    setLoadingHistory(true);
    try {
      const list = await window.electronAPI?.getWilreaderHistory?.(period);
      setHistoryItems(Array.isArray(list) ? list : []);
    } catch {
      setHistoryItems([]);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (isFullscreen && activeTab === 'history') {
      loadHistory(historyPeriod);
    }
  }, [isFullscreen, activeTab, historyPeriod, loadHistory]);

  const handleRefresh = async (e) => {
    e?.stopPropagation?.();
    setRefreshing(true);
    try {
      const next = await window.electronAPI?.refreshWilreader?.();
      if (next) setWrState(next);
    } finally {
      setRefreshing(false);
    }
  };

  const handleDismiss = async (alarmKey, e) => {
    e?.stopPropagation?.();
    const next = await window.electronAPI?.dismissWilreaderAlarm?.(alarmKey);
    if (next) setWrState(next);
  };

  const handleRestore = async () => {
    const next = await window.electronAPI?.restoreWilreaderAlarms?.();
    if (next) setWrState(next);
  };

  const handleToggleServerAlarms = async (streamId) => {
    try {
      await window.electronAPI?.toggleWilreaderStreamAlarms?.(streamId);
    } catch {}
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await window.electronAPI?.testWilreaderConnection?.(config);
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setTestResult(null);
    try {
      const next = await window.electronAPI?.saveWilreaderConfig?.({
        ...config,
        pollIntervalSec: Number(config.pollIntervalSec) || 10,
      });
      if (next) setWrState(next);
      setShowConfig(false);
    } finally {
      setSaving(false);
    }
  };

  const [showCompactFavs, setShowCompactFavs] = useState(false);
  const alarms = wrState?.alarms || [];
  const favorites = wrState?.favorites || [];
  const totalProblems = wrState?.totalProblems ?? alarms.length;
  const totalStreams = wrState?.totalStreams ?? 0;

  // Automatically switch back to alarms whenever an alarm becomes active
  useEffect(() => {
    if (totalProblems > 0) {
      setShowCompactFavs(false);
    }
  }, [totalProblems]);

  const filteredAlarms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alarms.filter((a) => {
      if (!matchesFilter(a, filterType)) return false;
      if (!q) return true;
      return (
        String(a.streamName || '').toLowerCase().includes(q) ||
        String(a.irdIp || '').toLowerCase().includes(q) ||
        String(a.comment || '').toLowerCase().includes(q) ||
        (a.reasons || []).some((r) => r.toLowerCase().includes(q))
      );
    });
  }, [alarms, filterType, search]);

  if (!isFullscreen) {
    const topAlarms = alarms.slice(0, 4);
    return (
      <div className="h-full flex flex-col justify-between gap-2 min-h-0">
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                wrState?.enabled === false
                  ? 'bg-white/30'
                  : wrState?.lastError
                  ? 'bg-amber-400'
                  : wrState?.connected
                  ? 'bg-emerald-400'
                  : 'bg-white/30 animate-pulse'
              }`}
            />
            <span className="text-[11px] text-white/75 truncate">
              {wrState?.configured === false
                ? 'Sin credenciales'
                : wrState?.lastError
                ? 'Sin conexión'
                : wrState?.connected
                ? `${totalStreams} señales`
                : 'Conectando...'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {favorites.length > 0 && topAlarms.length > 0 && (
              <button
                type="button"
                data-no-expand="true"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowCompactFavs((v) => !v);
                }}
                className="px-1.5 py-0.5 rounded-full border border-white/15 bg-white/5 hover:bg-white/15 text-[10px] text-white/80 cursor-pointer"
                title={showCompactFavs ? 'Ver alarmas' : 'Ver señales favoritas'}
              >
                {showCompactFavs ? 'Alarmas' : 'Favoritos'}
              </button>
            )}
            <span
              className={`px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 tabular-nums ${
                totalProblems > 0
                  ? 'bg-rose-500/20 border-rose-500/45 text-rose-200'
                  : wrState?.connected
                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                  : 'bg-white/5 border-white/10 text-white/50'
              }`}
            >
              {totalProblems} {totalProblems === 1 ? 'alarma' : 'alarmas'}
            </span>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
          {wrState?.configured === false ? (
            <div className="flex-1 flex items-center justify-center text-center text-[11px] text-white/60 bg-white/5 border border-white/10 rounded-xl px-3">
              Hacé clic para configurar usuario y contraseña de WilReader
            </div>
          ) : wrState?.lastError && topAlarms.length === 0 ? (
            <div className="flex-1 flex items-center gap-2 text-[11px] text-amber-200/85 bg-amber-500/10 border border-amber-400/25 rounded-xl px-2.5 py-2">
              <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-300" />
              <span className="line-clamp-2">{wrState.lastError}</span>
            </div>
          ) : (topAlarms.length === 0 || showCompactFavs) ? (
            <FavoriteTelemetryCard favorites={favorites} compact />
          ) : (
            topAlarms.map((a) => (
              <div
                key={a.alarmKey}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 min-w-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold text-white/90 truncate">
                    {a.streamName}
                  </div>
                  <div className="text-[10px] text-rose-200/85 truncate">
                    {a.reasons.join(' · ')}
                  </div>
                </div>
                <button
                  type="button"
                  data-no-expand="true"
                  onClick={(e) => handleDismiss(a.alarmKey, e)}
                  title="Omitir alarma"
                  className="p-1 rounded-lg bg-white/5 hover:bg-rose-500/25 text-white/50 hover:text-rose-200 shrink-0 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-4 overflow-y-auto no-scrollbar p-1">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl p-4">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
              totalProblems > 0
                ? 'bg-rose-500/20 border-rose-500/45 text-rose-200'
                : wrState?.connected
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-white/5 border-white/10 text-white/50'
            }`}
          >
            {totalProblems > 0 ? <AlertTriangle className="w-5 h-5" /> : <ShieldAlert className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">
                {totalProblems > 0
                  ? `${totalProblems} alarma(s) activa(s)`
                  : wrState?.connected
                  ? `Todo operativo (${totalStreams} señales)`
                  : 'WilReader'}
              </span>
              {wrState?.ccThreshold != null && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/5 border border-white/10 text-white/60">
                  Umbral CC: {wrState.ccThreshold}
                </span>
              )}
            </div>
            {wrState?.lastError && (
              <p className="text-xs text-amber-300 mt-0.5 truncate">{wrState.lastError}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {wrState?.dismissedCount > 0 && (
            <button
              type="button"
              onClick={handleRestore}
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white/80 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar ({wrState.dismissedCount})</span>
            </button>
          )}
          {wrState?.url && (
            <button
              type="button"
              onClick={() => window.electronAPI?.openExternalUrl?.(wrState.url)}
              title="Abrir WilReader en el navegador"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white/85 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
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

      {/* Collapsible Configuration */}
      {(showConfig || wrState?.configured === false) && (
        <form onSubmit={handleSave} className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="md:col-span-2">
              <label className="block text-[11px] text-white/55 mb-1">URL del servidor WilReader</label>
              <input
                type="text"
                value={config.url}
                onChange={(e) => setConfig((c) => ({ ...c, url: e.target.value }))}
                placeholder="http://172.20.2.23:5000"
                className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-white/55 mb-1">Usuario</label>
              <input
                type="text"
                value={config.username}
                onChange={(e) => setConfig((c) => ({ ...c, username: e.target.value }))}
                placeholder="usuario"
                className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-white/55 mb-1">Contraseña</label>
              <input
                type="password"
                value={config.password}
                onChange={(e) => setConfig((c) => ({ ...c, password: e.target.value }))}
                placeholder="••••••••"
                className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-xs text-white/75">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.soundEnabled}
                  onChange={(e) => setConfig((c) => ({ ...c, soundEnabled: e.target.checked }))}
                  className="accent-electric-indigo"
                />
                <span>Alerta sonora</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.notifyEnabled}
                  onChange={(e) => setConfig((c) => ({ ...c, notifyEnabled: e.target.checked }))}
                  className="accent-electric-indigo"
                />
                <span>Notificación de Windows</span>
              </label>
              <label className="flex items-center gap-2">
                <span>Intervalo (s):</span>
                <input
                  type="number"
                  min={3}
                  value={config.pollIntervalSec}
                  onChange={(e) => setConfig((c) => ({ ...c, pollIntervalSec: e.target.value }))}
                  className="w-16 bg-black/30 border border-white/10 rounded-lg px-2 py-1 text-xs text-white"
                />
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white/85 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <PlugZap className="w-3.5 h-3.5" />
                <span>{testing ? 'Probando...' : 'Probar'}</span>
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
                ? `Conexión exitosa · ${testResult.totalStreams} señales (${testResult.totalProblems} alarmas).`
                : `Error: ${testResult.error}`}
            </div>
          )}
        </form>
      )}

      {/* Favorite Channels Live Telemetry */}
      {favorites.length > 0 && (
        <div className="space-y-1.5 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-white/80">
            <Star className="w-3.5 h-3.5 text-amber-300 fill-amber-300" />
            <span>Señales Favoritas en vivo</span>
          </div>
          <FavoriteTelemetryCard favorites={favorites} />
        </div>
      )}

      {/* Tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-white/5 border border-white/10 rounded-xl gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('alarms')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
              activeTab === 'alarms' ? 'bg-rose-500/25 text-rose-100' : 'text-white/60 hover:text-white'
            }`}
          >
            Alarmas Activas ({totalProblems})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'history' ? 'bg-indigo-500/25 text-indigo-100' : 'text-white/60 hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Historial</span>
          </button>
        </div>

        {activeTab === 'alarms' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar señal, IRD..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-black/30 border border-white/10 text-xs text-white outline-none w-48"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilterType(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer ${
                    filterType === opt.id
                      ? 'bg-indigo-500/25 border-indigo-400/50 text-white'
                      : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'history' && (
          <div className="flex items-center gap-1.5">
            {[
              { id: 'hour', label: 'Última hora' },
              { id: 'today', label: 'Hoy' },
              { id: 'yesterday', label: 'Ayer' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setHistoryPeriod(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                  historyPeriod === p.id
                    ? 'bg-indigo-500/25 border-indigo-400/50 text-white'
                    : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Content */}
      {activeTab === 'alarms' ? (
        <div className="space-y-2">
          {filteredAlarms.length === 0 ? (
            <div className="bg-white/5 border border-white/10 rounded-2xl p-8 text-center text-xs text-white/55">
              No hay alarmas activas con el filtro actual.
            </div>
          ) : (
            filteredAlarms.map((a) => (
              <div
                key={a.alarmKey}
                className="bg-white/5 border border-white/10 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">{a.streamName}</span>
                    {a.irdIp && (
                      <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-white/60">
                        IRD {a.irdIp}
                      </span>
                    )}
                    {a.bitrate != null && (
                      <span className="text-[11px] font-mono text-white/55">
                        {a.bitrate} kbps
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {a.reasons.map((r) => (
                      <span
                        key={r}
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                          SEVERITY_BADGE[a.severity] || SEVERITY_BADGE.medium
                        }`}
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleServerAlarms(a.streamId)}
                    title="Desactivar alarmas de esta señal en el servidor WilReader"
                    className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-amber-500/20 border border-white/10 text-[11px] text-white/75 hover:text-amber-100 flex items-center gap-1 cursor-pointer"
                  >
                    <BellOff className="w-3.5 h-3.5" />
                    <span>Silenciar en servidor</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => handleDismiss(a.alarmKey, e)}
                    title="Omitir esta alarma localmente"
                    className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/20 border border-white/10 text-[11px] text-white/75 hover:text-rose-100 flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Omitir</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {loadingHistory ? (
            <div className="bg-white/5 border border-white/10 rounded-2xl p-8 text-center text-xs text-white/55">
              Cargando historial de WilReader...
            </div>
          ) : historyItems.length === 0 ? (
            <div className="bg-white/5 border border-white/10 rounded-2xl p-8 text-center text-xs text-white/55">
              Sin eventos en este período.
            </div>
          ) : (
            historyItems.map((h) => (
              <div
                key={h.id || `${h.stream_id}-${h.timestamp_start}`}
                className="bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">{h.stream_name || `Stream ${h.stream_id}`}</div>
                  <div className="text-rose-200/85 text-[11px] truncate">{h.reason}</div>
                </div>
                <div className="text-right font-mono text-[11px] text-white/55 shrink-0">
                  <div>{h.timestamp_start ? new Date(h.timestamp_start).toLocaleTimeString() : '--'}</div>
                  <div>{h.timestamp_end ? `Fin: ${new Date(h.timestamp_end).toLocaleTimeString()}` : 'En curso'}</div>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
