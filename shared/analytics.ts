import type { Portfolio } from './engine'
import type { History } from './market'

// Descriptive statistics on validated observations, never used to settle money.
export const minimum = {
  sma20: 20,
  ema20: 20,
  rsi14: 15,
  macd: 26,
  signal: 34,
  histogram: 34,
  lowerBand: 20,
  upperBand: 20,
  atr14: 15,
  momentum10: 11,
  return1: 2,
  return20: 21,
  volatility20: 21,
  relativeVolume: 21,
  trend: 20,
  support: 20,
  resistance: 20,
  drawdown: 2,
  maxDrawdown: 2,
} as const
export type Indicator = keyof typeof minimum
export type Trend = 'rising' | 'falling' | 'flat' | 'mixed'
type Reading = number | Trend | null

export interface Observation {
  instrument: string
  indicator: Indicator
  timeframe: number
  value: Reading
  provider: 'wallex'
  dataTimestamp: number | null
  calculatedAt: number
  samples: number
  available: boolean
  limitations: string[]
}
export type Report = Record<Indicator, Observation>

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
const squared = (x: number[]) => {
  const m = mean(x)
  return x.reduce((s, v) => s + (v - m) ** 2, 0)
}
const finite = (x: number) => (Number.isFinite(x) ? x : null)
const precision = (x: number) => Number(x.toPrecision(12))
const decimal = (x: unknown) =>
  typeof x === 'string' && /^(?:0|[1-9]\d{0,19})(?:\.\d{1,24})?$/.test(x) ? Number(x) : NaN
const last = (xs: number[]) => xs[xs.length - 1]
const returns = (xs: number[]) => xs.slice(1).map((x, i) => Math.log(x / xs[i]))
function volatility(xs: number[]) {
  if (xs.length < 21 || !xs.slice(-21).every((x) => x > 0 && Number.isFinite(x))) return null
  return finite(100 * Math.sqrt(squared(returns(xs.slice(-21))) / 19))
}

function smooth(xs: number[], n: number, k = 2 / (n + 1)): number[] {
  if (xs.length < n) return []
  let value = mean(xs.slice(0, n))
  const result = [value]
  for (let i = n; i < xs.length; i++) {
    value += (xs[i] - value) * k
    result.push(value)
  }
  return result
}

interface Bar {
  time: number
  high: number
  low: number
  close: number
  volume: number | null
}

// Work backwards from the latest completed bar. Never bridge a gap or
// interpolate an unavailable observation, even when both endpoints are valid.
function windowOf(h: History, now: number) {
  const bars: Bar[] = []
  const warnings: string[] = []
  const interval = h.intervalMs
  if (
    h.status === 'unavailable' ||
    !Number.isSafeInteger(interval) ||
    interval <= 0 ||
    !Number.isSafeInteger(now)
  ) {
    return { bars, warnings: ['History unavailable.'] }
  }
  if (h.status !== 'live') warnings.push('History is ' + h.status + '.')
  for (const b of h.candles.slice(-366).reverse()) {
    if (!b.final || b.time + interval > now) {
      if (bars.length === 0) continue
      warnings.push('Incomplete interval.')
      break
    }
    const [open, high, low, close] = [b.open, b.high, b.low, b.close].map(decimal)
    if (
      !Number.isSafeInteger(b.time) ||
      b.time <= 0 ||
      (bars.length > 0 && bars[bars.length - 1].time - b.time !== interval) ||
      !(high >= Math.max(open, close) && low > 0 && low <= Math.min(open, close))
    ) {
      warnings.push('History has a gap or invalid bar.')
      break
    }
    const vol = decimal(b.volume)
    bars.push({ time: b.time, high, low, close, volume: vol >= 0 ? vol : null })
  }
  return { bars: bars.reverse(), warnings }
}

