import { loadCredentials } from '@tgcloud/cli/src/core/credentials.js'
import { askPassword } from '@tgcloud/cli/src/utils/prompt.js'
import { runFunction } from '@tgcloud/cli/src/api/endpoints.js'
import { inspectAccess } from './telegram-ai-probe.mjs'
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
    await kv.set(key, input)
    const saved=await kv.get(key,{consistent:true})
    return {ok:saved?.token===input.token && saved.accountId===input.accountId && saved.plan===input.plan}
  }`

// The read path is a separate temporary module with no mutation instructions.
const probe = `
  import {kv,fetch} from 'sdk'
  ${verifiedConfig.toString()}
  ${inspectAccess.toString()}
  export default async function status(input) {
    const value=await kv.get(${JSON.stringify(configKey)},{consistent:true})
    if (value===null)return 'missing'
    if (!verifiedConfig(value))return 'invalid'
    return input.verify ? inspectAccess(value,fetch) : 'present'
  }`
const statuses = new Map([
  ['missing', 'No Gemma configuration found.'],
  ['invalid', 'Invalid configuration or missing free-plan marker.'],
  ['present', 'Configuration and manual Free marker present. Token not checked.'],
  ['unverified', 'Could not verify token. No inference performed.'],
  ['scope-unknown', 'Token active. Model access could not be confirmed.'],
  [
    'readable',
    'Token active. Gemma catalog readable. Inference permission and plan still require independent verification.',
  ],
])

async function main() {
  const args = process.argv.slice(2)
  const verify = args.length === 2 && args[0] === '--status' && args[1] === '--verify'
  const status = verify || (args.length === 1 && args[0] === '--status')
  const disable = args.length === 1 && args[0] === '--off'
  if (
    (!status && !disable && args.length) ||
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
  if (status) {
    const expected = 'READ ' + app
    console.log(
      'Read-only KV check. No inference or deployment. ' +
        (verify ? 'Checks the saved token and model catalog at Cloudflare.' : 'No Cloudflare request.'),
    )
    if ((await askPassword('Type ' + expected + ' to proceed: ')) !== expected) return false
    const response = await runFunction(auth, name, { [name]: probe }, { verify }, {})
    const result = response?.result
    console.log(statuses.get(result) ?? 'Status unavailable.')
    return result === 'present' || result === 'readable'
  }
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
  if (
    !disable &&
    (await inspectAccess(input, (url, options) =>
      fetch(url, { ...options, signal: AbortSignal.timeout(8000) }),
    )) !== 'readable'
  ) {
    console.error('Token or account model access unverified. No changes made.')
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
  console.error('Could not confirm the operation. Check the bot login privately.')
  process.exitCode = 1
}
