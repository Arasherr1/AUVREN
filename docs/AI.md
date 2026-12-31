# Intelligence operating guide

The primary Telegram Serverless build runs [local educational rules](../serverless/community.ts) with no model or Cloudflare integration. It stores at most 10 threads of 6 exchanges per account and allows 40 questions per UTC day. The optional model details below apply only to the separate Worker target.

## Optional Worker adapter

The standalone browser demo always uses educational rules. Only verified Telegram sessions can reach a hosted model. The shipping configuration has no AI binding and no opt-in flag. It works entirely with local educational rules. This also applies to local development, automated tests and the deployment dry run. No hosted model was invoked to test this project.

## Model and cost checks

Cloudflare lists [IBM Granite 4.0 H Micro](https://developers.cloudflare.com/workers-ai/models/granite-4.0-h-micro/) as a hosted text-generation model with a context window of 131,000 tokens. The [publisher's model card](https://huggingface.co/ibm-granite/granite-4.0-h-micro) describes its 3B parameters and [Apache 2.0 license](https://www.apache.org/licenses/LICENSE-2.0). The Worker invokes the hosted model by its identifier. The project distributes no model weights.

The [Workers AI pricing table](https://developers.cloudflare.com/workers-ai/platform/pricing/) lists 10,000 free Neurons per account per day, resetting at 00:00 UTC. Granite is outside the list of models requiring a billing method. The listed rates are 1,542 Neurons per million input tokens and 10,158 per million output tokens. [Platform limits](https://developers.cloudflare.com/workers-ai/platform/limits/) give a default text-generation limit of 300 requests per minute. Inference during local development can consume real account quota.

The Worker limits serialized messages to 2,048 UTF-8 bytes and requests at most 220 generated tokens. A conservative planning estimate at 4,096 input tokens including chat formatting plus 220 output tokens is 8.55 Neurons per call, or about 4,275 at 500 calls. This estimate allows headroom for ordinary tokenization and other usage. Only an actual Workers **Free** account with no alternate billing mechanism provides the provider-side hard stop. Daily allocations are shared across projects. Usage, terms and model availability can change.

## Before enabling inference

1. Keep rules enabled while checking current account details, billing and model eligibility. Confirm Workers Free, available daily headroom and hard failure at the free cap. Confirm no gateway billing, credits, card prompt or paid overage path. If any check fails or is ambiguous, leave the shipping configuration unchanged.
2. Check the current pricing, model license, acceptable-use terms and privacy requirements. Confirm with the project owner before changing the Cloudflare deployment. Provisioning a model or entering payment details is unnecessary for the default app.
3. Only after those checks, an authorized maintainer can add an AI binding named `AI` and a non-secret Worker variable `ENABLE_AI` set to `verified-free`. Both are required. Use no API key or gateway. Do not add either to routine local development or CI.
4. Monitor the account's Neuron and D1 usage. Remove the opt-in variable to disable new inference without changing the app. A model exception, timeout or quota refusal also disables inference for the remainder of that UTC day in D1.

## Controls and privacy

- Each account can submit 40 questions per UTC day. At most 10 can use the optional model. The rest use rules. The global ceiling of 500 model reservations per UTC day spans every user and survives history or account deletion.
- One conditional SQL insert reserves quota and the D1 trigger increments the shared counter before outbound work. Retries reuse a UUID. A failed call still consumes the reservation. After a partial failure, a pending UUID fails closed. Scrolling through past messages uses no model quota.
- The server maps the question and at most one previous question to an educational topic. Only server-calculated explanations and simulated market or portfolio figures are sent for the optional model to explain. Raw user text, names, launch data, credentials, chat history and Telegram IDs are excluded. No tools or trading actions are available to the model.
- The app checks response length and text, screens for links, instructions and predictions, and uses a restricted Markdown renderer without HTML. Rejected replies fall back to rules. These checks cannot prove accuracy. The assistant is educational and cannot authorize orders.
- The UI labels each answer and shows current availability. AUV unlocks an extra calculated comparison of volatility. It cannot extend the model quota.
- Chat history keeps the latest ten threads and six exchanges per thread. Deleting chats removes the conversations and answers. A short-lived request receipt preserves the quota and replay guard. Old receipts are reclaimed in bounded batches during later requests. Deleting the account removes all per-account receipts.
