# AUVREN

A mobile-first Telegram Mini App for learning how markets, portfolio exposure and order costs interact. All 13 market feeds, orders, cash and holdings are simulations. AUV is an internal learning credit with no cash value. It is non-transferable and cannot be purchased, traded, converted or withdrawn.

The English interface runs in a Telegram WebView or as a standalone browser demo. One Cloudflare Worker serves the React app and a same-origin API. D1 holds the authoritative ledgers. The default configuration uses labeled rule-based explanations. No model, hosted data feed, blockchain, payment service, webhook or always-running application server is required.

## Run locally

Use Node 24, pnpm 11.25.0 and a POSIX shell. The version is pinned in `package.json`. Start in the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm db
pnpm worker
```

Open <http://localhost:8787/> in Chromium. For WebKit or Safari, start the Worker with `pnpm worker --local-protocol https` and open <https://localhost:8787/> using the local development certificate. Restart Wrangler after rebuilding dist if the asset map is stale. Use the same hostname throughout a session. Localhost is a browser secure-context exception for the session cookie. A LAN address over plain HTTP is unsuitable. For frontend editing, keep the Worker running and start `pnpm dev` in another terminal. Vite forwards the API to port 8787.

The standalone demo creates its own account. It lasts up to seven days and is deleted on sign-out. Reloading with the same cookie preserves orders and preferences. Telegram identity requires a valid signed launch and a Worker secret. See [Deployment](DEPLOYMENT.md). No credentials are needed for the demo or automated tests.

## Try the product

- Open **Markets** from Home, filter by category and star an asset. Open its row for detail and trading. Scrub the chart, change period, toggle candles and the moving average, or expand the chart.
- Enter a USD amount or switch the input to asset quantity. A 60-second server quote shows the total and fee. Confirm a practice buy, inspect Portfolio, then sell using Max. A new practice account starts with $10,000.
- Use **AI** for a chart explanation, RSI, portfolio summary or position risk. Each response indicates its source. The browser demo always uses educational rules.
- In **AUV**, complete a lesson and use 15 credits for an additional volatility comparison. Rewards are granted once per account and lesson.
- Use the avatar for settings, data management and sign-out. The bell opens the latest 50 notifications. The language setting chooses US or UK English date formatting.

## Verification

```sh
pnpm exec playwright install --with-deps chromium
pnpm verify
```

The test runner can use system Chromium at `/usr/bin/chromium`. Tests use a fresh local Worker, random ephemeral Telegram fixture and separate temporary D1 directory for each suite. They never need production data. Browser tests substitute or block the Telegram SDK. The real SDK is loaded from Telegram by the app.

| Command | Scope |
| --- | --- |
| `pnpm check` | Strict TypeScript for the UI, Worker, shared contracts, configuration and tests |
| `pnpm lint` | ESLint, TypeScript and React hook checks |
| `pnpm test` | Vitest with production SQL in SQLite, concurrency cases, simulated model and security checks |
| `pnpm build` | Vite production output in the ignored dist directory |
| `pnpm integration` | Worker HTTP integration tests with Wrangler and migrated local D1 |
| `pnpm e2e` | Playwright mobile flows, synthetic Telegram bridge and axe WCAG checks |
| `pnpm webkit` | Optional WebKit checks on local HTTPS after `pnpm exec playwright install --with-deps webkit` |
| `pnpm dry-run` | Local Wrangler deployment packaging with no publication |

Build first if running integration, browser or packaging steps separately. The GitHub workflow runs on PRs and manual dispatch using a standard Linux runner with read-only repository access. There is no deployment job. Keep Actions within the repository's free allowance.

## Project map

| Path | Contents |
| --- | --- |
| [src](src) | App shell, Telegram bridge, screens, design tokens and charts |
| [src/motion](src/motion) | Selected adapted MIT Motion UI components |
| [public](public) | Approved mark, icon variants, static headers and licenses |
| [worker](worker) | Authentication, quotas, simulation, rewards, chat, API router |
| [shared](shared) | TypeScript response contracts and market ranges |
| [migrations](migrations) | Ordered D1 schema, constraints, indexes and settlement triggers |
| [tests](tests) | Unit, integration and mobile browser tests |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Data flows, endpoint conventions and operating bounds |
| [SECURITY.md](SECURITY.md) | Security controls, data retention and remaining risks |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Free plan checks, workers.dev launch and BotFather setup |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | Provenance and licenses |

The reference boards and ZIP are excluded from the repository. Public distribution of the supplied vectors requires the owner's approval. The checked-in D1 identifier is a local placeholder. Keep production credentials outside Git.

[راهنمای فارسی اجرای محلی و اتصال به تلگرام](docs/LAUNCH-FA.md)
