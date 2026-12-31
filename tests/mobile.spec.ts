import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createHmac } from 'node:crypto'

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })
async function start(page: Page) {
  await page.route('https://telegram.org/**', (route) => route.abort())
  await page.goto('/')
  await expect(page.getByText('Explore markets', { exact: true })).toBeVisible()
}
async function noOverflow(page: Page) {
  await expect(page.locator('header').getByText(/^demo$/i)).toHaveCount(0)
  // Decorative ribbons deliberately extend outside clipped cards. Check the
  // actual viewport, interactive targets and content, excluding pseudo-elements.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const width = document.documentElement.clientWidth
        return Math.max(
          document.documentElement.scrollWidth - width,
          ...Array.from(
            document.querySelectorAll(
              'main, .sheet-content, .segments, input, .ticket, nav, .card, button, h1, h2, .market-item b',
            ),
            (el) => {
              const box = el.getBoundingClientRect()
              return Math.max(-box.left, box.right - width)
            },
          ),
        )
      }),
    )
    .toBeLessThanOrEqual(1)
}
for (const width of [320, 360, 390, 430]) {
  test('navigation, touch sizes and nine screens at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: Math.round(width * 2.08) })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await start(page)
    const nav = page.getByRole('navigation')
    expect(await nav.boundingBox()).toMatchObject({ x: 4, width: width - 8, height: 66 })
    await expect(nav.getByRole('tab')).toHaveCount(5)
    for (const el of await nav.getByRole('tab').all()) {
      const box = await el.boundingBox()
      expect(box!.width).toBeGreaterThanOrEqual(44)
      expect(box!.height).toBeGreaterThanOrEqual(44)
    }
    await noOverflow(page)
    await button(page, 'Markets').click()
    await expect(page.getByRole('searchbox')).toBeVisible()
    await noOverflow(page)
    await tab(page, 'Trade').click()
    await page.locator('#order').fill('100')
    const pair = await page.locator('.pair-button').boundingBox()
    expect(Math.abs(pair!.x + pair!.width / 2 - width / 2)).toBeLessThanOrEqual(1)
    await noOverflow(page)
    await button(page, 'Review demo order').click()
    const sheet = page.getByRole('dialog')
    await expect(sheet).toBeVisible()
    await noOverflow(page)
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => !document.activeElement?.closest('main,nav'))).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    await expect(button(page, 'Review demo order')).toBeFocused()
    for (const [name, heading] of [
      ['AI', 'Intelligence'],
      ['Portfolio', 'Portfolio'],
      ['AUV', 'AUV Hub'],
    ]) {
      await tab(page, name).click()
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
      await expect(page.getByLabel('Loading content')).toHaveCount(0)
      await noOverflow(page)
    }
    await tab(page, 'Home').click()
    await button(page, 'Account').click()
    await expect(page.getByText('Practice account')).toBeVisible()
    await noOverflow(page)
    await button(page, /Notifications/).click()
    await expect(page.getByText('Welcome to AUVREN')).toBeVisible()
    await noOverflow(page)
  })
}

test('favorites, filters, chart and ledger persist through a buy and full sell', async ({ page }) => {
  await start(page)
  await button(page, 'Markets').click()
  await page.getByLabel('Category').selectOption('Stocks')
  await page.getByRole('searchbox').fill('impossible')
  await expect(page.getByText(/No matching markets/)).toBeVisible()
  await page.getByRole('searchbox').fill('Apple')
  await button(page, 'Favorite AAPL').click()
  await expect(button(page, 'Favorite AAPL')).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await button(page, 'Markets').click()
  await tab(page, 'Watchlist').click()
  await button(page, /AAPL \/ USD/).click()
  await tab(page, '4H').click()
  const chart = page.getByRole('slider')
  await expect(chart).toHaveAttribute('aria-valuenow', '120')
  await chart.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(chart).toHaveAttribute('aria-valuenow', '119')
  await button(page, 'Indicators').click()
  await expect(page.getByText(/Moving average/)).toBeVisible()
  await button(page, 'Candles').click()
  await button(page, 'Expand chart').click()
  await expect(page.getByRole('dialog').getByRole('slider')).toBeVisible()
  await button(page, 'Close').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.locator('#order').fill('12000')
  await expect(button(page, 'Review demo order')).toBeDisabled()
  await page.locator('#order').fill('1000')
  await button(page, 'Review demo order').click()
  await expect(page.getByText('$1,001.00 USD')).toBeVisible()
  await button(page, 'Confirm practice trade').click()
  await button(page, 'View portfolio').click()
  await expect(page.getByText('$8,999.00')).toBeVisible()
  await page.reload()
  await tab(page, 'Portfolio').click()
  await expect(page.getByText('$8,999.00')).toBeVisible()
  await tab(page, 'History').click()
  await expect(page.getByText('Bought AAPL')).toHaveCount(1)
  await tab(page, 'Positions').click()
  await button(page, /AAPL/).click()
  await tab(page, 'Sell').click()
  await button(page, 'Max').click()
  await button(page, 'Review demo order').click()
  await button(page, 'Confirm practice trade').click()
  await button(page, 'View portfolio').click()
  await expect(page.getByText(/No open positions/)).toBeVisible()
  await tab(page, 'History').click()
  await expect(page.getByText('Sold AAPL')).toHaveCount(1)
})

