import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialCommunity } from '../serverless/community'
import { initialTrading, trade, type TradingState } from '../serverless/engine'
import { initializeLive, initialLiveTrading, liveTrade } from '../serverless/finance/live'
import { create, load, store, type State } from '../serverless/store'
import type { Order, Orders, Portfolio, Quote } from '../shared/engine'
import type { History, MarketDataProvider, MarketSnapshot } from '../shared/market'
import {
  assetScale,
  decimalAtoms,
  displayAtoms,
  paperFeeCents,
  unitsForAmount,
  valueCents,
} from '../shared/precision'
import { createRuntime } from './tg-local'

describe('fixed precision for Wallex quotations', () => {
  it('keeps base-10 ticks and exact large products independent of JS display numbers', () => {
    const price = decimalAtoms('0.000000012345678901')!
    const size = decimalAtoms('10000000000.000000000000000001')!
    expect(price).toBe(12345678901n)
    expect(displayAtoms(size)).toBe('10000000000.000000000000000001')
    expect(valueCents(size, price)).toBe(12346n)
    expect(valueCents(assetScale, decimalAtoms('1.005')!)).toBe(101n)
    expect(unitsForAmount(100n, decimalAtoms('0.3')!, 0)).toBe(3n * assetScale)
    expect(paperFeeCents(1000n)).toBe(1n)
    expect(paperFeeCents(1001n)).toBe(2n)
    expect(decimalAtoms('1.23000000', 2)).toBe(123n)
    expect(decimalAtoms('1.23001', 2)).toBeNull()
    for (const value of [
      1,
      null,
      Infinity,
      '+1',
      '-1',
      '1e-10',
      'NaN',
      '0x10',
      '10 0',
      '1.0000000000000000001',
      '1'.repeat(19),
    ]) {
      expect(decimalAtoms(value)).toBeNull()
    }
  })
})

let runtime: ReturnType<typeof createRuntime>
let now: number
let snapshot: MarketSnapshot
let history: History
let markets: MarketDataProvider
let offline: boolean
beforeEach(() => {
  runtime = createRuntime()
  now = Date.now()
  offline = false
  snapshot = {
    instrumentId: 'wallex:BTCUSDT',
    provider: 'wallex',
    providerId: 'BTCUSDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    name: 'Bitcoin',
    pricePrecision: 2,
    quantityPrecision: 8,
    enabled: true,
    lastPrice: '100',
    change24hPercent: null,
    high24h: null,
    low24h: null,
    volume24h: null,
    sourceTimestamp: now - 1000,
    catalogueFetchedAt: now,
    fetchedAt: now,
    status: 'live',
  }
  history = { intervalMs: 60_000, fetchedAt: now, status: 'delayed', candles: [] }
  markets = {
    list: vi.fn(async () => {
      if (offline) throw Error('offline')
      return [snapshot]
    }),
    snapshot: vi.fn(async () => {
      if (offline) throw Error('offline')
      return snapshot
    }),
    history: vi.fn(async () => {
      if (offline) throw Error('offline')
      return history
    }),
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  runtime.sqlite.close()
})

async function account(owner = 1, trading: TradingState = initialLiveTrading(now)) {
  const { db } = runtime
  const state: State = {
    version: 1,
    created: now,
    issued: now,
    session: null,
    trading,
    community: initialCommunity(now),
  }
  expect(await create(db, owner, crypto.randomUUID(), state)).toBe(true)
  const read = async () => {
    const row = (await load(db, owner))!
    const current = JSON.parse(row.payload) as State
    return { current, ...store(db, owner, row) }
  }
  // Use the same optimistic retry boundary as the endpoint on isolated SQLite.
  const run = async <T>(path: string, body?: Record<string, unknown>, at = Date.now()): Promise<T> => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { current, ledger, save } = await read()
      const result = await liveTrade(
        current.trading,
        body ? 'POST' : 'GET',
        '/api/' + path,
        body ?? {},
        at,
        ledger,
        markets,
      )
      if (!body || (await save(current))) return result as T
    }
    throw Error('Conflict')
  }
  const quote = (params: Record<string, unknown> = { amount: '100' }) =>
    run<Quote>('orders/preview', { side: 'buy', symbol: 'BTC', ...params })
  const fill = (id: string, at?: number) => run<Order>('orders', { quoteId: id }, at)
  const report = (at?: number) => run<Portfolio>('portfolio?range=ALL', undefined, at)
  const orders = () => run<Orders>('orders')
  return { run, quote, fill, report, read, orders }
}

