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
} from '../shared/engine'
import { ApiError, fields, invalid } from './http'
import { isListed } from './market'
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
} from './trading'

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

function displayOrder(row: Fill): Order {
  return { ...displayQuote(row), createdAt: row.created_at }
}

async function preview(db: D1Database, uid: string, body: Record<string, unknown>): Promise<Quote> {
  const intent = orderIntent(body, Date.now())
  const { symbol, side, now } = intent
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
  const quote: StoredQuote = { ...priceOrder(intent, available), id: crypto.randomUUID() }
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
      .bind(
        quote.id,
        uid,
        symbol,
        side,
        quote.price_ticks,
        quote.quantity_atoms,
        quote.amount_cents,
        quote.fee_cents,
        quote.expires_at,
      ),
  ])
  return displayQuote(quote)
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
  // Settle only if the exact position used to calculate released cost is still current.
  const released = releasedCost(quote, quote.held, quote.cost)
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
  return orderPage(results.map(displayOrder))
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
  const points = snapshots.map((s) => equityAt(s.sampled_at, s.cash_after, JSON.parse(s.positions)))
  return markedPortfolio(
    row,
    inventory.results as Position[],
    asOf,
    snapshots[0]?.sampled_at ?? asOf,
    points,
  )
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
  return marketView(symbol, range, favorites, Date.now())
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
      const { symbol, favorite } = watchlistInput(body)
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
