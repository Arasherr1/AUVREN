import { expect, test as base, type Page } from '@playwright/test'
import { buildSync } from 'esbuild'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { createRuntime } from './tg-local'
import { mockModel, simulatedAnswer } from './tg-model'
import type { Serverless } from '../src/telegram'

type Input = Parameters<Serverless['call']>[1]
type Launch = { user: { id: number; first_name: string }; auth_date: number }
class EndpointError extends Error {
  constructor(
    message: string,
    readonly parameters: { status: number; code: string },
  ) {
    super(message)
  }
}

// Run the shipped endpoint, including the generated backend, with only the
// platform imports it uses. The VM receives no DOM, timers or Node globals.
function loadEndpoint(
  { db, cache }: ReturnType<typeof createRuntime>,
  model: ReturnType<typeof mockModel>,
) {
  const bundle = buildSync({
    entryPoints: ['tgcloud/endpoints/auvren.js'],
    external: ['sdk'],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'neutral',
  })
  const endpoint = {
    exports: {} as { default: (input: Input, ctx: { initData: Launch }) => Promise<unknown> },
  }
  runInNewContext(bundle.outputFiles[0].text, {
    module: endpoint,
    require: (name: string) => {
      if (name !== 'sdk') throw Error('Unexpected import ' + name)
      return {
        db,
        cache: { ...cache, ...model.cache },
        kv: model.kv,
        fetch: model.request,
        EndpointError,
      }
    },
  })
  return endpoint.exports.default
}

// Telegram normally verifies the launch before invoking our endpoint. This
// test simulates the verified context independently of client-visible fields.
function sdkScript(launched: boolean) {
  return `window.Telegram={WebApp:{
    initData:${JSON.stringify(launched ? 'query_id=simulated-launch' : '')},
    initDataUnsafe:{user:{id:99,first_name:'Untrusted'}},
    isVersionAtLeast:()=>false,
    ready(){},expand(){},close(){},
    Serverless:{call(name,input,callback){
      window.invokeLocalEndpoint(name,input).then(({error,result})=>callback(error,result))
    }}
  }}`
}
type Harness = { launched: boolean; calls: Input[]; model: ReturnType<typeof mockModel> }
const test = base.extend<{ native: Harness }>({
  native: async ({ page, baseURL }, use) => {
    const runtime = createRuntime()
    const model = mockModel()
    const invoke = loadEndpoint(runtime, model)
    const native: Harness = { launched: true, calls: [], model }
    const unexpected: string[] = []
    const launch = { user: { id: 24680, first_name: 'Kian' }, auth_date: Math.floor(Date.now() / 1000) }
    await page.exposeFunction('invokeLocalEndpoint', async (name: string, input: Input) => {
      native.calls.push(input)
      if (name !== 'auvren' || !native.launched) throw Error('Unexpected endpoint call')
      try {
        const result = await invoke(input, { initData: launch })
        return { error: null, result }
      } catch (error) {
        if (!(error instanceof EndpointError)) throw error
        return {
          error: { type: 'ENDPOINT_ERROR', message: error.message, parameters: error.parameters },
          result: null,
        }
      }
    })
    // Fully intercept every request. A direct /api call, third-party service
    // or unexpected hostname is blocked and fails the test.
    await page.context().route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin === 'https://telegram.org' && url.pathname === '/js/telegram-web-app.js') {
        return route.fulfill({ contentType: 'application/javascript', body: sdkScript(native.launched) })
      }
      if (
        url.origin === baseURL &&
        route.request().method() === 'GET' &&
        !url.pathname.startsWith('/api/')
      ) {
        const path = join('dist-telegram', url.pathname === '/' ? 'index.html' : url.pathname)
        if (existsSync(path)) return route.fulfill({ path })
      }
      unexpected.push(url.origin + url.pathname)
      return route.abort()
    })
    try {
      await use(native)
      expect(unexpected).toEqual([])
    } finally {
      runtime.sqlite.close()
    }
  },
})

const tab = (page: Page, name: string) =>
  page.getByRole('navigation').getByRole('tab', { name, exact: true })
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })
async function home(page: Page) {
  await expect(page.getByRole('heading', { name: 'Explore markets' })).toBeVisible()
  await expect(page.locator('header').getByText(/^demo$/i)).toHaveCount(0)
}

test('a direct visit requires Telegram and cannot start a demo', async ({ page, native }) => {
  native.launched = false
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Open AUVREN in Telegram')
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(button(page, /demo/i)).toHaveCount(0)
  expect(native.calls).toHaveLength(0)
})

test('verified profile and simulated order survive reload in the original tab', async ({
  page,
  native,
}) => {
  await page.goto('/')
  await home(page)
  await button(page, 'Account').click()
  await expect(page.getByRole('heading', { name: 'Kian' })).toBeVisible()
  await expect(page.getByText('Untrusted')).toHaveCount(0)
  await button(page, 'Profile').click()
  await expect(page.getByRole('dialog')).toContainText('24680')
  await button(page, 'Close').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await tab(page, 'Trade').click()
  await page.locator('#order').fill('1000')
  await button(page, 'Review demo order').click()
  await button(page, 'Confirm practice trade').click()
  await button(page, 'View portfolio').click()
  await expect(page.getByText('$8,999.00')).toBeVisible()
  await page.reload()
  await home(page)
  await tab(page, 'Portfolio').click()
  await expect(page.getByText('$8,999.00')).toBeVisible()
  await page.getByRole('tab', { name: 'History' }).click()
  await expect(page.getByText('Bought TON')).toHaveCount(1)
  const logins = native.calls.filter((c) => c.path === '/api/auth/telegram')
  expect(logins).toHaveLength(2)
  expect(logins[0]).toEqual({
    method: 'POST',
    path: '/api/auth/telegram',
    body: {},
    account: '',
    session: expect.any(String),
  })
  expect(logins[1]).toEqual(logins[0])
  expect(new Set(native.calls.map((c) => c.session)).size).toBe(1)
  const account = native.calls.find((c) => c.path === '/api/markets')?.account
  expect(account).toBeTruthy()
  expect(native.calls.find((c) => c.method === 'POST' && c.path === '/api/orders')?.account).toBe(
    account,
  )
})

