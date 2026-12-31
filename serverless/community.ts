import type { ChatMessage, Intelligence, Notice, Notifications, Preferences } from '../shared/core'
import type { Order, Portfolio } from '../shared/engine'
import { validatePreferences } from '../worker/auth'
import { dailyLimit, calculate, parseQuestion, type IntelligenceContext } from './ai/question'
import { eligible } from './gemma'
import { availability, explain } from './ai/gateway'
import { ApiError, fields, invalid } from '../worker/http'
import { publicHub, validateReward, type CreditEntry } from '../worker/rewards'

interface Exchange extends Pick<ChatMessage, 'insight' | 'explanation' | 'inference'> {
  source?: 'ai'
  model?: 'gemma' | 'huggingface'
  useGemma?: boolean
  optIn?: boolean
  calculated?: boolean
  requestId: string
  question: string
  answer: string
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
        body: 'Explore Wallex reference prices with virtual funds. Paper orders create no real assets.',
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
      order.currency === 'USDT'
        ? 'Paper order of ' +
          order.total.toFixed(2) +
          ' USDT including a simulated ' +
          order.fee.toFixed(2) +
          ' USDT fee.'
        : 'Demo order of $' +
          order.total.toFixed(2) +
          ', including a $' +
          order.fee.toFixed(2) +
          ' fee.',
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
export async function workspace(
  state: Community,
  day: number,
  context?: IntelligenceContext,
): Promise<Intelligence> {
  const status = await availability(context)
  const left = context?.prepareGemma ? modelRemaining(state, day) : 0
  return {
    mode: left > 0 ? 'ai' : context ? 'calculated' : 'rules',
    ...(context?.prepareGemma && { gemmaRemaining: left }),
    externalAvailable: status === 'Optional AI',
    status: context
      ? 'Calculated analytics · ' +
        (context.prepareGemma ? (left > 0 ? 'Gemma 4 available' : 'Gemma limit reached') : status)
      : 'Rule-based lessons · AI offline',
    dailyLimit,
    remaining: remaining(state, day),
    deepDive: unlocked(state),
    conversations: state.threads.map(({ id, symbol, title, exchanges }) => ({
      id,
      symbol,
      title,
      messages: exchanges.flatMap(
        ({
          question,
          answer,
          createdAt,
          calculated,
          insight,
          explanation,
          inference,
          source,
          model,
        }) => [
          { role: 'user', source: 'user', text: question, createdAt },
          {
            role: 'assistant',
            model,
            source: explanation || source === 'ai' ? 'ai' : calculated ? 'calculated' : 'rules',
            text: answer,
            createdAt,
            insight,
            explanation,
            inference,
          },
        ],
      ),
    })),
  }
}

async function ask(
  state: Community,
  body: Record<string, unknown>,
  now: number,
  day: number,
  portfolio: () => Promise<Portfolio>,
  context?: IntelligenceContext,
) {
  const { useGemma, ...input } = body
  if (useGemma !== undefined && typeof useGemma !== 'boolean') invalid()
  const { requestId, conversationId, symbol, question, optIn } = parseQuestion(input)
  if (useGemma && optIn) invalid('Select one provider.')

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
      prior.exchanges.some(
        (entry) =>
          entry.requestId === requestId &&
          entry.question === question &&
          Boolean(entry.optIn) === optIn &&
          Boolean(entry.useGemma) === Boolean(useGemma),
      )
    ) {
      return workspace(state, day, context)
    }
    throw new ApiError(409, 'DUPLICATE', 'Request already used. Refresh your history.')
  }
  const current = state.threads.find((t) => t.id === conversationId && t.symbol === symbol)
  if (conversationId && !current)
    throw new ApiError(404, 'NOT_FOUND', 'Open a conversation for this asset.')
  if (remaining(state, day) <= 0)
    throw new ApiError(429, 'DAILY_LIMIT', 'Your question limit resets at midnight UTC.')

  const { answer, insight, request } = await calculate(
    question,
    symbol,
    current?.exchanges.at(-1)?.question,
    unlocked(state),
    now,
    portfolio,
    context?.markets,
  )
  const external =
    optIn && request && context
      ? await explain(context, requestId, request, Date.now())
      : { inference: 'disabled' as const }

  const reserve =
    !!context?.prepareGemma &&
    !!request &&
    useGemma === true &&
    modelRemaining(state, day) > 0 &&
    eligible(request.topic, question)
  if (reserve)
    context.prepareGemma?.({
      requestId,
      question,
      symbol,
      subject: request.topic,
      facts: request.observation,
    })
  const thread: Thread = current ?? {
    id: requestId,
    title: question.slice(0, 70),
    symbol,
    exchanges: [],
  }
  thread.exchanges = [
    ...thread.exchanges,
    {
      requestId,
      question,
      answer,
      createdAt: now,
      optIn,
      useGemma: useGemma === true,
      calculated: !!context,
      insight,
      ...external,
      ...(reserve
        ? { model: 'gemma' as const, inference: 'busy' as const }
        : optIn
          ? { model: 'huggingface' as const }
          : {}),
    },
  ].slice(-6)
  state.threads = [thread, ...state.threads.filter((t) => t.id !== thread.id)].slice(0, 10)
  // Only UUIDs and UTC days survive a clear-history request.
  state.receipts = state.receipts.filter((receipt) => receipt.day >= day - 1 && receipt.day <= day)
  state.receipts.push({ day, requestId, ...(reserve && { gemma: true as const }) })
  return workspace(state, day, context)
}

export async function community(
  state: Community,
  method: string,
  path: string,
  body: Record<string, unknown>,
  now: number,
  portfolio: () => Promise<Portfolio>,
  context?: IntelligenceContext,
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
      return workspace(state, day, context)
    case 'POST /api/ai':
      return ask(state, body, now, day, portfolio, context)
    case 'DELETE /api/ai':
      fields(body)
      state.threads = []
      return workspace(state, day, context)
    default:
      throw new ApiError(404, 'NOT_FOUND', 'Route not found.')
  }
}
