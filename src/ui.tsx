import type { ReactNode } from 'react'
import { ArrowLeft, Bell, Check, RefreshCw } from 'lucide-react'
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
      data-glyph={name}
      style={{
        width: size,
        height: size,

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
export { AssetIcon as Coin } from './AssetIcon'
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
