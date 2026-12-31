# Launch on Telegram Serverless

The native target uses Telegram hosting, an endpoint, the bot's built-in SQLite and a short-lived rate-limit cache. The default needs no Cloudflare account, bot API token, domain, webhook or paid data feed. To add Gemma after publishing the Telegram build, follow the [Workers Free setup](docs/AI.md). This uses server-side KV and the Workers AI REST endpoint. Keep the [optional Worker build](docs/CLOUDFLARE.md) separate. Its D1 migrations and accounts have no effect on Telegram.

## 1. Verify locally

Use Node 24 and pnpm 11.25.0 from a clean checkout of the approved commit.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium
pnpm verify:telegram
pnpm exec tgcloud status
```

The Vite build uses Telegram mode and writes the site to `dist-telegram/`. The build also compiles the server code to `tgcloud/lib/auvren.js`. Both are generated and ignored by Git. Always build the exact version you intend to release before using the CLI. The two tracked modules are [the schema](tgcloud/schema.js) and [the endpoint](tgcloud/endpoints/auvren.js). The CLI reads [tgcloud.jsonc](tgcloud.jsonc). All three modules and the static folder should be listed on first installation. On a machine without a linked bot, the warning about a missing snapshot is expected.

The Playwright harness uses a synthetic verified launch and serves the compiled site from intercepted requests. It runs the built endpoint inside a local JS VM with a SQLite adapter. This tests the integration contract. Only the actual platform can verify the bot configuration, SDK access, production quotas, encryption and migration plan. The CLI's `run` command runs against real bot data. Do not use it as a local test.

## 2. Check the bot and cost limit

1. Open [@BotFather](https://t.me/BotFather). Use `/mybots` to select the dedicated AUVREN bot. If creating a bot is authorized and needed, use `/newbot`. Confirm the username and owner.
2. Inspect **Serverless** for availability, free usage, limits, storage and billing on that bot before enabling it. [Telegram describes its bot platform as free](https://core.telegram.org/bots). The [Serverless reference](https://core.telegram.org/bots/serverless) does not guarantee a specific free execution or storage budget. Stop if charges, payment details, upgrades, automatic overages or unclear terms prevent confirming zero cost. Never configure a payment method.
3. Verify [Bot Developer Terms](https://telegram.org/tos/bot-developers), including section 4.4 on protection of stored data and separate key storage. Confirm the provider's controls, recovery policy and the bot's privacy notice and contact before accepting user data. Do not assume a local test proves compliance.
4. Get explicit authorization for public release. Keep public GitHub review, merge and deployment decisions separate.

## 3. Connect privately

Once authorized, enable **Serverless** for this bot in BotFather. Under **Serverless → CLI Access → Access token**, obtain the dedicated CLI credential. Enter it only at the private interactive prompt.

```sh
pnpm exec tgcloud login
pnpm exec tgcloud fetch
pnpm exec tgcloud status
pnpm exec tgcloud diff
```

Use a private terminal. The CLI keeps its credentials in the ignored `.tgcloud/` folder. Never send the token in chat or add it to project files, command-line arguments, screenshots, browser code or Git. A bot API token is a different credential. Do not run the scaffolder in this existing project. If any unrelated schema, handlers, modules, tasks or site files exist, stop and resolve ownership first. Fetch refreshes the local snapshot. Review it before every release. Avoid force pushes.

## 4. Deploy only after approval and the checks above

Use a dedicated project. A full unscoped push can remove modules. The first command below updates the remote schema declaration. A migration is a separate database operation.

```sh
pnpm exec tgcloud push tgcloud/schema.js
pnpm exec tgcloud migrate --dry-run
```

Expect the new `auvren_records` table with the four declared indexes on first deployment. Stop on unexpected drops or changes. Review a backup and recovery plan for any existing database. The next commands apply changes and publish the endpoint and static site together.

```sh
pnpm exec tgcloud migrate
pnpm exec tgcloud push tgcloud/lib/auvren.js tgcloud/endpoints/auvren.js dist-telegram/
pnpm exec tgcloud status
```

Use the exact HTTPS address printed by the CLI, of the form `https://app<app_id>.tgcloud.ai/`. The public page without a Telegram launch asks the visitor to open the Mini App inside Telegram. It cannot create a Telegram account from arbitrary browser data.

## 5. Set the Main Mini App

1. Go to **@BotFather → /mybots → AUVREN bot → Bot Settings → Configure Mini App → Enable Mini App**. Some clients call this **Main Mini App**. Supply the HTTPS address printed by the CLI and save.
2. Optionally set the same URL using `/setmenubutton`. A message handler is unnecessary for launching the Mini App.
3. From the bot profile choose **Launch app**, then check `https://t.me/<bot_username>?startapp`. Verify the profile, correct currency mark, simulation disclosure, safe areas, virtual keyboard, haptics, Back and Close on real iOS and Android. Check Telegram Web embedding and actual response headers.
4. Check that an order, a lesson, a saved setting and a chat persist after reopening. Test disconnection after confirmation, a second account, sign-out and deletion on disposable test accounts. Monitor errors and usage before wider access.
5. For rollback, disable the Mini App entry if needed, fetch the current snapshot, rebuild the last known compatible commit and publish its scoped code and static assets only. Do not reverse database migrations automatically. Revoke compromised CLI credentials via BotFather.

[راهنمای فارسی](docs/LAUNCH-FA.md)
