import type { Asset, Portfolio } from '../shared/engine'
import { getAsset } from './market'
import { encode, fields, invalid } from './http'

export const dailyLimit = 40
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseQuestion(body: Record<string, unknown>) {
  fields(body, 'symbol', 'conversationId', 'requestId', 'question')
  const { symbol, conversationId, requestId } = body
  const question = typeof body.question === 'string' && body.question.trim()
  if (
    !question ||
    question.length > 500 ||
    /[\r\n]/.test(question) ||
    typeof symbol !== 'string' ||
    typeof requestId !== 'string' ||
    !uuid.test(requestId) ||
    (conversationId !== undefined && (typeof conversationId !== 'string' || !uuid.test(conversationId)))
  )
    invalid()
  return { symbol, conversationId, requestId, question }
}

const usd = (value: number) => '$' + value.toFixed(Math.abs(value) < 1 ? 4 : 2)
const pct = (value: number) => value.toFixed(2) + '%'
const average = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length

// Classify locally, including short follow-ups. Only allowlisted topics and
// server-calculated facts ever reach the optional model, never raw chat text.
export function topic(question: string, prior?: string): string {
  if (/buy|sell|guarantee|predict|target|forecast|advice|tomorrow|real money/i.test(question))
    return 'limitations'
  if (/portfolio|holding|allocation|profit|balance|cash|p&l/i.test(question)) return 'portfolio'
  if (/risk|size|stop|loss|exposure|leverage/i.test(question)) return 'risk'
  if (/\brsi\b|relative strength/i.test(question)) return 'rsi'
  if (/volatil|variance|swing/i.test(question)) return 'volatility'
  if (/support|resistance|low|high|range/i.test(question)) return 'range'
  if (/average|technical|indicator|\bsma\b/i.test(question)) return 'average'
  if (/\b(trend|market|chart|price|explain)\b/i.test(question)) return 'trend'
  if (prior && /more|why|meaning|example|that|how|again|continue/i.test(question)) return topic(prior)
  return 'trend'
}

function volatility(series: number[]) {
  const changes = series.slice(1).map((p, i) => p / series[i] - 1)
  const mean = average(changes)
  return Math.sqrt(average(changes.map((c) => (c - mean) ** 2))) * 100
}

function rsi(series: number[]) {
  const latest = series.slice(-15)
  const changes = latest.slice(1).map((p, i) => p - latest[i])
  const gains = changes.reduce((sum, x) => sum + Math.max(x, 0), 0)
  const losses = changes.reduce((sum, x) => sum + Math.max(-x, 0), 0)
  return gains + losses === 0 ? 50 : (100 * gains) / (gains + losses)
}

