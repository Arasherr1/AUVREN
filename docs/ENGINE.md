# Paper-trading engine

All instruments use simulated prices quoted in practice USD. The
simulation runs continuously, even outside stock exchange hours. It has no
broker, external price feed, order book, slippage, leverage or short selling.
AUV has no trading pair and cannot fund orders. Trading results never grant AUV.

The Telegram and Worker targets share [price, fee and valuation rules](../worker/trading.ts). The Telegram target passes the same logical routes to the SDK, using [native settlement](../serverless/engine.ts) and [SQLite storage](../serverless/store.ts). See [architecture](../ARCHITECTURE.md) for its concurrency and session controls. The HTTP and D1 specifics below apply to the optional Worker target.

## HTTP surface

Use the authenticated session, expected account ID header and same-origin JSON request conventions in the
application. Mutations require `X-Auvren: 1`. The success envelope contains
`data`. Errors contain `error.code` and `error.message`. See
[`shared/engine.ts`](../shared/engine.ts) for the response types.

| Method and path          | Request                                                                                                | Result                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| GET /api/markets         | No parameters                                                                                          | All 13 simulated assets, daily movement, sparklines and the user's favorites |
| GET /api/markets/TON     | Optional `range` from 1H, 4H, 1D, 1W, 1M, 1Y                                                           | Asset details and 121 equally spaced prices                                  |
| POST /api/watchlist      | `{"symbol":"TON","favorite":true}`                                                                     | Set membership explicitly. Repeating a request is safe                       |
| GET /api/portfolio       | Optional `range` from 1D, 1W, 1M, 1Y, ALL                                                              | Equity, available cash, positions, P&L and 48 marked equity samples          |
| POST /api/orders/preview | `{"symbol":"TON","side":"buy","amount":"100.00"}` or `{"symbol":"TON","side":"sell","quantity":"2.5"}` | User-bound quote valid for 60 seconds                                        |
| POST /api/orders         | `{"quoteId":"<id from preview>"}`                                                                      | Confirm a market fill or return its existing receipt                         |
| GET /api/orders          | Optional `before` set to the previous response's `next`                                                | Up to 30 recent fills in descending order, with a cursor or null             |

Times on this API use Unix milliseconds. Dates default to the trailing day,
months are 30 days and years are 365 days. Changes are percentages
relative to prices 24 hours earlier. Portfolio ranges select the chart window.
The displayed P&L totals cover the lifetime of the account.

## Accounting

- A new portfolio receives one opening ledger entry for $10,000 of simulated
  cash. Cash, fees, cost basis and P&L use integer cents. Prices use four decimal
  places and quantities use eight. Intermediate products use BigInt. Only
  display values are converted to ordinary decimal numbers for JSON.
- Submit exactly one decimal string for an amount or a quantity. USD amounts
  are gross order values. The engine rounds computed quantities down to whole
  atoms. For a quantity input the engine rounds proceeds to the nearest cent,
  with ties rounded up. The fee is 0.1% of gross value rounded up to cents.
  Buy totals include the fee. Sell totals show the proceeds after the fee.
- Orders range from $1 to $1,000,000 subject to available cash or inventory.
  A partial sale must leave at least $1. A full liquidation can be below $1.
  A dollar sale matching the full marked value closes the position. A full
  sale by exact quantity is unaffected by price movement before preview.
- Buy fees increase cost basis. Sales release weighted average cost,
  proportionally rounded to cents. Full sales release all remaining cost.
  Realized P&L equals net proceeds less released cost. Unrealized P&L equals
  marked value less remaining cost. The sum reconciles to equity minus the
  opening grant. Positions have no effect on the separate AUV ledger.

## Consistency and query bounds

The session supplies the user ID. Clients cannot set a price, balance or fee.
The quote ID doubles as the execution idempotency key. A preview reserves
neither funds nor units. On confirmation the Worker inserts from a matching
unexpired quote only if D1 still has enough cash or units. Sales compare the
exact quantity and basis used to compute released cost. A stale sale may
require a fresh review.

Each accepted market order has exactly one fill. One D1 trigger applies it
to cash and holdings, appends a ledger snapshot, respects the notification
preference and consumes the quote. An error rolls back all changes. Replaying
a filled quote returns its receipt, including after quote expiry. Another
user cannot retrieve that receipt or consume the quote. After an uncertain
network response, retry the same quote ID or inspect history before opening
another preview. Each preview removes at most eight expired quotes.

Chart history uses 47 indexed lookups for the latest ledger snapshot at or
before each sample and one valuation of current holdings in the same D1 read
batch. The chart starts no earlier than portfolio creation. Standalone idle
accounts have a flat line. A chart can omit short-lived moves between samples.
Order history retains the individual fills until account deletion.

The market simulator combines bounded deterministic price movements on
multiple time scales. The same symbol and time produce the same price in the
chart, the market list and the pricing engine. Preserve existing seeds and
reference levels, or version the simulator by effective timestamp before
changing it. Changing the function without versioning it would reprice
historical chart samples. Add a migration plan for open and historical
positions before removing any symbol. Increase the 32-row holdings and
watchlist bounds before expanding the catalogue past that size.

## Verification

Run `pnpm exec vitest run tests/engine.test.ts`. Tests execute the migrations
and Worker SQL in transactional SQLite, including concurrent submissions,
owner isolation, rounding, replay, rollback, historical valuation, portfolio
deletion and pagination. The local Worker integration suite tests D1 and HTTP
behavior separately.
