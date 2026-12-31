// Server-side accounting rules shared by the D1 and Telegram storage adapters.
// All functions are deterministic given an authenticated account and clock.
import type {
  MarketDetail,
  MarketRange,
  Markets,
  Order,
  Orders,
  Portfolio,
  Quote,
  Side,
} from '../shared/engine'
import { ApiError, fields, invalid } from './http'
import { allAssets, getAsset, isListed, priceTicks, series } from './market'

export interface Position {
  symbol: string
  quantity_atoms: number
  cost_cents: number
}

export interface StoredQuote {
  id: string
  symbol: string
  side: Side
  quantity_atoms: number
  price_ticks: number
  amount_cents: number
  fee_cents: number
  expires_at: number
}

// 10^8 atoms per asset × 10^4 price ticks per USD / 100 cents per USD.
// Use bigint for intermediate products, integers for storage, never a float fill.
const scale = 10_000_000_000n
const marketValue = (atoms: number, ticks: number) =>
  Number((BigInt(atoms) * BigInt(ticks) + scale / 2n) / scale)
const percent = (change: number, basis: number) =>
  basis > 0 ? Math.round((change * 10_000) / basis) / 100 : 0

function decimal(input: unknown, places: number) {
  if (typeof input !== 'string' || !/^(?:[0-9]{1,8}(?:\.[0-9]{0,8})?|\.[0-9]{1,8})$/.test(input)) {
    invalid('Enter a positive decimal amount or quantity.')
  }
  const [whole, fraction = ''] = input.split('.')
  if (fraction.length > places) invalid('Use up to ' + places + ' decimal places.')
  const value = Number(whole + fraction.padEnd(places, '0'))
  if (!Number.isSafeInteger(value) || value < 1) invalid('Enter a positive amount or quantity.')
  return value
}

export function displayQuote(row: StoredQuote): Quote {
  return {
    id: row.id,
    symbol: row.symbol,
    side: row.side,
    quantity: row.quantity_atoms / 1e8,
    price: row.price_ticks / 1e4,
    amount: row.amount_cents / 100,
    fee: row.fee_cents / 100,
    total: (row.amount_cents + (row.side === 'buy' ? row.fee_cents : -row.fee_cents)) / 100,
    expiresAt: row.expires_at,
  }
}

export function insufficient(side: Side): never {
  throw new ApiError(
    409,
    'INSUFFICIENT_BALANCE',
    side === 'buy'
      ? 'Not enough simulated cash to cover this order and its fee.'
      : 'Not enough units in your simulated portfolio.',
  )
}

export function orderIntent(body: Record<string, unknown>, now: number) {
  fields(body, 'symbol', 'side', 'quantity', 'amount')
  const { symbol, side } = body
  if (!isListed(symbol) || (side !== 'buy' && side !== 'sell'))
    invalid('Select a listed market and side.')
  const byAmount = 'amount' in body
  if (byAmount === 'quantity' in body) invalid('Enter either an amount or a quantity.')
  const ticks = priceTicks(symbol, now)
  const requested = byAmount ? decimal(body.amount, 2) : undefined
  const atoms =
    requested === undefined
      ? decimal(body.quantity, 8)
      : Number((BigInt(requested) * scale) / BigInt(ticks))
  if (!Number.isSafeInteger(atoms) || atoms < 1) invalid('Order quantity is out of range.')
  const cents = requested ?? marketValue(atoms, ticks)
  if (cents < 1 || cents > 100_000_000) invalid('Order amount is out of range.')
  const fee = Math.ceil(cents / 1000)

  return { symbol, side, ticks, requested, atoms, cents, fee, now } as const
}

