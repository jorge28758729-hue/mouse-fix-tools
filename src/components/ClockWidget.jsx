import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';

export const CLOCK_STYLES = [
  { id: 'modern-digital', label: 'Digital Moderno' },
  { id: 'compact-macos', label: 'Clásico macOS' },
  { id: 'analog-classic', label: 'Analógico Clásico' },
  { id: 'analog-minimal', label: 'Analógico Minimal' },
  { id: 'flip-retro', label: 'Flip Retro' },
  { id: 'neon-cyber', label: 'Neón Cyber' },
  { id: 'binary-geek', label: 'Binario Geek' },
  { id: 'emoji-fun', label: 'Divertido Emoji' },
];

const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function pad(n) {
  return String(n).padStart(2, '0');
}

function AnalogFace({ now, minimal, accent }) {
  const sec = now.getSeconds();
  const min = now.getMinutes() + sec / 60;
  const hr = (now.getHours() % 12) + min / 60;
  const secDeg = sec * 6;
  const minDeg = min * 6;
  const hrDeg = hr * 30;

  return (
    <svg width="32" height="32" viewBox="0 0 36 36" className="shrink-0">
      <circle
        cx="18"
        cy="18"
        r="16"
        fill={minimal ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.9)'}
        stroke={minimal ? 'rgba(255,255,255,0.22)' : accent || '#22d3ee'}
        strokeWidth="1.5"
      />
      {!minimal &&
        [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => (
          <line
            key={deg}
            x1="18"
            y1="3.5"
            x2="18"
            y2={deg % 90 === 0 ? '6' : '4.8'}
            stroke="rgba(255,255,255,0.55)"
            strokeWidth={deg % 90 === 0 ? '1.4' : '0.9'}
            transform={`rotate(${deg} 18 18)`}
          />
        ))}
      <line
        x1="18"
        y1="18"
        x2="18"
        y2="9.5"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        transform={`rotate(${hrDeg} 18 18)`}
      />
      <line
        x1="18"
        y1="18"
        x2="18"
        y2="6.5"
        stroke="#cbd5e1"
        strokeWidth="1.5"
        strokeLinecap="round"
        transform={`rotate(${minDeg} 18 18)`}
      />
      <line
        x1="18"
        y1="20"
        x2="18"
        y2="5.5"
        stroke={accent || '#22d3ee'}
        strokeWidth="1"
        strokeLinecap="round"
        transform={`rotate(${secDeg} 18 18)`}
      />
      <circle cx="18" cy="18" r="1.6" fill={accent || '#22d3ee'} />
    </svg>
  );
}

