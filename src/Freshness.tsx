import { useEffect, useState } from 'react'
import type { MarketSnapshot } from '../shared/market'
import { stamp } from './app'

export function useFreshness(s?: MarketSnapshot) {
  const [time, update] = useState(() => Date.now())
  useEffect(() => {
    if (!s) return
    const tick = () => update(Date.now())
    tick()
    const timer = setInterval(tick, 3000)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('offline', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('offline', tick)
    }
  }, [s])
  if (!s || s.status === 'unavailable') return 'unavailable'
  if (!navigator.onLine || time - s.fetchedAt > 60000) return 'stale'
  if (
    s.status === 'live' &&
    (!s.sourceTimestamp || time - s.sourceTimestamp >= 30000 || time - s.fetchedAt >= 15000)
  )
    return 'delayed'
  return s.status
}
export function Source({ snapshot, failed = false }: { snapshot?: MarketSnapshot; failed?: boolean }) {
  const status = useFreshness(snapshot)
  if (!snapshot) return null
  const time = snapshot.sourceTimestamp
  return (
    <small className="source">
      Wallex · <b className={failed ? 'stale' : status}>{failed ? 'stale' : status}</b> ·{' '}
      {time ? 'Trade' : 'Fetched'} {stamp(time ?? snapshot.fetchedAt)}
    </small>
  )
}
