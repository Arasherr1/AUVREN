import { ApiError, checkOrigin, fields, guardBurst, guardWrite, json, readBody, type Env } from './http'
import { account, authCookie, login, preferences, readSession, requestMode } from './auth'
import { hub, notifications, reward } from './rewards'
import { intelligence } from './intelligence'
import { engine } from './engine'

async function handle(request: Request, env: Env) {
  const url = new URL(request.url)
  const path = url.pathname
  const { method } = request
  const route = method + ' ' + path
  const db = env.DB
  const ip = request.headers.get('CF-Connecting-IP') || 'local'
  guardBurst(ip)
  checkOrigin(request, url)
  if (route === 'GET /api/health') return json({ data: { ok: true } })
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method))
    throw new ApiError(405, 'METHOD', 'Unsupported method.')
  if (
    url.search &&
    !(
      method === 'GET' &&
      (path.startsWith('/api/markets/') || path === '/api/orders' || path === '/api/portfolio')
    )
  ) {
    throw new ApiError(400, 'INVALID_QUERY', 'Unexpected query parameters.')
  }
  const body = await readBody(request)
  if (route === 'POST /api/auth/demo' || route === 'POST /api/auth/telegram') {
    await guardWrite(db, 'auth:' + ip, 25)
    const { data, cookie } = await login(
      db,
      request,
      path.endsWith('/demo') ? 'demo' : 'telegram',
      body,
      env.BOT_TOKEN,
    )
    return json({ data }, 200, cookie)
  }
  const mode = requestMode(request)
  const session = await readSession(request, db, mode)
  if (!session) throw new ApiError(401, 'SESSION_REQUIRED', 'Sign in again to continue.')
  // The session alone authenticates. The expected account is a safety
  // precondition for stale tabs when a browser switches Telegram accounts.
  if (request.headers.get('X-Auvren-Account') !== session.userId)
    throw new ApiError(401, 'ACCOUNT_CHANGED', 'Your active account changed. Reopen AUVREN.')
  const user = session.userId
  if (method !== 'GET') await guardWrite(db, 'user:' + user, 50)
  if (route === 'POST /api/logout' || route === 'DELETE /api/me') {
    fields(body)
    if (mode === 'demo' || method === 'DELETE')
      await db.prepare('DELETE FROM users WHERE id=?').bind(user).run()
    else await db.prepare('DELETE FROM sessions WHERE digest=?').bind(session.digest).run()
    return json({ data: { ok: true } }, 200, authCookie(mode))
  }
  async function execute() {
    switch (route) {
      case 'GET /api/me':
        return account(db, session!)
      case 'GET /api/preferences':
        return preferences(db, user)
      case 'PUT /api/preferences':
        return preferences(db, user, body)
      case 'GET /api/notifications':
        return notifications(db, user)
      case 'POST /api/notifications/read':
        return notifications(db, user, body)
      case 'GET /api/auv':
        return hub(db, user)
      case 'POST /api/auv/claim':
        return reward(db, user, body, false)
      case 'POST /api/auv/redeem':
        return reward(db, user, body, true)
      default:
        if (path === '/api/ai')
          return intelligence(mode === 'telegram' ? env : { DB: db }, user, method, body)
        return engine(db, user, method, path, body, url.searchParams)
    }
  }
  return json({ data: await execute() })
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env)
    } catch (error) {
      if (error instanceof ApiError) {
        return json({ error: { code: error.code, message: error.message } }, error.status)
      }
      // Do not log raw exceptions. D1, Telegram and AI errors can contain
      // usernames, tokens, user-supplied questions and SQL parameters.
      return json(
        {
          error: { code: 'UNAVAILABLE', message: 'Service temporarily unavailable. Try again shortly.' },
        },
        503,
      )
    }
  },
} satisfies ExportedHandler<Env>
