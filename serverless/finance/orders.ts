import type { Order, Quote } from '../../shared/engine'
import type { MarketDataProvider, MarketSnapshot } from '../../shared/market'
import {
  assetDecimals,
  assetScale,
  decimalAtoms,
  displayAtoms,
  largestCents,
  paperFeeCents,
  unitsForAmount,
  valueCents,
} from '../../shared/precision'
import { ApiError, fields, invalid } from '../../worker/http'
import type { Ledger } from '../engine'
import type { MarketAccount, PaperQuote, Reference } from './types'

// Application risk limits. These are not Wallex quotas or execution rules.
export const paperPolicy = {
  quoteMs: 15_000,
  maxSourceAgeMs: 30_000,
  maxFetchAgeMs: 15_000,
  clockToleranceMs: 5_000,
  driftBasisPoints: 25,
  maxPositions: 32,
  maxFavorites: 64,
  maxPending: 16,
} as const

function noReference(): never {
  throw new ApiError(
    409,
    'PRICE_UNAVAILABLE',
    'A fresh Wallex trade is required. Review a new quote when available.',
  )
}

function changed(): never {
  throw new ApiError(409, 'PRICE_CHANGED', 'Market terms changed. Review a new quote.')
}

function insufficient(buy: boolean): never {
  throw new ApiError(
    409,
    'INSUFFICIENT_BALANCE',
    buy
      ? 'Not enough virtual USDT to cover the order and fee.'
      : 'Not enough units in your virtual position.',
  )
}

function expired(): never {
  throw new ApiError(409, 'EXPIRED', 'Quote expired. Review a new order.')
}

export function checkId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value))
    invalid()
}

export function checkSymbol(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Z0-9]{1,20}$/.test(value))
    invalid('Choose a listed cryptocurrency.')
}

function exactCents(n: bigint): number {
  if (n < -largestCents || n > largestCents) invalid('This size exceeds practice account limits.')
  return Number(n)
}

// A snapshot alone is not evidence of freshness. Both the trade and retrieval
// clocks are rechecked, including the wait for the provider response.
export function matching(snapshot: MarketSnapshot, symbol: string) {
  return (
    snapshot.provider === 'wallex' &&
    snapshot.providerId === symbol + 'USDT' &&
    snapshot.instrumentId === 'wallex:' + symbol + 'USDT' &&
    snapshot.baseAsset === symbol &&
    snapshot.quoteAsset === 'USDT'
  )
}

async function reference(symbol: string, markets: MarketDataProvider, clock: () => number) {
  const snapshot = await markets.snapshot(symbol).catch(() => null)
  if (
    !snapshot ||
    !matching(snapshot, symbol) ||
    snapshot.enabled !== true ||
    snapshot.status !== 'live'
  )
    noReference()
  const { lastPrice, sourceTimestamp, fetchedAt, pricePrecision, quantityPrecision, instrumentId } =
    snapshot
  const { catalogueFetchedAt } = snapshot
  const now = clock()
  const qtyPrecision = quantityPrecision ?? assetDecimals
  const ticks = decimalAtoms(lastPrice, assetDecimals, pricePrecision ?? assetDecimals)
  if (
    !ticks ||
    !Number.isInteger(qtyPrecision) ||
    qtyPrecision < 0 ||
    qtyPrecision > assetDecimals ||
    catalogueFetchedAt === undefined ||
    !Number.isSafeInteger(catalogueFetchedAt) ||
    catalogueFetchedAt <= 0 ||
    catalogueFetchedAt - now > paperPolicy.clockToleranceMs ||
    !Number.isSafeInteger(fetchedAt) ||
    !Number.isSafeInteger(sourceTimestamp) ||
    sourceTimestamp === null ||
    sourceTimestamp <= 0 ||
    fetchedAt <= 0 ||
    fetchedAt - now > paperPolicy.clockToleranceMs ||
    sourceTimestamp - now > paperPolicy.clockToleranceMs ||
    sourceTimestamp - fetchedAt > paperPolicy.clockToleranceMs
  )
    noReference()
  const validUntil = Math.min(
    catalogueFetchedAt + paperPolicy.maxFetchAgeMs,
    sourceTimestamp + paperPolicy.maxSourceAgeMs,
    fetchedAt + paperPolicy.maxFetchAgeMs,
  )
  if (now >= validUntil) noReference()
  const evidence: Reference = {
    priceExact: displayAtoms(ticks),
    priceTimestamp: sourceTimestamp,
    catalogueFetchedAt,
    fetchedAt,
  }
  return { ticks, qtyPrecision, evidence, instrumentId, now, validUntil }
}

