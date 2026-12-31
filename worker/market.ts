import { durationMs, type Asset, type MarketRange } from '../shared/engine'

interface Instrument {
  name: string
  category: Asset['category']
  reference: number
  seed: number
}

// Fictional reference levels. All instruments, including stocks and commodities,
// run on the same continuous simulation clock. No external ticker is involved.
const catalog = new Map<string, Instrument>([
  ['TON', { name: 'Toncoin', category: 'Crypto', reference: 4.6, seed: 24 }],
  ['BTC', { name: 'Bitcoin', category: 'Crypto', reference: 93800, seed: 1 }],
  ['ETH', { name: 'Ethereum', category: 'Crypto', reference: 3280, seed: 5 }],
  ['SOL', { name: 'Solana', category: 'Crypto', reference: 174, seed: 3 }],
  ['BNB', { name: 'BNB', category: 'Crypto', reference: 682, seed: 17 }],
  ['XRP', { name: 'XRP', category: 'Crypto', reference: 2.24, seed: 27 }],
  ['DOGE', { name: 'Dogecoin', category: 'Crypto', reference: 0.231, seed: 2 }],
  ['AAPL', { name: 'Apple', category: 'Stocks', reference: 232, seed: 4 }],
  ['MSFT', { name: 'Microsoft', category: 'Stocks', reference: 433, seed: 47 }],
  ['NVDA', { name: 'NVIDIA', category: 'Stocks', reference: 161, seed: 41 }],
  ['TSLA', { name: 'Tesla', category: 'Stocks', reference: 342, seed: 37 }],
  ['XAU', { name: 'Gold', category: 'Commodities', reference: 3024, seed: 54 }],
  ['WTI', { name: 'Crude oil', category: 'Commodities', reference: 68, seed: 22 }],
])

// Deterministic, bounded noise at several time scales. Sampling an instant on
// two charts (or from the order book) always gives the same price at that time.
function noise(seed: number, time: number) {
  const index = Math.floor(time)
  const at = (i: number) => {
    let x = (i + Math.imul(seed, 103283)) | 0
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b)
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b)
    return (x ^ (x >>> 16)) / 2147483648
  }
  const start = at(index)
  return start + (at(index + 1) - start) * (time - index)
}

function sample(instrument: Instrument, at: number) {
  const { seed, reference, category } = instrument
  const day = at / durationMs['1D']
  const volatility = category === 'Crypto' ? 1 : 0.62
  const displacement =
    noise(seed, day / 40) * 0.15 +
    noise(seed, day / 4) * 0.072 +
    noise(seed, day * 2) * 0.021 +
    noise(seed, day * 10) * 0.012 +
    noise(seed, day * 40) * 0.006 +
    noise(seed, day * 146) * 0.0036 +
    noise(seed, day * 550) * 0.002 +
    noise(seed, day * 1876) * 0.0012 +
    noise(seed, day * 4870) * 0.0008
  return Math.round(reference * (1 + volatility * displacement) * 10_000)
}

export function isListed(symbol: unknown): symbol is string {
  return typeof symbol === 'string' && catalog.has(symbol)
}

export function priceTicks(symbol: string, at: number) {
  const instrument = catalog.get(symbol)
  if (!instrument) throw new Error('Unknown instrument in ledger')
  return sample(instrument, at)
}

export function series(symbol: string, range: MarketRange, at: number, count = 121) {
  return Array.from(
    { length: count },
    (_, i) => priceTicks(symbol, at - durationMs[range] * (1 - i / (count - 1))) / 10_000,
  )
}

export function getAsset(symbol: string, now = Date.now(), favorite = false): Asset | undefined {
  const instrument = catalog.get(symbol)
  if (!instrument) return undefined
  const { name, category } = instrument
  const spark = series(symbol, '1D', now, 32)
  const price = spark[spark.length - 1]
  const change = Math.round((price / spark[0] - 1) * 10_000) / 100
  return { symbol, name, category, spark, price, change, favorite }
}

export function allAssets(now: number, favorites: Set<string>) {
  return Array.from(catalog.keys(), (symbol) => getAsset(symbol, now, favorites.has(symbol))!)
}
