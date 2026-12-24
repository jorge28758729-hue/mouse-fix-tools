import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Bell, ChevronRight, CloudRain, Flag, Hourglass, MapPin,
  Pause, Play, Plus, RefreshCw, RotateCcw, Timer, Trash2, X,
} from 'lucide-react';

const SHORT_DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function formatDayLabel(dateStr, index) {
  if (index === 0) return 'Hoy';
  if (index === 1) return 'Mañana';
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return `${SHORT_DAYS[d.getDay()]} ${parts[2]}`;
}

function formatMs(ms, showTenths = false) {
  const safe = Math.max(0, Number(ms) || 0);
  const totalSec = Math.floor(safe / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((safe % 1000) / 100);
  const base = hrs > 0
    ? `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return showTenths ? `${base}.${tenths}` : base;
}

export default function WeatherPopover() {
  const [activeTab, setActiveTab] = useState('weather'); // 'weather' | 'reminders' | 'timer'
  const [weather, setWeather] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedDayIndex, setSelectedDayIndex] = useState(null);

  // Reminders state
  const [reminders, setReminders] = useState([]);
  const [remTime, setRemTime] = useState('10:30');
  const [remText, setRemText] = useState('');

  // Stopwatch state
  const [swRunning, setSwRunning] = useState(false);
  const [swElapsedMs, setSwElapsedMs] = useState(0);
  const [swLaps, setSwLaps] = useState([]);
  const swStartRef = useRef(0);

  // Countdown state (synced with main.js)
  const [countdown, setCountdown] = useState({ running: false, remainingMs: 5 * 60 * 1000, totalMs: 5 * 60 * 1000 });
  const [customMinutes, setCustomMinutes] = useState('5');

  const loadWeather = async (force = false) => {
    setLoading(true);
    try {
      const res = await window.electronAPI?.getWeather?.(force);
      if (res) setWeather(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWeather(false);
    window.electronAPI?.getReminders?.().then((list) => {
      if (Array.isArray(list)) setReminders(list);
    });
    window.electronAPI?.getCountdownState?.().then((c) => {
      if (c) setCountdown(c);
    });

    const offW = window.electronAPI?.onWeatherUpdate?.((w) => { if (w) setWeather(w); });
    const offR = window.electronAPI?.onRemindersUpdate?.((list) => { if (Array.isArray(list)) setReminders(list); });
    const offC = window.electronAPI?.onCountdownUpdate?.((c) => { if (c) setCountdown(c); });

    return () => {
      if (offW) offW();
      if (offR) offR();
      if (offC) offC();
    };
  }, []);

  // Local stopwatch ticker
  useEffect(() => {
    if (!swRunning) return;
    swStartRef.current = Date.now() - swElapsedMs;
    const t = setInterval(() => {
      setSwElapsedMs(Date.now() - swStartRef.current);
    }, 100);
    return () => clearInterval(t);
  }, [swRunning]);

  const selectedDay =
    selectedDayIndex !== null && weather?.daily?.[selectedDayIndex]
      ? weather.daily[selectedDayIndex]
      : null;

  const handleAddReminder = async () => {
    if (!remText.trim() || !remTime) return;
    const res = await window.electronAPI?.addReminder?.({ time: remTime, text: remText.trim() });
    if (res?.reminders) setReminders(res.reminders);
    setRemText('');
  };

  return (
    <div className="w-screen h-screen p-2 bg-transparent select-none">
      <div className="w-full h-full rounded-3xl bg-[#0b0e14]/95 backdrop-blur-2xl border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.7)] flex flex-col overflow-hidden text-white">
        {/* Header + Tabs */}
        <div className="px-3 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex-1 grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/5 border border-white/10">
            <button
              onClick={() => setActiveTab('weather')}
              className={`py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                activeTab === 'weather' ? 'bg-cyan-500/25 text-cyan-200' : 'text-white/55 hover:text-white'
              }`}
            >
              {weather?.current?.emoji || '🌤️'} Clima
            </button>
            <button
              onClick={() => setActiveTab('reminders')}
              className={`py-1 rounded-lg text-[10.5px] font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
                activeTab === 'reminders' ? 'bg-amber-500/25 text-amber-200' : 'text-white/55 hover:text-white'
              }`}
            >
              <Bell size={11} />
              <span>Avisos{reminders.length > 0 ? ` (${reminders.length})` : ''}</span>
            </button>
            <button
              onClick={() => setActiveTab('timer')}
              className={`py-1 rounded-lg text-[10.5px] font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
                activeTab === 'timer' ? 'bg-purple-500/25 text-purple-200' : 'text-white/55 hover:text-white'
              }`}
            >
              <Timer size={11} />
              <span>{countdown.running ? formatMs(countdown.remainingMs) : 'Crono'}</span>
            </button>
          </div>

          <button
            onClick={() => window.electronAPI?.hideWeatherPopover?.()}
            className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-white/60 hover:text-white transition-colors cursor-pointer"
            title="Cerrar"
          >
            <X size={13} />
          </button>
        </div>

        {/* TAB 1: WEATHER */}
        {activeTab === 'weather' && (
          <>
            <div className="px-4 py-2 border-b border-white/5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xl">{weather?.current?.emoji || '🌤️'}</span>
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-black">
                    <span>{weather?.current ? `${weather.current.temp}°C` : '--°C'}</span>
                    <span className="text-[11px] font-semibold text-white/60">· {weather?.current?.label || 'Cargando...'}</span>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-cyan-300/80 font-semibold">
                    <MapPin size={10} />
                    <span>{weather?.city || 'Detectando ubicación...'}</span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => loadWeather(true)}
                className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-white/60 hover:text-white cursor-pointer"
                title="Actualizar clima"
              >
                <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>

            {selectedDay ? (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between bg-white/[0.03]">
                  <button
                    onClick={() => setSelectedDayIndex(null)}
                    className="flex items-center gap-1.5 text-xs font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer"
                  >
                    <ArrowLeft size={14} />
                    <span>Volver a 10 días</span>
                  </button>
                  <span className="text-xs font-bold text-white/80">
                    {selectedDay.emoji} {formatDayLabel(selectedDay.date, selectedDayIndex)}
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
                  {(selectedDay.hourly || []).map((hr) => (
                    <div
                      key={hr.time}
                      className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.05] text-xs"
                    >
                      <span className="font-mono font-bold text-white/75 w-14">{hr.time}</span>
                      <div className="flex items-center gap-2 flex-1">
                        <span className="text-base">{hr.emoji}</span>
                        <span className="text-[11px] text-white/65 truncate">{hr.label}</span>
                      </div>
                      <div className="flex items-center gap-1 text-[10px] text-sky-300/80 w-12 justify-center tabular-nums">
                        <CloudRain size={10} />
                        <span>{hr.precipProb}%</span>
                      </div>
                      <span className="font-bold text-white tabular-nums w-10 text-right">{hr.temp}°</span>
                    </div>
                  ))}
                  {(!selectedDay.hourly || selectedDay.hourly.length === 0) && (
                    <div className="text-center text-xs text-white/45 py-8">Sin datos por hora para este día.</div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5">
                <div className="text-[10px] font-black uppercase tracking-widest text-white/40 px-1 pb-0.5">
                  Pronóstico 10 Días · Toca un día para ver por hora
                </div>
                {(weather?.daily || []).map((day, idx) => (
                  <button
                    key={day.date}
                    onClick={() => setSelectedDayIndex(idx)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-2xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.06] hover:border-cyan-400/35 text-xs transition-all cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 w-28 shrink-0">
                      <span className="text-lg">{day.emoji}</span>
                      <span className="font-bold text-white/90">{formatDayLabel(day.date, idx)}</span>
                    </div>
                    <div className="flex items-center gap-1 text-[10px] text-sky-300/80 w-12 justify-center tabular-nums">
                      <CloudRain size={11} />
                      <span>{day.precipProb}%</span>
                    </div>
                    <div className="flex items-center gap-2 tabular-nums font-bold">
                      <span className="text-white/45 text-[11px]">{day.tempMin}°</span>
                      <div className="w-10 h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-amber-400 w-3/4" />
                      </div>
                      <span className="text-white text-xs">{day.tempMax}°</span>
                      <ChevronRight size={13} className="text-white/35" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* TAB 2: REMINDERS */}
        {activeTab === 'reminders' && (
          <div className="flex-1 flex flex-col p-3 gap-3 min-h-0">
            <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-3 space-y-2">
              <div className="text-[10px] font-black uppercase tracking-widest text-amber-300/80">
                Nuevo Recordatorio
              </div>
              <div className="flex gap-1.5">
                <input
                  type="time"
                  value={remTime}
                  onChange={(e) => setRemTime(e.target.value)}
                  className="bg-black/40 border border-white/15 rounded-xl px-2 py-1.5 text-xs text-white font-mono outline-none"
                />
                <input
                  type="text"
                  value={remText}
                  onChange={(e) => setRemText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleAddReminder(); }}
                  placeholder="Ej: Ir al odontólogo"
                  className="flex-1 bg-black/40 border border-white/15 rounded-xl px-2.5 py-1.5 text-xs text-white outline-none"
                />
                <button
                  onClick={handleAddReminder}
                  className="px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-bold text-xs cursor-pointer"
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5">
              {reminders.map((r) => (
                <div
                  key={r.id}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-2xl border text-xs ${
                    r.enabled ? 'bg-white/[0.05] border-white/10' : 'bg-white/[0.02] border-white/5 opacity-50'
                  }`}
                >
                  <button
                    onClick={() => window.electronAPI?.toggleReminder?.(r.id)}
                    className="flex items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <span className="font-mono font-black text-amber-300 shrink-0">{r.time}</span>
                    <span className={`truncate ${r.enabled ? 'text-white' : 'line-through text-white/50'}`}>
                      {r.text}
                    </span>
                  </button>
                  <button
                    onClick={() => window.electronAPI?.deleteReminder?.(r.id)}
                    className="p-1 rounded-lg text-white/40 hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              {reminders.length === 0 && (
                <div className="text-center text-xs text-white/40 py-10">
                  No hay recordatorios guardados.
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: STOPWATCH & COUNTDOWN */}
        {activeTab === 'timer' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {/* Cuenta Regresiva */}
            <div className="bg-white/[0.04] border border-purple-500/25 rounded-2xl p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-widest text-purple-300 flex items-center gap-1.5">
                  <Hourglass size={12} /> Cuenta Regresiva
                </span>
                <div className="flex gap-1">
                  {[1, 5, 10, 15, 30].map((m) => (
                    <button
                      key={m}
                      onClick={() => {
                        setCustomMinutes(String(m));
                        window.electronAPI?.startCountdown?.(m * 60 * 1000);
                      }}
                      className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-purple-500/30 text-[10px] font-bold cursor-pointer"
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>

              <div className="text-center text-3xl font-black font-mono tracking-tight text-purple-200 tabular-nums py-1">
                {formatMs(countdown.remainingMs)}
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="1"
                  max="180"
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(e.target.value)}
                  className="w-16 bg-black/40 border border-white/15 rounded-xl px-2 py-1.5 text-xs text-center font-mono text-white outline-none"
                />
                <span className="text-[10px] text-white/45 mr-auto">min</span>

                {countdown.running ? (
                  <button
                    onClick={() => window.electronAPI?.pauseCountdown?.()}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/25 border border-amber-400/40 text-amber-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Pause size={12} /> Pausar
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      const mins = Math.max(1, Number(customMinutes) || 5);
                      const ms = countdown.remainingMs > 0 && countdown.remainingMs < countdown.totalMs
                        ? countdown.remainingMs
                        : mins * 60 * 1000;
                      window.electronAPI?.startCountdown?.(ms);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-purple-500 hover:bg-purple-400 text-black text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Play size={12} /> Iniciar
                  </button>
                )}
                <button
                  onClick={() => window.electronAPI?.resetCountdown?.()}
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white/75 cursor-pointer"
                  title="Reiniciar"
                >
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            {/* Cronómetro */}
            <div className="bg-white/[0.04] border border-cyan-500/25 rounded-2xl p-3 space-y-2.5">
              <div className="text-[10px] font-black uppercase tracking-widest text-cyan-300 flex items-center gap-1.5">
                <Timer size={12} /> Cronómetro
              </div>

              <div className="text-center text-3xl font-black font-mono tracking-tight text-cyan-200 tabular-nums py-1">
                {formatMs(swElapsedMs, true)}
              </div>

              <div className="flex items-center justify-center gap-2">
                {swRunning ? (
                  <button
                    onClick={() => setSwRunning(false)}
                    className="px-3.5 py-1.5 rounded-xl bg-amber-500/25 border border-amber-400/40 text-amber-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Pause size={12} /> Pausar
                  </button>
                ) : (
                  <button
                    onClick={() => setSwRunning(true)}
                    className="px-3.5 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Play size={12} /> {swElapsedMs > 0 ? 'Reanudar' : 'Iniciar'}
                  </button>
                )}
                <button
                  onClick={() => {
                    if (swElapsedMs > 0) setSwLaps((prev) => [swElapsedMs, ...prev.slice(0, 7)]);
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Flag size={11} /> Vuelta
                </button>
                <button
                  onClick={() => { setSwRunning(false); setSwElapsedMs(0); setSwLaps([]); }}
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white/75 cursor-pointer"
                  title="Reiniciar"
                >
                  <RotateCcw size={13} />
                </button>
              </div>

              {swLaps.length > 0 && (
                <div className="max-h-24 overflow-y-auto space-y-1 pt-1 border-t border-white/5">
                  {swLaps.map((lap, i) => (
                    <div key={`${lap}-${i}`} className="flex justify-between text-[11px] font-mono text-white/70 px-1">
                      <span>Vuelta {swLaps.length - i}</span>
                      <span>{formatMs(lap, true)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
