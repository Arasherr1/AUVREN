import { readFileSync } from 'node:fs'
import { buildSync } from 'esbuild'
import { runInNewContext } from 'node:vm'
import { describe, it, expect } from 'vitest'
import { verifiedConfig, configKey } from '../serverless/gemma-config'

const source = readFileSync('scripts/telegram-ai-probe.mjs', 'utf8')
const program = readFileSync('scripts/telegram-ai.mjs', 'utf8')
const inspect = runInNewContext(source.replace('export async', 'async') + '\ninspectAccess')
const probe = program
  .split('const probe = `')[1]
  .split('`')[0]
  .replace('${verifiedConfig.toString()}', verifiedConfig.toString())
  .replace('${inspectAccess.toString()}', inspect.toString())
  .replace('${JSON.stringify(configKey)}', JSON.stringify(configKey))
const compiled = buildSync({ stdin: { contents: probe }, format: 'cjs', write: false }).outputFiles[0]
  .text

describe('private TGCloud activation probe', () => {
  it('does not read credentials into the client, write KV or run an inference', async () => {
    const calls: string[] = []
    const config = {
      accountId: crypto.randomUUID().replaceAll('-', ''),
      token: crypto.randomUUID(),
      plan: 'verified-free',
    }
    let stored: unknown = null
    let fail = false
    const m = { exports: {} as { default: (input: object) => Promise<string> } }
    const sdk = {
      kv: {
        get: async (k: string, o: object) => {
          expect(k).toBe(configKey)
          expect(o).toEqual({ consistent: true })
          return stored
        },
      },
      fetch: async (url: string, options: RequestInit) => {
        calls.push(url)
        if (fail) throw Error(config.token)
        expect(options.method).toBe('GET')
        return Response.json({
          success: true,
          result: url.endsWith('/verify')
            ? { status: 'active' }
            : [{ name: '@cf/google/gemma-4-26b-a4b-it' }],
        })
      },
    }
    runInNewContext(compiled, { module: m, require: () => sdk })
    const run = m.exports.default
    expect(await run({})).toBe('missing')
    stored = { ...config, plan: 'paid' }
    expect(await run({ verify: true })).toBe('invalid')
    stored = config
    expect(await run({})).toBe('present')
    expect(calls).toHaveLength(0)
    expect(await run({ verify: true })).toBe('readable')
    expect(calls).toEqual([
      'https://api.cloudflare.com/client/v4/user/tokens/verify',
      'https://api.cloudflare.com/client/v4/accounts/' +
        config.accountId +
        '/ai/models/search?search=gemma-4-26b-a4b-it',
    ])
    fail = true
    expect(await run({ verify: true })).toBe('unverified')
    expect(probe).not.toMatch(/kv\.(set|delete|compareAndSwap)|\/ai\/run\/|console\./)
  })
})
