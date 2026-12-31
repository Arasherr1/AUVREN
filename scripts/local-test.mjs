// Keep synthetic Telegram credentials and test state out of a developer's
// database. Never target a remote or already running Worker.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { get } from 'node:https'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import process from 'node:process'

const kind = process.argv[2]
if (!['integration', 'browser', 'webkit'].includes(kind))
  throw Error('Choose integration, browser or webkit')
const webkit = kind === 'webkit'
const token = randomBytes(32).toString('hex')
const local = createServer()
local.listen(0, '127.0.0.1')
await once(local, 'listening')
const port = String(local.address().port)
local.close()
await once(local, 'close')
const host = (webkit ? 'https' : 'http') + '://127.0.0.1:' + port
mkdirSync('.wrangler', { recursive: true })
const directory = mkdtempSync('.wrangler/test-')
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' }
const executable = (name) => 'node_modules/.bin/' + name
let worker
try {
  const migrate = spawnSync(
    executable('wrangler'),
    ['d1', 'migrations', 'apply', 'auvren', '--local', '--persist-to', directory],
    { env, stdio: 'inherit' },
  )
  if (migrate.status !== 0) throw Error('Test migrations failed')
  worker = spawn(
    executable('wrangler'),
    [
      'dev',
      '--local',
      ...(webkit ? ['--local-protocol', 'https'] : []),
      '--port',
      port,
      '--ip',
      '127.0.0.1',
      '--persist-to',
      directory,
      '--var',
      'BOT_TOKEN:' + token,
    ],
    { env, stdio: ['ignore', 'ignore', 'inherit'], detached: true },
  )
  const end = Date.now() + 30000
  while (true) {
    if (worker.exitCode !== null || Date.now() > end) throw Error('Test Worker unavailable')
    const ready = webkit
      ? await new Promise((resolve) => {
          const probe = get(
            host + '/api/health',
            { rejectUnauthorized: false, timeout: 1000 },
            (response) => {
              response.resume()
              resolve({ ok: response.statusCode === 200 })
            },
          )
          probe.on('timeout', () => probe.destroy())
          probe.on('error', () => resolve(null))
        })
      : await fetch(host + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => null)
    if (ready?.ok) break
    await delay(250)
  }
  const args =
    kind === 'integration'
      ? ['vitest', 'run', 'integration.test.ts']
      : [
          'playwright',
          'test',
          '--reporter=line',
          ...(webkit ? ['--grep', 'navigation, touch sizes|favorites, filters'] : []),
        ]
  const runner = spawn(executable(args[0]), args.slice(1), {
    stdio: 'inherit',
    env: { ...env, TEST_BASE_URL: host, TEST_BOT_TOKEN: token, TEST_WEBKIT: webkit ? '1' : '0' },
  })
  const [status] = await once(runner, 'exit')
  process.exitCode = status ?? 1
} finally {
  if (worker?.pid && worker.exitCode === null) {
    const closed = once(worker, 'exit')
    process.kill(-worker.pid, 'SIGTERM')
    await closed
  }
  rmSync(directory, { recursive: true, force: true })
}
