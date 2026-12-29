import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  Search,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';

function formatBytes(bytes) {
  const val = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (val < 1024) return `${Math.round(val)} B`;
  const kb = val / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

function formatBytesPerSec(bps) {
  const val = Number.isFinite(bps) && bps > 0 ? bps : 0;
  if (val < 1024) return `${Math.round(val)} B/s`;
  const kb = val / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB/s`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB/s`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB/s`;
}

function clampPct(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

export default function SystemWidget({ isFullscreen }) {
  const [metrics, setMetrics] = useState(null);
  const [processes, setProcesses] = useState([]);
  const [sortBy, setSortBy] = useState('cpu');
  const [search, setSearch] = useState('');
  const [chromeTrimmed, setChromeTrimmed] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);

  useEffect(() => {
    const api = window.electronAPI;
    let active = true;

    api?.getSystemMetrics?.().then((m) => {
      if (active && m) setMetrics(m);
    }).catch(() => {});

    const unsub = api?.onMetricsUpdate?.((m) => {
      if (m) setMetrics(m);
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  const fetchProcesses = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.getProcesses) return;
    try {
      const res = await api.getProcesses({ sortBy, limit: 40 });
      if (res?.ok && Array.isArray(res.processes)) {
        setProcesses(res.processes);
      }
    } catch {
      // Ignore polling error
    }
  }, [sortBy]);

  useEffect(() => {
    if (!isFullscreen) return;
    fetchProcesses();
    const timer = setInterval(fetchProcesses, 3000);
    return () => clearInterval(timer);
  }, [isFullscreen, fetchProcesses]);

  const handleTrimChrome = async () => {
    try {
      await window.electronAPI?.trimChromeRam?.();
      setChromeTrimmed(true);
      setActionMsg('RAM de Chrome optimizada.');
      setTimeout(() => {
        setChromeTrimmed(false);
        setActionMsg(null);
      }, 2500);
    } catch {
      setActionMsg('No se pudo optimizar Chrome.');
    }
  };

  const handleTrimProcess = async (proc) => {
    try {
      const res = await window.electronAPI?.trimProcessRam?.({
        pid: proc.pid,
        name: proc.name,
      });
      if (res?.ok === false) {
        setActionMsg(res.error || 'No se pudo liberar RAM.');
      } else {
        setActionMsg(`RAM liberada para ${proc.name} (PID ${proc.pid}).`);
        setTimeout(fetchProcesses, 400);
      }
    } catch {
      setActionMsg('Error al liberar RAM.');
    }
  };

  const handleKillProcess = async (proc) => {
    try {
      const res = await window.electronAPI?.killProcess?.({
        pid: proc.pid,
        signal: 'SIGKILL',
      });
      if (res?.ok === false) {
        setActionMsg(res.error || 'No se pudo terminar el proceso.');
      } else {
        setActionMsg(`Proceso ${proc.name} terminado.`);
        fetchProcesses();
      }
    } catch {
      setActionMsg('Error al terminar el proceso.');
    }
  };

  const filteredProcesses = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return processes;
    return processes.filter(
      (p) =>
        String(p.name || '').toLowerCase().includes(q) ||
        String(p.pid || '').includes(q)
    );
  }, [processes, search]);

  const cpuPct = clampPct(metrics?.cpuPct);
  const ramPct = clampPct(metrics?.ramPct);
  const diskPct = clampPct(metrics?.diskPct);

  // ─── Compact View ─────────────────────────────────────────────────────────────
  if (!isFullscreen) {
    return (
      <div className="h-full flex flex-col justify-between gap-2">
        <div className="space-y-2">
          {/* CPU */}
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-white/65 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-electric-indigo" />
                CPU
              </span>
              <span className="font-semibold text-white tabular-nums">{cpuPct.toFixed(0)}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-electric-indigo rounded-full transition-all duration-300"
                style={{ width: `${cpuPct}%` }}
              />
            </div>
          </div>

          {/* RAM */}
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-white/65 flex items-center gap-1.5">
                <MemoryStick className="w-3.5 h-3.5 text-purple-400" />
                RAM
              </span>
              <span className="font-semibold text-white tabular-nums">
                {ramPct.toFixed(0)}%
                {metrics?.ramTotalBytes ? (
                  <span className="text-white/45 font-normal">
                    {' '}
                    ({formatBytes(metrics.ramUsedBytes)} / {formatBytes(metrics.ramTotalBytes)})
                  </span>
                ) : null}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-purple-400 rounded-full transition-all duration-300"
                style={{ width: `${ramPct}%` }}
              />
            </div>
          </div>

          {/* Disk */}
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="text-white/65 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
                Disco C:
              </span>
              <span className="font-semibold text-white tabular-nums">{diskPct.toFixed(0)}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-cyan-400 rounded-full transition-all duration-300"
                style={{ width: `${diskPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Network Footer */}
        <div className="flex items-center justify-between text-[11px] text-white/60 pt-1.5 border-t border-white/10 tabular-nums">
          <span className="flex items-center gap-1 text-emerald-400">
            <ArrowDown className="w-3 h-3" />
            {formatBytesPerSec(metrics?.downBps)}
          </span>
          <span className="flex items-center gap-1 text-sky-400">
            <ArrowUp className="w-3 h-3" />
            {formatBytesPerSec(metrics?.upBps)}
          </span>
        </div>
      </div>
    );
  }

  // ─── Fullscreen View ──────────────────────────────────────────────────────────
  return (
    <div className="h-full flex flex-col gap-4 overflow-hidden">
      {/* Top Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        {/* CPU Card */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-white/60 mb-2">
            <span className="flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-electric-indigo" />
              Procesador
            </span>
            <span className="text-lg font-bold text-white tabular-nums">{cpuPct.toFixed(1)}%</span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full bg-electric-indigo rounded-full transition-all duration-300"
              style={{ width: `${cpuPct}%` }}
            />
          </div>
        </div>

        {/* RAM Card */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-white/60 mb-2">
            <span className="flex items-center gap-1.5">
              <MemoryStick className="w-4 h-4 text-purple-400" />
              Memoria RAM
            </span>
            <span className="text-lg font-bold text-white tabular-nums">{ramPct.toFixed(1)}%</span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden mb-1.5">
            <div
              className="h-full bg-purple-400 rounded-full transition-all duration-300"
              style={{ width: `${ramPct}%` }}
            />
          </div>
          <p className="text-[11px] text-white/50 tabular-nums">
            {formatBytes(metrics?.ramUsedBytes)} / {formatBytes(metrics?.ramTotalBytes)}
          </p>
        </div>

        {/* Network Card */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-white/60 mb-2">
            <span className="flex items-center gap-1.5 truncate">
              <Network className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">{metrics?.iface || 'Red'}</span>
            </span>
          </div>
          <div className="flex items-center justify-between text-xs tabular-nums">
            <span className="flex items-center gap-1 text-emerald-400 font-semibold">
              <ArrowDown className="w-3.5 h-3.5" />
              {formatBytesPerSec(metrics?.downBps)}
            </span>
            <span className="flex items-center gap-1 text-sky-400 font-semibold">
              <ArrowUp className="w-3.5 h-3.5" />
              {formatBytesPerSec(metrics?.upBps)}
            </span>
          </div>
          <p className="text-[11px] text-white/45 mt-1.5 tabular-nums">
            Sesión: ↓ {formatBytes(metrics?.totalDownBytes)} · ↑ {formatBytes(metrics?.totalUpBytes)}
          </p>
        </div>

        {/* Disk Card */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-white/60 mb-2">
            <span className="flex items-center gap-1.5">
              <HardDrive className="w-4 h-4 text-cyan-400" />
              Disco C:
            </span>
            <span className="text-lg font-bold text-white tabular-nums">{diskPct.toFixed(1)}%</span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden mb-1.5">
            <div
              className="h-full bg-cyan-400 rounded-full transition-all duration-300"
              style={{ width: `${diskPct}%` }}
            />
          </div>
          <p className="text-[11px] text-white/50 tabular-nums">
            Libre: {formatBytes(metrics?.diskFreeBytes)} / {formatBytes(metrics?.diskTotalBytes)}
          </p>
        </div>
      </div>

      {/* Toolbar & Chrome Optimizer */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl px-4 py-2.5 shrink-0">
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar por nombre o PID..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder-white/40 focus:outline-none focus:border-electric-indigo/60"
            />
          </div>

          <div className="flex items-center bg-white/5 border border-white/10 rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => setSortBy('cpu')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                sortBy === 'cpu'
                  ? 'bg-electric-indigo text-white'
                  : 'text-white/60 hover:text-white'
              }`}
            >
              Ordenar CPU
            </button>
            <button
              type="button"
              onClick={() => setSortBy('ram')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                sortBy === 'ram'
                  ? 'bg-electric-indigo text-white'
                  : 'text-white/60 hover:text-white'
              }`}
            >
              Ordenar RAM
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {actionMsg && (
            <span className="text-xs text-electric-indigo bg-electric-indigo/10 border border-electric-indigo/25 px-2.5 py-1 rounded-lg">
              {actionMsg}
            </span>
          )}
          <button
            type="button"
            onClick={handleTrimChrome}
            className="px-3.5 py-1.5 rounded-xl bg-electric-indigo/15 hover:bg-electric-indigo/25 border border-electric-indigo/30 text-electric-indigo text-xs font-medium transition-colors flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{chromeTrimmed ? 'RAM Chrome optimizada' : 'Optimizar RAM Chrome'}</span>
          </button>
        </div>
      </div>

      {/* Process Manager Table */}
      <div className="flex-1 min-h-0 bg-white/5 border border-white/10 rounded-2xl overflow-hidden flex flex-col">
        <div className="overflow-y-auto no-scrollbar flex-1">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-obsidian/90 backdrop-blur-md border-b border-white/10 text-[11px] uppercase tracking-wider text-white/50">
              <tr>
                <th className="py-2.5 px-4 font-medium">Proceso</th>
                <th className="py-2.5 px-3 font-medium">PID</th>
                <th className="py-2.5 px-3 font-medium text-right">CPU</th>
                <th className="py-2.5 px-3 font-medium text-right">RAM</th>
                <th className="py-2.5 px-4 font-medium text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-xs">
              {filteredProcesses.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-white/45">
                    No se encontraron procesos.
                  </td>
                </tr>
              ) : (
                filteredProcesses.map((proc) => (
                  <tr
                    key={proc.pid}
                    className="hover:bg-white/[0.04] transition-colors"
                  >
                    <td className="py-2 px-4 font-medium text-white/90 truncate max-w-[240px]">
                      {proc.name}
                      {proc.protected && (
                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white/50">
                          Sistema
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-white/50 font-mono tabular-nums">
                      {proc.pid}
                    </td>
                    <td className="py-2 px-3 text-right text-white/85 tabular-nums">
                      {Number(proc.cpu || 0).toFixed(1)}%
                    </td>
                    <td className="py-2 px-3 text-right text-white/85 tabular-nums">
                      {Math.round(Number(proc.memMB || 0))} MB
                    </td>
                    <td className="py-2 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={proc.protected}
                          onClick={() => handleTrimProcess(proc)}
                          title="Liberar RAM"
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-electric-indigo/20 border border-white/10 text-white/70 hover:text-electric-indigo transition-colors disabled:opacity-30 disabled:pointer-events-none"
                        >
                          <Zap className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={proc.protected}
                          onClick={() => handleKillProcess(proc)}
                          title="Finalizar proceso"
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 border border-white/10 text-white/70 hover:text-rose-400 transition-colors disabled:opacity-30 disabled:pointer-events-none"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