test('lesson validation, AUV and rule-based Intelligence use the native endpoint', async ({
  page,
  native,
}) => {
  await page.goto('/')
  await home(page)
  await tab(page, 'AUV').click()
  await button(page, /^Earn /).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /Reading volatility/ }).click()
  await dialog.getByRole('radio', { name: 'Prices will rise' }).check()
  await button(page, 'Claim 15 AUV').click()
  await expect(dialog.getByRole('alert')).toContainText('try again')
  await dialog.getByRole('radio', { name: 'Large swings are possible' }).check()
  await button(page, 'Claim 15 AUV').click()
  await expect(page.getByRole('article')).toContainText('+15 AUV')
  await button(page, /^Use /).click()
  await button(page, 'Unlock for 15 AUV').click()
  await expect(page.getByRole('article').filter({ hasText: 'Deep dive' })).toContainText('-15 AUV')
  await tab(page, 'AI').click()
  await button(page, 'Explain RSI').click()
  const log = page.getByRole('log', { name: 'Conversation' })
  await expect(log).toContainText('Rule-based explanation')
  await expect(log).toContainText('Deep dive')
  await page.reload()
  await home(page)
  await tab(page, 'AI').click()
  await button(page, 'Conversation history').click()
  await dialog.getByRole('button', { name: /Explain RSI/ }).click()
  await expect(log).toContainText('Relative strength index')
  expect(native.calls.filter((c) => c.path === '/api/ai' && c.method === 'POST')).toHaveLength(1)
})

test('Gemma runs through Telegram only after opt-in and resets consent on reload', async ({
  page,
  native,
}) => {
  native.model.enable()
  await page.setViewportSize({ width: 320, height: 670 })
  await page.goto('/')
  await home(page)
  await tab(page, 'AI').click()
  const control = page.getByRole('switch', { name: 'Use Gemma 4' })
  await expect(control).not.toBeChecked()
  await expect(page.getByText(/Cloudflare receives/)).toBeVisible()
  await button(page, 'Explain RSI').click()
  const log = page.getByRole('log', { name: 'Conversation' })
  await expect(log).toContainText('Rule-based explanation')
  expect(native.model.calls).toHaveLength(0)
  await control.check()
  await page.getByRole('textbox', { name: 'Ask Auvren' }).fill('What is volatility?')
  await button(page, 'Send question').click()
  await expect(log).toContainText('AI generated')
  await expect(log).toContainText(simulatedAnswer)
  await expect(page.getByText(/4 left today/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  expect(JSON.stringify(native.calls)).not.toContain(native.model.config.token)
  await page.reload()
  await home(page)
  await tab(page, 'AI').click()
  await expect(control).not.toBeChecked()
  await button(page, 'Conversation history').click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Explain RSI/ })
    .click()
  await expect(log).toContainText(simulatedAnswer)
  expect(native.model.calls).toHaveLength(1)
})

for (const width of [320, 360, 390, 430]) {
  test('native mobile layout and practice order at ' + width + 'px', async ({ page, native }) => {
    await page.setViewportSize({ width, height: Math.round(width * 2.08) })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await home(page)
    await expect(page.locator('.header-brand img')).toHaveAttribute('src', '/AUVREN-Prism.svg')
    const dock = page.getByRole('navigation')
    expect(await dock.boundingBox()).toMatchObject({ x: 4, width: width - 8, height: 66 })
    const fits = async () => {
      await expect(page.locator('header').getByText(/^demo$/i)).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await fits()
    await button(page, 'Markets').click()
    await expect(page.getByRole('searchbox')).toBeVisible()
    await fits()
    await tab(page, 'Trade').click()
    await page.locator('#order').fill('100')
    const pair = await page.locator('.pair-button').boundingBox()
    expect(Math.abs(pair!.x + pair!.width / 2 - width / 2)).toBeLessThanOrEqual(1)
    await fits()
    await button(page, 'Review demo order').click()
    await expect(page.getByRole('dialog')).toContainText('No real funds will move')
    await fits()
    await button(page, 'Cancel').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(native.calls.some((c) => c.method === 'POST' && c.path === '/api/orders')).toBe(false)
    for (const [name, title] of [
      ['AI', 'Intelligence'],
      ['Portfolio', 'Portfolio'],
      ['AUV', 'AUV Hub'],
    ]) {
      await tab(page, name).click()
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
      await fits()
    }
    await tab(page, 'Home').click()
    await button(page, 'Account').click()
    await expect(page.getByText('Kian', { exact: true })).toBeVisible()
    await fits()
    await button(page, /Notifications/).click()
    await expect(page.getByText('Welcome to AUVREN')).toBeVisible()
    await fits()
  })
}