function view(q: PaperQuote): Quote {
  const quantityExact = displayAtoms(BigInt(q.quantity_atoms))
  return {
    id: q.id,
    symbol: q.symbol,
    side: q.side,
    instrumentId: q.instrumentId,
    currency: q.currency,
    provider: q.provider,
    priceExact: q.priceExact,
    quantityExact,
    priceTimestamp: q.priceTimestamp,
    fetchedAt: q.fetchedAt,
    quotedAt: q.quotedAt,
    expiresAt: q.expiresAt,
    price: Number(q.priceExact),
    quantity: Number(quantityExact),
    amount: q.amountCents / 100,
    fee: q.feeCents / 100,
    total: q.totalCents / 100,
  }
}

// Pre-v2 entries have no currency or provider fields. Add explicit labels to
// their response projection only; never modify the persisted receipt.
export function receipt(order: Order): Order {
  return order.currency ? order : { ...order, currency: 'USD', provider: 'simulation' }
}

function validateRemaining(held: bigint, units: bigint, price: bigint) {
  if (units > held) insufficient(false)
  if (held > units && valueCents(held - units, price) < 100n)
    invalid('Leave at least 1 USDT in the position or sell all units.')
}

export async function preview(
  account: MarketAccount,
  body: Record<string, unknown>,
  history: Ledger,
  markets: MarketDataProvider,
  clock: () => number,
): Promise<Quote> {
  fields(body, 'symbol', 'side', 'amount', 'quantity')
  const { symbol, side } = body
  checkSymbol(symbol)
  if (side !== 'buy' && side !== 'sell') invalid()
  const byAmount = 'amount' in body
  const byQuantity = 'quantity' in body
  if (byAmount === byQuantity) invalid('Enter an amount or quantity.')
  const request = byAmount ? decimalAtoms(body.amount, 2) : decimalAtoms(body.quantity)
  if (!request || (byAmount && request > 100_000_000n))
    invalid('Order amount or quantity is out of range.')
  if (!history.account) throw Error('Missing account binding')
  const { ticks, qtyPrecision, evidence, instrumentId, now, validUntil } = await reference(
    symbol,
    markets,
    clock,
  )
  const position = account.holdings.find((p) => p.symbol === symbol)
  if (position && position.instrumentId !== instrumentId) changed()
  const buy = side === 'buy'
  const held = BigInt(position?.quantityAtoms ?? '0')
  let units = byAmount ? unitsForAmount(request, ticks, qtyPrecision) : request
  // Exact closes remain possible after a change to quantity precision.
  if (!buy && byAmount && request === valueCents(held, ticks)) units = held
  if (units <= 0n || units >= assetScale * assetScale)
    invalid('Quantity is outside the supported range.')
  const close = !buy && units === held
  if (!close && units % 10n ** BigInt(assetDecimals - qtyPrecision))
    invalid('Use at most ' + qtyPrecision + ' quantity decimals.')
  // Value the actual whole lot after rounding quantity down. Never debit
  // for an unpurchased fraction or credit more than the rounded sale.
  const cents = valueCents(units, ticks)
  if (cents <= 0n || cents > 100_000_000n) invalid('Order amount is out of range.')
  if (!close && cents < 100n) invalid('Minimum order is 1 virtual USDT.')
  const fee = paperFeeCents(cents)
  const total = cents + (buy ? fee : -fee)
  if (buy) {
    if (total > BigInt(account.cashCents)) insufficient(true)
    if (units + held >= assetScale * assetScale) invalid('Position exceeds supported limits.')
    if (!position && account.holdings.length >= paperPolicy.maxPositions)
      invalid('Close a position before opening another market.')
  } else validateRemaining(held, units, ticks)
  const pending = account.quotes.filter((item) => item.expiresAt > now)
  if (pending.length >= paperPolicy.maxPending)
    throw new ApiError(429, 'QUOTE_LIMIT', 'Too many pending quotes. Try again shortly.')
  const id = await history.id()
  checkId(id)
  const q: PaperQuote = {
    id,
    account: history.account,
    symbol,
    instrumentId,
    currency: 'USDT',
    provider: 'wallex',
    side,
    ...evidence,
    quantity_atoms: units.toString(),
    amountCents: exactCents(cents),
    feeCents: exactCents(fee),
    totalCents: exactCents(total),
    quotedAt: now,
    expiresAt: now + paperPolicy.quoteMs,
  }
  if (clock() >= q.expiresAt) expired()
  if (clock() >= validUntil) noReference()
  account.quotes = [...pending, q]
  return view(q)
}

