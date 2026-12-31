import { loadCredentials } from '@tgcloud/cli/src/core/credentials.js'
import { askPassword } from '@tgcloud/cli/src/utils/prompt.js'
import { runFunction } from '@tgcloud/cli/src/api/endpoints.js'
import { configKey, verifiedConfig } from '../serverless/gemma-config.ts'

// Use the pinned CLI's management API. Only this temporary module is sent.
// No deployable admin endpoint, credentials in argv, or CLI argument logging.
const name = 'endpoints/configureAuvren'
const source = `
  import { kv } from 'sdk'
  export default async function configureAuvren(input) {
    const key = ${JSON.stringify(configKey)}
    if (input.disable === true) {
      await kv.delete(key)
      return { ok: (await kv.get(key, { consistent: true })) === null }
    }
    return { ok: await kv.set(key, input) }
  }`

async function main() {
  const args = process.argv.slice(2)
  const disable = args.length === 1 && args[0] === '--off'
  if (
    (!disable && args.length) ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    ['TG_CLOUD_API_URL', 'TGCLOUD_BETA', 'TGCLOUD_DEBUG', 'TGCLOUD_TOKEN'].some(
      (key) => process.env[key],
    )
  ) {
    console.error(
      'Use a private terminal with local tgcloud login, no arguments, debug or environment overrides.',
    )
    return false
  }
  const auth = loadCredentials()?.token
  if (!auth || !/^app\d+:[A-Za-z0-9_-]+$/.test(auth)) {
    console.error('Link this checkout to your bot with pnpm exec tgcloud login first.')
    return false
  }
  const app = auth.split(':')[0]
  console.log('This changes live Telegram KV for ' + app + '. Input is hidden.')
  if (!disable) {
    console.log(
      'Confirm this bot is free and your account is on Workers Free with free Gemma access, no paid gateway or overages. Stop if unsure.',
    )
    console.log('The scoped token is readable by administrators with server-side KV access.')
  }
  const confirm = (disable ? 'OFF ' : 'FREE ') + app
  if ((await askPassword('Type ' + confirm + ' to proceed: ')) !== confirm) {
    console.error('Cancelled. No changes made.')
    return false
  }
  const input = disable
    ? { disable: true }
    : {
        plan: 'verified-free',
        accountId: await askPassword('Cloudflare Account ID: '),
        token: await askPassword('Workers AI API Token: '),
      }
  if (!disable && !verifiedConfig(input)) {
    console.error('Invalid account ID or token format. No changes made.')
    return false
  }
  const response = await runFunction(auth, name, { [name]: source }, input, {})
  if (response?.result?.ok !== true) throw Error()
  console.log(
    disable
      ? 'Gemma disabled. Revoke the old token in Cloudflare.'
      : 'Config saved. No model call made. Use pnpm ai:off to remove it.',
  )
  return true
}

try {
  if (!(await main())) process.exitCode = 1
} catch {
  // Parsing or remote errors can include part of the request. Never print them.
  console.error('Could not confirm the KV update. Check the bot login. Revoke the token if needed.')
  process.exitCode = 1
}
