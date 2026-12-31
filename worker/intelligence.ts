import type { Conversation, Intelligence } from '../shared/core'
import { getPortfolio } from './engine'
import { getAsset } from './market'
import { topic, explanation, deepDive, inference } from './education'
import { ApiError, digest, epoch, fields, invalid, type Env } from './http'

const dailyLimit = 40
const modelLimit = 10
const globalLimit = 500
const dayKey = () => Math.floor(epoch() / 86400)
const enabled = (env: Env) => env.ENABLE_AI === 'verified-free' && !!env.AI

interface Usage {
  asked: number
  generated: number
  used: number
  disabled: number
  unlocked: number
}
interface Exchange {
  id: string
  title: string
  symbol: string
  question: string
  answer: string
  source: 'rules' | 'ai'
  createdAt: number
}

async function workspace(env: Env, user: string): Promise<Intelligence> {
  const db = env.DB,
    day = dayKey()
  const [usage, history] = await db.batch<Usage & Exchange>([
    db
      .prepare(
        `
      SELECT count(*) asked,coalesce(sum(inference),0) generated,
        coalesce((SELECT used FROM ai_budget WHERE day=?1),0) used,
        coalesce((SELECT disabled FROM ai_budget WHERE day=?1),0) disabled,
        EXISTS(SELECT 1 FROM auv_ledger WHERE user_id=?2 AND item='deep-dive') unlocked
      FROM ai_requests WHERE user_id=?2 AND day=?1
    `,
      )
      .bind(day, user),
    db
      .prepare(
        `
      SELECT c.id,c.title,c.symbol,m.question,m.answer,m.source,m.created_at createdAt
      FROM ai_conversations c JOIN ai_messages m ON m.user_id=c.user_id AND m.conversation_id=c.id
      WHERE c.user_id=? ORDER BY c.updated_at DESC,c.rowid DESC,m.id ASC LIMIT 60
    `,
      )
      .bind(user),
  ])
  const conversations = new Map<string, Conversation>()
  for (const { id, title, symbol, question, answer, source, createdAt } of history.results) {
    if (!conversations.has(id)) conversations.set(id, { id, title, symbol, messages: [] })
    conversations
      .get(id)!
      .messages.push(
        { role: 'user', source: 'user', text: question, createdAt },
        { role: 'assistant', source, text: answer, createdAt },
      )
  }
  const { asked, generated, used, disabled, unlocked } = usage.results[0]
  const remaining = Math.max(0, dailyLimit - asked)
  const available = Math.min(modelLimit - generated, globalLimit - used, remaining)
  const online = enabled(env) && !disabled
  const active = online && available > 0
  return {
    mode: active ? 'ai' : 'rules',
    deepDive: !!unlocked,
    dailyLimit,
    remaining,
    status: active
      ? 'Workers AI · ' + available + ' model replies left'
      : online
        ? 'AI quota used · Rule-based lessons'
        : 'Rule-based lessons · AI offline',
    conversations: Array.from(conversations.values()),
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function ask(env: Env, user: string, body: Record<string, unknown>) {
  fields(body, 'symbol', 'conversationId', 'requestId', 'question')
  const { symbol, conversationId, requestId } = body
  const question = typeof body.question === 'string' && body.question.trim()
  if (
    !question ||
    question.length > 500 ||
    /[\r\n]/.test(question) ||
    typeof symbol !== 'string' ||
    typeof requestId !== 'string' ||
    !uuid.test(requestId) ||
    (conversationId !== undefined && (typeof conversationId !== 'string' || !uuid.test(conversationId)))
  )
    invalid()
  const now = Date.now(),
    db = env.DB,
    day = dayKey()
  const asset = getAsset(symbol, now)
  if (!asset) invalid('Select a listed market.')
  const state = await workspace(env, user)
  const thread = state.conversations.find((c) => c.id === conversationId && c.symbol === symbol)
  if (conversationId && !thread)
    throw new ApiError(404, 'NOT_FOUND', 'Open a conversation for this asset.')
  const id = thread?.id ?? crypto.randomUUID()
  const subject = topic(question, thread?.messages.at(-2)?.text)
  const fingerprint = await digest(JSON.stringify([requestId, symbol, question, conversationId]))
  // One atomic write decides whether inference is allowed and charges the
  // global counter in a trigger. No race between checking and reserving.
  const reserved = await db
    .prepare(
      `
    INSERT INTO ai_requests(user_id,request_id,fingerprint,day,inference)
      SELECT ?1,?2,?3,?4,CASE WHEN ?5 AND coalesce(sum(inference),0) < ?6
        AND NOT EXISTS(SELECT 1 FROM ai_budget WHERE day=?4 AND (disabled=1 OR used>=?7))
        THEN 1 ELSE 0 END
      FROM ai_requests WHERE user_id=?1 AND day=?4 HAVING count(*) < ?8
      ON CONFLICT(user_id,request_id) DO NOTHING RETURNING inference
  `,
    )
    .bind(
      user,
      requestId,
      fingerprint,
      day,
      Number(enabled(env) && subject !== 'limitations'),
      modelLimit,
      globalLimit,
      dailyLimit,
    )
    .first<{ inference: number }>()
  if (!reserved) {
    const prior = await db
      .prepare('SELECT fingerprint,complete FROM ai_requests WHERE user_id=? AND request_id=?')
      .bind(user, requestId)
      .first<{ fingerprint: string; complete: number }>()
    if (!prior) throw new ApiError(429, 'DAILY_LIMIT', 'Your question limit resets at midnight UTC.')
    if (prior.fingerprint !== fingerprint || !prior.complete) {
      throw new ApiError(409, 'DUPLICATE', 'Request in progress or already used. Refresh your history.')
    }
    return workspace(env, user)
  }
  const portfolio = subject === 'portfolio' ? await getPortfolio(db, user) : undefined
  const facts = explanation(subject, asset, portfolio)
  let modelAnswer: string | null = null
  if (reserved.inference && env.AI) {
    try {
      modelAnswer = await inference(env.AI, facts)
    } catch {
      // Exhaustion, provider errors and timeouts fail closed for this UTC day.
      await db.prepare('UPDATE ai_budget SET disabled=1 WHERE day=?').bind(day).run()
    }
  }
  const answer = (modelAnswer ?? facts) + (state.deepDive ? deepDive(asset, now) : '')
  const time = Date.now()
  await db.batch([
    thread
      ? db
          .prepare('UPDATE ai_conversations SET updated_at=? WHERE user_id=? AND id=?')
          .bind(time, user, id)
      : db
          .prepare(
            `
          INSERT INTO ai_conversations(user_id,id,title,symbol,updated_at)
          SELECT user_id,?,?,?,? FROM ai_requests WHERE user_id=? AND request_id=? AND fingerprint=?
        `,
          )
          .bind(id, question.slice(0, 70), symbol, time, user, requestId, fingerprint),
    db
      .prepare(
        `
      INSERT INTO ai_messages(user_id,conversation_id,question,answer,source,created_at)
      SELECT user_id,id,?,?,?,? FROM ai_conversations WHERE user_id=? AND id=?
    `,
      )
      .bind(question, answer, modelAnswer ? 'ai' : 'rules', time, user, id),
    db
      .prepare('UPDATE ai_requests SET complete=1 WHERE user_id=? AND request_id=?')
      .bind(user, requestId),
    db
      .prepare(
        `DELETE FROM ai_messages WHERE id IN
      (SELECT id FROM ai_messages WHERE user_id=? AND conversation_id=? ORDER BY id DESC LIMIT 1 OFFSET 6)
    `,
      )
      .bind(user, id),
    db
      .prepare(
        `DELETE FROM ai_conversations WHERE rowid IN
      (SELECT rowid FROM ai_conversations WHERE user_id=? ORDER BY updated_at DESC,rowid DESC LIMIT 1 OFFSET 10)
    `,
      )
      .bind(user),
    db
      .prepare(
        'DELETE FROM ai_requests WHERE rowid IN (SELECT rowid FROM ai_requests WHERE day<? LIMIT 8)',
      )
      .bind(day - 1),
  ])
  return workspace(env, user)
}

export async function intelligence(
  env: Env,
  user: string,
  method: string,
  body: Record<string, unknown>,
) {
  if (method === 'POST') return ask(env, user, body)
  if (method === 'DELETE') {
    fields(body)
    // Keep quota receipts but erase their fingerprints. A response already in
    // flight must not restore a deleted conversation after the user clears it.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ai_conversations WHERE user_id=?').bind(user),
      env.DB.prepare("UPDATE ai_requests SET fingerprint='' WHERE user_id=? AND fingerprint!=''").bind(
        user,
      ),
    ])
  } else if (method !== 'GET') invalid()
  return workspace(env, user)
}
