import type { MarketAccount, MarketFill } from './finance/types'
import {
  durationMs,
  marketRanges,
  portfolioRanges,
  type Order,
  type Portfolio,
  type PortfolioRange,
} from '../shared/engine'
import { ApiError, fields, invalid } from '../worker/http'
import {
  assertId,
  displayQuote,
  equityAt,
  insufficient,
  markedPortfolio,
  marketView,
  orderIntent,
  orderPage,
  priceOrder,
  rangeOf,
  releasedCost,
  watchlistInput,
  type Position,
  type StoredQuote,
} from '../worker/trading'

// JSON-safe per-account state. The adapter must supply an authenticated user's
// state, clock and ledger, then atomically persist this state and any staged fill.
export interface TradingState {
  usdt?: MarketAccount
  openedAt: number
  openingCents: number
  cashCents: number
  realizedCents: number
  holdings: Position[]
  favorites: string[]
  quotes: StoredQuote[]
}

export type LedgerEntry = LegacyFill | MarketFill
interface LegacyFill {
  era?: 'simulation'
  id: string
  createdAt: number
  order: Order
  cashCents: number
  realizedCents: number
  releasedCents: number
  positions: Record<string, number>
  // Preserve exact integer amounts for reconciliation independent of display precision.
  fill: StoredQuote
  sampledAt?: number
}

export interface Ledger {
  readonly account?: string
  id(): Promise<string>
  append(entry: LedgerEntry): void
  find(id: string): Promise<LedgerEntry | null>
  list(before: string | null, limit: number): Promise<LedgerEntry[]>
  samples(start: number, end: number): Promise<LedgerEntry[]>
}

// v1 simulator for legacy fixtures only. The native dispatcher imports the
// real-price path from finance/live and never runs this simulator.
export function initialTrading(now: number): TradingState {
  return {
    openedAt: now,
    openingCents: 1_000_000,
    cashCents: 1_000_000,
    realizedCents: 0,
    holdings: [],
    favorites: ['TON', 'BTC', 'ETH', 'SOL', 'BNB'],
    quotes: [],
  }
}

async function preview(
  state: TradingState,
  body: Record<string, unknown>,
  now: number,
  history: Ledger,
) {
  const intent = orderIntent(body, now)
  const position = state.holdings.find((h) => h.symbol === intent.symbol)
  const offer = priceOrder(intent, { cash_cents: state.cashCents, held: position?.quantity_atoms ?? 0 })
  const pending = state.quotes.filter((q) => q.expires_at > now)
  if (pending.length >= 16)
    throw new ApiError(429, 'QUOTE_LIMIT', 'Too many open quotes. Try again in a minute.')
  const id = await history.id()
  assertId(id)
  const quote = { ...offer, id }
  state.quotes = [...pending, quote]
  return displayQuote(quote)
}

async function execute(
  state: TradingState,
  body: Record<string, unknown>,
  now: number,
  history: Ledger,
): Promise<Order> {
  fields(body, 'quoteId')
  const { quoteId } = body
  assertId(quoteId)
  const quote = state.quotes.find((q) => q.id === quoteId)
  if (!quote) {
    const prior = await history.find(quoteId)
    if (prior) return prior.order
    throw new ApiError(404, 'NO_QUOTE', 'Quote unavailable or expired. Review a new order.')
  }
  if (quote.expires_at <= now) throw new ApiError(409, 'EXPIRED', 'Quote expired. Review a new order.')
  const buy = quote.side === 'buy'
  const position = state.holdings.find((h) => h.symbol === quote.symbol)
  const held = position?.quantity_atoms ?? 0
  const cost = position?.cost_cents ?? 0
  const released = releasedCost(quote, held, cost)
  const delta = (buy ? -quote.amount_cents : quote.amount_cents) - quote.fee_cents
  const cashCents = state.cashCents + delta
  if (cashCents < 0) insufficient('buy')
  const realizedCents = state.realizedCents + (buy ? 0 : delta - released)
  const units = held + (buy ? quote.quantity_atoms : -quote.quantity_atoms)
  const basis = cost - (buy ? delta : released)
  if (![cashCents, realizedCents, units, basis].every(Number.isSafeInteger) || units < 0 || basis < 0) {
    invalid('Order exceeds simulated account limits.')
  }
  const holdings = state.holdings.filter((h) => h.symbol !== quote.symbol)
  if (units > 0) holdings.push({ symbol: quote.symbol, quantity_atoms: units, cost_cents: basis })
  const positions = Object.fromEntries(holdings.map((h) => [h.symbol, h.quantity_atoms]))
  const order = { ...displayQuote(quote), createdAt: now }
  history.append({
    id: quoteId,
    createdAt: now,
    order,
    fill: quote,
    cashCents,
    realizedCents,
    releasedCents: released,
    positions,
  })
  state.holdings = holdings
  state.realizedCents = realizedCents
  state.cashCents = cashCents
  state.quotes = state.quotes.filter((q) => q.id !== quoteId && q.expires_at > now)
  return order
}

