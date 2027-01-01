# Launch on Telegram Serverless

The native target uses Telegram hosting, an endpoint, the bot's built-in SQLite and a shared public market and rate-limit cache. The default Telegram build needs no Cloudflare account, bot API token, domain purchase, webhook, external inference or paid data feed. [Gemma 4](docs/AI.md) is optional through Workers AI REST on Workers Free. Hugging Face stays disabled. Keep the [optional Worker build](docs/CLOUDFLARE.md) separate. Its D1 migrations and accounts have no effect on Telegram.

## 1. Verify locally

Use Node 24 and pnpm 11.25.0 from a clean checkout of the approved commit.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium
pnpm verify:telegram
pnpm exec tgcloud status
```

The Vite build uses Telegram mode and writes the site to `dist-telegram/`. The build also compiles the server code to `tgcloud/lib/auvren.js`. Both are generated and ignored by Git. Always build the exact version you intend to release before using the CLI. The two tracked modules are [the schema](tgcloud/schema.js) and [the endpoint](tgcloud/endpoints/auvren.js). The CLI reads [tgcloud.jsonc](tgcloud.jsonc). All three modules and the static folder should be listed on first installation. On a machine without a linked bot, the warning about a missing snapshot is expected.

TGCloud controls `X-Content-Type-Options` on its static responses. The 0.3.0 CLI schema (`node_modules/@tgcloud/cli/schema/tgcloud.json`, under `headers[].set`) reserves this header even when the value is `nosniff`. The server validates the hosting rules during upload, so a local `tgcloud status` can succeed with an invalid rule. Keep the Mini App's Content Security Policy in `tgcloud.jsonc` and leave the reserved header out. The separate Cloudflare configuration can still set it.

The Playwright harness uses a synthetic verified launch and serves the compiled site from intercepted requests. It runs the built endpoint inside a local JS VM with a SQLite adapter. This tests the integration contract. Only the actual platform can verify the bot configuration, SDK access, production quotas, encryption and migration plan. The CLI's `run` command runs against real bot data. Do not use it as a local test.

## 2. Check the bot and cost limit

1. Open [@BotFather](https://t.me/BotFather). Use `/mybots` to select the dedicated AUVREN bot. If creating a bot is authorized and needed, use `/newbot`. Confirm the username and owner.
2. Inspect **Serverless** for availability, free usage, limits, storage and billing on that bot before enabling it. [Telegram describes its bot platform as free](https://core.telegram.org/bots). The [Serverless reference](https://core.telegram.org/bots/serverless) does not guarantee a specific free execution or storage budget. Stop if charges, payment details, upgrades, automatic overages or unclear terms prevent confirming zero cost. Never configure a payment method.
3. Verify [Bot Developer Terms](https://telegram.org/tos/bot-developers), including section 4.4 on protection of stored data and separate key storage. Confirm the provider's controls, recovery policy and the bot's privacy notice and contact before accepting user data. Do not assume a local test proves compliance.
4. Obtain written [Wallex permission](docs/WALLEX-INTEGRATION.md) and approval for the [financial transition](docs/MARKET-MIGRATION.md). No exchange API key is needed. External inference stays off. Verify access to the public data routes from the target bot in an authorized test.
5. Obtain separate owner approval for merge, live KV changes, migration, deployment and public release. Code review grants none of these permissions.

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

Use a dedicated project. A full unscoped push can remove modules. Before sending the schema, review a verified recoverable backup. With explicit approval to read the target schema, first use `pnpm exec tgcloud migrate --local --dry-run`. This still contacts the real database. The first command below updates the remote schema declaration. A migration is a separate database operation.

```sh
pnpm exec tgcloud push tgcloud/schema.js
pnpm exec tgcloud migrate --dry-run
```

Expect only the added `auvren_inference` table with five indexes on v1. A new installation also creates `auvren_records` with four indexes. Stop on unexpected drops or changes. Review a backup and recovery plan for any existing database. Obtain separate migration approval before the first command and deployment approval before the second.

```sh
pnpm exec tgcloud migrate
pnpm exec tgcloud push tgcloud/lib/auvren.js tgcloud/endpoints/auvren.js dist-telegram/
pnpm exec tgcloud status
```

Use the exact HTTPS address printed by the CLI, of the form `https://app<app_id>.tgcloud.ai/`. The public page without a Telegram launch asks the visitor to open the Mini App inside Telegram. It cannot create a Telegram account from arbitrary browser data.

### Resume after migration if the website upload failed

If the schema was published and the migration succeeded, skip the first-install commands above. Use Node 24 in the root of the corrected release with its built files and CLI installed. Check the local release first, then inspect the same bot in read-only mode.

```sh
node scripts/resume-telegram.mjs --check
node scripts/resume-telegram.mjs --status
```

Use a private terminal. For `--status` and the interactive command below, enter the bot's **Serverless → CLI Access → Access token** only at the hidden prompt. If the release is already live, verify its URL and proceed to step 5. Run the interactive command only when the bot is ready to resume and deployment is approved.

```sh
node scripts/resume-telegram.mjs
```

Confirm the displayed bot ID before typing `RESUME app<id>` with its actual digits. The script requires the exact AUVREN schema as the only deployed module, no pending database changes, no existing site or schedules, and an unchanged revision. It publishes only the library, endpoint and website. It never pushes the schema or applies a migration. If a check fails or the connection drops, repeat `--status` and review the result before retrying. Avoid force pushes.

## 5. Set the Main Mini App

1. Go to **@BotFather → /mybots → AUVREN bot → Bot Settings → Configure Mini App → Enable Mini App**. Some clients call this **Main Mini App**. Supply the HTTPS address printed by the CLI and save.
2. Optionally set the same URL using `/setmenubutton`. A message handler is unnecessary for launching the Mini App.
3. From the bot profile choose **Launch app**, then check `https://t.me/<bot_username>?startapp`. Verify the profile, correct currency mark, simulation disclosure, safe areas, virtual keyboard, haptics, Back and Close on real iOS and Android. Check Telegram Web embedding and actual response headers.
4. Check that an order, a lesson, a saved setting and a chat persist after reopening. Test disconnection after confirmation, a second account, sign-out and deletion on disposable test accounts. Monitor errors and usage before wider access.
5. For rollback, disable the Mini App entry if needed, fetch the current snapshot, follow the [version-aware rollback procedure](docs/MARKET-MIGRATION.md) and rebuild the last known compatible commit and publish its scoped code and static assets only. Do not reverse database migrations automatically. Revoke exposed CLI credentials immediately via BotFather.

## Optional Gemma 4 connection

Check the privacy notice and verify the target bot's free limits and **Workers Free** plan in the dashboards. Confirm Gemma eligibility and a hard stop at the free cap. Stop on ambiguous billing, card prompts, paid credits or overages. Revoke any exposed token immediately. Keep credentials out of chat, command arguments, logs, screenshots, source files and Git.

Once authorized to read the linked bot's KV, run `pnpm ai:status` in a private terminal. It checks configuration presence, shape and the saved plan marker. With approval to verify the token, `pnpm ai:status --verify` adds a read-only token check. Neither command makes an inference request or verifies billing, permissions for the model or remaining quota.

After an approved Telegram release, follow the [private setup guide](docs/LAUNCH-FA.md) for `pnpm ai:setup`. Setup and `pnpm ai:off` both change **live Telegram KV** and each requires explicit authorization. A live model test consumes quota and needs separate approval. Local checks and CI require none of these steps.

[راهنمای فارسی](docs/LAUNCH-FA.md)
