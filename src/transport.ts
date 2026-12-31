import { telegram, nativeTelegram, inTelegram, type EndpointFailure } from './telegram'
import { requestId } from './request-id'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message)
  }
}

// Account rotation must invalidate this view before it can act as a different user.
let expectedAccount = ''
let launchSession: Promise<string> | undefined

// This nonce ties retries and reloads in one tab to a single verified launch.
// The digest is local to sessionStorage. Only the SDK sends signed launch data.
async function sessionId(initData: string) {
  const fresh = requestId()
  try {
    const bytes = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(initData)),
    )
    const key = 'auvren.launch.' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    const existing = sessionStorage.getItem(key)
    if (existing && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(existing)) return existing
    sessionStorage.setItem(key, fresh)
  } catch {
    // Some WebViews forbid storage. Keep the nonce for this page lifetime only.
  }
  return fresh
}

const reopen = () => new ApiError('Open AUVREN in Telegram to continue.', 401, 'UNAUTHORIZED')
function endpointError(error: EndpointFailure) {
  if (error.type === 'ENDPOINT_ERROR') {
    return new ApiError(
      error.message || 'Please try again.',
      error.parameters?.status ?? 400,
      error.parameters?.code ?? 'ENDPOINT_ERROR',
    )
  }
  if (error.type === 'UNAUTHORIZED' || error.status === 401) return reopen()
  if (error.status === 429)
    return new ApiError('Too many requests. Try again shortly.', 429, 'RATE_LIMIT')
  return new ApiError('Could not reach Telegram. Please try again.', 503, 'UNAVAILABLE')
}

interface Envelope {
  data: unknown
}

async function viaTelegram(
  path: string,
  method: string,
  body: object,
  signal: AbortSignal,
): Promise<Envelope> {
  if (!telegram?.initData || path === '/api/auth/demo') throw reopen()
  const service = telegram.Serverless
  if (!service?.call)
    throw new ApiError('Update Telegram and reopen AUVREN to continue.', 503, 'SDK_UNAVAILABLE')
  const login = path === '/api/auth/telegram'
  if (!login && !expectedAccount) throw reopen()
  launchSession ??= sessionId(telegram.initData)
  const session = await launchSession
  const input = { path, method, body: login ? {} : body, account: login ? '' : expectedAccount, session }
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    service.call('auvren', input, (error, result) => {
      if (error) return reject(endpointError(error))
      if (!result || typeof result !== 'object' || !('data' in result)) return reject(endpointError({}))
      resolve(result)
    })
  })
}

async function viaWorker(
  path: string,
  method: string,
  body: object | undefined,
  signal: AbortSignal,
): Promise<Envelope> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      'X-Auvren': '1',
      ...(!path.startsWith('/api/auth/') ? { 'X-Auvren-Account': expectedAccount } : {}),
      'X-Auvren-Mode': inTelegram ? 'telegram' : 'demo',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  })
  const payload = (await response.json().catch(() => null)) as {
    data?: unknown
    error?: { message?: string; code?: string }
  } | null
  if (!response.ok || !payload || !('data' in payload)) {
    throw new ApiError(
      payload?.error?.message ??
        (response.status === 429
          ? 'Too many requests. Try again shortly.'
          : 'Service unavailable. Please try again.'),
      response.status,
      payload?.error?.code ?? 'unavailable',
    )
  }
  return { data: payload.data }
}

export async function api<T>(
  path: string,
  body?: object,
  method = body ? 'POST' : 'GET',
  signal?: AbortSignal,
): Promise<T> {
  if (!path.startsWith('/api/')) throw Error('Unknown API path')
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => controller.abort(), path === '/api/ai' ? 25000 : 12000)
  const login = path.startsWith('/api/auth/')
  try {
    const { data } = nativeTelegram
      ? await viaTelegram(path, method, body ?? {}, controller.signal)
      : await viaWorker(path, method, body, controller.signal)
    if (login) {
      if (
        !data ||
        typeof data !== 'object' ||
        !('id' in data) ||
        typeof data.id !== 'string' ||
        !data.id
      )
        throw reopen()
      expectedAccount = data.id
    }
    if (path === '/api/logout' || (path === '/api/me' && method === 'DELETE')) expectedAccount = ''
    return data as T
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 401 && !login) {
        expectedAccount = ''
        window.dispatchEvent(new Event('sessionexpired'))
      }
      throw e
    }
    throw new Error('Connection interrupted. Check your connection and try again.')
  } finally {
    signal?.removeEventListener('abort', abort)
    clearTimeout(timer)
  }
}