export async function portfolio(
  state: TradingState,
  now: number,
  history: Ledger,
  range: PortfolioRange = '1D',
): Promise<Portfolio> {
  if (state.usdt) throw Error('The legacy account is archived')
  const since = Math.max(state.openedAt, range === 'ALL' ? 0 : now - durationMs[range])
  // The adapter omits samples before the first fill. Those slots have only
  // the opening cash grant. The last point is always the current valuation.
  const samples = await history.samples(since, now)
  const missing = 47 - samples.length
  const points = Array.from({ length: 47 }, (_, i) => {
    if (i < missing) return state.openingCents / 100
    const snapshot = samples[i - missing]
    if (snapshot.era === 'wallex') throw Error('Incompatible ledger era')
    const at = snapshot.sampledAt ?? since + Math.floor(((now - since) * i) / 47)
    return equityAt(at, snapshot.cashCents, snapshot.positions)
  })
  return markedPortfolio(
    {
      opening: state.openingCents,
      cash_cents: state.cashCents,
      realized_cents: state.realizedCents,
    },
    state.holdings,
    now,
    since,
    points,
  )
}

export async function trade(
  state: TradingState,
  method: string,
  path: string,
  body: Record<string, unknown>,
  now: number,
  history: Ledger,
): Promise<unknown> {
  if (state.usdt) throw Error('The legacy account is archived')
  // Telegram transports the logical route as a string. Only the two ASCII
  // parameters emitted by the app are supported, exactly once per request.
  const [route, query, ...extra] = path.split('?')
  let parameter: string | null = null
  if (query !== undefined) {
    const name = route === '/api/orders' ? 'before' : 'range'
    const valid =
      route === '/api/orders' || route === '/api/portfolio' || route.startsWith('/api/markets/')
    if (method !== 'GET' || !valid || extra.length || !query.startsWith(name + '=')) invalid()
    parameter = query.slice(name.length + 1)
  }
  if (method === 'GET') {
    fields(body)
    if (route === '/api/markets' || route.startsWith('/api/markets/')) {
      const symbol = route === '/api/markets' ? null : route.slice('/api/markets/'.length)
      return marketView(symbol, rangeOf(parameter, marketRanges), new Set(state.favorites), now)
    }
    if (route === '/api/portfolio')
      return portfolio(state, now, history, rangeOf(parameter, portfolioRanges))
    if (route === '/api/orders') {
      if (parameter !== null) assertId(parameter)
      const entries = await history.list(parameter, 31)
      return orderPage(entries.map((entry) => entry.order))
    }
  } else if (method === 'POST') {
    if (route === '/api/watchlist') {
      const { symbol, favorite } = watchlistInput(body)
      const selected = new Set(state.favorites)
      if (favorite) selected.add(symbol)
      else selected.delete(symbol)
      state.favorites = Array.from(selected)
      return { favorite }
    }
    if (route === '/api/orders/preview') return preview(state, body, now, history)
    if (route === '/api/orders') return execute(state, body, now, history)
  }
  throw new ApiError(404, 'NOT_FOUND', 'Endpoint not found.')
}
