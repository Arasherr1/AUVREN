import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ChartCandlestick,
  ChartLine,
  ChevronDown,
  ChevronRight,
  History as Clock,
  Info,
  Maximize,
  TrendingUp,
} from 'lucide-react'
import {
  type Asset,
  type MarketDetail,
  type MarketRange,
  type Quote,
  type Portfolio,
  type Order,
  type Side,
  marketRanges,
  durationMs,
} from '../shared/engine'
import {
  useApp,
  useData,
  api,
  displayPrice,
  pct,
  signed,
  tone,
  units,
  money,
  stamp,
  exactPrice,
  nativeCurrency,
} from './app'
import { AssetRow, MarketSearch, StarButton, matches } from './Markets'
import { Chart } from './Chart'
import { Segments, Sheet, State, Coin, Complete, Glyph } from './ui'
import { History } from './Orders'
import { Source, useFreshness } from './Freshness'
import {
  decimalAtoms,
  displayAtoms,
  paperFeeCents,
  unitsForAmount,
  valueCents,
} from '../shared/precision'
import { feedback, nativeTelegram } from './telegram'

function Review({ quote: q, close, filled }: { quote: Quote; close: () => void; filled: () => void }) {
  const { go } = useApp()
  const [status, setStatus] = useState<'ready' | 'pending' | 'success' | 'error'>('ready')
  const [error, setError] = useState('')
  const currency = q.currency ?? 'USD'
  const [remaining, setRemaining] = useState(() => q.expiresAt - Date.now())
  const expired = remaining <= 0
  const [requote, setRequote] = useState(false)
  const lock = useRef(false)
  const busy = status === 'pending'
  const success = status === 'success'
  const isBuy = q.side === 'buy'
  useEffect(() => {
    const timeout = setInterval(() => setRemaining(q.expiresAt - Date.now()), 1000)
    return () => clearInterval(timeout)
  }, [q])
  async function confirm() {
    if (lock.current) return
    lock.current = true
    setStatus('pending')
    try {
      await api<Order>('/api/orders', { quoteId: q.id })
      setStatus('success')
      feedback('success')
      filled()
    } catch (e) {
      setStatus('error')
      setRequote(
        ['PRICE_CHANGED', 'EXPIRED', 'PRICE_UNAVAILABLE', 'NO_QUOTE'].includes(
          (e as { code: string }).code,
        ),
      )
      feedback('error')
      setError((e as Error).message)
      lock.current = false
    }
  }
  const part = (pay: boolean) => {
    const cash = pay === isBuy
    const asset = cash ? currency : q.symbol
    return (
      <div className="review-part">
        <Coin symbol={asset} instrumentId={q.instrumentId} side={cash ? 'quote' : 'base'} size={40} />
        <div>
          <small>{pay ? 'You pay' : 'You receive (est.)'}</small>
          <b>
            {cash && currency === 'USDT'
              ? money(q.total, 2, currency)
              : (cash ? money(q.total) : (q.quantityExact ?? units(q.quantity))) + ' ' + asset}
          </b>
        </div>
      </div>
    )
  }
  return (
    <Sheet
      title={success ? 'Trade complete' : nativeTelegram ? 'Review paper order' : 'Review demo order'}
      onClose={close}
      locked={busy}
    >
      {success ? (
        <>
          <Complete>
            {isBuy ? 'Bought' : 'Sold'} {q.quantityExact ?? units(q.quantity)} {q.symbol}
          </Complete>
          <button className="primary" onClick={() => go('portfolio')}>
            View portfolio
          </button>
          <button className="cancel" onClick={close}>
            Done
          </button>
        </>
      ) : (
        <>
          <div className="card review-card">
            {part(true)}
            <div className="divider">
              <ArrowDown size={22} />
            </div>
            {part(false)}
          </div>
          <dl className="terms">
            <div>
              <dt>Pair</dt>
              <dd>
                {q.symbol} / {currency}
              </dd>
            </div>
            <div>
              <dt>Order type</dt>
              <dd>Market · {isBuy ? 'Buy' : 'Sell'}</dd>
            </div>
            <div>
              <dt>Reference price</dt>
              <dd>{q.priceExact ? exactPrice(q.priceExact) + ' ' + currency : money(q.price, 4)}</dd>
            </div>
            <div>
              <dt>Estimated fee · included</dt>
              <dd>{money(q.fee, 2, currency)}</dd>
            </div>
            {q.priceTimestamp && (
              <div>
                <dt>Wallex trade</dt>
                <dd>{stamp(q.priceTimestamp)}</dd>
              </div>
            )}
          </dl>
          <p className="card warning">
            <Info size={18} />
            No real funds will move.{' '}
            {q.provider === 'wallex' &&
              !expired &&
              'Simulated fee · ' + Math.ceil(remaining / 1000) + 's left'}
          </p>
          {status === 'error' && (
            <p role="alert" className="issue">
              {error} Check your order history if unsure.
            </p>
          )}
          {expired && !busy && status !== 'error' && (
            <p role="alert" className="issue">
              Quote expired. Cancel and review again.
            </p>
          )}
          <button
            className="success"
            disabled={busy || (expired && status !== 'error')}
            onClick={requote ? close : confirm}
          >
            {busy
              ? 'Processing…'
              : requote
                ? 'Return to order'
                : status === 'error'
                  ? 'Retry same order'
                  : 'Confirm practice trade'}
          </button>
          <button disabled={busy} className="cancel" onClick={close}>
            Cancel
          </button>
        </>
      )}
    </Sheet>
  )
}

