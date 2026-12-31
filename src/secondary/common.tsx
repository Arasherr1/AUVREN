import { useRef, useState, type ReactNode } from 'react'
import { ChevronRight, type LucideIcon } from 'lucide-react'

export function Action({
  icon: Icon,
  title,
  hint,
  detail,
  onClick,
  disabled,
}: {
  icon: LucideIcon
  title: string
  hint?: string
  detail?: ReactNode
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button className="sec-action" onClick={onClick} disabled={disabled}>
      <span className="sec-badge">
        <Icon aria-hidden size={23} />
      </span>
      <span className="sec-label">
        <strong>{title}</strong>
        {hint && <span>{hint}</span>}
      </span>
      {detail && <span className="sec-detail">{detail}</span>}
      <ChevronRight size={19} aria-hidden />
    </button>
  )
}

export function useTask() {
  const active = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function run(task: () => Promise<void>) {
    if (active.current) return
    active.current = true
    setPending(true)
    setError('')
    try {
      await task()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please try again.')
    } finally {
      active.current = false
      setPending(false)
    }
  }
  return { pending, error, run, clear: () => setError('') }
}

export function dateLabel(date: number, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }) {
  return new Intl.DateTimeFormat(document.documentElement.lang || 'en-US', options).format(date)
}
