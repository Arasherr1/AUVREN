import type { MarketRange } from '../../shared/engine'
import type {
  History,
  MarketDataProvider,
  MarketRuntime,
  MarketSnapshot,
  Candle,
} from '../../shared/market'
import { read } from './cache'
import { catalogue, candles, depth, historyQuery, trades, windows } from './wallex'

const ttl = { catalogue: 12, trades: 5, depth: 15, minutes: 30, hours: 90, days: 120 }
const maxTradeAge = 30_000
const maxFetchAge = 15_000
const staleTradeAge = 300_000

function pack({ time, open, high, low, close, volume, final }: Candle) {
  return [time, open, high, low, close, volume, final] as const
}
function unpack([time, open, high, low, close, volume, final]: ReturnType<typeof pack>): Candle {
  return { time, open, high, low, close, volume, final }
}

async function series(runtime: MarketRuntime, symbol: string, range: MarketRange): Promise<History> {
  const requestedAt = Date.now()
  const { intervalMs, from, path } = historyQuery(symbol, range, requestedAt)
  const result = await read(runtime, {
    key: 'history:' + symbol + ':' + range,
    path,
    ttl: intervalMs === 60_000 ? ttl.minutes : intervalMs === 3_600_000 ? ttl.hours : ttl.days,
    parse: (body) => {
      // A slow response cannot finalize a candle that was open at the query cutoff.
      const values = candles(body, from, requestedAt, intervalMs)
      if (!values.length) throw new Error('Empty history')
      return values.map(pack)
    },
  })
  if (!result) return { intervalMs, fetchedAt: 0, status: 'unavailable', candles: [] }
  const values = result.data.map(unpack)
  const last = values[values.length - 1]
  return {
    intervalMs,
    fetchedAt: result.fetchedAt,
    candles: values,
    status: result.stale || Date.now() - last.time > 2 * intervalMs ? 'stale' : 'delayed',
  }
}

// Do not let a missing interval become a continuous sparkline. Keep only
// consecutive, completed hourly closes ending at the last verified close.
function spark(history: History) {
  const prices: number[] = []
  let next: number | null = null
  for (const candle of history.candles) {
    if (!candle.final) continue
    if (next !== null && candle.time !== next) prices.length = 0
    prices.push(Number(candle.close))
    next = candle.time + history.intervalMs
  }
  return prices.length >= 2 ? prices : []
}

type Sparks = Record<string, { at: number; prices: number[] }>
async function sparklines(runtime: MarketRuntime, assets: MarketSnapshot[]) {
  if (!assets.length || assets[0].status === 'stale') return assets
  const cache = runtime.cache
  const key = 'wallex:2:sparks'
  // Completed hourly closes remain usable within the same hour. Fill two
  // more charts per shared lease instead of limiting coverage to the top 12.
  const hourStart = Math.floor(Date.now() / 3600000) * 3600000
  const lifetime = 900
  try {
    const previous = ((await cache.get(key)) as Sparks | null) ?? {}
    const sparks: Sparks = {}
    for (const { providerId: id } of assets) {
      if (
        previous[id] &&
        previous[id].at >= hourStart &&
        Date.now() - previous[id].at < (previous[id].prices.length ? lifetime : ttl.hours) * 1000
      )
        sparks[id] = previous[id]
    }
    const pending = assets.filter((m) => !sparks[m.providerId]).slice(0, 2)
    if (pending.length && (await cache.add(key + ':lock', 1, { ttl: ttl.catalogue }))) {
      await Promise.all(
        pending.map(async ({ providerId: id }) => {
          const history = await series(runtime, id, '1D')
          sparks[id] = {
            at: history.status === 'delayed' ? history.fetchedAt : Date.now(),
            prices: history.status === 'delayed' ? spark(history) : [],
          }
        }),
      )
      // Stay within the Telegram JSON value limit even on long price decimals.
      if (JSON.stringify(sparks).length <= 63000) await cache.set(key, sparks, { ttl: lifetime })
    }
    return assets.map((asset) => ({ ...asset, spark: sparks[asset.providerId]?.prices ?? [] }))
  } catch {
    // Optional chart warming must never hide the market list.
    return assets
  }
}

export function createMarket(runtime: MarketRuntime) {
  async function markets(): Promise<MarketSnapshot[]> {
    const result = await read(runtime, {
      key: 'catalogue',
      path: '/hector/web/v1/markets',
      ttl: ttl.catalogue,
      parse: (body, now) => {
        const items = catalogue(body, now)
        if (!items.length) throw new Error('Empty catalogue')
        return items
      },
    })
    if (!result) return []
    return result.stale || Date.now() - result.fetchedAt >= maxFetchAge
      ? result.data.map((item) => ({ ...item, status: 'stale', enabled: false }))
      : result.data
  }

  async function lookup(base: string) {
    if (typeof base !== 'string' || !/^[A-Z0-9]{1,20}$/.test(base)) return null
    return (await markets()).find((item) => item.baseAsset === base) ?? null
  }

  function latest(symbol: string) {
    return read(runtime, {
      key: 'trades:' + symbol,
      path: `/v1/trades?symbol=${symbol}`,
      ttl: ttl.trades,
      parse: (body, now) => {
        const results = trades(body, symbol, now)
        if (!results.length) throw new Error('No trades')
        return results
      },
    })
  }

  const provider: MarketDataProvider = {
    async list() {
      return sparklines(runtime, await markets())
    },
    async snapshot(base) {
      const asset = await lookup(base)
      if (!asset) return null
      const result = await latest(asset.providerId)
      if (!result) return { ...asset, enabled: false }
      const trade = result.data[0]
      const now = Date.now()
      const age = now - trade.timestamp
      const stale =
        result.stale ||
        asset.status === 'stale' ||
        now - asset.fetchedAt >= maxFetchAge ||
        now - result.fetchedAt >= maxFetchAge ||
        age >= staleTradeAge ||
        age < -5000
      const decimals = trade.price.split('.')[1]?.length ?? 0
      const aligned = asset.pricePrecision !== null && decimals <= asset.pricePrecision
      const status = stale ? 'stale' : age < maxTradeAge && aligned ? 'live' : 'delayed'
      return {
        ...asset,
        status,
        enabled: asset.enabled && status === 'live',
        catalogueFetchedAt: asset.fetchedAt,
        fetchedAt: result.fetchedAt,
        sourceTimestamp: trade.timestamp,
        lastPrice: trade.price,
      }
    },
    async history(base, range) {
      if (!Object.hasOwn(windows, range)) throw new Error('Unsupported range')
      const asset = await lookup(base)
      if (!asset)
        return {
          candles: [],
          intervalMs: windows[range].intervalMs,
          fetchedAt: 0,
          status: 'unavailable',
        }
      return series(runtime, asset.providerId, range)
    },
  }
  return {
    ...provider,
    marks: markets,
    // For bounded, explicit reads. Neither the depth nor the catalogue
    // ticker has a documented exchange timestamp suitable for a fill.
    async recentTrades(base: string) {
      const asset = await lookup(base)
      return asset ? latest(asset.providerId) : null
    },
    async orderBook(base: string) {
      const asset = await lookup(base)
      if (!asset) return null
      return read(runtime, {
        key: 'depth:' + asset.providerId,
        path: `/v1/depth?symbol=${asset.providerId}`,
        ttl: ttl.depth,
        parse: depth,
      })
    },
  }
}
