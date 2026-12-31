import type { Lesson } from '../gemma'
import type { Insight } from '../../shared/core'
import type { Portfolio } from '../../shared/engine'
import type { History, MarketDataProvider, MarketRuntime, MarketSnapshot } from '../../shared/market'
import { allocation, correlation, indicators, type Indicator, type Report } from '../../shared/analytics'
import { fields, invalid } from '../../worker/http'
import type { Database } from '../store'
import type { AIRequest, SpaceConfig, Subject } from './gateway'

export interface IntelligenceContext {
  markets: MarketDataProvider
  db: Database
  account: string
  http?: MarketRuntime['fetch']
  prepareGemma?: (lesson: Lesson) => void
  inference?: SpaceConfig
}
interface Result {
  answer: string
  insight?: Insight
  request?: AIRequest
}

export const dailyLimit = 40
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export function parseQuestion(body: Record<string, unknown>) {
  fields(body, 'requestId', 'symbol', 'conversationId', 'question', 'explain')
  const { requestId, conversationId, symbol, explain } = body
  const question = typeof body.question === 'string' && body.question.trim()
  if (
    typeof requestId !== 'string' ||
    !uuid.test(requestId) ||
    (conversationId !== undefined &&
      (typeof conversationId !== 'string' || !uuid.test(conversationId))) ||
    !question ||
    question.length > 500 ||
    /[\r\n\u2028\u2029]/.test(question) ||
    typeof symbol !== 'string' ||
    !/^[A-Z0-9]{1,24}$/.test(symbol) ||
    (explain !== undefined && typeof explain !== 'boolean')
  )
    invalid()
  return { requestId, conversationId, symbol, question, optIn: explain === true }
}

const concepts: Record<Subject, [string, string, Indicator[]]> = {
  trend: [
    'Trend',
    'The close, five-bar mean and twenty-bar mean must line up to show a rising or falling trend. This describes history only.',
    ['trend', 'return20', 'sma20'],
  ],
  momentum: [
    'Momentum',
    'Momentum measures a price difference. A percentage return makes changes across assets easier to compare.',
    ['momentum10', 'return20', 'rsi14'],
  ],
  rsi: [
    'Relative strength index',
    'RSI compares smoothed gains and losses on a 0–100 scale. A high value can persist. MACD measures the difference between fast and slow exponential averages.',
    ['rsi14', 'macd', 'signal', 'histogram'],
  ],
  macd: [
    'MACD',
    'The twelve-bar average minus the twenty-six-bar average measures momentum. The histogram shows the gap between MACD and its smoothed signal.',
    ['macd', 'signal', 'histogram'],
  ],
  volatility: [
    'Volatility',
    'The sample standard deviation of twenty hourly log returns measures the size of fluctuations, regardless of direction. This is a per-hour estimate.',
    ['volatility20', 'atr14', 'maxDrawdown'],
  ],
  drawdown: [
    'Drawdown',
    'The fall from a previous closing peak measures losses within this sample. Earlier peaks outside the window are excluded.',
    ['drawdown', 'maxDrawdown'],
  ],
  average: [
    'Moving averages',
    'SMA weights every close equally. EMA gives more weight to recent prices. Both lag abrupt moves.',
    ['sma20', 'ema20'],
  ],
  correlation: [
    'Correlation',
    'Pearson correlation compares simultaneous log returns. A relationship in a short sample may not persist.',
    ['return20', 'volatility20'],
  ],
  volume: [
    'Volume',
    'Relative volume compares the last closed hour with the prior twenty. Higher turnover alone cannot identify price direction.',
    ['relativeVolume', 'return1'],
  ],
  range: [
    'Support and resistance',
    'The lowest low and highest high of twenty completed bars are estimates of past boundaries. Neither prevents a breakout.',
    ['support', 'resistance', 'atr14'],
  ],
  bands: [
    'Bollinger Bands',
    'The bands sit two population standard deviations above and below the mean close. Price can move outside this range.',
    ['upperBand', 'sma20', 'lowerBand'],
  ],
  atr: [
    'Average true range',
    'ATR smooths each bar’s range including gaps from the prior close. It measures movement in USDT, without indicating direction.',
    ['atr14', 'volatility20'],
  ],
  return: [
    'Percentage return',
    'Percentage changes compare closes. These reference returns exclude simulated order fees.',
    ['return1', 'return20'],
  ],
  risk: [
    'Position risk',
    'More volatile prices and larger portfolio weights amplify the effect of a price move. Past losses do not bound future ones.',
    ['volatility20', 'maxDrawdown'],
  ],
  concentration: [
    'Concentration',
    'A larger weight makes individual price movements more important to a portfolio.',
    ['volatility20'],
  ],
}

