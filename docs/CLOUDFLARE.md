# Optional Cloudflare build

Skip this guide for a [Telegram Serverless deployment](../DEPLOYMENT.md). The two targets do not share data.

## Current state

No public deployment, remote migration, account change or BotFather registration is included in the verification workflow. The D1 ID in [wrangler.jsonc](../wrangler.jsonc) is a placeholder. Treat billing and available headroom as unverified. Running a successful local dry run establishes packaging only.

## 1. Verify the account and cost ceiling

Before creating or changing resources, get separate approval for public deployment and verify the exact account in the Cloudflare dashboard. Check that Workers is on Free, D1 has available capacity, workers.dev is available, and there are no paid overages, automatic billing paths or other projects consuming the required quota. Check that both the Worker and database names are unused or already belong to this AUVREN deployment. Never take over an existing resource by name alone. Confirm owner approval to publish the brand assets separately.

Check these values again on launch day. The reference limits below came from Cloudflare's product documentation.

| Service | Free allowance | Operational effect |
| --- | --- | --- |
| [Workers](https://developers.cloudflare.com/workers/platform/limits/) | 100,000 dynamic requests a day, 10 ms CPU per invocation | The ceiling is account-wide. The Worker may stop responding at the cap |
| [Static Assets](https://developers.cloudflare.com/workers/platform/pricing/) | Static asset requests are free. Up to 20,000 files per version on Free | The Worker runs first for API paths only |
| [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) | 5 million rows read and 100,000 rows written per day. 5 GB total | Count triggers, indexes and cleanup writes. Free operations fail when exhausted |
| [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) | 10 databases, 500 MB per database, seven days of Time Travel | Use one database. Plan storage recovery before reaching the limit |
| [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | 10,000 Neurons daily, subject to model and account eligibility | Disabled in this configuration. Use the rule-based path |

If the dashboard requires a payment method, upgrade, paid plan or further authorization, stop the affected action. Continue using the local Worker and D1. If only AI eligibility is uncertain, leave both AI settings absent. Do not select a domain registration, turn on paid logging or configure a paid gateway. Review [AI controls](AI.md) before considering an opt-in. The budget estimates are not a guarantee of zero billing on a paid account.

## 2. Verify the exact release locally

Use a clean working tree on the reviewed implementation commit, Node 24 and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium
pnpm verify
pnpm audit --prod
```

For an additional mobile WebKit pass, install the browser and run `pnpm webkit` after the build. The WebKit tests use an isolated Worker with a local self-signed HTTPS endpoint. The test-only TLS exception is confined to loopback. The public app requires a valid certificate.

## 3. Configure a dedicated Worker and D1

Perform this section only after the first section is satisfied. Use a scoped Cloudflare login for the intended account with just the required Workers Scripts and D1 access. Confirm the account via `pnpm exec wrangler whoami`. Select a free workers.dev subdomain in Workers & Pages if one has not been assigned. No custom domain or DNS record is needed.

1. Create the new project database once with `pnpm exec wrangler d1 create auvren`. If prompted to edit the config automatically, decline and review the binding manually. Record the returned UUID. If the dedicated database already exists, verify its ID and reuse it.
2. Copy `wrangler.jsonc` to the ignored file `wrangler.production.jsonc`. Replace the all-zero database ID in the copy with the verified UUID and confirm the binding is named DB. Set the intended account_id in the copy if needed. Keep workers_dev enabled, preview_urls disabled and AI absent.
3. Check the target, outstanding migrations and a new dry run before applying any remote change.

```sh
pnpm exec wrangler d1 migrations list auvren --remote --config wrangler.production.jsonc
pnpm exec wrangler deploy --dry-run --config wrangler.production.jsonc
```

4. For an existing database, record an approved recovery point first. Review each migration. Migration 0003 retains the latest 50 notices per user. Apply to the dedicated database and deploy only the reviewed build.

```sh
pnpm exec wrangler d1 migrations apply auvren --remote --config wrangler.production.jsonc
pnpm exec wrangler deploy --config wrangler.production.jsonc
```

5. Copy the precise HTTPS address printed by Wrangler. It will normally be `https://auvren.<subdomain>.workers.dev/`. The initial deployment supports browser demo. Telegram auth fails closed until the secret exists. Check `/api/health`, a browser demo login, the inbox and one small paper trade. Check Worker errors, CPU and D1 row metrics. Confirm static response headers and the SDK URL.

## 4. Connect BotFather

1. Open the verified [@BotFather](https://t.me/BotFather) in Telegram. Use **/newbot** if a bot has not been created. Otherwise use **/mybots** and choose the intended bot. Confirm the bot username before continuing.
2. Obtain the token privately from BotFather. Run the interactive command below from a secure terminal. Paste the token only at the hidden prompt. Never place it in a shell argument, repository, browser bundle, issue or chat.

```sh
pnpm exec wrangler secret put BOT_TOKEN --config wrangler.production.jsonc
```

3. In BotFather select **/mybots → your bot → Bot Settings → Configure Mini App → Enable Mini App**. In versions that show **Main Mini App**, select that entry. Supply the exact workers.dev HTTPS root URL from the successful deployment. Save the settings.
4. Set the launch label and approved profile media. Optionally use **/setmenubutton** to point a chat menu button at the same URL. It is independent of the Main Mini App launch button.
5. Open the bot profile and press **Launch app**. Also try `https://t.me/<bot_username>?startapp`. Check that Account shows the correct Telegram user. Verify the simulated market label on Home and the no-real-funds notice during order review. A direct browser visit must create a separate demo identity.
6. On real Android and iOS devices test back, closing a sheet, sign-out, relaunch, safe areas, keyboard, rotation, connectivity changes and reduced motion. Confirm an order and reward persist through relaunch. Check an expired or forged launch cannot authenticate. Verify two distinct Telegram users have independent balances, watchlists and chat histories. Avoid sharing launch URLs containing raw initData.

This integration uses [Telegram Mini Apps](https://core.telegram.org/bots/webapps), no webhook and no polling. Keep a clear privacy and support contact on the bot profile. Review the [current blockchain rules](https://core.telegram.org/bots/blockchain-guidelines) and applicable Mini App terms before changing the product scope.

## 5. Monitor and recover

Monitor the account-wide counters and database size early. Daily free allocations reset at 00:00 UTC. If limits approach, restrict onboarding, keep hosted AI off and investigate request volume. Avoid retry loops. If necessary, disable the bot entry point and restrict the dedicated Worker. Removing the bot entry alone does not disable public browser access. Do not enable overages to recover availability.

For a bad build, identify the last compatible Worker version in Deployments and roll back only AUVREN. A code rollback does not undo a D1 migration. Prefer a reviewed forward migration for database changes. Use D1 Time Travel only with explicit recovery approval after assessing potential loss of newer orders and confirmed credit claims.
