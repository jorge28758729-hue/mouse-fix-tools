// Animated weather icons using pure CSS keyframes (transform/opacity only).
// CSS animations run on the compositor thread and pause automatically when the
// window is hidden, unlike per-frame JS animation (framer-motion on SVG attrs).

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

const CLOUD_BIG = 'M19 37h26a9 9 0 0 0 1-17.9 12 12 0 0 0-23-2.1A8.5 8.5 0 0 0 19 37z';

function Svg({ size, className, children }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={`wx-icon shrink-0 overflow-visible ${className}`}>
      {children}
    </svg>
  );
}

export default function WeatherAnimatedIcon({ emoji, label, size = 44, className = '' }) {
  const kind = classifyWeather(emoji, label);

  if (kind === 'sun') {
    return (
      <Svg size={size} className={className}>
        <g className="wx-spin">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <line
              key={deg}
              x1="32" y1="6" x2="32" y2="13"
              stroke="#fde68a" strokeWidth="3" strokeLinecap="round"
              transform={`rotate(${deg} 32 32)`}
            />
          ))}
        </g>
        <circle className="wx-pulse" cx="32" cy="32" r="14" fill="#fcd34d" />
      </Svg>
    );
  }

  if (kind === 'night') {
    return (
      <Svg size={size} className={className}>
        <path className="wx-rock" d="M38 14a16 16 0 1 0 14 23 13 13 0 1 1-14-23z" fill="#ddd6fe" />
        <circle className="wx-twinkle" cx="46" cy="16" r="2" fill="#fef08a" />
        <circle className="wx-twinkle wx-d2" cx="52" cy="25" r="2" fill="#fef08a" />
        <circle className="wx-twinkle wx-d3" cx="18" cy="18" r="2" fill="#fef08a" />
      </Svg>
    );
  }

  if (kind === 'partly') {
    return (
      <Svg size={size} className={className}>
        <g className="wx-spin-slow">
          {[0, 60, 120, 180, 240, 300].map((deg) => (
            <line
              key={deg}
              x1="24" y1="9" x2="24" y2="13"
              stroke="#fde68a" strokeWidth="2.5" strokeLinecap="round"
              transform={`rotate(${deg} 24 24)`}
            />
          ))}
        </g>
        <circle cx="24" cy="24" r="9.5" fill="#fbbf24" />
        <path className="wx-drift" d="M21 44h23a9 9 0 0 0 1-17.9 12 12 0 0 0-23-2.1A8.5 8.5 0 0 0 21 44z" fill="#e2e8f0" />
      </Svg>
    );
  }

  if (kind === 'rain' || kind === 'storm') {
    const isStorm = kind === 'storm';
    return (
      <Svg size={size} className={className}>
        <path className="wx-drift" d={CLOUD_BIG} fill={isStorm ? '#94a3b8' : '#cbd5e1'} />
        {isStorm && (
          <polygon className="wx-flash" points="34,34 25,47 32,47 28,58 41,43 34,43" fill="#fde047" />
        )}
        {(isStorm ? [20, 44] : [22, 32, 42]).map((x, idx) => (
          <line
            key={x}
            className={`wx-drop wx-d${idx + 1}`}
            x1={x} y1="41" x2={x - 3} y2="50"
            stroke="#7dd3fc" strokeWidth="2.6" strokeLinecap="round"
          />
        ))}
      </Svg>
    );
  }

  if (kind === 'snow') {
    return (
      <Svg size={size} className={className}>
        <path className="wx-drift" d={CLOUD_BIG} fill="#e2e8f0" />
        {[22, 32, 42].map((x, idx) => (
          <circle key={x} className={`wx-flake wx-d${idx + 1}`} cx={x} cy="43" r="2.4" fill="#bae6fd" />
        ))}
      </Svg>
    );
  }

  if (kind === 'fog') {
    return (
      <Svg size={size} className={className}>
        {[22, 32, 42].map((y, idx) => (
          <line
            key={y}
            className={`wx-drift wx-d${idx + 1}`}
            x1="14" y1={y} x2="50" y2={y}
            stroke="#cbd5e1" strokeWidth="4" strokeLinecap="round" opacity="0.75"
          />
        ))}
      </Svg>
    );
  }

  return (
    <Svg size={size} className={className}>
      <path className="wx-drift-rev" d="M25 32h22a7 7 0 0 0 .8-13.9 9.5 9.5 0 0 0-18.3-1.7A6.8 6.8 0 0 0 25 32z" fill="#94a3b8" />
      <path className="wx-drift" d="M16 44h27a9 9 0 0 0 1-17.9 12 12 0 0 0-23-2.1A8.5 8.5 0 0 0 16 44z" fill="#e2e8f0" />
    </Svg>
  );
}
