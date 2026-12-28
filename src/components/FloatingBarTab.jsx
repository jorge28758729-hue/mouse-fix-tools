import React, { useEffect, useState } from 'react';
import { Sparkles, Plus, Trash2, LayoutTemplate, Monitor, Camera, Clock, Smartphone, RefreshCw, AlertTriangle, Tv, Mail } from 'lucide-react';
import { CLOCK_STYLES } from './ClockWidget';

const POSITIONS = [
  { id: 'top', label: 'Arriba' },
  { id: 'bottom', label: 'Abajo' },
  { id: 'left', label: 'Izquierda' },
  { id: 'right', label: 'Derecha' },
];

const HOVER_PRESETS = [
  { id: 'none', label: 'Ninguna' },
  { id: 'levitate', label: 'Levitación macOS' },
  { id: 'shake', label: 'Temblor' },
  { id: 'swirl', label: 'Remolino 360°' },
  { id: 'neon', label: 'Pulso Neón' },
  { id: 'jelly', label: 'Gelatina' },
];

const CLICK_PRESETS = [
  { id: 'none', label: 'Ninguna' },
  { id: 'fireworks', label: 'Fuegos Artificiales' },
  { id: 'ripple', label: 'Onda Expansiva' },
  { id: 'fast-swirl', label: 'Remolino Rápido' },
  { id: 'flash-shake', label: 'Temblor + Destello' },
  { id: 'bounce', label: 'Salto Elástico' },
];

const WIN_TRIGGER_KEYS = [
  { id: 'lwin', label: 'Tecla Windows' },
  { id: 'ralt', label: 'Alt Derecho (AltGr)' },
  { id: 'rctrl', label: 'Ctrl Derecho' },
  { id: 'fn', label: 'Tecla Fn (si el teclado la expone)' },
  { id: 'ctrl-space', label: 'Ctrl + Espacio' },
];

const MAC_TRIGGER_KEYS = [
  { id: 'lwin', label: 'Tecla Command (⌘)' },
  { id: 'ralt', label: 'Option Derecho (⌥)' },
  { id: 'rctrl', label: 'Control Derecho (⌃)' },
  { id: 'fn', label: 'Tecla Fn' },
  { id: 'ctrl-space', label: 'Control + Espacio' },
];

