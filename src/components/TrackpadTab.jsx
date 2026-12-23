import React from 'react';
import { Volume2, Sun, Keyboard, FastForward, Hand } from 'lucide-react';

const EDGE_CARDS = [
  {
    key: 'right',
    title: 'Borde Derecho',
    gesture: 'Fn + Deslizar ↑ / ↓',
    action: 'Subir y bajar volumen',
    icon: Volume2,
    accent: 'text-blue-300 bg-blue-500/15 border-blue-400/30',
  },
  {
    key: 'left',
    title: 'Borde Izquierdo',
    gesture: 'Fn + Deslizar ↑ / ↓',
    action: 'Subir y bajar brillo de pantalla',
    icon: Sun,
    accent: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
  },
  {
    key: 'top',
    title: 'Borde Superior',
    gesture: 'Fn + Deslizar ← / →',
    action: 'Subir y bajar brillo del teclado',
    icon: Keyboard,
    accent: 'text-purple-300 bg-purple-500/15 border-purple-400/30',
  },
  {
    key: 'bottom',
    title: 'Borde Inferior',
    gesture: 'Fn + Deslizar ← / →',
    action: 'Adelantar / retroceder multimedia (Seek)',
    icon: FastForward,
    accent: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
  },
];

export default function TrackpadTab({ config, onUpdate }) {
  const enabled = config?.enabled !== false;
  const edgeWidth = config?.edgeWidth ?? 0.12;
  const sensitivity = config?.sensitivity ?? 1.0;
  const seekSeconds = config?.seekSeconds ?? 5;
  const edges = config?.edges || { right: true, left: true, top: true, bottom: true };

  const toggleMaster = () => {
    onUpdate({ enabled: !enabled });
  };

  const toggleEdge = (key) => {
    onUpdate({
      edges: {
        ...edges,
        [key]: edges[key] === false,
      },
    });
  };

  return (
    <div className="flex-1 overflow-y-auto pr-1 space-y-5">
      {/* Master Switch Card */}
      <div className="p-5 rounded-3xl bg-white/[0.04] border border-white/10 backdrop-blur-md flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300">
            <Hand size={20} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">Gestos de Borde en Trackpad (Fn + Borde)</h2>
            <p className="text-xs text-white/50 mt-0.5">
              Mantené presionada la tecla <span className="text-white/80 font-semibold">Fn</span> y deslizá un dedo por cualquier borde. El cursor se bloquea automáticamente mientras ajustás.
            </p>
          </div>
        </div>
        <button
          onClick={toggleMaster}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 border ${
            enabled
              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40 hover:bg-cyan-500/30'
              : 'bg-white/5 text-white/50 border-white/10 hover:bg-white/10'
          }`}
        >
          {enabled ? 'Activado' : 'Desactivado'}
        </button>
      </div>

      {/* 4 Edge Cards */}
      <div className={`grid grid-cols-2 gap-3 transition-opacity ${enabled ? 'opacity-100' : 'opacity-45 pointer-events-none'}`}>
        {EDGE_CARDS.map((card) => {
          const Icon = card.icon;
          const isActive = edges[card.key] !== false;
          return (
            <div
              key={card.key}
              className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${card.accent}`}>
                  <Icon size={17} />
                </div>
                <div>
                  <div className="text-xs font-bold text-white">{card.title}</div>
                  <div className="text-[11px] font-semibold text-white/70 mt-0.5">{card.action}</div>
                  <div className="text-[10px] text-white/40 mt-1">{card.gesture}</div>
                </div>
              </div>
              <button
                onClick={() => toggleEdge(card.key)}
                aria-label={`Toggle ${card.title}`}
                className={`w-9 h-5 rounded-full transition-colors relative shrink-0 mt-0.5 ${
                  isActive ? 'bg-cyan-500' : 'bg-white/10'
                }`}
              >
                <span
                  className={`block w-3.5 h-3.5 bg-white rounded-full transition-transform ${
                    isActive ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          );
        })}
      </div>

      {/* Tuning Sliders */}
      <div className={`p-5 rounded-3xl bg-white/[0.03] border border-white/10 space-y-4 transition-opacity ${enabled ? 'opacity-100' : 'opacity-45 pointer-events-none'}`}>
        <div className="grid grid-cols-3 gap-5">
          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-semibold text-white/70">Grosor del borde</span>
              <span className="font-bold text-cyan-300">{Math.round(edgeWidth * 100)}%</span>
            </div>
            <input
              type="range"
              min="0.06"
              max="0.22"
              step="0.01"
              value={edgeWidth}
              onChange={(e) => onUpdate({ edgeWidth: parseFloat(e.target.value) })}
              className="w-full accent-cyan-400 cursor-pointer"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-semibold text-white/70">Sensibilidad</span>
              <span className="font-bold text-cyan-300">{sensitivity.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min="0.5"
              max="2.0"
              step="0.05"
              value={sensitivity}
              onChange={(e) => onUpdate({ sensitivity: parseFloat(e.target.value) })}
              className="w-full accent-cyan-400 cursor-pointer"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-semibold text-white/70">Salto Seek</span>
              <span className="font-bold text-cyan-300">{seekSeconds}s</span>
            </div>
            <input
              type="range"
              min="2"
              max="15"
              step="1"
              value={seekSeconds}
              onChange={(e) => onUpdate({ seekSeconds: parseInt(e.target.value, 10) })}
              className="w-full accent-cyan-400 cursor-pointer"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
