import { expect, test, type Page } from '@playwright/test'

function tab(page: Page, name: string) {
  return page.getByRole('navigation').getByRole('tab', { name, exact: true })
}

test.beforeEach(async ({ page }) => {
  // Standalone demo mode needs no Telegram network access.
  await page.route('https://telegram.org/**', (route) => route.abort())
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Explore markets' })).toBeVisible()
})

test('the AUVREN header and AUV credits use distinct marks', async ({ page }) => {
  await tab(page, 'AUV').click()
  await expect(page.getByRole('heading', { name: 'AUV Hub' })).toBeVisible()
  const brand = page.locator('header .header-brand')
  await expect(brand).toHaveText('auvren.')
  const prism = brand.locator('img')
  await expect(prism).toHaveAttribute('src', '/AUVREN-Prism.svg')
  await expect(prism).toHaveAttribute('alt', '')
  await prism.evaluate((img: HTMLImageElement) => img.decode())
  await expect(page.getByRole('img', { name: 'AUV', exact: true })).toHaveAttribute(
    'src',
    '/AUV-mark.svg',
  )
  await expect(tab(page, 'AUV').locator('.glyph')).toHaveCSS('mask-image', /\/icons\/auv\.svg/)
})

test('AI history survives a reload, shows its source, and can be erased', async ({ page }) => {
  await tab(page, 'AI').click()
  await page.getByLabel('Analysis asset').selectOption('BTC')
  await page.getByRole('button', { name: 'Explain RSI' }).click()
  const conversation = page.getByRole('log', { name: 'Conversation' })
  await expect(conversation.getByText('Rule-based explanation')).toBeVisible()
  await expect(
    conversation.locator('strong').filter({ hasText: 'BTC · Relative strength index' }),
  ).toBeVisible()
  const input = page.getByRole('textbox', { name: 'Ask Auvren' })
  // Deliver the question to the real Worker, then drop its first response.
  await page.route(
    '**/api/ai',
    async (route) => {
      const response = await route.fetch()
      expect(response.ok()).toBeTruthy()
      await route.abort()
    },
    { times: 1 },
  )
  await input.fill('How does risk affect my position?')
  await input.press('Enter')
  await expect(page.getByRole('alert')).toContainText('Connection interrupted')
  await expect(input).toHaveValue('How does risk affect my position?')
  await input.press('Enter')
  await expect(conversation.getByText('BTC · Position risk')).toBeVisible()
  await expect(page.getByText(/38\/40 questions left today/)).toBeVisible()
  await page.reload()
  await tab(page, 'AI').click()
  const history = page.getByRole('button', { name: 'Conversation history' })
  await history.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /Explain RSI/ }).click()
  await expect(page.getByLabel('Analysis asset')).toHaveValue('BTC')
  await expect(conversation.getByText('Rule-based explanation')).toHaveCount(2)
  await history.click()
  await dialog.getByRole('button', { name: 'Clear history' }).click()
  await dialog.getByRole('button', { name: 'Delete all chats' }).click()
  await expect(dialog).toHaveCount(0)
  await history.click()
  await expect(dialog.getByText(/start your first conversation/)).toBeVisible()
})

test('AUV checks an answer, unlocks one deep dive and delivers readable notifications', async ({
  page,
}) => {
  await tab(page, 'AUV').click()
  const earn = page.getByRole('button', { name: /^Earn / })
  const dialog = page.getByRole('dialog')
  await earn.click()
  await dialog.getByRole('button', { name: /Reading volatility/ }).click()
  await dialog.getByRole('radio', { name: 'Prices will rise' }).check()
  const claim = dialog.getByRole('button', { name: 'Claim 15 AUV' })
  await claim.click()
  await expect(dialog.getByRole('alert')).toContainText('try again')
  await dialog.getByRole('radio', { name: 'Large swings are possible' }).check()
  await claim.click()
  await expect(page.getByRole('article')).toContainText('+15 AUV')
  await earn.click()
  await expect(dialog.getByRole('button', { name: /Reading volatility/ })).toContainText('Earned')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: /^Use / }).click()
  await dialog.getByRole('button', { name: 'Unlock for 15 AUV' }).click()
  await expect(page.getByRole('article').filter({ hasText: 'Deep dive' })).toContainText('-15 AUV')
  await tab(page, 'AI').click()
  await page.getByRole('button', { name: /Chart explanation/ }).click()
  await expect(page.getByRole('log').getByText('Deep dive', { exact: true })).toBeVisible()
  await tab(page, 'Home').click()
  await page.getByRole('button', { name: /Notifications/ }).click()
  const filter = page.getByRole('main').getByRole('tab', { name: 'AUV' })
  await filter.click()
  await expect(page.getByText('Welcome to AUVREN')).toHaveCount(0)
  await page.getByRole('button', { name: /Mark as read.*Lesson completed/ }).click()
  await expect(page.getByRole('article')).toContainText('Lesson completed')
  const readAll = page.getByRole('button', { name: 'Mark all read' })
  await readAll.click()
  await expect(readAll).toBeDisabled()
  await expect(page.getByRole('article')).toHaveCount(2)
})

test('English locale and notification preferences persist until the demo session ends', async ({
  page,
}) => {
  const account = page.getByRole('button', { name: 'Account', exact: true })
  await account.click()
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: /Language/ }).click()
  await dialog.getByRole('radio', { name: /United Kingdom/ }).check()
  const save = dialog.getByRole('button', { name: 'Save preferences' })
  await save.click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB')
  const settings = page.getByRole('button', { name: 'App preferences' })
  await settings.click()
  const orders = dialog.getByRole('switch', { name: 'Practice order alerts' })
  await orders.uncheck()
  await save.click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await account.click()
  await settings.click()
  await expect(orders).not.toBeChecked()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Security & data' }).click()
  await dialog.getByRole('button', { name: 'Sign out' }).click()
  await dialog.getByRole('button', { name: 'Confirm sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Session ended' })).toBeVisible()
})
