import type { MarketRange } from '../../shared/engine'
import { durationMs } from '../../shared/engine'
import type { Candle, MarketSnapshot } from '../../shared/market'

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour
export const windows = {
  '1H': { resolution: '1', intervalMs: minute },
  '4H': { resolution: '1', intervalMs: minute },
  '1D': { resolution: '60', intervalMs: hour },
  '1W': { resolution: '60', intervalMs: hour },
  '1M': { resolution: '1D', intervalMs: day },
  '1Y': { resolution: '1D', intervalMs: day },
} satisfies Record<MarketRange, { resolution: string; intervalMs: number }>

// Wallex also lists tokenized stocks, funds and metals. The catalogue has no reliable
// asset-class flag. Review new base symbols before admitting them, even for spot.
const crypto = new Set(
  `
  1BBABYDOGE 1INCH A AAVE ADA AIOZ AIXBT ALGO ALICE APE API3 ARB ASTER ATOM AVAX BANK
  BCH BIO BNB BONK BTC CAKE CATI CGPT CHZ COOKIE CRV DASH DEXE DOGE DOGS DOT EGLD EIGEN
  ELON ENA ENJ ETC ETH FET FIL FLOKI FORM GALA GIGGLE GRAM GRT HBAR HMSTR HYPE ICP IMX
  JST KAS KMNO LINK LTC MAGIC MAJOR MASK MEME MMT MNT MOG NEAR NEIRO NOT ONDO ONE OSMO
  PENGU PEOPLE PEPE POL PROVE PUMP QNT RENDER RUNE S SAFE SAHARA SAND SEI SHIB SKL SKY
  SLP SNX SOL STRK SUI SUPER SYRUP TAO TNSR TRX TURBO UNI USDC W WLD XLM XPL XRP ZEC ZEN
  SUSHI KAIA MORPHO UMA VIRTUAL MANA TRB 2Z MET LRC FLR IO NEXO MEMEFI GMT MDT LINEA BAND
  APT HOT ETHFI WBTC CELR AGLD AVNT BOME KAITO BICO TON JUP TIA ZIL AXS USDS TOSHI ZORA
  ZRX XTZ XMR AERO BAT ATH PPLTON FLOW AEVO MOVE NMR EDU LAYER PYTH T ORCA RAY CVC YFI
  SOON JASMY LPT CVX CAT KITE POLS BTTC WIF DYDX
`
    .trim()
    .split(/\s+/),
)

type Row = Record<string, unknown>
function row(input: unknown): Row {
  if (input && typeof input === 'object' && !Array.isArray(input)) return input as Row
  return {}
}
function result(input: unknown): Row {
  if (row(input).success !== true) throw new Error('Unsuccessful Wallex response')
  return row(row(input).result)
}
function bounded(input: unknown, limit: number): unknown[] {
  if (!Array.isArray(input) || input.length > limit) throw new Error('Invalid Wallex array')
  return input
}

// Never route an IEEE-754 number through the settlement path. Provider prices
// must be decimal strings, including prices with trailing zero padding.
export function decimal(value: unknown, allowZero = false): string | null {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,17})(?:\.\d{1,36})?$/.test(value)) return null
  const [integer, fraction = ''] = value.split('.')
  const digits = fraction.replace(/0+$/, '')
  if (digits.length > 18 || (!allowZero && integer === '0' && !digits)) return null
  return digits ? integer + '.' + digits : integer
}

// Book levels and volume can be JSON numbers. They are display-only.
function metric(value: unknown, allowZero = false) {
  if (typeof value !== 'number') return decimal(value, allowZero)
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return null
  const text = String(value)
  const tiny = /^(\d)(?:\.(\d+))?e-(\d+)$/.exec(text)
  return decimal(tiny ? '0.' + '0'.repeat(+tiny[3] - 1) + tiny[1] + (tiny[2] ?? '') : text, allowZero)
}
function precision(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 18 ? value : null
}
function change(value: unknown) {
  if (typeof value === 'string' && /^-?\d{1,9}(\.\d{1,18})?$/.test(value)) value = Number(value)
  return typeof value === 'number' && Number.isFinite(value) && value >= -100 && value < 1e9
    ? value
    : null
}

