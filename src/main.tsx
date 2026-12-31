import { Sky } from './Sky'
import { Suspense, lazy, useEffect, useState, useCallback, Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'motion/react'
import { ArrowRight, WifiOff } from 'lucide-react'
import type { Account } from '../shared/core'
import type { Markets } from '../shared/engine'
import { api, AppContext, type Page, useData } from './app'
import {
  connectBack,
  preferences,
  setupViewport,
  telegram,
  inTelegram,
  feedback,
  nativeTelegram,
} from './telegram'
import { Brand, Glyph, State, Header } from './ui'
import Toast from './motion/toast'
import SegmentedControl from './motion/segmented-control'
import { Home, MarketList } from './Markets'
import './styles.css'
import './trading.css'
import './atmosphere.css'

const secondary = () => import('./Secondary')
const pages = {
  home: Home,
  markets: MarketList,
  trade: lazy(() => import('./Trade')),
  portfolio: lazy(() => import('./Portfolio')),
  ai: lazy(() => secondary().then((m) => ({ default: m.Intelligence }))),
  auv: lazy(() => secondary().then((m) => ({ default: m.AuvHub }))),
  account: lazy(() => secondary().then((m) => ({ default: m.Account }))),
  notifications: lazy(() => secondary().then((m) => ({ default: m.Notifications }))),
}
const items = ['Home', 'Trade', 'AI', 'Portfolio', 'AUV'].map((label) => ({
  label,
  value: label.toLowerCase(),
  icon: <Glyph name={label.toLowerCase()} />,
}))
class Boundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  render() {
    return this.state.error ? (
      <State error="Unable to open this page. Reload to try again." retry={() => location.reload()} />
    ) : (
      this.props.children
    )
  }
}
function Workspace({ initial, signedOut }: { initial: Account; signedOut: () => void }) {
  const [me, setMe] = useState(initial)
  const [history, setHistory] = useState<Page[]>(['home'])
  const [symbol, setSymbol] = useState(nativeTelegram ? 'BTC' : 'TON')
  const [message, setMessage] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const page = history[history.length - 1]
  const { data, error, reload } = useData<Markets>(
    '/api/markets',
    ['home', 'markets', 'trade', 'ai'].includes(page) ? (nativeTelegram ? 15000 : 65000) : 0,
  )
  const View = pages[page]
  const back = useCallback(() => setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev)), [])
  function go(next: Page, asset?: string) {
    if (asset) setSymbol(asset)
    if (page === next) {
      window.scrollTo(0, 0)
      return
    }
    setHistory((prev) => (next === 'home' ? ['home'] : [...prev.slice(-8), next]))
  }
  const refresh = useCallback(() => {
    reload()
    api<Account>('/api/me')
      .then(setMe)
      .catch((e) => {
        if (e.status === 401) signedOut()
        else setMessage(e.message)
      })
  }, [reload, signedOut])
  useEffect(() => {
    const reconnect = () => {
      setOnline(true)
      refresh()
    }
    const offline = () => setOnline(false)
    window.addEventListener('online', reconnect)
    window.addEventListener('offline', offline)
    return () => {
      window.removeEventListener('online', reconnect)
      window.removeEventListener('offline', offline)
    }
  }, [refresh])
  useEffect(() => {
    preferences(me.preferences.haptics, me.preferences.language)
    const timer = setTimeout(signedOut, Math.max(0, me.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [me, signedOut])
  useEffect(() => {
    window.scrollTo(0, 0)
    document.querySelector('main')?.focus({ preventScroll: true })
    return connectBack(page !== 'home', back)
  }, [page, back])
  async function logout() {
    await api('/api/logout', {})
    signedOut()
    if (inTelegram) telegram?.close()
  }
  const selected =
    page === 'markets' ? 'trade' : ['notifications', 'account'].includes(page) ? 'home' : page
  const closeToast = useCallback(() => setMessage(''), [])
  return (
    <AppContext.Provider
      value={{
        me,
        go,
        back,
        symbol,
        setSymbol,
        assets: data?.assets ?? [],
        unavailableFavorites:
          data?.favorites?.filter((s) => !data.assets.some((a) => a.symbol === s)) ?? [],
        refresh,
        logout,
        signedOut,
        toast: setMessage,
      }}
    >
      <Sky page={page} />
      <main key={page} tabIndex={-1}>
        {!online && (
          <div role="alert" className="offline">
            <WifiOff size={16} />
            Offline · reconnect to update
          </div>
        )}
        {error && data && (
          <button className="offline w-full" onClick={reload}>
            Market refresh failed · Retry
          </button>
        )}
        <Boundary>
          <Suspense fallback={<State />}>
            {data?.assets.length || !['home', 'markets'].includes(page) ? (
              <View />
            ) : (
              <>
                <Header mode="center" title="Explore markets" />
                <State
                  error={
                    error ||
                    (data
                      ? 'Market prices unavailable. Your account and history are still accessible.'
                      : '')
                  }
                  retry={reload}
                />
              </>
            )}
          </Suspense>
        </Boundary>
      </main>
      <nav aria-label="Main">
        <SegmentedControl
          items={items}
          value={selected}
          aria-label="Navigation"
          onChange={(next) => go(next as Page)}
          className="dock"
        />
      </nav>
      <div className="toasts">
        <Toast open={!!message} title={message} onOpenChange={closeToast} duration={3300} />
      </div>
    </AppContext.Provider>
  )
}
async function session() {
  if (nativeTelegram) return api<Account>('/api/auth/telegram', {})
  if (inTelegram) {
    if (!telegram?.initData) throw Error('Telegram could not connect. Reopen the Mini App.')
    return api<Account>('/api/auth/telegram', { initData: telegram.initData })
  }
  return api<Account>('/api/auth/demo', {})
}
function App() {
  const [account, setAccount] = useState<Account>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(true)
  const start = useCallback(() => {
    setPending(true)
    setError('')
    session()
      .then(setAccount)
      .catch((e) => setError(e.message))
      .finally(() => setPending(false))
  }, [])
  const signedOut = useCallback(() => {
    setAccount(undefined)
    setPending(false)
    setError('')
  }, [])
  useEffect(() => {
    start()
    window.addEventListener('sessionexpired', signedOut)
    return () => window.removeEventListener('sessionexpired', signedOut)
  }, [start, signedOut])
  if (!account)
    return (
      <main className="launch">
        <Brand />
        {pending ? (
          <State />
        ) : error ? (
          <State error={error} retry={start} />
        ) : (
          <>
            <h1>Session ended</h1>
            {inTelegram || nativeTelegram ? (
              <p>Close and reopen AUVREN from Telegram to sign in again.</p>
            ) : (
              <button className="primary" onClick={start}>
                Start a new demo <ArrowRight />
              </button>
            )}
          </>
        )}
      </main>
    )
  return <Workspace initial={account} signedOut={signedOut} />
}
setupViewport()
document.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('button:not(.segment)')) feedback()
})
createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user">
    <Boundary>
      <App />
    </Boundary>
  </MotionConfig>,
)
