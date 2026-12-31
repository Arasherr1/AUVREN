import type { Account } from '../shared/core'
import { ApiError, fields, invalid } from '../worker/http'
import { balance, community, initialCommunity, tradeNotice, unread, workspace } from './community'
import { openGemma, type Lesson, type ModelRuntime } from './gemma'
import { initialTrading, trade, portfolio } from './engine'
import { create, load, store, uuid, type Database, type State } from './store'

interface Runtime extends ModelRuntime {
  db: Database
  cache: ModelRuntime['cache'] & {
    incr(key: string, by: number, options: { ttl: number }): Promise<number>
  }
}

const launchWindow = 300_000
const lifetime = 86_400_000
const expired = () => new ApiError(401, 'INVALID_LAUNCH', 'Close and reopen AUVREN from Telegram.')
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// Verified by Telegram before invoking the endpoint. No client input, raw
// launch string, cookies or legacy demo accounts are accepted as identity.
function profile(init: unknown, now: number) {
  if (!isRecord(init) || !isRecord(init.user)) throw expired()
  const { id, first_name, last_name, username, is_bot } = init.user
  const issued = Number(init.auth_date) * 1000
  if (
    typeof id !== 'number' ||
    !Number.isSafeInteger(id) ||
    id < 1 ||
    is_bot ||
    typeof first_name !== 'string' ||
    !first_name.trim() ||
    !Number.isSafeInteger(issued) ||
    issued > now + 30_000 ||
    now >= issued + lifetime
  )
    throw expired()
  return {
    owner: id,
    issued,
    name: [first_name, typeof last_name === 'string' ? last_name : ''].join(' ').trim().slice(0, 160),
    username: typeof username === 'string' ? username.slice(0, 64) : null,
  }
}

function visible(id: string, state: State, user: ReturnType<typeof profile>): Account {
  return {
    id,
    mode: 'telegram',
    name: user.name,
    username: user.username,
    telegramId: String(user.owner),
    photoUrl: null,
    createdAt: state.created,
    expiresAt: state.issued + lifetime,
    preferences: state.community.preferences,
    unread: unread(state.community),
    auv: balance(state.community),
  }
}

async function handle(runtime: Runtime, input: unknown, init: unknown) {
  const { db, cache } = runtime
  const user = profile(init, Date.now())
  const { owner, issued } = user
  if (!isRecord(input)) invalid()
  fields(input, 'method', 'path', 'body', 'account', 'session')
  const { method, path, body, account, session } = input
  if (
    typeof method !== 'string' ||
    !['GET', 'PUT', 'DELETE', 'POST'].includes(method) ||
    typeof path !== 'string' ||
    !path.startsWith('/api/') ||
    path.length > 160 ||
    !isRecord(body) ||
    JSON.stringify(body).length > 4096 ||
    typeof account !== 'string' ||
    typeof session !== 'string' ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(session)
  )
    invalid()
  const route = method + ' ' + path
  const login = route === 'POST /api/auth/telegram'
  const bucket = login ? 'auth' : method === 'GET' ? 'read' : 'write'
  const limit = login ? 25 : method === 'GET' ? 180 : 50
  const count = await cache.incr(
    'au:' + owner + ':' + bucket + ':' + Math.floor(Date.now() / 60000),
    1,
    { ttl: 90 },
  )
  if (!Number.isSafeInteger(count) || count > limit)
    throw new ApiError(429, 'RATE_LIMIT', 'Too many requests. Try again in a minute.')
  if (login && account !== '') invalid()
  if (login || method === 'GET' || route === 'POST /api/logout' || route === 'DELETE /api/me')
    fields(body)
  if (route === 'GET /api/health') return { ok: true }

  let completed: { id: string; answer?: string; ready: boolean } | undefined
  // The same signed launch can refresh only in the original tab. A newer
  // launch rotates the session and invalidates previous launches atomically.
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await load(db, owner)
    const now = Date.now()
    if (!row) {
      if (!login || now - issued > launchWindow) throw expired()
      const state: State = {
        version: 1,
        created: now,
        issued,
        session,
        trading: initialTrading(now),
        community: initialCommunity(now),
      }
      const id = await uuid(db)
      if (await create(db, owner, id, state)) return visible(id, state, user)
      if (!(await load(db, owner))) throw expired()
      continue
    }
    const state: State = JSON.parse(row.payload)
    if (state.version !== 1) throw Error('Unsupported persisted schema')
    const current = store(db, owner, row)
    if (login && issued > state.issued && now - issued <= launchWindow) {
      state.session = session
      state.issued = issued
      if (!(await current.save(state))) continue
    }
    if (state.issued !== issued || state.session !== session || (!login && row.account !== account))
      throw expired()
    if (login || route === 'GET /api/me') return visible(row.account, state, user)
    if (route === 'DELETE /api/me') {
      if (await current.remove(issued)) return { ok: true }
      continue
    }
    if (route === 'POST /api/logout') {
      state.session = null
      if (await current.save(state)) return { ok: true }
      continue
    }
    // Re-read after inference. Only the original launch can update this
    // exchange. A clear, deletion, logout or concurrent order must win.
    if (completed) {
      if (now >= issued + lifetime) throw expired()
      const { id, answer } = completed
      const entry = state.community.threads.flatMap((t) => t.exchanges).find((e) => e.requestId === id)
      if (entry && answer) {
        entry.answer = answer
        entry.source = 'ai'
        if (!(await current.save(state))) continue
      }
      const result = workspace(state.community, Math.floor(now / 86_400_000), completed.ready)
      if (!answer) result.status = 'Gemma unavailable · Used a rule-based lesson'
      return result
    }
    const model = path === '/api/ai' ? await openGemma(runtime) : undefined
    let pending: Lesson | undefined
    const data = /^\/api\/(markets|watchlist|orders|portfolio)(?:[/?]|$)/.test(path)
      ? await trade(state.trading, method, path, body, now, current.ledger)
      : await community(
          state.community,
          method,
          path,
          body,
          now,
          () => portfolio(state.trading, now, current.ledger),
          model
            ? (lesson) => {
                pending = lesson
              }
            : undefined,
        )
    const fill = current.appended()
    if (fill) tradeNotice(state.community, fill.order)
    if (method !== 'GET' && !(await current.save(state))) continue
    if (!pending || !model) return data
    // Only the winner of the first commit can issue a provider request.
    const reply = await model.generate(pending)
    completed = {
      id: pending.requestId,
      answer: reply ? reply + pending.extra : undefined,
      ready: model.ready(),
    }
    // A fresh five-attempt budget for the second write. The completed
    // branch above can only retry persistence, never generation.
    attempt = -1
  }
  throw new ApiError(409, 'BUSY', 'Account updated. Please try again.')
}

export async function dispatch(runtime: Runtime, input: unknown, init: unknown) {
  try {
    return { data: await handle(runtime, input, init) }
  } catch (error) {
    if (error instanceof ApiError) {
      const { code, status, message } = error
      return { error: { code, status, message } }
    }
    return {
      error: {
        status: 503,
        code: 'UNAVAILABLE',
        message: 'Service temporarily unavailable. Try again shortly.',
      },
    }
  }
}
