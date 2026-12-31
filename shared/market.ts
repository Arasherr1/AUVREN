import type { MarketRange } from './engine'

export type Freshness = 'live' | 'delayed' | 'stale' | 'unavailable'
export interface MarketSnapshot {
  instrumentId: string
  provider: 'wallex'
  providerId: string
  baseAsset: string
  quoteAsset: 'USDT'
  name: string
  pricePrecision: number | null
  quantityPrecision: number | null
  enabled: boolean
  lastPrice: string
  change24hPercent: number | null
  high24h: string | null
  low24h: string | null
  volume24h: string | null
  sourceTimestamp: number | null
  catalogueFetchedAt?: number
  fetchedAt: number
  status: Freshness
  spark?: number[]
}
export interface Candle {
  time: number
  open: string
  high: string
  low: string
  close: string
  volume: string | null
  final: boolean
}
export interface History {
  candles: Candle[]
  intervalMs: number
  fetchedAt: number
  status: Freshness
}
export interface MarketDataProvider {
  list(): Promise<MarketSnapshot[]>
  marks?(): Promise<MarketSnapshot[]>
  snapshot(base: string): Promise<MarketSnapshot | null>
  history(base: string, range: MarketRange): Promise<History>
}
export interface MarketRuntime {
  fetch: (
    url: string,
    options?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => Promise<{
    ok: boolean
    status: number
    text(): Promise<string>
    headers?: { get(name: string): string | null }
  }>
  cache: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown, options: { ttl: number }): Promise<unknown>
    add(key: string, value: unknown, options: { ttl: number }): Promise<boolean>
    delete(key: string): Promise<unknown>
    incr(key: string, by: number, options: { ttl: number }): Promise<number>
  }
}
