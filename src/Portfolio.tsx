import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { Portfolio as Snapshot } from '../shared/engine'
import { money, pct, signed, tone, units, useApp, useData } from './app'
import { Header, Segments, State, AnimatedNumber, Coin } from './ui'
import { History } from './Orders'
import { Chart } from './Chart'

const colors = ['#2c8eff', '#1cbd88', '#9373f2', '#fba152', '#63dbef', '#f1799d', '#acbe55']
export default function Portfolio() {
  const [range, setRange] = useState('1W')
  const [tab, setTab] = useState('Positions')
  const { data: p, error, reload } = useData<Snapshot>('/api/portfolio?range=' + range)
  const { go, assets } = useApp()
  const parts = p
    ? [
        ...p.holdings.map((h) => ({ symbol: h.symbol, value: h.value })),
        { symbol: 'USD', value: p.cash },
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
              <span>Practice account</span>
              <strong>
                $<AnimatedNumber value={p.value} />
              </strong>
            </div>
            <div className={'returns ' + tone(p.pnl)}>
              <b>
                {signed(p.pnl)}
                {money(p.pnl)}
              </b>
              <small>{pct(p.pnlPercent)} all time</small>
            </div>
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
          <Chart symbol="Practice account" points={p.points} since={p.since} asOf={p.asOf} />
          <div className="row ledger-summary">
            {(['realized', 'unrealized'] as const).map((key) => (
              <span key={key}>
                {key === 'realized' ? 'Realized' : 'Unrealized'} P/L{' '}
                <b className={tone(p[key])}>
                  {signed(p[key])}
                  {money(p[key])}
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
              <div className="row section">
                <h2>Asset distribution</h2>
                <small>Demo</small>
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
              <div className="list">
                {p.holdings.map((h) => (
                  <button className="card holding" key={h.symbol} onClick={() => go('trade', h.symbol)}>
                    <Coin symbol={h.symbol} />
                    <div>
                      <b>{h.symbol}</b>
                      <small>
                        {assets.find((a) => a.symbol === h.symbol)?.name} · {units(h.quantity)}
                      </small>
                    </div>
                    <div>
                      <b>{money(h.value)}</b>
                      <small className={tone(h.pnl)}>
                        {signed(h.pnl)}
                        {money(h.pnl)} ({pct(h.pnlPercent)})
                      </small>
                    </div>
                    <ChevronRight size={17} />
                  </button>
                ))}
                <div className="card holding">
                  <Coin symbol="USD" />
                  <div>
                    <b>USD</b>
                    <small>Simulated cash</small>
                  </div>
                  <b>{money(p.cash)}</b>
                </div>
                {!p.holdings.length && (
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
