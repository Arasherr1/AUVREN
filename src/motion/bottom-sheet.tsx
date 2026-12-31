// Blacknest Motion UI, adapted to one auto-height snap point and native
// dialog focus containment, scroll locking, Telegram back and safe areas.
import { motion, type PanInfo, useDragControls, useReducedMotion } from 'motion/react'
import { type ReactNode, useLayoutEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { EASE_DRAWER } from './ease'

const DRAWER = { duration: 0.3, ease: EASE_DRAWER } as const

export function Sheet({
  title,
  onClose,
  children,
  locked = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  locked?: boolean
}) {
  const dragControls = useDragControls()
  const sheetRef = useRef<HTMLDialogElement>(null)
  const reduce = useReducedMotion()
  const [closing, setClosing] = useState(false)
  const uid = useId()
  useLayoutEffect(() => {
    const dialog = sheetRef.current!
    const previous = document.activeElement
    const body = document.body
    const scrollY = window.scrollY
    const prev = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      overflow: body.style.overflow,
    }
    Object.assign(body.style, {
      position: 'fixed',
      top: `-${scrollY}px`,
      left: '0',
      right: '0',
      overflow: 'hidden',
    })
    dialog.showModal()
    return () => {
      dialog.close()
      Object.assign(body.style, prev)
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
      window.scrollTo(0, scrollY)
    }
  }, [])
  const dismiss = () => {
    if (!locked) setClosing(true)
  }
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.velocity.y > 600 || info.offset.y > 120) dismiss()
  }
  const away = reduce ? { opacity: 0, y: 0 } : { opacity: 1, y: '100%' }
  return createPortal(
    <dialog
      ref={sheetRef}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex="0"]',
          ),
        ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0)
        const index = controls.findIndex((el) => el === document.activeElement)
        if (!controls.length) {
          event.preventDefault()
          return
        }
        if (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1)) {
          event.preventDefault()
          controls[event.shiftKey ? controls.length - 1 : 0].focus()
        }
      }}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
      aria-labelledby={uid}
      className="sheet-root"
    >
      <motion.div
        className="scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: closing ? 0 : 1 }}
        transition={reduce ? { duration: 0 } : DRAWER}
        onClick={dismiss}
      />
      <motion.div
        className="sheet"
        drag={locked || reduce ? false : 'y'}
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0.02, bottom: 0.4 }}
        dragMomentum={false}
        onDragEnd={onDragEnd}
        initial={away}
        animate={closing ? away : { opacity: 1, y: 0 }}
        transition={reduce ? { duration: 0.04 } : DRAWER}
        onAnimationComplete={() => {
          if (closing) onClose()
        }}
      >
        <div className="drag" onPointerDown={(e) => dragControls.start(e)}>
          <span />
        </div>
        <div className="row sheet-title">
          <h2 id={uid}>{title}</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            onClick={dismiss}
            disabled={locked}
          >
            <X size={21} />
          </button>
        </div>
        <div className="sheet-content">{children}</div>
      </motion.div>
    </dialog>,
    document.body,
  )
}
