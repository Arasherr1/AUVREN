import { expect, it } from 'vitest'
import type { MarketDetail, Order, Orders, Portfolio, Quote } from '../shared/engine'
import { demo, request } from './serverHttp'

it.runIf(process.env.TEST_BOT_TOKEN)(
  'applies owner-bound fills and concurrent retries through local Worker and D1',
  async () => {
    const [cookie, other] = await Promise.all([demo(), demo()])
    const api = <T>(path: string, body?: object, session = cookie) =>
      request(path, { cookie: session, body }) as Promise<{ status: number; data: T }>
    const buy = { symbol: 'BTC', side: 'buy', amount: '9000' }
    const preview = (body: object) => api<Quote>('orders/preview', body)
    const confirm = (quoteId: string) => api<Order>('orders', { quoteId })
    const market = (await api<MarketDetail>('markets/BTC?range=4H')).data
    expect(market.points.at(-1)).toBe(market.asset.price)
    expect(
      (await api<{ favorite: boolean }>('watchlist', { symbol: 'BTC', favorite: false })).data.favorite,
    ).toBe(false)
    expect((await api<MarketDetail>('markets/BTC', undefined, other)).data.asset.favorite).toBe(true)
    expect((await preview({ ...buy, price: 1 })).status).toBe(400)

    const { data: quote } = await preview(buy)
    expect(quote.total).toBe(9009)
    const intrusion = await api<Order>('orders', { quoteId: quote.id }, other)
    expect(intrusion.status).toBe(404)
    const retries = await Promise.all(Array.from({ length: 4 }, () => confirm(quote.id)))
    expect(retries.map((r) => r.status)).toEqual([200, 200, 200, 200])
    for (const reply of retries) expect(reply.data).toEqual(retries[0].data)
    const portfolio = (await api<Portfolio>('portfolio?range=ALL')).data
    expect(portfolio.cash).toBe(991)
    expect(portfolio.holdings).toHaveLength(1)
    expect(portfolio.points.at(-1)).toBe(portfolio.value)

    const sell = { symbol: 'BTC', side: 'sell', quantity: portfolio.holdings[0].quantity.toFixed(8) }
    const quotes = await Promise.all([preview(sell), preview(sell)])
    const fills = await Promise.all(quotes.map((q) => confirm(q.data.id)))
    expect(fills.map((r) => r.status).sort()).toEqual([200, 409])
    const after = (await api<Portfolio>('portfolio')).data
    expect(after.holdings).toHaveLength(0)
    expect(after.realized).toBe(after.pnl)
    expect((await api<Orders>('orders')).data.orders).toHaveLength(2)
    expect((await api<Orders>('orders', undefined, other)).data.orders).toHaveLength(0)
    expect((await api<{ unread: number }>('notifications')).data.unread).toBe(3)
    await Promise.all([cookie, other].map((cookie) => request('logout', { cookie, body: {} })))
  },
)
