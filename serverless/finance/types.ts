import type { Side, Order } from '../../shared/engine'

// Compact because each marked position is copied into settlement snapshots.
export type PositionMark = [settledAt: number, tradedAt: number, priceExact: string]

export interface MarketPosition {
  instrumentId: string
  symbol: string
  quantityAtoms: string
  costCents: number
  mark: PositionMark
}

export interface Reference {
  priceExact: string
  priceTimestamp: number
  catalogueFetchedAt: number
  fetchedAt: number
}

export interface PaperQuote extends Reference {
  id: string
  account: string
  symbol: string
  instrumentId: string
  provider: 'wallex'
  currency: 'USDT'
  side: Side
  quantity_atoms: string
  amountCents: number
  feeCents: number
  totalCents: number
  quotedAt: number
  expiresAt: number
}

export interface MarketAccount {
  version: 2
  openedAt: number
  openingCents: number
  cashCents: number
  realizedCents: number
  holdings: MarketPosition[]
  quotes: PaperQuote[]
  // Presence of this copy distinguishes a migrated USD account from a new account.
  legacyFavorites?: string[]
}

export interface MarketFill {
  era: 'wallex'
  id: string
  createdAt: number
  order: Order
  cashCents: number
  realizedCents: number
  releasedCents: number
  positions: Record<string, string>
  marks: Record<string, PositionMark>
  fill: PaperQuote
  verification: Reference
  commitBefore: number
  sampledAt?: number
}
