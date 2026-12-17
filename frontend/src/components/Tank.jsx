import { memo } from 'react'

/** Animated water tank. `percent` 0-100, `tone` = ok | warn | danger */
function Tank({ percent = 0, tone = 'ok' }) {
  const p = Math.max(0, Math.min(100, percent))
  // inner tank area is y = 20 ... 220 (200px tall)
  const waterTop = 220 - (p / 100) * 200

  return (
    <svg className={`tank tank--${tone}`} viewBox="0 0 200 240" role="img"
      aria-label={`Tank is ${p.toFixed(0)} percent full`}>
      <defs>
        <clipPath id="tank-clip">
          <rect x="22" y="20" width="156" height="200" rx="26" />
        </clipPath>
        <linearGradient id="water-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" className="water-stop-top" />
          <stop offset="100%" className="water-stop-bottom" />
        </linearGradient>
      </defs>

      {/* tank body */}
      <rect x="22" y="20" width="156" height="200" rx="26" className="tank-body" />

      <g clipPath="url(#tank-clip)">
        <g className="water" style={{ transform: `translateY(${waterTop}px)` }}>
          {/* two waves moving at different speeds give a natural look */}
          <path className="wave wave--back"
            d="M0 6 Q 25 -2 50 6 T 100 6 T 150 6 T 200 6 T 250 6 T 300 6 T 350 6 T 400 6 V 260 H 0 Z" />
          <path className="wave wave--front" fill="url(#water-grad)"
            d="M0 6 Q 25 14 50 6 T 100 6 T 150 6 T 200 6 T 250 6 T 300 6 T 350 6 T 400 6 V 260 H 0 Z" />
        </g>
      </g>

      {/* level marks */}
      {[25, 50, 75].map((m) => (
        <g key={m} className="tick">
          <line x1="22" x2="36" y1={220 - m * 2} y2={220 - m * 2} />
          <text x="40" y={224 - m * 2}>{m}%</text>
        </g>
      ))}

      <rect x="22" y="20" width="156" height="200" rx="26" className="tank-outline" />
    </svg>
  )
}

export default memo(Tank)
