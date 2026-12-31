import type { Ledger, LedgerEntry, TradingState } from './engine'
import type { Community } from './community'

type Params = Record<string, string | number>
export interface Database {
  get<T>(sql: string, params?: Params): Promise<T | null>
  all<T>(sql: string, params: Params): Promise<T[]>
  run(sql: string, params: Params): Promise<{ rowsAffected: number }>
}

export interface State {
  version: 1
  created: number
  issued: number
  session: string | null
  trading: TradingState
  community: Community
}

interface RecordRow {
  account: string
  revision: number
  payload: string
}
interface Snapshot extends RecordRow {
  sampledAt: number
}

// Telegram's SDK binds named parameters, including the leading colon.
// IDs are lookup keys, never proof of identity. Only the verified ctx selects an owner.
export async function uuid(db: Database) {
  const row = await db.get<{ value: string }>('SELECT lower(hex(randomblob(16))) AS value')
  if (!row || !/^[0-9a-f]{32}$/.test(row.value)) throw Error('ID unavailable')
  const s = row.value
  return [s.slice(0, 8), s.slice(8, 12), '4' + s.slice(13, 16), '8' + s.slice(17, 20), s.slice(20)].join(
    '-',
  )
}

export function load(db: Database, owner: number) {
  return db.get<RecordRow>(
    "SELECT account, revision, payload FROM auvren_records WHERE owner=:owner AND slot='@'",
    { ':owner': owner },
  )
}

export async function create(db: Database, owner: number, id: string, state: State) {
  // A deleted account can't be recreated with the old signed launch. Markers
  // are needed only for the acceptance window for a first login.
  await db.run(
    `DELETE FROM auvren_records WHERE rowid IN
    (SELECT rowid FROM auvren_records WHERE slot='!' AND stamp<:cutoff ORDER BY stamp LIMIT 8)`,
    { ':cutoff': state.created - 330_000 },
  )
  const write = await db.run(
    `INSERT INTO auvren_records(owner, slot, account, revision, stamp, payload)
       SELECT :owner, '@', :id, 0, :now, :state
       WHERE NOT EXISTS(SELECT 1 FROM auvren_records WHERE owner=:owner AND slot='!' AND stamp>=:issued)
       ON CONFLICT(owner, slot) DO NOTHING`,
    {
      ':owner': owner,
      ':id': id,
      ':now': state.created,
      ':state': JSON.stringify(state),
      ':issued': state.issued,
    },
  )
  return write.rowsAffected === 1
}

export function store(db: Database, owner: number, row: RecordRow) {
  const scope = { ':owner': owner, ':id': row.account }
  const version = { ...scope, ':rev': row.revision }
  let pending: LedgerEntry | undefined
  const ledger: Ledger = {
    account: row.account,
    id: () => uuid(db),
    append(entry) {
      if (pending) throw Error('Only one settlement per operation')
      pending = entry
    },
    async find(id) {
      const result = await db.get<RecordRow>(
        `SELECT payload FROM auvren_records
         WHERE owner=:owner AND account=:id AND slot=:slot AND revision<=:rev AND slot NOT IN ('@','!')`,
        { ...version, ':slot': id },
      )
      return result ? (JSON.parse(result.payload) as LedgerEntry) : null
    },
    async list(before, limit) {
      const rows = await db.all<RecordRow>(
        `SELECT payload FROM auvren_records WHERE owner=:owner AND account=:id
          AND slot NOT IN ('@','!') AND revision<=:rev
          AND (:before='' OR revision < (SELECT revision FROM auvren_records
            WHERE owner=:owner AND account=:id AND slot=:before))
          ORDER BY revision DESC LIMIT :n`,
        { ...version, ':before': before ?? '', ':n': Math.min(limit, 31) },
      )
      return rows.map((r) => JSON.parse(r.payload) as LedgerEntry)
    },
    async samples(start, end) {
      const rows = await db.all<Snapshot>(
        `WITH RECURSIVE slots(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM slots WHERE i<46),
         samples AS (SELECT i, :start+((:end-:start)*i)/47 AS sampledAt FROM slots)
         SELECT sampledAt, payload FROM samples JOIN auvren_records ON rowid=(
           SELECT r.rowid FROM auvren_records r WHERE r.owner=:owner AND r.account=:id
             AND r.slot NOT IN ('@','!') AND r.stamp<=sampledAt AND r.revision<=:rev
           ORDER BY r.stamp DESC,r.revision DESC LIMIT 1
         ) ORDER BY i`,
        { ...version, ':start': start, ':end': end },
      )
      return rows.map((r) => ({ ...JSON.parse(r.payload), sampledAt: r.sampledAt }) as LedgerEntry)
    },
  }
  return {
    ledger,
    appended: () => pending,
    async save(state: State) {
      const payload = JSON.stringify(state)
      if (!pending) {
        if (row.payload === payload) return true
        const write = await db.run(
          `UPDATE auvren_records SET payload=:data, revision=revision+1
           WHERE owner=:owner AND account=:id AND slot='@' AND revision=:rev`,
          { ...version, ':data': payload },
        )
        return write.rowsAffected === 1
      }
      // A single SQLite statement applies both the new account version and
      // its fill. A failed constraint rolls both back. A stale read selects no
      // rows, so dispatch must reload the actual balances and revalidate.
      const result = await db.run(
        `INSERT INTO auvren_records(owner,slot,account,revision,stamp,payload)
         SELECT owner, CASE WHEN f=0 THEN '@' ELSE :slot END, account, revision+1,
                CASE WHEN f=0 THEN stamp ELSE :time END,
                CASE WHEN f=0 THEN :data ELSE :fill END
         FROM auvren_records CROSS JOIN (SELECT 0 f UNION ALL SELECT 1)
         WHERE owner=:owner AND account=:id AND slot='@' AND revision=:rev
           AND :expires > (julianday('now') - 2440587.5) * 86400000
           AND NOT EXISTS(SELECT 1 FROM auvren_records WHERE owner=:owner AND slot=:slot)
         ON CONFLICT(owner,slot) DO UPDATE SET revision=excluded.revision, payload=excluded.payload
          WHERE excluded.slot='@'`,
        {
          ...version,
          ':slot': pending.id,
          ':time': pending.createdAt,
          ':data': payload,
          ':fill': JSON.stringify(pending),
          ':expires': pending.era === 'wallex' ? pending.commitBefore : pending.order.expiresAt,
        },
      )
      return result.rowsAffected === 2
    },
    async remove(issued: number) {
      // Write the short replay marker first. It cannot remove or authenticate
      // an account. The account and all its immutable journal entries are
      // removed together, guarded by the current generation and revision.
      await db.run(
        `INSERT INTO auvren_records(owner,slot,account,revision,stamp,payload)
           VALUES(:owner,'!','',0,:issued,'')
           ON CONFLICT(owner,slot) DO UPDATE SET stamp=max(stamp,excluded.stamp)`,
        { ':owner': owner, ':issued': issued },
      )
      const deleted = await db.run(
        `DELETE FROM auvren_records WHERE owner=:owner AND account=:id
         AND EXISTS (SELECT 1 FROM auvren_records WHERE owner=:owner AND account=:id
            AND slot='@' AND revision=:rev)`,
        version,
      )
      return deleted.rowsAffected > 0
    },
  }
}