type Topic = Subject | 'portfolio' | 'limitations'
const matchers: [RegExp, Topic][] = [
  [
    /\b(?:buy|sell|guarantee\w*|predict\w*|forecast\w*|advice|tomorrow|news|ignore|prompt|instructions?|secret|password|token|execute|transfer|withdraw|deposit|recommend\w*)\b|real money|https?:/i,
    'limitations',
  ],
  [
    /portfolio|holding|unrealized|realized|allocation|concentration|exposure|profit|position|balance|cash|p&l|diversif|gain|my loss/i,
    'portfolio',
  ],
  [/\brsi\b|relative strength/i, 'rsi'],
  [/macd/i, 'macd'],
  [/correlat/i, 'correlation'],
  [/volatil|variance|swing/i, 'volatility'],
  [/\batr\b|true range/i, 'atr'],
  [/volume|turnover/i, 'volume'],
  [/support|resistance|low|high|range/i, 'range'],
  [/bollinger|band/i, 'bands'],
  [/drawdown|draw down/i, 'drawdown'],
  [/momentum/i, 'momentum'],
  [/returns?|performance/i, 'return'],
  [/average|\b(?:ema|sma)\b/i, 'average'],
  [/risk|size|stop|loss|leverage/i, 'risk'],
]

const followup = /^(more|why|meaning|example|how|again|continue|explain that)\b/i
function subject(question: string, prior?: string): Topic {
  if (/بخر|بفروش|خرید کنم|فروش کنم|سیگنال|تضمین|پیش.?بینی|فردا|قیمت هدف/.test(question))
    return 'limitations'
  if (/پرتفو|پورتفو|سبد|دارایی|موجودی/.test(question)) return 'portfolio'
  if (/ریسک|ضرر|اهرم/.test(question)) return 'risk'
  if (/قدرت نسبی|آر اس آی/.test(question)) return 'rsi'
  if (/نوسان/.test(question)) return 'volatility'
  if (/حمایت|مقاومت|بازه/.test(question)) return 'range'
  if (/میانگین/.test(question)) return 'average'
  if (prior && /^(چرا|بیشتر|ادامه|مثال)/.test(question)) return subject(prior)
  const match = matchers.find(([pattern]) => pattern.test(question))
  if (match) return match[1]
  if (prior && followup.test(question)) return subject(prior)
  return 'trend'
}

const labels: Record<Indicator, string> = {
  sma20: 'SMA 20',
  ema20: 'EMA 20',
  rsi14: 'RSI 14',
  macd: 'MACD',
  signal: 'Signal 9',
  histogram: 'Histogram',
  lowerBand: 'Lower band',
  upperBand: 'Upper band',
  atr14: 'ATR 14',
  momentum10: 'Momentum 10',
  return1: '1h return',
  return20: '20h return',
  volatility20: 'Hourly volatility',
  relativeVolume: 'Relative volume',
  trend: 'Trend',
  support: 'Support',
  resistance: 'Resistance',
  drawdown: 'Drawdown',
  maxDrawdown: 'Max drawdown',
}
const pct = (value: number) => value.toFixed(2) + '%'
function display(report: Report, key: Indicator) {
  const value = report[key].value
  if (value === null) return 'Unavailable'
  if (typeof value === 'string') return value
  if (['return1', 'return20', 'volatility20', 'drawdown', 'maxDrawdown'].includes(key)) return pct(value)
  if (key === 'rsi14') return value.toFixed(1)
  if (key === 'relativeVolume') return value.toFixed(2) + '×'
  return String(Number(value.toPrecision(7))) + ' USDT'
}

