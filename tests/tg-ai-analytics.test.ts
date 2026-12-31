import { describe, expect, it } from 'vitest'
import { allocation, correlation, indicators, minimum, type Indicator } from '../shared/analytics'
import type { Portfolio } from '../shared/engine'
import type { History } from '../shared/market'

const hour = 3_600_000
const now = hour * 500_000
const rising = Array.from({ length: 40 }, (_, i) => i + 1)
function series(values: number[]): History {
  return {
    candles: values.map((x, i) => ({
      time: now - (values.length - i) * hour,
      open: String(x),
      high: String(x + 1),
      low: String(Math.max(x - 1, x / 10)),
      close: String(x),
      volume: '10',
      final: true,
    })),
    intervalMs: hour,
    fetchedAt: now,
    status: 'live',
  }
}
const report = (values: number[]) => indicators('BTC', series(values), now)

describe('calculated analytics on closed OHLCV only', () => {
  it('matches analytical vectors for a unit ramp and independent sample dispersion', () => {
    const rows = report(rising)
    // Linear ramp: an SMA-seeded n-period EMA lags by exactly (n-1)/2.
    // Python statistics.stdev(100*log(i/(i-1)) for i in range(21,41)).
    const expected = {
      sma20: 30.5,
      ema20: 30.5,
      rsi14: 100,
      macd: 7,
      signal: 7,
      histogram: 0,
      lowerBand: 30.5 - 2 * Math.sqrt(33.25),
      upperBand: 30.5 + 2 * Math.sqrt(33.25),
      atr14: 2,
      momentum10: 10,
      return1: 100 / 39,
      return20: 100,
      volatility20: 0.7160981481384814,
      relativeVolume: 1,
      support: 20,
      resistance: 41,
      drawdown: 0,
      maxDrawdown: 0,
    }
    for (const [key, v] of Object.entries(expected)) {
      expect(rows[key as Indicator].value, key).toBeCloseTo(v, 8)
    }
    expect(rows.trend.value).toBe('rising')
    expect(rows.macd).toMatchObject({
      calculatedAt: now,
      dataTimestamp: now,
      instrument: 'BTC',
      indicator: 'macd',
      provider: 'wallex',
      samples: 40,
      timeframe: hour,
      available: true,
      limitations: [],
    })
  })

  it('uses Wilder smoothing after the seed and handles price gaps in ATR', () => {
    // Last 14 deltas alternate +1 and -1 (seed gains=losses=.5).
    // Next +2 gives gains=8.5/14 and losses=6.5/14. TR=3.
    const levels = Array.from({ length: 15 }, (_, i) => 10 + (i % 2))
    expect(report(levels).rsi14.value).toBe(50)
    const rows = report([...levels, 12])
    expect(rows.rsi14.value).toBeCloseTo((100 * 8.5) / 15, 9)
    expect(rows.atr14.value).toBeCloseTo(29 / 14, 9)
    const reverse = report([...rising].reverse())
    expect(reverse.rsi14.value).toBe(0)
    expect(reverse.trend.value).toBe('falling')
    expect(reverse.maxDrawdown.value).toBe(-97.5)
    expect(report([4, 1, 2]).drawdown.value).toBe(-50)
    expect(report([4, 1, 2]).maxDrawdown.value).toBe(-75)
  })

  it('leaves every indicator unavailable below its defined warm-up', () => {
    for (const [key, count] of Object.entries(minimum)) {
      const row = report(rising.slice(0, count - 1))[key as Indicator]
      expect(row.available, key).toBe(false)
      expect(row.value, key).toBeNull()
      expect(row.limitations.length, key).toBeGreaterThan(0)
      expect(report(rising.slice(0, count))[key as Indicator].available, key).toBe(true)
    }
  })

  it('keeps zero change distinct from unavailable volume and constant correlation', () => {
    const marks = series(Array<number>(40).fill(3))
    for (const c of marks.candles) c.volume = '0'
    const rows = indicators('ETH', marks, now)
    expect(rows.volatility20.value).toBe(0)
    expect(rows.trend.value).toBe('flat')
    expect(rows.relativeVolume.value).toBeNull()
    expect(rows.rsi14.value).toBe(50)
    expect(rows.macd.value).toBe(0)
    expect(correlation(marks, marks, now)).toBeNull()
    marks.candles.forEach((c) => (c.volume = '1'))
    marks.candles[39].volume = '0'
    expect(indicators('ETH', marks, now).relativeVolume.value).toBe(0)
    marks.candles[38].volume = null
    expect(indicators('ETH', marks, now).relativeVolume.value).toBeNull()
  })

  it('skips open bars and rejects a gap, malformed close, invalid range and unsupported window', () => {
    const marks = series(rising)
    marks.status = 'stale'
    marks.candles[39].final = false
    const rows = indicators('ETH', marks, now)
    expect(rows.ema20.value).toBe(29.5)
    expect(rows.sma20.dataTimestamp).toBe(now - hour)
    expect(rows.sma20.limitations).toContain('History is stale.')
    for (const change of [
      { time: marks.candles[38].time },
      { time: NaN },
      { close: '0' },
      { close: '1e-5' },
      { close: 'Infinity' },
      { high: '0' },
      { open: '-1' },
      { low: '39' },
      { final: false },
    ]) {
      const broken = structuredClone(marks)
      Object.assign(broken.candles[37], change)
      expect(indicators('ETH', broken, now).sma20.samples).toBe(1)
    }
    expect(indicators('ETH', { ...marks, status: 'unavailable' }, now).trend.value).toBeNull()
    expect(indicators('ETH', { ...marks, intervalMs: -1 }, now).atr14.value).toBeNull()
    expect(indicators('ETH', { ...marks, candles: [] }, now).macd.value).toBeNull()
  })

  it('requires simultaneous return histories with identical observation spacing', () => {
    const a = series(rising),
      b = series(rising.map((x) => Number((1 / x).toFixed(16))))
    expect(correlation(a, a, now)).toBe(1)
    expect(correlation(a, b, now)).toBeCloseTo(-1, 10)
    b.candles.pop()
    expect(correlation(a, b, now)).toBeNull()
    expect(correlation(a, { ...a, intervalMs: hour * 2 }, now)).toBeNull()
    expect(correlation(a, series([1, 2, 3]), now)).toBeNull()
  })

  it('keeps exposure, position returns and concentration account-specific and suppresses partial totals', () => {
    const p: Portfolio = {
      cash: 200,
      value: 1000,
      pnl: 100,
      pnlPercent: 100 / 9,
      realized: -50,
      unrealized: 150,
      history: rising,
      points: rising,
      since: now - hour,
      asOf: now,
      holdings: [
        { symbol: 'ETH', value: 200, cost: 250, price: 200, quantity: 1, pnl: -50, pnlPercent: -20 },
        { symbol: 'BTC', value: 600, cost: 400, price: 600, quantity: 1, pnl: 200, pnlPercent: 50 },
      ],
    }
    const a = allocation(p)
    expect(a.positions.map((h) => [h.symbol, h.weight, h.returnPercent])).toEqual([
      ['BTC', 60, 50],
      ['ETH', 20, -20],
    ])
    expect(a.exposurePercent).toBe(80)
    expect(a.volatility20).toBeCloseTo(0.7160981481, 8)
    expect(a.concentration).toBe(0.625)
    const partial = allocation({ ...p, valuation: 'partial', history: [...rising, null] })
    expect(partial).toMatchObject({
      realized: -50,
      unrealized: null,
      returnPercent: null,
      concentration: null,
      volatility20: null,
      exposurePercent: null,
    })
    expect(partial.positions.every((h) => h.weight === null)).toBe(true)
    expect(allocation({ ...p, holdings: [], value: 0 }).concentration).toBeNull()
  })
})
