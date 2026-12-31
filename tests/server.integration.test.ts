import { createHmac, randomInt, randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { request, demo } from './serverHttp'

const token = process.env.TEST_BOT_TOKEN

function signingData(id: number, age = 0, name = 'Tester') {
  const data = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000) - age),
    query_id: randomUUID(),
    user: JSON.stringify({ id, first_name: name, username: 'example', photo_url: 'javascript:blocked' }),
    signature: 'signed-by-telegram',
  })
  data.sort()
  const check = [...data].map(([k, v]) => k + '=' + v).join('\n')
  const key = createHmac('sha256', 'WebAppData').update(token!).digest()
  data.append('hash', createHmac('sha256', key).update(check).digest('hex'))
  return data.toString()
}

describe.runIf(token)('local Worker and D1', () => {
  it('requires a valid session, same origin, bounded JSON and browser guard header', async () => {
    expect((await request('me')).status).toBe(401)
    expect((await request('auv', { cookie: '__Host-auvren-demo=' + 'a'.repeat(72) })).status).toBe(401)
    const attacks: Record<string, string>[] = [
      { 'X-Auvren': '0' },
      { Origin: 'https://example.com' },
      { 'Sec-Fetch-Site': 'cross-site' },
    ]
    for (const headers of attacks) {
      expect((await request('auth/demo', { body: {}, headers })).status).toBe(403)
    }
    expect(
      (await request('auth/demo', { body: {}, headers: { 'Content-Type': 'text/plain' } })).status,
    ).toBe(415)
    expect((await request('auth/demo', { body: { text: '*'.repeat(20000) } })).status).toBe(413)
    expect((await request('auth/demo', { body: { telegramId: 1 } })).status).toBe(400)
    expect((await request('health')).headers.get('Cache-Control')).toContain('no-store')
  })

  it('rejects tampered, stale, future and duplicate launches without exposing launch data', async () => {
    const id = randomInt(1e9)
    const valid = signingData(id)
    for (const initData of [
      valid.replace('Tester', 'Tampered'),
      signingData(id, 310),
      signingData(id, -60),
      valid + '&user=x',
    ]) {
      const result = await request('auth/telegram', { body: { initData }, mode: 'telegram' })
      expect(result.status).toBe(401)
      expect(JSON.stringify(result.error)).not.toContain('Tester')
      expect(result.cookie).toBe('')
    }
  })

  it('serializes launch consumption, permits authenticated reloads, syncs the profile and invalidates sessions', async () => {
    const id = randomInt(1e9)
    const mode = 'telegram'
    const initData = signingData(id)
    const login = (data = initData, cookie = '') =>
      request('auth/telegram', { body: { initData: data }, mode, cookie })
    const attempts = await Promise.all([login(), login()])
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 401])
    const session = attempts.find((r) => r.status === 200)!
    const cookie = session.cookie
    expect(session.data).toMatchObject({ telegramId: String(id), name: 'Tester', photoUrl: null })
    expect(session.headers.get('Set-Cookie')).toContain('Secure; HttpOnly; SameSite=None; Partitioned')
    expect((await request('me', { cookie })).status).toBe(401)
    expect((await login(initData, cookie)).cookie).toBe('')
    expect((await request('me', { cookie, mode })).data.id).toBe(session.data.id)
    const next = await login(signingData(id, 0, 'Updated'), cookie)
    expect(next.data).toMatchObject({ id: session.data.id, name: 'Updated' })
    expect((await request('me', { cookie, mode })).status).toBe(401)
    expect((await request('logout', { cookie: next.cookie, mode, body: {} })).status).toBe(200)
    expect((await request('me', { cookie: next.cookie, mode })).status).toBe(401)
    expect((await login()).status).toBe(401)
  })

  it('settles concurrent rewards and unlocks once and refuses fabricated amounts', async () => {
    const cookie = await demo()
    const claim = (body: object) => request('auv/claim', { cookie, body })
    const unlock = () => request('auv/redeem', { cookie, body: { item: 'deep-dive' } })
    expect((await unlock()).status).toBe(409)
    expect((await claim({ lessonId: 'volatility', answer: 2, reward: 999 })).status).toBe(400)
    expect((await claim({ lessonId: 'volatility', answer: 0 })).status).toBe(422)
    const claimResults = await Promise.all(
      Array.from({ length: 4 }, () => claim({ lessonId: 'volatility', answer: 2 })),
    )
    expect(claimResults.map((r) => r.status).sort()).toEqual([200, 409, 409, 409])
    expect((await request('me', { cookie })).data.auv).toBe(15)
    const results = await Promise.all([unlock(), unlock(), unlock()])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409])
    const hub = (await request('auv', { cookie })).data
    expect(hub).toMatchObject({ balance: 0, deepDive: true })
    expect(hub.history).toHaveLength(2)
    expect(hub.lessons[0]).not.toHaveProperty('correct')
    const answer = await request('ai', {
      cookie,
      body: { question: 'Explain volatility', symbol: 'ETH', requestId: randomUUID() },
    })
    expect(answer.data.conversations[0].messages[1].text).toContain('**Deep dive**')
    expect((await request('me', { cookie, method: 'DELETE', body: {} })).status).toBe(200)
    expect((await request('auv', { cookie })).status).toBe(401)
  })

  it('isolates read states and honors notification and account preferences', async () => {
    const cookie = await demo(),
      other = await demo()
    // A login in another tab replaced the cookie. Stale UI cannot delete or read the new account.
    const headers = { 'X-Auvren-Account': (await request('me', { cookie })).data.id }
    expect(
      (await request('me', { cookie: other, method: 'DELETE', body: {}, headers })).error.code,
    ).toBe('ACCOUNT_CHANGED')
    expect((await request('portfolio', { cookie: other, headers })).status).toBe(401)
    expect((await request('me', { cookie: other })).status).toBe(200)
    const reloaded = await request('auth/demo', { body: {}, cookie })
    expect(reloaded.cookie).toBe('')
    expect(reloaded.data.id).toEqual((await request('me', { cookie })).data.id)
    const first = (await request('notifications', { cookie })).data
    expect(first.unread).toBe(1)
    const id = first.items[0].id
    expect((await request('notifications/read', { cookie: other, body: { id } })).status).toBe(404)
    expect((await request('notifications/read', { cookie, body: { id } })).data.unread).toBe(0)
    const prefs = { language: 'en-GB', haptics: false, rewardAlerts: false, tradeAlerts: true }
    const update = (body: object) => request('preferences', { cookie, method: 'PUT', body })
    expect((await update({ ...prefs, haptics: 1 })).status).toBe(400)
    expect((await update(prefs)).data).toEqual(prefs)
    expect((await request('me', { cookie })).data.preferences).toEqual(prefs)
    await request('auv/claim', { cookie, body: { lessonId: 'practice', answer: 1 } })
    expect((await request('notifications', { cookie })).data.unread).toBe(0)
    expect((await request('notifications', { cookie: other })).data.unread).toBe(1)
    expect((await request('notifications/read', { cookie: other, body: {} })).data.unread).toBe(0)
  })

  it('bounds chat retention, preserves quota on delete, and prevents duplicate usage and cross-user access', async () => {
    const cookie = await demo(),
      other = await demo()
    const body = { question: 'Explain my portfolio', symbol: 'BTC', requestId: randomUUID() }
    const answer = await request('ai', { cookie, body })
    expect(answer.status).toBe(200)
    expect(answer.data).toMatchObject({ remaining: 39, dailyLimit: 40, mode: 'rules' })
    const thread = answer.data.conversations[0]
    expect(thread.messages[1].source).toBe('rules')
    expect(thread.messages[1].text).toContain('Practice portfolio')
    expect((await request('ai', { cookie, body })).data.remaining).toBe(39)
    expect((await request('ai', { cookie, body: { ...body, question: 'Different' } })).status).toBe(409)
    const follow = () => ({ ...body, conversationId: thread.id, requestId: randomUUID() })
    expect((await request('ai', { cookie: other, body: follow() })).status).toBe(404)
    expect(
      (await request('ai', { cookie, body: { ...follow(), question: 'a'.repeat(501) } })).status,
    ).toBe(400)
    for (let i = 0; i < 6; i++) await request('ai', { cookie, body: follow() })
    expect((await request('ai', { cookie })).data.conversations[0].messages).toHaveLength(12)
    expect((await request('ai', { cookie, method: 'DELETE', body: {} })).data).toMatchObject({
      remaining: 33,
      conversations: [],
    })
  })

  it('enforces the question quota and then the per-account write limit', async () => {
    const cookie = await demo()
    const send = () =>
      request('ai', {
        cookie,
        body: { question: 'Explain trend', symbol: 'BTC', requestId: randomUUID() },
      })
    for (let i = 0; i < 10; i++) {
      const batch = await Promise.all(Array.from({ length: 4 }, send))
      expect(batch.every((r) => r.status === 200)).toBe(true)
    }
    const state = (await request('ai', { cookie })).data
    expect(state.remaining).toBe(0)
    expect(state.conversations).toHaveLength(10)
    expect((await send()).error.code).toBe('DAILY_LIMIT')
    // A fixed-minute boundary may reset the counter during the first batch.
    for (let i = 0; i < 60; i++) {
      const result = await request('notifications/read', { cookie, body: {} })
      if (result.status === 429) {
        expect(result.error.code).toBe('RATE_LIMIT')
        return
      }
    }
    throw new Error('Write guard was not enforced')
  })
})
