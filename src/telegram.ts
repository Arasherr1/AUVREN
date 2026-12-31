export interface EndpointFailure {
  type?: string
  status?: number
  message?: string
  parameters?: { status?: number; code?: string }
}

export interface Serverless {
  call(
    name: string,
    input: { method: string; path: string; body: object; account: string; session: string },
    callback: (error: EndpointFailure | null, result: unknown) => void,
  ): void
}

interface WebApp {
  Serverless?: Serverless
  initData: string
  ready(): void
  close(): void
  expand(): void
  isVersionAtLeast(v: string): boolean
  setHeaderColor(color: string): void
  setBackgroundColor(color: string): void
  setBottomBarColor(color: string): void
  BackButton: {
    show(): void
    hide(): void
    onClick(fn: () => void): void
    offClick(fn: () => void): void
  }
  HapticFeedback: { selectionChanged(): void; notificationOccurred(kind: 'success' | 'error'): void }
}
declare global {
  interface Window {
    Telegram?: { WebApp: WebApp }
  }
}
export const telegram = window.Telegram?.WebApp
export function nativeTarget(mode: string, host: string) {
  return mode === 'telegram' || /^app[0-9]+\.tgcloud\.ai$/i.test(host)
}
export const nativeTelegram = nativeTarget(import.meta.env.MODE, location.hostname)
export const inTelegram = !!telegram?.initData || /(?:^#|&)tgWebAppData=/.test(location.hash)
let haptics = true
export function preferences(enabled: boolean, language: string) {
  haptics = enabled
  document.documentElement.lang = language
}
export function feedback(kind: 'selection' | 'success' | 'error' = 'selection') {
  if (!haptics || !inTelegram || !telegram?.isVersionAtLeast('6.1')) return
  if (kind === 'selection') telegram.HapticFeedback.selectionChanged()
  else telegram.HapticFeedback.notificationOccurred(kind)
}
export const useHaptic = () => feedback
export function connectBack(enabled: boolean, goBack: () => void) {
  if (!inTelegram || !telegram?.isVersionAtLeast('6.1')) return
  const button = telegram.BackButton
  if (!enabled) {
    button.hide()
    return
  }
  button.show()
  const click = () => {
    const modal = document.querySelector('dialog[open]')
    if (modal) modal.dispatchEvent(new Event('cancel', { cancelable: true }))
    else goBack()
  }
  button.onClick(click)
  return () => {
    button.offClick(click)
    button.hide()
  }
}
export function setupViewport() {
  if (inTelegram && telegram) {
    telegram.ready()
    telegram.expand()
    if (telegram.isVersionAtLeast('6.9')) {
      telegram.setHeaderColor('#05070A')
      telegram.setBackgroundColor('#05070A')
    }
    if (telegram.isVersionAtLeast('7.10')) telegram.setBottomBarColor('#05070A')
  }
  const visual = window.visualViewport
  const resize = () => {
    const active = document.activeElement
    const editing = active?.matches('input,textarea')
    const keyboard = !!editing && (visual?.height ?? innerHeight) < screen.height * 0.76
    document.documentElement.classList.toggle('keyboard', keyboard)
    if (keyboard) active?.scrollIntoView({ block: 'nearest' })
  }
  visual?.addEventListener('resize', resize)
  document.addEventListener('focusin', resize)
  document.addEventListener('focusout', () => requestAnimationFrame(resize))
}
