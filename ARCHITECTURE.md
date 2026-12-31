# Architecture

## Native Telegram runtime

Telegram serves the compiled `dist-telegram/` site and [auvren endpoint](tgcloud/endpoints/auvren.js). The frontend calls `Telegram.WebApp.Serverless.call` with a logical method, path, body, expected account and tab session UUID. The Telegram SDK sends the launch data. The endpoint derives ownership only from the platform-verified context. It returns `{data}` or a redacted SDK EndpointError. [Transport](src/transport.ts) maps either adapter to the same UI contract. Browser-only access to this host shows the open-in-Telegram message. The standalone practice environment is independent.

[Dispatch](serverless/dispatch.ts) checks the launch and applies rate limits. [Store](serverless/store.ts) issues parameterized SQL through the SDK. [The schema](tgcloud/schema.js) uses a unique owner and slot, with separate indexes for timeline sampling, order pagination and marker cleanup. Each account has one mutable versioned JSON record, one immutable row per settlement and a temporary replay marker after deletion. The account contains an opening grant, cash, positions, pending quotes, favorites, preferences and a bounded community history. An additional random account identifier changes after deletion. Owner, account ID and revision are all checked when writing.

Telegram's SDK has no foreign keys or documented multi-call transaction primitive. A single SQLite INSERT … SELECT with a conditional upsert writes the next account revision and its new journal entry together. A duplicate quote returns its existing fill. A concurrent change selects no rows and runs the operation against the new state, at most five attempts. Settlement checks the server clock again inside SQLite. AUV ledger entries, unlocks, credit notifications and chat receipts use the same conditional revision update. No balance depends on a cache entry. A failed commit changes no trading balance.

The UI uses the route names below on both adapters. The native endpoint has no anonymous login. Health requires platform verification. Login needs an empty body and a verified launch. Logout invalidates the tab binding. Telegram uses separate Wallex pricing and settlement, with shared validated reward definitions. AI writes return a conflict on a failed compare-and-swap so a pending question cannot silently repopulate cleared chat history. Each account can hold up to 16 valid quotes, 50 notices, 10 threads with 6 exchanges each and 40 new answers per UTC day. Order history pages contain up to 30 fills. A portfolio query uses 47 indexed as-of snapshots plus current holdings.

### Market and account boundary

The [adapter](serverless/market/service.ts) uses SDK HTTPS GET, a fixed API origin and a reviewed set of spot base symbols. The market cache contains only public data, in-flight leases, backoff and counters. The app joins favorites after the shared read. USDT catalogue quotes without an exchange timestamp are labeled delayed. Only recent validated trades authorize [paper orders](docs/ENGINE.md). Chart history and gaps come from verified candles. The browser polls visible markets every 15 seconds and an active instrument every 5 seconds. Polls are non-overlapping and stop on loss of visibility or connectivity. The SDK callback can be discarded locally even when the remote operation cannot be cancelled.

The `trading.usdt` field in the existing account record holds the version 2 practice balance. [Settlement arithmetic](shared/precision.ts) uses integers for prices and quantities. The first authorized access creates a one-time grant of 10,000 virtual USDT under the existing revision guard. Old USD receipts and positions remain unchanged. See [migration and rollback](docs/MARKET-MIGRATION.md). The native build rejects imports of simulator or test modules.

### Intelligence boundary

[Analytics](shared/analytics.ts) reads consecutive closed observations and reports missing data explicitly. Telegram computes the figures and risk summaries from Wallex and the user's virtual USDT account. The default lesson needs no inference. AUV unlocks a calculated comparison independently of model availability.

[Gemma 4](docs/AI.md) is an optional explanation through Workers AI REST. It requires private setup on Workers Free and user opt-in. The model receives only an allowlisted topic, a categorical observation and, where applicable, a language selection. Questions, names, symbols, figures, launch data, portfolio details and prior messages stay out of model input. Only matching public presets qualify for the five-minute response cache.

The Telegram endpoint saves the computed lesson and daily receipt together. Only the request that saved the lesson can reserve shared usage in Telegram KV and call the provider once. A later conditional update targets that exchange in the latest authenticated state, preserving newer edits and deletions. If the provider is unavailable or the response fails validation, the computed lesson remains.

The separate [Hugging Face gateway](serverless/ai/gateway.ts) is disabled pending secure transport, private configuration and approval. Its additive `auvren_inference` table reserves cost and a concurrency lease with one conditional insertion. Gemma uses its own KV budget. See [Space privacy and quotas](docs/HYBRID-AI.md). The isolated device experiment is excluded from the deployed site and the primary dependency graph.

## Optional Worker runtime

The Telegram client or standalone browser loads an English React SPA from Workers Static Assets. Vite creates content-addressed JS, CSS and font assets. Tailwind supplies utilities, with the Sapphire Emerald palette and responsive rules in [design-tokens.json](src/design-tokens.json), [styles.css](src/styles.css), [trading.css](src/trading.css) and [atmosphere.css](src/atmosphere.css). The only browser-side third-party script is Telegram's official bridge. Portrait screens, navigation, scroll containers and sheets account for Telegram and system safe areas. The native dialog contains focus, with a drag handle, a visible close action and Telegram back handling.

