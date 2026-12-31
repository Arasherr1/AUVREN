import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import type { D1Database } from '@cloudflare/workers-types'
import { engine, getPortfolio } from '../worker/engine'
import { allAssets, getAsset, priceTicks, series } from '../worker/market'
import { marketRanges, type Order, type Orders, type Quote, type Markets } from '../shared/engine'
import { fixture } from './engineFixture'

it('samples a single fictional tape for all chart ranges, spark lines and spot quotes', () => {
  const instant = 1829312000123
  const tape = allAssets(instant, new Set(['TON']))
  expect(tape.filter((asset) => asset.favorite).map((asset) => asset.symbol)).toEqual(['TON'])
  expect(getAsset('not-listed')).toBeUndefined()
  for (const { symbol, price, spark, change } of tape) {
    expect(spark.at(-1)).toBe(price)
    expect(change).toBeCloseTo((price / spark[0] - 1) * 100, 2)
    for (const range of marketRanges) {
      const points = series(symbol, range, instant)
      expect(points.at(-1)).toBe(price)
      expect(new Set(points).size).toBeGreaterThan(1)
      expect(Math.min(...points)).toBeGreaterThan(0)
      expect(points).toEqual(series(symbol, range, instant))
    }
  }
})

describe('D1 paper-trading engine', () => {
  let sqlite: DatabaseSync
  let db: D1Database
  const get = <T>(path: string, user = 'a') => {
    const [route, query] = path.split('?')
    return engine(db, user, 'GET', '/api/' + route, {}, new URLSearchParams(query)) as Promise<T>
  }
  const post = <T>(path: string, body: Record<string, unknown>, user = 'a') =>
    engine(db, user, 'POST', '/api/' + path, body, new URLSearchParams()) as Promise<T>
  const quote = (body: Record<string, unknown>) =>
    post<Quote>('orders/preview', { symbol: 'TON', side: 'buy', ...body })
  const execute = (quoteId: string, user = 'a') => post<Order>('orders', { quoteId }, user)
  const count = (table: string) => sqlite.prepare('SELECT COUNT(*) AS n FROM ' + table).get()?.n

  beforeEach(() => {
    sqlite = new DatabaseSync(':memory:')
    for (const file of readdirSync('migrations')
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      sqlite.exec(readFileSync('migrations/' + file, 'utf8'))
    }
    sqlite.exec("INSERT INTO users(id) VALUES ('a'), ('b')")
    db = fixture(sqlite)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    sqlite.close()
  })

  it('initializes from the grant and isolates mutable watchlists, including an empty list', async () => {
    const portfolio = await getPortfolio(db, 'a')
    expect(portfolio).toMatchObject({ cash: 10000, value: 10000, pnl: 0, holdings: [] })
    expect(portfolio.points).toEqual(Array(48).fill(10000))
    const favorites = async (user: string) =>
      (await get<Markets>('markets', user)).assets.filter((a) => a.favorite)
    for (const asset of await favorites('a'))
      await post('watchlist', { symbol: asset.symbol, favorite: false })
    expect(await favorites('a')).toHaveLength(0)
    expect(await favorites('b')).toHaveLength(5)
    await Promise.all([true, true].map((favorite) => post('watchlist', { symbol: 'AAPL', favorite })))
    expect(await favorites('a')).toHaveLength(1)
    await expect(get('markets/TON?range=4H')).resolves.toMatchObject({
      asset: { symbol: 'TON', favorite: false },
    })
    await expect(get('markets/TON?range=4H&range=1D')).rejects.toMatchObject({ status: 400 })
    await expect(get('portfolio?range=2Y')).rejects.toMatchObject({ status: 400 })
    await expect(post('watchlist', { symbol: 'TON', favorite: 1 })).rejects.toMatchObject({
      status: 400,
    })
  })

  it('rejects price and balance overrides, malformed decimals, shorts and unfunded fees', async () => {
    for (const attempt of [
      {},
      { amount: '-5' },
      { amount: '5e1' },
      { amount: 7 },
      { amount: 'NaN' },
      { amount: '0.9' },
      { amount: '1.111' },
      { quantity: '0.000000001' },
      { quantity: '1', amount: '10' },
      { amount: '10', price: 1 },
      { amount: '2', cash: 10000 },
      { amount: '5', userId: 'b' },
      { amount: '10', symbol: '__proto__' },
      { amount: '10', side: 'short' },
    ])
      await expect(quote(attempt)).rejects.toMatchObject({ status: 400 })
    await expect(quote({ amount: '10000' })).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
    await expect(quote({ side: 'sell', quantity: '1' })).rejects.toMatchObject({
      code: 'INSUFFICIENT_BALANCE',
    })
    expect(count('order_quotes')).toBe(0)
  })

  it('consumes a quote once across concurrent and delayed retries, always bound to the owner', async () => {
    const q = await quote({ amount: '100.01' })
    expect(q).toMatchObject({ amount: 100.01, fee: 0.11, total: 100.12 })
    await expect(execute(q.id, 'b')).rejects.toMatchObject({ status: 404 })
    await expect(post('orders', { quoteId: q.id, price: 1 })).rejects.toMatchObject({ status: 400 })
    const orders = await Promise.all(Array.from({ length: 6 }, () => execute(q.id)))
    for (const order of orders) expect(order).toEqual(orders[0])
    expect(orders[0]).toMatchObject(q)
    vi.spyOn(Date, 'now').mockReturnValue(q.expiresAt + 1)
    expect(await execute(q.id)).toEqual(orders[0])
    await expect(execute(q.id, 'b')).rejects.toMatchObject({ status: 404 })
    expect((await get<Orders>('orders', 'b')).orders).toHaveLength(0)
    expect(count('trade_ledger')).toBe(3)
    expect(count('demo_orders')).toBe(1)
    expect(count('order_quotes')).toBe(0)
    expect(count('notifications')).toBe(3)
    expect((await getPortfolio(db, 'a')).cash).toBe(9899.88)
    expect((await getPortfolio(db, 'b')).cash).toBe(10000)
  })

  it('rejects expired orders and bounds expired quote cleanup', async () => {
    const quotes = await Promise.all(Array.from({ length: 10 }, () => quote({ amount: '1' })))
    vi.spyOn(Date, 'now').mockReturnValue(quotes.at(-1)!.expiresAt)
    await expect(execute(quotes[0].id)).rejects.toMatchObject({ code: 'EXPIRED' })
    await quote({ amount: '2' })
    expect(count('order_quotes')).toBe(3)
    expect((await getPortfolio(db, 'a')).cash).toBe(10000)
  })

  it('settles only one conflicting buy or sell and never permits a negative balance', async () => {
    const race = async (a: Quote, b: Quote) => {
      const results = await Promise.allSettled([execute(a.id), execute(b.id)])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } })
    }
    await race(await quote({ amount: '9000' }), await quote({ amount: '9000' }))
    const first = await getPortfolio(db, 'a')
    expect(first.cash).toBe(991)
    const sell = { side: 'sell', quantity: first.holdings[0].quantity.toFixed(8) }
    await race(await quote(sell), await quote(sell))
    const last = await getPortfolio(db, 'a')
    expect(last.holdings).toHaveLength(0)
    expect(last.realized).toBe(last.pnl)
    expect(last.unrealized).toBe(0)
    expect(last.cash).toBeGreaterThan(0)
    expect(count('demo_orders')).toBe(2)
  })

  it('marks historical equity using quantities held then and releases weighted cost on partial sales', async () => {
    const start = Date.now() + 1000
    const now = vi.spyOn(Date, 'now').mockReturnValue(start)
    const buy = await execute((await quote({ quantity: '10' })).id)
    now.mockReturnValue(start + 86400000)
    const buy2 = await execute((await quote({ quantity: '10' })).id)
    now.mockReturnValue(start + 2 * 86400000)
    const sale = await execute((await quote({ side: 'sell', quantity: '5' })).id)
    now.mockReturnValue(start + 3 * 86400000)
    const account = await getPortfolio(db, 'a', 'ALL')
    const released = Math.round(Math.round((buy.total + buy2.total) * 100) / 4) / 100
    expect(account.holdings[0].quantity).toBe(15)
    expect(account.realized).toBeCloseTo(sale.total - released, 5)
    expect(account.holdings[0].cost).toBeCloseTo(buy.total + buy2.total - released, 5)
    expect(account.realized + account.unrealized).toBeCloseTo(account.pnl, 5)
    expect(account.points[0]).toBe(10000)
    expect(account.points.at(-1)).toBe(account.value)
    const at = account.since + Math.floor(((account.asOf - account.since) * 10) / 47)
    const expectedMark = Math.round(priceTicks('TON', at) / 10) / 100
    expect(account.points[10]).toBeCloseTo(10000 - buy.total + expectedMark, 5)
    const day = await getPortfolio(db, 'a', '1D')
    expect(day.since).toBe(start + 2 * 86400000)
    expect(day.points[0]).toBeCloseTo(
      day.cash + Math.round((priceTicks('TON', day.since) * 15) / 100) / 100,
      5,
    )
  })

  it('prevents concurrent previews from leaving dust and supports closing a position by value', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
    await execute((await quote({ quantity: '10' })).id)
    const first = await quote({ side: 'sell', quantity: '4' })
    const stale = await quote({ side: 'sell', quantity: '5.9999' })
    await execute(first.id)
    await expect(execute(stale.id)).rejects.toMatchObject({ code: 'POSITION_CHANGED' })
    now.mockReturnValue(Date.now() + 200)
    const account = await getPortfolio(db, 'a')
    const close = await quote({ side: 'sell', amount: account.holdings[0].value.toFixed(2) })
    expect(close.quantity).toBe(6)
    await execute(close.id)
    expect((await getPortfolio(db, 'a')).holdings).toHaveLength(0)
  })

  it('rolls back order, cash, holdings and ledger together on trigger failure', async () => {
    const q = await quote({ symbol: 'DOGE', amount: '5432.10' })
    sqlite.exec(
      "CREATE TRIGGER inject_failure BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT,'failure'); END;",
    )
    await expect(execute(q.id)).rejects.toThrow('failure')
    expect(count('trade_ledger')).toBe(2)
    expect(count('demo_orders')).toBe(0)
    expect(count('order_quotes')).toBe(1)
    expect(await getPortfolio(db, 'a')).toMatchObject({ cash: 10000, holdings: [] })
    sqlite.exec("UPDATE user_preferences SET trade_alerts=0 WHERE user_id='a'")
    await execute(q.id)
    expect(count('notifications')).toBe(2)
    sqlite.exec("DELETE FROM users WHERE id='a'")
    expect(count('demo_orders')).toBe(0)
    expect(count('asset_holdings')).toBe(0)
    expect(count('trade_ledger')).toBe(1)
  })

  it('returns bounded history and isolates cursor-based pagination', async () => {
    for (let i = 0; i < 31; i++) await execute((await quote({ amount: '10', symbol: 'BTC' })).id)
    const first = await get<Orders>('orders')
    expect(first.orders).toHaveLength(30)
    expect(first.next).toBe(first.orders.at(-1)?.id)
    const second = await get<Orders>('orders?before=' + first.next)
    expect(second.orders).toHaveLength(1)
    expect(second.next).toBeNull()
    const other = await get<Orders>('orders?before=' + first.next, 'b')
    expect(other.orders).toHaveLength(0)
  })
})
