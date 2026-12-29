import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
} from 'lucide-react';

const PRESETS_MIN = [5, 15, 25, 45];

function formatTimerMs(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function ClockWidgetCard({ isFullscreen }) {
  const [now, setNow] = useState(() => new Date());
  const [reminders, setReminders] = useState([]);
  const [countdown, setCountdown] = useState({
    running: false,
    remainingMs: 5 * 60 * 1000,
    totalMs: 5 * 60 * 1000,
    endAt: null,
  });

  // Form states for fullscreen
  const [customMin, setCustomMin] = useState('10');
  const [newText, setNewText] = useState('');
  const [newTime, setNewTime] = useState('09:00');

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const api = window.electronAPI;
    let active = true;

    api?.getReminders?.().then((list) => {
      if (active && Array.isArray(list)) setReminders(list);
    }).catch(() => {});

    api?.getCountdownState?.().then((state) => {
      if (active && state) setCountdown(state);
    }).catch(() => {});

    const unsubReminders = api?.onRemindersUpdate?.((list) => {
      if (Array.isArray(list)) setReminders(list);
    });

    const unsubCountdown = api?.onCountdownUpdate?.((state) => {
      if (state) setCountdown(state);
    });

    return () => {
      active = false;
      unsubReminders?.();
      unsubCountdown?.();
    };
  }, []);

  const liveRemainingMs = useMemo(() => {
    if (countdown.running && countdown.endAt) {
      return Math.max(0, countdown.endAt - now.getTime());
    }
    return Math.max(0, Number(countdown.remainingMs) || 0);
  }, [countdown, now]);

  const timeStr = useMemo(
    () =>
      now.toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }),
    [now]
  );

  const dateStr = useMemo(
    () =>
      now.toLocaleDateString('es-AR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    [now]
  );

  const activeReminders = useMemo(
    () =>
      [...reminders]
        .filter((r) => r.enabled !== false)
        .sort((a, b) => String(a.time || '').localeCompare(String(b.time || ''))),
    [reminders]
  );

  const nextReminder = useMemo(() => {
    if (activeReminders.length === 0) return null;
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    return activeReminders.find((r) => r.time >= hhmm) || activeReminders[0];
  }, [activeReminders, now]);

  const handleStartPreset = (minutes) => {
    window.electronAPI?.startCountdown?.(minutes * 60 * 1000);
  };

  const handleStartCustom = (e) => {
    e.preventDefault();
    const mins = Number.parseFloat(customMin);
    if (!Number.isFinite(mins) || mins <= 0) return;
    window.electronAPI?.startCountdown?.(Math.round(mins * 60 * 1000));
  };

  const handleTogglePlayPause = () => {
    if (countdown.running) {
      window.electronAPI?.pauseCountdown?.();
    } else {
      window.electronAPI?.startCountdown?.(liveRemainingMs > 0 ? undefined : countdown.totalMs || 5 * 60 * 1000);
    }
  };

  const handleResetCountdown = () => {
    window.electronAPI?.resetCountdown?.();
  };

  const handleAddReminder = async (e) => {
    e.preventDefault();
    const text = newText.trim();
    if (!text || !/^\d{2}:\d{2}$/.test(newTime)) return;
    const res = await window.electronAPI?.addReminder?.({ time: newTime, text });
    if (res?.ok) {
      setNewText('');
    }
  };

  const handleToggleReminder = (id) => {
    window.electronAPI?.toggleReminder?.(id);
  };

  const handleDeleteReminder = (id) => {
    window.electronAPI?.deleteReminder?.(id);
  };

  // ─── Compact View ─────────────────────────────────────────────────────────────
  if (!isFullscreen) {
    return (
      <div className="h-full flex flex-col justify-between gap-2">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-2xl font-bold tracking-tight text-white tabular-nums font-mono leading-none">
              {timeStr}
            </span>
            {countdown.running && (
              <span className="px-2 py-0.5 rounded-full bg-electric-indigo/20 border border-electric-indigo/40 text-electric-indigo text-[11px] font-mono tabular-nums flex items-center gap-1 shrink-0">
                <Timer className="w-3 h-3" />
                {formatTimerMs(liveRemainingMs)}
              </span>
            )}
          </div>
          <p className="text-[11px] text-white/55 capitalize truncate mt-1">{dateStr}</p>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10 text-[11px]">
          <div className="flex items-center gap-1.5 text-white/60 min-w-0">
            <Bell className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            {nextReminder ? (
              <span className="truncate">
                <span className="text-white/85 font-medium tabular-nums">{nextReminder.time}</span>{' '}
                {nextReminder.text}
              </span>
            ) : (
              <span>Sin recordatorios activos</span>
            )}
          </div>
          <span className="px-1.5 py-0.5 rounded-md bg-white/5 border border-white/10 text-white/60 tabular-nums shrink-0">
            {activeReminders.length}
          </span>
        </div>
      </div>
    );
  }

  // ─── Fullscreen View ──────────────────────────────────────────────────────────
  const progressPct =
    countdown.totalMs > 0
      ? Math.min(100, Math.max(0, (liveRemainingMs / countdown.totalMs) * 100))
      : 0;

  return (
    <div className="h-full flex flex-col gap-5 overflow-y-auto no-scrollbar pr-1">
      {/* Large Live Clock */}
      <div className="bg-white/5 border border-white/10 rounded-2xl p-6 text-center">
        <div className="text-5xl sm:text-6xl font-bold tracking-tight text-white font-mono tabular-nums leading-none">
          {timeStr}
        </div>
        <p className="text-sm text-white/60 capitalize mt-2">{dateStr}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 flex-1 min-h-0">
        {/* Countdown Timer */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Timer className="w-4 h-4 text-electric-indigo" />
              <h3 className="text-sm font-semibold text-white">Cuenta regresiva</h3>
            </div>
            <span
              className={`text-[11px] px-2 py-0.5 rounded-full border ${
                countdown.running
                  ? 'bg-electric-indigo/20 border-electric-indigo/40 text-electric-indigo'
                  : 'bg-white/5 border-white/10 text-white/50'
              }`}
            >
              {countdown.running ? 'En curso' : 'Pausado'}
            </span>
          </div>

          <div className="text-center py-2">
            <div className="text-4xl font-bold font-mono tabular-nums text-white">
              {formatTimerMs(liveRemainingMs)}
            </div>
            <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden mt-3">
              <div
                className="h-full bg-electric-indigo transition-all duration-300 rounded-full"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Presets */}
          <div className="grid grid-cols-4 gap-2">
            {PRESETS_MIN.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => handleStartPreset(m)}
                className="py-1.5 rounded-xl bg-white/5 hover:bg-electric-indigo/20 border border-white/10 hover:border-electric-indigo/40 text-xs font-medium text-white/80 hover:text-white transition-colors"
              >
                {m}m
              </button>
            ))}
          </div>

          {/* Custom minutes + main controls */}
          <form onSubmit={handleStartCustom} className="flex items-center gap-2">
            <input
              type="number"
              min="1"
              max="1440"
              value={customMin}
              onChange={(e) => setCustomMin(e.target.value)}
              placeholder="Min"
              className="w-24 px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-electric-indigo/60 tabular-nums"
            />
            <button
              type="submit"
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-white/80 hover:text-white transition-colors"
            >
              Iniciar min
            </button>

            <div className="flex-1" />

            <button
              type="button"
              onClick={handleTogglePlayPause}
              className="px-4 py-2 rounded-xl bg-electric-indigo hover:bg-electric-indigo/90 text-white text-xs font-medium transition-colors flex items-center gap-1.5"
            >
              {countdown.running ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pausar</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Iniciar</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleResetCountdown}
              title="Reiniciar"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </form>
        </div>

        {/* Reminders Manager */}
        <div className="bg-white/5 border border-white/10 rounded-2xl p-5 flex flex-col gap-3 min-h-[260px]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-purple-400" />
              <h3 className="text-sm font-semibold text-white">Recordatorios</h3>
            </div>
            <span className="text-xs text-white/50 tabular-nums">
              {activeReminders.length} activos
            </span>
          </div>

          <form onSubmit={handleAddReminder} className="flex items-center gap-2">
            <input
              type="time"
              value={newTime}
              onChange={(e) => setNewTime(e.target.value)}
              className="px-2.5 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-electric-indigo/60 tabular-nums"
              required
            />
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="Nuevo recordatorio..."
              className="flex-1 px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder-white/40 focus:outline-none focus:border-electric-indigo/60"
            />
            <button
              type="submit"
              className="px-3 py-2 rounded-xl bg-electric-indigo hover:bg-electric-indigo/90 text-white text-xs font-medium transition-colors flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Agregar</span>
            </button>
          </form>

          <div className="flex-1 overflow-y-auto no-scrollbar space-y-2 pr-0.5">
            {reminders.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-white/40 py-6">
                No hay recordatorios cargados.
              </div>
            ) : (
              reminders.map((r) => {
                const isDone = r.enabled === false;
                return (
                  <div
                    key={r.id}
                    className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border transition-colors ${
                      isDone
                        ? 'bg-white/[0.02] border-white/5 opacity-60'
                        : 'bg-white/5 border-white/10'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleReminder(r.id)}
                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                        isDone
                          ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400'
                          : 'bg-white/5 border-white/20 text-transparent hover:border-electric-indigo/60'
                      }`}
                      title={isDone ? 'Reactivar' : 'Marcar completado'}
                    >
                      <Check className="w-3 h-3" />
                    </button>

                    <span className="text-xs font-mono text-electric-indigo tabular-nums shrink-0">
                      {r.time}
                    </span>

                    <span
                      className={`flex-1 text-xs truncate ${
                        isDone ? 'line-through text-white/45' : 'text-white/90'
                      }`}
                    >
                      {r.text}
                    </span>

                    <button
                      type="button"
                      onClick={() => handleDeleteReminder(r.id)}
                      className="p-1.5 rounded-lg text-white/40 hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0"
                      title="Eliminar"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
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
