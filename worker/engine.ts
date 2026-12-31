import {
  durationMs,
  marketRanges,
  portfolioRanges,
  type MarketDetail,
  type Markets,
  type Order,
  type Orders,
  type Portfolio,
  type PortfolioRange,
  type Quote,
  type Side,
} from '../shared/engine'
import { ApiError, fields, invalid } from './http'
import { allAssets, getAsset, isListed, priceTicks, series } from './market'

interface Position {
  symbol: string
  quantity_atoms: number
  cost_cents: number
}

interface StoredQuote {
  id: string
  symbol: string
  side: Side
  quantity_atoms: number
  price_ticks: number
  amount_cents: number
  fee_cents: number
  expires_at: number
}

interface Fill extends StoredQuote {
  created_at: number
}

interface Settlement extends StoredQuote {
  held: number
  cost: number
}

interface Snapshot {
  sampled_at: number
  cash_after: number
  positions: string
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

function displayQuote(row: StoredQuote): Quote {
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

function displayOrder(row: Fill): Order {
  return { ...displayQuote(row), createdAt: row.created_at }
}

function insufficient(side: Side): never {
  throw new ApiError(
    409,
    'INSUFFICIENT_BALANCE',
    side === 'buy'
      ? 'Not enough simulated cash to cover this order and its fee.'
      : 'Not enough units in your simulated portfolio.',
  )
}

async function preview(db: D1Database, uid: string, body: Record<string, unknown>): Promise<Quote> {
  fields(body, 'symbol', 'side', 'quantity', 'amount')
  const { symbol, side } = body
  if (!isListed(symbol) || (side !== 'buy' && side !== 'sell'))
    invalid('Select a listed market and side.')
  const byAmount = 'amount' in body
  if (byAmount === 'quantity' in body) invalid('Enter either an amount or a quantity.')
  const now = Date.now()
  const ticks = priceTicks(symbol, now)
  const requested = byAmount ? decimal(body.amount, 2) : undefined
  let atoms =
    requested === undefined
      ? decimal(body.quantity, 8)
      : Number((BigInt(requested) * scale) / BigInt(ticks))
  if (!Number.isSafeInteger(atoms) || atoms < 1) invalid('Order quantity is out of range.')
  const cents = requested ?? marketValue(atoms, ticks)
  if (cents < 1 || cents > 100_000_000) invalid('Order amount is out of range.')
  const fee = Math.ceil(cents / 1000)

  const available = await db
    .prepare(
      `
    SELECT p.cash_cents, COALESCE(h.quantity_atoms, 0) AS held
    FROM portfolios p LEFT JOIN asset_holdings h ON p.user_id = h.user_id AND h.symbol = ?
    WHERE p.user_id = ?
  `,
    )
    .bind(symbol, uid)
    .first<{ cash_cents: number; held: number }>()
  if (!available) throw new ApiError(404, 'NO_ACCOUNT', 'Account unavailable.')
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

  const quote: StoredQuote = {
    id: crypto.randomUUID(),
    symbol,
    side,
    price_ticks: ticks,
    quantity_atoms: atoms,
    amount_cents: cents,
    fee_cents: fee,
    expires_at: now + 60_000,
  }
  await db.batch([
    db
      .prepare(
        `DELETE FROM order_quotes WHERE id IN
      (SELECT id FROM order_quotes WHERE expires_at <= ? ORDER BY expires_at LIMIT 8)`,
      )
      .bind(now),
    db
      .prepare(
        `INSERT INTO order_quotes
      (id,user_id,symbol,side,price_ticks,quantity_atoms,amount_cents,fee_cents,expires_at)
      VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .bind(quote.id, uid, symbol, side, ticks, atoms, cents, fee, quote.expires_at),
  ])
  return displayQuote(quote)
}

function assertId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) invalid()
}

async function execute(db: D1Database, uid: string, body: Record<string, unknown>): Promise<Order> {
  fields(body, 'quoteId')
  const { quoteId } = body
  assertId(quoteId)
  const quote = await db
    .prepare(
      `
    SELECT q.*, COALESCE(h.quantity_atoms, 0) AS held, COALESCE(h.cost_cents,0) AS cost
    FROM order_quotes q LEFT JOIN asset_holdings h ON q.user_id=h.user_id AND q.symbol=h.symbol
    WHERE q.id=? AND q.user_id=?
  `,
    )
    .bind(quoteId, uid)
    .first<Settlement>()

  // Return the original confirmation if the client lost the HTTP response.
  const confirmation = db
    .prepare('SELECT * FROM demo_orders WHERE id=? AND user_id=?')
    .bind(quoteId, uid)
  if (!quote) {
    const prior = await confirmation.first<Fill>()
    if (prior) return displayOrder(prior)
    throw new ApiError(404, 'NO_QUOTE', 'Quote unavailable or expired. Review a new order.')
  }
  if (
    quote.side === 'sell' &&
    quote.held > quote.quantity_atoms &&
    marketValue(quote.held - quote.quantity_atoms, quote.price_ticks) < 100
  ) {
    throw new ApiError(409, 'POSITION_CHANGED', 'Your position changed. Review a new order.')
  }
  // Proportional release of average cost (including buy fees), half up to a cent.
  // Sell only if the exact position used for this calculation is still current.
  const held = BigInt(quote.held)
  const released =
    quote.side === 'sell' && quote.quantity_atoms <= quote.held
      ? Number((BigInt(quote.cost) * BigInt(quote.quantity_atoms) + held / 2n) / held)
      : 0
  const now = Date.now()
  const insert = db
    .prepare(
      `
    INSERT INTO demo_orders
      (id,user_id,symbol,side,price_ticks,quantity_atoms,amount_cents,fee_cents,expires_at,
        created_at,released_cents)
    SELECT q.id,q.user_id,q.symbol,q.side,q.price_ticks,q.quantity_atoms,q.amount_cents,q.fee_cents,
      q.expires_at,MAX(?1,CAST(ROUND(unixepoch('subsec')*1000) AS INTEGER)),?2
    FROM order_quotes q
    JOIN portfolios p ON p.user_id=q.user_id
    LEFT JOIN asset_holdings h ON h.user_id=q.user_id AND h.symbol=q.symbol
    WHERE q.id=?3 AND q.user_id=?4 AND q.expires_at>MAX(?1,CAST(ROUND(unixepoch('subsec')*1000) AS INTEGER))
      AND ((q.side='buy' AND q.amount_cents+q.fee_cents<=p.cash_cents)
        OR (q.side='sell' AND q.quantity_atoms<=h.quantity_atoms
          AND h.quantity_atoms=?5 AND h.cost_cents=?6))
  `,
    )
    .bind(now, released, quoteId, uid, quote.held, quote.cost)
  const [, result] = await db.batch<Fill>([insert, confirmation])
  if (result.results[0]) return displayOrder(result.results[0])
  if (Date.now() >= quote.expires_at) {
    throw new ApiError(409, 'EXPIRED', 'Quote expired. Review a new order.')
  }
  if (quote.side === 'sell' && quote.held >= quote.quantity_atoms) {
    throw new ApiError(409, 'POSITION_CHANGED', 'Your position changed. Review a new order.')
  }
  insufficient(quote.side)
}

async function history(db: D1Database, uid: string, before: string | null): Promise<Orders> {
  if (before !== null) assertId(before)
  const statement = before
    ? db
        .prepare(
          `SELECT * FROM demo_orders WHERE user_id=? AND rowid <
        (SELECT rowid FROM demo_orders WHERE user_id=? AND id=?) ORDER BY rowid DESC LIMIT 31`,
        )
        .bind(uid, uid, before)
    : db.prepare('SELECT * FROM demo_orders WHERE user_id=? ORDER BY rowid DESC LIMIT 31').bind(uid)
  const { results } = await statement.all<Fill>()
  const orders = results.slice(0, 30).map(displayOrder)
  return { orders, next: results.length > 30 ? orders[29].id : null }
}

// Indexed as-of lookups keep history cost independent of order count. Sample
// up to (but excluding) the current value, which is calculated from holdings.
const historicalValues = `
  WITH RECURSIVE slots(i) AS (
    SELECT 0 UNION ALL SELECT i+1 FROM slots WHERE i<46
  ), samples AS (
    SELECT i, MAX(created_at, ?2) + (MAX(0, ?3-MAX(created_at, ?2))*i)/47 AS sampled_at
    FROM portfolios CROSS JOIN slots WHERE user_id=?1
  )
  SELECT s.sampled_at, l.cash_after, l.positions
  FROM samples s JOIN trade_ledger l ON l.id=(
    SELECT id FROM trade_ledger WHERE user_id=?1 AND created_at<=s.sampled_at
    ORDER BY created_at DESC, id DESC LIMIT 1
  ) ORDER BY s.i
`

function snapshotValue({ sampled_at, positions, cash_after }: Snapshot) {
  const inventory: Record<string, number> = JSON.parse(positions)
  const marked = Object.entries(inventory).reduce(
    (total, [symbol, atoms]) => total + marketValue(atoms, priceTicks(symbol, sampled_at)),
    cash_after,
  )
  return marked / 100
}

export async function getPortfolio(
  db: D1Database,
  uid: string,
  range: PortfolioRange = '1D',
): Promise<Portfolio> {
  const asOf = Date.now()
  const start = range === 'ALL' ? 0 : asOf - durationMs[range]
  const [account, inventory, history] = await db.batch([
    db
      .prepare(
        `SELECT cash_cents, realized_cents,
      (SELECT cash_after FROM trade_ledger WHERE user_id=?1 ORDER BY created_at,id LIMIT 1) AS opening
      FROM portfolios WHERE user_id=?1`,
      )
      .bind(uid),
    db
      .prepare('SELECT symbol,quantity_atoms,cost_cents FROM asset_holdings WHERE user_id=? LIMIT 32')
      .bind(uid),
    db.prepare(historicalValues).bind(uid, start, asOf),
  ])
  const row = account.results[0] as { cash_cents: number; realized_cents: number; opening: number }
  if (!row) throw new ApiError(404, 'NO_ACCOUNT', 'Account unavailable.')
  const snapshots = history.results as Snapshot[]
  let value = row.cash_cents
  const holdings = (inventory.results as Position[])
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
    since: snapshots[0]?.sampled_at ?? asOf,
    cash: row.cash_cents / 100,
    value: value / 100,
    pnl: pnl / 100,
    pnlPercent: percent(pnl, row.opening),
    realized: row.realized_cents / 100,
    unrealized: (pnl - row.realized_cents) / 100,
    holdings,
    points: [...snapshots.map(snapshotValue), value / 100],
  }
}

function rangeOf<T extends string>(value: string | null, allowed: readonly T[]): T {
  const range = allowed.find((r) => r === (value ?? '1D'))
  if (!range) invalid('Choose an available timeframe.')
  return range
}

async function markets(
  db: D1Database,
  uid: string,
  path: string,
  query: URLSearchParams,
): Promise<Markets | MarketDetail> {
  const symbol = path === '/api/markets' ? null : path.slice('/api/markets/'.length)
  if (symbol !== null && !isListed(symbol)) invalid('Unknown market.')
  const range = rangeOf(query.get('range'), marketRanges)
  const rows = await db
    .prepare('SELECT symbol FROM watchlists WHERE user_id=? LIMIT 32')
    .bind(uid)
    .all<{ symbol: string }>()
  const favorites = new Set(rows.results.map((row) => row.symbol))
  const asOf = Date.now()
  if (symbol === null) return { assets: allAssets(asOf, favorites), asOf }
  const asset = getAsset(symbol, asOf, favorites.has(symbol))!
  return { asset, points: series(symbol, range, asOf), asOf }
}

export async function engine(
  db: D1Database,
  uid: string,
  method: string,
  path: string,
  body: Record<string, unknown>,
  query: URLSearchParams,
): Promise<unknown> {
  const param = path === '/api/orders' ? 'before' : 'range'
  if (query.toString()) {
    const validRoute =
      path.startsWith('/api/markets/') || path === '/api/portfolio' || path === '/api/orders'
    const keys = Array.from(query.keys())
    if (method !== 'GET' || !validRoute || keys.length !== 1 || keys[0] !== param) invalid()
  }
  if (method === 'GET') {
    fields(body)
    if (path === '/api/markets' || path.startsWith('/api/markets/')) return markets(db, uid, path, query)
    if (path === '/api/portfolio')
      return getPortfolio(db, uid, rangeOf(query.get('range'), portfolioRanges))
    if (path === '/api/orders') return history(db, uid, query.get('before'))
  }
  if (method === 'POST') {
    if (path === '/api/watchlist') {
      fields(body, 'symbol', 'favorite')
      const { symbol, favorite } = body
      if (!isListed(symbol) || typeof favorite !== 'boolean') invalid()
      const sql = favorite
        ? 'INSERT INTO watchlists(user_id,symbol) VALUES(?,?) ON CONFLICT DO NOTHING'
        : 'DELETE FROM watchlists WHERE user_id=? AND symbol=?'
      await db.prepare(sql).bind(uid, symbol).run()
      return { favorite }
    }
    if (path === '/api/orders/preview') return preview(db, uid, body)
    if (path === '/api/orders') return execute(db, uid, body)
  }
  throw new ApiError(404, 'NOT_FOUND', 'Endpoint not found.')
}