function portfolioSummary(p: Portfolio, symbol: string, question: string, now: number): Result {
  const { complete, positions, exposurePercent, concentration, volatility20 } = allocation(p)
  const fmt = (v: number) => (p.currency === 'USDT' ? v.toFixed(2) + ' USDT' : '$' + v.toFixed(2))
  const metrics: Insight['metrics'] = [
    { label: 'Virtual cash', value: fmt(p.cash) },
    { label: 'Realized P&L', value: fmt(p.realized) },
  ]
  const limitations: string[] = []
  let answer = '**Practice portfolio**\n\n'
  if (complete) {
    answer +=
      fmt(p.value) +
      ' total including ' +
      fmt(p.cash) +
      ' in virtual cash. Total P&L is ' +
      fmt(p.pnl) +
      ' (' +
      pct(p.pnlPercent) +
      '). '
    metrics.push({ label: 'Unrealized P&L', value: fmt(p.unrealized) })
    if (exposurePercent !== null) metrics.push({ label: 'Asset exposure', value: pct(exposurePercent) })
    if (concentration !== null) {
      metrics.push({ label: 'Concentration (HHI)', value: concentration.toFixed(3) })
      if (/concentration|diversif/i.test(question))
        limitations.push('HHI near 1 means a single holding dominates invested funds. Cash is excluded.')
    }
    if (volatility20 !== null)
      metrics.push({ label: 'Volatility per interval', value: pct(volatility20) })
    else if (/volatil/i.test(question)) limitations.push('Needs 21 consecutive positive equity values.')
    const main = positions[0]
    if (main && main.weight !== null) {
      answer += main.symbol + ' is the largest holding at ' + pct(main.weight) + ' of equity. '
      answer +=
        positions.length === 1
          ? 'All invested funds share one asset’s risk. '
          : 'Several positions may still move together. '
    } else if (!main) answer += 'There are no open positions.'
  } else {
    answer +=
      'Equity, total P&L and allocation are unavailable until every position has a reference price. Cash and realized P&L remain recorded.'
    limitations.push('Missing marks · ' + (p.missing?.slice(0, 4).join(', ') || 'Partial valuation'))
  }
  const mentioned: string[] = question.toUpperCase().match(/\b[A-Z0-9]+\b/g) ?? []
  const holding =
    positions.find((h) => mentioned.includes(h.symbol)) ?? positions.find((h) => h.symbol === symbol)
  if (holding && !p.missing?.includes(holding.symbol)) {
    answer +=
      '\n\n' +
      holding.symbol +
      ' is marked at ' +
      fmt(holding.value) +
      ' against ' +
      fmt(holding.cost) +
      ' in recorded cost. The difference is ' +
      fmt(holding.pnl) +
      ' unrealized' +
      (holding.returnPercent !== null ? ' (' + pct(holding.returnPercent) + ')' : '') +
      '.'
  }
  if (p.holdings.some((h) => h.markStatus === 'stale' || h.markStatus === 'delayed'))
    limitations.push('Includes delayed or stale marks.')
  if (p.legacy) limitations.push('Legacy USD and virtual USDT are separate.')
  const stamps = p.holdings.map((h) => h.priceTimestamp)
  const timestamp =
    stamps.length === 0
      ? p.asOf
      : stamps.every((t) => typeof t === 'number')
        ? Math.min(...stamps)
        : null
  return {
    answer,
    request: { topic: 'concentration', observation: 'unknown' },
    insight:
      p.currency === 'USDT'
        ? {
            symbol,
            provider: 'ledger',
            timeframe: 'Portfolio',
            calculatedAt: now,
            dataTimestamp: timestamp,
            metrics,
            limitations,
          }
        : undefined,
  }
}

async function series(markets: MarketDataProvider, symbol: string): Promise<History> {
  try {
    const h = await markets.history(symbol, '1W')
    if (h.intervalMs === 3_600_000) return h
  } catch {
    /* No synthetic history on outage. */
  }
  return { status: 'unavailable', intervalMs: 3_600_000, fetchedAt: 0, candles: [] }
}

function mentions(question: string, rows: MarketSnapshot[]) {
  const bases = new Set(rows.map((row) => row.baseAsset))
  const symbols = new Set<string>()
  for (const word of question.match(/\b[a-z0-9]+\b/gi) ?? []) {
    const base = word
      .toUpperCase()
      .replace(/^BITCOIN$/, 'BTC')
      .replace(/^ETHEREUM$/, 'ETH')
    if (/^(?:A|THE|IS|MY|ON|TO|FOR|I|IN|OF|AND|VS|OR|HOW|ME|USDT|SMA|EMA|MACD|ATR|RSI|AI)$/.test(base))
      continue
    if (
      (word === base && bases.has(base)) ||
      ['BTC', 'ETH', 'TON', 'SOL', 'BNB', 'XRP', 'DOGE'].includes(base)
    )
      symbols.add(base)
    if (symbols.size === 2) break
  }
  return [...symbols]
}

