import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Cpu, MemoryStick, Wifi, Search, X, Lock, Skull, Zap, ArrowDown, ArrowUp, RefreshCw, Activity,
  Battery, BatteryCharging, Plug, HeartPulse, RotateCw, HardDrive, ExternalLink, AlertTriangle, Play, Square, Tv, RotateCcw, Mail
} from 'lucide-react';

function formatSpeed(bps) {
  const val = Number.isFinite(bps) && bps > 0 ? bps : 0;
  if (val < 1024) return `${Math.round(val)} B/s`;
  const kb = val / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB/s`;
  return `${(mb / 1024).toFixed(2)} GB/s`;
}

function formatMemory(bytes) {
  const val = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const mb = val / (1024 * 1024);
  if (mb < 1024) return `${Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function formatDiskSpace(bytes) {
  const val = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const gb = val / 1e9;
  if (gb >= 100) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(val / 1e6)} MB`;
}

function formatMinutes(totalMin) {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m`;
}

function getCpuColor(pct) {
  if (pct >= 80) return { text: 'text-rose-400', bar: 'bg-rose-500', glow: 'from-rose-500/20' };
  if (pct >= 50) return { text: 'text-amber-400', bar: 'bg-amber-400', glow: 'from-amber-500/20' };
  return { text: 'text-cyan-400', bar: 'bg-cyan-400', glow: 'from-cyan-500/20' };
}

function getRamColor(pct) {
  if (pct >= 85) return { text: 'text-rose-400', bar: 'bg-rose-500', glow: 'from-rose-500/20' };
  if (pct >= 65) return { text: 'text-amber-400', bar: 'bg-amber-400', glow: 'from-amber-500/20' };
  return { text: 'text-violet-400', bar: 'bg-violet-400', glow: 'from-violet-500/20' };
}

function getBatteryColor(m) {
  if (m.batteryCharging) return { text: 'text-emerald-400', bar: 'bg-emerald-400', glow: 'from-emerald-500/20' };
  if ((m.batteryPct ?? 100) <= 20) return { text: 'text-rose-400', bar: 'bg-rose-500', glow: 'from-rose-500/20' };
  if ((m.batteryPct ?? 100) <= 40) return { text: 'text-amber-400', bar: 'bg-amber-400', glow: 'from-amber-500/20' };
  return { text: 'text-emerald-400', bar: 'bg-emerald-400', glow: 'from-emerald-500/20' };
}

function getBatteryStatusInfo(m) {
  if (!m.batteryPresent) {
    return { status: 'Corriente alterna', autonomy: 'Sin batería interna detectada' };
  }
  if (m.batteryPluggedIn && m.batteryCharged) {
    return { status: 'Completamente cargada', autonomy: 'Conectada al cargador (100%)' };
  }
  if (m.batteryCharging) {
    const autonomy = m.batteryTimeRemainingMin > 0
      ? `Carga completa en ${formatMinutes(m.batteryTimeRemainingMin)}`
      : 'Cargando batería...';
    return { status: 'Cargando', autonomy };
  }
  if (m.batteryPluggedIn) {
    return { status: 'Conectada a corriente', autonomy: 'Carga en espera / optimizada' };
  }
  const autonomy = m.batteryTimeRemainingMin > 0
    ? `${formatMinutes(m.batteryTimeRemainingMin)} de autonomía`
    : 'Calculando autonomía...';
  return { status: 'En batería', autonomy };
}

function NetworkSparkline({ history }) {
  const width = 356;
  const height = 124;
  const padX = 6;
  const padY = 10;

  const points = useMemo(() => {
    const samples = history.length > 1 ? history : [{ downBps: 0, upBps: 0 }, { downBps: 0, upBps: 0 }];
    const maxVal = Math.max(
      1024,
      ...samples.map((s) => Math.max(s.downBps || 0, s.upBps || 0))
    );

    const toCoords = (key) =>
      samples.map((s, idx) => {
        const x = padX + (idx / Math.max(1, samples.length - 1)) * (width - padX * 2);
        const norm = Math.min(1, Math.max(0, (s[key] || 0) / maxVal));
        const y = height - padY - norm * (height - padY * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });

    const downPts = toCoords('downBps');
    const upPts = toCoords('upBps');
    const firstX = padX;
    const lastX = width - padX;
    const baseY = height - padY;
    const downArea = `M ${firstX},${baseY} L ${downPts.join(' L ')} L ${lastX},${baseY} Z`;

    return {
      maxVal,
      downLine: downPts.join(' '),
      upLine: upPts.join(' '),
      downArea,
    };
  }, [history]);

  return (
    <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-3">
      <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-white/40 mb-2">
        <span className="flex items-center gap-1.5">
          <Activity size={12} className="text-cyan-400" />
          Historial 60s
        </span>
        <span className="tabular-nums text-white/50">Pico: {formatSpeed(points.maxVal)}</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[124px] overflow-visible">
        <defs>
          <linearGradient id="downAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <line x1="6" y1={height / 2} x2={width - 6} y2={height / 2} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
        <path d={points.downArea} fill="url(#downAreaGrad)" />
        <polyline
          fill="none"
          stroke="#22d3ee"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={points.downLine}
        />
        <polyline
          fill="none"
          stroke="#34d399"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={points.upLine}
        />
      </svg>
    </div>
  );
}

function formatElapsed(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function PingPanel({
  pingState,
  targetInput,
  setTargetInput,
  pingError,
  onStart,
  onStop,
  onStopAll,
  onRemove,
  onSelect,
}) {
  const items = pingState?.items || [];
  const selected = items.find((i) => i.id === pingState?.selectedId) || items[0] || null;
  const hist = selected?.history || [];
  const hops = selected?.hops || [];
  const diagnosis = selected?.diagnosis;
  const maxMs = Math.max(50, ...hist.map((h) => (h.ok && typeof h.ms === 'number' ? h.ms : 0)));

  const diagStyle =
    diagnosis?.level === 'error'
      ? 'bg-rose-500/12 border-rose-400/30 text-rose-200'
      : diagnosis?.level === 'warn'
      ? 'bg-amber-500/12 border-amber-400/30 text-amber-200'
      : diagnosis?.level === 'ok'
      ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
      : 'bg-sky-500/12 border-sky-400/30 text-sky-200';

  return (
    <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
          <Activity size={12} className={pingState?.hasAnyAlert ? 'text-rose-400 animate-pulse' : 'text-emerald-400'} />
          Monitor de Ping &amp; Ruta
          {pingState?.hasAnyAlert && (
            <span className="px-1.5 py-0.5 rounded-full bg-rose-500/25 border border-rose-400/50 text-rose-200 text-[9px] font-bold">
              {pingState.alertCount} ALERTA
            </span>
          )}
        </span>
        {pingState?.activeCount > 1 && (
          <button
            onClick={onStopAll}
            className="text-[10px] font-bold text-rose-300 hover:text-rose-200 cursor-pointer"
          >
            Detener todos
          </button>
        )}
      </div>

      <div className="flex gap-1.5">
        <input
          type="text"
          value={targetInput}
          onChange={(e) => setTargetInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onStart(targetInput);
          }}
          placeholder="8.8.8.8 o google.com"
          className="flex-1 bg-black/35 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white font-mono outline-none"
        />
        <button
          onClick={() => onStart(targetInput)}
          className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-[11px] font-bold cursor-pointer shrink-0"
        >
          {items.length > 0 ? '+ Agregar' : 'Iniciar'}
        </button>
      </div>

      {pingError && <div className="text-[10px] text-rose-400 font-semibold">{pingError}</div>}

      {items.length > 0 && (
        <div className="space-y-1 max-h-32 overflow-y-auto custom-scrollbar pr-0.5">
          {items.map((item) => {
            const isSelected = selected?.id === item.id;
            const alertBorder = item.hasAlert
              ? 'bg-rose-500/22 border-rose-500/75 text-rose-100 shadow-[0_0_10px_rgba(244,63,94,0.25)]'
              : item.active
              ? 'bg-emerald-500/10 border-emerald-400/25 text-white'
              : 'bg-black/25 border-white/10 text-white/70';
            const selectedRing = isSelected
              ? item.hasAlert
                ? 'ring-1 ring-rose-300'
                : 'ring-1 ring-cyan-400/80'
              : '';

            return (
              <div
                key={item.id}
                onClick={() => onSelect(item.id)}
                className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl border text-[10px] cursor-pointer transition-all ${alertBorder} ${selectedRing}`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {item.hasAlert ? (
                    <AlertTriangle size={12} className="text-rose-400 shrink-0 animate-pulse" />
                  ) : (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        item.active ? 'bg-emerald-400 animate-pulse' : 'bg-white/25'
                      }`}
                    />
                  )}
                  <span className="font-mono font-bold truncate">{item.target}</span>
                  {item.hasAlert && item.alertReason && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/35 text-rose-100 text-[9px] font-bold shrink-0">
                      {item.alertReason}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                  <span
                    className={`font-bold ${
                      item.hasAlert
                        ? 'text-rose-200'
                        : item.lastMs !== null && item.lastMs > 120
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                    }`}
                  >
                    {item.lastMs !== null ? `${item.lastMs}ms` : item.sent > 0 ? 'ERR' : '--'}
                  </span>
                  {item.active ? (
                    <button
                      title="Detener"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStop(item.id);
                      }}
                      className="p-1 rounded-md bg-white/10 hover:bg-rose-500/35 text-white/80 cursor-pointer"
                    >
                      <Square size={9} />
                    </button>
                  ) : (
                    <button
                      title="Reanudar"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStart(item.target);
                      }}
                      className="p-1 rounded-md bg-white/10 hover:bg-emerald-500/35 text-white/80 cursor-pointer"
                    >
                      <Play size={9} />
                    </button>
                  )}
                  <button
                    title="Quitar"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(item.id);
                    }}
                    className="p-1 rounded-md bg-white/5 hover:bg-rose-500/40 text-white/60 hover:text-white cursor-pointer"
                  >
                    <X size={10} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selected && (
        <div className="space-y-2 pt-1 border-t border-white/10">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-mono font-bold text-cyan-300 truncate">
              {selected.target}
              {selected.isHostname && (
                <span className={selected.dnsError ? 'text-rose-300' : 'text-white/60'}>
                  {' '}→ {selected.dnsError ? 'Error DNS' : selected.resolvedIp || 'Resolviendo...'}
                </span>
              )}
            </span>
            {selected.active && (
              <span className="font-mono text-emerald-300 tabular-nums shrink-0">
                ⏱ {formatElapsed(selected.elapsedSec)}
              </span>
            )}
          </div>

          {hist.length > 0 && (
            <div className="h-12 w-full bg-black/30 border border-white/5 rounded-xl p-1.5 flex items-end gap-[2px]">
              {hist.map((item, idx) => {
                const pct = item.ok ? Math.max(10, Math.min(100, Math.round((item.ms / maxMs) * 100))) : 100;
                const colorClass = !item.ok
                  ? 'bg-rose-500/80'
                  : item.ms > 120
                  ? 'bg-amber-400'
                  : 'bg-emerald-400';
                return (
                  <div
                    key={`${item.ts}-${idx}`}
                    title={item.ok ? `${item.ms} ms` : 'Perdido (Timeout)'}
                    style={{ height: `${pct}%` }}
                    className={`flex-1 rounded-t-sm transition-all ${colorClass}`}
                  />
                );
              })}
            </div>
          )}

          {(selected.sent > 0 || selected.active) && (
            <div className="grid grid-cols-3 gap-1.5 text-[10px] tabular-nums">
              <div className="bg-black/25 rounded-lg px-2 py-1">
                <div className="text-white/40">Últ / Prom</div>
                <div className="font-bold text-white">
                  {selected.lastMs !== null ? `${selected.lastMs}ms` : 'ERR'} / {selected.avgMs !== null ? `${selected.avgMs}ms` : '--'}
                </div>
              </div>
              <div className="bg-black/25 rounded-lg px-2 py-1">
                <div className="text-white/40">Mín / Máx / Jit</div>
                <div className="font-bold text-cyan-300">
                  {selected.minMs ?? '--'}/{selected.maxMs ?? '--'}/{selected.jitterMs ?? 0}ms
                </div>
              </div>
              <div className="bg-black/25 rounded-lg px-2 py-1">
                <div className="text-white/40">Env / Perd</div>
                <div className={`font-bold ${selected.lost > 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                  {selected.sent} / {selected.lost} ({selected.lossPct}%)
                </div>
              </div>
            </div>
          )}

          {diagnosis && (selected.active || selected.sent > 0 || selected.dnsError) && (
            <div className={`border rounded-xl px-2.5 py-2 text-[10px] space-y-0.5 ${diagStyle}`}>
              <div className="font-bold tracking-wide">{diagnosis.title}</div>
              <div className="text-white/80 leading-snug">{diagnosis.detail}</div>
            </div>
          )}

          {(hops.length > 0 || selected.traceStatus === 'discovering') && (
            <div className="bg-black/25 border border-white/5 rounded-xl p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-bold uppercase tracking-wider text-white/50">
                  Traceroute (Saltos)
                </span>
                <span className="font-mono text-white/40">
                  {selected.traceStatus === 'discovering' ? 'Trazando ruta...' : `${hops.length} saltos`}
                </span>
              </div>

              <div className="max-h-32 overflow-y-auto custom-scrollbar space-y-1 pr-0.5">
                <div className="grid grid-cols-[24px_1fr_76px_46px] gap-1 text-[9px] uppercase tracking-wider text-white/35 px-1">
                  <span>#</span>
                  <span>IP</span>
                  <span className="text-right">Últ / Prom</span>
                  <span className="text-right">Pérd</span>
                </div>
                {hops.map((h) => {
                  const isDest = Boolean(selected.resolvedIp && h.ip === selected.resolvedIp);
                  return (
                    <div
                      key={h.hop}
                      className={`grid grid-cols-[24px_1fr_76px_46px] gap-1 items-center text-[10px] font-mono tabular-nums px-1 py-0.5 rounded ${
                        isDest ? 'bg-emerald-500/10' : 'bg-white/[0.02]'
                      }`}
                    >
                      <span className="text-white/45">{h.hop}</span>
                      {h.silent ? (
                        <span className="text-white/35 italic col-span-3">* Sin respuesta</span>
                      ) : (
                        <>
                          <span className={`truncate ${isDest ? 'text-emerald-300 font-bold' : 'text-white/85'}`}>
                            {h.ip}
                          </span>
                          <span className="text-right text-white/80">
                            <span className={h.lastMs === null && h.sent > 0 ? 'text-rose-400' : ''}>
                              {h.lastMs !== null ? `${h.lastMs}ms` : h.sent > 0 ? 'ERR' : '--'}
                            </span>
                            <span className="text-white/40">/{h.avgMs !== null ? `${h.avgMs}` : '--'}</span>
                          </span>
                          <span
                            className={`text-right font-bold ${
                              h.lossPct >= 10
                                ? 'text-rose-300'
                                : h.lossPct > 0
                                ? 'text-amber-300'
                                : 'text-emerald-300'
                            }`}
                          >
                            {h.lossPct}%
                          </span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const MonitorPopover = () => {
  const [tab, setTab] = useState('cpu');
  const [pingState, setPingState] = useState(null);
  const [pingTarget, setPingTarget] = useState('8.8.8.8');
  const [pingError, setPingError] = useState('');
  const [zabbixState, setZabbixState] = useState(null);
  const [zabbixRefreshing, setZabbixRefreshing] = useState(false);
  const [controlOttState, setControlOttState] = useState(null);
  const [ottRefreshing, setOttRefreshing] = useState(false);
  const [gmailState, setGmailState] = useState(null);
  const [gmailRefreshing, setGmailRefreshing] = useState(false);
  const [wifiStatus, setWifiStatus] = useState(null);
  const [wifiNetworks, setWifiNetworks] = useState([]);
  const [wifiOpen, setWifiOpen] = useState(false);
  const [wifiScanning, setWifiScanning] = useState(false);
  const [wifiConnectingSsid, setWifiConnectingSsid] = useState('');
  const [wifiPromptSsid, setWifiPromptSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiMessage, setWifiMessage] = useState('');
  const [metrics, setMetrics] = useState({
    downBps: 0,
    upBps: 0,
    totalDownBytes: 0,
    totalUpBytes: 0,
    iface: 'en0',
    cpuPct: 0,
    ramPct: 0,
    ramUsedBytes: 0,
    ramTotalBytes: 16 * 1024 * 1024 * 1024,
    batteryPresent: true,
    batteryPct: 100,
    batteryCharging: false,
    batteryPluggedIn: false,
    batteryCharged: false,
    batteryTimeRemainingMin: -1,
    batteryCycleCount: 0,
    batteryHealthPct: 100,
    batteryAdapterName: '',
    batteryAdapterWatts: 0,
    diskTotalBytes: 0,
    diskUsedBytes: 0,
    diskFreeBytes: 0,
    diskPct: 0,
  });
  const [history, setHistory] = useState([]);
  const [processes, setProcesses] = useState([]);
  const [search, setSearch] = useState('');
  const [confirmForcePid, setConfirmForcePid] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadProcesses = useCallback(async (targetTab) => {
    if (!window.electronAPI || (targetTab !== 'cpu' && targetTab !== 'ram')) return;
    setIsRefreshing(true);
    try {
      const res = await window.electronAPI.getProcesses({ sortBy: targetTab, limit: 25 });
      if (res?.ok) {
        setProcesses(res.processes || []);
      }
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!window.electronAPI) return;

    window.electronAPI.getSystemMetrics().then((res) => {
      if (res?.latest) setMetrics(res.latest);
      if (res?.history) setHistory(res.history);
    });

    const offMetrics = window.electronAPI.onMetricsUpdate((payload) => {
      if (payload?.latest) setMetrics(payload.latest);
      if (payload?.history) setHistory(payload.history);
    });

    const offTab = window.electronAPI.onPopoverTab((nextTab) => {
      if (['cpu', 'ram', 'net', 'battery', 'zabbix', 'tv', 'gmail'].includes(nextTab)) {
        setTab(nextTab);
        setConfirmForcePid(null);
        setFeedback(null);
      }
    });

    window.electronAPI.getPingState?.().then((p) => {
      if (p) {
        setPingState(p);
        if (p.target) setPingTarget(p.target);
      }
    });
    const offPing = window.electronAPI.onPingUpdate?.((p) => {
      if (p) setPingState(p);
    });
    window.electronAPI.getZabbixState?.().then((z) => {
      if (z) setZabbixState(z);
    });
    const offZabbix = window.electronAPI.onZabbixUpdate?.((z) => {
      if (z) setZabbixState(z);
    });
    window.electronAPI.getControlOttState?.().then((ott) => {
      if (ott) setControlOttState(ott);
    });
    const offOtt = window.electronAPI.onControlOttUpdate?.((ott) => {
      if (ott) setControlOttState(ott);
    });
    window.electronAPI.getWifiStatus?.().then((ws) => {
      if (ws) setWifiStatus(ws);
    });
    window.electronAPI.getGmailState?.().then((g) => {
      if (g) setGmailState(g);
    });
    const offGmail = window.electronAPI.onGmailUpdate?.((g) => {
      if (g) setGmailState(g);
    });

    return () => {
      offMetrics();
      offTab();
      offPing?.();
      offZabbix?.();
      offOtt?.();
      offGmail?.();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && window.electronAPI) {
        window.electronAPI.hidePopover();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (tab !== 'cpu' && tab !== 'ram') return;
    loadProcesses(tab);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadProcesses(tab);
      }
    }, 1500);
    return () => clearInterval(interval);
  }, [tab, loadProcesses]);

  useEffect(() => {
    if (!confirmForcePid) return;
    const t = setTimeout(() => setConfirmForcePid(null), 2500);
    return () => clearTimeout(t);
  }, [confirmForcePid]);

  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 2800);
    return () => clearTimeout(t);
  }, [feedback]);

  const handleKill = async (proc, signal) => {
    if (!window.electronAPI || proc.protected) return;
    if (signal === 'SIGKILL' && confirmForcePid !== proc.pid) {
      setConfirmForcePid(proc.pid);
      return;
    }

    setConfirmForcePid(null);
    const res = await window.electronAPI.killProcess({ pid: proc.pid, signal });
    if (res?.ok) {
      setFeedback({ type: 'ok', text: `${proc.name} cerrado (${signal === 'SIGKILL' ? 'Forzado' : 'SIGTERM'})` });
      loadProcesses(tab);
    } else {
      setFeedback({ type: 'err', text: res?.error || 'No se pudo terminar el proceso' });
    }
  };

  const handleTrimProcess = async (proc) => {
    const res = await window.electronAPI?.trimProcessRam?.({ pid: proc.pid, name: proc.name });
    if (res?.ok) {
      setFeedback({ type: 'ok', text: `Memoria inactiva de ${proc.name} (#${proc.pid}) enviada a memoria virtual.` });
      setTimeout(() => loadProcesses(tab), 400);
    } else {
      setFeedback({ type: 'err', text: res?.error || 'No se pudo enviar a memoria virtual' });
    }
  };

  const filteredProcesses = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return processes;
    return processes.filter(
      (p) => p.name.toLowerCase().includes(q) || String(p.pid).includes(q)
    );
  }, [processes, search]);

  const cpuTheme = getCpuColor(metrics.cpuPct || 0);
  const ramTheme = getRamColor(metrics.ramPct || 0);
  const batTheme = getBatteryColor(metrics);
  const batInfo = getBatteryStatusInfo(metrics);
  const topGlow =
    tab === 'cpu'
      ? cpuTheme.glow
      : tab === 'ram'
      ? ramTheme.glow
      : tab === 'battery'
      ? batTheme.glow
      : 'from-cyan-500/20';

  return (
    <div className="w-screen h-screen p-1.5 select-none overflow-hidden">
      <div className="relative w-full h-full bg-[#090c14]/95 border border-white/15 rounded-2xl shadow-2xl backdrop-blur-2xl flex flex-col overflow-hidden text-white">
        <div className={`pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b ${topGlow} to-transparent`} />

        {/* Header + Segmented Tabs */}
        <div className="relative z-10 px-3 pt-3 pb-2.5 border-b border-white/10 flex items-center gap-1.5">
          <div className="flex-1 grid grid-cols-5 gap-1 p-1 bg-white/[0.04] border border-white/10 rounded-xl">
            <button
              onClick={() => setTab('cpu')}
              className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10.5px] font-bold transition-all ${
                tab === 'cpu'
                  ? 'bg-white/12 text-white shadow-sm'
                  : 'text-white/50 hover:text-white/80'
              }`}
            >
              <Cpu size={12} className={tab === 'cpu' ? cpuTheme.text : ''} />
              <span>CPU</span>
              <span className={`tabular-nums text-[9.5px] ${cpuTheme.text}`}>
                {Math.round(metrics.cpuPct || 0)}%
              </span>
            </button>

            <button
              onClick={() => setTab('ram')}
              className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10.5px] font-bold transition-all ${
                tab === 'ram'
                  ? 'bg-white/12 text-white shadow-sm'
                  : 'text-white/50 hover:text-white/80'
              }`}
            >
              <MemoryStick size={12} className={tab === 'ram' ? ramTheme.text : ''} />
              <span>RAM</span>
              <span className={`tabular-nums text-[9.5px] ${ramTheme.text}`}>
                {Math.round(metrics.ramPct || 0)}%
              </span>
            </button>

            <button
              onClick={() => setTab('net')}
              className={`relative flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10.5px] font-bold transition-all ${
                tab === 'net'
                  ? 'bg-white/12 text-white shadow-sm'
                  : pingState?.hasAnyAlert
                  ? 'text-rose-300 hover:text-rose-200'
                  : 'text-white/50 hover:text-white/80'
              }`}
            >
              <Wifi size={12} className={pingState?.hasAnyAlert ? 'text-rose-400 animate-pulse' : tab === 'net' ? 'text-cyan-400' : ''} />
              <span>Red</span>
              {pingState?.hasAnyAlert && (
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
              )}
            </button>

            <button
              onClick={() => setTab('battery')}
              className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10.5px] font-bold transition-all ${
                tab === 'battery'
                  ? 'bg-white/12 text-white shadow-sm'
                  : 'text-white/50 hover:text-white/80'
              }`}
            >
              {metrics.batteryCharging ? (
                <BatteryCharging size={12} className={tab === 'battery' ? batTheme.text : 'text-emerald-400/70'} />
              ) : (
                <Battery size={12} className={tab === 'battery' ? batTheme.text : ''} />
              )}
              <span className={`tabular-nums text-[9.5px] ${tab === 'battery' ? batTheme.text : ''}`}>
                {metrics.batteryPct ?? 100}%
              </span>
            </button>

            <button
              onClick={() => setTab('zabbix')}
              className={`relative flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10.5px] font-bold transition-all ${
                tab === 'zabbix'
                  ? 'bg-white/12 text-white shadow-sm'
                  : zabbixState?.hasAlert
                  ? 'text-rose-300 hover:text-rose-200'
                  : 'text-white/50 hover:text-white/80'
              }`}
            >
              <AlertTriangle size={12} className={zabbixState?.hasAlert ? 'text-rose-400 animate-pulse' : tab === 'zabbix' ? 'text-emerald-400' : ''} />
              <span>ZBX</span>
              {zabbixState?.hasAlert && (
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
              )}
            </button>

            <button
              onClick={() => setTab('tv')}
              className={`relative flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10.5px] font-bold transition-all ${
                tab === 'tv'
                  ? 'bg-white/12 text-white shadow-sm'
                  : controlOttState?.hasAlert
                  ? 'text-rose-300 hover:text-rose-200'
                  : 'text-white/50 hover:text-white/80'
              }`}
            >
              <Tv size={12} className={controlOttState?.hasAlert ? 'text-rose-400 animate-pulse' : tab === 'tv' ? 'text-emerald-400' : ''} />
              <span>TV</span>
              {controlOttState?.hasAlert && (
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
              )}
            </button>

            <button
              onClick={() => setTab('gmail')}
              className={`relative flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10.5px] font-bold transition-all ${
                tab === 'gmail'
                  ? 'bg-white/12 text-white shadow-sm'
                  : gmailState?.hasAlert
                  ? 'text-rose-300 hover:text-rose-200'
                  : 'text-white/50 hover:text-white/80'
              }`}
            >
              <Mail size={12} className={gmailState?.hasAlert ? 'text-rose-400 animate-pulse' : tab === 'gmail' ? 'text-cyan-400' : ''} />
              <span>Mail</span>
              {gmailState?.hasAlert && (
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
              )}
            </button>
          </div>

          <button
            onClick={() => window.electronAPI?.hidePopover()}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-white/50 hover:text-white transition-colors"
            title="Cerrar (Esc)"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        {tab === 'net' ? (
          <div className="relative z-10 flex-1 p-3.5 flex flex-col gap-3 overflow-y-auto custom-scrollbar">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white/[0.04] border border-cyan-500/20 rounded-2xl p-3">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-cyan-400/80 mb-1">
                  <ArrowDown size={12} />
                  Descarga
                </div>
                <div className="text-xl font-black tabular-nums text-cyan-300">
                  {formatSpeed(metrics.downBps)}
                </div>
                <div className="text-[10px] text-white/40 mt-1 tabular-nums">
                  Sesión: {formatMemory(metrics.totalDownBytes)}
                </div>
              </div>

              <div className="bg-white/[0.04] border border-emerald-500/20 rounded-2xl p-3">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400/80 mb-1">
                  <ArrowUp size={12} />
                  Subida
                </div>
                <div className="text-xl font-black tabular-nums text-emerald-300">
                  {formatSpeed(metrics.upBps)}
                </div>
                <div className="text-[10px] text-white/40 mt-1 tabular-nums">
                  Sesión: {formatMemory(metrics.totalUpBytes)}
                </div>
              </div>
            </div>

            <NetworkSparkline history={history} />

            <PingPanel
              pingState={pingState}
              targetInput={pingTarget}
              setTargetInput={setPingTarget}
              pingError={pingError}
              onStart={async (targetVal) => {
                setPingError('');
                const res = await window.electronAPI?.startPing?.(targetVal ?? pingTarget);
                if (res && !res.ok) setPingError(res.error || 'Error al iniciar ping.');
                else if (res?.state) setPingState(res.state);
              }}
              onStop={async (id) => {
                const res = await window.electronAPI?.stopPing?.(id);
                if (res?.state) setPingState(res.state);
              }}
              onStopAll={async () => {
                const res = await window.electronAPI?.stopAllPings?.();
                if (res?.state) setPingState(res.state);
              }}
              onRemove={async (id) => {
                const res = await window.electronAPI?.removePing?.(id);
                if (res?.state) setPingState(res.state);
              }}
              onSelect={async (id) => {
                const res = await window.electronAPI?.selectPing?.(id);
                if (res?.state) setPingState(res.state);
              }}
            />

            <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Wifi size={14} className={wifiStatus?.connected ? 'text-cyan-400 shrink-0' : 'text-white/40 shrink-0'} />
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-white/50">Wi-Fi</div>
                    <div className="text-xs font-bold text-white truncate">
                      {wifiStatus?.connected
                        ? `${wifiStatus.ssid} (${wifiStatus.signalPct}%)`
                        : wifiStatus?.available === false
                        ? 'Sin adaptador Wi-Fi'
                        : 'Desconectado'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {wifiStatus?.connected && (
                    <button
                      onClick={async () => {
                        setWifiMessage('');
                        const res = await window.electronAPI?.disconnectWifi?.();
                        if (res?.status) setWifiStatus(res.status);
                        setWifiNetworks((prev) => prev.map((n) => ({ ...n, connected: false })));
                      }}
                      className="px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-[10px] font-bold text-rose-200 cursor-pointer"
                    >
                      Desconectar
                    </button>
                  )}
                  <button
                    onClick={async () => {
                      const nextOpen = !wifiOpen;
                      setWifiOpen(nextOpen);
                      if (nextOpen || wifiNetworks.length === 0) {
                        setWifiScanning(true);
                        setWifiMessage('');
                        try {
                          const res = await window.electronAPI?.scanWifiNetworks?.();
                          if (res?.status) setWifiStatus(res.status);
                          if (Array.isArray(res?.networks)) setWifiNetworks(res.networks);
                          if (res && !res.ok && res.error) setWifiMessage(res.error);
                        } finally {
                          setWifiScanning(false);
                        }
                      }
                    }}
                    className="px-2 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/35 text-[10px] font-bold text-cyan-200 cursor-pointer"
                  >
                    {wifiOpen ? 'Ocultar' : 'Configurar Wi-Fi'}
                  </button>
                  <button
                    onClick={() => window.electronAPI?.openWindowsWifiSettings?.()}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-white/75 hover:text-white cursor-pointer"
                    title="Abrir Configuración de Wi-Fi de Windows"
                  >
                    <ExternalLink size={12} />
                  </button>
                </div>
              </div>

              {wifiOpen && (
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-white/50">
                      Redes disponibles ({wifiNetworks.length})
                    </span>
                    <button
                      onClick={async () => {
                        setWifiScanning(true);
                        setWifiMessage('');
                        try {
                          const res = await window.electronAPI?.scanWifiNetworks?.();
                          if (res?.status) setWifiStatus(res.status);
                          if (Array.isArray(res?.networks)) setWifiNetworks(res.networks);
                          if (res && !res.ok && res.error) setWifiMessage(res.error);
                        } finally {
                          setWifiScanning(false);
                        }
                      }}
                      disabled={wifiScanning}
                      className="flex items-center gap-1 text-[10px] font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw size={11} className={wifiScanning ? 'animate-spin' : ''} />
                      <span>{wifiScanning ? 'Buscando...' : 'Escanear'}</span>
                    </button>
                  </div>

                  {wifiMessage && (
                    <div className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-400/25 rounded-lg px-2 py-1">
                      {wifiMessage}
                    </div>
                  )}

                  <div className="max-h-40 overflow-y-auto custom-scrollbar space-y-1">
                    {wifiNetworks.map((net) => (
                      <div key={net.ssid} className="bg-white/[0.03] border border-white/10 rounded-xl p-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-1.5">
                            {net.secured && <Lock size={11} className="text-white/50 shrink-0" />}
                            <span className="text-[11px] font-semibold text-white truncate">{net.ssid}</span>
                            {net.connected && (
                              <span className="px-1.5 py-0.2 rounded bg-emerald-500/25 text-emerald-300 text-[9px] font-bold">
                                Conectada
                              </span>
                            )}
                            {!net.connected && net.saved && (
                              <span className="px-1.5 py-0.2 rounded bg-white/10 text-white/60 text-[9px] font-semibold">
                                Guardada
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] font-mono text-white/60">{net.signalPct}%</span>
                            {!net.connected && (
                              <button
                                onClick={async () => {
                                  setWifiMessage('');
                                  if (!net.saved && net.secured) {
                                    setWifiPromptSsid(wifiPromptSsid === net.ssid ? '' : net.ssid);
                                    setWifiPassword('');
                                    return;
                                  }
                                  setWifiConnectingSsid(net.ssid);
                                  try {
                                    const res = await window.electronAPI?.connectWifi?.({
                                      ssid: net.ssid,
                                      isOpen: !net.secured,
                                    });
                                    if (res?.ok) {
                                      if (res.status) setWifiStatus(res.status);
                                      const scanRes = await window.electronAPI?.scanWifiNetworks?.();
                                      if (Array.isArray(scanRes?.networks)) setWifiNetworks(scanRes.networks);
                                    } else {
                                      setWifiMessage(res?.error || 'Error al conectar');
                                    }
                                  } finally {
                                    setWifiConnectingSsid('');
                                  }
                                }}
                                disabled={wifiConnectingSsid === net.ssid}
                                className="px-2 py-0.5 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/35 text-cyan-200 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                {wifiConnectingSsid === net.ssid ? '...' : 'Conectar'}
                              </button>
                            )}
                          </div>
                        </div>

                        {wifiPromptSsid === net.ssid && (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              setWifiConnectingSsid(net.ssid);
                              setWifiMessage('');
                              try {
                                const res = await window.electronAPI?.connectWifi?.({
                                  ssid: net.ssid,
                                  password: wifiPassword,
                                  isOpen: false,
                                });
                                if (res?.ok) {
                                  setWifiPromptSsid('');
                                  setWifiPassword('');
                                  if (res.status) setWifiStatus(res.status);
                                  const scanRes = await window.electronAPI?.scanWifiNetworks?.();
                                  if (Array.isArray(scanRes?.networks)) setWifiNetworks(scanRes.networks);
                                } else {
                                  setWifiMessage(res?.error || 'Error al conectar');
                                }
                              } finally {
                                setWifiConnectingSsid('');
                              }
                            }}
                            className="flex items-center gap-1.5 pt-1"
                          >
                            <input
                              type="password"
                              value={wifiPassword}
                              onChange={(e) => setWifiPassword(e.target.value)}
                              placeholder="Contraseña Wi-Fi"
                              className="flex-1 bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-[11px] text-white outline-none"
                              autoFocus
                            />
                            <button
                              type="submit"
                              disabled={wifiConnectingSsid === net.ssid || !wifiPassword}
                              className="px-2.5 py-1 rounded-lg bg-emerald-500 text-black text-[10px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              Unirse
                            </button>
                          </form>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-auto bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2 flex items-center justify-between text-[11px]">
              <span className="text-white/50">Interfaz activa</span>
              <span className="font-mono font-bold text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded-md">
                {metrics.iface || 'en0'}
              </span>
            </div>
          </div>
        ) : tab === 'battery' ? (
          <div className="relative z-10 flex-1 p-3.5 flex flex-col gap-3 overflow-y-auto custom-scrollbar">
            {/* Hero Battery Card */}
            <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10 text-[10px] font-bold uppercase tracking-wider text-white/80">
                  {metrics.batteryCharging ? (
                    <Zap size={11} className="text-emerald-400" />
                  ) : metrics.batteryPluggedIn ? (
                    <Plug size={11} className="text-cyan-400" />
                  ) : (
                    <Battery size={11} className={batTheme.text} />
                  )}
                  {batInfo.status}
                </span>
                <span className={`text-3xl font-black tabular-nums ${batTheme.text}`}>
                  {metrics.batteryPct ?? 100}%
                </span>
              </div>

              <div className="h-2.5 w-full bg-white/10 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${batTheme.bar}`}
                  style={{ width: `${Math.min(100, Math.max(3, metrics.batteryPct ?? 100))}%` }}
                />
              </div>

              <div className="text-xs font-semibold text-white/75">
                {batInfo.autonomy}
              </div>
            </div>

            {/* Stats grid */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-3">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/45 mb-1">
                  <HeartPulse size={12} className="text-rose-400" />
                  Salud
                </div>
                <div className="text-lg font-black tabular-nums text-white">
                  {metrics.batteryHealthPct || 100}%
                </div>
                <div className="text-[10px] text-white/35 mt-0.5">Capacidad máxima</div>
              </div>

              <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-3">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/45 mb-1">
                  <RotateCw size={12} className="text-cyan-400" />
                  Ciclos
                </div>
                <div className="text-lg font-black tabular-nums text-white">
                  {metrics.batteryCycleCount ?? 0}
                </div>
                <div className="text-[10px] text-white/35 mt-0.5">Ciclos de carga</div>
              </div>
            </div>

            <div className="bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2 flex items-center justify-between text-[11px]">
              <span className="text-white/50">Fuente de energía</span>
              <span className="font-semibold text-emerald-300 truncate max-w-[210px]">
                {metrics.batteryPluggedIn
                  ? metrics.batteryAdapterName || `${metrics.batteryAdapterWatts || 65}W AC`
                  : 'Batería interna'}
              </span>
            </div>

            {/* Disk Usage Card */}
            <div
              className="mt-auto w-full text-left bg-white/[0.04] border border-white/10 rounded-2xl p-3 space-y-2"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 font-bold text-white/80">
                  <HardDrive size={13} className="text-cyan-400" />
                  Disco Local (C:)
                </span>
                <span className="flex items-center gap-1.5 tabular-nums font-bold text-cyan-300">
                  {Math.round(metrics.diskPct || 0)}%
                </span>
              </div>

              <div className="h-2 w-full bg-white/10 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    (metrics.diskPct || 0) >= 85
                      ? 'bg-rose-500'
                      : (metrics.diskPct || 0) >= 70
                      ? 'bg-amber-400'
                      : 'bg-cyan-400'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(3, metrics.diskPct || 0))}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[10px] text-white/45 tabular-nums">
                <span>
                  {formatDiskSpace(metrics.diskUsedBytes)} / {formatDiskSpace(metrics.diskTotalBytes)} usados
                </span>
                <span className="text-cyan-300/75 font-semibold">
                  {formatDiskSpace(metrics.diskFreeBytes)} libres
                </span>
              </div>
            </div>
          </div>
        ) : tab === 'zabbix' ? (
          <div className="relative z-10 flex-1 p-3.5 flex flex-col gap-3 overflow-y-auto custom-scrollbar">
            <div className={`border rounded-2xl p-3.5 flex items-center justify-between ${
              zabbixState?.hasAlert
                ? 'bg-rose-500/15 border-rose-500/50'
                : zabbixState?.lastError
                ? 'bg-amber-500/12 border-amber-400/35'
                : 'bg-white/[0.04] border-white/10'
            }`}>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-white/55">
                  Monitoreo Zabbix
                </div>
                <div className={`text-sm font-black mt-0.5 ${
                  zabbixState?.hasAlert
                    ? 'text-rose-200'
                    : zabbixState?.connected
                    ? 'text-emerald-300'
                    : 'text-white/70'
                }`}>
                  {!zabbixState?.configured
                    ? 'Sin configurar'
                    : !zabbixState?.enabled
                    ? 'Desactivado'
                    : zabbixState.hasAlert
                    ? `${zabbixState.totalProblems} Alarma(s) activa(s)`
                    : zabbixState.lastError
                    ? 'Error de conexión'
                    : 'Todo operativo (0 alarmas)'}
                </div>
                {zabbixState?.lastError && (
                  <div className="text-[10px] text-amber-200/80 mt-0.5">{zabbixState.lastError}</div>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {zabbixState?.dismissedCount > 0 && (
                  <button
                    onClick={async () => {
                      const next = await window.electronAPI?.restoreZabbixProblems?.();
                      if (next) setZabbixState(next);
                    }}
                    className="px-2 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-[10px] font-bold text-white/80 flex items-center gap-1 cursor-pointer"
                    title="Restaurar alarmas quitadas"
                  >
                    <RotateCcw size={11} />
                    <span>Restaurar ({zabbixState.dismissedCount})</span>
                  </button>
                )}
                <button
                  onClick={async () => {
                    setZabbixRefreshing(true);
                    try {
                      const next = await window.electronAPI?.refreshZabbix?.();
                      if (next) setZabbixState(next);
                    } finally {
                      setZabbixRefreshing(false);
                    }
                  }}
                  disabled={zabbixRefreshing}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white/80 cursor-pointer disabled:opacity-50"
                  title="Actualizar Zabbix"
                >
                  <RefreshCw size={14} className={zabbixRefreshing ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            {!zabbixState?.configured && (
              <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3 text-[11px] text-white/60 leading-relaxed">
                Configurá la URL/IP, usuario y contraseña de Zabbix desde <strong className="text-white">Ajustes → Barra Flotante → Integración Zabbix</strong>.
              </div>
            )}

            {zabbixState?.problems?.length > 0 && (
              <div className="space-y-1.5">
                {zabbixState.problems.map((p) => {
                  const sevColor =
                    p.severity >= 4
                      ? 'bg-rose-500/20 border-rose-500/60 text-rose-100'
                      : p.severity === 3
                      ? 'bg-orange-500/20 border-orange-400/50 text-orange-100'
                      : p.severity === 2
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-100'
                      : 'bg-sky-500/15 border-sky-400/30 text-sky-100';
                  return (
                    <div key={p.eventid} className={`border rounded-xl p-2.5 space-y-1 ${sevColor}`}>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-black/30">
                          {p.severityLabel}
                        </span>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono text-white/75 truncate">{p.host || 'Host'}</span>
                          <button
                            onClick={async () => {
                              const next = await window.electronAPI?.dismissZabbixProblem?.(p.eventid);
                              if (next) setZabbixState(next);
                            }}
                            className="p-1 rounded-lg bg-black/30 hover:bg-black/50 text-white/70 hover:text-white cursor-pointer shrink-0"
                            title="Quitar alarma"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      </div>
                      <div className="text-[11px] font-semibold leading-snug">{p.name}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : tab === 'tv' ? (
          <div className="relative z-10 flex-1 p-3.5 flex flex-col gap-3 overflow-y-auto custom-scrollbar">
            <div className={`border rounded-2xl p-3.5 flex items-center justify-between ${
              controlOttState?.hasAlert
                ? 'bg-rose-500/15 border-rose-500/50'
                : controlOttState?.lastError
                ? 'bg-amber-500/12 border-amber-400/35'
                : 'bg-white/[0.04] border-white/10'
            }`}>
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-white/55">
                  Control_OTT · Fallas Activas
                </div>
                <div className={`text-sm font-black mt-0.5 ${
                  controlOttState?.hasAlert
                    ? 'text-rose-200'
                    : controlOttState?.connected
                    ? 'text-emerald-300'
                    : 'text-white/70'
                }`}>
                  {controlOttState?.enabled === false
                    ? 'Desactivado'
                    : controlOttState?.hasAlert
                    ? `${controlOttState.totalProblems} Falla(s) activa(s)`
                    : controlOttState?.lastError
                    ? 'Error de conexión'
                    : `Todo operativo (${controlOttState?.totalChannels || 0} señales)`}
                </div>
                {controlOttState?.lastError && (
                  <div className="text-[10px] text-amber-200/80 mt-0.5">{controlOttState.lastError}</div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {controlOttState?.dismissedCount > 0 && (
                  <button
                    onClick={async () => {
                      const next = await window.electronAPI?.restoreControlOttProblems?.();
                      if (next) setControlOttState(next);
                    }}
                    className="px-2 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-[10px] font-bold text-white/80 flex items-center gap-1 cursor-pointer"
                    title="Restaurar alarmas quitadas"
                  >
                    <RotateCcw size={11} />
                    <span>Restaurar ({controlOttState.dismissedCount})</span>
                  </button>
                )}
                <button
                  onClick={() => window.electronAPI?.openExternalUrl?.(controlOttState?.url || 'https://10.100.22.124:8080/')}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white/80 cursor-pointer"
                  title="Abrir Control_OTT en el navegador"
                >
                  <ExternalLink size={14} />
                </button>
                <button
                  onClick={async () => {
                    setOttRefreshing(true);
                    try {
                      const next = await window.electronAPI?.refreshControlOtt?.();
                      if (next) setControlOttState(next);
                    } finally {
                      setOttRefreshing(false);
                    }
                  }}
                  disabled={ottRefreshing}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white/80 cursor-pointer disabled:opacity-50"
                  title="Actualizar Control_OTT"
                >
                  <RefreshCw size={14} className={ottRefreshing ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            {controlOttState?.failures?.length > 0 ? (
              <div className="space-y-1.5">
                {controlOttState.failures.map((f) => {
                  const isCrit = f.status === 'SIN_BITRATE' || f.status.startsWith('CHECK_FAILED');
                  const cardCls = isCrit
                    ? 'bg-rose-500/20 border-rose-500/60 text-rose-100'
                    : 'bg-amber-500/15 border-amber-400/45 text-amber-100';
                  return (
                    <div key={f.incidentKey} className={`border rounded-xl p-2.5 space-y-1 ${cardCls}`}>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-black/30">
                          {f.status.replace(/_/g, ' ')}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {f.lastCheck && (
                            <span className="font-mono text-white/70">
                              {new Date(f.lastCheck * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                            </span>
                          )}
                          <button
                            onClick={async () => {
                              const next = await window.electronAPI?.dismissControlOttProblem?.(f.incidentKey);
                              if (next) setControlOttState(next);
                            }}
                            className="p-1 rounded-lg bg-black/30 hover:bg-black/50 text-white/70 hover:text-white cursor-pointer"
                            title="Quitar alarma"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      </div>
                      <div className="text-[11px] font-semibold leading-snug">{f.name}</div>
                    </div>
                  );
                })}
              </div>
            ) : (
              controlOttState?.connected && (
                <div className="bg-white/[0.03] border border-white/10 rounded-xl p-4 text-center text-[11px] text-white/55">
                  No hay fallas activas visibles.
                </div>
              )
            )}
          </div>
        ) : tab === 'gmail' ? (
          <div className="relative z-10 flex-1 p-3.5 flex flex-col gap-3 overflow-y-auto custom-scrollbar">
            <div className={`border rounded-2xl p-3.5 flex items-center justify-between ${
              gmailState?.hasAlert
                ? 'bg-rose-500/15 border-rose-500/50'
                : gmailState?.lastError
                ? 'bg-amber-500/12 border-amber-400/35'
                : 'bg-white/[0.04] border-white/10'
            }`}>
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-white/55 truncate">
                  Gmail {gmailState?.email ? `· ${gmailState.email}` : ''}
                </div>
                <div className={`text-sm font-black mt-0.5 ${
                  gmailState?.hasAlert
                    ? 'text-rose-200'
                    : gmailState?.connected
                    ? 'text-emerald-300'
                    : 'text-white/70'
                }`}>
                  {!gmailState?.configured
                    ? 'Sin vincular'
                    : !gmailState?.enabled
                    ? 'Desactivado'
                    : gmailState.hasAlert
                    ? `${gmailState.unreadCount} correo(s) nuevo(s)`
                    : gmailState.lastError
                    ? 'Error de conexión'
                    : 'Bandeja al día (0 nuevos)'}
                </div>
                {gmailState?.lastError && (
                  <div className="text-[10px] text-amber-200/80 mt-0.5">{gmailState.lastError}</div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {gmailState?.dismissedCount > 0 && (
                  <button
                    onClick={async () => {
                      const next = await window.electronAPI?.restoreGmailMessages?.();
                      if (next) setGmailState(next);
                    }}
                    className="px-2 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-[10px] font-bold text-white/80 flex items-center gap-1 cursor-pointer"
                    title="Restaurar alertas quitadas"
                  >
                    <RotateCcw size={11} />
                    <span>Restaurar ({gmailState.dismissedCount})</span>
                  </button>
                )}
                <button
                  onClick={() => window.electronAPI?.openExternalUrl?.('https://mail.google.com/')}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white/80 cursor-pointer"
                  title="Abrir Gmail en el navegador"
                >
                  <ExternalLink size={14} />
                </button>
                <button
                  onClick={async () => {
                    setGmailRefreshing(true);
                    try {
                      const next = await window.electronAPI?.refreshGmail?.();
                      if (next) setGmailState(next);
                    } finally {
                      setGmailRefreshing(false);
                    }
                  }}
                  disabled={gmailRefreshing}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white/80 cursor-pointer disabled:opacity-50"
                  title="Actualizar Gmail"
                >
                  <RefreshCw size={14} className={gmailRefreshing ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            {!gmailState?.configured && (
              <div className="bg-white/[0.03] border border-white/10 rounded-xl p-3 text-[11px] text-white/60 leading-relaxed">
                Vinculá tu cuenta desde <strong className="text-white">Ajustes → Barra Flotante → Integración Gmail (IMAP)</strong>.
              </div>
            )}

            {gmailState?.messages?.length > 0 && (
              <div className="space-y-1.5">
                {gmailState.messages.map((m) => (
                  <div key={m.id} className="bg-rose-500/15 border border-rose-500/40 rounded-xl p-2.5 space-y-1 text-rose-100">
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="font-bold truncate text-cyan-200">{m.from}</span>
                      <button
                        onClick={async () => {
                          const next = await window.electronAPI?.dismissGmailMessage?.(m.id);
                          if (next) setGmailState(next);
                        }}
                        className="p-1 rounded-lg bg-black/30 hover:bg-black/50 text-white/70 hover:text-white cursor-pointer shrink-0"
                        title="Quitar alerta"
                      >
                        <X size={11} />
                      </button>
                    </div>
                    <div className="text-[11px] font-semibold leading-snug">{m.subject}</div>
                    {m.snippet && (
                      <div className="text-[10px] text-white/60 line-clamp-2">{m.snippet}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="relative z-10 flex-1 flex flex-col min-h-0 p-3.5 gap-2.5">
            {/* Hero summary */}
            <div className="bg-white/[0.04] border border-white/10 rounded-xl p-2.5">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="font-bold text-white/70">
                  {tab === 'cpu' ? 'Uso total de CPU' : 'Memoria utilizada'}
                </span>
                <div className="flex items-center gap-2">
                  {tab === 'ram' && (
                    <button
                      onClick={async () => {
                        await window.electronAPI?.trimChromeRam?.();
                        setFeedback({ type: 'ok', message: 'Memoria inactiva de Chrome movida a memoria virtual.' });
                        setTimeout(() => loadProcesses('ram'), 400);
                      }}
                      className="px-2 py-0.5 rounded-lg bg-purple-500/25 hover:bg-purple-500/40 border border-purple-400/40 text-purple-200 text-[10px] font-bold cursor-pointer"
                    >
                      Liberar RAM Chrome
                    </button>
                  )}
                  <span className={`font-black tabular-nums ${tab === 'cpu' ? cpuTheme.text : ramTheme.text}`}>
                  {tab === 'cpu'
                    ? `${(metrics.cpuPct || 0).toFixed(1)}%`
                    : `${formatMemory(metrics.ramUsedBytes)} / ${formatMemory(metrics.ramTotalBytes)}`}
                  </span>
                </div>
              </div>
              <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    tab === 'cpu' ? cpuTheme.bar : ramTheme.bar
                  }`}
                  style={{
                    width: `${Math.min(100, Math.max(2, tab === 'cpu' ? metrics.cpuPct || 0 : metrics.ramPct || 0))}%`,
                  }}
                />
              </div>
            </div>

            {/* Search & Refresh */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-white/30" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filtrar proceso o PID..."
                  className="w-full bg-white/[0.05] border border-white/10 rounded-xl py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-cyan-500/50"
                />
              </div>
              <button
                onClick={() => loadProcesses(tab)}
                className="p-2 rounded-xl bg-white/[0.05] border border-white/10 hover:bg-white/10 text-white/60 hover:text-white transition-colors"
                title="Actualizar lista"
              >
                <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
              </button>
            </div>

            {feedback && (
              <div
                className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold border ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Process list */}
            <div className="flex-1 overflow-y-auto custom-scrollbar pr-1 space-y-1.5 min-h-0">
              {filteredProcesses.map((proc) => {
                const isConfirming = confirmForcePid === proc.pid;
                return (
                  <div
                    key={proc.pid}
                    className="group bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07] rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-white truncate" title={proc.command}>
                          {proc.name}
                        </span>
                        <span className="text-[10px] font-mono text-white/35 tabular-nums shrink-0">
                          #{proc.pid}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 text-[10px] tabular-nums mt-0.5">
                        <span className={tab === 'cpu' ? 'text-cyan-300 font-bold' : 'text-white/45'}>
                          CPU {proc.cpu.toFixed(1)}%
                        </span>
                        <span className={tab === 'ram' ? 'text-violet-300 font-bold' : 'text-white/45'}>
                          RAM {formatMemory(proc.memBytes)}
                        </span>
                      </div>
                    </div>

                    {proc.protected ? (
                      <span
                        className="shrink-0 flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.04] border border-white/10 text-[10px] font-semibold text-white/40"
                        title="Proceso crítico protegido"
                      >
                        <Lock size={10} />
                        Sistema
                      </span>
                    ) : (
                      <div className="shrink-0 flex items-center gap-1">
                        {tab === 'ram' && (
                          <button
                            onClick={() => handleTrimProcess(proc)}
                            className="px-2 py-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/30 border border-purple-400/30 text-purple-200 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                            title="Enviar memoria inactiva a memoria virtual"
                          >
                            M.Virtual
                          </button>
                        )}
                        <button
                          onClick={() => handleKill(proc, 'SIGTERM')}
                          className="px-2 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/25 border border-amber-500/25 text-amber-300 text-[10px] font-bold flex items-center gap-1 transition-colors"
                          title="Cerrar proceso (SIGTERM)"
                        >
                          <Skull size={11} />
                          Matar
                        </button>
                        <button
                          onClick={() => handleKill(proc, 'SIGKILL')}
                          className={`px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 transition-colors ${
                            isConfirming
                              ? 'bg-rose-600 border-rose-400 text-white animate-pulse'
                              : 'bg-rose-500/10 hover:bg-rose-500/25 border-rose-500/25 text-rose-300'
                          }`}
                          title="Forzar cierre inmediato (SIGKILL)"
                        >
                          <Zap size={10} />
                          {isConfirming ? '¿Seguro?' : 'Forzar'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {filteredProcesses.length === 0 && (
                <div className="py-12 text-center text-xs text-white/35">
                  No hay procesos que coincidan con &ldquo;{search}&rdquo;
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <style
        dangerouslySetInnerHTML={{
          __html: `
            .custom-scrollbar::-webkit-scrollbar { width: 4px; }
            .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
            .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 10px; }
            .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.22); }
          `,
        }}
      />
    </div>
  );
};

export default MonitorPopover;
