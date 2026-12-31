import type { InferenceState } from '../../shared/core'
import type { Database } from '../store'

export const subjects = [
  'trend',
  'momentum',
  'rsi',
  'macd',
  'volatility',
  'drawdown',
  'concentration',
  'average',
  'correlation',
  'volume',
  'range',
  'risk',
  'bands',
  'atr',
  'return',
] as const

export type Subject = (typeof subjects)[number]
export interface AIRequest {
  topic: Subject
  observation: 'rising' | 'falling' | 'mixed' | 'flat' | 'unknown'
}
export interface AIResponse {
  inference: InferenceState
  explanation?: string
}

interface Limit {
  // Measured upper bound, including provider overhead. No production defaults.
  secondsPerCall: number
  dailySeconds: number
  perAccountSeconds: number
}

export interface SpaceConfig extends Limit {
  authorized: true
  bearer: string
  spaceKey: string
  // Only a server transport that enforces the deadline, size limit and
  // no-redirect policy BEFORE buffering the response may be wired here.
  send: (
    url: string,
    options: {
      method: 'POST' | 'GET'
      headers: Record<string, string>
      body?: string
      timeoutMs: number
      maxBytes: number
      redirect: 'error'
    },
  ) => Promise<{ status: number; body: string }>
}

export interface AIProvider {
  getAvailability(): boolean
  generate(request: AIRequest): Promise<AIResponse>
}

const endpoint = 'https://arasher-auvren-explain.hf.space/gradio_api/call/explain'
const timeoutMs = 20_000
const maxBytes = 4096
const day = 86_400_000
const validKey = (s: unknown) => typeof s === 'string' && /^[a-zA-Z0-9_-]{32,256}$/.test(s)

export function configured(c?: SpaceConfig): c is SpaceConfig {
  return (
    !!c &&
    c.authorized === true &&
    validKey(c.bearer) &&
    validKey(c.spaceKey) &&
    c.bearer !== c.spaceKey &&
    typeof c.send === 'function' &&
    [c.secondsPerCall, c.dailySeconds, c.perAccountSeconds].every(Number.isSafeInteger) &&
    c.secondsPerCall >= 12 &&
    c.secondsPerCall <= c.perAccountSeconds &&
    c.perAccountSeconds <= c.dailySeconds &&
    c.dailySeconds <= 300
  )
}

function validRequest({ topic, observation }: AIRequest) {
  return (
    subjects.includes(topic) &&
    (topic !== 'concentration' || observation === 'unknown') &&
    ['rising', 'falling', 'mixed', 'flat', 'unknown'].includes(observation)
  )
}

// Only an educational limitation can be added below the calculated facts.
// Reject new numerical, asset-specific, directional, personal or actionable claims.
export function acceptable(v: unknown): v is string {
  if (
    typeof v !== 'string' ||
    v.length < 34 ||
    v.length > 240 ||
    !/^[A-Z][A-Za-z ,'-]+\.(?: [A-Z][A-Za-z ,'-]+\.)?$/.test(v)
  )
    return false
  const words = v.toLowerCase().split(/[^a-z]+/)
  const vocabulary = new Set(
    (
      'a an the this these that it its can may could is are be and or of for to with from in on as by at while ' +
      'because when during over across than between historical past history alone recent changes changing ' +
      'different periods intervals observations samples data sample context conditions price prices volume ' +
      'movement movements returns variation volatility fluctuations momentum average averages trend trends ' +
      'signals noise signal range values patterns market markets risk risks losses swings extremes records ' +
      'indicator indicators measure measures shows describes compares smooths smooth reflect reflects summarize ' +
      'summarizes hide hides mask masks miss misses lag lags depend depends sensitive sensitivity limited ' +
      'limitation limitations noisy incomplete delayed misleading unstable uncertain short longer window windows ' +
      'time timing backward looking outliers unusual events temporary persist vary varies distort distorted ' +
      'distorts affected affect skew unexpected sudden narrow broader individual exposure ' +
      'concentration correlation assets asset portfolio performance results assumptions estimates ' +
      'and statistical relationships relationship underestimate understate underestimates understates'
    ).split(' '),
  )
  return (
    words.every((w) => !w || vocabulary.has(w)) &&
    /\b(?:can|may|could|depends?|sensitive|limited|uncertain)\b/i.test(v) &&
    /\b(?:lag|hide|mask|miss|vary|noisy|misleading|uncertain|sensitive|unstable|limited|distort|skew|incomplete|depend|depends|delayed|understate|underestimate)\b/i.test(
      v,
    )
  )
}