export default function ClockWidget({ styleId = 'modern-digital', accentColor = '#22d3ee', isVertical = false }) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const hh = pad(now.getHours());
  const mm = pad(now.getMinutes());
  const ss = pad(now.getSeconds());
  const dayName = DAYS[now.getDay()];
  const dayNum = now.getDate();
  const monthName = MONTHS[now.getMonth()];
  const dateStr = `${dayName} ${dayNum} ${monthName}`;

  if (styleId === 'analog-classic' || styleId === 'analog-minimal') {
    return (
      <div className={`flex items-center gap-2 px-2 h-10 rounded-xl bg-white/5 border border-white/10 shrink-0 ${isVertical ? 'flex-col h-auto py-1.5' : ''}`}>
        <AnalogFace now={now} minimal={styleId === 'analog-minimal'} accent={accentColor} />
        <div className="flex flex-col leading-tight">
          <span className="text-[11px] font-bold text-white tabular-nums">{hh}:{mm}</span>
          <span className="text-[9px] text-white/55 font-semibold">{dateStr}</span>
        </div>
      </div>
    );
  }

  if (styleId === 'flip-retro') {
    return (
      <div className="flex items-center gap-1.5 px-2 h-10 rounded-xl bg-black/40 border border-white/15 shrink-0">
        <div className="relative px-1.5 py-0.5 rounded bg-zinc-900 border border-white/15 text-xs font-black text-white tabular-nums">
          {hh}
          <div className="absolute inset-x-0 top-1/2 h-px bg-black/60" />
        </div>
        <span className="text-white/40 font-bold text-xs">:</span>
        <div className="relative px-1.5 py-0.5 rounded bg-zinc-900 border border-white/15 text-xs font-black text-white tabular-nums">
          {mm}
          <div className="absolute inset-x-0 top-1/2 h-px bg-black/60" />
        </div>
        {!isVertical && <span className="text-[9px] text-amber-300/80 font-bold ml-1">{dateStr}</span>}
      </div>
    );
  }

  if (styleId === 'neon-cyber') {
    return (
      <div
        style={{ boxShadow: `0 0 12px ${accentColor}33`, borderColor: `${accentColor}66` }}
        className="flex flex-col justify-center px-2.5 h-10 rounded-xl bg-slate-950/80 border shrink-0 leading-tight"
      >
        <div className="font-mono text-xs font-black tracking-wider tabular-nums" style={{ color: accentColor, textShadow: `0 0 8px ${accentColor}` }}>
          {hh}:{mm}<span className="opacity-70 text-[10px]">:{ss}</span>
        </div>
        <div className="font-mono text-[9px] text-fuchsia-300/80 uppercase tracking-widest">{dateStr}</div>
      </div>
    );
  }

  if (styleId === 'binary-geek') {
    const digits = [Math.floor(now.getHours() / 10), now.getHours() % 10, Math.floor(now.getMinutes() / 10), now.getMinutes() % 10];
    return (
      <div className="flex items-center gap-2 px-2.5 h-10 rounded-xl bg-white/5 border border-white/10 shrink-0">
        <div className="flex gap-1">
          {digits.map((d, idx) => (
            <div key={idx} className="flex flex-col gap-0.5">
              {[8, 4, 2, 1].map((bit) => (
                <span
                  key={bit}
                  style={{ backgroundColor: d & bit ? accentColor : 'rgba(255,255,255,0.12)' }}
                  className="w-1.5 h-1.5 rounded-full"
                />
              ))}
            </div>
          ))}
        </div>
        <div className="flex flex-col leading-tight">
          <span className="text-[10px] font-mono font-bold text-white tabular-nums">{hh}:{mm}</span>
          <span className="text-[8px] text-white/50">{dateStr}</span>
        </div>
      </div>
    );
  }

  if (styleId === 'emoji-fun') {
    const h = now.getHours();
    const icon = h >= 6 && h < 12 ? '☀️' : h >= 12 && h < 19 ? '🌤️' : h >= 19 && h < 22 ? '🌆' : '🌙';
    return (
      <div className="flex items-center gap-1.5 px-2.5 h-10 rounded-xl bg-gradient-to-r from-indigo-500/20 via-purple-500/20 to-pink-500/20 border border-white/15 shrink-0">
        <motion.span animate={{ rotate: [0, 10, -10, 0] }} transition={{ duration: 3, repeat: Infinity }} className="text-sm">
          {icon}
        </motion.span>
        <div className="flex flex-col leading-tight">
          <span className="text-xs font-extrabold bg-gradient-to-r from-cyan-300 to-pink-300 bg-clip-text text-transparent tabular-nums">
            {hh}:{mm}
          </span>
          <span className="text-[9px] text-white/65 font-semibold">{dateStr}</span>
        </div>
      </div>
    );
  }

  if (styleId === 'compact-macos') {
    return (
      <div className="flex items-center gap-1.5 px-2.5 h-10 rounded-xl bg-white/5 border border-white/10 shrink-0 text-[11px] font-semibold text-white/90 tabular-nums whitespace-nowrap">
        <span className="text-white/65">{dateStr}</span>
        <span>{hh}:{mm}</span>
      </div>
    );
  }

  // modern-digital (default)
  return (
    <div className="flex flex-col justify-center px-2.5 h-10 rounded-xl bg-white/5 border border-white/10 shrink-0 leading-tight">
      <div className="text-xs font-black text-white tabular-nums tracking-tight">
        {hh}<span style={{ color: accentColor }} className="animate-pulse">:</span>{mm}
        <span className="text-[9px] text-white/45 ml-0.5">{ss}</span>
      </div>
      <div className="text-[9px] font-semibold text-white/55">{dateStr}</div>
    </div>
  );
}
