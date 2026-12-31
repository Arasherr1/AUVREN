import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMarket } from '../serverless/market/service'
import { catalogue, candles, decimal, depth, historyQuery, trades } from '../serverless/market/wallex'
import { durationMs, marketRanges } from '../shared/engine'
import { fixtureMarket } from './tg-fixture'

const now = Date.UTC(2026, 11, 31, 15, 12, 30)
const ticker = {
  base_asset: 'BTC',
  quote_asset: 'USDT',
  symbol: 'BTCUSDT',
  price: '100.0100',
  is_spot: true,
  amount_precision: 8,
  price_precision: 2,
  en_base_asset: 'Bitcoin',
  change_24h: -3.1,
  volume_24h: 0.00000012,
}
const trade = {
  symbol: 'BTCUSDT',
  price: '101.0700000000000000',
  quantity: '0.05',
  timestamp: new Date(now - 2500).toISOString(),
}
const payload = (result: unknown) => ({ success: true, result })
const tickers = (...markets: unknown[]) => catalogue(payload({ markets }), now)
const recent = (...latestTrades: unknown[]) => trades(payload({ latestTrades }), 'BTCUSDT', now)

describe('Wallex public data contracts', () => {
  it('retains decimal precision and strips padding without floating-point settlement', () => {
    expect(decimal('888899997777666655.12345678901234567800')).toBe(
      '888899997777666655.123456789012345678',
    )
    expect(decimal('0.000000000000000001')).toBe('0.000000000000000001')
    expect(decimal('0.000', true)).toBe('0')
    for (const bad of [
      -1,
      1,
      NaN,
      Infinity,
      {},
      null,
      '',
      '0',
      '.1',
      '-0.0001',
      '01',
      '+1',
      '1e-8',
      '0.0000000000000000001',
      'NaN',
      'Infinity',
      '1.0 ',
      '1000000000000000000',
    ]) {
      expect(decimal(bad)).toBeNull()
    }
  })
  it('derives IDs from reviewed spot pairs, excludes unsupported, duplicate and unpriced rows', () => {
    expect(tickers(ticker)).toEqual([
      expect.objectContaining({
        instrumentId: 'wallex:BTCUSDT',
        providerId: 'BTCUSDT',
        quoteAsset: 'USDT',
        baseAsset: 'BTC',
        lastPrice: '100.01',
        volume24h: '0.00000012',
        low24h: null,
        high24h: null,
        sourceTimestamp: null,
        status: 'delayed',
        fetchedAt: now,
        pricePrecision: 2,
        quantityPrecision: 8,
        change24hPercent: -3.1,
        enabled: true,
      }),
    ])
    expect(tickers(ticker, ticker)).toEqual([])
    for (const fields of [
      { base_asset: 'AAPLX', symbol: 'AAPLXUSDT' },
      { quote_asset: 'TMN', symbol: 'BTCTMN' },
      { is_usdt_based: false },
      { is_spot: false },
      { base_asset: 'BTC&x=1' },
      { symbol: 'ETHUSDT' },
      { price: '' },
      { price: '-1' },
      { price: Infinity },
      { price: '1e-4' },
      { price: 0.02 },
    ])
      expect(tickers({ ...ticker, ...fields })).toEqual([])
    expect(
      tickers({ ...ticker, change_24h: null, price_precision: 19, en_base_asset: '<script>' })[0],
    ).toMatchObject({ name: 'BTC', enabled: false, pricePrecision: null, change24hPercent: null })
    expect(() => tickers(...Array(2001).fill(ticker))).toThrow()
    expect(() => catalogue({ success: false, result: { markets: [ticker] } }, now)).toThrow()
  })
  it('sorts timestamped trades and rejects any invalid row instead of trading a prior price', () => {
    expect(recent({ ...trade, timestamp: new Date(now - 12000).toISOString() }, trade)[0]).toEqual({
      price: '101.07',
      timestamp: now - 2500,
      quantity: '0.05',
    })
    for (const fields of [
      { symbol: 'BTCTMN' },
      { quantity: '0' },
      { price: '0' },
      { price: '123USD' },
      { timestamp: now },
      { timestamp: '2026-02-31T12:01:00Z' },
      { timestamp: '2026-01-01' },
      { timestamp: new Date(now + 5001).toISOString() },
    ])
      expect(() => recent({ ...trade, ...fields }, trade)).toThrow()
  })
  it('bounds display-only order book levels', () => {
    const level = { price: 12.9, quantity: 0.00000001 }
    const book = depth(payload({ ask: [level], bid: Array(45).fill(level) }))
    expect(book.bid).toHaveLength(20)
    expect(book.ask).toEqual([{ price: '12.9', quantity: '0.00000001' }])
    expect(() => depth(payload({ ask: [{ ...level, quantity: -1 }], bid: [] }))).toThrow()
  })
})

