import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const { diagnostic, hash, recover } = createRequire(import.meta.url)('../scripts/telegram-recovery.mjs')

const file = 'tgcloud/schema.js'
const bytes = readFileSync(file)
const id = hash(bytes)
function setup() {
  const release = {
    schema: 'same schema',
    modules: { 'lib/auvren': 'library', 'endpoints/auvren': 'endpoint' },
    app: 'app12345',
    config: { spa: true },
    scan: { abs: { site: file }, manifest: { site: { size: bytes.length, hash: id } } },
  }
  const url = 'https://app12345.tgcloud.ai/'
  const start = {
    canonical_modules: { schema: release.schema },
    revision: 1,
    static: null,
    schedules: {},
  }
  const end = {
    canonical_modules: { ...start.canonical_modules, ...release.modules },
    revision: 2,
    static: { url, config: release.config, manifest: release.scan.manifest },
  }
  const api = {
    files: vi.fn().mockResolvedValue(start),
    migrationStatus: vi.fn().mockResolvedValue({ db_changes: [] }),
    prepare: vi.fn().mockResolvedValue({ hash: 'a'.repeat(64), missing: [id] }),
    upload: vi.fn(),
    deploy: vi.fn(async () => {
      api.files.mockResolvedValue(end)
    }),
  }
  const run = (approve: null | (() => boolean) = () => true) => recover(api, release, approve, () => {})
  return { release, start, end, api, url, run }
}
describe('TG3 interrupted release', () => {
  it('retains the schema and publishes just the two intended modules and the static version', async () => {
    const { api, release, run, url } = setup()
    await expect(run()).resolves.toEqual({ revision: 2, url })
    expect(api.deploy).toHaveBeenCalledTimes(1)
    expect(api.deploy).toHaveBeenCalledWith({
      manifest: ['schema', 'lib/auvren', 'endpoints/auvren'],
      changed_sources: release.modules,
      expected_revision: 1,
      static: { hash: 'a'.repeat(64) },
    })
    expect(api.upload).toHaveBeenCalledWith(id, 'a'.repeat(64), bytes)
  })
  it('status and cancellation have no side effects', async () => {
    const { api, run } = setup()
    await expect(run(null)).resolves.toEqual({ ready: true })
    await expect(run(() => false)).rejects.toThrow('CANCELLED')
    expect(api.prepare).not.toHaveBeenCalled()
    expect(api.deploy).not.toHaveBeenCalled()
  })
  it.each([
    { revision: 0 },
    { revision: null },
    { canonical_modules: { schema: 'different' } },
    { canonical_modules: { schema: 'same schema', other: 'source' } },
    { static: { hash: 'existing' } },
    { schedules: { other: {} } },
  ])('blocks incompatible state %j', async (change) => {
    const { api, start, run } = setup()
    api.files.mockResolvedValue({ ...start, ...change })
    await expect(run()).rejects.toThrow()
    expect(api.prepare).not.toHaveBeenCalled()
    expect(api.deploy).not.toHaveBeenCalled()
  })
  it.each([{}, { db_changes: [{ kind: 'create_table' }] }, { db_changes: null }])(
    'never changes the database %j',
    async (state) => {
      const { api, run } = setup()
      api.migrationStatus.mockResolvedValue(state)
      await expect(run()).rejects.toThrow('DATABASE_NOT_CONFIRMED')
      expect(api.prepare).not.toHaveBeenCalled()
    },
  )
  it('rechecks the revision after transfer', async () => {
    const { api, start, run } = setup()
    api.upload.mockImplementation(() => api.files.mockResolvedValue({ ...start, revision: 2 }))
    await expect(run()).rejects.toThrow('REVISION_CHANGED')
    expect(api.deploy).not.toHaveBeenCalled()
  })
  it('recognizes a lost deploy response without a second write', async () => {
    const { api, end, run, url } = setup()
    api.deploy.mockImplementation(() => {
      api.files.mockResolvedValue(end)
      throw Error('disconnected')
    })
    expect((await run()).url).toBe(url)
    expect((await run()).url).toBe(url)
    expect(api.deploy).toHaveBeenCalledTimes(1)
    expect(api.upload).toHaveBeenCalledTimes(1)
  })
  it.each(['origin', 'files', 'config', 'module'])('does not certify a mismatched %s', async (field) => {
    const { api, end, run } = setup()
    const remote = structuredClone(end)
    if (field === 'origin') remote.static.url = 'https://example.com/'
    if (field === 'files') remote.static.manifest.site.hash = 'wrong'
    if (field === 'config') remote.static.config.spa = false
    if (field === 'module') remote.canonical_modules['lib/auvren'] = 'other'
    api.files.mockResolvedValue(remote)
    await expect(run()).rejects.toThrow()
    expect(api.deploy).not.toHaveBeenCalled()
  })
  it('does not follow an unrecognized upload identifier', async () => {
    const { api, run } = setup()
    api.prepare.mockResolvedValue({ hash: 'x', missing: ['not-in-local-bundle'] })
    await expect(run()).rejects.toThrow('INVALID_PREPARATION')
    expect(api.upload).not.toHaveBeenCalled()
  })
  it('filters all provider strings and unrecognized error codes', () => {
    const sensitive = crypto.randomUUID()
    expect(
      diagnostic({
        type: sensitive,
        status: 400,
        description: 'header ' + sensitive,
        parameters: { reason: sensitive },
      }),
    ).toBe('HTTP_400 HEADER')
    expect(diagnostic(new Error(sensitive))).toBe('CONNECTION_OR_RESPONSE')
    expect(diagnostic({ type: 'RATE_LIMITED', status: 429 })).toBe('HTTP_429 RATE_LIMITED')
  })
})
