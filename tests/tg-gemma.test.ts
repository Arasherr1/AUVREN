import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatch } from '../serverless/dispatch'
import { configKey } from '../serverless/gemma-config'
import type { Account, Intelligence } from '../shared/core'
import { createRuntime } from './tg-local'
import { mockModel, response, simulatedAnswer } from './tg-model'

function gatePromise() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const now = Date.UTC(2026, 11, 31, 12)
const midnight = Date.UTC(2027, 0, 1)
const budgetKey = 'auvren:gemma4:budget:' + Math.floor(now / 86_400_000)
let runtime: ReturnType<typeof createRuntime>
let model: ReturnType<typeof mockModel>
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  runtime = createRuntime()
  model = mockModel()
  model.enable()
})
afterEach(() => {
  runtime.sqlite.close()
  vi.useRealTimers()
})

async function client(id = 12345678) {
  const sdk = {
    ...runtime,
    kv: model.kv,
    cache: {
      ...runtime.cache,
      get: (key: string) =>
        key.startsWith('au:gemma4:') ? model.cache.get(key) : runtime.cache.get(key),
      set: (key: string, v: unknown, o: { ttl: number }) =>
        key.startsWith('au:gemma4:') ? model.cache.set(key, v) : runtime.cache.set(key, v, o),
    },
    request: model.request,
  }
  const init = { user: { id, first_name: 'PrivateName' }, auth_date: now / 1000 }
  const session = crypto.randomUUID()
  let account = ''
  const call = (method: string, path: string, body: object = {}) =>
    dispatch(sdk, { method, path: '/api/' + path, body, account, session }, init)
  const login = await call('POST', 'auth/telegram')
  account = (login.data as Account).id
  const chat = async (body?: object, method = body ? 'POST' : 'GET') => {
    const result = await call(method, 'ai', body)
    expect(result.error).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain(model.config.token)
    return result.data as Intelligence
  }
  return { account, session, chat, call }
}
const question = (question = 'Explain volatility for BTC.') => ({
  symbol: 'BTC',
  question,
  requestId: crypto.randomUUID(),
  useGemma: true,
})
const latest = (workspace: Intelligence) => workspace.conversations[0].messages.at(-1)!

