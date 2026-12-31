import { staticDiff } from '@tgcloud/cli/src/core/static.js'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

class Stop extends Error {}
export function ensure(ok, code) {
  if (!ok) throw new Stop(code)
}

const record = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const empty = (x) => x == null || x === false || (typeof x === 'object' && !Object.keys(x).length)
const source = (s) => (typeof s === 'string' ? s.replaceAll('\r\n', '\n').trim() : null)
const names = ['lib/auvren', 'endpoints/auvren']
export const hash = (b) => createHash('sha256').update(b).digest('hex')

// Emit only locally defined diagnostics, never a provider response or stack.
export function diagnostic(err) {
  if (err instanceof Stop) return err.message
  const codes = [
    'REVISION_MISMATCH',
    'FORBIDDEN_TYPE',
    'SIZE_MISMATCH',
    'HASH_MISMATCH',
    'LENGTH_MISMATCH',
    'STATIC_NOT_PREPARED',
    'RATE_LIMITED',
    'INVALID_REQUEST',
    'LIMIT_EXCEEDED',
    'MODULE_TOO_LARGE',
    'INVALID_MODULE',
    'INVALID_CONFIG',
    'UNAUTHORIZED',
    'ECONNRESET',
    'ECONNREFUSED',
    'ENOTFOUND',
    'ETIMEDOUT',
    'UND_ERR_CONNECT_TIMEOUT',
  ]
  const code = [err?.type, err?.cause?.code, err?.code].find((c) => codes.includes(c))
  const http =
    Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? 'HTTP_' + err.status : ''
  const text = typeof err?.description === 'string' ? err.description : ''
  const issue = [
    [/header/i, 'HEADER'],
    [/module.{0,30}(large|size|limit)/i, 'MODULE_SIZE'],
    [/syntax|parse error/i, 'SYNTAX'],
    [/quota/i, 'QUOTA'],
    [/immutable/i, 'CACHE_RULE'],
    [/too large|too many/i, 'LIMIT'],
    [/import|export/i, 'MODULE_IMPORT'],
    [/manifest/i, 'MANIFEST'],
  ].find(([re]) => re.test(text))?.[1]
  const parts = [http, code, issue, err?.name === 'TimeoutError' ? 'TIMEOUT' : ''].filter(Boolean)
  return parts.join(' ') || 'CONNECTION_OR_RESPONSE'
}

export function inspect(remote, release) {
  const m = remote?.canonical_modules
  const n = remote?.revision
  const numeric = typeof n === 'string' && /^[1-9]\d*$/.test(n) ? Number(n) : n
  ensure(Number.isSafeInteger(numeric) && numeric > 0, 'REVISION_UNKNOWN')
  ensure(record(m) && source(m.schema) === source(release.schema) && source(m.schema), 'SCHEMA_MISMATCH')
  ensure(empty(remote.schedules), 'SCHEDULES_PRESENT')
  if (Object.keys(m).length === 1 && empty(remote.static)) return { revision: n }
  // Never replace an existing app, even if it has the same name.
  ensure(
    Object.keys(m).length === 3 &&
      names.every((k) => source(m[k]) && source(m[k]) === source(release.modules[k])),
    'OTHER_DEPLOYMENT',
  )
  const st = remote.static
  ensure(
    record(st?.manifest) && record(st.config) && !staticDiff(release.scan, release.config, st).changed,
    'CHECK_EXISTING_WEBSITE',
  )
  const base = 'https://' + release.app + '.tgcloud.ai'
  ensure(st.url === base || st.url === base + '/', 'URL_UNVERIFIED')
  return { revision: n, url: st.url }
}

export async function recover(api, release, confirm, progress) {
  const step = async (label, op) => {
    progress(label)
    return op()
  }
  const read = async () => inspect(await api.files(), release)
  const db = async () => {
    const response = await api.migrationStatus()
    ensure(
      record(response) && Array.isArray(response.db_changes) && response.db_changes.length === 0,
      'DATABASE_NOT_CONFIRMED',
    )
  }
  const before = await step('READ', read)
  await step('DATABASE', db)
  if (before.url) return before
  if (!confirm) return { ready: true }
  ensure(await confirm(), 'CANCELLED')
  const unchanged = async () => {
    const next = await read()
    ensure(!next.url && next.revision === before.revision, 'REVISION_CHANGED')
    await db()
  }
  await step('RECHECK', unchanged)
  const { manifest, abs } = release.scan
  const byHash = new Map(Object.entries(manifest).map(([p, info]) => [info.hash, p]))
  const prepared = await step('PREPARE', () => api.prepare(manifest, release.config))
  const bundle = prepared?.hash
  const queue = prepared?.missing ?? []
  ensure(
    typeof bundle === 'string' &&
      /^[A-Za-z0-9_-]{1,256}$/.test(bundle) &&
      Array.isArray(queue) &&
      queue.length <= byHash.size &&
      new Set(queue).size === queue.length &&
      queue.every((id) => byHash.has(id)),
    'INVALID_PREPARATION',
  )
  // Limit concurrency on mobile. If interrupted, re-run to resume missing blobs.
  let done = 0
  for (let i = 0; i < queue.length; i += 2) {
    progress('UPLOAD ' + done + '/' + queue.length)
    const results = await Promise.allSettled(
      queue.slice(i, i + 2).map(async (id) => {
        const bytes = readFileSync(abs[byHash.get(id)])
        ensure(hash(bytes) === id, 'FILE_CHANGED')
        await api.upload(id, bundle, bytes)
        done++
      }),
    )
    const err = results.find((r) => r.status === 'rejected')
    if (err) throw err.reason
  }
  await step('RECHECK', unchanged)
  const body = {
    expected_revision: before.revision,
    // The CLI's manifest includes retained modules. No schema bytes are sent.
    manifest: ['schema', ...names],
    changed_sources: Object.fromEntries(names.map((k) => [k, release.modules[k]])),
    static: { hash: bundle },
  }
  let failure
  try {
    await step('DEPLOY', () => api.deploy(body))
  } catch (err) {
    failure = err
  }
  // A dropped reply may still have committed. Never repeat the write.
  const final = await step('VERIFY', read)
  if (!final.url && failure) throw new Stop('DEPLOY ' + diagnostic(failure))
  ensure(final.url && Number(final.revision) > Number(before.revision), 'DEPLOYMENT_NOT_VERIFIED')
  return final
}
