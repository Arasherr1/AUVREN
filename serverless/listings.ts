import { marketRanges, type Asset, type MarketDetail, type Markets } from '../shared/engine'
import type { MarketDataProvider, MarketSnapshot } from '../shared/market'
import { ApiError, invalid } from '../worker/http'

function view(snapshot: MarketSnapshot, favorites: string[]): Asset {
  return {
    snapshot,
    symbol: snapshot.baseAsset,
    name: snapshot.name,
    category: 'Crypto',
    // Rounded projections are for rendering only. Prices used in orders never pass through here.
    price: Number(snapshot.lastPrice),
    change: snapshot.change24hPercent ?? 0,
    spark: snapshot.spark ?? [],
    favorite: favorites.includes(snapshot.baseAsset),
  }
}

export async function listing(
  path: string,
  favorites: string[],
  provider: MarketDataProvider,
): Promise<Markets | MarketDetail> {
  if (path === '/api/markets') {
    const rows = await provider.list()
    return {
      provider: 'wallex',
      assets: rows.map((row) => view(row, favorites)),
      favorites,
      asOf: rows[0]?.fetchedAt ?? Date.now(),
    }
  }
  const match = /^\/api\/markets\/([A-Z0-9]{1,20})(?:\?range=([1-9][HDWMY]))?$/.exec(path)
  if (!match) invalid()
  const [, base, requested = '1D'] = match
  const range = marketRanges.find((x) => x === requested)
  if (!range) invalid()
  const [snapshot, history] = await Promise.all([provider.snapshot(base), provider.history(base, range)])
  if (!snapshot) throw new ApiError(404, 'NO_MARKET', 'Wallex market unavailable.')
  return {
    asset: view(snapshot, favorites),
    history,
    points: history.candles.map((c) => Number(c.close)),
    asOf: snapshot.fetchedAt,
  }
}