export function indicators(instrument: string, history: History, now: number): Report {
  const { bars, warnings } = windowOf(history, now)
  const xs = bars.map((b) => b.close)
  const n = xs.length
  const latest = last(xs)
  const recent = xs.slice(-20)
  const sma = mean(recent)
  const sd = Math.sqrt(squared(recent) / 20)
  const changes = xs.slice(1).map((x, i) => x - xs[i])
  const gains = last(
    smooth(
      changes.map((c) => Math.max(c, 0)),
      14,
      1 / 14,
    ),
  )
  const losses = last(
    smooth(
      changes.map((c) => Math.max(-c, 0)),
      14,
      1 / 14,
    ),
  )
  const fast = smooth(xs, 12)
  const macd = smooth(xs, 26).map((x, i) => fast[i + 14] - x)
  const signal = last(smooth(macd, 9))
  const ranges = bars.slice(1).map((b, i) => Math.max(b.high, xs[i]) - Math.min(b.low, xs[i]))
  const volumes = bars.slice(-21).map((b) => b.volume)
  const volBase = volumes.every((x) => x !== null) ? mean(volumes.slice(0, -1) as number[]) : NaN
  const short = mean(xs.slice(-5))
  const trend =
    Math.min(...recent) === Math.max(...recent)
      ? 'flat'
      : latest > short && short > sma
        ? 'rising'
        : latest < short && short < sma
          ? 'falling'
          : 'mixed'
  let peak = 0,
    drawdown = 0,
    maxDrawdown = 0
  for (const x of xs) {
    peak = Math.max(peak, x)
    drawdown = (x / peak - 1) * 100
    maxDrawdown = Math.min(maxDrawdown, drawdown)
  }
  const values: Record<Indicator, Reading> = {
    sma20: sma,
    ema20: last(smooth(xs, 20)),
    rsi14: gains + losses === 0 ? 50 : (100 * gains) / (gains + losses),
    macd: last(macd),
    signal,
    histogram: last(macd) - signal,
    lowerBand: sma - 2 * sd,
    upperBand: sma + 2 * sd,
    atr14: last(smooth(ranges, 14, 1 / 14)),
    momentum10: latest - xs[n - 11],
    return1: 100 * (latest / xs[n - 2] - 1),
    return20: 100 * (latest / xs[n - 21] - 1),
    volatility20: volatility(xs),
    relativeVolume: volBase > 0 ? bars[n - 1].volume! / volBase : null,
    trend,
    support: Math.min(...bars.slice(-20).map((b) => b.low)),
    resistance: Math.max(...bars.slice(-20).map((b) => b.high)),
    drawdown,
    maxDrawdown,
  }
  const report = {} as Report
  for (const indicator of Object.keys(values) as Indicator[]) {
    const required = minimum[indicator]
    const raw = values[indicator]
    const value =
      n < required
        ? null
        : typeof raw === 'string'
          ? raw
          : typeof raw === 'number' && Number.isFinite(raw)
            ? precision(raw)
            : null
    const limitations = [...warnings]
    if (n < required) limitations.push('Needs ' + required + ' consecutive closed candles.')
    else if (value === null) limitations.push('Missing volume or undefined denominator.')
    const seeded = [
      'ema20',
      'rsi14',
      'macd',
      'signal',
      'histogram',
      'atr14',
      'drawdown',
      'maxDrawdown',
    ].includes(indicator)
    report[indicator] = {
      instrument,
      indicator,
      timeframe: history.intervalMs,
      value,
      provider: 'wallex',
      dataTimestamp: n > 0 ? bars[n - 1].time + history.intervalMs : null,
      calculatedAt: now,
      samples: seeded ? n : Math.min(n, required),
      available: value !== null,
      limitations,
    }
  }
  return report
}

// Pearson correlation of the last 20 paired log returns. Reject divergent
// windows rather than comparing disjoint periods or differently sized bars.
export function correlation(a: History, b: History, now: number): number | null {
  if (a.intervalMs !== b.intervalMs) return null
  const windows = [a, b].map((h) => windowOf(h, now).bars.slice(-21))
  const [l, r] = windows
  if (l.length !== 21 || r.length !== 21 || !l.every((p, i) => p.time === r[i].time)) return null
  const [x, y] = windows.map((w) => returns(w.map((p) => p.close)))
  const mx = mean(x),
    my = mean(y)
  const denominator = Math.sqrt(squared(x) * squared(y))
  if (!denominator || x.every((v) => v === x[0]) || y.every((v) => v === y[0])) return null
  const value = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / denominator
  return precision(Math.max(-1, Math.min(1, value)))
}

export function allocation(p: Portfolio) {
  const complete = p.valuation !== 'partial' && !p.missing?.length && !p.unpriced?.length
  const usable = complete && p.value > 0 && Number.isFinite(p.value)
  const positions = p.holdings
    .map((h) => ({
      symbol: h.symbol,
      value: h.value,
      pnl: h.pnl,
      cost: h.cost,
      returnPercent: h.cost > 0 ? finite((h.pnl / h.cost) * 100) : null,
      weight: usable ? finite((h.value / p.value) * 100) : null,
    }))
    .sort((a, b) => b.value - a.value)
  const exposure = usable ? positions.reduce((sum, h) => sum + h.value, 0) : null
  const history = p.history?.slice(-21)
  return {
    complete,
    positions,
    exposurePercent: exposure !== null ? finite((exposure / p.value) * 100) : null,
    // Herfindahl concentration among invested assets, cash excluded.
    concentration:
      exposure && exposure > 0 ? positions.reduce((sum, h) => sum + (h.value / exposure) ** 2, 0) : null,
    volatility20: history && history.every((x) => x !== null) ? volatility(history) : null,
    realized: p.realized,
    unrealized: complete ? p.unrealized : null,
    returnPercent: complete ? p.pnlPercent : null,
  }
}