describe('Wallex OHLCV', () => {
  const origin = (now - 30000) / 1000
  const start = (origin - 3600) * 1000
  const bar = (...offsets: number[]) => ({
    s: 'ok',
    t: offsets.map((n) => origin + n * 60),
    o: offsets.map(() => '2'),
    h: offsets.map(() => '3'),
    l: offsets.map(() => '1'),
    c: offsets.map(() => '2.5'),
    v: offsets.map(() => '0'),
  })
  const read = (input: unknown) => candles(input, start, now, 60000)
  it('respects seconds, ascending UTC opens, gaps, exact bounds and partial candles', () => {
    const rows = read(bar(0, -4, -1, -1, -61, 1))
    expect(rows.map((c) => [c.time, c.final])).toEqual([
      [(origin - 240) * 1000, true],
      [(origin - 60) * 1000, true],
      [origin * 1000, false],
    ])
    expect(rows[0]).toMatchObject({ open: '2', high: '3', low: '1', close: '2.5', volume: '0' })
    expect(read({ ...bar(-2, -2), c: ['2.5', '2.6'] })).toEqual([])
    expect(read({ ...bar(-2), v: [null] })[0].volume).toBeNull()
    expect(read(bar())).toEqual([])
  })
  it('never interpolates invalid data, never accepts mismatched arrays or wrong resolutions', () => {
    for (const bad of [
      { t: [now] },
      { c: ['3.1'] },
      { o: ['0.99'] },
      { v: ['-1'] },
      { o: [NaN] },
      { h: ['1e10'] },
    ])
      expect(read({ ...bar(-1), ...bad })).toEqual([])
    expect(() => read({ ...bar(-1), v: [] })).toThrow()
    expect(() => read({ s: 'error' })).toThrow()
    expect(() => read({ ...bar(-1), t: [origin - 1] })).toThrow()
    expect(() => read(bar(...Array(513).fill(0)))).toThrow()
  })
  it('uses only verified provider resolutions and exact window boundaries', () => {
    expect(
      marketRanges.map((range) => {
        const { path, intervalMs, from } = historyQuery('BTCUSDT', range, now)
        const q = new URLSearchParams(path.split('?')[1])
        expect(q.get('symbol')).toBe('BTCUSDT')
        expect(q.get('from')).toBe(String(from / 1000))
        expect(q.get('to')).toBe(String(now / 1000))
        expect(from).toBe(now - (now % intervalMs) - durationMs[range])
        return q.get('resolution')
      }),
    ).toEqual(['1', '1', '60', '60', '1D', '1D'])
  })
})

