import type { Account, Preferences } from '../shared/core'
import { ApiError, digest, encode, epoch, fields, invalid } from './http'

interface TelegramProfile {
  id: string
  name: string
  username: string | null
  photoUrl: string | null
  hash: string
  issuedAt: number
}

const authError = () => new ApiError(401, 'INVALID_LAUNCH', 'Reopen AUVREN from Telegram.')
const replayError = () =>
  new ApiError(401, 'LAUNCH_USED', 'This launch has already been used. Reopen AUVREN.')
const launchTTL = 300
const day = 86400
const hmac = { name: 'HMAC', hash: 'SHA-256' }

// Telegram bot verification protocol. Unlike third-party Ed25519 verification,
// the HMAC data-check string contains every field except hash, including signature.
export async function verifyTelegram(initData: string, botToken: string): Promise<TelegramProfile> {
  if (initData.length > 12000) throw authError()
  const data = new URLSearchParams(initData)
  const keys = [...data.keys()]
  if (new Set(keys).size !== keys.length || keys.some((k) => !/^[a-zA-Z0-9_]+$/.test(k)))
    throw authError()
  const hash = data.get('hash')?.toLowerCase()
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) throw authError()
  data.delete('hash')
  data.sort()
  const lines = []
  for (const [key, value] of data) {
    if (/[\r\n]/.test(value)) throw authError()
    lines.push(key + '=' + value)
  }
  const base = await crypto.subtle.importKey('raw', encode('WebAppData'), hmac, false, ['sign'])
  const secret = await crypto.subtle.sign('HMAC', base, encode(botToken))
  const key = await crypto.subtle.importKey('raw', secret, hmac, false, ['verify'])
  const signature = Uint8Array.from(hash.match(/../g)!, (byte) => parseInt(byte, 16))
  if (!(await crypto.subtle.verify('HMAC', key, signature, encode(lines.join('\n'))))) throw authError()
  const issuedAt = Number(data.get('auth_date'))
  if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0 || issuedAt > epoch() + 30) throw authError()
  let profile
  try {
    profile = JSON.parse(data.get('user') ?? '')
  } catch {
    throw authError()
  }
  if (
    !Number.isSafeInteger(profile?.id) ||
    profile.id <= 0 ||
    typeof profile.first_name !== 'string' ||
    !profile.first_name.trim() ||
    profile.is_bot
  )
    throw authError()
  const last = typeof profile.last_name === 'string' ? profile.last_name : ''
  const photo = typeof profile.photo_url === 'string' ? profile.photo_url : ''
  return {
    id: String(profile.id),
    name: [profile.first_name, last].join(' ').trim().slice(0, 160),
    username: typeof profile.username === 'string' ? profile.username.slice(0, 64) : null,
    photoUrl: /^https:\/\/(?:t\.me|[a-z0-9-]+\.telegram\.org)\//i.test(photo)
      ? photo.slice(0, 1024)
      : null,
    issuedAt,
    hash,
  }
}

type Mode = Account['mode']
interface Session {
  digest: string
  userId: string
  hash: string | null
  telegramId: string | null
  expiresAt: number
}

export function requestMode(request: Request): Mode {
  const mode = request.headers.get('X-Auvren-Mode') ?? 'demo'
  if (mode === 'demo' || mode === 'telegram') return mode
  invalid()
}

function cookieName(mode: Mode) {
  return '__Host-auvren-' + mode
}

export function authCookie(mode: Mode, value = '', ttl = 0) {
  // Telegram Web embeds the app in a cross-site iframe. Partitioning confines
  // its session to the current top-level site. Standalone demo stays first-party.
  const scope = mode === 'telegram' ? 'SameSite=None; Partitioned' : 'SameSite=Lax'
  return cookieName(mode) + '=' + value + '; Path=/; Secure; HttpOnly; ' + scope + '; Max-Age=' + ttl
}

export async function readSession(request: Request, db: D1Database, mode: Mode) {
  const prefix = cookieName(mode) + '='
  const token = request.headers
    .get('Cookie')
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length)
  if (!token || !/^[0-9a-f-]{72}$/.test(token)) return null
  return db
    .prepare(
      `
    SELECT s.digest, s.user_id userId, s.launch_hash hash, s.expires_at expiresAt, u.telegram_id telegramId
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.digest=? AND s.expires_at>unixepoch() AND (u.telegram_id IS NOT NULL)=?
  `,
    )
    .bind(await digest(token), Number(mode === 'telegram'))
    .first<Session>()
}

interface StoredPreferences {
  language: Preferences['language']
  trade_alerts: number
  reward_alerts: number
  haptics: number
}

function clientPrefs(row: StoredPreferences): Preferences {
  return {
    language: row.language,
    tradeAlerts: !!row.trade_alerts,
    rewardAlerts: !!row.reward_alerts,
    haptics: !!row.haptics,
  }
}

export function validatePreferences(body: Record<string, unknown>): Preferences {
  fields(body, 'language', 'haptics', 'tradeAlerts', 'rewardAlerts')
  const { language, haptics, tradeAlerts, rewardAlerts } = body
  if (
    (language !== 'en-US' && language !== 'en-GB') ||
    typeof haptics !== 'boolean' ||
    typeof tradeAlerts !== 'boolean' ||
    typeof rewardAlerts !== 'boolean'
  )
    invalid()
  return { language, haptics, tradeAlerts, rewardAlerts }
}

