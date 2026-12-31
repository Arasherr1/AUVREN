import type { Intelligence, Notice, Notifications, Preferences } from '../shared/core'
import type { Order, Portfolio } from '../shared/engine'
import { validatePreferences } from '../worker/auth'
import { dailyLimit, deepDive, explanation, parseQuestion, topic } from '../worker/education'
import { ApiError, fields, invalid } from '../worker/http'
import { eligible, type Lesson } from './gemma'
import { getAsset } from '../worker/market'
import { publicHub, validateReward, type CreditEntry } from '../worker/rewards'

interface Exchange {
  requestId: string
  question: string
  answer: string
  source?: 'ai'
  createdAt: number
}

interface Thread {
  id: string
  symbol: string
  title: string
  exchanges: Exchange[]
}

// Part of the same per-user document as the trading ledger. The caller commits
// each mutation through compare-and-swap and retries against the latest state.
export interface Community {
  preferences: Preferences
  ledger: CreditEntry[]
  notices: (Notice & { orderId?: string })[]
  threads: Thread[]
  receipts: { day: number; requestId: string; gemma?: true }[]
}

export function initialCommunity(now: number): Community {
  return {
    preferences: { language: 'en-US', haptics: true, tradeAlerts: true, rewardAlerts: true },
    ledger: [],
    notices: [
      {
        id: 1,
        createdAt: now,
        kind: 'system',
        title: 'Welcome to AUVREN',
        body: 'Explore the markets with simulated funds. All prices and orders are for practice.',
        read: false,
      },
    ],
    threads: [],
    receipts: [],
  }
}

export function unread(state: Community): number {
  return state.notices.filter((notice) => !notice.read).length
}

export function balance(state: Community): number {
  return state.ledger.reduce((sum, entry) => sum + entry.amount, 0)
}

function notify(state: Community, event: Omit<Community['notices'][number], 'id' | 'read'>) {
  const id = (state.notices[0]?.id ?? 0) + 1
  state.notices.unshift({ ...event, id, read: false })
  state.notices.splice(50)
}

export function tradeNotice(state: Community, order: Order): void {
  if (!state.preferences.tradeAlerts || state.notices.some((n) => n.orderId === order.id)) return
  notify(state, {
    orderId: order.id,
    kind: 'trade',
    title: order.symbol + ' ' + order.side + ' filled',
    body:
      'Demo order of $' + order.total.toFixed(2) + ', including a $' + order.fee.toFixed(2) + ' fee.',
    createdAt: order.createdAt,
  })
}

function notices(state: Community, body?: Record<string, unknown>): Notifications {
  if (body) {
    fields(body, 'id')
    const { id } = body
    if (id === undefined) {
      for (const notice of state.notices) notice.read = true
    } else {
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) invalid()
      const notice = state.notices.find((item) => item.id === id)
      if (!notice) throw new ApiError(404, 'NOT_FOUND', 'Notification not found.')
      notice.read = true
    }
  }
  return {
    unread: unread(state),
    items: state.notices.map(({ id, kind, title, body, createdAt, read }) => ({
      id,
      kind,
      title,
      body,
      createdAt,
      read,
    })),
  }
}

function reward(state: Community, body: Record<string, unknown>, now: number, redeem: boolean) {
  const entry = validateReward(body, redeem)
  if (state.ledger.some((item) => entry.item === item.item)) {
    throw new ApiError(
      409,
      'ALREADY_CLAIMED',
      redeem ? 'Deep dive is already unlocked.' : 'You already earned this reward.',
    )
  }
  if (balance(state) + entry.amount < 0) {
    throw new ApiError(409, 'INSUFFICIENT_AUV', 'Complete more lessons to earn 15 AUV.')
  }
  // At most one entry for each allowlisted lesson or unlock.
  state.ledger.unshift({ ...entry, createdAt: now, id: state.ledger.length + 1 })
  if (state.preferences.rewardAlerts) {
    notify(state, {
      kind: redeem ? 'auv' : 'reward',
      title: redeem ? 'Deep dive unlocked' : 'Lesson completed',
      body: entry.title + ' · ' + (redeem ? '' : '+') + entry.amount + ' AUV',
      createdAt: now,
    })
  }
  return publicHub(state.ledger)
}

const unlocked = (state: Community) => state.ledger.some((entry) => entry.item === 'deep-dive')
const remaining = (state: Community, day: number) =>
  dailyLimit - state.receipts.filter((r) => r.day === day).length

const modelRemaining = (state: Community, day: number) =>
  Math.min(remaining(state, day), 5 - state.receipts.filter((r) => r.day === day && r.gemma).length)

export function workspace(state: Community, day: number, enabled = false): Intelligence {
  const left = enabled ? modelRemaining(state, day) : 0
  return {
    mode: left > 0 ? 'ai' : 'rules',
    ...(enabled && { gemmaRemaining: left }),
    status: !enabled
      ? 'Rule-based lessons · AI offline'
      : left > 0
        ? 'Gemma 4 available'
        : 'Gemma limit reached · Rule-based lessons',
    dailyLimit,
    remaining: remaining(state, day),
    deepDive: unlocked(state),
    conversations: state.threads.map(({ id, symbol, title, exchanges }) => ({
      id,
      symbol,
      title,
      messages: exchanges.flatMap(({ question, answer, createdAt, source }) => [
        { role: 'user', source: 'user', text: question, createdAt },
        { role: 'assistant', source: source ?? 'rules', text: answer, createdAt },
      ]),
    })),
  }
}