export default function FloatingBarTab({ config, onUpdate }) {
  const isMac = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');
  const TRIGGER_KEYS = isMac ? MAC_TRIGGER_KEYS : WIN_TRIGGER_KEYS;
  const [apps, setApps] = useState([]);
  const [search, setSearch] = useState('');
  const [remoteStatus, setRemoteStatus] = useState(null);
  const [zabbixCfg, setZabbixCfg] = useState({
    enabled: false,
    url: '',
    username: '',
    password: '',
    hasPassword: false,
    pollIntervalSec: 30,
    allowInsecureTls: false,
    keywordFilter: '',
  });
  const [zabbixFeedback, setZabbixFeedback] = useState('');
  const [ottCfg, setOttCfg] = useState({
    enabled: true,
    url: 'https://10.100.22.124:8080',
    pollIntervalSec: 15,
    allowInsecureTls: true,
    soundEnabled: true,
  });
  const [ottFeedback, setOttFeedback] = useState('');
  const [gmailCfg, setGmailCfg] = useState({
    enabled: false,
    email: '',
    appPassword: '',
    hasPassword: false,
    connected: false,
    pollIntervalSec: 30,
    soundEnabled: true,
  });
  const [gmailFeedback, setGmailFeedback] = useState('');

  useEffect(() => {
    window.electronAPI?.listApps?.().then((res) => {
      if (Array.isArray(res)) setApps(res);
    });
    window.electronAPI?.getRemoteStatus?.().then((res) => {
      if (res) setRemoteStatus(res);
    });
    window.electronAPI?.getZabbixConfig?.().then((cfg) => {
      if (cfg) setZabbixCfg((prev) => ({ ...prev, ...cfg, password: '' }));
    });
    window.electronAPI?.getControlOttConfig?.().then((cfg) => {
      if (cfg) setOttCfg((prev) => ({ ...prev, ...cfg }));
    });
    window.electronAPI?.getGmailConfig?.().then((cfg) => {
      if (cfg) setGmailCfg((prev) => ({ ...prev, ...cfg, appPassword: '' }));
    });
  }, []);

  const favorites = config?.favorites || [];
  const filteredApps = apps
    .filter((a) => a.name.toLowerCase().includes(search.toLowerCase()))
    .slice(0, 12);

  const addFavorite = (app) => {
    if (favorites.some((f) => f.path === app.path)) return;
    onUpdate({ favorites: [...favorites, app] });
  };

  const removeFavorite = (path) => {
    onUpdate({ favorites: favorites.filter((f) => f.path !== path) });
  };

  return (
    <div className="flex-1 overflow-y-auto pr-2 space-y-5 pb-6">
      {/* Visibilidad y Disparador */}
      <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-500/25 flex items-center justify-center">
              <LayoutTemplate size={18} className="text-cyan-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold">Barra Flotante estilo macOS</h3>
              <p className="text-xs text-white/45">Reemplaza la barra de tareas con apps favoritas, ventanas, Tendedero y recursos.</p>
            </div>
          </div>
          <button
            onClick={() => onUpdate({ enabled: !config?.enabled })}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-colors ${
              config?.enabled ? 'bg-cyan-500 text-black' : 'bg-white/10 text-white/60'
            }`}
          >
            {config?.enabled ? 'Activa' : 'Desactivada'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/5">
          <div>
            <label className="text-[10px] font-black uppercase text-white/45 tracking-widest block mb-1.5">
              Modo de Visibilidad
            </label>
            <div className="flex gap-1.5">
              <button
                onClick={() => onUpdate({ alwaysVisible: false })}
                className={`flex-1 py-2 rounded-xl text-xs font-bold border ${
                  !config?.alwaysVisible
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-white/5 border-white/10 text-white/50'
                }`}
              >
                Mantener Tecla / Borde
              </button>
              <button
                onClick={() => onUpdate({ alwaysVisible: true })}
                className={`flex-1 py-2 rounded-xl text-xs font-bold border ${
                  config?.alwaysVisible
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-white/5 border-white/10 text-white/50'
                }`}
              >
                Siempre Visible
              </button>
            </div>
          </div>

          <div>
            <label className="text-[10px] font-black uppercase text-white/45 tracking-widest block mb-1.5">
              Tecla Disparadora
            </label>
            <select
              value={config?.triggerKey || 'lwin'}
              onChange={(e) => onUpdate({ triggerKey: e.target.value })}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
            >
              {TRIGGER_KEYS.map((k) => (
                <option key={k.id} value={k.id} className="bg-[#111]">
                  {k.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-white/5">
          <span className="text-xs text-white/75 font-semibold">
            {isMac ? 'Mostrar Botón de Launchpad / Inicio' : 'Mostrar Botón de Windows (Menú Inicio)'}
          </span>
          <button
            onClick={() => onUpdate({ showStartButton: !config?.showStartButton })}
            className={`px-3 py-1 rounded-lg text-xs font-bold ${
              config?.showStartButton !== false ? 'bg-sky-500 text-black' : 'bg-white/10 text-white/50'
            }`}
          >
            {config?.showStartButton !== false ? 'Sí' : 'No'}
          </button>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs text-white/75 font-semibold">Mostrar Aplicaciones Abiertas en la Barra</span>
          <button
            onClick={() => onUpdate({ showOpenWindows: config?.showOpenWindows === false })}
            className={`px-3 py-1 rounded-lg text-xs font-bold ${
              config?.showOpenWindows !== false ? 'bg-cyan-500 text-black' : 'bg-white/10 text-white/50'
            }`}
          >
            {config?.showOpenWindows !== false ? 'Sí' : 'No'}
          </button>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs text-white/75 font-semibold">Aparecer al tocar el borde con el mouse</span>
          <button
            onClick={() => onUpdate({ edgeHover: config?.edgeHover === false })}
            className={`px-3 py-1 rounded-lg text-xs font-bold ${
              config?.edgeHover !== false ? 'bg-cyan-500 text-black' : 'bg-white/10 text-white/50'
            }`}
          >
            {config?.edgeHover !== false ? 'Activado' : 'Desactivado'}
          </button>
        </div>

        {!isMac && (
          <div className="flex items-center justify-between">
            <div>
              <span className="text-xs text-white/75 font-semibold block">Ocultar Barra de Tareas de Windows</span>
              <span className="text-[10px] text-white/40">Se restaura automáticamente si desactivas esta opción o cierras MOUSE FIX.</span>
            </div>
            <button
              onClick={() => onUpdate({ hideWindowsTaskbar: !config?.hideWindowsTaskbar })}
              className={`px-3 py-1 rounded-lg text-xs font-bold shrink-0 ${
                config?.hideWindowsTaskbar ? 'bg-amber-500 text-black' : 'bg-white/10 text-white/50'
              }`}
            >
              {config?.hideWindowsTaskbar ? 'Oculta' : 'Visible'}
            </button>
          </div>
        )}
      </div>

      {/* Ubicación de Barra y Tendedero */}
      <div className="grid grid-cols-2 gap-4">
        <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-white/80">
            <Monitor size={15} className="text-cyan-400" />
            Ubicación de la Barra Flotante
          </div>
          <div className="grid grid-cols-2 gap-2">
            {POSITIONS.map((p) => (
              <button
                key={p.id}
                onClick={() => onUpdate({ position: p.id })}
                className={`py-2 rounded-xl text-xs font-bold border transition-all ${
                  (config?.position || 'top') === p.id
                    ? 'bg-cyan-500 text-black border-cyan-400'
                    : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-white/80">
            <Camera size={15} className="text-emerald-400" />
            Ubicación del Tendedero
          </div>
          <div className="grid grid-cols-2 gap-2">
            {POSITIONS.map((p) => (
              <button
                key={p.id}
                onClick={() => onUpdate({ tendederoPosition: p.id })}
                className={`py-2 rounded-xl text-xs font-bold border transition-all ${
                  (config?.tendederoPosition || 'top') === p.id
                    ? 'bg-emerald-500 text-black border-emerald-400'
                    : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Animaciones */}
      <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Sparkles size={16} className="text-purple-400" />
          Animaciones y Transparencia
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-[10px] font-black uppercase text-white/45 tracking-widest block mb-1.5">
              Al pasar el mouse (Hover)
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {HOVER_PRESETS.map((h) => (
                <button
                  key={h.id}
                  onClick={() => onUpdate({ hoverAnimation: h.id })}
                  className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border ${
                    (config?.hoverAnimation || 'levitate') === h.id
                      ? 'bg-purple-500/25 border-purple-400 text-purple-200'
                      : 'bg-white/5 border-white/10 text-white/55 hover:bg-white/10'
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[10px] font-black uppercase text-white/45 tracking-widest block mb-1.5">
              Al ejecutar función (Clic)
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {CLICK_PRESETS.map((c) => (
                <button
                  key={c.id}
                  onClick={() => onUpdate({ clickAnimation: c.id })}
                  className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border ${
                    (config?.clickAnimation || 'fireworks') === c.id
                      ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                      : 'bg-white/5 border-white/10 text-white/55 hover:bg-white/10'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4 pt-2 border-t border-white/5">
          <span className="text-xs text-white/65 font-semibold shrink-0">
            Transparencia ({Math.round((config?.opacity ?? 0.82) * 100)}%)
          </span>
          <input
            type="range"
            min="0.35"
            max="0.98"
            step="0.05"
            value={config?.opacity ?? 0.82}
            onChange={(e) => onUpdate({ opacity: parseFloat(e.target.value) })}
            className="flex-1 accent-cyan-400"
          />
        </div>
      </div>

      {/* Reloj y Fecha */}
      <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Clock size={16} className="text-cyan-400" />
            Reloj y Fecha en la Barra
          </div>
          <button
            onClick={() => onUpdate({ showClock: config?.showClock === false })}
            className={`px-3 py-1 rounded-lg text-xs font-bold ${
              config?.showClock !== false ? 'bg-cyan-500 text-black' : 'bg-white/10 text-white/50'
            }`}
          >
            {config?.showClock !== false ? 'Visible' : 'Oculto'}
          </button>
        </div>

        {config?.showClock !== false && (
          <div className="grid grid-cols-4 gap-2 pt-2 border-t border-white/5">
            {CLOCK_STYLES.map((st) => (
              <button
                key={st.id}
                onClick={() => onUpdate({ clockStyle: st.id })}
                className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border transition-all ${
                  (config?.clockStyle || 'modern-digital') === st.id
                    ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                    : 'bg-white/5 border-white/10 text-white/55 hover:bg-white/10'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Control Remoto Web Deck */}
      <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center">
              <Smartphone size={18} className="text-emerald-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold">Web Deck Remoto (Celular / Android 4.4+)</h3>
              <p className="text-xs text-white/45">
                Controlá la Mac, monitores y macros desde cualquier navegador en tu red Wi-Fi con PIN aleatorio.
              </p>
            </div>
          </div>
          <button
            onClick={async () => {
              const res = await window.electronAPI?.toggleRemoteServer?.(!remoteStatus?.running);
              if (res) setRemoteStatus(res);
            }}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-colors ${
              remoteStatus?.running ? 'bg-emerald-500 text-black' : 'bg-white/10 text-white/60'
            }`}
          >
            {remoteStatus?.running ? 'Activo' : 'Desactivado'}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/5">
          <div className="flex items-center justify-between bg-white/5 border border-white/10 rounded-2xl px-3 py-2">
            <span className="text-xs text-white/75 font-semibold">Apps Favoritas en Web</span>
            <button
              onClick={() => onUpdate({ webShowFavorites: config?.webShowFavorites === false })}
              className={`px-3 py-1 rounded-lg text-xs font-bold ${
                config?.webShowFavorites !== false ? 'bg-emerald-500 text-black' : 'bg-white/10 text-white/50'
              }`}
            >
              {config?.webShowFavorites !== false ? 'Sí' : 'No'}
            </button>
          </div>
          <div className="flex items-center justify-between bg-white/5 border border-white/10 rounded-2xl px-3 py-2">
            <span className="text-xs text-white/75 font-semibold">Apps Abiertas en Web</span>
            <button
              onClick={() => onUpdate({ webShowOpenWindows: config?.webShowOpenWindows === false })}
              className={`px-3 py-1 rounded-lg text-xs font-bold ${
                config?.webShowOpenWindows !== false ? 'bg-emerald-500 text-black' : 'bg-white/10 text-white/50'
              }`}
            >
              {config?.webShowOpenWindows !== false ? 'Sí' : 'No'}
            </button>
          </div>
        </div>

        {remoteStatus?.running && (
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/5">
            <div className="bg-white/5 border border-white/10 rounded-2xl p-3 space-y-1">
              <div className="text-[10px] font-black uppercase text-white/45 tracking-widest">
                URL fija (.local recomendada para Agregar a Inicio)
              </div>
              <div className="font-mono text-xs font-bold text-emerald-300 select-all">
                {remoteStatus.mdnsUrl || remoteStatus.url}
              </div>
              <div className="font-mono text-[10px] text-cyan-300/75 select-all">
                IP: {remoteStatus.url}
              </div>
            </div>
            <div className="bg-white/5 border border-white/10 rounded-2xl p-3 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-black uppercase text-white/45 tracking-widest mb-0.5">
                  PIN de acceso
                </div>
                <div className="font-mono text-lg font-black tracking-[0.25em] text-emerald-300">
                  {remoteStatus.pin}
                </div>
              </div>
              <button
                onClick={async () => {
                  const res = await window.electronAPI?.regenerateRemotePin?.();
                  if (res) setRemoteStatus(res);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold text-white"
              >
                <RefreshCw size={12} />
                Nuevo PIN
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Integración Zabbix */}
      <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center">
              <AlertTriangle size={18} className="text-rose-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold">Integración Zabbix</h3>
              <p className="text-xs text-white/45">
                Recibí alarmas activas en la barra flotante, MonitorPopover y Web Deck móvil.
              </p>
            </div>
          </div>
          <button
            onClick={async () => {
              const next = { ...zabbixCfg, enabled: !zabbixCfg.enabled };
              setZabbixCfg(next);
              await window.electronAPI?.saveZabbixConfig?.(next);
            }}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-colors ${
              zabbixCfg.enabled ? 'bg-emerald-500 text-black' : 'bg-white/10 text-white/60'
            }`}
          >
            {zabbixCfg.enabled ? 'Activa' : 'Desactivada'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/5">
          <input
            type="text"
            value={zabbixCfg.url}
            onChange={(e) => setZabbixCfg({ ...zabbixCfg, url: e.target.value })}
            placeholder="http://192.168.1.50/zabbix"
            className="col-span-3 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
          />
          <input
            type="text"
            value={zabbixCfg.username}
            onChange={(e) => setZabbixCfg({ ...zabbixCfg, username: e.target.value })}
            placeholder="Usuario Zabbix"
            className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
          />
          <input
            type="password"
            value={zabbixCfg.password}
            onChange={(e) => setZabbixCfg({ ...zabbixCfg, password: e.target.value })}
            placeholder={zabbixCfg.hasPassword ? '•••••••• (guardada)' : 'Contraseña'}
            className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
          />
          <input
            type="number"
            min={10}
            max={300}
            value={zabbixCfg.pollIntervalSec}
            onChange={(e) => setZabbixCfg({ ...zabbixCfg, pollIntervalSec: Number(e.target.value) || 30 })}
            placeholder="Intervalo (s)"
            className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
          />
        </div>

        <input
          type="text"
          value={zabbixCfg.keywordFilter || ''}
          onChange={(e) => setZabbixCfg({ ...zabbixCfg, keywordFilter: e.target.value })}
          placeholder="Filtrar alarmas por palabras clave (ej: TV, FLOR) — vacío = todas"
          className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
        />

        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs text-white/60 cursor-pointer">
            <input
              type="checkbox"
              checked={zabbixCfg.allowInsecureTls}
              onChange={(e) => setZabbixCfg({ ...zabbixCfg, allowInsecureTls: e.target.checked })}
            />
            Permitir HTTPS autofirmado en red local
          </label>
          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                setZabbixFeedback('Probando conexión...');
                const res = await window.electronAPI?.testZabbixConnection?.(zabbixCfg);
                if (res?.ok) {
                  setZabbixFeedback(`Conexión OK (${res.totalProblems} problema/s activo/s)`);
                } else {
                  setZabbixFeedback(`Error: ${res?.error || 'No se pudo conectar'}`);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold text-white"
            >
              Probar
            </button>
            <button
              onClick={async () => {
                const res = await window.electronAPI?.saveZabbixConfig?.(zabbixCfg);
                setZabbixCfg((prev) => ({ ...prev, password: '', hasPassword: Boolean(prev.password || prev.hasPassword) }));
                setZabbixFeedback(res?.lastError ? `Guardado (${res.lastError})` : 'Configuración Zabbix guardada');
              }}
              className="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold"
            >
              Guardar
            </button>
          </div>
        </div>
        {zabbixFeedback && <div className="text-xs text-cyan-300 font-semibold">{zabbixFeedback}</div>}
      </div>

      {/* Integración Control_OTT (TV) */}
      <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-500/25 flex items-center justify-center">
              <Tv size={18} className="text-cyan-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold">Integración Control_OTT (Botón TV)</h3>
              <p className="text-xs text-white/45">
                Monitorea señales en vivo y alerta con botón rojo + sonido ante Fallas Activas.
              </p>
            </div>
          </div>
          <button
            onClick={async () => {
              const next = { ...ottCfg, enabled: !ottCfg.enabled };
              setOttCfg(next);
              await window.electronAPI?.saveControlOttConfig?.(next);
            }}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-colors ${
              ottCfg.enabled ? 'bg-emerald-500 text-black' : 'bg-white/10 text-white/60'
            }`}
          >
            {ottCfg.enabled ? 'Activa' : 'Desactivada'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/5">
          <input
            type="text"
            value={ottCfg.url}
            onChange={(e) => setOttCfg({ ...ottCfg, url: e.target.value })}
            placeholder="https://10.100.22.124:8080"
            className="col-span-2 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
          />
          <input
            type="number"
            min={3}
            max={300}
            value={ottCfg.pollIntervalSec}
            onChange={(e) => setOttCfg({ ...ottCfg, pollIntervalSec: Number(e.target.value) || 15 })}
            placeholder="Intervalo (s)"
            className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-xs text-white/60 cursor-pointer">
              <input
                type="checkbox"
                checked={ottCfg.soundEnabled}
                onChange={(e) => setOttCfg({ ...ottCfg, soundEnabled: e.target.checked })}
              />
              Sonido de alerta
            </label>
            <label className="flex items-center gap-2 text-xs text-white/60 cursor-pointer">
              <input
                type="checkbox"
                checked={ottCfg.allowInsecureTls}
                onChange={(e) => setOttCfg({ ...ottCfg, allowInsecureTls: e.target.checked })}
              />
              HTTPS autofirmado
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                setOttFeedback('Probando conexión...');
                const res = await window.electronAPI?.testControlOttConnection?.(ottCfg);
                if (res?.ok) {
                  setOttFeedback(`Conexión OK (${res.totalChannels} señales, ${res.totalProblems} falla/s activa/s)`);
                } else {
                  setOttFeedback(`Error: ${res?.error || 'No se pudo conectar'}`);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold text-white"
            >
              Probar
            </button>
            <button
              onClick={async () => {
                const res = await window.electronAPI?.saveControlOttConfig?.(ottCfg);
                setOttFeedback(res?.lastError ? `Guardado (${res.lastError})` : 'Configuración Control_OTT guardada');
              }}
              className="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold"
            >
              Guardar
            </button>
          </div>
        </div>
        {ottFeedback && <div className="text-xs text-cyan-300 font-semibold">{ottFeedback}</div>}
      </div>

      {/* Integración Gmail (IMAP) */}
      <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center">
              <Mail size={18} className="text-rose-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold">Integración Gmail (IMAP)</h3>
              <p className="text-xs text-white/45">
                {gmailCfg.connected && gmailCfg.email
                  ? `Vinculado como ${gmailCfg.email}`
                  : 'Usá tu correo Gmail y una Contraseña de Aplicación de Google (16 letras).'}
              </p>
            </div>
          </div>
          <button
            onClick={async () => {
              const next = { ...gmailCfg, enabled: !gmailCfg.enabled };
              setGmailCfg(next);
              await window.electronAPI?.saveGmailConfig?.(next);
            }}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-colors ${
              gmailCfg.enabled ? 'bg-emerald-500 text-black' : 'bg-white/10 text-white/60'
            }`}
          >
            {gmailCfg.enabled ? 'Activa' : 'Desactivada'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/5">
          <input
            type="email"
            value={gmailCfg.email}
            onChange={(e) => setGmailCfg({ ...gmailCfg, email: e.target.value })}
            placeholder="tu.correo@gmail.com"
            className="col-span-3 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
          />
          <input
            type="password"
            value={gmailCfg.appPassword}
            onChange={(e) => setGmailCfg({ ...gmailCfg, appPassword: e.target.value })}
            placeholder={gmailCfg.hasPassword ? '•••••••••••• (guardada)' : 'Contraseña de Aplicación (16 letras)'}
            className="col-span-2 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
          />
          <input
            type="number"
            min={10}
            max={300}
            value={gmailCfg.pollIntervalSec}
            onChange={(e) => setGmailCfg({ ...gmailCfg, pollIntervalSec: Number(e.target.value) || 30 })}
            placeholder="Intervalo (s)"
            className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs text-white/60 cursor-pointer">
            <input
              type="checkbox"
              checked={gmailCfg.soundEnabled}
              onChange={(e) => setGmailCfg({ ...gmailCfg, soundEnabled: e.target.checked })}
            />
            Sonido de alerta
          </label>
          <div className="flex items-center gap-2">
            {gmailCfg.connected && (
              <button
                onClick={async () => {
                  await window.electronAPI?.disconnectGmail?.();
                  setGmailCfg((prev) => ({ ...prev, enabled: false, connected: false, email: '', appPassword: '', hasPassword: false }));
                  setGmailFeedback('Cuenta Gmail desvinculada');
                }}
                className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-xs font-bold text-rose-200"
              >
                Desconectar
              </button>
            )}
            <button
              onClick={async () => {
                setGmailFeedback('Probando conexión IMAP...');
                const res = await window.electronAPI?.testGmailConnection?.({
                  email: gmailCfg.email,
                  appPassword: gmailCfg.appPassword,
                });
                if (res?.ok) {
                  setGmailFeedback(`Conexión OK (${res.unreadCount} correo/s no leído/s)`);
                } else {
                  setGmailFeedback(`Error: ${res?.error || 'No se pudo conectar'}`);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-bold text-white"
            >
              Probar
            </button>
            <button
              onClick={async () => {
                const hasCreds = Boolean(gmailCfg.email && (gmailCfg.appPassword || gmailCfg.hasPassword));
                const nextCfg = hasCreds && !gmailCfg.enabled ? { ...gmailCfg, enabled: true } : gmailCfg;
                const res = await window.electronAPI?.saveGmailConfig?.(nextCfg);
                setGmailCfg((prev) => ({
                  ...prev,
                  enabled: nextCfg.enabled,
                  appPassword: '',
                  hasPassword: Boolean(prev.appPassword || prev.hasPassword),
                  connected: Boolean(prev.email && (prev.appPassword || prev.hasPassword)),
                }));
                setGmailFeedback(res?.lastError ? `Guardado (${res.lastError})` : 'Configuración Gmail guardada y activa');
              }}
              className="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black text-xs font-bold"
            >
              Guardar
            </button>
          </div>
        </div>
        {gmailFeedback && <div className="text-xs text-cyan-300 font-semibold">{gmailFeedback}</div>}
      </div>

      {/* Aplicaciones Favoritas */}
      <div className="bg-[#0a0a0a] p-5 rounded-3xl border border-white/10 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold">Aplicaciones Favoritas en la Barra</h4>
          <button
            onClick={() => onUpdate({ showFavorites: config?.showFavorites === false })}
            className={`px-3 py-1 rounded-lg text-xs font-bold ${
              config?.showFavorites !== false ? 'bg-cyan-500 text-black' : 'bg-white/10 text-white/50'
            }`}
          >
            {config?.showFavorites !== false ? 'Activas' : 'Ocultas'}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {favorites.map((fav) => (
            <div
              key={fav.path}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-xs font-semibold"
            >
              <span>{fav.name}</span>
              <button onClick={() => removeFavorite(fav.path)} className="text-rose-400 hover:text-rose-300">
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {favorites.length === 0 && <span className="text-xs text-white/40">No hay favoritas todavía.</span>}
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar aplicación instalada para agregar..."
          className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
        />
        <div className="grid grid-cols-3 gap-2 max-h-36 overflow-y-auto">
          {filteredApps.map((app) => (
            <button
              key={app.path}
              onClick={() => addFavorite(app)}
              className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-left truncate"
            >
              <span className="truncate">{app.name}</span>
              <Plus size={12} className="text-cyan-400 shrink-0 ml-1" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