describe('native Wallex reference execution on SQLite', () => {
  it('binds prices to live trade evidence, never a fresh HTTP response alone', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const { quote, fill, orders } = await account()
    const initial = await quote()
    expect(initial).toMatchObject({
      provider: 'wallex',
      currency: 'USDT',
      instrumentId: 'wallex:BTCUSDT',
      priceExact: '100',
      quantityExact: '1',
      priceTimestamp: snapshot.sourceTimestamp,
      fetchedAt: now,
    })
    expect(initial.expiresAt - initial.quotedAt!).toBe(15000)
    const original = snapshot
    const faults: Partial<MarketSnapshot>[] = [
      { enabled: false },
      { status: 'delayed' },
      { status: 'stale' },
      { status: 'unavailable' },
      { catalogueFetchedAt: undefined },
      { catalogueFetchedAt: now - 15_000 },
      { catalogueFetchedAt: now + 5001 },
      { sourceTimestamp: null },
      { sourceTimestamp: now - 30_000 },
      { sourceTimestamp: now + 7_000 },
      { fetchedAt: now - 15_001, sourceTimestamp: now - 16_000 },
      { instrumentId: 'wallex:BTCUSD' },
      { lastPrice: '0' },
      { lastPrice: '0.005' },
      { lastPrice: '1e12' },
      { quantityPrecision: 19 },
      { pricePrecision: -1 },
    ]
    for (const fault of faults) {
      snapshot = { ...original, ...fault }
      await expect(quote()).rejects.toMatchObject({ code: 'PRICE_UNAVAILABLE' })
      await expect(fill(initial.id)).rejects.toMatchObject({ code: 'PRICE_UNAVAILABLE' })
    }
    snapshot = original
    offline = true
    await expect(quote()).rejects.toMatchObject({ code: 'PRICE_UNAVAILABLE' })
    await expect(fill(initial.id)).rejects.toMatchObject({ code: 'PRICE_UNAVAILABLE' })
    expect((await orders()).orders).toEqual([])
    offline = false
    await expect(fill(initial.id, initial.expiresAt)).rejects.toMatchObject({ code: 'EXPIRED' })
  })

  it('fails closed if the reference moved over 25 bps, preserves accepted terms and verification evidence', async () => {
    const { quote, fill, read, orders } = await account()
    const q = await quote()
    snapshot.sourceTimestamp = now - 2000
    await expect(fill(q.id)).rejects.toMatchObject({ code: 'PRICE_CHANGED' })
    snapshot.sourceTimestamp = now
    for (const price of ['99.74', '100.26']) {
      snapshot.lastPrice = price
      await expect(fill(q.id)).rejects.toMatchObject({ code: 'PRICE_CHANGED' })
    }
    expect((await orders()).orders).toEqual([])
    snapshot.lastPrice = '100.25'
    const actual = await fill(q.id)
    expect(actual).toMatchObject({ ...q, priceExact: '100', fee: 0.1, total: 100.1 })
    const entry = await (await read()).ledger.find(actual.id)
    expect(entry).toMatchObject({
      era: 'wallex',
      verification: { priceExact: '100.25', priceTimestamp: now },
      fill: { priceExact: '100' },
    })
  })

  it('rejects forged fields, out-of-bound numbers, unknown assets and invalid queries', async () => {
    const { quote, run, fill } = await account()
    for (const body of [
      { amount: '100', price: '1' },
      { amount: '100', fee: 0 },
      { amount: '100', balance: 1e7 },
      { amount: '100', quantity: '1' },
      { quantity: '1.000000001' },
      { amount: '1.001' },
      { amount: 1 },
      { amount: '9999999999' },
      { quantity: '0.00001' },
      { amount: '1', symbol: 'BTC/USDT' },
      { amount: '-1' },
      { amount: '1', symbol: "BTC';--" },
      { amount: '1', side: 'long' },
      {},
    ])
      await expect(quote(body)).rejects.toMatchObject({ status: 400 })
    expect(markets.snapshot).toHaveBeenCalledTimes(2)
    await expect(quote({ amount: '2', symbol: 'AAPL' })).rejects.toMatchObject({
      code: 'PRICE_UNAVAILABLE',
    })
    await expect(quote({ side: 'sell', quantity: '1' })).rejects.toMatchObject({
      code: 'INSUFFICIENT_BALANCE',
    })
    await expect(quote({ amount: '10000' })).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
    const q = await quote()
    await expect(run('orders', { quoteId: q.id, price: '12' })).rejects.toMatchObject({ status: 400 })
    await expect(fill('abc')).rejects.toMatchObject({ status: 400 })
    for (const route of [
      'orders?before=123',
      'orders?before=' + q.id + '?extra',
      'portfolio?range=1D&range=1W',
      'portfolio?range=2Y',
    ])
      await expect(run(route)).rejects.toMatchObject({ status: 400 })
    await expect(run('watchlist', { favorite: true, symbol: 'AAPL' })).rejects.toMatchObject({
      status: 400,
    })
  })

  it('settles tiny prices at 18 decimal places and supports whole-lot precision', async () => {
    const { quote, fill, report, read } = await account()
    snapshot = {
      ...snapshot,
      pricePrecision: 18,
      quantityPrecision: 18,
      lastPrice: '0.000000012345678901',
    }
    const exact = '10000000000.000000000000000001'
    const buy = await fill((await quote({ quantity: exact })).id)
    expect(buy).toMatchObject({
      amount: 123.46,
      fee: 0.13,
      total: 123.59,
      quantityExact: exact,
      priceExact: snapshot.lastPrice,
    })
    const current = (await read()).current.trading.usdt!
    expect(current.holdings[0].quantityAtoms).toBe('10000000000000000000000000001')
    expect(await report()).toMatchObject({ cash: 9876.41, value: 9999.87, unrealized: -0.13 })
    snapshot.quantityPrecision = 0
    await expect(quote({ quantity: '100000000.1' })).rejects.toMatchObject({ status: 400 })
    const sell = await quote({ side: 'sell', quantity: exact })
    await fill(sell.id)
    expect(await report()).toMatchObject({ cash: 9999.74, holdings: [], realized: -0.26 })
    snapshot.lastPrice = '3'
    expect(await quote({ amount: '10' })).toMatchObject({ amount: 9, quantityExact: '3', total: 9.01 })
    snapshot.lastPrice = '0.000000000000000001'
    await expect(quote({ amount: '10' })).rejects.toMatchObject({ status: 400 })
  })

  it('reconciles weighted basis, released cost, fees, unrealized and realized P&L', async () => {
    const { quote, fill, report, read } = await account()
    await fill((await quote({ quantity: '2' })).id)
    snapshot.lastPrice = '110'
    await fill((await quote({ quantity: '1' })).id)
    snapshot.lastPrice = '120'
    await expect(quote({ side: 'sell', quantity: '2.999' })).rejects.toMatchObject({ status: 400 })
    const sale = await fill((await quote({ side: 'sell', quantity: '1' })).id)
    const entry = await (await read()).ledger.find(sale.id)
    expect(entry).toMatchObject({ releasedCents: 10344, realizedCents: 1644 })
    const report1 = await report()
    expect(report1).toMatchObject({
      currency: 'USDT',
      valuation: 'complete',
      cash: 9809.57,
      holdings: [{ symbol: 'BTC', cost: 206.87, value: 240, quantityExact: '2' }],
      value: 10049.57,
      unrealized: 33.13,
      realized: 16.44,
      pnl: 49.57,
    })
    snapshot.lastPrice = '80'
    await fill((await quote({ side: 'sell', amount: '160' })).id)
    expect(await report()).toMatchObject({
      holdings: [],
      cash: 9969.41,
      pnl: -30.59,
      unrealized: 0,
      realized: -30.59,
    })
  })

  it('serializes competing buys, duplicate confirms and competing exits, with scoped offline receipts', async () => {
    const a = await account(),
      b = await account(2)
    const intents = await Promise.all([a.quote({ amount: '6500' }), a.quote({ amount: '6500' })])
    await expect(b.fill(intents[0].id)).rejects.toMatchObject({ code: 'NO_QUOTE' })
    const attempts = await Promise.allSettled(intents.map((q) => a.fill(q.id)))
    expect(attempts.filter((r) => r.status === 'rejected')).toMatchObject([
      { reason: { code: 'INSUFFICIENT_BALANCE' } },
    ])
    const [buy] = (await a.orders()).orders
    const exit = () => a.quote({ side: 'sell', quantity: '65' })
    const [first, second] = await Promise.all([exit(), exit()])
    const [s1, s2] = await Promise.all([a.fill(first.id), a.fill(first.id)])
    expect(s1).toEqual(s2)
    await expect(a.fill(second.id)).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
    expect(await a.report()).toMatchObject({ cash: 9987, realized: -13 })
    await expect(b.fill(buy.id)).rejects.toMatchObject({ code: 'NO_QUOTE' })
    offline = true
    vi.clearAllMocks()
    expect(await a.fill(buy.id, now + 3600000)).toEqual(buy)
    expect((await a.orders()).orders).toEqual([s1, buy])
    expect((await b.orders()).orders).toEqual([])
    expect(markets.snapshot).not.toHaveBeenCalled()
    expect(markets.list).not.toHaveBeenCalled()
  })

  it('bounds the atomic fill by the older catalogue even with fresh trades', async () => {
    const { quote, read } = await account()
    const q = await quote()
    snapshot.catalogueFetchedAt = now - 11_000
    const { current, ledger, appended } = await read()
    await liveTrade(current.trading, 'POST', '/api/orders', { quoteId: q.id }, now, ledger, markets)
    expect(appended()).toMatchObject({
      commitBefore: now + 4000,
      verification: { catalogueFetchedAt: now - 11_000 },
    })
  })

  it('checks the source validity deadline inside the atomic SQLite write', async () => {
    const { quote, read, orders, report } = await account()
    const q = await quote()
    const { current, ledger, appended, save } = await read()
    await liveTrade(
      current.trading,
      'POST',
      '/api/orders',
      { quoteId: q.id },
      Date.now(),
      ledger,
      markets,
    )
    const pending = appended()
    if (pending?.era !== 'wallex') throw Error('Expected Wallex fill')
    expect(pending.commitBefore).toBe(Math.min(q.expiresAt, snapshot.fetchedAt + 15000))
    // Emulate delayed delivery to SQLite after the verification deadline.
    pending.commitBefore = Date.now() - 1
    expect(await save(current)).toBe(false)
    expect((await orders()).orders).toEqual([])
    expect((await report()).cash).toBe(10000)
  })
})