export async function preferences(
  db: D1Database,
  user: string,
  body?: Record<string, unknown>,
): Promise<Preferences> {
  const statement = () => {
    if (!body) return db.prepare('SELECT * FROM user_preferences WHERE user_id=?').bind(user)
    const { language, haptics, tradeAlerts, rewardAlerts } = validatePreferences(body)
    return db
      .prepare(
        `UPDATE user_preferences SET language=?,haptics=?,trade_alerts=?,reward_alerts=?
        WHERE user_id=? RETURNING *`,
      )
      .bind(language, Number(haptics), Number(tradeAlerts), Number(rewardAlerts), user)
  }
  const row = await statement().first<StoredPreferences>()
  if (!row) throw authError()
  return clientPrefs(row)
}

export async function account(db: D1Database, session: Session): Promise<Account> {
  const row = await db
    .prepare(
      `
    SELECT u.id,u.name,u.username,u.photo_url photoUrl,u.created_at createdAt,
      p.language,p.trade_alerts,p.reward_alerts,p.haptics,
      (SELECT count(*) FROM notifications WHERE user_id=u.id AND read_at IS NULL) unread,
      (SELECT coalesce(sum(amount),0) FROM auv_ledger WHERE user_id=u.id) auv
    FROM users u JOIN user_preferences p ON p.user_id=u.id WHERE u.id=?
  `,
    )
    .bind(session.userId)
    .first<StoredPreferences & Account>()
  if (!row) throw authError()
  return {
    id: row.id,
    mode: session.telegramId ? 'telegram' : 'demo',
    telegramId: session.telegramId,
    name: row.name,
    username: row.username,
    photoUrl: row.photoUrl,
    createdAt: row.createdAt * 1000,
    expiresAt: session.expiresAt * 1000,
    preferences: clientPrefs(row),
    unread: row.unread,
    auv: row.auv,
  }
}

export async function login(
  db: D1Database,
  request: Request,
  mode: Mode,
  body: Record<string, unknown>,
  botToken?: string,
) {
  let profile: TelegramProfile | undefined
  if (mode === 'telegram') {
    if (!botToken) throw new ApiError(503, 'BOT_UNAVAILABLE', 'Telegram sign-in is not configured.')
    fields(body, 'initData')
    if (typeof body.initData !== 'string') invalid()
    profile = await verifyTelegram(body.initData, botToken)
  } else fields(body)

  const active = await readSession(request, db, mode)
  // A page reload with the original cookie may continue its session. It cannot
  // extend expiry, mint another cookie, or access another Telegram identity.
  if (active && (!profile || (active.hash === profile.hash && active.telegramId === profile.id))) {
    return { data: await account(db, active) }
  }
  if (profile && epoch() - profile.issuedAt > launchTTL) throw authError()
  const ttl = profile ? day : 7 * day
  const id = crypto.randomUUID()
  const token = crypto.randomUUID() + crypto.randomUUID()
  const tokenDigest = await digest(token)
  const expires = epoch() + ttl
  const statements: D1PreparedStatement[] = []
  if (profile) {
    statements.push(
      db
        .prepare('INSERT INTO consumed_launches(digest,expires_at) VALUES(?,?)')
        .bind(profile.hash, profile.issuedAt + launchTTL),
      db
        .prepare(
          `
        INSERT INTO users(id,telegram_id,name,username,photo_url) VALUES(?,?,?,?,?)
        ON CONFLICT(telegram_id) DO UPDATE SET name=excluded.name,username=excluded.username,photo_url=excluded.photo_url
      `,
        )
        .bind(id, profile.id, profile.name, profile.username, profile.photoUrl),
    )
  } else {
    statements.push(db.prepare('INSERT INTO users(id) VALUES(?)').bind(id))
  }
  if (active) statements.push(db.prepare('DELETE FROM sessions WHERE digest=?').bind(active.digest))
  statements.push(
    db
      .prepare(
        `
    INSERT INTO sessions(digest,user_id,expires_at,launch_hash)
    VALUES(?,coalesce((SELECT id FROM users WHERE telegram_id=?),?),?,?) RETURNING user_id
  `,
      )
      .bind(tokenDigest, profile?.id ?? null, id, expires, profile?.hash ?? null),
  )
  const created = statements.length - 1
  // Reclaim a bounded number of expired rows on new launches. A standalone
  // profile is bound to one browser session and is inaccessible after expiry.
  statements.push(
    db.prepare(`DELETE FROM users WHERE telegram_id IS NULL AND id IN
      (SELECT user_id FROM sessions WHERE expires_at <= unixepoch() LIMIT 4)`),
    db.prepare(`DELETE FROM sessions WHERE digest IN
      (SELECT digest FROM sessions WHERE expires_at <= unixepoch() AND launch_hash IS NOT NULL LIMIT 16)`),
    db.prepare(`DELETE FROM consumed_launches WHERE digest IN
      (SELECT digest FROM consumed_launches WHERE expires_at < unixepoch() LIMIT 16)`),
    db.prepare(`DELETE FROM request_limits WHERE bucket IN
      (SELECT bucket FROM request_limits WHERE minute < unixepoch()/60 LIMIT 64)`),
  )
  let userId
  try {
    const results = await db.batch<{ user_id: string }>(statements)
    userId = results[created].results[0].user_id
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('UNIQUE constraint failed: consumed_launches.digest')
    ) {
      throw replayError()
    }
    throw error
  }
  return {
    data: await account(db, {
      userId,
      telegramId: profile?.id ?? null,
      expiresAt: expires,
      digest: tokenDigest,
      hash: profile?.hash ?? null,
    }),
    cookie: authCookie(mode, token, ttl),
  }
}
