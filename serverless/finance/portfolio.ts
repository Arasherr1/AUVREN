import {
  durationMs,
  marketRanges,
  type Holding,
  type MarketRange,
  type Portfolio,
  type PortfolioRange,
  type UnpricedHolding,
} from '../../shared/engine'
import type { History, MarketDataProvider, MarketSnapshot } from '../../shared/market'
import {
  assetDecimals,
  decimalAtoms,
  displayAtoms,
  largestCents,
  valueCents,
} from '../../shared/precision'
import type { Ledger, LedgerEntry, TradingState } from '../engine'
import { matching, paperPolicy } from './orders'
import type { MarketAccount, MarketFill } from './types'

function usdArchive(state: TradingState, favorites: string[]) {
  return {
    currency: 'USD' as const,
    cash: state.cashCents / 100,
    realized: state.realizedCents / 100,
    favorites,
    holdings: state.holdings.map((h) => {
      const quantityExact = displayAtoms(BigInt(h.quantity_atoms), 8)
      return {
        symbol: h.symbol,
        quantityExact,
        quantity: Number(quantityExact),
        cost: h.cost_cents / 100,
      }
    }),
  }
}

// For a sample in an open candle, only the preceding completed candle is
// admissible. Missing closes remain gaps, even with newer prices on hand.
function closingPrices(history: History) {
  const { candles, intervalMs } = history
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0 || history.status === 'unavailable') return
  const closes = new Map<number, bigint>()
  for (const candle of candles) {
    const price = decimalAtoms(candle.close)
    if (candle.final && price && Number.isSafeInteger(candle.time) && candle.time % intervalMs === 0)
      closes.set(candle.time + intervalMs, price)
  }
  return (sampledAt: number, newerThan: number) => {
    const end = Math.floor(sampledAt / intervalMs) * intervalMs
    return end >= newerThan ? closes.get(end) : undefined
  }
}

async function historicalValues(
  account: MarketAccount,
  samples: LedgerEntry[],
  since: number,
  now: number,
  markets: MarketDataProvider,
) {
  // At most four symbols and two parallel cache reads. Closed positions can
  // also appear in the ledger. Prioritize the most recent non-empty samples.
  const selected = new Set<string>()
  for (let i = samples.length - 1; i >= 0 && selected.size < 4; i--) {
    const sample = samples[i]
    if (sample.era !== 'wallex') continue
    for (const symbol of Object.keys(sample.positions)) {
      if (selected.size >= 4) break
      selected.add(symbol)
    }
  }
  const keys = Array.from(selected)
  const closes = new Map<string, ReturnType<typeof closingPrices>>()
  const period: MarketRange = marketRanges.find((key) => now - since <= durationMs[key]) ?? '1Y'
  for (let i = 0; i < keys.length; i += 2) {
    await Promise.all(
      keys.slice(i, i + 2).map(async (symbol) => {
        const series = await markets.history(symbol, period).catch(() => null)
        if (series) closes.set(symbol, closingPrices(series))
      }),
    )
  }
  const equity = (fill: MarketFill, at: number) => {
    let total = BigInt(fill.cashCents)
    for (const [symbol, atoms] of Object.entries(fill.positions)) {
      // A fill of another symbol must not move the valuation cutoff for
      // this position. Each mark tracks its own latest position change.
      const mark = fill.marks?.[symbol]
      const close = closes.get(symbol)?.(at, mark?.[0] ?? fill.createdAt)
      const price =
        close ??
        (mark && mark[0] <= at && mark[1] <= at && at - mark[1] < paperPolicy.maxSourceAgeMs
          ? decimalAtoms(mark[2])
          : null)
      if (!price) return null
      total += valueCents(BigInt(atoms), price)
    }
    return total > largestCents ? null : Number(total) / 100
  }
  // The SQL join omits leading empty slots only. USD fills predate the
  // grant and cannot be used as USDT points.
  return Array.from({ length: 47 }, (_, i) => {
    const sample = samples[i + samples.length - 47]
    if (!sample || sample.era !== 'wallex') return account.openingCents / 100
    const at = sample.sampledAt ?? since + Math.floor(((now - since) * i) / 47)
    return equity(sample, at)
  })
}

function valuation(account: MarketAccount, list: MarketSnapshot[]) {
  const holdings: Holding[] = []
  const unpriced: UnpricedHolding[] = []
  const missing: string[] = []
  let value = BigInt(account.cashCents)
  let unrealized = 0n
  const prices = new Map(list.map((m) => [m.instrumentId, m]))
  for (const position of account.holdings) {
    const { symbol, instrumentId, costCents } = position
    const units = BigInt(position.quantityAtoms)
    const quantityExact = displayAtoms(units)
    const base = { symbol, quantityExact, quantity: Number(quantityExact), cost: costCents / 100 }
    const snapshot = prices.get(instrumentId)
    const ticks =
      snapshot &&
      decimalAtoms(snapshot.lastPrice, assetDecimals, snapshot.pricePrecision ?? assetDecimals)
    const cents = ticks ? valueCents(units, ticks) : null
    if (
      !snapshot ||
      (!snapshot.enabled && snapshot.status !== 'stale') ||
      !matching(snapshot, symbol) ||
      snapshot.status === 'unavailable' ||
      !ticks ||
      cents === null ||
      value + cents > largestCents
    ) {
      unpriced.push(base)
      missing.push(symbol)
      continue
    }
    if (snapshot.status === 'stale') missing.push(symbol)
    const pnl = cents - BigInt(costCents)
    holdings.push({
      ...base,
      instrumentId,
      priceExact: displayAtoms(ticks),
      price: Number(snapshot.lastPrice),
      priceTimestamp: snapshot.sourceTimestamp,
      fetchedAt: snapshot.fetchedAt,
      markStatus: snapshot.status,
      value: Number(cents) / 100,
      pnl: Number(pnl) / 100,
      pnlPercent: costCents > 0 ? (Number(pnl) * 100) / costCents : 0,
    })
    value += cents
    unrealized += pnl
  }
  const pnl = unrealized + BigInt(account.realizedCents)
  return {
    holdings,
    unpriced,
    missing,
    value: Number(value) / 100,
    unrealized: Number(unrealized) / 100,
    realized: account.realizedCents / 100,
    cash: account.cashCents / 100,
    pnl: Number(pnl) / 100,
    pnlPercent: (Number(pnl) * 100) / account.openingCents,
  }
}

export async function livePortfolio(
  state: TradingState,
  now: number,
  history: Ledger,
  markets: MarketDataProvider,
  range: PortfolioRange = '1D',
): Promise<Portfolio> {
  const account = state.usdt
  if (!account || account.version !== 2) throw Error('Missing practice account')
  const since = Math.max(account.openedAt, range === 'ALL' ? 0 : now - durationMs[range])
  const [samples, prices] = await Promise.all([
    history.samples(since, now),
    account.holdings.length ? (markets.marks?.() ?? markets.list()).catch(() => []) : [],
  ])
  const summary = valuation(account, prices)
  const partial = summary.missing.length > 0
  const series = await historicalValues(account, samples, since, now, markets)
  series.push(partial ? null : summary.value)
  return {
    ...summary,
    since,
    asOf: now,
    currency: 'USDT',
    valuation: partial ? 'partial' : 'complete',
    legacy: account.legacyFavorites ? usdArchive(state, account.legacyFavorites) : undefined,
    history: series,
    historyPartial: series.includes(null),
    points: series.filter((v): v is number => v !== null),
  }
}