export function catalogue(input: unknown, fetchedAt: number): MarketSnapshot[] {
  const markets = bounded(result(input).markets, 2000)
  const seen = new Set<string>()
  const items = new Map<string, { asset: MarketSnapshot; turnover: number }>()
  for (const entry of markets) {
    const m = row(entry)
    const base = m.base_asset
    if (
      typeof base !== 'string' ||
      !crypto.has(base) ||
      m.quote_asset !== 'USDT' ||
      m.symbol !== base + 'USDT'
    )
      continue
    if (seen.has(base)) {
      items.delete(base)
      continue
    }
    seen.add(base)
    const lastPrice = decimal(m.price)
    if (m.is_spot !== true || m.is_usdt_based === false || !lastPrice) continue
    const name =
      typeof m.en_base_asset === 'string' && /^[A-Za-z0-9 .()+_-]{1,48}$/.test(m.en_base_asset)
        ? m.en_base_asset.trim() || base
        : base
    if (/tokenized|commodity|stock|\betf\b/i.test(name)) continue
    const pricePrecision = precision(m.price_precision)
    const quantityPrecision = precision(m.amount_precision)
    items.set(base, {
      turnover: Number(metric(m.quote_volume_24h, true) ?? 0),
      asset: {
        instrumentId: 'wallex:' + m.symbol,
        provider: 'wallex',
        providerId: m.symbol,
        baseAsset: base,
        quoteAsset: 'USDT',
        name,
        pricePrecision,
        quantityPrecision,
        enabled: pricePrecision !== null && quantityPrecision !== null,
        lastPrice,
        change24hPercent: change(m.change_24h),
        high24h: decimal(m.highest_24h_price),
        low24h: decimal(m.lowest_24h_price),
        volume24h: metric(m.volume_24h, true),
        sourceTimestamp: null,
        fetchedAt,
        status: 'delayed',
      },
    })
  }
  return [...items.values()]
    .sort((a, b) => b.turnover - a.turnover || (a.asset.baseAsset < b.asset.baseAsset ? -1 : 1))
    .slice(0, 128)
    .map((item) => item.asset)
}

export interface Trade {
  price: string
  quantity: string
  timestamp: number
}
function tradeTimestamp(value: unknown) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value))
    return null
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
    ? time
    : null
}
export function trades(input: unknown, symbol: string, now: number): Trade[] {
  const entries = bounded(result(input).latestTrades, 500)
  const trades = entries.map((entry) => {
    const t = row(entry)
    const price = decimal(t.price)
    const quantity = decimal(t.quantity)
    const timestamp = tradeTimestamp(t.timestamp)
    // A malformed first entry cannot authorize execution at the next older price.
    if (t.symbol !== symbol || !price || !quantity || !timestamp || timestamp > now + 5000)
      throw new Error('Invalid trade')
    return { price, quantity, timestamp }
  })
  return trades.sort((a, b) => b.timestamp - a.timestamp).slice(0, 20)
}

export function depth(input: unknown) {
  function levels(input: unknown) {
    return bounded(input, 500)
      .slice(0, 20)
      .map((entry) => {
        const price = metric(row(entry).price)
        const quantity = metric(row(entry).quantity)
        if (!price || !quantity) throw new Error('Invalid depth')
        return { price, quantity }
      })
  }
  const { ask, bid } = result(input)
  return { ask: levels(ask), bid: levels(bid) }
}

export function historyQuery(symbol: string, range: MarketRange, now: number) {
  const { resolution, intervalMs } = windows[range]
  const from = now - (now % intervalMs) - durationMs[range]
  return {
    from,
    intervalMs,
    path: `/v1/udf/history?symbol=${symbol}&resolution=${resolution}&from=${from / 1000}&to=${Math.floor(now / 1000)}` as const,
  }
}

function scaled(value: string) {
  const [whole, fractional = ''] = value.split('.')
  return BigInt(whole + fractional.padEnd(18, '0'))
}
export function candles(input: unknown, from: number, now: number, intervalMs: number): Candle[] {
  const data = row(input)
  if (data.s !== 'ok') throw new Error('History unavailable')
  const [t, o, h, l, c, v] = ['t', 'o', 'h', 'l', 'c', 'v'].map((key) => bounded(data[key], 512))
  if ([o, h, l, c, v].some((a) => a.length !== t.length)) throw new Error('Unaligned history')
  const rows = new Map<number, Candle | null>()
  for (const [i, epoch] of t.entries()) {
    if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch)) continue
    const time = epoch * 1000
    if (time < from || time > now) continue
    if (time % intervalMs !== 0) throw new Error('Wrong history resolution')
    const open = decimal(o[i]),
      high = decimal(h[i]),
      low = decimal(l[i]),
      close = decimal(c[i])
    const volume = metric(v[i], true)
    if (!open || !high || !low || !close || (v[i] !== null && volume === null)) continue
    if ([open, close].some((p) => scaled(p) < scaled(low) || scaled(p) > scaled(high))) continue
    const candle = { time, open, high, low, close, volume, final: time + intervalMs <= now }
    const previous = rows.get(time)
    rows.set(
      time,
      previous === undefined || JSON.stringify(previous) === JSON.stringify(candle) ? candle : null,
    )
  }
  return [...rows.values()].filter((c): c is Candle => !!c).sort((a, b) => a.time - b.time)
}