test('slow load, market recovery, offline banner, keyboard and safe areas', async ({ page }) => {
  await page.route(
    '**/api/markets',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 750))
      await route.fulfill({
        status: 503,
        json: { error: { code: 'TEST', message: 'Market unavailable.' } },
      })
    },
    { times: 1 },
  )
  await page.route('https://telegram.org/**', (route) => route.abort())
  await page.goto('/')
  await expect(page.getByLabel('Loading content')).toBeVisible()
  await expect(page.getByText('Market unavailable.')).toBeVisible()
  await button(page, 'Try again').click()
  await expect(page.getByText('Market pulse')).toBeVisible()
  await page.context().setOffline(true)
  await expect(page.getByText(/Offline · reconnect/)).toBeVisible()
  await page.context().setOffline(false)
  await expect(page.getByText(/Offline · reconnect/)).toHaveCount(0)
  await page.evaluate(() =>
    document.documentElement.style.setProperty('--tg-content-safe-area-inset-bottom', '34px'),
  )
  const nav = page.getByRole('navigation')
  const b = await nav.boundingBox()
  expect(b!.y + b!.height).toBe(page.viewportSize()!.height - 44)
  await tab(page, 'AI').click()
  const input = page.getByLabel('Ask Auvren', { exact: true })
  await input.focus()
  await page.setViewportSize({ width: 390, height: 400 })
  await input.fill('What is volatility?')
  await expect(input).toBeInViewport()
  await input.press('Enter')
  await expect(page.getByText('Rule-based explanation')).toBeVisible()
})

test('safe retry after server commit with a lost response', async ({ page }) => {
  await start(page)
  await tab(page, 'Trade').click()
  await page.locator('#order').fill('50')
  await button(page, 'Review demo order').click()
  await page.route(
    '**/api/orders',
    async (route) => {
      await route.fetch()
      await route.abort()
    },
    { times: 1 },
  )
  await button(page, 'Confirm practice trade').click()
  await expect(page.getByRole('alert')).toContainText('Connection interrupted')
  await button(page, 'Retry same order').click()
  await button(page, 'View portfolio').click()
  await tab(page, 'History').click()
  await expect(page.getByText('Bought TON')).toHaveCount(1)
})

test('Telegram bridge with synthetic signed data handles back, haptics and close', async ({ page }) => {
  const token = process.env.TEST_BOT_TOKEN
  test.skip(!token, 'Run against an isolated local Worker with the test fixture')
  const user = JSON.stringify({ id: Math.floor(Math.random() * 1e9) + 1, first_name: 'Ari' })
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user })
  const secret = createHmac('sha256', 'WebAppData').update(token!).digest()
  params.set(
    'hash',
    createHmac('sha256', secret)
      .update(Array.from(params.entries(), (p) => p.join('=')).join('\n'))
      .digest('hex'),
  )
  await page.route('https://telegram.org/**', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
 let back;
 window.Telegram={WebApp:{initData:${JSON.stringify(params.toString())},initDataUnsafe:{user:{first_name:'Fake'}},
 isVersionAtLeast:()=>true, ready:()=>document.body.dataset.ready='true',expand(){},setHeaderColor(){},setBackgroundColor(){},setBottomBarColor(){},
 BackButton:{show(){},hide(){},onClick(action){back=action},offClick(){back=null}},
 HapticFeedback:{selectionChanged(){document.body.dataset.haptic='true'},notificationOccurred(){}},
 close(){document.body.dataset.closed='true'}}}
 window.addEventListener('nativeback',()=>back?.())
 `,
    }),
  )
  await page.goto('/')
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true')
  await tab(page, 'Trade').click()
  await button(page, 'TON / USD').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('nativeback')))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('nativeback')))
  await button(page, 'Account').click()
  await expect(page.getByText('Ari', { exact: true })).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-haptic', 'true')
  await button(page, /Security & data/).click()
  await button(page, 'Sign out').click()
  await button(page, 'Confirm sign out').click()
  await expect(page.locator('body')).toHaveAttribute('data-closed', 'true')
})

test('automated WCAG A/AA checks across screens and order review', async ({ page }) => {
  test.setTimeout(90000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await start(page)
  const failures: string[] = []
  async function audit(name: string) {
    await page.waitForTimeout(180)
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    for (const v of result.violations)
      failures.push(
        name +
          ' ' +
          v.id +
          ' ' +
          v.nodes
            .slice(0, 3)
            .map((n) => n.target + ' ' + n.failureSummary)
            .join(' '),
      )
  }
  await audit('Home')
  await button(page, 'Markets').click()
  await audit('Markets')
  await tab(page, 'Trade').click()
  await page.locator('#order').fill('100')
  await audit('Trade')
  await button(page, 'Review demo order').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await audit('Review')
  await button(page, 'Cancel').click()
  for (const view of ['Portfolio', 'AI', 'AUV']) {
    await tab(page, view).click()
    await audit(view)
  }
  await tab(page, 'Home').click()
  await button(page, 'Account').click()
  await audit('Account')
  await button(page, /Notifications/).click()
  await audit('Notifications')
  expect(failures).toEqual([])
})
