import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Play,
  Plus,
  Radio,
  Square,
  X,
} from 'lucide-react';

function MiniSparkline({ history = [] }) {
  const pts = history.slice(-20);
  if (pts.length < 2) {
    return <div className="w-16 h-5 rounded bg-white/5 border border-white/5 shrink-0" />;
  }

  const width = 64;
  const height = 20;
  const okValues = pts.filter((p) => p.ok && typeof p.ms === 'number').map((p) => p.ms);
  const maxMs = Math.max(40, ...okValues);

  const coords = pts.map((p, idx) => {
    const x = (idx / (pts.length - 1)) * width;
    const y = p.ok && typeof p.ms === 'number'
      ? height - Math.max(2, Math.min(height - 2, (p.ms / maxMs) * (height - 3)))
      : 2;
    return { x, y, ok: p.ok };
  });

  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

  return (
    <svg width={width} height={height} className="shrink-0 overflow-visible">
      <polyline
        fill="none"
        stroke="#6366f1"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={polylinePoints}
      />
      {coords.map((c, idx) =>
        !c.ok ? (
          <circle key={idx} cx={c.x} cy={height - 3} r="1.8" fill="#f43f5e" />
        ) : null
      )}
    </svg>
  );
}

function LargeLatencyChart({ history = [], target }) {
  if (history.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center bg-black/25 border border-white/10 rounded-2xl text-xs text-white/45">
        Esperando muestras de latencia para {target}...
      </div>
    );
  }

  const width = 600;
  const height = 180;
  const padX = 8;
  const padY = 14;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const okValues = history.filter((h) => h.ok && typeof h.ms === 'number').map((h) => h.ms);
  const maxMs = Math.max(50, ...okValues);

  const coords = history.map((h, idx) => {
    const x = history.length === 1 ? padX + innerW / 2 : padX + (idx / (history.length - 1)) * innerW;
    const y = h.ok && typeof h.ms === 'number'
      ? padY + innerH - Math.max(2, (h.ms / maxMs) * innerH)
      : padY;
    return { x, y, ok: h.ok, ms: h.ms };
  });

  const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPoints = `${coords[0].x.toFixed(1)},${padY + innerH} ${linePoints} ${coords[coords.length - 1].x.toFixed(1)},${padY + innerH}`;

  return (
    <div className="bg-black/25 border border-white/10 rounded-2xl p-3 space-y-2">
      <div className="flex items-center justify-between text-[11px] text-white/50">
        <span>Historial de latencia ({history.length} muestras)</span>
        <span className="font-mono">Máx escala: {maxMs} ms</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-44 overflow-visible">
        <defs>
          <linearGradient id="pingAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal reference grid */}
        {[0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = padY + innerH * (1 - ratio);
          return (
            <line
              key={ratio}
              x1={padX}
              y1={y}
              x2={width - padX}
              y2={y}
              stroke="rgba(255,255,255,0.07)"
              strokeDasharray="4 4"
            />
          );
        })}

        <polygon points={areaPoints} fill="url(#pingAreaGrad)" />
        <polyline
          fill="none"
          stroke="#6366f1"
          strokeWidth="2.2"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={linePoints}
        />

        {coords.map((c, idx) =>
          !c.ok ? (
            <g key={idx}>
              <line
                x1={c.x}
                y1={padY}
                x2={c.x}
                y2={padY + innerH}
                stroke="rgba(244,63,94,0.35)"
                strokeWidth="1.5"
              />
              <circle cx={c.x} cy={padY + 4} r="3.5" fill="#f43f5e" />
            </g>
          ) : null
        )}
      </svg>
    </div>
  );
}

