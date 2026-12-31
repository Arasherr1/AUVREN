# Intelligence operating guide

## Telegram Serverless and Gemma 4

Telegram hosts the Mini App, endpoint and database. [Gemma 4 26B A4B IT](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/) runs through Workers AI REST. The [model card](https://huggingface.co/google/gemma-4-26B-A4B-it) lists Apache 2.0. No weights, Worker deployment, D1, gateway or Hugging Face token are needed. [Rule-based lessons](../serverless/community.ts) work without credentials.

### Private activation

1. Verify free Serverless usage for the target bot and check the [Cloudflare account plan](https://developers.cloudflare.com/workers-ai/platform/pricing/). Use Workers **Free** with free Gemma access. Stop if payment details, upgrades, prepaid credits or automatic overages are required. The scoped token cannot verify billing. Disable before any plan change.
2. In the Cloudflare dashboard open **Workers AI → Use REST API → Create a Workers AI API Token**. Restrict it to this account with Workers AI Read and Edit only. Copy its Account ID separately. See [REST setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/).
3. After the [Telegram release](../DEPLOYMENT.md), use the linked checkout in a private terminal with Node 24 and the pinned dependencies. If needed, run `pnpm exec tgcloud login` with the separate BotFather Serverless CLI token. Run `pnpm ai:setup`, check the printed app ID, type the exact free-plan confirmation, then enter the Account ID and Workers AI token at the hidden prompts. Never put credentials in command arguments, chat, the frontend or Git. Turn off debug and environment overrides first.
4. The setup command uses the pinned Telegram CLI's remote run API with a temporary module. It writes **live bot KV** immediately. It adds no public endpoint, runs no inference and performs no billing lookup. Administrators with KV access can read the token. Update the bot privacy notice before enabling it for users.
5. Open **AI → Use Gemma 4**, try **Explain RSI** and check the answer label and Cloudflare usage. This step consumes free quota. To disable, run `pnpm ai:off` and confirm the app ID. Revoke the old token in Cloudflare. Running setup again replaces the config without resetting the shared budget.

### Free usage and privacy

- The hard stop is Workers Free, with 10,000 account-wide Neurons per UTC day at the time of writing. The app caps new reservations at 500 calls and 9,000 estimated Neurons per bot per UTC day. Other projects share the Cloudflare allowance. This estimate cannot guarantee a zero bill on a paid account.
- The Telegram backend limits serialized messages to 2,048 UTF-8 bytes and generation to 200 tokens. It reserves the input byte count plus 128 for chat formatting and the full output limit. Rates are 9,091 input and 27,273 output Neurons per million tokens. Reported usage replaces the estimate when available. Interrupted calls retain their reservations. HTTP 401, 402, 403 and 429 pause new calls through midnight UTC. There is no paid fallback.
- Each account has 40 questions per UTC day, including at most five opted-in model attempts. Cache hits and failed attempts count toward the five. Clearing history preserves receipts. The bot-wide meter survives account deletion. Ten conversations with six exchanges each are retained. Deep dive remains a local AUV unlock.
- The opt-in switch starts off. The provider sees only the current question and server-calculated context, which can include simulated portfolio figures. Earlier messages and identity fields stay local. Only identical public preset questions with matching facts may reuse a response for five minutes. No custom questions or portfolio summaries enter the shared cache.
- If the model is unavailable, late or returns unsuitable text, the saved educational response remains. A dropped response can be retried with the same request UUID. Safety and number checks cannot establish accuracy. The assistant has no tools or order access. CI uses simulated SDK and provider responses.

## Optional Worker adapter

The standalone browser demo always uses educational rules. Only verified Telegram sessions can reach a hosted model. The shipping configuration has no AI binding and no opt-in flag. It works entirely with local educational rules. This also applies to local development, automated tests and the deployment dry run. No hosted model was invoked to test this project.

### Model and cost checks

Cloudflare lists [IBM Granite 4.0 H Micro](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/) as a hosted text-generation model with a context window of 131,000 tokens. The [publisher's model card](https://huggingface.co/ibm-granite/granite-4.0-h-micro) describes its 3B parameters and [Apache 2.0 license](https://www.apache.org/licenses/LICENSE-2.0). The Worker invokes the hosted model by its identifier. The project distributes no model weights.

The [Workers AI pricing table](https://developers.cloudflare.com/workers-ai/platform/pricing/) lists 10,000 free Neurons per account per day, resetting at 00:00 UTC. Granite is outside the list of models requiring a billing method. The listed rates are 1,542 Neurons per million input tokens and 10,158 per million output tokens. [Platform limits](https://developers.cloudflare.com/workers-ai/platform/limits/) give a default text-generation limit of 300 requests per minute. Inference during local development can consume real account quota.

The Worker limits serialized messages to 2,048 UTF-8 bytes and requests at most 220 generated tokens. A conservative planning estimate at 4,096 input tokens including chat formatting plus 220 output tokens is 8.55 Neurons per call, or about 4,275 at 500 calls. This estimate allows headroom for ordinary tokenization and other usage. Only an actual Workers **Free** account with no alternate billing mechanism provides the provider-side hard stop. Daily allocations are shared across projects. Usage, terms and model availability can change.

### Before enabling inference

1. Keep rules enabled while checking current account details, billing and model eligibility. Confirm Workers Free, available daily headroom and hard failure at the free cap. Confirm no gateway billing, credits, card prompt or paid overage path. If any check fails or is ambiguous, leave the shipping configuration unchanged.
2. Check the current pricing, model license, acceptable-use terms and privacy requirements. Confirm with the project owner before changing the Cloudflare deployment. Provisioning a model or entering payment details is unnecessary for the default app.
3. Only after those checks, an authorized maintainer can add an AI binding named `AI` and a non-secret Worker variable `ENABLE_AI` set to `verified-free`. Both are required. Use no API key or gateway. Do not add either to routine local development or CI.
4. Monitor the account's Neuron and D1 usage. Remove the opt-in variable to disable new inference without changing the app. A model exception, timeout or quota refusal also disables inference for the remainder of that UTC day in D1.

### Controls and privacy

- Each account can submit 40 questions per UTC day. At most 10 can use the optional model. The rest use rules. The global ceiling of 500 model reservations per UTC day spans every user and survives history or account deletion.
- One conditional SQL insert reserves quota and the D1 trigger increments the shared counter before outbound work. Retries reuse a UUID. A failed call still consumes the reservation. After a partial failure, a pending UUID fails closed. Scrolling through past messages uses no model quota.
- The server maps the question and at most one previous question to an educational topic. Only server-calculated explanations and simulated market or portfolio figures are sent for the optional model to explain. Raw user text, names, launch data, credentials, chat history and Telegram IDs are excluded. No tools or trading actions are available to the model.
- The app checks response length and text, screens for links, instructions and predictions, and uses a restricted Markdown renderer without HTML. Rejected replies fall back to rules. These checks cannot prove accuracy. The assistant is educational and cannot authorize orders.
- The UI labels each answer and shows current availability. AUV unlocks an extra calculated comparison of volatility. It cannot extend the model quota.
- Chat history keeps the latest ten threads and six exchanges per thread. Deleting chats removes the conversations and answers. A short-lived request receipt preserves the quota and replay guard. Old receipts are reclaimed in bounded batches during later requests. Deleting the account removes all per-account receipts.