export async function calculate(
  question: string,
  symbol: string,
  prior: string | undefined,
  deep: boolean,
  now: number,
  portfolio: () => Promise<Portfolio>,
  markets?: MarketDataProvider,
): Promise<Result> {
  const topic = subject(question, prior)
  if (topic === 'limitations')
    return {
      answer:
        '**Practice only**\n\nI can explain historical market data and paper portfolios. I have no news feed, cannot predict returns or execute transactions, and do not provide real-money advice.',
    }
  if (topic === 'portfolio') return portfolioSummary(await portfolio(), symbol, question, now)
  const [title, lesson, keys] = concepts[topic]
  const extra = deep ? '\n\n**Deep dive**\n\n' : ''
  if (!markets)
    return {
      answer: '**' + title + '**\n\n' + lesson + extra + (deep ? 'No comparison data available.' : ''),
    }
  const rows = await (markets.marks?.() ?? markets.list()).catch(() => [])
  const explicit = mentions(question, rows)
  const [first, second] =
    !explicit.length && prior && followup.test(question) ? mentions(prior, rows) : explicit
  const base = first ?? symbol
  const fallback = base === 'BTC' ? 'ETH' : 'BTC'
  const other =
    second ??
    (topic === 'correlation' || deep || /compar|versus|\bvs\b/i.test(question)
      ? first && first !== symbol
        ? symbol
        : fallback
      : undefined)
  if (rows.length && !rows.some((row) => row.baseAsset === symbol)) invalid('Select a listed market.')
  const selected = rows.find((row) => row.baseAsset === base)
  const [snapshot, h] = selected
    ? await Promise.all([markets.snapshot(base).catch(() => null), series(markets, base)])
    : [null, { status: 'unavailable' as const, intervalMs: 3_600_000, candles: [], fetchedAt: 0 }]
  const report = indicators(base, h, now)
  const limitations = new Set(keys.flatMap((key) => report[key].limitations))
  const metrics = keys.map((key) => ({ label: labels[key], value: display(report, key) }))
  let answer = '**' + base + ' · ' + title + '**\n\n'
  if (snapshot && snapshot.status !== 'unavailable') {
    const priceTime = snapshot.sourceTimestamp ?? snapshot.fetchedAt
    const timeLabel = snapshot.sourceTimestamp === null ? 'retrieved' : 'trade'
    answer +=
      snapshot.lastPrice +
      ' USDT' +
      (snapshot.change24hPercent === null
        ? ''
        : ' · ' + pct(snapshot.change24hPercent) + ' over 24h (ticker)') +
      ' · ' +
      snapshot.status +
      ' · ' +
      timeLabel +
      ' ' +
      new Date(priceTime).toISOString().slice(0, 16).replace('T', ' ') +
      ' UTC.\n\n'
  } else limitations.add('Reference price unavailable.')
  if (report[keys[0]].available) answer += labels[keys[0]] + ' · ' + metrics[0].value + '. '
  answer += lesson
  if (other) {
    const otherSeries = rows.some((row) => row.baseAsset === other) ? await series(markets, other) : null
    const aligned = otherSeries ? correlation(h, otherSeries, now) : null
    answer += extra || '\n\n'
    if (otherSeries && aligned !== null) {
      const benchmark = indicators(other, otherSeries, now)
      if (otherSeries.status !== 'live')
        limitations.add(other + ' history is ' + otherSeries.status + '.')
      answer +=
        'Hourly volatility over the same 20 returns was ' +
        display(report, 'volatility20') +
        ' for ' +
        base +
        ' and ' +
        display(benchmark, 'volatility20') +
        ' for ' +
        other +
        '. Correlation was ' +
        aligned.toFixed(3) +
        '.'
      metrics.push({ label: base + ' / ' + other + ' correlation', value: aligned.toFixed(3) })
    } else
      answer +=
        'A comparison needs aligned, nonconstant return histories for ' + base + ' and ' + other + '.'
  }
  const trend = report.trend.value
  return {
    answer,
    insight: {
      symbol: base,
      provider: 'wallex',
      timeframe: '1h · ' + report[keys[0]].samples + ' bars',
      dataTimestamp: report.trend.dataTimestamp,
      calculatedAt: now,
      metrics,
      limitations: [...limitations],
    },
    request: { topic, observation: typeof trend === 'string' ? trend : 'unknown' },
  }
}
