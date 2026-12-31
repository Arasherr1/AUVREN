// Test-only transport. The production entry point has no fallback to this module.
import type { MarketRuntime } from '../shared/market'

const universe = [
  ['BTC', 'Bitcoin', 62500, 3.72],
  ['ETH', 'Ethereum', 2840.7, 1.45],
  ['SOL', 'Solana', 138.64, -2.94],
  ['TON', 'Toncoin', 2.5, 4.28],
  ['XRP', 'XRP', 1.42, -1.17],
  ['BNB', 'BNB', 622.7, 0.14],
  ['DOGE', 'Dogecoin', 0.138, 0.54],
  ['SHIB', 'Shiba Inu', 0.00000891, -1.81],
  ['AVAX', 'Avalanche', 18.42, -0.23],
  ['ADA', 'Cardano', 0.55, 0.26],
  ['GIGGLE', 'Unlisted icon', 0.3, 0],
] as const

export function fixtureMarket() {
  const entries = new Map<string, { value: unknown; until: number }>()
  function get(key: string) {
    const item = entries.get(key)
    if (!item || item.until <= Date.now()) {
      entries.delete(key)
      return null
    }
    return structuredClone(item.value)
  }
  function set(key: string, value: unknown, { ttl }: { ttl: number }) {
    entries.set(key, { value: structuredClone(value), until: Date.now() + ttl * 1000 })
  }
  const cache: MarketRuntime['cache'] = {
    async get(k) {
      return get(k)
    },
    async add(k, v, o) {
      if (get(k) != null) return false
      set(k, v, o)
      return true
    },
    async set(k, v, o) {
      set(k, v, o)
      return true
    },
    async delete(k) {
      return entries.delete(k)
    },
    async incr(k, n, o) {
      const count = Number(get(k)) + n
      const first = entries.get(k)
      if (first) first.value = count
      else set(k, count, o)
      return count
    },
  }
  const feed = { fail: false, age: 2000, calls: [] as string[], reset: () => entries.clear() }
  const fetch: MarketRuntime['fetch'] = async (url, options) => {
    const { origin, pathname, searchParams: q } = new URL(url)
    if (origin !== 'https://api.wallex.ir' || (options?.method ?? 'GET') !== 'GET')
      throw Error('Unexpected request')
    feed.calls.push(pathname)
    const now = Date.now()
    const result = (data: unknown) =>
      new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
    if (feed.fail) return new Response('', { status: 503 })
    if (pathname === '/hector/web/v1/markets') {
      return result({
        success: true,
        result: {
          markets: universe.map(([base, name, price, change], i) => ({
            symbol: base + 'USDT',
            base_asset: base,
            quote_asset: 'USDT',
            en_base_asset: name,
            is_spot: true,
            price: String(price),
            change_24h: change,
            volume_24h: 1284,
            quote_volume_24h: 1000000 / (i + 1),
            highest_24h_price: (price * 1.06).toFixed(10),
            lowest_24h_price: (price * 0.94).toFixed(10),
            amount_precision: 8,
            price_precision: price < 1 ? 12 : 2,
          })),
        },
      })
    }
    const symbol = q.get('symbol')
    const match = universe.find(([base]) => base + 'USDT' === symbol)
    if (!match) throw Error('Invalid fixture market')
    const [, , price, change] = match
    if (pathname === '/v1/trades')
      return result({
        success: true,
        result: {
          latestTrades: [
            {
              symbol,
              price: String(price),
              quantity: '1',
              sum: String(price),
              isBuyOrder: false,
              timestamp: new Date(now - feed.age).toISOString(),
            },
          ],
        },
      })
    if (pathname !== '/v1/udf/history') throw Error('Unsupported route')
    const step = q.get('resolution') === '1D' ? 86400 : Number(q.get('resolution')) * 60
    if (!Number.isFinite(step) || step <= 0) throw Error('Invalid interval')
    const first = Math.ceil(Number(q.get('from')) / step) * step
    const t = Array.from(
      { length: Math.min(500, 1 + Math.floor((Number(q.get('to')) - first) / step)) },
      (_, i) => first + i * step,
    )
    const tick = (i: number) =>
      price *
      (1 + (change / 100) * (i / t.length - 1) + 0.008 * Math.sin(i * 1.45) + 0.007 * Math.sin(i * 0.59))
    const series = (fn: (i: number) => number) => t.map((_, i) => fn(i).toFixed(12))
    return result({
      s: 'ok',
      t,
      o: series((i) => tick(i - 1)),
      h: series((i) => Math.max(tick(i - 1), tick(i)) * 1.004),
      l: series((i) => Math.min(tick(i - 1), tick(i)) * 0.997),
      c: series(tick),
      v: t.map((_, i) => String(12 + (i % 11))),
    })
  }
  return { cache, fetch, feed }
}
