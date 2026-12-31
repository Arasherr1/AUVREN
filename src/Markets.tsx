import { useState } from 'react'
import {
  ArrowRight,
  Bell,
  ChartNoAxesColumnIncreasing,
  ChevronRight,
  Search,
  Star,
  X,
} from 'lucide-react'
import type { Asset } from '../shared/engine'
import { api, useApp, pct, money, price, tone, signed } from './app'
import { Header, Segments, State, Sparkline, Coin, Glyph } from './ui'

function Badge({ change }: { change: number }) {
  return <span className={'delta ' + tone(change)}>{pct(change)}</span>
}

export function StarButton({ asset }: { asset: Asset }) {
  const { refresh, toast } = useApp()
  const [busy, setBusy] = useState(false)
  async function toggle() {
    setBusy(true)
    try {
      const result = await api<{ favorite: boolean }>('/api/watchlist', {
        symbol: asset.symbol,
        favorite: !asset.favorite,
      })
      refresh()
      toast(asset.symbol + (result.favorite ? ' added to watchlist' : ' removed from watchlist'))
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      className="icon-btn star"
      aria-label={`Favorite ${asset.symbol}`}
      aria-pressed={asset.favorite}
      onClick={toggle}
      disabled={busy}
    >
      <Star size={19} fill={asset.favorite ? 'currentColor' : 'none'} />
    </button>
  )
}
export function AssetRow({
  asset: a,
  favorite = false,
  onSelect,
}: {
  asset: Asset
  favorite?: boolean
  onSelect?: (symbol: string) => void
}) {
  const { go } = useApp()
  return (
    <div className="card market-row">
      {favorite && <StarButton asset={a} />}
      <button
        className="market-item"
        onClick={() => (onSelect ? onSelect(a.symbol) : go('trade', a.symbol))}
      >
        <Coin symbol={a.symbol} />
        <span className="pair">
          <b>
            {a.symbol} <span>/ USD</span>
          </b>
          <small>{a.name}</small>
        </span>
        <span className="quote">
          <b>{price(a.price)}</b>
          <Badge change={a.change} />
        </span>
        <Sparkline data={a.spark} color={a.change < 0 ? '#ff767b' : favorite ? '#34db99' : '#22bcff'} />
      </button>
    </div>
  )
}
export function Home() {
  const { assets, go } = useApp()
  const [a] = assets
  const watch = assets.filter((a) => a.favorite)
  const trending = [...assets].sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 3)
  const delta = a.price - a.price / (1 + a.change / 100)
  const up = assets.filter((a) => a.change > 0).length
  const theme =
    up / assets.length > 0.66
      ? 'Buyers lead the session'
      : up / assets.length < 0.34
        ? 'Most markets are down'
        : 'Momentum is mixed'
  return (
    <>
      <Header mode="center" title="Explore markets" />
      <button className="card hero" onClick={() => go('trade', a.symbol)}>
        <h2>Market pulse</h2>
        <span className="subpair">
          <Coin symbol={a.symbol} size={21} />
          {a.symbol} / USD · Simulated
        </span>
        <div className="pulse">
          <div>
            <strong>{price(a.price)}</strong>
            <div className="flex items-center gap-2">
              <Badge change={a.change} />
              <span>
                {signed(delta)}
                {money(delta)}
              </span>
            </div>
          </div>
          <div className="pulse-chart">
            <Sparkline data={a.spark} />
            <small>Past 24 hours</small>
          </div>
        </div>
      </button>
      <div className="shortcuts">
        <button onClick={() => go('trade')}>
          <span>
            <Glyph name="trade" size={29} />
          </span>
          Trade
        </button>
        <button onClick={() => go('markets')}>
          <span>
            <ChartNoAxesColumnIncreasing strokeWidth={3} size={27} />
          </span>
          Markets
        </button>
        <button onClick={() => go('notifications')}>
          <span>
            <Bell size={26} />
          </span>
          Alerts
        </button>
      </div>
      <button className="card brief" onClick={() => go('ai', a.symbol)}>
        <span className="brief-glyph">
          <Glyph name="ai" size={26} />
        </span>
        <div>
          <small>AI briefing</small>
          <h3>{theme}</h3>
          <p>
            {a.symbol} is {a.change >= 0 ? 'up' : 'down'} {Math.abs(a.change).toFixed(2)}%. {up} of{' '}
            {assets.length} markets gained today.
          </p>
          <strong className="text-link">
            View insights <ArrowRight size={18} />
          </strong>
        </div>
      </button>
      <div className="row section">
        <h2>Watchlist</h2>
        <button onClick={() => go('markets')} className="minor">
          Manage
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="list">
        {watch.length ? (
          watch.map((asset) => <AssetRow key={asset.symbol} asset={asset} />)
        ) : (
          <button onClick={() => go('markets')} className="card state">
            Star a market to follow it here
          </button>
        )}
      </div>
      <div className="row section">
        <h2>Trending</h2>
        <small>Top moves · 24h</small>
      </div>
      <div className="list">
        {trending.map((asset) => (
          <AssetRow key={asset.symbol} asset={asset} />
        ))}
      </div>
      <p className="fineprint">Simulated prices and funds · Educational use only</p>
    </>
  )
}
export function MarketSearch({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  return (
    <label className="search">
      <Search size={20} />
      <input
        type="search"
        placeholder="Search markets, e.g. TON, BTC"
        aria-label="Search markets"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button type="button" className="icon-btn" aria-label="Clear" onClick={() => onChange('')}>
          <X size={19} />
        </button>
      )}
    </label>
  )
}
export function matches(a: Asset, query: string) {
  return (a.symbol + ' / USD ' + a.name).toLowerCase().includes(query.trim().toLowerCase())
}
export function MarketList() {
  const { assets } = useApp()
  const [filter, setFilter] = useState('All')
  const [category, setCategory] = useState('All assets')
  const [query, setQuery] = useState('')
  const rows = assets.filter(
    (a) =>
      (filter === 'All' || a.favorite) &&
      (category === 'All assets' || category === a.category) &&
      matches(a, query),
  )
  const avg = assets.reduce((sum, a) => sum + a.change, 0) / assets.length
  const up = assets.filter((a) => a.change > 0).length
  return (
    <>
      <Header mode="center" title="Markets" />
      <MarketSearch value={query} onChange={setQuery} />
      <Segments options={['All', 'Watchlist']} value={filter} onChange={setFilter} label="Market list" />
      <div className="row section">
        <h2>Market overview</h2>
        <small>Simulated</small>
      </div>
      <div className="card overview">
        <div>
          Advancing
          <b>
            {up} / {assets.length}
          </b>
        </div>
        <div>
          24h average<b className={tone(avg)}>{pct(avg)}</b>
        </div>
        <div>
          Sentiment
          <b className={tone(avg)}>
            {Math.abs(avg) < 0.1 ? 'Neutral' : avg < 0 ? 'Bearish' : 'Bullish'}
          </b>
        </div>
      </div>
      <div className="row section">
        <h2>Markets</h2>
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          {['All assets', ...new Set(assets.map((a) => a.category))].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <div className="list">
        {rows.length ? (
          rows.map((a) => <AssetRow key={a.symbol} asset={a} favorite />)
        ) : (
          <State
            empty={
              filter === 'Watchlist'
                ? 'No matches in your watchlist. Star assets under All.'
                : 'No matching markets.'
            }
          />
        )}
      </div>
    </>
  )
}
