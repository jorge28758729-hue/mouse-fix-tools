import { motion } from 'framer-motion';

function classifyWeather(emoji, label) {
  const txt = `${emoji || ''} ${label || ''}`.toLowerCase();
  if (txt.includes('⛈') || txt.includes('tormenta')) return 'storm';
  if (txt.includes('🌧') || txt.includes('lluvia') || txt.includes('llovizna')) return 'rain';
  if (txt.includes('❄') || txt.includes('nieve')) return 'snow';
  if (txt.includes('🌫') || txt.includes('niebla')) return 'fog';
  if (txt.includes('🌙') || txt.includes('noche')) return 'night';
  if (txt.includes('🌤') || txt.includes('algo nublado') || txt.includes('parcial')) return 'partly';
  if (txt.includes('☁') || txt.includes('nublado')) return 'cloudy';
  return 'sun';
}

export default function WeatherAnimatedIcon({ emoji, label, size = 44, className = '' }) {
  const kind = classifyWeather(emoji, label);

  if (kind === 'sun') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className={`shrink-0 overflow-visible ${className}`}>
        <defs>
          <radialGradient id="sunCore" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fef08a" />
            <stop offset="100%" stopColor="#fbbf24" />
          </radialGradient>
        </defs>
        <motion.g
          animate={{ rotate: 360 }}
          transition={{ duration: 18, repeat: Infinity, ease: 'linear' }}
          style={{ originX: '32px', originY: '32px' }}
        >
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <line
              key={deg}
              x1="32"
              y1="6"
              x2="32"
              y2="13"
              stroke="#fde68a"
              strokeWidth="3"
              strokeLinecap="round"
              transform={`rotate(${deg} 32 32)`}
            />
          ))}
        </motion.g>
        <motion.circle
          cx="32"
          cy="32"
          r="14"
          fill="url(#sunCore)"
          animate={{ scale: [1, 1.07, 1] }}
          transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
          style={{ originX: '32px', originY: '32px', filter: 'drop-shadow(0 0 10px rgba(251, 191, 36, 0.55))' }}
        />
      </svg>
    );
  }

  if (kind === 'night') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className={`shrink-0 overflow-visible ${className}`}>
        <motion.path
          d="M38 14a16 16 0 1 0 14 23 13 13 0 1 1-14-23z"
          fill="#ddd6fe"
          animate={{ rotate: [-3, 3, -3] }}
          transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
          style={{ originX: '32px', originY: '32px', filter: 'drop-shadow(0 0 8px rgba(196, 181, 253, 0.6))' }}
        />
        {[
          { cx: 46, cy: 16, d: 0 },
          { cx: 52, cy: 25, d: 0.7 },
          { cx: 18, cy: 18, d: 1.2 },
        ].map((s, idx) => (
          <motion.circle
            key={idx}
            cx={s.cx}
            cy={s.cy}
            r="2"
            fill="#fef08a"
            animate={{ opacity: [0.3, 1, 0.3], scale: [0.8, 1.25, 0.8] }}
            transition={{ duration: 2.2, delay: s.d, repeat: Infinity }}
          />
        ))}
      </svg>
    );
  }

  if (kind === 'partly') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className={`shrink-0 overflow-visible ${className}`}>
        <motion.g
          animate={{ rotate: 360 }}
          transition={{ duration: 22, repeat: Infinity, ease: 'linear' }}
          style={{ originX: '24px', originY: '24px' }}
        >
          {[0, 60, 120, 180, 240, 300].map((deg) => (
            <line
              key={deg}
              x1="24"
              y1="9"
              x2="24"
              y2="13"
              stroke="#fde68a"
              strokeWidth="2.5"
              strokeLinecap="round"
              transform={`rotate(${deg} 24 24)`}
            />
          ))}
        </motion.g>
        <circle cx="24" cy="24" r="9.5" fill="#fbbf24" />
        <motion.path
          d="M21 44h23a9 9 0 0 0 1-17.9 12 12 0 0 0-23-2.1A8.5 8.5 0 0 0 21 44z"
          fill="#e2e8f0"
          animate={{ x: [-2, 2, -2] }}
          transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
          style={{ filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.25))' }}
        />
      </svg>
    );
  }

  if (kind === 'rain') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className={`shrink-0 overflow-visible ${className}`}>
        <motion.path
          d="M19 37h26a9 9 0 0 0 1-17.9 12 12 0 0 0-23-2.1A8.5 8.5 0 0 0 19 37z"
          fill="#cbd5e1"
          animate={{ x: [-1.5, 1.5, -1.5] }}
          transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
        />
        {[22, 32, 42].map((x, idx) => (
          <motion.line
            key={x}
            x1={x}
            y1="41"
            x2={x - 3}
            y2="51"
            stroke="#7dd3fc"
            strokeWidth="2.8"
            strokeLinecap="round"
            animate={{ y: [0, 7, 0], opacity: [0.25, 1, 0.25] }}
            transition={{ duration: 1.1, delay: idx * 0.28, repeat: Infinity, ease: 'easeIn' }}
          />
        ))}
      </svg>
    );
  }

  if (kind === 'storm') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className={`shrink-0 overflow-visible ${className}`}>
        <motion.path
          d="M19 36h26a9 9 0 0 0 1-17.9 12 12 0 0 0-23-2.1A8.5 8.5 0 0 0 19 36z"
          fill="#94a3b8"
          animate={{ x: [-2, 2, -2] }}
          transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.polygon
          points="34,34 25,47 32,47 28,58 41,43 34,43"
          fill="#fde047"
          animate={{ opacity: [0.2, 1, 0.15, 1, 0.2], scale: [0.95, 1.06, 0.95] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
          style={{ originX: '33px', originY: '45px', filter: 'drop-shadow(0 0 8px rgba(253, 224, 71, 0.8))' }}
        />
        {[20, 44].map((x, idx) => (
          <motion.line
            key={x}
            x1={x}
            y1="40"
            x2={x - 2}
            y2="48"
            stroke="#7dd3fc"
            strokeWidth="2.4"
            strokeLinecap="round"
            animate={{ y: [0, 6, 0], opacity: [0.2, 0.95, 0.2] }}
            transition={{ duration: 0.95, delay: idx * 0.35, repeat: Infinity }}
          />
        ))}
      </svg>
    );
  }

  if (kind === 'snow') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className={`shrink-0 overflow-visible ${className}`}>
        <motion.path
          d="M19 36h26a9 9 0 0 0 1-17.9 12 12 0 0 0-23-2.1A8.5 8.5 0 0 0 19 36z"
          fill="#e2e8f0"
          animate={{ x: [-1.5, 1.5, -1.5] }}
          transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
        />
        {[22, 32, 42].map((x, idx) => (
          <motion.circle
            key={x}
            cx={x}
            cy="43"
            r="2.4"
            fill="#bae6fd"
            animate={{ y: [0, 10, 0], x: [-2, 2, -2], opacity: [0.3, 1, 0.3] }}
            transition={{ duration: 2, delay: idx * 0.4, repeat: Infinity }}
          />
        ))}
      </svg>
    );
  }

  if (kind === 'fog') {
    return (
      <svg width={size} height={size} viewBox="0 0 64 64" className={`shrink-0 overflow-visible ${className}`}>
        {[22, 32, 42].map((y, idx) => (
          <motion.line
            key={y}
            x1="14"
            y1={y}
            x2="50"
            y2={y}
            stroke="#cbd5e1"
            strokeWidth="4"
            strokeLinecap="round"
            animate={{ x: [-3, 3, -3], opacity: [0.45, 0.9, 0.45] }}
            transition={{ duration: 3.5, delay: idx * 0.5, repeat: Infinity, ease: 'easeInOut' }}
          />
        ))}
      </svg>
    );
  }

  // Cloudy default
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={`shrink-0 overflow-visible ${className}`}>
      <motion.path
        d="M25 32h22a7 7 0 0 0 .8-13.9 9.5 9.5 0 0 0-18.3-1.7A6.8 6.8 0 0 0 25 32z"
        fill="#94a3b8"
        animate={{ x: [2, -2, 2] }}
        transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.path
        d="M16 44h27a9 9 0 0 0 1-17.9 12 12 0 0 0-23-2.1A8.5 8.5 0 0 0 16 44z"
        fill="#e2e8f0"
        animate={{ x: [-2, 2, -2] }}
        transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
      />
    </svg>
  );
}