export default function PingWidget({ widget, isFullscreen, onUpdateConfig }) {
  const [pingState, setPingState] = useState(null);
  const [targetInput, setTargetInput] = useState('8.8.8.8');
  const [pingError, setPingError] = useState('');

  useEffect(() => {
    let active = true;
    window.electronAPI?.getPingState?.().then((state) => {
      if (active && state) setPingState(state);
    }).catch(() => {});

    const off = window.electronAPI?.onPingUpdate?.((state) => {
      if (active && state) setPingState(state);
    });

    return () => {
      active = false;
      off?.();
    };
  }, []);

  const items = pingState?.items || [];
  const selected = items.find((i) => i.id === pingState?.selectedId) || items[0] || null;

  const handleStart = async (targetVal) => {
    setPingError('');
    const clean = String(targetVal ?? targetInput).trim();
    if (!clean) return;
    const res = await window.electronAPI?.startPing?.(clean);
    if (res && !res.ok) {
      setPingError(res.error || 'Error al iniciar ping.');
    } else if (res?.state) {
      setPingState(res.state);
      onUpdateConfig?.({ lastTarget: clean });
    }
  };

  const handleStop = async (id) => {
    const res = await window.electronAPI?.stopPing?.(id);
    if (res?.state) setPingState(res.state);
  };

  const handleStopAll = async () => {
    const res = await window.electronAPI?.stopAllPings?.();
    if (res?.state) setPingState(res.state);
  };

  const handleRemove = async (id) => {
    const res = await window.electronAPI?.removePing?.(id);
    if (res?.state) setPingState(res.state);
  };

  const handleSelect = async (id) => {
    const res = await window.electronAPI?.selectPing?.(id);
    if (res?.state) setPingState(res.state);
  };

  if (!isFullscreen) {
    const visibleItems = items.slice(0, 4);
    return (
      <div className="h-full flex flex-col justify-between gap-2 min-h-0">
        <div className="flex items-center justify-between text-[11px] text-white/60 shrink-0">
          <span className="flex items-center gap-1.5">
            <Radio className={`w-3.5 h-3.5 ${pingState?.activeCount > 0 ? 'text-emerald-400 animate-pulse' : 'text-white/40'}`} />
            <span>{pingState?.activeCount || 0} activo(s)</span>
          </span>
          {pingState?.hasAnyAlert && (
            <span className="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-200 text-[10px] font-bold">
              {pingState.alertCount} alerta
            </span>
          )}
        </div>

        <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
          {visibleItems.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-center text-[11px] text-white/45 bg-white/5 border border-white/10 rounded-xl px-3">
              Sin destinos configurados
            </div>
          ) : (
            visibleItems.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 min-w-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      item.hasAlert
                        ? 'bg-rose-400 animate-pulse'
                        : item.active
                        ? 'bg-emerald-400'
                        : 'bg-white/25'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-mono font-semibold text-white/90 truncate">
                      {item.target}
                    </div>
                    <div className="text-[10px] text-white/45 font-mono">
                      Pérdida: {item.lossPct ?? 0}%
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <MiniSparkline history={item.history} />
                  <span
                    className={`text-[11px] font-mono font-bold tabular-nums w-12 text-right ${
                      item.hasAlert
                        ? 'text-rose-300'
                        : item.lastMs !== null && item.lastMs > 120
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                    }`}
                  >
                    {item.lastMs !== null ? `${item.lastMs}ms` : item.sent > 0 ? 'ERR' : '--'}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-4 overflow-y-auto no-scrollbar p-1">
      {/* Add Target & Global Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl p-4">
        <div className="flex-1 min-w-[240px] flex items-center gap-2">
          <input
            type="text"
            value={targetInput}
            onChange={(e) => setTargetInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleStart(targetInput);
            }}
            placeholder="IP o dominio (ej. 8.8.8.8 o google.com)"
            className="flex-1 bg-black/30 border border-white/10 focus:border-electric-indigo/60 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
          />
          <button
            type="button"
            onClick={() => handleStart(targetInput)}
            className="px-4 py-2 rounded-xl bg-electric-indigo hover:bg-electric-indigo/90 text-xs font-semibold text-white flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{items.length > 0 ? 'Agregar' : 'Iniciar'}</span>
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.electronAPI?.setPingTraceroute?.(!pingState?.tracerouteEnabled)}
            className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
              pingState?.tracerouteEnabled
                ? 'bg-indigo-500/25 border-indigo-400/50 text-white'
                : 'bg-white/5 hover:bg-white/10 border-white/10 text-white/65'
            }`}
            title="Habilitar o deshabilitar Traceroute (desactivado por defecto para ahorrar CPU)"
          >
            <span>Traceroute</span>
            <span
              className={`w-7 h-4 rounded-full relative transition-colors ${
                pingState?.tracerouteEnabled ? 'bg-indigo-400' : 'bg-white/20'
              }`}
            >
              <span
                className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${
                  pingState?.tracerouteEnabled ? 'left-3.5' : 'left-0.5'
                }`}
              />
            </span>
          </button>

          {pingState?.activeCount > 0 && (
            <button
              type="button"
              onClick={handleStopAll}
              className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs font-semibold text-rose-200 flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Detener todos</span>
            </button>
          )}
        </div>
      </div>

      {pingError && (
        <div className="bg-rose-500/15 border border-rose-500/35 rounded-xl px-3 py-2 text-xs text-rose-200">
          {pingError}
        </div>
      )}

      {/* Target Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {items.length === 0 ? (
          <div className="col-span-full bg-white/5 border border-white/10 rounded-2xl p-6 text-center text-xs text-white/50">
            Ingresá una IP o dominio arriba para comenzar a monitorear latencia y pérdida de paquetes.
          </div>
        ) : (
          items.map((item) => {
            const isSelected = selected?.id === item.id;
            return (
              <div
                key={item.id}
                onClick={() => handleSelect(item.id)}
                className={`rounded-2xl p-3.5 border cursor-pointer transition-all space-y-2.5 ${
                  isSelected
                    ? 'bg-electric-indigo/15 border-electric-indigo/60 ring-1 ring-electric-indigo/40'
                    : item.hasAlert
                    ? 'bg-rose-500/10 border-rose-500/35 hover:border-rose-400/50'
                    : 'bg-white/5 border-white/10 hover:border-white/20'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {item.hasAlert ? (
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 animate-pulse" />
                    ) : (
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          item.active ? 'bg-emerald-400 animate-pulse' : 'bg-white/25'
                        }`}
                      />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-bold text-white truncate">
                        {item.target}
                      </div>
                      {item.resolvedIp && item.isHostname && (
                        <div className="text-[10px] font-mono text-white/45 truncate">
                          {item.resolvedIp}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {item.active ? (
                      <button
                        type="button"
                        title="Detener"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStop(item.id);
                        }}
                        className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-500/30 text-white/80 cursor-pointer"
                      >
                        <Square className="w-3 h-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        title="Iniciar"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStart(item.target);
                        }}
                        className="p-1.5 rounded-lg bg-white/10 hover:bg-emerald-500/30 text-white/80 cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      title="Quitar"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemove(item.id);
                      }}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/35 text-white/60 hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums pt-1 border-t border-white/10">
                  <span
                    className={`font-bold ${
                      item.hasAlert
                        ? 'text-rose-300'
                        : item.lastMs !== null && item.lastMs > 120
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                    }`}
                  >
                    {item.lastMs !== null ? `${item.lastMs} ms` : item.sent > 0 ? 'TIMEOUT' : '--'}
                  </span>
                  <span className={item.lossPct > 0 ? 'text-rose-300' : 'text-white/55'}>
                    Pérdida: {item.lossPct ?? 0}%
                  </span>
                  <span className="text-white/55">Jit: {item.jitterMs ?? 0}ms</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Target Large Chart & Metrics */}
      {selected && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-white/5 border border-white/10 rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wider text-white/45">Último / Promedio</div>
              <div className="text-sm font-mono font-bold text-white mt-0.5">
                {selected.lastMs !== null ? `${selected.lastMs}ms` : 'ERR'} / {selected.avgMs !== null ? `${selected.avgMs}ms` : '--'}
              </div>
            </div>
            <div className="bg-white/5 border border-white/10 rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wider text-white/45">Mín / Máx</div>
              <div className="text-sm font-mono font-bold text-electric-indigo mt-0.5">
                {selected.minMs ?? '--'} / {selected.maxMs ?? '--'} ms
              </div>
            </div>
            <div className="bg-white/5 border border-white/10 rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wider text-white/45">Jitter</div>
              <div className="text-sm font-mono font-bold text-white mt-0.5">
                {selected.jitterMs ?? 0} ms
              </div>
            </div>
            <div className="bg-white/5 border border-white/10 rounded-xl p-3">
              <div className="text-[10px] uppercase tracking-wider text-white/45">Enviados / Perdidos</div>
              <div className={`text-sm font-mono font-bold mt-0.5 ${selected.lost > 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                {selected.sent} / {selected.lost} ({selected.lossPct ?? 0}%)
              </div>
            </div>
          </div>

          <LargeLatencyChart history={selected.history || []} target={selected.target} />

          {selected.diagnosis && (
            <div className="bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs">
              <Activity className="w-4 h-4 text-electric-indigo shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-white">{selected.diagnosis.title}</div>
                <div className="text-white/65 mt-0.5">{selected.diagnosis.detail}</div>
              </div>
            </div>
          )}

          {/* Traceroute Hops */}
          {(pingState?.tracerouteEnabled || (Array.isArray(selected.hops) && selected.hops.length > 0)) && (
          <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-white/85">
                Traceroute · {selected.target}
              </span>
              <span className="text-[11px] text-white/50">
                {selected.tracerouteRunning
                  ? 'Trazando ruta...'
                  : Array.isArray(selected.hops) && selected.hops.length > 0
                  ? `${selected.hops.length} saltos`
                  : 'Esperando trazado'}
              </span>
            </div>

            {selected.tracerouteError ? (
              <p className="text-xs text-rose-300">{selected.tracerouteError}</p>
            ) : !Array.isArray(selected.hops) || selected.hops.length === 0 ? (
              <p className="text-xs text-white/45">
                {selected.tracerouteRunning
                  ? 'Ejecutando tracert, los saltos aparecerán en unos segundos...'
                  : 'No hay saltos de traceroute disponibles para este destino.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-white/45 border-b border-white/10">
                      <th className="py-1.5 pr-3">#</th>
                      <th className="py-1.5 pr-3">Host / IP</th>
                      <th className="py-1.5 pr-3 text-right">Latencia</th>
                      <th className="py-1.5 text-right">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {selected.hops.map((h, idx) => (
                      <tr key={`${h.hop ?? idx}-${h.ip || 'timeout'}`} className="hover:bg-white/[0.04]">
                        <td className="py-1.5 pr-3 text-white/50 tabular-nums">{h.hop ?? idx + 1}</td>
                        <td className="py-1.5 pr-3 text-white/90 truncate max-w-[260px]">
                          {h.timeout ? '* * * (Tiempo de espera agotado)' : h.hostname && h.hostname !== h.ip ? `${h.hostname} (${h.ip})` : h.ip || h.host || '*'}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-sky-300">
                          {h.timeout ? '--' : h.ms != null ? `${h.ms} ms` : h.avgMs != null ? `${h.avgMs} ms` : '--'}
                        </td>
                        <td className="py-1.5 text-right">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-sans ${
                              h.timeout
                                ? 'bg-amber-500/15 text-amber-200'
                                : 'bg-emerald-500/15 text-emerald-200'
                            }`}
                          >
                            {h.timeout ? 'Timeout' : 'OK'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          )}
        </div>
      )}
    </div>
  );
}