function Ticket({ asset, blocked }: { asset: Asset; blocked: boolean }) {
  const currency = asset.snapshot?.quoteAsset ?? 'USD'
  const balance = (n: number) => money(n, 2, currency)
  const { refresh } = useApp()
  const reviewButton = useRef<HTMLButtonElement>(null)
  const portfolio = useData<Portfolio>('/api/portfolio')
  const [side, setSide] = useState<Side>('buy')
  const [input, setInput] = useState<'amount' | 'quantity'>('amount')
  const [value, setValue] = useState('')
  const [quote, setQuote] = useState<Quote>()
  const wasReviewing = useRef(false)
  useEffect(() => {
    // Wait for the native modal to unmount before returning focus. WebKit
    // may reject a focus call while the form is still inert.
    if (!quote && wasReviewing.current) reviewButton.current?.focus({ preventScroll: true })
    wasReviewing.current = !!quote
  }, [quote])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const buy = side === 'buy'
  const available = portfolio.data
  const position =
    available?.holdings.find((h) => h.symbol === asset.symbol) ??
    available?.unpriced?.find((h) => h.symbol === asset.symbol)
  const holding = position?.quantity ?? 0
  const cash = available?.cash ?? 0
  const amount = input === 'amount'
  const n = Number(value)
  const precision = asset.snapshot ? (asset.snapshot.quantityPrecision ?? 18) : 8
  const atoms = decimalAtoms(value, amount ? 2 : 18, amount ? 2 : precision)
  const ticks = decimalAtoms(asset.snapshot?.lastPrice)
  const close = !buy && !amount && value === position?.quantityExact
  const lots = ticks && atoms ? (amount ? unitsForAmount(atoms, ticks, precision) : atoms) : null
  const gross = ticks && lots !== null ? valueCents(lots, ticks) : null
  const dollars = gross !== null ? Number(gross) / 100 : amount ? n : n * asset.price
  const quantity = amount ? n / asset.price : n
  const fee = gross !== null ? Number(paperFeeCents(gross)) / 100 : Math.ceil(dollars * 0.1) / 100
  const valid = close || atoms !== null
  const issue =
    value &&
    (!valid || n <= 0
      ? 'Enter a positive number with up to ' + (amount ? '2' : precision) + ' decimals.'
      : buy && dollars < 1
        ? 'Minimum order is ' + balance(1) + '.'
        : buy && dollars + fee > cash + 0.001
          ? 'Insufficient simulated cash.'
          : !buy && (!holding || (!amount && quantity > holding))
            ? 'Insufficient ' + asset.symbol + ' holdings.'
            : '')
  function edit(text: string) {
    setValue(text.replace(',', '.'))
    setError('')
  }
  function max() {
    setInput(buy ? 'amount' : 'quantity')
    edit(
      buy
        ? (Math.floor((Math.round(cash * 100) * 1000) / 1001) / 100).toFixed(2)
        : (position?.quantityExact ?? holding.toFixed(8)),
    )
  }
  async function review() {
    if (busy || blocked || !available || !value || issue) return
    setBusy(true)
    setError('')
    try {
      setQuote(await api<Quote>('/api/orders/preview', { symbol: asset.symbol, side, [input]: value }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="ticket">
      <fieldset className="min-w-0" disabled={busy}>
        <Segments
          options={['Buy', 'Sell']}
          label="Order side"
          className={side}
          value={buy ? 'Buy' : 'Sell'}
          onChange={(s) => {
            setSide(s === 'Buy' ? 'buy' : 'sell')
            edit('')
          }}
        />
        {!available ? (
          <State error={portfolio.error} retry={portfolio.reload} />
        ) : (
          <>
            <div className="row funds">
              <label htmlFor="order">
                {amount ? 'Order amount' : 'Quantity'} ({amount ? currency : asset.symbol})
              </label>
              <span>
                Available{' '}
                {buy ? balance(cash) : (position?.quantityExact ?? units(holding)) + ' ' + asset.symbol}
              </span>
            </div>
            <div className="entry">
              <input
                id="order"
                inputMode="decimal"
                autoComplete="off"
                value={value}
                maxLength={amount ? 18 : 37}
                placeholder="0.00"
                aria-invalid={!!issue}
                onChange={(e) => edit(e.target.value)}
              />
              <button
                aria-label={`${amount ? currency : asset.symbol} · Switch amount and quantity`}
                onClick={() => {
                  setInput(amount ? 'quantity' : 'amount')
                  edit('')
                }}
              >
                {amount ? currency : asset.symbol} <ChevronDown size={14} />
              </button>
              <button className="text-link" onClick={max}>
                Max
              </button>
            </div>
            <div className="row estimate">
              <span>
                ≈{' '}
                {value && valid
                  ? amount
                    ? (lots !== null ? displayAtoms(lots) : units(quantity)) + ' ' + asset.symbol
                    : balance(dollars)
                  : amount
                    ? '0 ' + asset.symbol
                    : balance(0)}
              </span>
              <span>{valid && n > 0 ? 'Fee ≈ ' + balance(fee) : 'Market · 0.1% fee'}</span>
            </div>
            {asset.snapshot && (
              <p role="status" className={blocked ? 'legend' : 'chart-details'}>
                {blocked
                  ? 'Paper trading paused · Waiting for a fresh Wallex trade'
                  : 'Virtual USDT · Paper trading · Simulated fee'}
              </p>
            )}
            {(issue || error) && (
              <p role="alert" className="issue">
                {issue || error}
              </p>
            )}
            <button
              ref={reviewButton}
              tabIndex={0}
              className={buy ? 'success' : 'sell-btn'}
              disabled={busy || blocked || !!issue || !value}
              onClick={review}
            >
              {busy ? 'Getting quote…' : nativeTelegram ? 'Review paper order' : 'Review demo order'}
            </button>
          </>
        )}
      </fieldset>
      {quote && (
        <Review
          quote={quote}
          close={() => {
            setQuote(undefined)
          }}
          filled={() => {
            edit('')
            portfolio.reload()
            refresh()
          }}
        />
      )}
    </section>
  )
}
export default function Trade() {
  const { assets, symbol, setSymbol, back, go } = useApp()
  const [range, setRange] = useState<MarketRange>('1D')
  const [panel, open] = useState<'pair' | 'chart' | 'history'>()
  const [query, search] = useState('')
  const [candles, setCandles] = useState(true)
  const [average, setAverage] = useState(false)
  const market = useData<MarketDetail>(
    `/api/markets/${symbol}?range=${range}`,
    nativeTelegram ? 5000 : 60000,
  )
  const detail = market.data
  const reload = market.reload
  const listItem = assets.find((a) => a.symbol === symbol)
  const a = detail?.asset ?? listItem
  const status = useFreshness(detail?.asset.snapshot)
  const blocked =
    nativeTelegram && (!detail?.asset.snapshot?.enabled || status !== 'live' || !!market.error)
  if (!a)
    return (
      <>
        <button className="icon-btn" aria-label="Back" onClick={back}>
          <ArrowLeft />
        </button>
        <State error={market.error} retry={reload} />
        <button className="order-history text-link" onClick={() => go('markets')}>
          Choose a market
        </button>
        <h2>Order history</h2>
        <History />
      </>
    )
  const delta = a.price - a.price / (1 + a.change / 100)
  const filtered = assets.filter((row) => matches(row, query))
  const chart = (expanded = false) => (
    <>
      <Segments
        className="ranges"
        label="Time range"
        options={marketRanges}
        value={range}
        onChange={(s) => setRange(s as MarketRange)}
      />
      <div className="tools">
        <button onClick={() => setCandles(!candles)}>
          {candles ? <ChartCandlestick className="positive" size={18} /> : <ChartLine size={18} />}
          {candles ? 'Candles' : 'Line'}
          <ChevronDown size={14} />
        </button>
        <button aria-pressed={average} onClick={() => setAverage(!average)}>
          <TrendingUp size={17} />
          {average ? 'SMA 10' : 'Indicators'}
        </button>
        {!expanded && (
          <button className="icon-btn" aria-label="Expand chart" onClick={() => open('chart')}>
            <Maximize size={17} />
          </button>
        )}
      </div>
      <div className="plot">
        {detail ? (
          <Chart
            points={detail.points}
            history={detail.history}
            symbol={symbol}
            since={detail.asOf - durationMs[range]}
            asOf={detail.asOf}
            candles={candles}
            average={average}
            expanded={expanded}
          />
        ) : (
          <State error={market.error} retry={reload} />
        )}
      </div>
      {average && <p className="legend">Yellow line · Moving average of 10 closed samples</p>}
    </>
  )
  return (
    <>
      <header className="trade-head">
        <button className="icon-btn" aria-label="Back" onClick={back}>
          <ArrowLeft />
        </button>
        <button className="pair-button" onClick={() => open('pair')}>
          <Coin symbol={symbol} instrumentId={a.snapshot?.instrumentId} size={24} />
          {symbol} / {nativeCurrency} <ChevronDown size={18} />
        </button>
      </header>
      <div className="row ticker">
        <div>
          <strong className="price-update" key={displayPrice(a)}>
            {displayPrice(a)}
          </strong>
          <p className={tone(a.change)}>
            {a.snapshot?.change24hPercent === null ? '—' : pct(a.change)}{' '}
            {!a.snapshot && signed(delta) + money(delta)} <small>24h</small>
          </p>
        </div>
        {listItem && <StarButton asset={listItem} />}
      </div>
      <Source snapshot={a.snapshot} failed={!!market.error} />
      {chart()}
      <button className="card analysis" onClick={() => go('ai', a.symbol)}>
        <Glyph name="ai" size={18} />
        <b>AI analysis</b>
        <span>
          {a.snapshot?.change24hPercent === null
            ? 'Explore'
            : a.change > 0
              ? 'Positive'
              : a.change === 0
                ? 'Flat'
                : 'Negative'}{' '}
          momentum
        </span>
        <ChevronRight size={18} />
      </button>
      <Ticket key={symbol} asset={a} blocked={blocked} />
      <button className="order-history text-link" onClick={() => open('history')}>
        <Clock size={16} />
        Order history
      </button>
      {panel === 'pair' && (
        <Sheet title="Select market" onClose={() => open(undefined)}>
          <MarketSearch value={query} onChange={search} />
          <div className="list">
            {filtered.length ? (
              filtered.map((asset) => (
                <AssetRow
                  key={asset.symbol}
                  asset={asset}
                  onSelect={(s) => {
                    setSymbol(s)
                    open(undefined)
                    search('')
                  }}
                />
              ))
            ) : (
              <State empty="No matching markets." />
            )}
          </div>
        </Sheet>
      )}
      {panel === 'chart' && (
        <Sheet
          title={symbol + (nativeTelegram ? ' / USDT · Wallex' : ' / USD · Simulated')}
          onClose={() => open(undefined)}
        >
          {chart(true)}
        </Sheet>
      )}
      {panel === 'history' && (
        <Sheet title="Order history" onClose={() => open(undefined)}>
          <History />
        </Sheet>
      )}
    </>
  )
}
