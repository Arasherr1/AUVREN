import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { Account } from '../shared/core'
import type { Asset } from '../shared/engine'
import { nativeTelegram } from './telegram'
import { api } from './transport'
export { api, ApiError } from './transport'

export type Page =
  'home' | 'trade' | 'portfolio' | 'ai' | 'auv' | 'markets' | 'notifications' | 'account'
interface AppState {
  me: Account
  go: (page: Page, symbol?: string) => void
  back: () => void
  symbol: string
  setSymbol: (s: string) => void
  assets: Asset[]
  unavailableFavorites: string[]
  toast: (message: string) => void
  refresh: () => void
  logout: () => Promise<void>
  signedOut: () => void
}
export const AppContext = createContext<AppState | null>(null)
export function useApp() {
  const state = useContext(AppContext)
  if (!state) throw new Error('Missing app context')
  return state
}

export function useData<T>(path: string | null, refreshMs = 0) {
  const [version, update] = useState(0)
  const [result, setResult] = useState<{
    path: string | null
    data?: T
    error: string
    loading: boolean
  }>({ path: null, error: '', loading: false })
  const reload = useCallback(() => update((v) => v + 1), [])
  useEffect(() => {
    let current = true
    if (!path) {
      setResult({ path, error: '', loading: false })
      return
    }
    setResult((prev) => ({
      path,
      data: prev.path === path ? prev.data : undefined,
      error: '',
      loading: true,
    }))
    let failures = 0
    let timer: number | undefined
    let request: AbortController | undefined
    const poll = async () => {
      if (!current || request || !navigator.onLine || document.hidden) return
      const active = new AbortController()
      request = active
      try {
        const data = await api<T>(path, undefined, 'GET', active.signal)
        if (current && !active.signal.aborted) {
          failures = 0
          setResult({ path, data, error: '', loading: false })
        }
      } catch (e) {
        if (current && !active.signal.aborted) {
          failures++
          setResult((prev) => ({
            path,
            data: refreshMs && prev.path === path ? prev.data : undefined,
            error: (e as Error).message,
            loading: false,
          }))
        }
      } finally {
        if (request === active) {
          request = undefined
          if (current && refreshMs && !document.hidden && navigator.onLine)
            timer = window.setTimeout(poll, Math.min(120000, refreshMs * 2 ** Math.min(failures, 5)))
        }
      }
    }
    const wake = () => {
      clearTimeout(timer)
      if (document.hidden || !navigator.onLine) {
        request?.abort()
        request = undefined
      } else void poll()
    }
    void poll()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    window.addEventListener('offline', wake)
    return () => {
      current = false
      request?.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('offline', wake)
    }
  }, [path, version, refreshMs])
  return {
    ...(result.path === path ? result : { path, data: undefined, error: '', loading: !!path }),
    reload,
  }
}
export function money(value: number, decimals = 2, currency = 'USD') {
  if (currency === 'USDT')
    return (
      value.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }) + ' USDT'
    )
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}
export const price = (n: number) => money(n, n < 1 ? 4 : 2)
export const signed = (n: number) => (n > 0 ? '+' : '')
export const pct = (n: number) => signed(n) + n.toFixed(2) + '%'
export const tone = (n: number) => (n < 0 ? 'negative' : n > 0 ? 'positive' : 'muted')
export const units = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 8 })

export function displayPrice(a: Asset) {
  if (!a.snapshot) return price(a.price)
  if (!a.snapshot.lastPrice || a.snapshot.status === 'unavailable') return '—'
  return exactPrice(a.snapshot.lastPrice)
}
export function exactPrice(value: string) {
  const [whole, part] = value.split('.')
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + (part ?? '').padEnd(2, '0')
}
export const nativeCurrency = nativeTelegram ? 'USDT' : 'USD'
export function stamp(time: number) {
  return new Date(time).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}