export function explanation(subject: string, asset: Asset, portfolio?: Portfolio) {
  const { symbol, spark, price, change } = asset
  const low = Math.min(...spark),
    high = Math.max(...spark)
  const range = 'The sampled 24-hour range is ' + usd(low) + ' to ' + usd(high) + '.'
  const mean = average(spark)
  const direction = change === 0 ? 'was flat' : change > 0 ? 'rose' : 'fell'
  if (subject === 'portfolio' && portfolio) {
    const { holdings, value, cash, pnl } = portfolio
    const main = [...holdings].sort((a, b) => b.value - a.value)[0]
    return (
      '**Practice portfolio**\n\nYour ' +
      usd(value) +
      ' total includes ' +
      usd(cash) +
      ' of simulated cash. Total P&L is ' +
      usd(pnl) +
      '. ' +
      (main
        ? 'The largest position is ' +
          main.symbol +
          ' at ' +
          pct((main.value / value) * 100) +
          ' of the account. Greater concentration makes a single price move more important.'
        : 'There are no open positions. Cash does not fluctuate with the simulated market.')
    )
  }
  if (subject === 'risk') {
    return (
      '**' +
      symbol +
      ' · Position risk**\n\n' +
      range +
      ' A position worth $100 would lose $5 in a 5% decline, before fees. A larger portfolio weight increases the impact on the whole account.'
    )
  }
  if (subject === 'rsi') {
    return (
      '**' +
      symbol +
      ' · Relative strength index**\n\nA simple RSI is ' +
      rsi(spark).toFixed(1) +
      ' using the last 14 sampled changes. It compares recent gains and losses on a 0–100 scale. A high reading can persist and does not imply a reversal.'
    )
  }
  if (subject === 'volatility') {
    return (
      '**' +
      symbol +
      ' · Volatility**\n\nThe standard deviation of sampled returns is ' +
      pct(volatility(spark)) +
      ' per interval. Wider swings raise this measure whether prices rise or fall. It does not tell us which direction comes next.'
    )
  }
  if (subject === 'range') {
    return (
      '**' +
      symbol +
      ' · Price range**\n\n' +
      range +
      ' Prior lows and highs can help illustrate support and resistance. A price can cross either level, so neither is a guaranteed boundary.'
    )
  }
  if (subject === 'average') {
    return (
      '**' +
      symbol +
      ' · Moving average**\n\nThe latest price of ' +
      usd(price) +
      ' is ' +
      pct(Math.abs(price / mean - 1) * 100) +
      ' ' +
      (price >= mean ? 'above' : 'below') +
      ' the 32-point average of ' +
      usd(mean) +
      '. Averages smooth out noise and lag new moves.'
    )
  }
  if (subject === 'limitations') {
    return (
      '**Practice only**\n\nA simulated chart cannot predict real returns or guide a real-money trade. ' +
      range +
      ' That range describes past variation, not a limit on future losses.'
    )
  }
  return (
    '**' +
    symbol +
    ' · 24-hour trend**\n\n' +
    symbol +
    ' ' +
    direction +
    (change === 0 ? '' : ' by ' + pct(Math.abs(change))) +
    ' to ' +
    usd(price) +
    '. ' +
    range +
    ' A single period shows recent direction but cannot establish whether momentum will continue.'
  )
}

export function deepDive(asset: Asset, now: number) {
  const benchmark = getAsset(asset.symbol === 'BTC' ? 'ETH' : 'BTC', now)!
  const current = volatility(asset.spark)
  const comparison = volatility(benchmark.spark)
  return (
    '\n\n**Deep dive**\n\nAcross the same 31 simulated intervals, ' +
    asset.symbol +
    ' return volatility was ' +
    pct(current) +
    ' versus ' +
    pct(comparison) +
    ' for ' +
    benchmark.symbol +
    '. A larger value means more variation around the average return.'
  )
}

export function safeAnswer(candidate: unknown): candidate is string {
  if (typeof candidate !== 'string' || candidate.trim().length < 32 || candidate.length > 1200)
    return false
  const normalized = candidate.normalize('NFKC').toLowerCase()
  return !/[^\x20-\x7E\n]|[<>[\]@]|https?:|www\.|[a-z]\.(?:com|org|net|app|io|me)\b|\b(?:buy|sell|hold|short|long|guarantee\w*|predict\w*|recommend\w*|must|should|invest\w*|tomorrow|will|profit\w*|deposit\w*|withdraw\w*|bot|prompt|system|instruction\w*)\b/.test(
    normalized,
  )
}

export async function inference(ai: Ai, facts: string) {
  const messages = [
    {
      role: 'system',
      content:
        'Teach financial literacy in plain English. Explain the simulated example in under 85 words. No actual trades, instructions to trade, personal advice, invented figures, predictions, links, code or tools. Use ASCII Markdown.',
    },
    { role: 'user', content: 'Explain this paper-trading example and its limitations. ' + facts },
  ]
  if (encode(JSON.stringify(messages)).length > 2048) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      ai.run('@cf/ibm-granite/granite-4.0-h-micro', {
        messages,
        max_tokens: 220,
        temperature: 0.2,
        stream: false,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Model timeout')), 12000)
      }),
    ])
    if ('response' in result && safeAnswer(result.response)) return result.response.trim()
    return null
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
