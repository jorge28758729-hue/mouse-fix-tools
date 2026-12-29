import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Droplets,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  Umbrella,
  Wind,
  X,
} from 'lucide-react';
import WeatherAnimatedIcon from './WeatherAnimatedIcon';

const FIFTEEN_MIN_MS = 15 * 60 * 1000;

function getTimeParts(date, timeZone) {
  const optsBase = timeZone ? { timeZone } : {};
  try {
    const timeShort = new Intl.DateTimeFormat('es-AR', {
      ...optsBase,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);

    const timeFull = new Intl.DateTimeFormat('es-AR', {
      ...optsBase,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);

    const dateFull = new Intl.DateTimeFormat('es-AR', {
      ...optsBase,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);

    const hourStr = new Intl.DateTimeFormat('en-GB', {
      ...optsBase,
      hour: '2-digit',
      hour12: false,
    }).format(date);

    return {
      timeShort,
      timeFull,
      dateFull,
      currentHourPrefix: `${hourStr.padStart(2, '0')}:00`,
    };
  } catch {
    return getTimeParts(date, undefined);
  }
}

function formatDayLabel(dateStr, index) {
  if (index === 0) return 'Hoy';
  if (index === 1) return 'Mañana';
  try {
    const [y, m, d] = String(dateStr).split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return new Intl.DateTimeFormat('es-AR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(dt);
  } catch {
    return dateStr;
  }
}

export default function WeatherWidget({ widget, isFullscreen, onUpdateConfig }) {
  const config = widget?.config || {};
  const hasCustomCity = Boolean(config.idSpot || (config.lat != null && config.lon != null));

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => new Date());

  // City selector state
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const debounceRef = useRef(null);

  // Live 1s clock
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const fetchWeather = useCallback(
    async (force = false) => {
      const api = window.electronAPI;
      if (!api) return;
      if (force) setRefreshing(true);
      try {
        let res = null;
        if (hasCustomCity && api.getWeatherForCity) {
          res = await api.getWeatherForCity({
            idSpot: config.idSpot,
            lat: config.lat,
            lon: config.lon,
            name: config.name,
            force,
          });
        } else if (api.getWeather) {
          res = await api.getWeather(force);
        }
        if (res) setData(res);
      } catch {
        // Ignore transient fetch errors
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [hasCustomCity, config.idSpot, config.lat, config.lon, config.name]
  );

  // Initial fetch + subscription / 15-min refresh
  useEffect(() => {
    setLoading(true);
    fetchWeather(false);

    const api = window.electronAPI;
    let unsub = null;
    let interval = null;

    if (!hasCustomCity) {
      unsub = api?.onWeatherUpdate?.((next) => {
        if (next) {
          setData(next);
          setLoading(false);
        }
      });
    } else {
      interval = setInterval(() => {
        fetchWeather(true);
      }, FIFTEEN_MIN_MS);
    }

    return () => {
      unsub?.();
      if (interval) clearInterval(interval);
    };
  }, [hasCustomCity, fetchWeather]);

  // Debounced city search
  useEffect(() => {
    if (!selectorOpen) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);

    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const list = await window.electronAPI?.searchWeatherCities?.(trimmed);
        setResults(Array.isArray(list) ? list : []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, selectorOpen]);

  const handleSelectCity = (city) => {
    onUpdateConfig?.(widget.id, {
      idSpot: city.idSpot || null,
      name: city.name,
      lat: city.lat ?? null,
      lon: city.lon ?? null,
      timezone: city.timezone || null,
      country: city.country || '',
    });
    setSelectorOpen(false);
    setQuery('');
    setResults([]);
  };

  const handleResetAuto = () => {
    onUpdateConfig?.(widget.id, {
      idSpot: null,
      name: null,
      lat: null,
      lon: null,
      timezone: null,
      country: null,
    });
    setSelectorOpen(false);
    setQuery('');
    setResults([]);
  };

  const activeTimezone = data?.timezone || config.timezone || undefined;
  const timeParts = useMemo(() => getTimeParts(now, activeTimezone), [now, activeTimezone]);

  const cityName = config.name || data?.city || 'Ubicación automática';
  const current = data?.current || {};
  const today = data?.daily?.[0] || null;
  const days = Array.isArray(data?.daily) ? data.daily.slice(0, 10) : [];

  const dynamicBg = useMemo(() => {
    const hourNum = Number.parseInt(String(timeParts.timeShort || '12').slice(0, 2), 10);
    const h = Number.isFinite(hourNum) ? hourNum : 12;
    const cond = `${current.emoji || ''} ${current.label || ''}`.toLowerCase();

    const isStorm = cond.includes('⛈') || cond.includes('tormenta');
    const isRain = cond.includes('🌧') || cond.includes('lluvia') || cond.includes('llovizna');
    const isSnow = cond.includes('❄') || cond.includes('nieve');
    const isCloudy = cond.includes('☁') || cond.includes('nublado') || cond.includes('niebla');

    // Time of day base palette (richer sky tones for full card)
    let base = 'from-sky-400/40 via-cyan-400/25 to-indigo-400/30'; // Tarde (12-17)
    if (h >= 6 && h < 12) {
      base = 'from-amber-400/40 via-sky-300/25 to-rose-300/20'; // Mañana
    } else if (h >= 18 && h < 21) {
      base = 'from-rose-500/40 via-amber-400/25 to-purple-500/35'; // Atardecer
    } else if (h >= 21 || h < 6) {
      base = 'from-indigo-950/90 via-slate-900/85 to-purple-950/85'; // Noche
    }

    // Weather condition tint
    if (isStorm) return 'from-slate-800/85 via-indigo-900/75 to-amber-500/30';
    if (isRain) return 'from-slate-700/75 via-sky-800/60 to-indigo-900/70';
    if (isSnow) return 'from-sky-200/35 via-slate-300/25 to-indigo-300/30';
    if (isCloudy) return `${base} saturate-75 brightness-90`;
    return base;
  }, [timeParts.timeShort, current.emoji, current.label]);

  const remainingHours = useMemo(() => {
    if (!today || !Array.isArray(today.hourly)) return [];
    return today.hourly.filter((h) => String(h.time || '') >= timeParts.currentHourPrefix);
  }, [today, timeParts.currentHourPrefix]);

  const renderCityDropdown = (compactMode = false) => (
    <div
      data-no-expand="true"
      className={
        compactMode
          ? 'absolute inset-0 z-20 bg-obsidian/95 backdrop-blur-xl p-3 flex flex-col gap-2 rounded-xl border border-white/10'
          : 'absolute right-0 top-full mt-2 w-80 z-30 bg-obsidian/95 backdrop-blur-xl p-3 rounded-2xl border border-white/15 shadow-2xl flex flex-col gap-2'
      }
    >
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar ciudad..."
            autoFocus
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-white/5 border border-white/10 text-white placeholder-white/40 focus:outline-none focus:border-electric-indigo/60"
          />
        </div>
        <button
          type="button"
          data-no-expand="true"
          onClick={() => setSelectorOpen(false)}
          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-colors"
          title="Cerrar"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <button
        type="button"
        data-no-expand="true"
        onClick={handleResetAuto}
        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-electric-indigo bg-electric-indigo/10 hover:bg-electric-indigo/20 border border-electric-indigo/20 transition-colors text-left"
      >
        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
        <span>Ubicación automática</span>
      </button>

      <div className="flex-1 overflow-y-auto no-scrollbar max-h-48 space-y-1">
        {searching && (
          <p className="text-[11px] text-white/50 px-2 py-1">Buscando...</p>
        )}
        {!searching && query.trim().length >= 2 && results.length === 0 && (
          <p className="text-[11px] text-white/50 px-2 py-1">Sin resultados</p>
        )}
        {results.map((c) => (
          <button
            key={c.id || `${c.lat}-${c.lon}`}
            type="button"
            data-no-expand="true"
            onClick={() => handleSelectCity(c)}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs bg-white/5 hover:bg-white/10 border border-transparent hover:border-white/10 transition-colors"
          >
            <span className="text-white/90 truncate font-medium">{c.name}</span>
            <span className="text-[11px] text-white/45 shrink-0 truncate max-w-[120px]">
              {[c.admin1, c.country].filter(Boolean).join(', ')}
            </span>
          </button>
        ))}
      </div>
    </div>
  );

  // ─── Compact View ─────────────────────────────────────────────────────────────
  if (!isFullscreen) {
    const compactHours = remainingHours.slice(0, 8);
    const compactDays = days.slice(0, 5);
    return (
      <div className={`relative h-full flex flex-col justify-between gap-1.5 overflow-hidden rounded-2xl p-2 bg-gradient-to-br ${dynamicBg} border border-white/15 transition-all duration-700`}>
        {selectorOpen && renderCityDropdown(true)}

        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <MapPin className="w-3 h-3 text-sky-300 shrink-0" />
            <span className="text-[11px] font-semibold text-white/95 truncate">{cityName}</span>
            <span className="text-[10px] text-sky-100/70 tabular-nums shrink-0 flex items-center gap-0.5">
              · {timeParts.timeShort}
            </span>
          </div>

          <button
            type="button"
            data-no-expand="true"
            onClick={(e) => {
              e.stopPropagation();
              setSelectorOpen((v) => !v);
            }}
            title="Cambiar ciudad"
            className="px-1.5 py-0.5 rounded-lg text-[10px] bg-white/10 hover:bg-white/20 border border-white/15 text-white/85 hover:text-white transition-colors shrink-0 flex items-center gap-1"
          >
            <Search className="w-2.5 h-2.5" />
            <span>Ciudad</span>
          </button>
        </div>

        {loading && !data ? (
          <div className="flex-1 flex items-center justify-center text-xs text-white/50">
            Cargando clima...
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col justify-between gap-1.5 overflow-y-auto no-scrollbar">
            {/* Current Hero (compact) */}
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-black/20 border border-white/15 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <WeatherAnimatedIcon emoji={current.emoji} label={current.label} size={30} />
                <div className="min-w-0 flex items-baseline gap-1.5">
                  <span className="text-lg font-bold text-white leading-none tabular-nums">
                    {current.temp != null ? `${current.temp}°` : '--°'}
                  </span>
                  <span className="text-[10px] text-sky-100/80 truncate">
                    {current.label || 'Sin datos'}
                  </span>
                </div>
              </div>

              {today && (
                <div className="text-right text-[10px] text-white/80 tabular-nums shrink-0 flex items-center gap-1.5">
                  <span className="font-semibold">
                    {today.tempMin}°/{today.tempMax}°
                  </span>
                  <span className="text-sky-200/85">💧{today.precipProb ?? 0}%</span>
                </div>
              )}
            </div>

            {/* Hourly Strip */}
            {compactHours.length > 0 && (
              <div
                data-no-expand="true"
                className="flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0"
              >
                {compactHours.map((h) => (
                  <div
                    key={h.time}
                    className="min-w-[38px] px-1 py-0.5 rounded-lg bg-white/[0.07] border border-white/10 flex flex-col items-center shrink-0"
                  >
                    <span className="text-[8px] text-white/60 tabular-nums leading-tight">{h.time}</span>
                    <span className="text-[11px] leading-tight">{h.emoji}</span>
                    <span className="text-[10px] font-semibold text-white tabular-nums leading-tight">{h.temp}°</span>
                  </div>
                ))}
              </div>
            )}

            {/* Daily Strip */}
            {compactDays.length > 0 && (
              <div className="grid grid-cols-5 gap-1 pt-1 border-t border-white/10 shrink-0">
                {compactDays.map((d, idx) => (
                  <div
                    key={d.date}
                    className="px-1 py-0.5 rounded-lg bg-white/[0.04] flex flex-col items-center text-center min-w-0"
                  >
                    <span className="text-[8px] text-white/65 capitalize truncate w-full leading-tight">
                      {idx === 0 ? 'Hoy' : formatDayLabel(d.date, idx).slice(0, 3)}
                    </span>
                    <span className="text-[11px] leading-tight">{d.emoji}</span>
                    <span className="text-[9px] text-white/85 font-medium tabular-nums leading-tight">
                      {d.tempMin}°/{d.tempMax}°
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // ─── Fullscreen View ──────────────────────────────────────────────────────────
  return (
    <div className="h-full flex flex-col gap-5 overflow-y-auto no-scrollbar pr-1">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-2xl px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-sky-400/15 border border-sky-400/25 flex items-center justify-center text-sky-400 shrink-0">
            <MapPin className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white truncate">
              {cityName}
              {config.country ? (
                <span className="text-white/50 font-normal text-sm"> · {config.country}</span>
              ) : null}
            </h2>
            <p className="text-xs text-white/50 capitalize">{timeParts.dateFull}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 relative">
          <div className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-sm font-mono text-white/90 tabular-nums flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-electric-indigo" />
            <span>{timeParts.timeFull}</span>
          </div>

          <button
            type="button"
            onClick={() => setSelectorOpen((v) => !v)}
            className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-white/80 hover:text-white transition-colors flex items-center gap-1.5"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Cambiar ciudad</span>
          </button>

          <button
            type="button"
            onClick={() => fetchWeather(true)}
            disabled={refreshing}
            title="Actualizar pronóstico"
            className="p-2 rounded-xl bg-electric-indigo/15 hover:bg-electric-indigo/25 border border-electric-indigo/30 text-electric-indigo transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          {selectorOpen && renderCityDropdown(false)}
        </div>
      </div>

      {loading && !data ? (
        <div className="flex-1 flex items-center justify-center text-sm text-white/50">
          Obteniendo pronóstico del clima...
        </div>
      ) : (
        <>
          {/* Hero Card */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className={`md:col-span-2 bg-gradient-to-br ${dynamicBg} border border-white/15 rounded-2xl p-5 flex items-center justify-between gap-4 transition-all duration-700`}>
              <div className="flex items-center gap-5">
                <WeatherAnimatedIcon emoji={current.emoji} label={current.label} size={76} />
                <div>
                  <div className="text-5xl font-bold text-white tabular-nums leading-none">
                    {current.temp != null ? `${current.temp}°C` : '--°C'}
                  </div>
                  <p className="text-base text-white/75 mt-2">{current.label || 'Sin datos'}</p>
                </div>
              </div>

              {today && (
                <div className="text-right space-y-1">
                  <div className="text-xs text-white/50 uppercase tracking-wider">Hoy</div>
                  <div className="text-lg font-semibold text-white tabular-nums">
                    {today.tempMin}° / {today.tempMax}°
                  </div>
                  <div className="text-xs text-sky-300/80 flex items-center justify-end gap-1">
                    <Umbrella className="w-3.5 h-3.5" />
                    <span>Prob. lluvia {today.precipProb ?? 0}%</span>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-white/5 border border-white/10 rounded-2xl p-5 flex flex-col justify-center gap-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-white/60 flex items-center gap-2">
                  <Droplets className="w-4 h-4 text-sky-400" />
                  Humedad
                </span>
                <span className="font-semibold text-white tabular-nums">
                  {current.humidity ?? '--'}%
                </span>
              </div>
              <div className="h-px bg-white/10" />
              <div className="flex items-center justify-between text-sm">
                <span className="text-white/60 flex items-center gap-2">
                  <Wind className="w-4 h-4 text-emerald-400" />
                  Viento
                </span>
                <span className="font-semibold text-white tabular-nums">
                  {current.windSpeed ?? '--'} km/h
                </span>
              </div>
            </div>
          </div>

          {/* Resto del día */}
          <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60">
                Resto del día
              </h3>
              <span className="text-[11px] text-white/40">
                Desde {timeParts.currentHourPrefix}
              </span>
            </div>

            {remainingHours.length === 0 ? (
              <p className="text-xs text-white/45 py-2">
                No hay más intervalos horarios disponibles para hoy.
              </p>
            ) : (
              <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
                {remainingHours.map((h) => (
                  <div
                    key={h.time}
                    className="min-w-[78px] bg-white/5 border border-white/10 rounded-xl px-3 py-2.5 flex flex-col items-center gap-1 shrink-0"
                  >
                    <span className="text-[11px] text-white/55 tabular-nums">{h.time}</span>
                    <span className="text-xl leading-none my-0.5">{h.emoji}</span>
                    <span className="text-sm font-semibold text-white tabular-nums">{h.temp}°</span>
                    <span className="text-[10px] text-sky-300/80 tabular-nums">
                      💧 {h.precipProb ?? 0}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Próximos días */}
          <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white/60 mb-3">
              Próximos días
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {days.map((d, idx) => (
                <div
                  key={d.date}
                  className="bg-white/5 border border-white/10 rounded-xl p-3 flex flex-col justify-between gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-white/85 capitalize truncate">
                      {formatDayLabel(d.date, idx)}
                    </span>
                    <span className="text-lg leading-none">{d.emoji}</span>
                  </div>
                  <p className="text-[11px] text-white/55 truncate">{d.label}</p>
                  <div className="flex items-center justify-between text-xs tabular-nums pt-1 border-t border-white/10">
                    <span className="text-white/85 font-semibold">
                      {d.tempMin}° / {d.tempMax}°
                    </span>
                    <span className="text-sky-300/80">💧 {d.precipProb ?? 0}%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