const failure = (inference: InferenceState): AIResponse => ({ inference })

function parseEvents(body: string): AIResponse {
  const events = body.replace(/\r\n/g, '\n').trim().split('\n\n')
  if (events.length > 16) return failure('rejected')
  for (const event of events.slice(0, -1)) {
    if (event !== 'event: heartbeat\ndata: null') return failure('rejected')
  }
  const last = events[events.length - 1]
  if (last.startsWith('event: error\n')) return failure('unavailable')
  const data = /^event: complete\ndata: (.+)$/.exec(last)
  if (!data) return failure('rejected')
  const list = JSON.parse(data[1])
  if (!Array.isArray(list) || list.length !== 1 || !list[0] || Array.isArray(list[0]))
    return failure('rejected')
  const [row] = list
  if (
    row.status === 'quota' ||
    row.status === 'busy' ||
    row.status === 'timeout' ||
    row.status === 'unavailable'
  )
    return failure(row.status)
  if (row.status !== 'generated' || Object.keys(row).length !== 2 || !acceptable(row.text))
    return failure('rejected')
  return { inference: 'generated', explanation: row.text }
}

export class PrivateSpace implements AIProvider {
  constructor(private readonly config: SpaceConfig) {}
  getAvailability() {
    return configured(this.config)
  }

  async generate(input: AIRequest): Promise<AIResponse> {
    if (!this.getAvailability()) return failure('disabled')
    if (!validRequest(input)) return failure('rejected')
    const { bearer, spaceKey, send } = this.config
    const started = Date.now()
    const headers = {
      Authorization: 'Bearer ' + bearer,
      'X-Auvren-Key': spaceKey,
      'Content-Type': 'application/json',
    }
    const post = JSON.stringify({ data: [{ topic: input.topic, observation: input.observation }] })
    const request = async (id?: string) => {
      const remaining = timeoutMs - (Date.now() - started)
      if (remaining < 1) return failure('timeout')
      const response = await send(id ? endpoint + '/' + id : endpoint, {
        ...(id ? { method: 'GET' } : { method: 'POST', body: post }),
        headers,
        timeoutMs: remaining,
        maxBytes,
        redirect: 'error',
      })
      if (Date.now() - started >= timeoutMs || response.status === 408 || response.status === 504)
        return failure('timeout')
      if (response.status === 429) return failure('quota')
      if (response.status === 503) return failure('busy')
      if (response.status !== 200) return failure('unavailable')
      if (typeof response.body !== 'string' || response.body.length > maxBytes)
        return failure('rejected')
      return response.body
    }
    try {
      const accepted = await request()
      if (typeof accepted !== 'string') return accepted
      const id = JSON.parse(accepted)?.event_id
      if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) return failure('rejected')
      const response = await request(id)
      return typeof response === 'string' ? parseEvents(response) : response
    } catch (e) {
      if (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError'))
        return failure('timeout')
      return failure(e instanceof SyntaxError ? 'rejected' : 'unavailable')
    }
  }
}

interface Reservation {
  db: Database
  account: string
  inference?: SpaceConfig
}

