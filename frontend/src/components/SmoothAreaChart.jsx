import { useId, useState } from 'react'
import { faNumber } from '../utils/format.js'
import './smooth-chart.css'

const W = 600
const PAD = { top: 36, right: 24, bottom: 8, left: 24 }

function smoothPath(points) {
  if (points.length === 0) return ''
  let d = `M ${points[0].x} ${points[0].y}`
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]
    const cur = points[i]
    const mid = (prev.x + cur.x) / 2
    d += ` C ${mid} ${prev.y}, ${mid} ${cur.y}, ${cur.x} ${cur.y}`
  }
  return d
}

// data: [{ label, value }] به ترتیب زمانی (قدیمی → جدید، چپ به راست)
export default function SmoothAreaChart({ data, unit = '', ariaLabel = 'نمودار', aspect = 2 }) {
  const gradientId = `chart-fill-${useId().replace(/:/g, '')}`
  const [active, setActive] = useState(null)
  if (!data || data.length === 0) return null

  const H = Math.round(W / aspect)
  const max = Math.max(1, ...data.map((item) => item.value))
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const step = data.length > 1 ? innerW / (data.length - 1) : 0
  const baseY = PAD.top + innerH
  const points = data.map((item, index) => ({
    ...item,
    x: data.length > 1 ? PAD.left + index * step : PAD.left + innerW / 2,
    y: baseY - (item.value / max) * innerH,
  }))
  const line = smoothPath(points)
  const area = `${line} L ${points[points.length - 1].x} ${baseY} L ${points[0].x} ${baseY} Z`
  const current = active === null ? null : points[active]

  return (
    <div className="smooth-chart" role="group" aria-label={ariaLabel}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ aspectRatio: `${W} / ${H}` }} focusable="false">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--accent)', stopOpacity: 0.32 }} />
            <stop offset="100%" style={{ stopColor: 'var(--accent)', stopOpacity: 0 }} />
          </linearGradient>
        </defs>

        {[0.25, 0.5, 0.75, 1].map((fraction) => (
          <line
            key={fraction}
            className="smooth-chart__grid"
            x1={PAD.left}
            x2={W - PAD.right}
            y1={PAD.top + innerH * (1 - fraction)}
            y2={PAD.top + innerH * (1 - fraction)}
          />
        ))}

        <path d={area} fill={`url(#${gradientId})`} />
        <path className="smooth-chart__line" d={line} fill="none" />

        {current && <line className="smooth-chart__guide" x1={current.x} x2={current.x} y1={PAD.top - 8} y2={baseY} />}

        {points.map((point, index) => (
          <g key={`${point.label}-${index}`}>
            <rect
              x={point.x - Math.max(step / 2, 12)}
              y="0"
              width={Math.max(step, 24)}
              height={H}
              fill="transparent"
              onMouseEnter={() => setActive(index)}
              onMouseLeave={() => setActive(null)}
            />
            <circle
              className={index === active ? 'smooth-chart__dot smooth-chart__dot--active' : 'smooth-chart__dot'}
              cx={point.x}
              cy={point.y}
              r={index === active ? 6 : 4}
              tabIndex={0}
              role="img"
              aria-label={`${point.label}: ${faNumber(point.value)} ${unit}`.trim()}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              onMouseEnter={() => setActive(index)}
              onMouseLeave={() => setActive(null)}
            />
          </g>
        ))}
      </svg>

      {current && (
        <div
          className="smooth-chart__tip"
          style={{ left: `${(current.x / W) * 100}%`, top: `${(current.y / H) * 100}%` }}
          aria-hidden="true"
        >
          {faNumber(current.value)} {unit}
        </div>
      )}

      <ul className="smooth-chart__labels" aria-hidden="true">
        {points.map((point, index) => (
          <li key={`${point.label}-${index}`} style={{ left: `${(point.x / W) * 100}%` }}>
            {point.label}
          </li>
        ))}
      </ul>
    </div>
  )
}
