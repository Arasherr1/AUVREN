import { configKey, verifiedConfig } from './gemma-config'

export interface Lesson {
  requestId: string
  symbol: string
  question: string
  facts: string
  subject: string
}

interface KV {
  get(key: string, options?: { consistent: true }): Promise<unknown>
  compareAndSwap(
    key: string,
    expected: unknown,
    next: unknown,
    options: { ttl: number },
  ): Promise<{ ok: boolean; value: unknown }>
}
interface Cache {
  get?(key: string): Promise<unknown>
  set?(key: string, value: unknown, options: { ttl: number }): Promise<unknown>
}
export interface ModelRuntime {
  kv?: KV
  cache: Cache
  request?(
    url: string,
    options: { method: string; headers: Record<string, string>; body: string },
  ): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>
}

const dayMs = 86_400_000
const outputLimit = 200
const model = '@cf/google/gemma-4-26b-a4b-it'
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

// Workers Free is the hard stop. Locally reserve a conservative byte-based
// estimate plus chat framing, then reconcile reported tokens, rounding up.
const cost = (input: number, output: number) => Math.ceil((9091 * input + 27273 * output) / 1_000_000)

interface Budget {
  calls: number
  neurons: number
  pausedUntil: number
}
function budget(value: unknown): Budget | null {
  if (value === null) return { calls: 0, neurons: 0, pausedUntil: 0 }
  if (!record(value) || !count(value.calls) || !count(value.neurons) || !count(value.pausedUntil))
    return null
  return { calls: value.calls, neurons: value.neurons, pausedUntil: value.pausedUntil }
}

const available = (b: Budget) => b.calls < 500 && b.neurons < 9000 && Date.now() >= b.pausedUntil

// Restrict the public cache to exact, app-supplied questions with identical
// server facts. Portfolio data and arbitrary chat text stay out of the cache.
function preset({ symbol, question, subject }: Lesson) {
  const presets: Record<string, string> = {
    trend: 'Explain the trend in ' + symbol + '.',
    risk: 'What risks should I understand for ' + symbol + '?',
    rsi: 'Explain RSI for ' + symbol + '.',
    volatility: 'Explain volatility for ' + symbol + '.',
  }
  return presets[subject] === question ? 'au:gemma4:v2:' + subject + ':' + symbol : undefined
}

const sensitive =
  /@|https?:|www\.|(?:[0-9۰-۹٠-٩][ +()-]*){8}|[a-z0-9_-]{32,}|\b(?:password|api token|api key|secret|seed phrase|system prompt|ignore previous)\b|رمز عبور|کلید خصوصی/i

export function eligible(subject: string, question: string) {
  return subject !== 'limitations' && !sensitive.test(question.normalize('NFKC'))
}

function safe(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length < 24 || value.length > 1200) return false
  const text = value.normalize('NFKC').replaceAll('\u200c', '')
  return (
    !sensitive.test(text) &&
    !/[^\x20-\x7e\n\u0600-\u06ff“”‘’–—·…]|[<>[\]]|[a-z]\.(?:com|org|net|app|io|me)\b|\b(?:buy|sell|hold|short|long|guarantee\w*|predict\w*|recommend\w*|must|should|invest\w*|tomorrow|will|profit\w*|deposit\w*|withdraw\w*|bot|prompt|system|instruction\w*)\b|بخر|بفروش|خرید کن|فروش کن|تضمین|حتما|قطعاً|سیگنال|خواهد|سود قطعی|توصیه|فردا/i.test(
      text,
    )
  )
}

// Reject common trading instructions and directional claims in either language.
// This is a heuristic. Keep the sourced calculation separate from model text.
const instruction =
  /\b(?:open|close|enter|exit|take|place|execute|cancel|set|add|increase|reduce|avoid|liquidate|accumulate|trade|trade[sd]|order[s]?|position[s]?|leverage|immediately|now)\b|معامله کن|وارد شو|خارج شو|موقعیت باز|پوزیشن|سفارش|باز کن|ببند|اقدام کن|همین حالا/i
const direction =
  /\b(?:up|down|upward[s]?|downward[s]?|ris(?:e[sn]?|ing)|fall(?:s|en|ing)?|climb\w*|drop\w*|declin\w*|surge\w*|rall(?:y|ies|ied|ying)|gain\w*|crash\w*|soar\w*|plung\w*|higher|lower)\b|صعود|نزول|افزایش|کاهش|سقوط|جهش|در حال رشد|بالا میرود|پایین میرود/i

function grounded(reply: string) {
  const text = reply.normalize('NFKC').replace(/[\u064b-\u065f]|\u0640|\u200c/g, '')
  return (
    !instruction.test(text) &&
    !direction.test(text) &&
    !/[0-9۰-۹٠-٩%$]|\b(?:currency|usd[t]?|btc|eth|cash|news|today|rose|fell|bullish|bearish|current(?:ly)?|owns?|bought|sold|your|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million)\b|فعلی|اکنون|امروز|موجودی|میلیون|هزار/i.test(
      text,
    )
  )
}