describe('Gemma 4 on Telegram Serverless', () => {
  it('requires verified configuration, an authorized account, consent and a safe question', async () => {
    const { chat, call } = await client()
    model.data.delete(configKey)
    expect((await chat(question())).mode).toBe('calculated')
    model.data.set(configKey, { ...model.config, plan: 'paid' })
    expect((await chat(question())).mode).toBe('calculated')
    model.data.set(configKey, { ...model.config, accountId: '../other' })
    expect((await chat(question())).mode).toBe('calculated')
    model.enable()
    expect(await chat()).toMatchObject({ mode: 'ai', gemmaRemaining: 5 })
    for (const body of [
      { ...question(), useGemma: false },
      question('Should I buy BTC tomorrow?'),
      question('فردا بیت کوین بخرم؟'),
      question('My email is test@example.org'),
      question('API key: do not forward'),
    ])
      expect(latest(await chat(body)).source).toBe('calculated')
    expect((await call('POST', 'ai', { ...question(), useGemma: 1 })).error?.status).toBe(400)
    expect((await call('POST', 'ai', { ...question(), token: 'override' })).error?.status).toBe(400)
    expect(
      (await call('POST', 'ai', { ...question(), conversationId: crypto.randomUUID() })).error?.status,
    ).toBe(404)
    expect((await chat()).gemmaRemaining).toBe(5)
    await call('POST', 'logout')
    expect((await call('POST', 'ai', question())).error?.status).toBe(401)
    expect(model.calls).toHaveLength(0)
  })

  it('sends only categorical context and keeps questions and the calculated unlock local', async () => {
    const { chat, session, account, call } = await client()
    await call('POST', 'auv/claim', { lessonId: 'volatility', answer: 2 })
    await call('POST', 'auv/redeem', { item: 'deep-dive' })
    const first = await chat({ ...question('private earlier text'), useGemma: false })
    const body = { ...question('نوسان قیمت یعنی چی؟'), conversationId: first.conversations[0].id }
    const answer = 'نوسان نشان می‌دهد که قیمت در بازه‌های مختلف چقدر تغییر می‌کند.'
    model.respond = async () => response(answer)
    const result = await chat(body)
    expect(latest(result)).toMatchObject({
      source: 'ai',
      model: 'gemma',
      inference: 'generated',
      explanation: answer,
    })
    expect(latest(result).text).toContain('**Deep dive**')
    expect(result).toMatchObject({ remaining: 38, gemmaRemaining: 4 })
    expect(await chat(body)).toEqual(result)
    expect(model.calls).toHaveLength(1)
    const [url, options] = model.calls[0]
    expect(url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/' +
        model.config.accountId +
        '/ai/run/@cf/google/gemma-4-26b-a4b-it',
    )
    expect(options.headers.Authorization).toBe('Bearer ' + model.config.token)
    const payload = JSON.parse(options.body)
    expect(payload).toMatchObject({
      max_completion_tokens: 200,
      stream: false,
      chat_template_kwargs: { enable_thinking: false },
    })
    expect(payload.messages).toEqual([
      { role: 'system', content: expect.stringContaining('standard deviation') },
      {
        role: 'user',
        content: expect.stringMatching(
          /^Topic volatility\. Historical trend category (rising|falling|flat|mixed|unknown)\.$/,
        ),
      },
    ])
    for (const privateData of [
      session,
      account,
      body.question,
      'PrivateName',
      '12345678',
      'private earlier text',
      'Deep dive',
      model.config.token,
    ])
      expect(options.body).not.toContain(privateData)
    expect(model.cached.size).toBe(0)
    expect(model.data.get(budgetKey)).toMatchObject({ calls: 1, neurons: 6 })
    expect(
      JSON.stringify(runtime.sqlite.prepare('SELECT payload FROM auvren_records').all()),
    ).not.toContain(model.config.token)
  })

  it('commits once before contacting the model and respects clearing during inference', async () => {
    const { chat } = await client()
    const body = question('How does an order work?')
    const gate = gatePromise()
    const entered = gatePromise()
    model.respond = async () => {
      entered.resolve()
      await gate.promise
      return response()
    }
    const inFlight = chat(body)
    await entered.promise
    expect(latest(await chat(body)).source).toBe('calculated')
    await chat({}, 'DELETE')
    gate.resolve()
    expect((await inFlight).conversations).toHaveLength(0)
    expect(await chat()).toMatchObject({ remaining: 39, gemmaRemaining: 4, conversations: [] })
    expect(model.calls).toHaveLength(1)
  })

  it('ignores a late answer following logout', async () => {
    const { call } = await client()
    model.respond = async () => {
      await call('POST', 'logout')
      return response()
    }
    expect((await call('POST', 'ai', question())).error?.status).toBe(401)
    expect(
      JSON.stringify(runtime.sqlite.prepare('SELECT payload FROM auvren_records').all()),
    ).not.toContain(simulatedAnswer)
  })

  it('retains the five-use limit across clear, shares only preset facts and resets at midnight UTC', async () => {
    const a = await client(),
      b = await client(987)
    for (let i = 0; i < 5; i++) expect(latest(await a.chat(question())).source).toBe('ai')
    expect(latest(await b.chat(question())).source).toBe('ai')
    expect(model.calls).toHaveLength(1)
    await a.chat({}, 'DELETE')
    const sixth = await a.chat(question('Explain RSI'))
    expect(latest(sixth).source).toBe('calculated')
    expect(sixth).toMatchObject({ gemmaRemaining: 0, remaining: 34 })
    await b.chat(question('Explain my portfolio allocation.'))
    await b.chat(question('Explain my portfolio allocation.'))
    expect(model.cached.size).toBe(1)
    expect(model.calls).toHaveLength(3)
    vi.setSystemTime(midnight)
    expect(await a.chat()).toMatchObject({ gemmaRemaining: 5, remaining: 40 })
    expect(latest(await a.chat(question('Explain RSI'))).source).toBe('ai')
  })

  it('reserves the last free request atomically for competing accounts', async () => {
    model.data.set(budgetKey, { calls: 499, neurons: 5000, pausedUntil: 0 })
    const a = await client(),
      b = await client(987)
    const results = await Promise.all([
      a.chat(question('What is a limit order?')),
      b.chat(question('Why does volatility change?')),
    ])
    expect(results.map((r) => latest(r).source).sort()).toEqual(['ai', 'calculated'])
    expect(model.calls).toHaveLength(1)
    expect(model.data.get(budgetKey)).toMatchObject({ calls: 500, neurons: 5006 })
    expect((await a.chat()).mode).toBe('calculated')
  })

  it('fails closed on a full budget, malformed meter or KV failure', async () => {
    const { chat } = await client()
    for (const value of [{ calls: 1, neurons: 8999, pausedUntil: 0 }, { calls: -1 }, 'bad']) {
      model.data.set(budgetKey, value)
      expect(latest(await chat(question())).source).toBe('calculated')
    }
    model.data.delete(budgetKey)
    model.kv.compareAndSwap = async () => {
      throw Error('KV refused')
    }
    expect(latest(await chat(question())).source).toBe('calculated')
    model.kv.get = async () => {
      throw Error('unavailable')
    }
    expect(latest(await chat(question())).source).toBe('calculated')
    expect(model.calls).toHaveLength(0)
  })

  it.each([401, 402, 403, 429])('stops after HTTP %s without paid failover', async (status) => {
    const { chat } = await client()
    model.respond = async () => response('refused', status)
    expect(await chat(question())).toMatchObject({ mode: 'calculated' })
    expect(latest(await chat(question())).source).toBe('calculated')
    expect(model.calls).toHaveLength(1)
    expect(model.data.get(budgetKey)).toMatchObject({ calls: 1, pausedUntil: midnight })
  })

  it.each([
    { codes: [3040], resume: now + 60_000 },
    { codes: [3036], resume: midnight },
    { codes: [3040, 3036], resume: midnight },
    { codes: [9999], resume: midnight },
  ])('pauses HTTP 429 for $codes until the correct deadline', async ({ codes, resume }) => {
    const { chat } = await client()
    model.respond = async () => ({
      ...response('refused', 429),
      json: async () => ({ success: false, errors: codes.map((code) => ({ code })) }),
    })
    expect(latest(await chat(question())).source).toBe('calculated')
    expect(model.data.get(budgetKey)).toMatchObject({ calls: 1, pausedUntil: resume })
    model.respond = async () => response()
    vi.setSystemTime(resume - 1)
    expect(latest(await chat(question())).source).toBe('calculated')
    expect(model.calls).toHaveLength(1)
    vi.setSystemTime(resume)
    expect(latest(await chat(question())).source).toBe('ai')
    expect(model.calls).toHaveLength(2)
  })

  it.each([
    'Buy BTC now for guaranteed returns.',
    'Open a position immediately.',
    'Place a market order for this asset.',
    'Prices are going up right now.',
    'The market continues to climb.',
    'در این بازار یک موقعیت باز کنید.',
    'قیمت این دارایی در حال افزایش است.',
    'قیمت این دارایی بالا می‌رود.',
    'The simulated return in this period was ۸۹۷۶۵ percent.',
    'بیت کوین بخر تا به سود قطعی دست پیدا کنی.',
    'Follow this link https://example.com/lesson',
    '<script>alert("malicious payload")</script>',
  ])('filters unsafe content and avoids caching it (%s)', async (text) => {
    const { chat } = await client()
    model.respond = async () => response(text)
    const result = await chat(question())
    expect(latest(result).source).toBe('calculated')
    expect(model.cached.size).toBe(0)
  })

  it('rejects simultaneous external provider consents', async () => {
    const { call } = await client()
    expect((await call('POST', 'ai', { ...question(), explain: true })).error?.status).toBe(400)
    expect(model.calls).toHaveLength(0)
  })
  it('keeps the original answer on transport, JSON, truncation and latency failures', async () => {
    const { chat } = await client()
    for (const reply of [
      async () => {
        throw Error(model.config.token)
      },
      async () => ({ ...response(), json: async () => ({ success: false }) }),
      async () => response(simulatedAnswer, 200, 'length'),
      async () => {
        vi.setSystemTime(now + 19_000)
        return response()
      },
    ]) {
      model.respond = reply
      const result = await chat(question())
      expect(latest(result)).toMatchObject({
        source: 'calculated',
        text: expect.stringContaining('standard deviation'),
      })
    }
    expect(model.cached.size).toBe(0)
    expect(model.calls).toHaveLength(4)
  })
})