// Match common Persian topics before falling back to the shared classifier.
function classify(question: string, prior?: string): string {
  if (/بخر|بفروش|خرید کنم|فروش کنم|سیگنال|تضمین|پیش.?بینی|فردا|قیمت هدف/.test(question))
    return 'limitations'
  if (/پرتفو|پورتفو|سبد|دارایی|موجودی/.test(question)) return 'portfolio'
  if (/ریسک|ضرر|اهرم/.test(question)) return 'risk'
  if (/قدرت نسبی|آر اس آی/.test(question)) return 'rsi'
  if (/نوسان/.test(question)) return 'volatility'
  if (/حمایت|مقاومت|بازه/.test(question)) return 'range'
  if (/میانگین/.test(question)) return 'average'
  if (prior && /^(چرا|بیشتر|ادامه|مثال)/.test(question)) return classify(prior)
  return topic(question, prior)
}

type Prepare = (lesson: Lesson) => void

async function ask(
  state: Community,
  body: Record<string, unknown>,
  now: number,
  day: number,
  portfolio: () => Promise<Portfolio>,
  prepare?: Prepare,
) {
  const { useGemma, ...input } = body
  if (useGemma !== undefined && typeof useGemma !== 'boolean') invalid()
  const { requestId, conversationId, symbol, question } = parseQuestion(input)
  const asset = getAsset(symbol, now)
  if (!asset) invalid('Select a listed market.')

  // A thread is named by its first request UUID. IDs have meaning only inside
  // this account. Retries never create another answer or spend quota twice.
  const prior = state.threads.find(
    (t) => t.id === requestId || t.exchanges.some((e) => e.requestId === requestId),
  )
  if (prior || state.receipts.some((receipt) => receipt.requestId === requestId)) {
    if (
      prior &&
      prior.symbol === symbol &&
      conversationId === (prior.id === requestId ? undefined : prior.id) &&
      prior.exchanges.some((entry) => entry.requestId === requestId && entry.question === question)
    ) {
      return workspace(state, day, !!prepare)
    }
    throw new ApiError(409, 'DUPLICATE', 'Request already used. Refresh your history.')
  }
  const current = state.threads.find((t) => t.id === conversationId && t.symbol === symbol)
  if (conversationId && !current)
    throw new ApiError(404, 'NOT_FOUND', 'Open a conversation for this asset.')
  if (remaining(state, day) <= 0)
    throw new ApiError(429, 'DAILY_LIMIT', 'Your question limit resets at midnight UTC.')

  const subject = classify(question, current?.exchanges.at(-1)?.question)
  const facts = explanation(subject, asset, subject === 'portfolio' ? await portfolio() : undefined)
  const extra = unlocked(state) ? deepDive(asset, now) : ''
  const answer = facts + extra
  const thread: Thread = current ?? {
    id: requestId,
    title: question.slice(0, 70),
    symbol,
    exchanges: [],
  }
  thread.exchanges = [...thread.exchanges, { requestId, question, answer, createdAt: now }].slice(-6)
  state.threads = [thread, ...state.threads.filter((t) => t.id !== thread.id)].slice(0, 10)
  // Save a complete fallback and the quota receipt in one account revision.
  const reserve =
    !!prepare && useGemma === true && modelRemaining(state, day) > 0 && eligible(subject, question)
  if (reserve) prepare({ requestId, question, symbol, subject, facts, extra })
  state.receipts = state.receipts.filter((receipt) => receipt.day >= day - 1 && receipt.day <= day)
  state.receipts.push({ day, requestId, ...(reserve && { gemma: true }) })
  return workspace(state, day, !!prepare)
}

export async function community(
  state: Community,
  method: string,
  path: string,
  body: Record<string, unknown>,
  now: number,
  portfolio: () => Promise<Portfolio>,
  prepare?: Prepare,
): Promise<unknown> {
  const day = Math.floor(now / 86_400_000)
  if (method === 'GET') fields(body)
  switch (method + ' ' + path) {
    case 'GET /api/preferences':
      return { ...state.preferences }
    case 'PUT /api/preferences':
      state.preferences = validatePreferences(body)
      return { ...state.preferences }
    case 'GET /api/notifications':
      return notices(state)
    case 'POST /api/notifications/read':
      return notices(state, body)
    case 'GET /api/auv':
      return publicHub(state.ledger)
    case 'POST /api/auv/claim':
      return reward(state, body, now, false)
    case 'POST /api/auv/redeem':
      return reward(state, body, now, true)
    case 'GET /api/ai':
      return workspace(state, day, !!prepare)
    case 'POST /api/ai':
      return ask(state, body, now, day, portfolio, prepare)
    case 'DELETE /api/ai':
      fields(body)
      state.threads = []
      return workspace(state, day, !!prepare)
    default:
      throw new ApiError(404, 'NOT_FOUND', 'Route not found.')
  }
}