The same deployment sends `/api/*` to [worker/index.ts](worker/index.ts). All API data is private and uncached. Do not put cookies, authorization responses or personalized watchlists into a shared cache. Hashed build assets have a one-year immutable cache policy. Other assets can be refreshed on deploy. The UI shares one market list, pauses periodic market requests while hidden and loads trading, secondary pages and Markdown on demand. D1 is the only persistent application dependency. No Worker global state authorizes a balance change.

## Worker HTTP API and shared logical routes

Responses are JSON. Success wraps a typed payload as `{"data": ...}`. Errors use `{"error":{"code":"...","message":"..."}}`. The code identifies a stable category. A 401 ends the current session, 409 indicates stale or conflicting state, 429 signals a limit and 503 can indicate exhausted infrastructure. Do not loop on any of these. Timestamps exposed to the UI are milliseconds since the Unix epoch.

Send a same-origin request with credentials. Mutations use `Content-Type: application/json`, `X-Auvren: 1` and a JSON object even if empty. After login, include `X-Auvren-Mode` with `demo` or `telegram` and `X-Auvren-Account` with the returned internal account ID. The ID must match the authenticated cookie. It cannot grant access. Use [shared/core.ts](shared/core.ts) and [shared/engine.ts](shared/engine.ts) for field names.

| Method | Path | Meaning |
| --- | --- | --- |
| GET | /api/health | Unauthenticated Worker liveness. Does not exercise the DB |
| POST | /api/auth/demo | Resume or create an anonymous account with an empty object |
| POST | /api/auth/telegram | Verify the unmodified SDK initData string and sync the profile |
| GET, DELETE | /api/me | Account or irreversible deletion of the current account |
| POST | /api/logout | Invalidate current session and clear cookie. Demo logout deletes the account |
| GET, PUT | /api/preferences | Read or replace the four validated preference fields |
| GET | /api/markets, /api/markets/:symbol | Wallex list and OHLCV in Telegram, simulation in standalone Worker |
| POST | /api/watchlist | Set favorite status for one asset |
| GET | /api/portfolio | Valuation and equity history for the authenticated user |
| POST | /api/orders/preview | Create a user-bound quote from an amount or quantity |
| GET, POST | /api/orders | Page through fills or execute one quote |
| GET | /api/auv | Balance, lessons, eligibility, unlock state and credit history |
| POST | /api/auv/claim | Submit lessonId and a zero-based integer answer |
| POST | /api/auv/redeem | Unlock the deep-dive item once |
| GET, POST, DELETE | /api/ai | Load, ask or clear threads. POST takes question, symbol, requestId UUID and optional conversationId. Telegram also accepts a boolean useGemma |
| GET | /api/notifications | Current notices with unread count |
| POST | /api/notifications/read | Mark a specific id or send an empty object to mark all |

## Worker consistency and failure modes

- [Worker trading](worker/trading.ts) uses integer precision, simulated prices, weighted cost basis and the conditional SQL statement that settles a trade. Each immediate order doubles as a fill. Its server-issued ID is both the quote key and the idempotency key. If the response is lost, retry that same ID or inspect order history. Every valuation samples the ledger with current or historical simulated prices.
- [Rewards](worker/rewards.ts) check the server answer key and grant the server-defined amount in one conditional insertion. The D1 ledger row is also the claim or redemption receipt. A unique account and item constraint stops duplicates. A database guard rejects overspending. The balance is the sum of at most four rows. AUV and trading are separate.
- All notification writes happen in D1 triggers alongside the triggering operation. Preferences apply to new activity. System messages are always enabled. An indexed retention trigger keeps each inbox at 50 rows. Read state has no effect on order or credit history.
- [Intelligence](docs/AI.md) maps questions to financial literacy topics. The optional Worker model only receives bounded, server-derived facts. A conditional reservation and a global budget trigger precede the external call. The shipped build uses the rules path, with no hosted inference. History has at most ten threads and six exchanges per thread. The service avoids repeating charges after a lost response.
- Database errors are redacted. Auth and mutations fail closed if the database is unavailable. The browser exposes retry and disconnection states. If the entire Workers quota is exhausted, Cloudflare can return its own error before application code runs. It cannot be handled inside the Worker.

## Worker capacity

There are 13 instruments. Market history uses 121 simulated samples, the list uses 32 per asset, performance uses 48 values and order history uses a 30-row cursor. Queries use bound values and account indexes. Batch reads and trigger-based settlement minimize round trips. The code periodically reclaims limited numbers of expired quotes, launches, sessions, rate windows and request receipts. The account deletion path cascades through the user's records. Track the cost of large historical accounts, as cascading deletion and indexes also consume D1 write quota.

Do not infer a supported user count from the number of free Worker requests alone. Storage and rows written may run out first. Measure D1 row counts, Worker CPU, throttles and AI usage on the authorized account before scaling. No real account capacity has been measured here.
