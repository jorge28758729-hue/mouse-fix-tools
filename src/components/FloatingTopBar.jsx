import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Cpu, HardDrive, Wifi, BatteryCharging, Camera, ShoppingBag, AppWindow, Activity, Settings, Tv, Mail, LayoutDashboard } from 'lucide-react';
import ClockWidget from './ClockWidget';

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

const PROFILE_COLORS = ['#22d3ee', '#f472b6', '#a78bfa', '#34d399', '#fbbf24', '#fb7185'];

function getChromeProfileBadge(win, index) {
  if (!win || String(win.proc || '').toLowerCase() !== 'chrome') return null;
  const title = String(win.title || '');
  // Windows Chrome multi-profile titles: "... - Google Chrome - Profile" or "... - Profile - Google Chrome"
  let profile = '';
  const m1 = title.match(/\s-\sGoogle Chrome\s-\s(.+)$/i);
  const m2 = title.match(/\s-\s([^-\n]+)\s-\sGoogle Chrome$/i);
  if (m1 && m1[1]) profile = m1[1].trim();
  else if (m2 && m2[1]) profile = m2[1].trim();
  const label = profile ? profile.slice(0, 1).toUpperCase() : String(index + 1);
  let hash = 0;
  for (let i = 0; i < (profile || title).length; i++) {
    hash = (hash * 31 + (profile || title).charCodeAt(i)) | 0;
  }
  const color = PROFILE_COLORS[Math.abs(hash) % PROFILE_COLORS.length];
  return { label, color, profileName: profile || `Ventana ${index + 1}` };
}

function getUnreadBadge(win) {
  const title = String(win?.title || '');
  const m = title.match(/^\((\d+)\)\s*/) || title.match(/\((\d+)\)\s*WhatsApp/i);
  if (!m) return null;
  const count = Number.parseInt(m[1], 10);
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}

function isWhatsAppWindow(win) {
  const proc = String(win?.proc || '').toLowerCase();
  const title = String(win?.title || '').toLowerCase();
  return proc.includes('whatsapp') || title.includes('whatsapp');
}

function WhatsAppSvg() {
  return (
    <svg width="24" height="24" viewBox="0 0 32 32" fill="none" className="pointer-events-none">
      <circle cx="16" cy="16" r="14" fill="#25D366" />
      <path
        d="M16 7.5a8.4 8.4 0 0 0-7.25 12.64L7.7 24.3l4.28-1.12A8.42 8.42 0 1 0 16 7.5Zm4.92 11.9c-.21.58-1.2 1.1-1.66 1.17-.42.06-.96.09-1.55-.1-.36-.12-.82-.27-1.4-.52-2.46-1.06-4.07-3.54-4.19-3.7-.12-.16-1-1.33-1-2.54 0-1.2.63-1.8.86-2.04.22-.25.49-.31.65-.31h.47c.15 0 .35-.06.55.42.21.5.7 1.72.76 1.84.06.13.1.27.02.43-.08.16-.12.26-.25.4-.12.15-.26.33-.37.44-.12.12-.25.25-.11.5.14.24.63 1.04 1.35 1.69.93.83 1.71 1.09 1.96 1.21.24.12.39.1.53-.06.14-.16.61-.71.78-.96.16-.24.33-.2.55-.12.22.08 1.43.67 1.67.8.25.12.41.18.47.28.06.1.06.58-.15 1.16Z"
        fill="#fff"
      />
    </svg>
  );
}

function playTvAlertSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const tones = [
      { freq: 880, start: 0, dur: 0.14 },
      { freq: 660, start: 0.17, dur: 0.18 },
    ];
    tones.forEach(({ freq, start, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.14, now + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore audio errors
  }
}

function formatShortBps(bps) {
  const v = Number(bps) || 0;
  if (v < 1024) return `${Math.round(v)}B`;
  if (v < 1024 * 1024) return `${Math.round(v / 1024)}K`;
  return `${(v / (1024 * 1024)).toFixed(1)}M`;
}

export default function FloatingTopBar({ embeddedBottomBar = false } = {}) {
  const [config, setConfig] = useState({
    position: 'top',
    showStartButton: true,
    showFavorites: true,
    showOpenWindows: true,
    hoverAnimation: 'levitate',
    clickAnimation: 'fireworks',
    opacity: 0.82,
    accentColor: '#22d3ee',
    showMetrics: true,
    metrics: { net: true, cpu: true, ram: true, battery: true },
    showClock: true,
    clockStyle: 'modern-digital',
    favorites: [],
  });
  const [openWindows, setOpenWindows] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [tendederoCount, setTendederoCount] = useState(0);
  const [bolsaCount, setBolsaCount] = useState(0);
  const [weather, setWeather] = useState(null);
  const [pingState, setPingState] = useState(null);
  const [zabbixState, setZabbixState] = useState(null);
  const [controlOttState, setControlOttState] = useState(null);
  const [gmailState, setGmailState] = useState(null);
  const [clickedId, setClickedId] = useState('');
  const [hoveredLabel, setHoveredLabel] = useState(null); // { text, x, y }
  const [scrollIndicators, setScrollIndicators] = useState({ prev: false, next: false });

  const canvasRef = useRef(null);
  const scrollRef = useRef(null);
  const scrollVelRef = useRef(0);
  const scrollRafRef = useRef(null);
  const previewTimerRef = useRef(null);
  const prevOttKeysRef = useRef(new Set());
  const ottInitializedRef = useRef(false);
  const prevZabbixIdsRef = useRef(new Set());
  const zabbixInitializedRef = useRef(false);
  const prevGmailIdsRef = useRef(new Set());
  const gmailInitializedRef = useRef(false);

  const isVertical = !embeddedBottomBar && (config.position === 'left' || config.position === 'right');

  const updateScrollIndicators = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (isVertical) {
      setScrollIndicators({
        prev: el.scrollTop > 2,
        next: el.scrollTop + el.clientHeight < el.scrollHeight - 2,
      });
    } else {
      setScrollIndicators({
        prev: el.scrollLeft > 2,
        next: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
      });
    }
  };

  useEffect(() => {
    const syncCanvas = () => {
      if (canvasRef.current) {
        canvasRef.current.width = window.innerWidth;
        canvasRef.current.height = window.innerHeight;
      }
      updateScrollIndicators();
    };
    syncCanvas();
    window.addEventListener('resize', syncCanvas);

    window.electronAPI?.getFloatingBarState?.().then((res) => {
      if (res?.config) setConfig(res.config);
      if (Array.isArray(res?.openWindows)) setOpenWindows(res.openWindows);
      if (typeof res?.tendederoCount === 'number') setTendederoCount(res.tendederoCount);
      if (typeof res?.bolsaCount === 'number') setBolsaCount(res.bolsaCount);
      setTimeout(updateScrollIndicators, 50);
    });
    window.electronAPI?.getSystemMetrics?.().then((res) => {
      if (res?.latest) setMetrics(res.latest);
    });
    window.electronAPI?.getWeather?.(false).then((w) => {
      if (w) setWeather(w);
    });
    window.electronAPI?.getPingState?.().then((p) => {
      if (p) setPingState(p);
    });
    window.electronAPI?.getZabbixState?.().then((z) => {
      if (z) {
        setZabbixState(z);
        prevZabbixIdsRef.current = new Set((z.problems || []).map((p) => String(p.eventid)));
        zabbixInitializedRef.current = true;
      }
    });
    window.electronAPI?.getGmailState?.().then((g) => {
      if (g) {
        setGmailState(g);
        prevGmailIdsRef.current = new Set((g.messages || []).map((m) => String(m.id)));
        gmailInitializedRef.current = true;
      }
    });
    window.electronAPI?.getControlOttState?.().then((ott) => {
      if (ott) {
        setControlOttState(ott);
        prevOttKeysRef.current = new Set((ott.failures || []).map((f) => f.incidentKey));
        ottInitializedRef.current = true;
      }
    });

    const offCfg = window.electronAPI?.onFloatingBarConfig?.((cfg) => {
      setConfig(cfg);
      setTimeout(updateScrollIndicators, 50);
    });
    const offWins = window.electronAPI?.onOpenWindowsUpdate?.((wins) => {
      setOpenWindows(wins || []);
      setTimeout(updateScrollIndicators, 50);
    });
    const offMetrics = window.electronAPI?.onMetricsUpdate?.((payload) => {
      if (payload?.latest) setMetrics(payload.latest);
    });
    const offTend = window.electronAPI?.onTendederoUpdated?.((caps) => {
      setTendederoCount(Array.isArray(caps) ? caps.length : 0);
    });
    const offBolsa = window.electronAPI?.onBolsaUpdated?.((items) => {
      setBolsaCount(Array.isArray(items) ? items.length : 0);
    });
    const offWeather = window.electronAPI?.onWeatherUpdate?.((w) => {
      if (w) setWeather(w);
    });
    const offPing = window.electronAPI?.onPingUpdate?.((p) => {
      if (p) setPingState(p);
    });
    const offZabbix = window.electronAPI?.onZabbixUpdate?.((z) => {
      if (!z) return;
      setZabbixState(z);
      const nextIds = new Set((z.problems || []).map((p) => String(p.eventid)));
      if (zabbixInitializedRef.current && z.enabled) {
        const hasNewProblem = Array.from(nextIds).some((id) => !prevZabbixIdsRef.current.has(id));
        if (hasNewProblem) {
          playTvAlertSound();
        }
      }
      prevZabbixIdsRef.current = nextIds;
      zabbixInitializedRef.current = true;
    });
    const offOtt = window.electronAPI?.onControlOttUpdate?.((ott) => {
      if (!ott) return;
      setControlOttState(ott);
      const nextKeys = new Set((ott.failures || []).map((f) => f.incidentKey));
      if (ottInitializedRef.current && ott.enabled !== false && ott.soundEnabled !== false) {
        const hasNewFailure = Array.from(nextKeys).some((k) => !prevOttKeysRef.current.has(k));
        if (hasNewFailure) {
          playTvAlertSound();
        }
      }
      prevOttKeysRef.current = nextKeys;
      ottInitializedRef.current = true;
    });
    const offGmail = window.electronAPI?.onGmailUpdate?.((g) => {
      if (!g) return;
      setGmailState(g);
      const nextIds = new Set((g.messages || []).map((m) => String(m.id)));
      if (gmailInitializedRef.current && g.enabled && g.soundEnabled !== false) {
        const hasNewMail = Array.from(nextIds).some((id) => !prevGmailIdsRef.current.has(id));
        if (hasNewMail) {
          playTvAlertSound();
        }
      }
      prevGmailIdsRef.current = nextIds;
      gmailInitializedRef.current = true;
    });

    return () => {
      window.removeEventListener('resize', syncCanvas);
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
      if (offCfg) offCfg();
      if (offWins) offWins();
      if (offMetrics) offMetrics();
      if (offTend) offTend();
      if (offBolsa) offBolsa();
      if (offWeather) offWeather();
      if (offPing) offPing();
      if (offZabbix) offZabbix();
      if (offOtt) offOtt();
      if (offGmail) offGmail();
    };
  }, []);

  useEffect(() => {
    updateScrollIndicators();
  }, [openWindows, config.favorites, config.showFavorites, config.showOpenWindows, isVertical]);

  const startAutoScrollLoop = () => {
    if (scrollRafRef.current) return;
    const step = () => {
      const el = scrollRef.current;
      const vel = scrollVelRef.current;
      if (!el || vel === 0) {
        scrollRafRef.current = null;
        return;
      }
      if (isVertical) el.scrollTop += vel;
      else el.scrollLeft += vel;
      updateScrollIndicators();
      scrollRafRef.current = requestAnimationFrame(step);
    };
    scrollRafRef.current = requestAnimationFrame(step);
  };

  const handleBarMouseMove = (e) => {
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const zone = 46;
    let vel = 0;

    if (isVertical) {
      if (e.clientY - rect.top < zone) vel = -6;
      else if (rect.bottom - e.clientY < zone) vel = 6;
    } else {
      if (e.clientX - rect.left < zone) vel = -6;
      else if (rect.right - e.clientX < zone) vel = 6;
    }

    scrollVelRef.current = vel;
    if (vel !== 0) startAutoScrollLoop();
  };

  const handleBarMouseLeave = () => {
    scrollVelRef.current = 0;
    window.electronAPI?.hideBarTooltip?.();
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    window.electronAPI?.hideWindowPreview?.();
  };

  const showLabel = (e, text) => {
    if (!text) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const screenX = window.screenX + rect.left + rect.width / 2;
    const screenY = config.position === 'bottom'
      ? window.screenY + rect.top
      : window.screenY + rect.bottom;
    window.electronAPI?.showBarTooltip?.({ text, screenX, screenY });
  };

  const hideLabel = () => {
    window.electronAPI?.hideBarTooltip?.();
  };

  const showWindowPreview = (e, win) => {
    if (!win) return;
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    const rect = e.currentTarget.getBoundingClientRect();
    const screenX = window.screenX + rect.left + rect.width / 2;
    const screenY = config.position === 'bottom'
      ? window.screenY + rect.top
      : config.position === 'right'
      ? window.screenY + rect.top + rect.height / 2
      : config.position === 'left'
      ? window.screenY + rect.top + rect.height / 2
      : window.screenY + rect.bottom;
    const payload = {
      hwnd: win.hwnd,
      title: win.title,
      proc: win.proc,
      icon: win.icon || null,
      screenX: config.position === 'left' ? window.screenX + rect.right : config.position === 'right' ? window.screenX + rect.left : screenX,
      screenY,
    };
    previewTimerRef.current = setTimeout(() => {
      previewTimerRef.current = null;
      window.electronAPI?.showWindowPreview?.(payload);
    }, 180);
  };

  const hideWindowPreview = () => {
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    window.electronAPI?.hideWindowPreview?.();
  };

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

  const hoverAnim = HOVER_VARIANTS[config.hoverAnimation] || HOVER_VARIANTS.levitate;

  return (
    <div
      className={
        embeddedBottomBar
          ? 'w-full flex items-center justify-center relative py-2 px-3 shrink-0 z-30'
          : 'w-screen h-screen flex items-center justify-center bg-transparent overflow-hidden relative'
      }
    >
      <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none z-50" />

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        style={{
          backgroundColor: `rgba(12, 14, 22, ${config.opacity ?? 0.72})`,
          borderColor: 'rgba(255,255,255,0.18)',
          boxShadow: '0 18px 48px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.18)',
        }}
        className={`relative backdrop-blur-2xl border rounded-[22px] p-1.5 flex items-center ${
          isVertical ? 'flex-col max-h-[96vh]' : embeddedBottomBar ? 'flex-row max-w-[96vw]' : 'flex-row max-w-[98vw]'
        }`}
      >
        {/* Delicate edge overflow indicator lines */}
        {scrollIndicators.prev && (
          <div
            style={{ backgroundColor: config.accentColor || '#22d3ee' }}
            className={`pointer-events-none absolute z-20 opacity-75 rounded-full shadow-[0_0_8px_currentColor] ${
              isVertical ? 'top-1 left-3 right-3 h-[2px]' : 'left-1 top-2.5 bottom-2.5 w-[2px]'
            }`}
          />
        )}
        {scrollIndicators.next && (
          <div
            style={{ backgroundColor: config.accentColor || '#22d3ee' }}
            className={`pointer-events-none absolute z-20 opacity-75 rounded-full shadow-[0_0_8px_currentColor] ${
              isVertical ? 'bottom-1 left-3 right-3 h-[2px]' : 'right-1 top-2.5 bottom-2.5 w-[2px]'
            }`}
          />
        )}

        <div
          ref={scrollRef}
          onScroll={updateScrollIndicators}
          onMouseMove={handleBarMouseMove}
          onMouseLeave={handleBarMouseLeave}
          className={`no-scrollbar flex-1 min-w-0 flex items-center gap-2 px-1 py-0.5 ${
            isVertical ? 'flex-col overflow-y-auto max-h-[84vh]' : 'flex-row overflow-x-auto max-w-[90vw]'
          }`}
        >
          {/* Optional Windows Start Button */}
          {config.showStartButton && (
            <motion.button
              whileHover={hoverAnim}
              animate={getClickAnimate('start')}
              onMouseEnter={(e) => showLabel(e, 'Inicio de Windows')}
              onMouseLeave={hideLabel}
              onClick={(e) => triggerClickAnim('start', e, () => window.electronAPI?.openStartMenu?.())}
              onContextMenu={(e) => {
                e.preventDefault();
                hideLabel();
                window.electronAPI?.openBarContextMenu?.({ kind: 'start' });
              }}
              className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <svg width="17" height="17" viewBox="0 0 16 16" fill="none">
                <rect x="1" y="1" width="6" height="6" rx="1" fill="#38bdf8" />
                <rect x="9" y="1" width="6" height="6" rx="1" fill="#38bdf8" />
                <rect x="1" y="9" width="6" height="6" rx="1" fill="#0284c7" />
                <rect x="9" y="9" width="6" height="6" rx="1" fill="#0284c7" />
              </svg>
            </motion.button>
          )}

          {/* Favorite Apps (Real Icons, name on hover) */}
          {config.showFavorites !== false && (config.favorites || []).length > 0 && (
            <>
              <div className={isVertical ? 'w-6 h-px bg-white/10 shrink-0' : 'w-px h-6 bg-white/10 shrink-0'} />
              {(config.favorites || []).map((fav) => (
                <motion.button
                  key={fav.path}
                  whileHover={hoverAnim}
                  animate={getClickAnimate(`fav-${fav.path}`)}
                  onMouseEnter={(e) => showLabel(e, fav.name)}
                  onMouseLeave={hideLabel}
                  onClick={(e) =>
                    triggerClickAnim(`fav-${fav.path}`, e, () => window.electronAPI?.launchFavoriteApp?.(fav.path))
                  }
                  onContextMenu={(e) => {
                    e.preventDefault();
                    hideLabel();
                    window.electronAPI?.openBarContextMenu?.({
                      kind: 'favorite',
                      path: fav.path,
                      name: fav.name,
                    });
                  }}
                  className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center shrink-0 cursor-pointer overflow-hidden p-1.5"
                >
                  {fav.icon ? (
                    <img src={fav.icon} alt={fav.name} className="w-7 h-7 object-contain pointer-events-none" />
                  ) : (
                    <span className="text-xs font-black text-white">{fav.name.slice(0, 2).toUpperCase()}</span>
                  )}
                </motion.button>
              ))}
            </>
          )}

          {/* Open Windows (Real Icons, name on hover) */}
          {config.showOpenWindows !== false && openWindows.length > 0 && (
            <>
              <div className={isVertical ? 'w-6 h-px bg-white/10 shrink-0' : 'w-px h-6 bg-white/10 shrink-0'} />
              {openWindows.map((win, idx) => {
                const badge = getChromeProfileBadge(win, idx);
                const unread = getUnreadBadge(win);
                const isWa = isWhatsAppWindow(win);
                const useWaFallback = isWa;
                return (
                <motion.button
                  key={win.hwnd}
                  whileHover={hoverAnim}
                  animate={getClickAnimate(`win-${win.hwnd}`)}
                  onMouseEnter={(e) => showWindowPreview(e, win)}
                  onMouseLeave={hideWindowPreview}
                  onClick={(e) => {
                    hideWindowPreview();
                    triggerClickAnim(`win-${win.hwnd}`, e, () => window.electronAPI?.focusOpenWindow?.(win.hwnd));
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    hideWindowPreview();
                    window.electronAPI?.openBarContextMenu?.({
                      kind: 'window',
                      hwnd: win.hwnd,
                      title: win.title,
                      proc: win.proc,
                      exe: win.exe,
                    });
                  }}
                  className={`relative w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer p-1.5 ${
                    win.active
                      ? 'bg-cyan-500/20 border-cyan-400/45'
                      : 'bg-white/5 border-white/10 hover:bg-white/15'
                  }`}
                >
                  {useWaFallback ? (
                    <WhatsAppSvg />
                  ) : win.icon ? (
                    <img src={win.icon} alt={win.proc || win.title} className="w-7 h-7 object-contain pointer-events-none" />
                  ) : (
                    <AppWindow size={18} className={win.active ? 'text-cyan-300' : 'text-white/70'} />
                  )}
                  {unread ? (
                    <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-[9px] font-black text-white flex items-center justify-center border border-black/70 shadow">
                      {unread}
                    </span>
                  ) : badge ? (
                    <span
                      style={{ backgroundColor: badge.color }}
                      className="absolute -top-1 -right-1 w-4 h-4 rounded-full text-[9px] font-black text-black flex items-center justify-center border border-black/60 shadow"
                    >
                      {badge.label}
                    </span>
                  ) : null}
                  {win.active && (
                    <span
                      style={{ backgroundColor: config.accentColor || '#22d3ee' }}
                      className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full"
                    />
                  )}
                </motion.button>
                );
              })}
            </>
          )}

          {/* Tendedero Quick Toggle */}
          <div className={isVertical ? 'w-6 h-px bg-white/10 shrink-0' : 'w-px h-6 bg-white/10 shrink-0'} />
          <motion.button
            whileHover={hoverAnim}
            animate={getClickAnimate('tendedero')}
            onMouseEnter={(e) => showLabel(e, `Tendedero (${tendederoCount})`)}
            onMouseLeave={hideLabel}
            onClick={(e) => triggerClickAnim('tendedero', e, () => window.electronAPI?.toggleTendederoWindow?.())}
            className="relative h-10 px-2.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 flex items-center gap-1.5 text-[11px] font-bold text-cyan-300 shrink-0 cursor-pointer"
          >
            <Camera size={15} />
            {tendederoCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-cyan-500 text-black text-[9px] font-black">
                {tendederoCount}
              </span>
            )}
          </motion.button>

          {/* Bolsa Quick Toggle */}
          <motion.button
            whileHover={hoverAnim}
            animate={getClickAnimate('bolsa')}
            onMouseEnter={(e) => showLabel(e, `Bolsa (${bolsaCount})`)}
            onMouseLeave={hideLabel}
            onClick={(e) => triggerClickAnim('bolsa', e, () => window.electronAPI?.toggleBolsaWindow?.())}
            className="relative h-10 px-2.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 flex items-center gap-1.5 text-[11px] font-bold text-sky-300 shrink-0 cursor-pointer"
          >
            <ShoppingBag size={15} />
            {bolsaCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-sky-400 text-black text-[9px] font-black">
                {bolsaCount}
              </span>
            )}
          </motion.button>

          {/* Open Second-Monitor Dashboard */}
          {!embeddedBottomBar && (
            <motion.button
              whileHover={hoverAnim}
              animate={getClickAnimate('dashboard')}
              onMouseEnter={(e) => showLabel(e, 'Centro de Control (Monitor 2)')}
              onMouseLeave={hideLabel}
              onClick={(e) => triggerClickAnim('dashboard', e, () => window.electronAPI?.openDashboard?.())}
              className="w-10 h-10 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/30 border border-indigo-400/30 flex items-center justify-center text-indigo-300 hover:text-white shrink-0 cursor-pointer"
            >
              <LayoutDashboard size={15} />
            </motion.button>
          )}

          {/* Open MOUSE FIX Control Panel */}
          <motion.button
            whileHover={hoverAnim}
            animate={getClickAnimate('settings')}
            onMouseEnter={(e) => showLabel(e, 'Panel de Configuración (MOUSE FIX)')}
            onMouseLeave={hideLabel}
            onClick={(e) => triggerClickAnim('settings', e, () => window.electronAPI?.openMainWindow?.())}
            className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 flex items-center justify-center text-white/75 hover:text-white shrink-0 cursor-pointer"
          >
            <Settings size={15} />
          </motion.button>

          {/* System Metrics */}
          {metrics && config.showMetrics !== false && (
            <>
              <div className={isVertical ? 'w-6 h-px bg-white/10 shrink-0' : 'w-px h-6 bg-white/10 shrink-0'} />
              <div className={`flex items-center gap-1.5 shrink-0 ${isVertical ? 'flex-col' : 'flex-row'}`}>
                {config.metrics?.net !== false && (
                  pingState?.active ? (() => {
                    const items = pingState.items || [];
                    const activeItems = items.filter((i) => i.active);
                    const primary = items.find((i) => i.id === pingState.selectedId) || activeItems[0] || items[0];
                    const hasAlert = Boolean(pingState.hasAnyAlert);
                    const tooltipText = items
                      .filter((i) => i.active || i.hasAlert)
                      .map((i) => {
                        const icon = i.hasAlert ? '🔴' : '🟢';
                        const msTxt = i.lastMs !== null ? `${i.lastMs}ms` : 'ERR';
                        const extra = i.hasAlert && i.alertReason ? ` - ${i.alertReason}` : ` (${i.lossPct}% pérd)`;
                        return `${icon} ${i.target}: ${msTxt}${extra}`;
                      })
                      .join(' | ');

                    return (
                      <motion.button
                        whileHover={hoverAnim}
                        animate={getClickAnimate('m-net')}
                        onMouseEnter={(e) => showLabel(e, tooltipText || 'Monitor de Ping')}
                        onMouseLeave={hideLabel}
                        onClick={(e) => triggerClickAnim('m-net', e, () => window.electronAPI?.openMonitorPopover?.('net'))}
                        className={`h-10 px-2 rounded-xl border flex items-center gap-1 text-[10px] font-bold tabular-nums cursor-pointer ${
                          hasAlert
                            ? 'bg-rose-500/30 border-rose-400/80 text-rose-100 animate-pulse'
                            : primary?.lastMs > 120
                            ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                            : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                        }`}
                      >
                        <Activity size={12} />
                        <span>
                          {hasAlert
                            ? pingState.alertCount > 1
                              ? `! ${pingState.alertCount} ERR`
                              : 'ERR'
                            : primary?.lastMs !== null && primary?.lastMs !== undefined
                            ? `${primary.lastMs}ms`
                            : 'PING'}
                          {pingState.activeCount > 1 && !hasAlert ? ` · ${pingState.activeCount}` : ''}
                        </span>
                      </motion.button>
                    );
                  })() : (
                    <motion.button
                      whileHover={hoverAnim}
                      animate={getClickAnimate('m-net')}
                      onMouseEnter={(e) => showLabel(e, `Red · ↓ ${formatShortBps(metrics.downBps)} | ↑ ${formatShortBps(metrics.upBps)}`)}
                      onMouseLeave={hideLabel}
                      onClick={(e) => triggerClickAnim('m-net', e, () => window.electronAPI?.openMonitorPopover?.('net'))}
                      className="h-10 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1.5 font-bold tabular-nums cursor-pointer"
                    >
                      <Wifi size={12} className="text-sky-300 shrink-0" />
                      <div className="flex flex-col leading-tight text-[9px] text-left">
                        <span className="text-sky-300">↓{formatShortBps(metrics.downBps)}</span>
                        <span className="text-emerald-300">↑{formatShortBps(metrics.upBps)}</span>
                      </div>
                    </motion.button>
                  )
                )}

                {zabbixState?.enabled && (
                  <motion.button
                    whileHover={hoverAnim}
                    animate={getClickAnimate('m-zbx')}
                    onMouseEnter={(e) =>
                      showLabel(
                        e,
                        zabbixState.hasAlert
                          ? `Zabbix: ${zabbixState.totalProblems} alarma(s) (${zabbixState.criticalCount} críticas)`
                          : zabbixState.lastError
                          ? `Zabbix Error: ${zabbixState.lastError}`
                          : 'Zabbix: Sin alarmas'
                      )
                    }
                    onMouseLeave={hideLabel}
                    onClick={(e) => triggerClickAnim('m-zbx', e, () => window.electronAPI?.openMonitorPopover?.('zabbix'))}
                    className={`h-10 px-2 rounded-xl border flex items-center gap-1 text-[10px] font-bold tabular-nums cursor-pointer ${
                      zabbixState.hasAlert
                        ? 'bg-rose-500/30 border-rose-400/80 text-rose-100 animate-pulse'
                        : zabbixState.lastError
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    }`}
                  >
                    <Activity size={12} />
                    <span>{zabbixState.hasAlert ? `ZBX ${zabbixState.totalProblems}` : 'ZBX'}</span>
                  </motion.button>
                )}

                {controlOttState?.enabled !== false && (
                  <motion.button
                    whileHover={hoverAnim}
                    animate={getClickAnimate('m-tv')}
                    onMouseEnter={(e) =>
                      showLabel(
                        e,
                        controlOttState?.hasAlert
                          ? `Control_OTT: ${controlOttState.totalProblems} falla(s) activa(s)`
                          : controlOttState?.lastError
                          ? `Control_OTT Error: ${controlOttState.lastError}`
                          : 'Control_OTT (TV): Sin fallas'
                      )
                    }
                    onMouseLeave={hideLabel}
                    onClick={(e) => triggerClickAnim('m-tv', e, () => window.electronAPI?.openMonitorPopover?.('tv'))}
                    className={`h-10 px-2 rounded-xl border flex items-center gap-1 text-[10px] font-bold tabular-nums cursor-pointer ${
                      controlOttState?.hasAlert
                        ? 'bg-rose-500/30 border-rose-400/80 text-rose-100 animate-pulse'
                        : controlOttState?.lastError
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    }`}
                  >
                    <Tv size={12} />
                    <span>{controlOttState?.hasAlert ? `TV ${controlOttState.totalProblems}` : 'TV'}</span>
                  </motion.button>
                )}

                {gmailState?.enabled && gmailState?.configured && (
                  <motion.button
                    whileHover={hoverAnim}
                    animate={getClickAnimate('m-gmail')}
                    onMouseEnter={(e) =>
                      showLabel(
                        e,
                        gmailState.hasAlert
                          ? `Gmail (${gmailState.email || 'Cuenta'}): ${gmailState.unreadCount} correo(s) nuevo(s)`
                          : gmailState.lastError
                          ? `Gmail Error: ${gmailState.lastError}`
                          : `Gmail (${gmailState.email || 'Conectado'}): Sin correos nuevos`
                      )
                    }
                    onMouseLeave={hideLabel}
                    onClick={(e) => triggerClickAnim('m-gmail', e, () => window.electronAPI?.openMonitorPopover?.('gmail'))}
                    className={`h-10 px-2 rounded-xl border flex items-center gap-1 text-[10px] font-bold tabular-nums cursor-pointer ${
                      gmailState.hasAlert
                        ? 'bg-rose-500/30 border-rose-400/80 text-rose-100 animate-pulse'
                        : gmailState.lastError
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    }`}
                  >
                    <Mail size={12} />
                    <span>{gmailState.hasAlert ? `MAIL ${gmailState.unreadCount}` : 'MAIL'}</span>
                  </motion.button>
                )}

                {config.metrics?.cpu !== false && (
                  <motion.button
                    whileHover={hoverAnim}
                    animate={getClickAnimate('m-cpu')}
                    onMouseEnter={(e) => showLabel(e, 'Monitor de CPU')}
                    onMouseLeave={hideLabel}
                    onClick={(e) => triggerClickAnim('m-cpu', e, () => window.electronAPI?.openMonitorPopover?.('cpu'))}
                    className="h-10 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1 text-[10px] font-bold text-cyan-300 tabular-nums cursor-pointer"
                  >
                    <Cpu size={12} />
                    <span>{Math.round(metrics.cpuPct || 0)}%</span>
                  </motion.button>
                )}

                {config.metrics?.ram !== false && (
                  <motion.button
                    whileHover={hoverAnim}
                    animate={getClickAnimate('m-ram')}
                    onMouseEnter={(e) => showLabel(e, 'Monitor de Memoria RAM')}
                    onMouseLeave={hideLabel}
                    onClick={(e) => triggerClickAnim('m-ram', e, () => window.electronAPI?.openMonitorPopover?.('ram'))}
                    className="h-10 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1 text-[10px] font-bold text-purple-300 tabular-nums cursor-pointer"
                  >
                    <HardDrive size={12} />
                    <span>{Math.round(metrics.ramPct || 0)}%</span>
                  </motion.button>
                )}

                {config.metrics?.battery !== false && typeof metrics.batteryPct === 'number' && (
                  <motion.button
                    whileHover={hoverAnim}
                    animate={getClickAnimate('m-bat')}
                    onMouseEnter={(e) => showLabel(e, 'Batería y Disco')}
                    onMouseLeave={hideLabel}
                    onClick={(e) => triggerClickAnim('m-bat', e, () => window.electronAPI?.openMonitorPopover?.('battery'))}
                    className="h-10 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center gap-1 text-[10px] font-bold text-emerald-300 tabular-nums cursor-pointer"
                  >
                    <BatteryCharging size={12} />
                    <span>{metrics.batteryPct}%</span>
                  </motion.button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Always-Visible Pinned Clock & Date (outside scroll area) */}
        {config.showClock !== false && (
          <div
            onMouseEnter={(e) =>
              showLabel(
                e,
                weather?.current
                  ? `${weather.current.label} (${weather.current.temp}°C) · Clic para pronóstico 10 días`
                  : 'Clic para pronóstico 10 días'
              )
            }
            onMouseLeave={hideLabel}
            className={`flex items-center shrink-0 ${isVertical ? 'flex-col pt-1.5 mt-1 border-t border-white/10' : 'pl-2 ml-1 border-l border-white/10'}`}
          >
            <ClockWidget
              styleId={config.clockStyle || 'modern-digital'}
              accentColor={config.accentColor || '#22d3ee'}
              isVertical={isVertical}
              weather={weather}
              onClick={() => window.electronAPI?.openWeatherPopover?.()}
            />
          </div>
        )}
      </motion.div>
    </div>
  );
}
