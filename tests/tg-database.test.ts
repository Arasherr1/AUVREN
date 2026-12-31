import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRuntime } from './tg-local'
import { dispatch } from '../serverless/dispatch'
import type { Account } from '../shared/core'
import type { Quote, Orders, Portfolio } from '../shared/engine'

let runtime: ReturnType<typeof createRuntime>
beforeEach(() => {
  runtime = createRuntime()
})
afterEach(() => runtime.sqlite.close())
function client(id: number, issued = Math.floor(Date.now() / 1000)) {
  const init = { user: { id, first_name: 'Auvren', username: 'learner' }, auth_date: issued }
  const session = crypto.randomUUID()
  let account = ''
  const call = async (path: string, body?: object, method = body ? 'POST' : 'GET') => {
    const login = path === 'auth/telegram'
    const result = await dispatch(
      runtime,
      { method, path: '/api/' + path, body: body ?? {}, account: login ? '' : account, session },
      init,
    )
    if (login && !result.error) account = (result.data as Account).id
    return result
  }
  const ok = async <T = unknown>(path: string, body?: object, method?: string) => {
    const res = await call(path, body, method)
    expect(res.error).toBeUndefined()
    return res.data as T
  }
  return {
    init,
    session,
    call,
    ok,
    login: () => ok<Account>('auth/telegram', {}),
    buy: (amount: string) => ok<Quote>('orders/preview', { symbol: 'TON', side: 'buy', amount }),
  }
}

