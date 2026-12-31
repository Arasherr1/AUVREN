import type { MarketRuntime } from '../../shared/market'

type Cache = MarketRuntime['cache']
type Path = '/hector/web/v1/markets' | `/v1/${'trades' | 'depth' | 'udf/history'}?symbol=${string}`
type Entry<T> = { data: T; fetchedAt: number }
export type Read<T> = Entry<T> & { stale: boolean }
interface Request<T> {
  key: string
  path: Path
  ttl: number
  parse: (body: unknown, now: number) => T
}

// Local budgets, not promises of provider capacity. Locks and counters are
// app-wide, short-lived and evictable. Never use them to authorize settlement.
const prefix = 'wallex:2:'
const lease = 12
const timeoutMs = 8000
const slots = 4
const perMinute = 60
const retention = 15 * 60
const inflight = new WeakMap<Cache, Map<string, Promise<unknown>>>()

class Failure extends Error {
  constructor(
    readonly shared = false,
    readonly retryAfter = 0,
  ) {
    super('Wallex unavailable')
  }
}
function retryAfterSeconds(text?: string | null) {
  if (!text) return 0
  const seconds = /^\d+$/.test(text) ? Number(text) : (Date.parse(text) - Date.now()) / 1000
  return Number.isFinite(seconds) ? Math.max(0, Math.min(86400, Math.ceil(seconds))) : 0
}
async function request<T>(runtime: MarketRuntime, spec: Request<T>) {
  const url = 'https://api.wallex.ir' + spec.path
  const started = Date.now()
  const response = await runtime.fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  })
  if (!response.ok || response.status !== 200)
    throw new Failure(
      response.status === 429 || response.status >= 500 || response.status === 403,
      retryAfterSeconds(response.headers?.get('retry-after')),
    )
  if ('url' in response && response.url && response.url !== url) throw new Failure()
  const cap = spec.path === '/hector/web/v1/markets' ? 1_500_000 : 128_000
  if (Number(response.headers?.get('content-length')) > cap) throw new Failure()
  const text = await response.text()
  const fetchedAt = Date.now()
  if (fetchedAt - started > timeoutMs) throw new Failure(true)
  if (text.length > cap) throw new Failure()
  try {
    return { data: spec.parse(JSON.parse(text), fetchedAt), fetchedAt }
  } catch {
    throw new Failure()
  }
}

async function reserve(cache: Cache) {
  for (let index = 0; index < slots; index++) {
    const slot = prefix + 'slot:' + index
    if (await cache.add(slot, 1, { ttl: lease })) return slot
  }
  return null
}

async function refresh<T>(runtime: MarketRuntime, spec: Request<T>): Promise<Read<T> | null> {
  const { cache } = runtime
  const key = prefix + spec.key
  const cached = (await cache.get(key)) as Entry<T> | null
  const started = Date.now()
  const age = cached ? started - cached.fetchedAt : Infinity
  if (cached && age >= 0 && age < spec.ttl * 1000) return { ...cached, stale: false }
  const fallback = cached && age >= 0 && age < retention * 1000 ? { ...cached, stale: true } : null
  const lock = key + ':lock'
  const breaker = prefix + 'pause'
  if (
    (await cache.get(breaker)) ||
    (await cache.get(key + ':pause')) ||
    !(await cache.add(lock, 1, { ttl: lease }))
  )
    return fallback
  let slot: string | null = null
  try {
    slot = await reserve(cache)
    if (!slot || (await cache.incr(prefix + 'calls', 1, { ttl: 60 })) > perMinute) return fallback
    let entry
    try {
      entry = await request(runtime, spec)
    } catch (error) {
      const reason = error instanceof Failure ? error : new Failure(true)
      const pause = reason.shared ? breaker : key + ':pause'
      const failures = await cache.incr(pause + ':count', 1, { ttl: 300 })
      const delay = Math.max(
        reason.retryAfter,
        2 ** Math.min(failures, 7) + Math.floor(Math.random() * 4),
      )
      await cache.set(pause, 1, { ttl: delay })
      return fallback
    }
    // All persisted values consist of bounded ASCII fields and numbers.
    if (JSON.stringify(entry).length > 63_000) return fallback
    await cache.set(key, entry, { ttl: retention })
    return { ...entry, stale: false }
  } finally {
    // Avoid deleting a new owner's lease after a slow provider request.
    if (Date.now() - started < (lease - 1) * 1000) {
      if (slot) await cache.delete(slot)
      await cache.delete(lock)
    }
  }
}

export function read<T>(runtime: MarketRuntime, spec: Request<T>): Promise<Read<T> | null> {
  const { cache } = runtime
  let active = inflight.get(cache)
  if (!active) {
    active = new Map()
    inflight.set(cache, active)
  }
  const pending = active.get(spec.key)
  if (pending) return pending as Promise<Read<T> | null>
  const result = refresh(runtime, spec)
    .catch(() => null)
    .finally(() => active.delete(spec.key))
  active.set(spec.key, result)
  return result
}
