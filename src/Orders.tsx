import { useState } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { useData, money, price, units } from './app'
import type { Orders } from '../shared/engine'
import { State } from './ui'

export function History() {
  const [stack, setStack] = useState<string[]>([])
  const before = stack.at(-1)
  const { data, error, reload } = useData<Orders>(
    '/api/orders' + (before ? '?before=' + encodeURIComponent(before) : ''),
  )
  if (!data) return <State error={error} retry={reload} />
  if (!data.orders.length) return <State empty="Your completed practice orders will appear here." />
  return (
    <div className="list">
      {data.orders.map((o) => (
        <article key={o.id} className="card order">
          <span className={o.side === 'buy' ? 'positive' : 'negative'}>
            {o.side === 'buy' ? <ArrowDownLeft /> : <ArrowUpRight />}
          </span>
          <div>
            <b>
              {o.side === 'buy' ? 'Bought' : 'Sold'} {o.symbol}
            </b>
            <small>
              {units(o.quantity)} × {price(o.price)}
            </small>
            <small>
              {new Date(o.createdAt).toLocaleString(document.documentElement.lang, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </small>
          </div>
          <div>
            <b>{money(o.total)}</b>
            <small>{money(o.fee)} fee</small>
          </div>
        </article>
      ))}
      <div className="row">
        {!!stack.length && (
          <button className="text-link" onClick={() => setStack(stack.slice(0, -1))}>
            Newer orders
          </button>
        )}
        {data.next && (
          <button className="text-link" onClick={() => setStack([...stack, data.next!])}>
            Older orders
          </button>
        )}
      </div>
    </div>
  )
}
