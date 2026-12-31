import type { ReactNode } from 'react'
import { ArrowLeft, Bell, Bitcoin, Check, RefreshCw } from 'lucide-react'
import { useApp } from './app'
import { SegmentedControl } from './motion/segmented-control'
import { AnimatedNumber as Counter } from './motion/animated-number'
import { Skeleton } from './motion/skeleton'
export { Sheet } from './motion/bottom-sheet'
export { Sparkline } from './motion/sparkline'

export function Brand() {
  return (
    <span className="brand">
      auvren<span>.</span>
    </span>
  )
}
export function Mark({ size = 24 }: { size?: number }) {
  return <img width={size} height={size} src="/AUV-mark.svg" alt="AUV" />
}
export function Glyph({ name, size = 24 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="glyph"
      style={{
        width: size,
        height: size,
        color: name === 'auv' ? '#20DCA3' : undefined,
        maskImage: `url('/icons/${name}.svg')`,
        WebkitMaskImage: `url('/icons/${name}.svg')`,
      }}
    />
  )
}
export function Header({
  title,
  mode = 'left',
  icon,
  action,
}: {
  title: string
  mode?: 'center' | 'back' | 'left'
  icon?: ReactNode
  action?: ReactNode
}) {
  const { me, go, back } = useApp()
  return (
    <header className={'head ' + mode}>
      <div className="row mast">
        {mode === 'center' ? (
          <button aria-label="Account" className="icon-btn" onClick={() => go('account')}>
            <span className="avatar">{me.name.slice(0, 1).toUpperCase()}</span>
          </button>
        ) : mode === 'back' ? (
          <button className="icon-btn" aria-label="Back" onClick={back}>
            <ArrowLeft />
          </button>
        ) : null}
        <div className="header-brand">
          <img src="/AUVREN-Prism.svg" width={40} height={40} alt="" />
          <Brand />
        </div>
        {mode === 'center' ? (
          <button
            className="icon-btn bell"
            aria-label={`Notifications${me.unread ? ', ' + me.unread + ' unread' : ''}`}
            onClick={() => go('notifications')}
          >
            <Bell size={24} strokeWidth={1.9} />
            {me.unread > 0 && <i />}
          </button>
        ) : mode === 'back' ? (
          <span className="icon-btn" aria-hidden="true" />
        ) : null}
      </div>
      <div className="row">
        <h1>
          {icon}
          {title}
        </h1>
        {action}
      </div>
    </header>
  )
}
export function Segments({
  options,
  value,
  onChange,
  label = 'Choose view',
  className = '',
}: {
  options: readonly string[]
  value: string
  onChange: (s: string) => void
  label?: string
  className?: string
}) {
  return (
    <SegmentedControl
      fullWidth
      aria-label={label}
      className={className}
      items={options.map((x) => ({ label: x, value: x }))}
      value={value}
      onChange={onChange}
    />
  )
}
export function AnimatedNumber({ value, decimals = 2 }: { value: number; decimals?: number }) {
  return (
    <Counter
      value={value}
      format={(n) =>
        n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      }
    />
  )
}
const coins: Record<string, string> = {
  TON: '#009beb',
  BTC: '#f18b16',
  ETH: '#576fcd',
  SOL: '#13182d',
  USD: '#08774f',
  XRP: '#293750',
  BNB: '#e3a208',
  DOGE: '#ab8323',
  XAU: '#c99426',
  AAPL: '#45526f',
  TSLA: '#b33a42',
  NVDA: '#447627',
  MSFT: '#166ab6',
}
export function Coin({ symbol, size = 32 }: { symbol: string; size?: number }) {
  const graphics: Record<string, ReactNode> = {
    TON: (
      <svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinejoin="round">
        <path d="M12 20.8 3 5.9Q2.2 4.4 4.2 4.4h15.6q2 0 1.2 1.5Z M12 4.4V20" />
      </svg>
    ),
    USDT: '₮',
    USD: '$',
    BTC: <Bitcoin size={size * 0.7} strokeWidth={2.8} />,
    ETH: (
      <svg viewBox="0 0 24 24" fill="white">
        <path d="M12 1 5.3 12 12 16 18.7 12ZM5.3 13.6 12 23l6.7-9.4-6.7 4Z" />
        <path opacity=".35" fill="#2b3990" d="M12 1v15l6.7-4ZM12 23v-5.4l6.7-4Z" />
      </svg>
    ),
    SOL: (
      <svg viewBox="0 0 24 24">
        <path fill="#68efbf" d="M5 4H22L19 8H2Z" />
        <path fill="#68bbef" d="M2 10H19L22 14H5Z" />
        <path fill="#9c75ee" d="M5 16H22L19 20H2Z" />
      </svg>
    ),
    XRP: 'X',
    BNB: '❖',
    DOGE: 'Ð',
    MSFT: '⊞',
    XAU: 'Au',
    WTI: 'Oil',
    NVDA: 'N',
    TSLA: 'T',
  }
  return (
    <span
      className="coin"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        backgroundColor: coins[symbol] || '#234273',
        fontSize: size * 0.51,
      }}
    >
      {graphics[symbol] ?? symbol[0]}
    </span>
  )
}
export function State({ error, retry, empty }: { error?: string; retry?: () => void; empty?: string }) {
  if (!error && !empty)
    return (
      <div className="card state">
        <Skeleton avatar lines={3} />
      </div>
    )
  return (
    <div className="card state" role={error ? 'alert' : 'status'}>
      <p>{error || empty}</p>
      {retry && (
        <button className="text-link" onClick={retry}>
          <RefreshCw size={16} />
          Try again
        </button>
      )}
    </div>
  )
}
export function Complete({ children }: { children: ReactNode }) {
  return (
    <div className="complete">
      <span>
        <Check />
      </span>
      {children}
    </div>
  )
}