describe('Telegram endpoint on the declared SQLite schema', () => {
  it('requires verified launch context and binds one active tab to each launch', async () => {
    const a = client(11)
    const spoof = {
      path: '/api/auth/telegram',
      method: 'POST',
      account: '',
      session: a.session,
      body: {},
    }
    expect((await dispatch(runtime, spoof, undefined)).error?.status).toBe(401)
    expect((await dispatch(runtime, { ...spoof, initData: a.init }, a.init)).error?.status).toBe(400)
    expect((await client(11, a.init.auth_date - 305).call('auth/telegram', {})).error?.status).toBe(401)
    expect((await client(11, a.init.auth_date + 80).call('auth/telegram', {})).error?.status).toBe(401)
    const account = await a.login()
    expect(account.telegramId).toBe('11')
    expect(await a.login()).toEqual(account)
    expect((await client(11, a.init.auth_date).call('auth/telegram', {})).error?.status).toBe(401)
    const next = client(11, a.init.auth_date + 1)
    expect((await next.login()).id).toBe(account.id)
    expect((await a.call('me')).error?.status).toBe(401)
    await next.ok('logout', {})
    expect((await next.call('auth/telegram', {})).error?.status).toBe(401)
  })
  it('serializes concurrent launch claims and keeps client sessions scoped to the verified profile', async () => {
    const a = client(99),
      b = client(99, a.init.auth_date)
    const results = await Promise.all([a.call('auth/telegram', {}), b.call('auth/telegram', {})])
    expect(results.filter((r) => r.error?.status === 401)).toHaveLength(1)
    const winner = results[0].error ? b : a
    const me = await winner.ok<Account>('me')
    const other = client(100)
    await other.login()
    const wrong = await dispatch(
      runtime,
      { path: '/api/me', method: 'GET', body: {}, session: other.session, account: me.id },
      other.init,
    )
    expect(wrong.error?.status).toBe(401)
  })
  it('replays a dropped confirmation but never executes it twice or against another account', async () => {
    const a = client(12),
      b = client(13)
    await Promise.all([a.login(), b.login()])
    const { id } = await a.buy('1000')
    expect((await b.call('orders', { quoteId: id })).error?.code).toBe('NO_QUOTE')
    const fill = () => a.ok('orders', { quoteId: id })
    const [first, retry] = await Promise.all([fill(), fill()])
    expect(first).toEqual(retry)
    expect(await fill()).toEqual(first)
    expect((await a.ok<Orders>('orders')).orders).toHaveLength(1)
    expect((await b.ok<Orders>('orders')).orders).toHaveLength(0)
    expect((await a.ok<Orders>('orders?before=' + id)).orders).toHaveLength(0)
    const p = await a.ok<Portfolio>('portfolio?range=ALL')
    expect(p.points).toHaveLength(48)
    expect(p.cash).toBe(8999)
    expect((await b.ok<Portfolio>('portfolio')).cash).toBe(10000)
    expect((await a.ok<Account>('me')).unread).toBe(2)
  })
  it('settles only one competing purchase, rolls failed writes back and allows retry', async () => {
    const a = client(14)
    await a.login()
    const quotes = await Promise.all([a.buy('6000'), a.buy('6000')])
    runtime.sqlite.exec(`CREATE TRIGGER reject_fill BEFORE INSERT ON auvren_records
       WHEN NEW.slot!='@' BEGIN SELECT RAISE(ABORT, 'private failure'); END`)
    const error = await a.call('orders', { quoteId: quotes[0].id })
    expect(error.error?.status).toBe(503)
    expect(JSON.stringify(error)).not.toContain('private failure')
    expect((await a.ok<Portfolio>('portfolio')).cash).toBe(10000)
    runtime.sqlite.exec('DROP TRIGGER reject_fill')
    const results = await Promise.all(quotes.map((q) => a.call('orders', { quoteId: q.id })))
    expect(results.filter((r) => r.error?.code === 'INSUFFICIENT_BALANCE')).toHaveLength(1)
    expect((await a.ok<Portfolio>('portfolio')).cash).toBe(3994)
  })
  it('keeps independent writes, one reward and one debit across concurrent mutations', async () => {
    const a = client(15)
    await a.login()
    const claim = () => a.call('auv/claim', { lessonId: 'volatility', answer: 2 })
    const [r1, r2] = await Promise.all([
      claim(),
      claim(),
      a.ok('watchlist', { symbol: 'BTC', favorite: false }),
    ])
    expect([r1, r2].filter((r) => r.error?.code === 'ALREADY_CLAIMED')).toHaveLength(1)
    expect((await a.ok<Account>('me')).auv).toBe(15)
    const redeem = () => a.call('auv/redeem', { item: 'deep-dive' })
    const spent = await Promise.all([redeem(), redeem()])
    expect(spent.filter((r) => r.error)).toHaveLength(1)
    expect((await a.ok<Account>('me')).auv).toBe(0)
    expect((await a.ok<{ asset: { favorite: boolean } }>('markets/BTC')).asset.favorite).toBe(false)
  })
  it('deletes the journal and profile together and refuses a replay of the deleted launch', async () => {
    const a = client(16)
    const { id } = await a.login()
    const quote = await a.buy('123')
    await a.ok('orders', { quoteId: quote.id })
    await a.ok('me', {}, 'DELETE')
    expect(runtime.sqlite.prepare('SELECT * FROM auvren_records WHERE account=?').all(id)).toHaveLength(
      0,
    )
    expect((await a.call('auth/telegram', {})).error?.status).toBe(401)
    const fresh = client(16, a.init.auth_date + 1)
    expect((await fresh.login()).id).not.toBe(id)
    expect((await fresh.ok<Portfolio>('portfolio')).cash).toBe(10000)
  })
  it('isolates the public market cache from favorites, launch and mutation routes', async () => {
    const a = client(81),
      b = client(82)
    await Promise.all([a.login(), b.login()])
    const listing = () => a.ok<import('../shared/engine').Markets>('markets')
    const catalog = await listing()
    expect(catalog.provider).toBe('wallex')
    expect(
      catalog.assets.every((row) => row.category === 'Crypto' && row.snapshot?.quoteAsset === 'USDT'),
    ).toBe(true)
    await a.ok('watchlist', { symbol: 'BTC', favorite: false })
    const other = await b.ok<import('../shared/engine').Markets>('markets')
    expect(other.assets.find((a) => a.symbol === 'BTC')?.favorite).toBe(true)
    expect((await listing()).assets.find((a) => a.symbol === 'BTC')?.favorite).toBe(false)
    expect(runtime.feed.calls.filter((p) => p.includes('/markets'))).toHaveLength(1)
    const count = runtime.feed.calls.length
    for (const path of [
      'markets/https://example.invalid',
      'markets/BTC?range=1D&price=1',
      'markets/BTC?range=7M',
      'markets/BTC%27',
      'markets/../accounts',
      'wallet',
      'orders/withdraw',
    ]) {
      expect((await a.call(path)).error?.status).toBeGreaterThanOrEqual(400)
    }
    expect((await a.call('markets/BTC?range=1D', { price: '1' })).error?.status).toBeGreaterThanOrEqual(
      400,
    )
    expect(runtime.feed.calls.length).toBe(count)
  })
  it('enforces request budgets before accessing the database', async () => {
    const a = client(17)
    await a.login()
    runtime.cache.incr = async () => 181
    expect((await a.call('markets')).error?.status).toBe(429)
    expect((await a.call('auth/telegram', {})).error?.status).toBe(429)
    expect((await a.call('orders/preview', {})).error?.status).toBe(429)
  })
})
