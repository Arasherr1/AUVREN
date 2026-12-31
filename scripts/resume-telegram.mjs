import { existsSync, readFileSync, lstatSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline/promises'
import { askPassword } from '@tgcloud/cli/src/utils/prompt.js'
import {
  getFiles,
  getMigrationStatus,
  prepareStatic,
  uploadBlob,
  batchDeploy,
} from '@tgcloud/cli/src/api/endpoints.js'
import { loadProjectConfig } from '@tgcloud/cli/src/core/project-config.js'
import { scanStatic } from '@tgcloud/cli/src/core/static.js'
import { diagnostic, ensure, hash, recover } from './telegram-recovery.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)
let phase = 'LOCAL'

function localRelease() {
  const { static: site, schedules } = loadProjectConfig()
  ensure(site?.source === 'dist-telegram' && !schedules, 'CONFIG')
  for (const rule of site.config.headers ?? []) {
    ensure(
      Object.keys(rule.set).every((h) => !/^x-content-type-options$/i.test(h)),
      'RESERVED_HEADER',
    )
  }
  const scan = scanStatic(site.source)
  ensure(scan && scan.skipped.length === 0 && scan.manifest['index.html'], 'BUILD_FIRST')
  const read = (path) => {
    ensure(lstatSync(path).isFile(), 'BAD_LOCAL_FILE')
    return readFileSync(path, 'utf8')
  }
  const schema = read('tgcloud/schema.js')
  const modules = {
    'lib/auvren': read('tgcloud/lib/auvren.js'),
    'endpoints/auvren': read('tgcloud/endpoints/auvren.js'),
  }
  const files = [
    'tgcloud.jsonc',
    'tgcloud/schema.js',
    ...Object.keys(modules).map((k) => 'tgcloud/' + k + '.js'),
    ...Object.keys(scan.manifest).map((p) => site.source + '/' + p),
  ]
  // Distributed Termux bundles include the release checksums. A clean source
  // checkout uses its locally built artifacts.
  if (existsSync('release.json')) {
    const digests = JSON.parse(read('release.json'))
    ensure(
      Object.keys(digests).length === files.length &&
        files.every((f) => lstatSync(f).isFile() && hash(readFileSync(f)) === digests[f]),
      'RELEASE_MISMATCH',
    )
  }
  return { schema, modules, scan, config: site.config }
}

async function main() {
  const args = process.argv.slice(2)
  ensure(Number(process.versions.node.split('.')[0]) >= 24, 'NODE_24_REQUIRED')
  ensure(
    !args.length || (args.length === 1 && ['--check', '--status'].includes(args[0])),
    'BAD_ARGUMENTS',
  )
  ensure(
    ![
      'TGCLOUD_TOKEN',
      'TG_CLOUD_API_URL',
      'TGCLOUD_DEBUG',
      'TGCLOUD_BETA',
      'NODE_DEBUG',
      'NODE_OPTIONS',
    ].some((key) => process.env[key]),
    'REMOVE_OVERRIDES',
  )
  const release = localRelease()
  console.log(
    'TG3 checked ' + Object.keys(release.scan.manifest).length + ' site files. No database changes.',
  )
  if (args[0] === '--check') return
  ensure(process.stdin.isTTY && process.stdout.isTTY, 'PRIVATE_TERMINAL_REQUIRED')
  phase = 'LOGIN'
  // Keep the supported CLI transport's credentials in memory. No child processes,
  // login files, token in arguments, debug logs, alternate origins or redirects.
  const token = await askPassword('Paste Serverless CLI token (hidden), then press Enter: ')
  ensure(/^app\d+:[A-Za-z0-9_-]+$/.test(token ?? ''), 'INVALID_CLI_TOKEN')
  const app = token.split(':')[0]
  const nativeFetch = globalThis.fetch
  globalThis.fetch = (url, opts) => {
    ensure(
      typeof url === 'string' && url.startsWith('https://cloud.telegram.org/' + app + '/manage/'),
      'BAD_DESTINATION',
    )
    return nativeFetch(url, { ...opts, redirect: 'error', signal: AbortSignal.timeout(45000) })
  }
  const api = {
    files: () => getFiles(token),
    migrationStatus: () => getMigrationStatus(token),
    prepare: (m, c) => prepareStatic(token, m, c),
    upload: (h, b, data) => uploadBlob(token, h, b, data),
    deploy: (body) => batchDeploy(token, body),
  }
  async function confirm() {
    console.log('Schema matches. No pending migrations or existing site.')
    console.log(
      'Verify the bot, free usage and data permissions. Only the site, library and endpoint will be published.',
    )
    const prompt = createInterface({ input: process.stdin, output: process.stdout })
    try {
      return (
        (await prompt.question('Type RESUME ' + app + ' or Enter to cancel: ')).trim() ===
        'RESUME ' + app
      )
    } finally {
      prompt.close()
    }
  }
  const result = await recover(
    api,
    { ...release, app },
    args[0] === '--status' ? null : confirm,
    (stage) => {
      phase = stage
      console.log('TG3 ' + stage)
    },
  )
  if (result.ready) console.log('TG3 READY TO RESUME. No writes performed.')
  else console.log('TG3 VERIFIED ' + result.url)
}
try {
  await main()
} catch (err) {
  console.error('TG3 STOP ' + phase + ' ' + diagnostic(err))
  process.exitCode = 1
}
