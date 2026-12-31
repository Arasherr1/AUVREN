import { describe, expect, it } from 'vitest'
import { initialTrading, portfolio, trade, type Ledger, type LedgerEntry } from '../serverless/engine'
import {
  durationMs,
  type MarketDetail,
  type Markets,
  type Order,
  type Orders,
  type Portfolio,
  type Quote,
} from '../shared/engine'
import { priceTicks } from '../worker/market'

const opened = 1_800_000_000_000
const day = durationMs['1D']

// Simulate a user-scoped ledger that survives JSON round trips, only supplies
// samples after the first fill and returns orders newest-first.
function account() {
  let uid = 0
  const state = initialTrading(opened)
  const entries: LedgerEntry[] = []
  const history: Ledger = {
    async id() {
      return '00000000-0000-4000-8000-' + String(++uid).padStart(12, '0')
    },
    append(entry) {
      entries.unshift(JSON.parse(JSON.stringify(entry)))
    },
    async find(id) {
      return entries.find((e) => e.id === id) ?? null
    },
    async list(before, limit) {
      expect(limit).toBe(31)
      const start = before === null ? 0 : entries.findIndex((e) => e.id === before) + 1
      return before !== null && !start ? [] : entries.slice(start, start + limit)
    },
    async samples(start, end) {
      const samples: LedgerEntry[] = []
      for (let i = 0; i < 47; i++) {
        const sampledAt = start + Math.floor(((end - start) * i) / 47)
        const entry = entries.find((e) => e.createdAt <= sampledAt)
        if (entry) samples.push({ ...entry, sampledAt })
      }
      return samples
    },
  }
  const get = <T>(path: string, at = opened) =>
    trade(state, 'GET', '/api/' + path, {}, at, history) as Promise<T>
  const post = <T>(path: string, body: Record<string, unknown>, at = opened) =>
    trade(state, 'POST', '/api/' + path, body, at, history) as Promise<T>
  const quote = (input: Record<string, unknown>, at = opened) =>
    post<Quote>('orders/preview', { symbol: 'TON', side: 'buy', ...input }, at)
  const confirm = (id: string, at = opened) => post<Order>('orders', { quoteId: id }, at)
  return { state, entries, history, get, post, quote, confirm }
}