export function priceOrder(
  intent: ReturnType<typeof orderIntent>,
  available: { cash_cents: number; held: number },
): Omit<StoredQuote, 'id'> {
  const { symbol, side, ticks, requested, cents, fee, now } = intent
  let atoms = intent.atoms
  if (side === 'buy') {
    if (cents + fee > available.cash_cents) insufficient(side)
  } else {
    // A sell by displayed dollar value can close all units despite rounding.
    if (requested === marketValue(available.held, ticks)) atoms = available.held
    if (atoms > available.held) insufficient(side)
    if (atoms < available.held && marketValue(available.held - atoms, ticks) < 100) {
      invalid('Leave at least $1 in the position or sell the full quantity.')
    }
  }
  if (cents < 100 && !(side === 'sell' && atoms === available.held)) invalid('Minimum order is $1.')

  return {
    symbol,
    side,
    price_ticks: ticks,
    quantity_atoms: atoms,
    amount_cents: cents,
    fee_cents: fee,
    expires_at: now + 60_000,
  }
}

export function releasedCost(quote: StoredQuote, held: number, cost: number) {
  if (quote.side === 'buy') return 0
  if (quote.quantity_atoms > held) insufficient('sell')
  if (held > quote.quantity_atoms && marketValue(held - quote.quantity_atoms, quote.price_ticks) < 100) {
    throw new ApiError(409, 'POSITION_CHANGED', 'Your position changed. Review a new order.')
  }
  // Weighted-average cost basis, rounded half up. A full sale releases all cost.
  return Number((BigInt(cost) * BigInt(quote.quantity_atoms) + BigInt(held) / 2n) / BigInt(held))
}

export function assertId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) invalid()
}

export function orderPage(entries: Order[]): Orders {
  const orders = entries.slice(0, 30)
  return { orders, next: entries.length > 30 ? orders[29].id : null }
}

export function equityAt(at: number, cashCents: number, inventory: Record<string, number>) {
  const marked = Object.entries(inventory).reduce(
    (total, [symbol, atoms]) => total + marketValue(atoms, priceTicks(symbol, at)),
    cashCents,
  )
  return marked / 100
}

export function markedPortfolio(
  row: { cash_cents: number; realized_cents: number; opening: number },
  positions: Position[],
  asOf: number,
  since: number,
  points: number[],
): Portfolio {
  let value = row.cash_cents
  const holdings = positions
    .map(({ symbol, quantity_atoms, cost_cents }) => {
      const ticks = priceTicks(symbol, asOf)
      const marked = marketValue(quantity_atoms, ticks)
      value += marked
      const change = marked - cost_cents
      return {
        symbol,
        quantity: quantity_atoms / 1e8,
        price: ticks / 1e4,
        value: marked / 100,
        cost: cost_cents / 100,
        pnl: change / 100,
        pnlPercent: percent(change, cost_cents),
      }
    })
    .sort((a, b) => b.value - a.value)
  const pnl = value - row.opening
  return {
    asOf,
    since,
    cash: row.cash_cents / 100,
    value: value / 100,
    pnl: pnl / 100,
    pnlPercent: percent(pnl, row.opening),
    realized: row.realized_cents / 100,
    unrealized: (pnl - row.realized_cents) / 100,
    holdings,
    points: [...points, value / 100],
  }
}

export function rangeOf<T extends string>(value: string | null, allowed: readonly T[]): T {
  const range = allowed.find((r) => r === (value ?? '1D'))
  if (!range) invalid('Choose an available timeframe.')
  return range
}

export function marketView(
  symbol: string | null,
  range: MarketRange,
  favorites: Set<string>,
  asOf: number,
): Markets | MarketDetail {
  if (symbol === null) return { assets: allAssets(asOf, favorites), asOf }
  const asset = getAsset(symbol, asOf, favorites.has(symbol))
  if (!asset) invalid('Unknown market.')
  return { asset, points: series(symbol, range, asOf), asOf }
}

export function watchlistInput(body: Record<string, unknown>) {
  fields(body, 'symbol', 'favorite')
  const { symbol, favorite } = body
  if (!isListed(symbol) || typeof favorite !== 'boolean') invalid()
  return { symbol, favorite }
}
