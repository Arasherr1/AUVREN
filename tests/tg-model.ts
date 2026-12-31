import { configKey } from '../serverless/gemma-config'
import type { ModelRuntime } from '../serverless/gemma'

export const simulatedAnswer = 'Volatility describes the size of price swings in this simulation.'
export function response(content = simulatedAnswer, status = 200, finish = 'stop') {
  return {
    ok: status === 200,
    status,
    async json(): Promise<unknown> {
      return {
        success: true,
        result: {
          choices: [{ finish_reason: finish, message: { role: 'assistant', content } }],
          usage: { prompt_tokens: 350, completion_tokens: 100 },
        },
      }
    },
  }
}

// In-memory, opaque test values. Never contact a live bot or Cloudflare.
export function mockModel() {
  const config = { accountId: 'a'.repeat(32), token: 'test-only-'.repeat(4), plan: 'verified-free' }
  const data = new Map<string, unknown>()
  const cached = new Map<string, unknown>()
  const kv = {
    async get(key: string) {
      return data.get(key) ?? null
    },
    async compareAndSwap(key: string, expected: unknown, next: unknown) {
      const current = data.get(key) ?? null
      const ok = JSON.stringify(current) === JSON.stringify(expected)
      if (ok) data.set(key, next)
      return { ok, value: ok ? next : current }
    },
  }
  const cache = {
    async get(key: string) {
      return cached.get(key) ?? null
    },
    async set(key: string, value: unknown) {
      cached.set(key, value)
      return true
    },
  }
  const calls: Parameters<NonNullable<ModelRuntime['request']>>[] = []
  const fake = {
    config,
    data,
    cached,
    kv,
    cache,
    calls,
    enable() {
      data.set(configKey, config)
    },
    respond: async () => response(),
    request: (async (...args): Promise<ReturnType<typeof response>> => {
      calls.push(args)
      return fake.respond()
    }) satisfies NonNullable<ModelRuntime['request']>,
  }
  return fake
}
