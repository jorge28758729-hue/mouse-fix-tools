import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Cpu, HardDrive, Wifi, BatteryCharging, Camera, AppWindow, Sparkles } from 'lucide-react';

const HOVER_VARIANTS = {
  none: {},
  levitate: { scale: 1.22, y: -4, transition: { type: 'spring', stiffness: 420, damping: 18 } },
  shake: {
    rotate: [0, -6, 6, -5, 5, -2, 0],
    scale: 1.08,
    transition: { duration: 0.45, repeat: Infinity, repeatType: 'loop' },
  },
  swirl: {
    rotate: 360,
    scale: 1.15,
    transition: { duration: 0.55, ease: 'easeInOut' },
  },
  neon: {
    scale: 1.12,
    boxShadow: '0 0 18px rgba(34, 211, 238, 0.85)',
    transition: { duration: 0.25 },
  },
  jelly: {
    scaleX: [1, 1.22, 0.88, 1.08, 1],
    scaleY: [1, 0.84, 1.16, 0.94, 1],
    transition: { duration: 0.45 },
  },
};

function spawnParticles(canvas, x, y, mode, accentColor) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const colors = [accentColor || '#22d3ee', '#a855f7', '#3b82f6', '#f43f5e', '#fbbf24', '#34d399'];
  const particles = [];

  if (mode === 'fireworks') {
    for (let i = 0; i < 28; i++) {
      const angle = (Math.PI * 2 * i) / 28 + (Math.random() - 0.5) * 0.25;
      const speed = 1.8 + Math.random() * 3.4;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2 + Math.random() * 2.5,
        color: colors[i % colors.length],
        alpha: 1,
        gravity: 0.06,
      });
    }
  } else if (mode === 'ripple') {
    particles.push({ x, y, ring: true, radius: 4, maxRadius: 48, alpha: 0.95, color: accentColor || '#22d3ee' });
  } else if (mode === 'flash-shake') {
    for (let i = 0; i < 14; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1 + Math.random() * 2.5;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2,
        color: '#ffffff',
        alpha: 1,
        gravity: 0,
      });
    }
  }

  let frame = 0;
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = false;
    for (const p of particles) {
      if (p.ring) {
        p.radius += 2.6;
        p.alpha -= 0.04;
        if (p.alpha > 0) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = Math.max(0, p.alpha);
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      } else {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.alpha -= 0.028;
        if (p.alpha > 0) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = Math.max(0, p.alpha);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }
    frame++;
    if (alive && frame < 60) {
      requestAnimationFrame(tick);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
  requestAnimationFrame(tick);
}

function formatShortBps(bps) {
  const v = Number(bps) || 0;
  if (v < 1024) return `${Math.round(v)}B`;
  if (v < 1024 * 1024) return `${Math.round(v / 1024)}K`;
  return `${(v / (1024 * 1024)).toFixed(1)}M`;
}

export default function FloatingTopBar() {
  const [config, setConfig] = useState({
    position: 'top',
    showStartButton: true,
    hoverAnimation: 'levitate',
    clickAnimation: 'fireworks',
    opacity: 0.82,
    accentColor: '#22d3ee',
    favorites: [],
  });
  const [openWindows, setOpenWindows] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [tendederoCount, setTendederoCount] = useState(0);
  const [clickedId, setClickedId] = useState('');
  const canvasRef = useRef(null);

  useEffect(() => {
    const syncCanvas = () => {
      if (canvasRef.current) {
        canvasRef.current.width = window.innerWidth;
        canvasRef.current.height = window.innerHeight;
      }
    };
    syncCanvas();
    window.addEventListener('resize', syncCanvas);

    window.electronAPI?.getFloatingBarState?.().then((res) => {
      if (res?.config) setConfig(res.config);
      if (Array.isArray(res?.openWindows)) setOpenWindows(res.openWindows);
      if (typeof res?.tendederoCount === 'number') setTendederoCount(res.tendederoCount);
    });
    window.electronAPI?.getSystemMetrics?.().then((res) => {
      if (res?.latest) setMetrics(res.latest);
    });

    const offCfg = window.electronAPI?.onFloatingBarConfig?.((cfg) => setConfig(cfg));
    const offWins = window.electronAPI?.onOpenWindowsUpdate?.((wins) => setOpenWindows(wins || []));
    const offMetrics = window.electronAPI?.onMetricsUpdate?.((payload) => {
      if (payload?.latest) setMetrics(payload.latest);
    });
    const offTend = window.electronAPI?.onTendederoUpdated?.((caps) => {
      setTendederoCount(Array.isArray(caps) ? caps.length : 0);
    });

    return () => {
      window.removeEventListener('resize', syncCanvas);
      if (offCfg) offCfg();
      if (offWins) offWins();
      if (offMetrics) offMetrics();
      if (offTend) offTend();
    };
  }, []);

  const triggerClickAnim = (id, event, actionFn) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    setClickedId(id);
    setTimeout(() => setClickedId(''), 450);

    if (['fireworks', 'ripple', 'flash-shake'].includes(config.clickAnimation)) {
      spawnParticles(canvasRef.current, cx, cy, config.clickAnimation, config.accentColor);
    }
    if (actionFn) actionFn();
  };

  const getClickAnimate = (id) => {
    if (clickedId !== id) return {};
    switch (config.clickAnimation) {
      case 'fast-swirl':
        return { rotate: [0, 720], scale: [1, 1.25, 1], transition: { duration: 0.45 } };
      case 'bounce':
        return { y: [0, -10, 0, -4, 0], scale: [1, 1.18, 1], transition: { duration: 0.4 } };
      case 'flash-shake':
        return { x: [0, -5, 5, -4, 4, 0], scale: [1, 1.15, 1], transition: { duration: 0.3 } };
      default:
        return { scale: [1, 0.9, 1.08, 1], transition: { duration: 0.25 } };
    }
  };

  const isVertical = config.position === 'left' || config.position === 'right';
  const hoverAnim = HOVER_VARIANTS[config.hoverAnimation] || HOVER_VARIANTS.levitate;

  return (
    <div className="w-screen h-screen flex items-center justify-center bg-transparent overflow-hidden relative">
      <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none z-50" />

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        style={{
          backgroundColor: `rgba(12, 14, 20, ${config.opacity ?? 0.82})`,
          borderColor: 'rgba(255,255,255,0.16)',
        }}
        className={`backdrop-blur-2xl border shadow-[0_14px_40px_rgba(0,0,0,0.55)] rounded-2xl px-2.5 py-2 flex items-center gap-2 ${
          isVertical ? 'flex-col max-h-[94vh] overflow-y-auto' : 'flex-row max-w-[96vw] overflow-x-auto'
        }`}
      >
        {/* Optional Windows Start Button */}
        {config.showStartButton && (
          <motion.button
            whileHover={hoverAnim}
            animate={getClickAnimate('start')}
            onClick={(e) => triggerClickAnim('start', e, () => window.electronAPI?.openStartMenu?.())}
            title="Menú Inicio de Windows"
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <rect x="1" y="1" width="6" height="6" rx="1" fill="#38bdf8" />
              <rect x="9" y="1" width="6" height="6" rx="1" fill="#38bdf8" />
              <rect x="1" y="9" width="6" height="6" rx="1" fill="#0284c7" />
              <rect x="9" y="9" width="6" height="6" rx="1" fill="#0284c7" />
            </svg>
          </motion.button>
        )}

        {/* Favorite Apps */}
        {(config.favorites || []).length > 0 && (
          <>
            <div className={isVertical ? 'w-6 h-px bg-white/10' : 'w-px h-6 bg-white/10'} />
            {(config.favorites || []).map((fav) => (
              <motion.button
                key={fav.path}
                whileHover={hoverAnim}
                animate={getClickAnimate(`fav-${fav.path}`)}
                onClick={(e) =>
                  triggerClickAnim(`fav-${fav.path}`, e, () => window.electronAPI?.launchFavoriteApp?.(fav.path))
                }
                title={fav.name}
                className="w-9 h-9 rounded-xl bg-gradient-to-br from-white/15 to-white/5 border border-white/15 flex items-center justify-center text-xs font-black text-white shrink-0 cursor-pointer"
              >
                {fav.name.slice(0, 2).toUpperCase()}
              </motion.button>
            ))}
          </>
        )}

        {/* Open Windows */}
        {openWindows.length > 0 && (
          <>
            <div className={isVertical ? 'w-6 h-px bg-white/10' : 'w-px h-6 bg-white/10'} />
            {openWindows.slice(0, 8).map((win) => (
              <motion.button
                key={win.hwnd}
                whileHover={hoverAnim}
                animate={getClickAnimate(`win-${win.hwnd}`)}
                onClick={(e) =>
                  triggerClickAnim(`win-${win.hwnd}`, e, () => window.electronAPI?.focusOpenWindow?.(win.hwnd))
                }
                title={`${win.proc} — ${win.title}`}
                className={`relative px-2.5 h-9 rounded-xl border flex items-center gap-1.5 text-[11px] font-semibold shrink-0 cursor-pointer ${
                  win.active
                    ? 'bg-cyan-500/20 border-cyan-400/45 text-cyan-100'
                    : 'bg-white/5 border-white/10 text-white/75 hover:text-white'
                }`}
              >
                <AppWindow size={13} className={win.active ? 'text-cyan-300' : 'text-white/50'} />
                {!isVertical && (
                  <span className="max-w-[82px] truncate">{win.proc || win.title}</span>
                )}
                {win.active && (
                  <span
                    style={{ backgroundColor: config.accentColor || '#22d3ee' }}
                    className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full"
                  />
                )}
              </motion.button>
            ))}
          </>
        )}

        {/* Tendedero Quick Toggle */}
        <div className={isVertical ? 'w-6 h-px bg-white/10' : 'w-px h-6 bg-white/10'} />
        <motion.button
          whileHover={hoverAnim}
          animate={getClickAnimate('tendedero')}
          onClick={(e) => triggerClickAnim('tendedero', e, () => window.electronAPI?.toggleTendederoWindow?.())}
          title="Abrir / Ocultar Tendedero"
          className="relative h-9 px-2.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 flex items-center gap-1.5 text-[11px] font-bold text-cyan-300 shrink-0 cursor-pointer"
        >
          <Camera size={14} />
          {tendederoCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-cyan-500 text-black text-[9px] font-black">
              {tendederoCount}
            </span>
          )}
        </motion.button>

        {/* System Metrics */}
        {metrics && (
          <>
            <div className={isVertical ? 'w-6 h-px bg-white/10' : 'w-px h-6 bg-white/10'} />
            <div className={`flex items-center gap-1.5 ${isVertical ? 'flex-col' : 'flex-row'}`}>
              <motion.button
                whileHover={hoverAnim}
                animate={getClickAnimate('m-net')}
                onClick={(e) => triggerClickAnim('m-net', e, () => window.electronAPI?.openMonitorPopover?.('net'))}
                className="h-9 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1 text-[10px] font-bold text-sky-300 tabular-nums cursor-pointer"
                title="Red (clic para abrir Monitor)"
              >
                <Wifi size={12} />
                <span>↓{formatShortBps(metrics.downBps)}</span>
              </motion.button>

              <motion.button
                whileHover={hoverAnim}
                animate={getClickAnimate('m-cpu')}
                onClick={(e) => triggerClickAnim('m-cpu', e, () => window.electronAPI?.openMonitorPopover?.('cpu'))}
                className="h-9 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1 text-[10px] font-bold text-cyan-300 tabular-nums cursor-pointer"
                title="CPU (clic para abrir Monitor)"
              >
                <Cpu size={12} />
                <span>{Math.round(metrics.cpuPct || 0)}%</span>
              </motion.button>

              <motion.button
                whileHover={hoverAnim}
                animate={getClickAnimate('m-ram')}
                onClick={(e) => triggerClickAnim('m-ram', e, () => window.electronAPI?.openMonitorPopover?.('ram'))}
                className="h-9 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1 text-[10px] font-bold text-purple-300 tabular-nums cursor-pointer"
                title="RAM (clic para abrir Monitor)"
              >
                <HardDrive size={12} />
                <span>{Math.round(metrics.ramPct || 0)}%</span>
              </motion.button>

              {typeof metrics.batteryPct === 'number' && (
                <motion.button
                  whileHover={hoverAnim}
                  animate={getClickAnimate('m-bat')}
                  onClick={(e) => triggerClickAnim('m-bat', e, () => window.electronAPI?.openMonitorPopover?.('battery'))}
                  className="h-9 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1 text-[10px] font-bold text-emerald-300 tabular-nums cursor-pointer"
                  title="Batería (clic para abrir Monitor)"
                >
                  <BatteryCharging size={12} />
                  <span>{metrics.batteryPct}%</span>
                </motion.button>
              )}
            </div>
          </>
        )}
      </motion.div>
    </div>
  );
}
