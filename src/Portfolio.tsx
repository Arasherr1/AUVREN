import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { Portfolio as Snapshot } from '../shared/engine'
import { money, stamp, pct, signed, tone, units, useApp, useData } from './app'
import { Header, Segments, State, AnimatedNumber, Coin } from './ui'
import { History } from './Orders'
import { nativeTelegram } from './telegram'
import { Chart } from './Chart'

const colors = ['#2c8eff', '#1cbd88', '#9373f2', '#fba152', '#63dbef', '#f1799d', '#acbe55']
export default function Portfolio() {
  const [range, setRange] = useState('1W')
  const [tab, setTab] = useState('Positions')
  const {
    data: p,
    error,
    reload,
  } = useData<Snapshot>(
    '/api/portfolio?range=' + range,
    nativeTelegram && tab === 'Positions' ? 15000 : 0,
  )
  const { go, assets } = useApp()
  const currency = p?.currency ?? 'USD'
  const partial = p?.valuation === 'partial' || !!error
  const cash = (n: number) => money(n, 2, currency)
  const parts =
    p && !partial && p.value > 0
      ? [
          ...p.holdings.map((h) => ({ symbol: h.symbol, value: h.value })),
          { symbol: currency, value: p.cash },
        ]
      : []
  return (
    <>
      <Header title="Portfolio" />
      {!p ? (
        <State error={error} retry={reload} />
      ) : (
        <>
          <div className="row valuation">
            <div>
              <span>
                {partial ? 'Partial valuation' : 'Practice account'}{' '}
                {currency === 'USDT' ? '· USDT' : ''}
              </span>
              <strong>
                {currency === 'USD' ? '$' : ''}
                <AnimatedNumber value={p.value} />
              </strong>
            </div>
            {!partial && (
              <div className={'returns ' + tone(p.pnl)}>
                <b>
                  {signed(p.pnl)}
                  {cash(p.pnl)}
                </b>
                <small>{pct(p.pnlPercent)} all time</small>
              </div>
            )}
          </div>
        </>
      )}
      <Segments
        className="ranges"
        label="Performance period"
        options={['1D', '1W', '1M', '1Y', 'ALL']}
        value={range}
        onChange={setRange}
      />
      {p && (
        <>
          <Chart
            symbol="Practice account"
            currency={currency}
            points={p.history ?? p.points}
            since={p.since}
            asOf={p.asOf}
          />
          {error && (
            <button onClick={reload} className="text-link">
              {error} Retry
            </button>
          )}
          {partial && (
            <p className="legend">
              Subtotal only · Missing current prices for {p.missing?.join(', ') || 'your holdings'}
            </p>
          )}
          {p.historyPartial && (
            <p className="legend">Partial history · Gaps have no verified valuation.</p>
          )}
          {p.holdings[0]?.fetchedAt && (
            <small className="source">
              Wallex · {p.holdings[0].markStatus} · Fetched {stamp(p.holdings[0].fetchedAt)}
            </small>
          )}
          <div className="row ledger-summary">
            {(['realized', 'unrealized'] as const).map((key) => (
              <span key={key}>
                {key === 'realized' ? 'Realized' : 'Unrealized'} P/L{' '}
                <b className={tone(p[key])}>
                  {key === 'unrealized' && partial ? '—' : signed(p[key]) + cash(p[key])}
                </b>
              </span>
            ))}
          </div>
          <Segments
            label="Portfolio view"
            options={['Positions', 'History']}
            value={tab}
            onChange={setTab}
          />
          {tab === 'History' ? (
            <div className="mt-3">
              <History />
            </div>
          ) : (
            <>
              {parts.length > 0 && (
                <>
                  <div className="row section">
                    <h2>Asset distribution</h2>
                  </div>
                  <div className="distribution">
                    {parts.map((h, i) => (
                      <span
                        key={h.symbol}
                        style={{
                          width: (h.value / p.value) * 100 + '%',
                          backgroundColor: colors[i % colors.length],
                        }}
                      />
                    ))}
                  </div>
                  <div className="allocation">
                    {parts.map((h, i) => (
                      <span key={h.symbol}>
                        <i style={{ backgroundColor: colors[i % colors.length] }} />
                        {h.symbol} {((h.value / p.value) * 100).toFixed(1)}%
                      </span>
                    ))}
                  </div>
                </>
              )}
              <div className="list">
                {p.holdings.map((h) => (
                  <button className="card holding" key={h.symbol} onClick={() => go('trade', h.symbol)}>
                    <Coin symbol={h.symbol} instrumentId={h.instrumentId} />
                    <div>
                      <b>{h.symbol}</b>
                      <small>
                        {assets.find((a) => a.symbol === h.symbol)?.name} ·{' '}
                        {h.quantityExact ?? units(h.quantity)}
                      </small>
                    </div>
                    <div>
                      <b>{cash(h.value)}</b>
                      <small className={tone(h.pnl)}>
                        {signed(h.pnl)}
                        {cash(h.pnl)} ({pct(h.pnlPercent)})
                      </small>
                    </div>
                    <ChevronRight size={17} />
                  </button>
                ))}
                <div className="card holding">
                  <Coin symbol={currency} side="quote" />
                  <div>
                    <b>{currency}</b>
                    <small>Simulated cash</small>
                  </div>
                  <b>{cash(p.cash)}</b>
                </div>
                {p.unpriced?.map((h) => (
                  <article key={h.symbol} className="card holding">
                    <Coin symbol={h.symbol} />
                    <div>
                      <b>
                        {h.symbol} · {h.quantityExact}
                      </b>
                      <small>Cost {cash(h.cost)} · Mark unavailable</small>
                    </div>
                  </article>
                ))}
                {p.legacy && (
                  <details className="card archive">
                    <summary>Legacy USD account · Read only</summary>
                    <p>
                      USD funds and positions are separate from your new virtual USDT account. No
                      conversion was applied.
                    </p>
                    <p>
                      Cash {money(p.legacy.cash)} · Realized {money(p.legacy.realized)}
                    </p>
                    {p.legacy.holdings.map((h) => (
                      <div key={h.symbol} className="row">
                        <Coin symbol={h.symbol} size={20} />
                        {h.quantityExact} {h.symbol} · Cost {money(h.cost)}
                      </div>
                    ))}
                    <small>Saved favorites · {p.legacy.favorites.join(', ') || 'None'}</small>
                  </details>
                )}
                {!p.holdings.length && !p.unpriced?.length && (
                  <button className="card state" onClick={() => go('markets')}>
                    No open positions.{' '}
                    <span className="text-link">
                      Explore markets <ChevronRight size={16} />
                    </span>
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}
