import { portfolioRanges } from '../../shared/engine'
import type { MarketDataProvider } from '../../shared/market'
import { ApiError, fields, invalid } from '../../worker/http'
import type { Ledger, TradingState } from '../engine'
import { checkId, checkSymbol, matching, paperPolicy, preview, receipt, settle } from './orders'
import { livePortfolio } from './portfolio'
import type { MarketAccount } from './types'
export { livePortfolio }

function practice(now: number): MarketAccount {
  return {
    version: 2,
    openedAt: now,
    openingCents: 1_000_000,
    cashCents: 1_000_000,
    realizedCents: 0,
    holdings: [],
    quotes: [],
  }
}

export function initialLiveTrading(now: number): TradingState {
  return {
    openedAt: now,
    openingCents: 0,
    cashCents: 0,
    realizedCents: 0,
    holdings: [],
    quotes: [],
    favorites: ['BTC', 'ETH', 'SOL', 'BNB', 'TON'],
    usdt: practice(now),
  }
}

// A new practice pocket is a separate grant, never an exchange rate. Preserve
// the original USD balances, positions, pending IDs and favorite symbols.
export function initializeLive(state: TradingState, now: number): boolean {
  if ('usdt' in state) {
    if (state.usdt?.version !== 2) throw Error('Unsupported practice account')
    return false
  }
  state.usdt = { ...practice(now), legacyFavorites: state.favorites.slice() }
  return true
}

async function watchlist(
  state: TradingState,
  body: Record<string, unknown>,
  markets: MarketDataProvider,
) {
  fields(body, 'symbol', 'favorite')
  const { symbol, favorite } = body
  checkSymbol(symbol)
  if (typeof favorite !== 'boolean') invalid()
  const selected = new Set(state.favorites)
  if (favorite && !selected.has(symbol)) {
    if (selected.size >= paperPolicy.maxFavorites) invalid('Watchlist is full.')
    const list = await (markets.marks?.() ?? markets.list())
    if (!list.some((m) => matching(m, symbol))) invalid('Choose a listed market.')
    selected.add(symbol)
  } else if (!favorite) selected.delete(symbol)
  state.favorites = Array.from(selected)
  return { favorite }
}

export async function liveTrade(
  state: TradingState,
  method: string,
  path: string,
  body: Record<string, unknown>,
  now: number,
  history: Ledger,
  markets: MarketDataProvider,
): Promise<unknown> {
  const account = state.usdt
  if (!account || account.version !== 2) throw Error('Missing practice account')
  const started = Date.now()
  const clock = () => now + Math.max(0, Date.now() - started)
  const [route, query, ...extra] = path.split('?')
  if (extra.length || (method !== 'GET' && query !== undefined)) invalid()
  if (method === 'GET') {
    fields(body)
    if (route === '/api/portfolio') {
      const range = portfolioRanges.find((r) => (query ?? 'range=1D') === 'range=' + r)
      if (!range) invalid('Choose an available timeframe.')
      return livePortfolio(state, now, history, markets, range)
    }
    if (route === '/api/orders') {
      let before: string | null = null
      if (query !== undefined) {
        if (!query.startsWith('before=')) invalid()
        before = query.slice(7)
        checkId(before)
      }
      const entries = await history.list(before, 31)
      const orders = entries.slice(0, 30).map((entry) => receipt(entry.order))
      return { orders, next: entries.length > 30 ? orders[29].id : null }
    }
  } else if (method === 'POST') {
    if (route === '/api/watchlist') return watchlist(state, body, markets)
    if (route === '/api/orders/preview') return preview(account, body, history, markets, clock)
    if (route === '/api/orders') return settle(account, body, history, markets, clock)
  }
  throw new ApiError(404, 'NOT_FOUND', 'Endpoint not found.')
}
