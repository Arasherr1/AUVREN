import type { History, MarketSnapshot } from './market'
// Display amounts use the declared quote currency. The local simulator retains USD.
// Order inputs are decimal strings. The server handles all precision and fills.
export const marketRanges = ['1H', '4H', '1D', '1W', '1M', '1Y'] as const
export const portfolioRanges = ['1D', '1W', '1M', '1Y', 'ALL'] as const
export type MarketRange = (typeof marketRanges)[number]
export type PortfolioRange = (typeof portfolioRanges)[number]
export type Side = 'buy' | 'sell'

const hour = 3_600_000
const day = 24 * hour
export const durationMs: Record<MarketRange, number> = {
  '1H': hour,
  '4H': 4 * hour,
  '1D': day,
  '1W': 7 * day,
  '1M': 30 * day,
  '1Y': 365 * day,
}

export interface Asset {
  snapshot?: MarketSnapshot
  symbol: string
  name: string
  category: 'Crypto' | 'Stocks' | 'Commodities'
  price: number
  change: number
  spark: number[]
  favorite: boolean
}
export interface Markets {
  provider?: 'wallex'
  favorites?: string[]
  assets: Asset[]
  asOf: number
}
export interface MarketDetail {
  history?: History
  asset: Asset
  points: number[]
  asOf: number
}
export interface Holding {
  markStatus?: 'live' | 'stale' | 'delayed'
  priceTimestamp?: number | null
  fetchedAt?: number
  instrumentId?: string
  quantityExact?: string
  priceExact?: string
  symbol: string
  quantity: number
  price: number
  value: number
  cost: number
  pnl: number
  pnlPercent: number
}
export interface UnpricedHolding {
  symbol: string
  quantity: number
  quantityExact: string
  cost: number
}

export interface LegacyAccount {
  currency: 'USD'
  cash: number
  realized: number
  holdings: UnpricedHolding[]
  favorites: string[]
}

export interface Portfolio {
  currency?: 'USDT' | 'USD'
  valuation?: 'complete' | 'partial'
  missing?: string[]
  unpriced?: UnpricedHolding[]
  legacy?: LegacyAccount
  // Native charts must keep the nulls. Each marks an unverified interval.
  history?: (number | null)[]
  historyPartial?: boolean
  since: number
  cash: number
  value: number
  pnl: number
  pnlPercent: number
  realized: number
  unrealized: number
  holdings: Holding[]
  points: number[]
  asOf: number
}
export type OrderInput = {
  symbol: string
  side: Side
} & ({ amount: string } | { quantity: string })
export interface Quote {
  currency?: 'USD' | 'USDT'
  provider?: 'wallex' | 'simulation'
  instrumentId?: string
  priceExact?: string
  quantityExact?: string
  priceTimestamp?: number
  fetchedAt?: number
  quotedAt?: number
  id: string
  symbol: string
  side: Side
  price: number
  quantity: number
  amount: number
  fee: number
  total: number
  expiresAt: number
}
export interface Order extends Quote {
  createdAt: number
}
export interface Orders {
  next: string | null
  orders: Order[]
}
