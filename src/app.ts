import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { Account } from '../shared/core'
import type { Asset } from '../shared/engine'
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

export function useData<T>(path: string | null) {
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
    api<T>(path)
      .then((data) => {
        if (current) setResult({ path, data, error: '', loading: false })
      })
      .catch((e) => {
        if (current)
          setResult((prev) => ({
            path,
            data: path === '/api/markets' && prev.path === path ? prev.data : undefined,
            error: e.message,
            loading: false,
          }))
      })
    return () => {
      current = false
    }
  }, [path, version])
  return {
    ...(result.path === path ? result : { path, data: undefined, error: '', loading: !!path }),
    reload,
  }
}
export function money(value: number, decimals = 2) {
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