export async function settle(
  account: MarketAccount,
  body: Record<string, unknown>,
  history: Ledger,
  markets: MarketDataProvider,
  clock: () => number,
): Promise<Order> {
  fields(body, 'quoteId')
  const { quoteId } = body
  checkId(quoteId)
  const q = account.quotes.find((item) => item.id === quoteId)
  if (!q) {
    const prior = await history.find(quoteId)
    if (prior) return receipt(prior.order)
    throw new ApiError(404, 'NO_QUOTE', 'Quote unavailable. Review a new order.')
  }
  if (!history.account || q.account !== history.account)
    throw new ApiError(404, 'NO_QUOTE', 'Quote unavailable.')
  if (clock() >= q.expiresAt) expired()
  const current = await reference(q.symbol, markets, clock)
  const { now, evidence, ticks, qtyPrecision } = current
  if (now >= q.expiresAt) expired()
  const locked = decimalAtoms(q.priceExact)
  if (!locked || current.instrumentId !== q.instrumentId || evidence.priceTimestamp < q.priceTimestamp)
    changed()
  const drift = ticks > locked ? ticks - locked : locked - ticks
  if (drift * 10_000n > locked * BigInt(paperPolicy.driftBasisPoints)) changed()

  const buy = q.side === 'buy'
  const position = account.holdings.find((p) => p.symbol === q.symbol)
  if (position && position.instrumentId !== q.instrumentId) changed()
  const held = BigInt(position?.quantityAtoms ?? '0')
  const basis = BigInt(position?.costCents ?? 0)
  const units = BigInt(q.quantity_atoms)
  if ((buy || units !== held) && units % 10n ** BigInt(assetDecimals - qtyPrecision)) changed()
  if (!buy) validateRemaining(held, units, locked)
  if (buy && !position && account.holdings.length >= paperPolicy.maxPositions) changed()
  const net = BigInt(q.totalCents)
  const cash = BigInt(account.cashCents) + (buy ? -net : net)
  if (cash < 0n) insufficient(true)
  const released = buy ? 0n : (basis * units + held / 2n) / held
  const realized = BigInt(account.realizedCents) + (buy ? 0n : net - released)
  const cost = buy ? basis + net : basis - released
  const remaining = held + (buy ? units : -units)
  if (remaining < 0n || remaining >= assetScale * assetScale || cost < 0n)
    invalid('Position exceeds supported limits.')
  const holdings = account.holdings.filter((p) => p.symbol !== q.symbol)
  if (remaining > 0n)
    holdings.push({
      symbol: q.symbol,
      instrumentId: q.instrumentId,
      quantityAtoms: remaining.toString(),
      costCents: exactCents(cost),
      mark: [now, evidence.priceTimestamp, evidence.priceExact],
    })
  const order = { ...view(q), createdAt: now }
  const cashCents = exactCents(cash)
  const realizedCents = exactCents(realized)
  const positions = Object.fromEntries(holdings.map((p) => [p.symbol, p.quantityAtoms]))
  history.append({
    era: 'wallex',
    id: q.id,
    order,
    createdAt: now,
    fill: q,
    verification: evidence,
    commitBefore: Math.min(q.expiresAt, current.validUntil),
    cashCents,
    realizedCents,
    releasedCents: exactCents(released),
    positions,
    marks: Object.fromEntries(holdings.map((p) => [p.symbol, p.mark])),
  })
  account.cashCents = cashCents
  account.holdings = holdings
  account.realizedCents = realizedCents
  account.quotes = account.quotes.filter((item) => item.id !== quoteId && item.expiresAt > now)
  return order
}
