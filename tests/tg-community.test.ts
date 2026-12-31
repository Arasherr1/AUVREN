import { randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Hub, Intelligence, Notifications } from '../shared/core'
import type { Order, Portfolio } from '../shared/engine'
import {
  type Community,
  initialCommunity,
  balance,
  unread,
  tradeNotice,
  community,
} from '../serverless/community'

const day = 86_400_000
const now = 20_000 * day
const portfolio = vi.fn(async (): Promise<Portfolio> => ({
  value: 9475,
  cash: 9475,
  pnl: -525,
  pnlPercent: -5.25,
  unrealized: 0,
  realized: -525,
  holdings: [],
  points: [10000, 9475],
  since: now - day,
  asOf: now,
}))
const trade = (): Order => ({
  id: randomUUID(),
  symbol: 'BTC',
  side: 'buy',
  quantity: 1,
  price: 100,
  amount: 100,
  fee: 0.1,
  total: 100.1,
  createdAt: now,
  expiresAt: now + 30000,
})
let state: Community
beforeEach(() => {
  state = initialCommunity(now)
  portfolio.mockClear()
})
function call<T = unknown>(
  method: string,
  path: string,
  body: Record<string, unknown> = {},
  time = now,
) {
  return community(state, method, '/api/' + path, body, time, portfolio) as Promise<T>
}
const read = <T = unknown>(path: string) => call<T>('GET', path)
const answer = { lessonId: 'volatility', answer: 2 }
const claim = () => call<Hub>('POST', 'auv/claim', answer)
const unlock = () => call<Hub>('POST', 'auv/redeem', { item: 'deep-dive' })
const question = () => ({ question: 'Explain RSI', symbol: 'ETH', requestId: randomUUID() })
const ask = (body: Record<string, unknown> = question(), time = now) =>
  call<Intelligence>('POST', 'ai', body, time)

describe('Telegram Serverless per-user preferences, AUV and activity', () => {
  it('has isolated accounts, pure reads, no leaked answers and strict route validation', async () => {
    const before = JSON.stringify(state)
    for (const path of ['preferences', 'auv', 'notifications', 'ai']) await read(path)
    expect(JSON.stringify(state)).toBe(before)
    expect((await read<Hub>('auv')).lessons.every((lesson) => !('correct' in lesson))).toBe(true)
    await expect(call('GET', 'auv', { user: 'stranger' })).rejects.toMatchObject({ status: 400 })
    await expect(call('POST', 'notifications')).rejects.toMatchObject({ status: 404 })
    await claim()
    const other = initialCommunity(now)
    expect(balance(other)).toBe(0)
    expect(unread(other)).toBe(1)
  })

  it('only debits earned credit once across persisted retries', async () => {
    await expect(unlock()).rejects.toMatchObject({ code: 'INSUFFICIENT_AUV' })
    await expect(call('POST', 'auv/claim', { ...answer, reward: 100 })).rejects.toMatchObject({
      status: 400,
    })
    await expect(call('POST', 'auv/claim', { ...answer, answer: 0 })).rejects.toMatchObject({
      status: 422,
    })
    expect(balance(state)).toBe(0)
    expect((await claim()).balance).toBe(15)
    state = JSON.parse(JSON.stringify(state))
    await expect(claim()).rejects.toMatchObject({ code: 'ALREADY_CLAIMED' })
    const result = await unlock()
    expect(result.deepDive).toBe(true)
    expect(result.balance).toBe(0)
    expect(result.history.map((entry) => entry.amount)).toEqual([-15, 15])
    await expect(unlock()).rejects.toMatchObject({ code: 'ALREADY_CLAIMED' })
    expect((await ask()).conversations[0].messages[1].text).toContain('**Deep dive**')
    expect(state.notices.map((notice) => notice.kind)).toEqual(['auv', 'reward', 'system'])
  })

  it('enforces preference types and respects disabled alerts', async () => {
    const prefs = { language: 'en-GB', tradeAlerts: false, rewardAlerts: false, haptics: false }
    await expect(call('PUT', 'preferences', { ...prefs, tradeAlerts: 1 })).rejects.toMatchObject({
      status: 400,
    })
    await expect(call('PUT', 'preferences', { ...prefs, language: 'fr' })).rejects.toMatchObject({
      status: 400,
    })
    await call('PUT', 'preferences', prefs)
    expect(await read('preferences')).toEqual(prefs)
    tradeNotice(state, trade())
    await claim()
    await unlock()
    expect(unread(state)).toBe(1)
  })

  it('keeps only fifty notices, masks order IDs, and marks one or all read', async () => {
    for (let i = 0; i < 55; i++) tradeNotice(state, trade())
    const order = trade()
    tradeNotice(state, order)
    tradeNotice(state, order)
    const notices = await read<Notifications>('notifications')
    expect(notices.unread).toBe(50)
    expect(notices.items).toHaveLength(50)
    expect(notices.items[0].id).toBe(57)
    expect(notices.items[0]).not.toHaveProperty('orderId')
    await expect(call('POST', 'notifications/read', { id: 1 })).rejects.toMatchObject({ status: 404 })
    await expect(call('POST', 'notifications/read', { id: '57' })).rejects.toMatchObject({ status: 400 })
    await call('POST', 'notifications/read', { id: 57 })
    expect(unread(state)).toBe(49)
    await call('POST', 'notifications/read')
    expect(unread(state)).toBe(0)
  })
})

