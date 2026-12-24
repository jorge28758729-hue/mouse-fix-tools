import React, { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, CloudRain, MapPin, RefreshCw, X } from 'lucide-react';

const SHORT_DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function formatDayLabel(dateStr, index) {
  if (index === 0) return 'Hoy';
  if (index === 1) return 'Mañana';
  const parts = String(dateStr || '').split('-').map(Number);
  if (parts.length !== 3) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return `${SHORT_DAYS[d.getDay()]} ${parts[2]}`;
}

export default function WeatherPopover() {
  const [weather, setWeather] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedDayIndex, setSelectedDayIndex] = useState(null);

  const load = async (force = false) => {
    setLoading(true);
    try {
      const res = await window.electronAPI?.getWeather?.(force);
      if (res) setWeather(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    const off = window.electronAPI?.onWeatherUpdate?.((w) => {
      if (w) setWeather(w);
    });
    return () => {
      if (off) off();
    };
  }, []);

  const selectedDay =
    selectedDayIndex !== null && weather?.daily?.[selectedDayIndex]
      ? weather.daily[selectedDayIndex]
      : null;

  return (
    <div className="w-screen h-screen p-2 bg-transparent select-none">
      <div className="w-full h-full rounded-3xl bg-[#0b0e14]/95 backdrop-blur-2xl border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.7)] flex flex-col overflow-hidden text-white">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-2xl">{weather?.current?.emoji || '🌤️'}</span>
            <div>
              <div className="flex items-center gap-1.5 text-sm font-black">
                <span>{weather?.current ? `${weather.current.temp}°C` : '--°C'}</span>
                <span className="text-xs font-semibold text-white/60">· {weather?.current?.label || 'Cargando...'}</span>
              </div>
              <div className="flex items-center gap-1 text-[10px] text-cyan-300/80 font-semibold">
                <MapPin size={10} />
                <span>{weather?.city || 'Detectando ubicación...'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => load(true)}
              className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-white/60 hover:text-white transition-colors cursor-pointer"
              title="Actualizar clima"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              onClick={() => window.electronAPI?.hideWeatherPopover?.()}
              className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-white/60 hover:text-white transition-colors cursor-pointer"
              title="Cerrar"
            >
              <X size={13} />
            </button>
          </div>
        </div>

        {/* Body: 10-Day List OR Hourly View for Selected Day */}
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
          <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-1.5">
            <div className="text-[10px] font-black uppercase tracking-widest text-white/40 px-1 pb-1">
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

            {(!weather || !weather.daily?.length) && (
              <div className="text-center text-xs text-white/45 py-10">
                {loading ? 'Consultando pronóstico...' : 'Sin conexión para obtener el clima.'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