// A read-only hint for the workspace. The conditional insert below always
// rechecks availability before spending quota, even if the hint said ready.
export async function availability(ctx?: Reservation) {
  const c = ctx?.inference
  if (!ctx || !configured(c)) return 'AI offline'
  const now = Date.now()
  try {
    const result = await ctx.db.get<{ busy: number; open: number; used: number; personal: number }>(
      `SELECT EXISTS(SELECT 1 FROM auvren_inference WHERE lease>:now) AS busy,
        EXISTS(SELECT 1 FROM auvren_inference WHERE cooldown>:now) AS open,
        COALESCE(SUM(cost),0) AS used,
        COALESCE(SUM(CASE WHEN account=:account THEN cost ELSE 0 END),0) AS personal
        FROM auvren_inference WHERE stamp>=:since`,
      { ':account': ctx.account, ':now': now, ':since': now - day },
    )
    if (!result || result.open) return 'AI paused'
    if (
      result.personal + c.secondsPerCall > c.perAccountSeconds ||
      result.used + c.secondsPerCall > c.dailySeconds
    )
      return 'AI quota exhausted'
    return result.busy ? 'AI busy' : 'Optional AI'
  } catch {
    return 'AI unavailable'
  }
}

// One conditional write, independent of any account revision. The caller
// supplies an authenticated account UUID. An expired lease frees the one slot
// after a process crash, but the reservation still counts in the rolling sum.
export async function explain(
  context: Reservation,
  requestId: string,
  input: AIRequest,
  now: number,
): Promise<AIResponse> {
  const { db, account, inference: c } = context
  if (!configured(c)) return failure('disabled')
  if (!validRequest(input)) return failure('rejected')
  const id = { ':account': account, ':id': requestId }
  try {
    await db.run(
      'DELETE FROM auvren_inference WHERE rowid IN (SELECT rowid FROM auvren_inference WHERE stamp<:before ORDER BY stamp LIMIT 8)',
      { ':before': now - 2 * day },
    )
    const inserted = await db.run(
      `INSERT INTO auvren_inference(account, receipt, stamp, cost, lease, cooldown)
      SELECT :account,:id,:now,:cost,:lease,0
      WHERE NOT EXISTS (SELECT 1 FROM auvren_inference WHERE lease>:now)
      AND NOT EXISTS (SELECT 1 FROM auvren_inference WHERE cooldown>:now)
      AND (SELECT COALESCE(SUM(cost),0) FROM auvren_inference WHERE stamp>=:since)+:cost<=:global
      AND (SELECT COALESCE(SUM(cost),0) FROM auvren_inference WHERE account=:account AND stamp>=:since)+:cost<=:local
      ON CONFLICT(account,receipt) DO NOTHING`,
      {
        ...id,
        ':now': now,
        ':cost': c.secondsPerCall,
        ':lease': now + 60_000,
        ':since': now - day,
        ':global': c.dailySeconds,
        ':local': c.perAccountSeconds,
      },
    )
    if (inserted.rowsAffected !== 1) {
      const prior = await db.get<{ duplicate: number; busy: number; open: number }>(
        `SELECT EXISTS(SELECT 1 FROM auvren_inference WHERE account=:account AND receipt=:id) AS duplicate,
          EXISTS(SELECT 1 FROM auvren_inference WHERE lease>:now) AS busy,
          EXISTS(SELECT 1 FROM auvren_inference WHERE cooldown>:now) AS open`,
        { ...id, ':now': now },
      )
      return failure(prior?.duplicate || prior?.busy ? 'busy' : prior?.open ? 'unavailable' : 'quota')
    }
    const result = await new PrivateSpace(c).generate(input)
    const cooldown =
      result.inference === 'generated' ? 0 : now + (result.inference === 'quota' ? day : 120_000)
    await db.run(
      'UPDATE auvren_inference SET lease=0,cooldown=:cooldown WHERE account=:account AND receipt=:id',
      { ...id, ':cooldown': cooldown },
    )
    return result
  } catch {
    // Missing migration, failed reservation or unknown status all fail closed.
    return failure('unavailable')
  }
}
