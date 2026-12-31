export interface Env {
  DB: D1Database
  BOT_TOKEN?: string
  AI?: Ai
  ENABLE_AI?: string
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}

export function invalid(message = 'Check the submitted fields.'): never {
  throw new ApiError(400, 'INVALID_INPUT', message)
}

export function fields(body: Record<string, unknown>, ...allowed: string[]) {
  if (Object.keys(body).some((key) => !allowed.includes(key))) invalid()
}

export function json(value: unknown, status = 200, cookie?: string) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  })
  if (cookie) headers.set('Set-Cookie', cookie)
  if (status === 429) headers.set('Retry-After', '60')
  return Response.json(value, { status, headers })
}

export function checkOrigin(request: Request, url: URL) {
  const site = request.headers.get('Sec-Fetch-Site')
  const origin = request.headers.get('Origin')
  const blocked = new ApiError(403, 'ORIGIN', 'Only same-origin requests are accepted.')
  if (site && site !== 'same-origin' && site !== 'none') throw blocked
  if (
    origin &&
    origin !== url.origin &&
    !(url.protocol === 'http:' && origin === 'https://' + url.host)
  ) {
    throw blocked
  }
  // This non-simple header and JSON content type force preflight, even on
  // older WebViews without Fetch Metadata. Never allow cross-origin OPTIONS.
  if (request.method !== 'GET' && request.headers.get('X-Auvren') !== '1') throw blocked
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (request.method === 'GET') return {}
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'JSON_REQUIRED', 'Send JSON data.')
  }
  const tooBig = new ApiError(413, 'BODY_LIMIT', 'Request too large.')
  const limit = 16 * 1024
  if (Number(request.headers.get('Content-Length')) > limit) throw tooBig
  const reader = request.body?.getReader()
  if (!reader) invalid()
  const buffer = new Uint8Array(limit)
  let offset = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    if (offset + value.length > limit) {
      await reader.cancel()
      throw tooBig
    }
    buffer.set(value, offset)
    offset += value.length
  }
  try {
    const result: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset)),
    )
    if (typeof result === 'object' && result && !Array.isArray(result))
      return result as Record<string, unknown>
  } catch {
    // Never include request data or parser diagnostics in errors.
  }
  invalid('Expected a JSON object.')
}

export const epoch = () => Math.floor(Date.now() / 1000)
export const encode = (text: string) => new TextEncoder().encode(text)
export async function digest(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encode(value)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

const rateError = () => new ApiError(429, 'RATE_LIMIT', 'Too many requests. Try again in a minute.')
const local = new Map<string, { minute: number; count: number }>()

// Cheap isolate-local burst guard for reads. D1 enforces mutation and auth limits
// across isolates, using trusted Cloudflare network metadata, never forwarded IPs.
export function guardBurst(ip: string) {
  const minute = Math.floor(epoch() / 60)
  const record = local.get(ip)
  if (record?.minute === minute) {
    if (++record.count > 180) throw rateError()
  } else {
    if (local.size >= 1024) local.delete(local.keys().next().value!)
    local.set(ip, { minute, count: 1 })
  }
}

export async function guardWrite(db: D1Database, key: string, limit: number) {
  const minute = Math.floor(epoch() / 60)
  const row = await db
    .prepare(
      `
    INSERT INTO request_limits(bucket, minute, requests) VALUES (?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET minute=excluded.minute,
       requests=CASE WHEN minute=excluded.minute THEN requests+1 ELSE 1 END
       WHERE minute!=excluded.minute OR requests < ?
    RETURNING requests
  `,
    )
    .bind(await digest(minute + ':' + key), minute, limit)
    .first()
  if (!row) throw rateError()
}
