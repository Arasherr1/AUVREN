// API amounts are display values in simulated USD, whole asset units and percent.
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
  symbol: string
  name: string
  category: 'Crypto' | 'Stocks' | 'Commodities'
  price: number
  change: number
  spark: number[]
  favorite: boolean
}
export interface Markets {
  assets: Asset[]
  asOf: number
}
export interface MarketDetail {
  asset: Asset
  points: number[]
  asOf: number
}
export interface Holding {
  symbol: string
  quantity: number
  price: number
  value: number
  cost: number
  pnl: number
  pnlPercent: number
}
export interface Portfolio {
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
