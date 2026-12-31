import { useId, useState } from 'react'
import { price } from './app'

interface ChartProps {
  points: number[]
  since: number
  asOf: number
  symbol: string
  candles?: boolean
  average?: boolean
  expanded?: boolean
}
// Group consecutive source ticks. All four OHLC values come from the
// same simulated price series as the line and the latest reference price.
function bars(points: number[]) {
  return points
    .filter((_, i) => i % 3 === 0 && i + 1 < points.length)
    .map((_, i) => {
      const slice = points.slice(i * 3, i * 3 + 4)
      return {
        open: slice[0],
        close: slice[slice.length - 1],
        high: Math.max(...slice),
        low: Math.min(...slice),
      }
    })
}
export function Chart({
  points,
  since,
  asOf,
  symbol,
  candles = false,
  average = false,
  expanded = false,
}: ChartProps) {
  const id = useId()
  const [cursor, setCursor] = useState<number>()
  const last = points.length - 1
  const active = Math.min(cursor ?? last, last)
  const max = Math.max(...points),
    min = Math.min(...points)
  const pad = Math.max((max - min) * 0.12, max * 0.0001, 0.00001)
  const span = max - min + 2 * pad
  const bottom = expanded ? 270 : 132
  const y = (n: number) => ((max + pad - n) * bottom) / span
  const x = (i: number) => (i * 280) / last
  const line = points.map((n, i) => [x(i), y(n)].join(',')).join(' ')
  const color = points[last] >= points[0] ? '#38dba1' : '#ff787c'
  const ohlc = candles ? bars(points) : []
  const stamp = (p: number) => {
    const date = new Date(since + (asOf - since) * p)
    if (asOf - since < 240000) return p === 0 ? 'Start' : p === 1 ? 'Now' : ''
    return asOf - since <= 86400000
      ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString(document.documentElement.lang, { day: 'numeric', month: 'short' })
  }
  function point(clientX: number, node: SVGSVGElement) {
    const rect = node.getBoundingClientRect()
    setCursor(
      Math.max(
        0,
        Math.min(last, Math.round(((((clientX - rect.left) / rect.width) * 350) / 280) * last)),
      ),
    )
  }
  const label = price(points[active]) + ' · ' + stamp(active / last)
  return (
    <svg
      className="chart"
      viewBox={`-3 -10 355 ${bottom + 38}`}
      role="slider"
      tabIndex={0}
      aria-label={symbol + ' chart'}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={active}
      aria-valuetext={label}
      onPointerDown={(e) => point(e.clientX, e.currentTarget)}
      onPointerMove={(e) => {
        if (e.buttons || e.pointerType === 'mouse') point(e.clientX, e.currentTarget)
      }}
      onPointerLeave={() => setCursor(undefined)}
      onBlur={() => setCursor(undefined)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setCursor(undefined)
        if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
          e.preventDefault()
          setCursor(Math.min(last, Math.max(0, active + (e.key === 'ArrowRight' ? 1 : -1))))
        }
      }}
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={color} stopOpacity=".32" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {Array.from({ length: 6 }, (_, i) => (
        <g key={i}>
          <path
            d={`M${i * 56} 0v${bottom}M0 ${(i * bottom) / 5}h280`}
            stroke="#21405d"
            strokeWidth=".75"
          />
          <text x="349" textAnchor="end" y={(i * bottom) / 5 + 4}>
            {price(max + pad - (i * span) / 5).slice(1)}
          </text>
        </g>
      ))}
      {[0, 0.25, 0.5, 0.75, 1].map((p) => (
        <text key={p} textAnchor={p === 0 ? 'start' : 'middle'} x={p * 280} y={bottom + 19}>
          {stamp(p)}
        </text>
      ))}
      {candles ? (
        ohlc.map(({ open, close, high, low }, i) => {
          const ink = close >= open ? '#31e398' : '#ff665e'
          return (
            <g key={i} transform={`translate(${((i + 0.5) * 280) / ohlc.length} 0)`}>
              <line y1={y(high)} y2={y(low)} stroke={ink} />
              <rect
                x="-2.45"
                width="4.9"
                y={y(Math.max(open, close))}
                height={Math.max(1, Math.abs(y(close) - y(open)))}
                fill={ink}
              />
            </g>
          )
        })
      ) : (
        <>
          <polygon points={`0,${bottom} ${line} 280,${bottom}`} fill={`url(#${id})`} />
          <polyline points={line} stroke={color} fill="none" strokeWidth="2.6" strokeLinejoin="round" />
        </>
      )}
      {average && (
        <polyline
          points={points
            .map((_, i) => {
              const chunk = points.slice(Math.max(0, i - 9), i + 1)
              return [x(i), y(chunk.reduce((a, b) => a + b, 0) / chunk.length)].join(',')
            })
            .join(' ')}
          stroke="#ffce74"
          fill="none"
          strokeWidth="1.5"
        />
      )}
      <line
        y1={y(points[active])}
        y2={y(points[active])}
        x2="280"
        stroke={color}
        strokeDasharray="4 3"
      />
      <circle cx={x(active)} cy={y(points[active])} r="3" fill={color} />
      {cursor != null && (
        <>
          <line x1={x(active)} x2={x(active)} y2={bottom} stroke="#aabdd6" />
          <rect x="4" width="149" height="22" fill="#17365b" rx="6" />
          <text x="12" y="15">
            {label}
          </text>
        </>
      )}
    </svg>
  )
}
