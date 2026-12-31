import { table, integer, text, index, uniqueIndex } from 'sdk/db'

// Schema v1. One table lets a SQLite statement commit the current account
// and an immutable fill together without foreign keys or cross-call locks.
export const records = table(
  'auvren_records',
  {
    owner: integer('owner').notNull(),
    slot: text('slot').notNull(),
    account: text('account').notNull(),
    revision: integer('revision').notNull(),
    stamp: integer('stamp').notNull(),
    payload: text('payload').notNull(),
  },
  (t) => ({
    key: uniqueIndex('auvren_key').on(t.owner, t.slot),
    history: index('auvren_history').on(t.owner, t.account, t.stamp, t.revision),
    sequence: index('auvren_sequence').on(t.owner, t.account, t.revision),
    cleanup: index('auvren_cleanup').on(t.slot, t.stamp),
  }),
)

// Optional inference only. No raw prompt, answer, Telegram identifier or credential.
// This is independent of the account CAS, so failed inference also consumes budget.
export const inference = table(
  'auvren_inference',
  {
    account: text('account').notNull(),
    receipt: text('receipt').notNull(),
    stamp: integer('stamp').notNull(),
    cost: integer('cost').notNull(),
    lease: integer('lease').notNull(),
    cooldown: integer('cooldown').notNull(),
  },
  (t) => ({
    key: uniqueIndex('auvren_request').on(t.account, t.receipt),
    budget: index('auvren_budget').on(t.stamp),
    usage: index('auvren_usage').on(t.account, t.stamp),
    busy: index('auvren_busy').on(t.lease),
    breaker: index('auvren_breaker').on(t.cooldown),
  }),
)
