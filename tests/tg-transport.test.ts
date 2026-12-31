import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Serverless } from '../src/telegram'

const login = '/api/auth/telegram'
const sdkHost = 'app123456.tgcloud.ai'
const account = 'acct_123'
const launch = 'auth_date=100&query_id=example'
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/

function storage() {
  const entries = new Map<string, string>()
  return {
    getItem: (key: string) => entries.get(key),
    setItem: (key: string, value: string) => entries.set(key, value),
    entries,
  }
}

async function start({
  initData = launch,
  hostname = sdkHost,
  store = storage(),
  missingSdk = false,
} = {}) {
  vi.resetModules()
  const call = vi.fn<Serverless['call']>((_, input, callback) =>
    callback(null, { data: input.path === login ? { id: account } : { ok: true } }),
  )
  const dispatchEvent = vi.fn()
  const fetch = vi.fn()
  vi.stubGlobal('sessionStorage', store)
  vi.stubGlobal('window', {
    Telegram: { WebApp: { initData, Serverless: missingSdk ? undefined : { call } } },
    dispatchEvent,
  })
  vi.stubGlobal('location', { hostname, hash: '' })
  vi.stubGlobal('fetch', fetch)
  const { api } = await import('../src/transport')
  return { call, fetch, api, dispatchEvent }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('Telegram Serverless transport', () => {
  it('selects native mode for explicit builds and exact app hosts only', async () => {
    await start()
    const { nativeTarget } = await import('../src/telegram')
    expect(nativeTarget('telegram', '127.0.0.1')).toBe(true)
    expect(nativeTarget('production', sdkHost)).toBe(true)
    for (const host of ['app.tgcloud.ai', 'app01.tgcloud.ai.example.com', 'example.org', 'localhost']) {
      expect(nativeTarget('production', host)).toBe(false)
    }
  })

  it('lets the SDK authenticate, binds account after login, and never forwards raw launch data', async () => {
    const store = storage()
    const { api, call, fetch } = await start({ store })
    await expect(api(login, { initData: launch })).resolves.toEqual({ id: account })
    await expect(api('/api/portfolio?range=1D')).resolves.toEqual({ ok: true })
    await api('/api/preferences', { language: 'en-GB' }, 'PUT')
    const session = call.mock.calls[0][1].session
    expect(session).toMatch(uuid)
    expect(call.mock.calls.map(([name, input]) => [name, input])).toEqual([
      ['auvren', { path: login, method: 'POST', body: {}, account: '', session }],
      ['auvren', { path: '/api/portfolio?range=1D', method: 'GET', body: {}, account, session }],
      [
        'auvren',
        { path: '/api/preferences', method: 'PUT', body: { language: 'en-GB' }, account, session },
      ],
    ])
    expect(Array.from(store.entries)).toEqual([
      [expect.stringMatching(/^auvren\.launch\.[0-9a-f]{64}$/), session],
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reuses a nonce on reload and rotates it for a different launch', async () => {
    const store = storage()
    async function nonce(initData: string) {
      const { api, call } = await start({ store, initData })
      await api(login, {})
      return call.mock.calls[0][1].session
    }
    const original = await nonce(launch)
    expect(await nonce(launch)).toBe(original)
    expect(await nonce('auth_date=100&query_id=different')).not.toBe(original)
  })

  it('keeps one in-memory nonce when tab storage is blocked', async () => {
    const store = storage()
    store.getItem = () => {
      throw Error('Blocked')
    }
    const { api, call } = await start({ store })
    await api(login, {})
    await api('/api/me')
    const nonce = call.mock.calls[0][1].session
    expect(nonce).toMatch(uuid)
    expect(call.mock.calls[1][1].session).toBe(nonce)
    expect(store.entries.size).toBe(0)
  })

  it('rejects standalone or unsupported launches without falling back to a Worker', async () => {
    for (const options of [{ initData: '' }, { missingSdk: true }]) {
      const { api, fetch, call } = await start(options)
      await expect(api(login, {})).rejects.toThrow(/Telegram/)
      await expect(api('/api/auth/demo', {})).rejects.toThrow(/Telegram/)
      expect(call).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    }
  })

  it('maps safe EndpointError fields, redacts platform errors and expires unauthorized sessions', async () => {
    const { api, call, dispatchEvent } = await start()
    await api(login, {})
    call.mockImplementationOnce((_, __, cb) =>
      cb(
        {
          type: 'ENDPOINT_ERROR',
          message: 'Not enough credits.',
          parameters: { status: 409, code: 'INSUFFICIENT_AUV' },
        },
        null,
      ),
    )
    await expect(api('/api/auv/redeem', { item: 'deep-dive' })).rejects.toMatchObject({
      status: 409,
      code: 'INSUFFICIENT_AUV',
      message: 'Not enough credits.',
    })
    call.mockImplementationOnce((_, __, cb) =>
      cb({ type: 'INTERNAL', message: 'sensitive detail' }, null),
    )
    await expect(api('/api/me')).rejects.toMatchObject({
      status: 503,
      message: expect.not.stringContaining('sensitive detail'),
    })
    expect(dispatchEvent).not.toHaveBeenCalled()
    call.mockImplementationOnce((_, __, cb) => cb({ type: 'UNAUTHORIZED' }, null))
    await expect(api('/api/me')).rejects.toMatchObject({ status: 401 })
    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'sessionexpired' }))
    await expect(api('/api/markets')).rejects.toMatchObject({ status: 401 })
    expect(call).toHaveBeenCalledTimes(4)
  })

  it('rejects malformed results and times out a missing SDK callback', async () => {
    const { api, call } = await start()
    await api(login, {})
    call.mockImplementationOnce((_, __, cb) => cb(null, {}))
    await expect(api('/api/me')).rejects.toMatchObject({ status: 503 })
    vi.useFakeTimers()
    call.mockImplementationOnce(() => {})
    const rejected = expect(api('/api/me')).rejects.toThrow(/Connection interrupted/)
    await vi.advanceTimersByTimeAsync(12000)
    await rejected
  })

  it('keeps the existing local browser demo on the Worker path', async () => {
    const { api, fetch, call } = await start({ hostname: 'localhost', initData: '' })
    fetch.mockResolvedValueOnce(Response.json({ data: { id: account } }))
    await api('/api/auth/demo', {})
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/demo',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: expect.objectContaining({ 'X-Auvren-Mode': 'demo' }),
      }),
    )
    expect(call).not.toHaveBeenCalled()
  })
})
