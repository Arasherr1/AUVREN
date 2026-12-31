import { expect } from 'vitest'
import type { Account, Preferences, Intelligence, Hub, Notifications } from '../shared/core'

type Payload<Path extends string> = Path extends 'auth/telegram' | 'auth/demo' | 'me'
  ? Account
  : Path extends 'preferences'
    ? Preferences
    : Path extends 'ai'
      ? Intelligence
      : Path extends 'notifications' | 'notifications/read'
        ? Notifications
        : Path extends 'auv' | 'auv/claim' | 'auv/redeem'
          ? Hub
          : unknown

const accounts = new Map<string, string>()
const host = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:8787'

export const request = async <Path extends string>(
  path: Path,
  options: {
    cookie?: string
    body?: unknown
    method?: string
    mode?: string
    headers?: Record<string, string>
  } = {},
) => {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/.test(host))
    throw new Error('Integration tests require local Wrangler.')
  const { cookie = '', body, mode = 'demo', method = body ? 'POST' : 'GET', headers } = options
  const response = await fetch(host + '/api/' + path, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      'X-Auvren': '1',
      'X-Auvren-Account': accounts.get(cookie) ?? '',
      'X-Auvren-Mode': mode,
      'Content-Type': 'application/json',
      cookie,
      ...headers,
    },
  })
  const result = (await response.json()) as {
    data: Payload<Path>
    error: { code: string; message: string }
  }
  const received = response.headers.get('set-cookie')?.split(';')[0] ?? ''
  if (received && path.startsWith('auth/')) accounts.set(received, (result.data as Account).id)
  return {
    status: response.status,
    ...result,
    headers: response.headers,
    cookie: received,
  }
}

export const demo = async () => {
  const auth = await request('auth/demo', { body: {} })
  expect(auth.status).toBe(200)
  expect(auth.cookie).toContain('__Host-auvren-demo=')
  return auth.cookie as string
}