describe('historical marks and versioned USD preservation', () => {
  it('does not mark a new position using a market close predating its fill', async () => {
    const { quote, fill, report } = await account()
    await fill((await quote()).id)
    history.candles = [
      {
        time: Math.floor(now / 60000) * 60000 - 60000,
        open: '84',
        high: '85',
        low: '80',
        close: '83',
        final: true,
        volume: null,
      },
    ]
    const portfolio = await report(now + 5000)
    expect(portfolio.history?.at(-2)).toBe(9999.9)
  })
  it('keeps the latest mark per position when several assets change in the same interval', async () => {
    const { quote, fill, report } = await account()
    const btc = { ...snapshot }
    await fill((await quote()).id)
    snapshot = {
      ...btc,
      instrumentId: 'wallex:ETHUSDT',
      providerId: 'ETHUSDT',
      baseAsset: 'ETH',
      lastPrice: '50',
    }
    await fill((await quote({ symbol: 'ETH', amount: '50' })).id)
    markets.list = async () => [btc, snapshot]
    history.candles = [
      {
        time: Math.floor(now / 60000) * 60000 - 60000,
        open: '85',
        high: '90',
        low: '80',
        close: '82',
        volume: null,
        final: true,
      },
    ]
    const p = await report(now + 5000)
    expect(p.history?.at(-2)).toBe(9999.85)
    expect(p.history?.at(-1)).toBe(9999.85)
    const later = await report(now + 45000)
    expect(later.history?.at(-2)).toBeNull()
  })
  it('requires completed candles as of each ledger sample and leaves gaps for unavailable marks', async () => {
    const { quote, fill, report } = await account()
    await fill((await quote()).id)
    const minute = 60000
    snapshot.lastPrice = '130'
    const start = Math.floor(now / minute) * minute
    const close = (offset: number, price: string, final = true) => ({
      time: start + offset * minute,
      open: price,
      close: price,
      high: price,
      low: price,
      volume: null,
      final,
    })
    history.candles = [close(0, '101'), close(2, '105'), close(3, '110', false)]
    const at = now + 47 * minute
    const p = await report(at)
    expect(p.history).toHaveLength(48)
    expect(p.history?.slice(1, 5)).toEqual([10000.9, null, 10004.9, null])
    expect(p.history?.at(-1)).toBe(10029.9)
    expect(p.historyPartial).toBe(true)
    expect(markets.history).toHaveBeenCalledTimes(1)
    expect(markets.list).toHaveBeenCalledTimes(1)

    snapshot.status = 'stale'
    snapshot.enabled = false
    expect(await report(at)).toMatchObject({
      valuation: 'partial',
      missing: ['BTC'],
      holdings: [{ markStatus: 'stale', priceExact: '130' }],
    })
    snapshot.status = 'delayed'
    const delisted = await report(at)
    expect(delisted).toMatchObject({
      valuation: 'partial',
      missing: ['BTC'],
      value: 9899.9,
      holdings: [],
      unpriced: [{ symbol: 'BTC', cost: 100.1, quantityExact: '1' }],
    })
    expect(delisted.history?.at(-1)).toBeNull()
    offline = true
    const outage = await report(at)
    expect(outage.history?.slice(1)).toEqual(Array(47).fill(null))
    expect(outage.unpriced).toEqual(delisted.unpriced)
  })

  it('preserves every USD settlement and old position, opens USDT once, and ignores pending USD quotes', async () => {
    const trading = initialTrading(now)
    trading.favorites.push('AAPL')
    const { read, run, orders, fill, report, quote } = await account(1, trading)
    const old = await read()
    const createOld = () =>
      trade(
        old.current.trading,
        'POST',
        '/api/orders/preview',
        { symbol: 'AAPL', side: 'buy', amount: '100' },
        now,
        old.ledger,
      ) as Promise<Quote>
    const legacy = await createOld(),
      pending = await createOld()
    const oldFill = (await trade(
      old.current.trading,
      'POST',
      '/api/orders',
      { quoteId: legacy.id },
      now,
      old.ledger,
    )) as Order
    expect(await old.save(old.current)).toBe(true)
    const first = await read(),
      second = await read()
    const legacyState = structuredClone(first.current.trading)
    const original = await first.ledger.find(legacy.id)
    for (const row of [first, second]) {
      expect(initializeLive(row.current.trading, now)).toBe(true)
      expect(initializeLive(row.current.trading, now + 1)).toBe(false)
      expect(row.current.trading).toMatchObject(legacyState)
    }
    expect(await first.save(first.current)).toBe(true)
    expect(await second.save(second.current)).toBe(false)
    offline = true
    await run('watchlist', { favorite: false, symbol: 'AAPL' })
    const archive = await report()
    expect(archive).toMatchObject({
      cash: 10000,
      holdings: [],
      currency: 'USDT',
      legacy: {
        cash: 9899.9,
        realized: 0,
        currency: 'USD',
        holdings: [{ symbol: 'AAPL', cost: 100.1 }],
      },
    })
    expect(archive.legacy?.favorites).toContain('AAPL')
    expect(archive.history).toEqual(Array(48).fill(10000))
    await expect(fill(pending.id)).rejects.toMatchObject({ code: 'NO_QUOTE' })
    const labeled = { ...oldFill, currency: 'USD', provider: 'simulation' }
    expect(await fill(legacy.id)).toEqual(labeled)
    expect((await orders()).orders).toEqual([labeled])
    offline = false
    const order = await fill((await quote()).id)
    expect((await orders()).orders).toEqual([order, labeled])
    expect((await report()).legacy).toEqual(archive.legacy)
    const after = await read()
    await expect(
      trade(after.current.trading, 'POST', '/api/orders', { quoteId: pending.id }, now, after.ledger),
    ).rejects.toThrow('archived')
    expect(await after.ledger.find(legacy.id)).toEqual(original)
    expect(after.current.community).toEqual(old.current.community)
    expect(initializeLive(after.current.trading, now + 60_000)).toBe(false)
    expect(after.current.trading.usdt?.cashCents).toBe(989990)
  })
})