describe('TG shared Wallex cache and failure policy', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  it('coalesces simultaneous calls, memoizes across requests, distinguishes source and fetch times', async () => {
    const runtime = fixtureMarket()
    const multiple = await Promise.all(
      Array.from({ length: 40 }, () => createMarket(runtime).snapshot('BTC')),
    )
    expect(
      multiple.every(
        (m) => m?.status === 'live' && m.sourceTimestamp === now - 2000 && m.fetchedAt === now,
      ),
    ).toBe(true)
    expect(runtime.feed.calls).toEqual(['/hector/web/v1/markets', '/v1/trades'])
    await createMarket({ ...runtime, cache: { ...runtime.cache } }).snapshot('BTC')
    expect(runtime.feed.calls).toHaveLength(2)
    const list = await createMarket(runtime).list()
    expect(list[0]).toMatchObject({ status: 'delayed', sourceTimestamp: null })
    expect(list[0].spark).toHaveLength(24)
    expect(runtime.feed.calls.filter((path) => path === '/v1/udf/history')).toHaveLength(2)
    await createMarket(runtime).list()
    expect(runtime.feed.calls).toHaveLength(4)
    const day = await createMarket(runtime).history('BTC', '1D')
    expect(day.candles.filter((c) => c.final).map((c) => Number(c.close))).toEqual(list[0].spark)
    expect(runtime.feed.calls).toHaveLength(4)
  })
  it('limits simultaneous outbound calls independently of the number of users', async () => {
    const runtime = fixtureMarket()
    const bases = (await createMarket(runtime).marks()).slice(0, 8).map((asset) => asset.baseAsset)
    expect(bases).toHaveLength(8)
    let release!: () => void
    const paused = new Promise<void>((resolve) => {
      release = resolve
    })
    let count = 0
    const market = createMarket({
      ...runtime,
      fetch: async (url, options) => {
        count++
        await paused
        return runtime.fetch(url, options)
      },
    })
    const requests = Promise.all(bases.map((base) => market.snapshot(base)))
    await new Promise((resolve) => setImmediate(resolve))
    expect(count).toBe(4)
    release()
    const snapshots = await requests
    expect(snapshots.filter((m) => m?.status === 'live')).toHaveLength(4)
    expect(snapshots.filter((m) => m?.status === 'delayed' && !m.enabled)).toHaveLength(4)
  })

  it('fails closed on exhausted budget and unavailable shared cache', async () => {
    const runtime = fixtureMarket()
    runtime.cache.incr = async () => 61
    expect(await createMarket(runtime).marks()).toEqual([])
    runtime.cache.get = async () => {
      throw Error('Cache offline')
    }
    expect(await createMarket(runtime).marks()).toEqual([])
    expect(runtime.feed.calls).toEqual([])
  })

  it('does not authorize an out-of-grid price or turn a catalogue ticker into a trade', async () => {
    const runtime = fixtureMarket()
    const market = createMarket({
      ...runtime,
      fetch: async (url, options) => {
        if (url.includes('/v1/trades'))
          return new Response(JSON.stringify(payload({ latestTrades: [{ ...trade, price: '10.001' }] })))
        return runtime.fetch(url, options)
      },
    })
    expect(await market.snapshot('BTC')).toMatchObject({ status: 'delayed', enabled: false })
  })

  it('coalesces across isolates with a lease and returns no synthetic cold value', async () => {
    const runtime = fixtureMarket()
    const other = { ...runtime, cache: { ...runtime.cache } }
    const results = await Promise.all([
      createMarket(runtime).snapshot('BTC'),
      createMarket(other).snapshot('BTC'),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(runtime.feed.calls).toHaveLength(2)
    expect((await createMarket(other).snapshot('BTC'))?.status).toBe('live')
  })
  it('blocks stale prices and future trades even on HTTP success', async () => {
    const runtime = fixtureMarket()
    for (const [age, status] of [
      [29999, 'live'],
      [30000, 'delayed'],
      [300000, 'stale'],
      [-5001, 'delayed'],
    ] as const) {
      runtime.feed.reset()
      runtime.feed.age = age
      const asset = await createMarket(runtime).snapshot('BTC')
      expect(asset).toMatchObject({ status, enabled: status === 'live' })
      if (age < 0) expect(asset?.sourceTimestamp).toBeNull()
    }
  })
  it('isolates outages, keeps old timestamps, recovers and expires stale entries', async () => {
    const runtime = fixtureMarket()
    const market = createMarket(runtime)
    const first = await market.snapshot('BTC')
    const chart = await market.history('BTC', '1H')
    runtime.feed.fail = true
    vi.setSystemTime(now + 40000)
    expect(await market.snapshot('BTC')).toMatchObject({ ...first, status: 'stale', enabled: false })
    expect(await market.history('BTC', '1H')).toEqual({ ...chart, status: 'stale' })
    expect((await market.list())[0]).toMatchObject({ status: 'stale', enabled: false })
    runtime.feed.fail = false
    vi.setSystemTime(now + 50000)
    expect((await market.snapshot('BTC'))?.status).toBe('live')
    runtime.feed.fail = true
    vi.setSystemTime(now + 1_000_000)
    expect(await market.list()).toEqual([])
    expect(await market.snapshot('BTC')).toBeNull()
    expect(await market.history('BTC', '1H')).toMatchObject({ candles: [], status: 'unavailable' })
  })
  it('respects provider Retry-After, does not retry on demand during pause', async () => {
    const runtime = fixtureMarket()
    const fetch = vi.fn(async () => new Response('', { status: 429, headers: { 'retry-after': '47' } }))
    const market = createMarket({ ...runtime, fetch })
    expect(await market.list()).toEqual([])
    vi.setSystemTime(now + 46000)
    expect(await market.snapshot('ETH')).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
    vi.setSystemTime(now + 48000)
    await market.list()
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('fails closed on invalid content, redirects, oversized bodies, timeout and network errors', async () => {
    for (const fetch of [
      async () => new Response('bad data'),
      async () =>
        new Response(JSON.stringify(payload({ markets: [ticker] })), {
          headers: { 'content-length': '1500001' },
        }),
      async () =>
        new Response(JSON.stringify({ ...payload({ markets: [ticker] }), junk: 'X'.repeat(1500001) })),
      async () => ({
        ok: true,
        status: 200,
        url: 'https://example.org/',
        text: async () => JSON.stringify(payload({ markets: [ticker] })),
      }),
      async () => {
        vi.setSystemTime(Date.now() + 8001)
        return new Response(JSON.stringify(payload({ markets: [ticker] })))
      },
      async () => {
        throw Error('Network failure')
      },
    ])
      expect(await createMarket({ ...fixtureMarket(), fetch }).list()).toEqual([])
  })
  it('derives paths only from approved catalogue entries and rejects arbitrary input', async () => {
    const runtime = fixtureMarket()
    const market = createMarket(runtime)
    for (const base of [
      'BTC?symbol=ETH',
      'BTC#',
      'https://example.org',
      'BTC\n',
      'BTC/',
      'TOOLONG'.repeat(8),
    ]) {
      expect(await market.snapshot(base)).toBeNull()
      expect(await market.orderBook(base)).toBeNull()
      expect(await market.recentTrades(base)).toBeNull()
      expect((await market.history(base, '1Y')).status).toBe('unavailable')
    }
    await expect(market.history('BTC', '__proto__' as '1Y')).rejects.toThrow()
    expect(runtime.feed.calls).toHaveLength(0)
    expect(await market.snapshot('AAPL')).toBeNull()
    expect(runtime.feed.calls).toEqual(['/hector/web/v1/markets'])
  })
  it('does not finalize the current candle when the response crosses a boundary', async () => {
    const runtime = fixtureMarket()
    const fetch = runtime.fetch
    vi.setSystemTime(now + 29_000)
    runtime.fetch = async (url, options) => {
      const response = await fetch(url, options)
      if (url.includes('/udf/history')) vi.setSystemTime(now + 31_000)
      return response
    }
    const history = await createMarket(runtime).history('BTC', '1H')
    expect(history.fetchedAt).toBe(now + 31_000)
    expect(history.candles.at(-1)).toMatchObject({ time: now - 30_000, final: false })
  })
  it('never promotes a cached partial candle by clock passage and caches a full year below the TG per-value limit', async () => {
    const runtime = fixtureMarket()
    const originalSet = runtime.cache.set
    const bytes: number[] = []
    runtime.cache.set = (key, value, options) => {
      bytes.push(Buffer.byteLength(JSON.stringify(value)))
      return originalSet(key, value, options)
    }
    const market = createMarket(runtime)
    vi.setSystemTime(Date.UTC(2026, 11, 31, 23, 59, 58))
    const chart = await market.history('BTC', '1Y')
    expect(chart.candles).toHaveLength(366)
    expect(chart.candles.at(-1)?.final).toBe(false)
    vi.setSystemTime(Date.UTC(2027, 0, 1, 0, 0, 1))
    expect(await market.history('BTC', '1Y')).toEqual(chart)
    expect(Math.max(...bytes)).toBeLessThan(64000)
  })
})
