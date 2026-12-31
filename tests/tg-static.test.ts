import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

// Parse JSONC exactly as the pinned CLI does. This reads only the source configuration.
const { loadProjectConfig } = createRequire(import.meta.url)('@tgcloud/cli/src/core/project-config.js')
const { config } = loadProjectConfig({ tolerant: true }).static
const headers: { path: string; set: Record<string, string | null> }[] = config.headers

describe('Telegram static hosting', () => {
  it('leaves platform and transport headers to TGCloud on every path', () => {
    // @tgcloud/cli 0.3.0 schema/tgcloud.json documents these in headers[].set.
    const reserved = new Set([
      'content-type',
      'content-length',
      'content-encoding',
      'etag',
      'last-modified',
      'vary',
      'set-cookie',
      'location',
      'x-content-type-options',
      'connection',
      'keep-alive',
      'transfer-encoding',
      'te',
      'trailer',
      'upgrade',
    ])
    for (const { path, set } of headers) {
      const forbidden = Object.keys(set).filter((name) => reserved.has(name.toLowerCase()))
      expect(forbidden, path).toEqual([])
    }
  })

  it('keeps the Mini App content security policy on every page', () => {
    const policies = headers.flatMap(({ path, set }) =>
      Object.entries(set)
        .filter(([name]) => name.toLowerCase() === 'content-security-policy')
        .map(([, value]) => ({ path, value })),
    )
    expect(policies.map(({ path }) => path)).toContain('/*')
    for (const { path, value } of policies) {
      expect(value?.split(';').map((s) => s.trim()), path).toEqual(
        expect.arrayContaining([
          "default-src 'self'",
          "script-src 'self' https://telegram.org",
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self' data:",
          "connect-src 'self'",
          "base-uri 'none'",
          "form-action 'none'",
          "object-src 'none'",
        ]),
      )
    }
  })
})