describe('Telegram trading adapter', () => {
  it('prices all read routes off the supplied clock without writing account or ledger state', async () => {
    const { state, entries, get, history } = account()
    const original = structuredClone(state)
    const { assets } = await get<Markets>('markets')
    expect(assets.filter((asset) => asset.favorite).map((asset) => asset.symbol)).toEqual([
      'TON',
      'BTC',
      'ETH',
      'SOL',
      'BNB',
    ])
    const market = await get<MarketDetail>('markets/TON?range=4H')
    expect(market.asset).toEqual(assets[0])
    expect(market.points.at(-1)).toBe(market.asset.price)
    expect(market.points[0]).toBe(priceTicks('TON', opened - durationMs['4H']) / 1e4)
    const report = await portfolio(state, opened + 2 * day, history)
    expect(report).toMatchObject({
      cash: 10000,
      value: 10000,
      pnl: 0,
      since: opened + day,
      holdings: [],
    })
    expect(report.points).toEqual(Array(48).fill(10000))
    expect(await get<Orders>('orders')).toEqual({ orders: [], next: null })
    expect(state).toEqual(original)
    expect(entries).toHaveLength(0)
  })

  it('persists favorite changes and rejects malformed or repeated query parameters', async () => {
    const { post, get, state } = account()
    for (const symbol of [...state.favorites]) await post('watchlist', { symbol, favorite: false })
    expect(state.favorites).toEqual([])
    for (let i = 0; i < 2; i++) await post('watchlist', { symbol: 'AAPL', favorite: true })
    expect(state.favorites).toEqual(['AAPL'])
    expect((await get<MarketDetail>('markets/AAPL')).asset.favorite).toBe(true)
    for (const bad of [
      'markets?range=1D',
      'markets/unlisted',
      'markets/TON?range=1D&range=1M',
      'orders?before=null',
      'portfolio?range=2Y',
      'orders?range=1M',
      'markets/TON?range=1D?extra',
    ]) {
      await expect(get(bad)).rejects.toMatchObject({ status: 400 })
    }
    await expect(post('watchlist', { symbol: 'TON', favorite: 1 })).rejects.toMatchObject({
      status: 400,
    })
    await expect(post('orders?before=foo', {})).rejects.toMatchObject({ status: 400 })
  })

  it('rejects forged balances, prices and execution details and expires bounded pending quotes', async () => {
    const { state, entries, quote, post, confirm } = account()
    for (const input of [
      { amount: '10', cash: 100000 },
      { amount: '10', price: 1 },
      { quantity: '10', fee: 0 },
      { amount: '1e2' },
      { amount: '1', quantity: '1' },
      { amount: '1.001' },
      { quantity: '0.000000001' },
      { quantity: '-2' },
    ])
      await expect(quote(input)).rejects.toMatchObject({ status: 400 })
    await expect(quote({ amount: '10000' })).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
    const q = await quote({ amount: '1' })
    await expect(post('orders', { quoteId: q.id, price: 2 })).rejects.toMatchObject({ status: 400 })
    for (let i = 1; i < 16; i++) await quote({ amount: '1' })
    await expect(quote({ amount: '1' })).rejects.toMatchObject({ status: 429 })
    await expect(confirm(q.id, q.expiresAt)).rejects.toMatchObject({ code: 'EXPIRED' })
    await quote({ amount: '20' }, q.expiresAt)
    expect(state.quotes).toHaveLength(1)
    expect(state.cashCents).toBe(1_000_000)
    expect(entries).toHaveLength(0)
  })

  it('confirms once, checks the latest cash and position and returns prior receipts after reload', async () => {
    const { quote, confirm, entries, state, history } = account()
    const first = await quote({ symbol: 'BTC', amount: '9000' })
    const second = await quote({ amount: '9000' })
    await expect(account().confirm(first.id)).rejects.toMatchObject({ status: 404 })
    const filled = await confirm(first.id)
    expect(filled).toMatchObject({ ...first, total: 9009, fee: 9 })
    expect(state.cashCents).toBe(99100)
    await expect(confirm(second.id)).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
    const reloaded = JSON.parse(JSON.stringify(state))
    const replay = await trade(
      reloaded,
      'POST',
      '/api/orders',
      { quoteId: first.id },
      opened + day,
      history,
    )
    expect(replay).toEqual(filled)
    expect(reloaded).toEqual(state)
    expect(entries).toHaveLength(1)
    const sale = { side: 'sell', symbol: 'BTC', quantity: first.quantity.toFixed(8) }
    const a = await quote(sale),
      b = await quote(sale)
    await confirm(a.id)
    await expect(confirm(b.id)).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
    expect(state.holdings).toEqual([])
    expect(entries).toHaveLength(2)
    expect(entries[0].positions).toEqual({})
    expect(entries[1].positions.BTC).toEqual(entries[1].fill.quantity_atoms)
    expect(entries[0].realizedCents).toBe(state.cashCents - 1_000_000)
  })

  it('marks each historical sample using the corresponding ledger snapshot and reconciles cost basis', async () => {
    const { quote, confirm, get, entries } = account()
    for (const [i, side] of ['buy', 'buy', 'sell'].entries()) {
      const at = opened + day * (i + 1)
      const offer = await quote({ side, quantity: side === 'buy' ? '10' : '5' }, at)
      await confirm(offer.id, at)
    }
    const report = await get<Portfolio>('portfolio?range=ALL', opened + 4 * day)
    const [sale, second, first] = entries
    const released = Math.round((1_000_000 - second.cashCents) / 4)
    expect(sale.releasedCents).toEqual(released)
    expect(report.holdings[0].cost).toBe((1_000_000 - second.cashCents - released) / 100)
    expect(report.realized).toBeCloseTo(sale.order.total - released / 100, 5)
    expect(report.unrealized + report.realized).toBeCloseTo(report.pnl, 5)
    expect(report.points).toHaveLength(48)
    expect(report.points[0]).toBe(10000)
    const at = opened + Math.floor((4 * day * 15) / 47)
    expect(report.points[15]).toBe((first.cashCents + Math.round(priceTicks('TON', at) / 10)) / 100)
    expect(report.points.at(-1)).toBe(report.value)
  })

  it('leaves the state unchanged when staging a ledger write fails', async () => {
    const { quote, confirm, state, history } = account()
    const q = await quote({ amount: '100.01' })
    expect(q.fee).toBe(0.11)
    const before = structuredClone(state)
    history.append = () => {
      throw new Error('storage unavailable')
    }
    await expect(confirm(q.id)).rejects.toThrow('storage unavailable')
    expect(state).toEqual(before)
  })

  it('paginates committed fills without storing them in the bounded user document', async () => {
    const { quote, confirm, get, state } = account()
    for (let i = 0; i < 31; i++) await confirm((await quote({ amount: '2' })).id)
    const first = await get<Orders>('orders')
    expect(first.orders).toHaveLength(30)
    expect(first.next).toBe(first.orders.at(-1)?.id)
    const second = await get<Orders>('orders?before=' + first.next)
    expect(second.orders).toHaveLength(1)
    expect(second.next).toBeNull()
    expect(state.quotes).toHaveLength(0)
    expect(state.holdings).toHaveLength(1)
  })
})
