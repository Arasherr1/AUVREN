import type { Credit, Hub, Lesson, Notice, Notifications } from '../shared/core'
import { ApiError, fields, invalid } from './http'

type Activity = Omit<Lesson, 'claimed'> & { correct: number }
const activities: Activity[] = [
  {
    id: 'practice',
    title: 'Paper trading basics',
    reward: 10,
    text: 'Practice orders use simulated cash and market prices. AUV is an internal learning credit. It cannot be transferred, exchanged or withdrawn.',
    question: 'What happens when a demo order fills?',
    choices: ['A real exchange places an order', 'Only the practice ledger changes', 'AUV becomes cash'],
    correct: 1,
  },
  {
    id: 'diversification',
    title: 'Diversification',
    reward: 5,
    text: 'Concentrating in one asset exposes a portfolio to its individual risks. Spreading exposure across assets that move differently can reduce that risk, but can never remove every source of loss.',
    question: 'Which risk can diversification help reduce?',
    choices: ['Risk from a single company', 'Every possible loss', 'All market risk'],
    correct: 0,
  },
  {
    id: 'volatility',
    title: 'Reading volatility',
    reward: 15,
    text: 'Volatility describes the size and variability of price moves. A volatile market may move sharply in either direction, even when its daily return is near zero.',
    question: 'What can high volatility tell you?',
    choices: ['Prices will rise', 'Prices will fall', 'Large swings are possible'],
    correct: 2,
  },
]
const deepDiveCost = 15

export async function hub(db: D1Database, user: string): Promise<Hub> {
  const { results } = await db
    .prepare(
      `
    SELECT id,item,title,amount,created_at*1000 createdAt
    FROM auv_ledger WHERE user_id=? ORDER BY id DESC LIMIT 4
  `,
    )
    .bind(user)
    .all<Credit & { item: string }>()
  return publicHub(results)
}

export type CreditEntry = Credit & { item: string }

export function publicHub(results: CreditEntry[]): Hub {
  const claimed = new Set(results.map((row) => row.item))
  return {
    balance: results.reduce((sum, row) => sum + row.amount, 0),
    lessons: activities.map(({ id, title, text, question, choices, reward }) => ({
      id,
      title,
      text,
      question,
      choices: [...choices],
      reward,
      claimed: claimed.has(id),
    })),
    history: results.map(({ id, title, amount, createdAt }) => ({ id, title, amount, createdAt })),
    deepDive: claimed.has('deep-dive'),
    deepDiveCost,
  }
}

export async function reward(
  db: D1Database,
  user: string,
  body: Record<string, unknown>,
  redeem: boolean,
) {
  const { item, title, amount } = validateReward(body, redeem)
  // The conditional insert, uniqueness constraint, spend guard and optional
  // notification are a single D1 operation even for simultaneous redemptions.
  const receipt = await db
    .prepare(
      `
    INSERT INTO auv_ledger(user_id,item,title,amount) SELECT ?,?,?,?
    WHERE NOT EXISTS (SELECT 1 FROM auv_ledger WHERE user_id=? AND item=?)
    AND (SELECT coalesce(sum(amount),0) FROM auv_ledger WHERE user_id=?) + ? >= 0
    RETURNING id
  `,
    )
    .bind(user, item, title, amount, user, item, user, amount)
    .first()
  const state = await hub(db, user)
  if (!receipt) {
    if (redeem && !state.deepDive)
      throw new ApiError(409, 'INSUFFICIENT_AUV', 'Complete more lessons to earn 15 AUV.')
    throw new ApiError(
      409,
      'ALREADY_CLAIMED',
      redeem ? 'Deep dive is already unlocked.' : 'You already earned this reward.',
    )
  }
  return state
}

export async function notifications(
  db: D1Database,
  user: string,
  body?: Record<string, unknown>,
): Promise<Notifications> {
  if (body) {
    fields(body, 'id')
    if (body.id === undefined) {
      await db
        .prepare('UPDATE notifications SET read_at=unixepoch() WHERE user_id=? AND read_at IS NULL')
        .bind(user)
        .run()
    } else {
      if (typeof body.id !== 'number' || !Number.isSafeInteger(body.id) || body.id < 1) invalid()
      const result = await db
        .prepare(
          'UPDATE notifications SET read_at=coalesce(read_at,unixepoch()) WHERE user_id=? AND id=? RETURNING id',
        )
        .bind(user, body.id)
        .first()
      if (!result) throw new ApiError(404, 'NOT_FOUND', 'Notification not found.')
    }
  }
  const rows = await db
    .prepare(
      `
    SELECT id,kind,title,body,created_at * 1000 createdAt,read_at IS NOT NULL read,
      (SELECT count(*) FROM notifications WHERE user_id=? AND read_at IS NULL) unread
    FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50
  `,
    )
    .bind(user, user)
    .all<Notice & { unread: number }>()
  return {
    unread: rows.results[0]?.unread ?? 0,
    items: rows.results.map(({ id, kind, title, body, createdAt, read }) => ({
      id,
      kind,
      title,
      body,
      createdAt,
      read: !!read,
    })),
  }
}

export function validateReward(body: Record<string, unknown>, redeem: boolean) {
  let item = 'deep-dive',
    title = 'Deep dive',
    amount = -deepDiveCost
  if (redeem) {
    fields(body, 'item')
    if (body.item !== item) invalid()
  } else {
    fields(body, 'lessonId', 'answer')
    const lesson = activities.find((row) => row.id === body.lessonId)
    if (
      !lesson ||
      typeof body.answer !== 'number' ||
      !Number.isInteger(body.answer) ||
      body.answer < 0 ||
      body.answer >= lesson.choices.length
    )
      invalid()
    if (lesson.correct !== body.answer)
      throw new ApiError(422, 'TRY_AGAIN', 'Review the lesson and try again.')
    item = lesson.id
    title = lesson.title
    amount = lesson.reward
  }
  return { item, title, amount }
}
