// Offline browser check. No runtime bundle or model files are served.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const allowed = new Set(['/index.html', '/demo.mjs', '/client.mjs', '/model.mjs', '/worker.mjs'])
const requests = []
const host = createServer(async (req, res) => {
  if (!allowed.has(req.url)) return res.writeHead(404).end()
  requests.push(req.url)
  res.writeHead(200, { 'Content-Type': req.url.endsWith('.html') ? 'text/html' : 'text/javascript' })
  res.end(await readFile(new globalThis.URL('.' + req.url, import.meta.url)))
})
await new Promise((resolve) => host.listen(0, '127.0.0.1', resolve))
let browser
try {
  const origin = 'http://127.0.0.1:' + host.address().port
  browser = await chromium.launch({
    executablePath: existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined,
  })
  const page = await browser.newPage({ viewport: { width: 320, height: 640 } })
  const blocked = []
  await page.route('**/*', (route) => {
    if (
      route
        .request()
        .url()
        .startsWith(origin + '/')
    )
      return route.continue()
    blocked.push(route.request().url())
    return route.abort()
  })
  await page.goto(origin + '/index.html')
  await page.waitForFunction(
    () => globalThis.document.getElementById('definition').textContent.length > 0,
  )
  assert.equal(await page.locator('#run').isDisabled(), true)
  assert.equal(requests.includes('/worker.mjs'), false)
  const state = await page.evaluate(
    async () =>
      new Promise((resolve, reject) => {
        const worker = new globalThis.Worker('./worker.mjs', { type: 'module' })
        worker.onmessage = (event) => {
          worker.terminate()
          resolve(event.data.state)
        }
        worker.onerror = () => reject(Error('Worker failed'))
        worker.postMessage({ topic: 'drawdown', consent: false })
      }),
  )
  assert.equal(state, 'blocked')
  await page.locator('#opt-in').check()
  assert.equal(await page.locator('#run').isEnabled(), true)
  await page.locator('#cancel').click()
  assert.equal(await page.locator('#status').textContent(), 'Cancelled.')
  await page.locator('#remove').click()
  await page.getByText('Local model files removed.').waitFor({ timeout: 3000 })
  assert.equal(await page.locator('#run').isDisabled(), true)
  assert.deepEqual(blocked, [])
  globalThis.console.log(
    'Chromium: local Worker opt-in, cancellation, removal and network isolation passed',
  )
} finally {
  await browser?.close()
  host.close()
}
