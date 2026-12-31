import { useId, useState } from 'react'
import type { History } from '../shared/market'
import { exactPrice, money, pct, price, stamp } from './app'

interface ChartProps {
  points: (number | null)[]
  since: number
  asOf: number
  symbol: string
  currency?: string
  history?: History
  candles?: boolean
  average?: boolean
  expanded?: boolean
}

// Local USD simulator only. No historical exchange response passes through this path.
function practiceBars(points: number[]) {
  return points
    .filter((_, i) => i % 3 === 0 && i + 1 < points.length)
    .map((_, i) => {
      const slice = points.slice(i * 3, i * 3 + 4)
      return {
        open: slice[0],
        close: slice.at(-1)!,
        high: Math.max(...slice),
        low: Math.min(...slice),
        final: true,
        volume: 0,
      }
    })
}

export function Chart({
  points,
  since,
  asOf,
  symbol,
  currency = 'USD',
  history,
  candles = false,
  average = false,
  expanded = false,
}: ChartProps) {
  const id = useId()
  const [cursor, setCursor] = useState<number>()
  const rows = history?.candles
  const market = rows?.map((c) => ({
    open: Number(c.open),
    close: Number(c.close),
    high: Number(c.high),
    low: Number(c.low),
    final: c.final,
    volume: Number(c.volume),
  }))
  const values = points.filter((n): n is number => n !== null)
  if (!values.length)
    return (
      <p className="fineprint" role="status">
        Price history unavailable
      </p>
    )
  const last = points.length - 1
  const active = Math.min(cursor ?? last, last)
  const max = market ? Math.max(...market.map((c) => c.high)) : Math.max(...values)
  const min = market ? Math.min(...market.map((c) => c.low)) : Math.min(...values)
  const pad = Math.max((max - min) * 0.12, max * 0.0001, 1e-20)
  const span = max - min + 2 * pad
  const bottom = expanded ? 270 : 132
  const y = (n: number) => ((max + pad - n) * bottom) / span
  const start = rows?.[0].time ?? since
  const end = rows?.at(-1)?.time ?? asOf
  const time = (i: number) => rows?.[i]?.time ?? start + ((end - start) * i) / Math.max(1, last)
  const x = (i: number) =>
    start === end ? (last ? (i / last) * 280 : 140) : ((time(i) - start) * 280) / (end - start)
  const color = values.at(-1)! >= values[0] ? '#38dba1' : '#ff787c'
  const ohlc = candles ? (market ?? practiceBars(values)) : []
  const volumeMax = Math.max(0, ...(market ?? []).map((c) => c.volume))
  const width = Math.min(7, 190 / (history ? 1 + (end - start) / history.intervalMs : ohlc.length || 1))
  const gap = (i: number) => !!history && i > 0 && time(i) - time(i - 1) !== history.intervalMs
  const discontinuous = points.some((n, i) => n === null || gap(i))
  function line(series: (number | null)[]) {
    return series
      .map((v, i) =>
        v === null ? '' : (i === 0 || series[i - 1] == null || gap(i) ? 'M' : 'L') + x(i) + ' ' + y(v),
      )
      .join(' ')
  }
  const sma = average
    ? points.map((_, i) => {
        if (
          i < 9 ||
          rows?.[i]?.final === false ||
          (history && time(i) - time(i - 9) !== 9 * history.intervalMs)
        )
          return null
        const group = points.slice(i - 9, i + 1)
        return group.includes(null) ? null : group.reduce<number>((a, b) => a + b!, 0) / 10
      })
    : []
  const axis = (p: number) => {
    const date = new Date(start + (end - start) * p)
    if (end - start < 240000) return p === 0 ? 'Start' : p === 1 ? 'Now' : ''
    return end - start <= 86400000
      ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString(document.documentElement.lang, { day: 'numeric', month: 'short' })
  }
  function point(clientX: number, node: SVGSVGElement) {
    const rect = node.getBoundingClientRect()
    const pos = ((clientX - rect.left) / rect.width) * 355 - 3
    let nearest = 0
    for (let i = 1; i <= last; i++) if (Math.abs(x(i) - pos) < Math.abs(x(nearest) - pos)) nearest = i
    setCursor(nearest)
  }
  const n = points[active]
  const selected = rows?.[active]
  const label =
    (selected ? exactPrice(selected.close) : n === null ? 'Unavailable' : money(n, 2, currency)) +
    ' · ' +
    stamp(time(active))
  const format = (n: number) =>
    history
      ? n < 0.0001
        ? n.toExponential(3)
        : n.toLocaleString('en-US', { maximumSignificantDigits: 7 })
      : price(n).slice(1)
  const complete = rows?.filter((c) => c.final) ?? []
  const move =
    complete.length > 1 ? (Number(complete.at(-1)!.close) / Number(complete[0].open) - 1) * 100 : null
  return (
    <div className="figure">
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
          if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
            e.preventDefault()
            setCursor(
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? last
                  : Math.min(last, Math.max(0, active + (e.key === 'ArrowRight' ? 1 : -1))),
            )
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
              {format(max + pad - (i * span) / 5)}
            </text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((p) => (
          <text key={p} textAnchor={p === 0 ? 'start' : 'middle'} x={p * 280} y={bottom + 19}>
            {axis(p)}
          </text>
        ))}
        {market &&
          volumeMax > 0 &&
          market.map((v, i) => (
            <rect
              key={i}
              x={x(i) - width / 2}
              y={bottom - (v.volume / volumeMax) * 17}
              height={(v.volume / volumeMax) * 17}
              width={width}
              fill="#80b6ff66"
            />
          ))}
        {candles ? (
          ohlc.map(({ open, close, high, low, final }, i) => {
            const ink = close >= open ? '#31e398' : '#ff665e'
            return (
              <g
                key={i}
                opacity={final ? 1 : 0.55}
                transform={`translate(${history ? x(i) : ((i + 0.5) * 280) / ohlc.length} 0)`}
              >
                <line y1={y(high)} y2={y(low)} stroke={ink} strokeWidth={Math.min(1, width)} />
                <rect
                  x={-width / 2}
                  width={width}
                  y={y(Math.max(open, close))}
                  height={Math.max(1, Math.abs(y(close) - y(open)))}
                  fill={ink}
                />
              </g>
            )
          })
        ) : (
          <>
            {!discontinuous && last > 0 && (
              <path d={line(points) + ' L280 ' + bottom + ' L0 ' + bottom + 'Z'} fill={`url(#${id})`} />
            )}
            <path d={line(points)} stroke={color} fill="none" strokeWidth="2.5" strokeLinejoin="round" />
            {discontinuous &&
              points.map(
                (p, i) => p !== null && <circle key={i} cx={x(i)} cy={y(p)} r="1.5" fill={color} />,
              )}
          </>
        )}
        {average && <path d={line(sma)} stroke="#ffce74" fill="none" strokeWidth="1.5" />}
        {n !== null && (
          <>
            <line y1={y(n)} y2={y(n)} x2="280" stroke={color} strokeDasharray="4 3" />
            <circle cx={x(active)} cy={y(n)} r="3" fill={color} />
          </>
        )}
        {cursor != null && (
          <>
            <line x1={x(active)} x2={x(active)} y2={bottom} stroke="#aabdd6" />
            <rect x="4" width="265" height="22" fill="#17365b" rx="6" />
            <text x="12" y="15">
              {label}
            </text>
          </>
        )}
      </svg>
      {history && (
        <small className="chart-details">
          {history.status === 'stale' && 'Stale history · '}
          {discontinuous && 'Gaps · '}
          {cursor != null && selected ? (
            <>
              O {selected.open} · H {selected.high} · L {selected.low} · C {selected.close}
              {selected.volume !== null && ' · Vol ' + selected.volume}
            </>
          ) : (
            <>
              H {format(max)} · L {format(min)}
              {move !== null && ' · Closed ' + pct(move)}
            </>
          )}
          {selected && !selected.final && ' · Forming'}
          {average && !sma.some((v) => v !== null) && ' · Insufficient SMA data'}
        </small>
      )}
    </div>
  )
}
