// Manual smoke test only. CI never calls external market endpoints.
import { build } from 'esbuild'
import { performance } from 'node:perf_hooks'

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  console.error('برای آزمون عمومی از node --use-env-proxy scripts/smoke-wallex.mjs --live استفاده کنید.')
  process.exit(2)
}

const result = await build({
  entryPoints: ['serverless/market/wallex.ts'],
  bundle: true,
  platform: 'neutral',
  format: 'esm',
  write: false,
})
const { catalogue, trades, depth, historyQuery, candles } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64')
)
let calls = 0
async function get(path) {
  if (++calls > 6) throw Error()
  const start = performance.now()
  const response = await fetch('https://api.wallex.ir' + path, {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(8000),
  })
  const cap = calls === 1 ? 1_500_000 : 128_000
  console.log(path, 'HTTP', response.status)
  if (response.status !== 200 || Number(response.headers.get('content-length')) > cap) throw Error()
  let size = 0
  const chunks = []
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > cap) throw Error()
    chunks.push(chunk)
  }
  console.log(
    Math.round(performance.now() - start),
    'ms',
    size,
    'bytes',
    response.headers.get('cache-control'),
  )
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

try {
  console.log(new Date().toISOString())
  const assets = catalogue(await get('/hector/web/v1/markets'), Date.now())
  if (!assets.some((m) => m.providerId === 'BTCUSDT')) throw Error()
  console.log('تعداد بازارهای رمزارزی پذیرفته‌شده', assets.length)
  const recent = trades(await get('/v1/trades?symbol=BTCUSDT'), 'BTCUSDT', Date.now())
  if (!recent.length) throw Error()
  console.log('سن آخرین معامله به ثانیه', (Date.now() - recent[0].timestamp) / 1000)
  const book = depth(await get('/v1/depth?symbol=BTCUSDT'))
  if (!book.ask.length || !book.bid.length) throw Error()
  console.log('تعداد سطوح خوانده‌شده در دو سمت', book.ask.length, book.bid.length)
  for (const range of ['1H', '1W', '1Y']) {
    const { path, intervalMs, from } = historyQuery('BTCUSDT', range, Date.now())
    const series = candles(await get(path), from, Date.now(), intervalMs)
    if (!series.length) throw Error()
    console.log('کندل‌های نهایی و کل', series.filter((c) => c.final).length, series.length)
  }
} catch {
  console.error('آزمون شبکه یا اعتبارسنجی پاسخ والکس در درخواست شماره', calls, 'متوقف شد.')
  process.exitCode = 1
}