describe('Telegram Serverless rule-based Intelligence', () => {
  it('uses only server data, labels rules, validates chat ownership and retries', async () => {
    const body = { ...question(), question: 'Explain my portfolio.' }
    const result = await ask(body)
    expect(result.mode).toBe('rules')
    const thread = result.conversations[0]
    expect(thread.messages[1].source).toBe('rules')
    expect(thread.messages[1].text).toContain('$9475.00')
    expect(await ask(body)).toEqual(result)
    expect(portfolio).toHaveBeenCalledTimes(1)
    await expect(ask({ ...body, question: 'risk' })).rejects.toMatchObject({ status: 409 })
    await expect(ask({ ...question(), conversationId: thread.id, symbol: 'BTC' })).rejects.toMatchObject(
      { status: 404 },
    )
    await expect(ask({ ...question(), conversationId: randomUUID() })).rejects.toMatchObject({
      status: 404,
    })
    await expect(ask({ ...question(), question: 'a'.repeat(501) })).rejects.toMatchObject({
      status: 400,
    })
    await expect(ask({ ...question(), symbol: 'fake' })).rejects.toMatchObject({ status: 400 })
    expect((await read<Intelligence>('ai')).remaining).toBe(39)
  })

  it('caps thread history, preserves usage after erasure, resets daily and bounds receipts', async () => {
    const body = question()
    const thread = (await ask(body)).conversations[0]
    for (let i = 0; i < 8; i++) await ask({ ...question(), conversationId: thread.id })
    expect((await read<Intelligence>('ai')).conversations[0].messages).toHaveLength(12)
    for (let i = 9; i < 40; i++) await ask()
    const capped = await read<Intelligence>('ai')
    expect(capped.conversations).toHaveLength(10)
    expect(capped.remaining).toBe(0)
    await expect(ask()).rejects.toMatchObject({ status: 429 })
    await call('DELETE', 'ai')
    expect(JSON.stringify(state)).not.toContain(body.question)
    expect((await read<Intelligence>('ai')).remaining).toBe(0)
    await expect(ask(body, now + day)).rejects.toMatchObject({ status: 409 })
    expect((await ask(question(), now + day)).remaining).toBe(39)
    await ask(question(), now + 2 * day)
    expect(state.receipts).toHaveLength(2)
  })

  it('runs bundled handlers with only standard V8 built-ins', async () => {
    const bundle = await build({
      entryPoints: ['serverless/community.ts'],
      bundle: true,
      write: false,
      platform: 'neutral',
      format: 'iife',
      globalName: 'app',
      target: 'es2022',
    })
    const text = bundle.outputFiles[0].text
    expect(text).not.toMatch(/\b(?:fetch|TextEncoder|crypto|URLSearchParams|setTimeout)\b/)
    const runtime = runInNewContext(text + '; app', {}) as typeof import('../serverless/community')
    const local = runtime.initialCommunity(now)
    const answer = await runtime.community(local, 'POST', '/api/ai', question(), now, portfolio)
    expect(answer).toMatchObject({ mode: 'rules', remaining: 39 })
  })
})