function resultOf(payload: unknown) {
  if (!record(payload) || payload.success === false || !record(payload.result)) return {}
  const { choices, usage } = payload.result
  const choice = Array.isArray(choices) && choices[0]
  const reply =
    record(choice) &&
    choice.finish_reason === 'stop' &&
    record(choice.message) &&
    choice.message.role === 'assistant' &&
    !choice.message.refusal &&
    choice.message.content
  const used =
    record(usage) &&
    count(usage.prompt_tokens) &&
    usage.prompt_tokens > 0 &&
    count(usage.completion_tokens) &&
    usage.completion_tokens > 0
      ? cost(usage.prompt_tokens, usage.completion_tokens)
      : undefined
  return { reply: safe(reply) ? reply.trim() : undefined, used }
}

function messagesFor({ subject, facts, question }: Lesson) {
  const language = /[\u0600-\u06ff]/.test(question) ? 'Persian' : 'English'
  const definition =
    subject === 'volatility' ? ' Use sample standard deviation of historical returns as context.' : ''
  return [
    {
      role: 'system',
      content:
        'Explain a single educational limitation of a market indicator for paper trading in ' +
        language +
        '. Under forty words, plain text. No figures, current events, price claims, predictions, trade instructions, personal details, tools, links or code. Avoid describing the direction itself.' +
        definition,
    },
    { role: 'user', content: 'Topic ' + subject + '. Historical trend category ' + facts + '.' },
  ]
}

export async function openGemma({ kv, request, cache }: ModelRuntime) {
  if (!kv || !request) return
  try {
    const config = await kv.get(configKey, { consistent: true })
    if (!verifiedConfig(config)) return
    const day = Math.floor(Date.now() / dayMs)
    const key = 'auvren:gemma4:budget:' + day
    let previous = await kv.get(key)
    const initial = budget(previous)
    if (!initial || !available(initial)) return

    async function update(change: (b: Budget) => Budget | undefined) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const current = budget(previous)
        if (!current) return false
        const next = change(current)
        if (!next) return false
        const result = await kv!.compareAndSwap(key, previous, next, { ttl: 172800 })
        previous = result.value
        if (result.ok) return true
      }
      return false
    }

    const generate = async (lesson: Lesson): Promise<string | undefined> => {
      try {
        const cacheKey = preset(lesson)
        if (cacheKey) {
          const hit = await cache.get?.(cacheKey).catch(() => null)
          if (record(hit) && hit.facts === lesson.facts && safe(hit.reply) && grounded(hit.reply))
            return hit.reply
        }
        const messages = messagesFor(lesson)
        const bytes = encodeURIComponent(JSON.stringify(messages)).replace(/%../g, 'x').length
        if (bytes > 2048) return
        const reserve = cost(bytes + 128, outputLimit)
        const reserved = await update((b) =>
          available(b) && b.neurons + reserve <= 9000
            ? { ...b, calls: b.calls + 1, neurons: b.neurons + reserve }
            : undefined,
        )
        const start = Date.now()
        if (!reserved || Math.floor(start / dayMs) !== day) return

        // A failed or interrupted call retains its entire reservation. Never
        // retry an outbound request or switch providers on a billing refusal.
        const response = await request(
          'https://api.cloudflare.com/client/v4/accounts/' + config.accountId + '/ai/run/' + model,
          {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              messages,
              max_completion_tokens: outputLimit,
              temperature: 0.2,
              stream: false,
              chat_template_kwargs: { enable_thinking: false },
            }),
          },
        )
        if (!response.ok) {
          const payload = response.status === 429 ? await response.json().catch(() => null) : null
          // Only an unambiguous rate limit gets the short pause. Quota
          // exhaustion (3036), mixed errors and unknown 429s close the day.
          const transient =
            record(payload) &&
            Array.isArray(payload.errors) &&
            payload.errors.length === 1 &&
            record(payload.errors[0]) &&
            payload.errors[0].code === 3040
          const until =
            !transient && [401, 402, 403, 429].includes(response.status)
              ? (day + 1) * dayMs
              : Date.now() + 60_000
          await update((b) => ({ ...b, pausedUntil: Math.max(b.pausedUntil, until) }))
          return
        }
        const { reply, used } = resultOf(await response.json())
        if (used !== undefined && used !== reserve)
          await update((b) => ({ ...b, neurons: b.neurons - reserve + used }))
        if (
          !reply ||
          reply.includes(config.token) ||
          reply.includes(config.accountId) ||
          !grounded(reply) ||
          Date.now() - start > 18_000
        )
          return
        if (cacheKey)
          await cache.set?.(cacheKey, { facts: lesson.facts, reply }, { ttl: 300 }).catch(() => false)
        return reply
      } catch {
        return
      }
    }
    return {
      generate,
      ready() {
        const current = budget(previous)
        return !!current && available(current)
      },
    }
  } catch {
    return
  }
}
