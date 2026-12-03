/**
 * The Bot mode page: a rectangle the shell draws the embedded application in.
 *
 * OpenMausBot is a React application, but not a component library: its modules
 * read the `window.ogb` preload bridge and its own server's API, and its styles
 * and assets are served from its own origin. Mounting them in this tree would
 * mean forking that whole application into this bundle, so the shell hosts it the
 * way Electron hosts any second application — a native view over this column —
 * and this page owns only the rectangle and the states around it.
 *
 * The page never names the application's origin: the desktop module discovers a
 * payload, starts the server and answers with the origin it mounted.
 * @module @deepseek-ai/dsh-client-ui-sdkwork-bot/client/BotView
 */
import { useEffect, useRef, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the layout service's keyed `mode.page` seat into this program.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: the `bot` locale namespace this component's props resolve.
import type {} from './locales.ts'
import css from './BotView.module.css'

/** Rectangle in window-content coordinates, as the native view expects it. */
interface ViewBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The shell's Bot panel controls, when this page runs inside the desktop shell. */
interface BotPanelBridge {
  open(bounds: ViewBounds): Promise<{ url: string }>
  setBounds(bounds: ViewBounds): Promise<void>
  setVisible(visible: boolean): Promise<void>
  close(): Promise<void>
}

/**
 * The desktop bridge, or undefined in a browser build.
 * @returns the Bot panel controls when the desktop shell exposed them.
 */
function botPanelBridge(): BotPanelBridge | undefined {
  const desktop = (globalThis as { sdkworkDesktop?: { botPanel?: BotPanelBridge } }).sdkworkDesktop
  return desktop?.botPanel
}

/** Full component props: the keyed `mode.page` seats plus the locale seat. */
export type BotViewProps =
  PropsRuntime<'mode.page'>
  & PropsLocale<'bot'>

/** What the page is waiting on. */
type Phase =
  | { readonly kind: 'opening' }
  | { readonly kind: 'shown' }
  | { readonly kind: 'desktop-only' }
  | { readonly kind: 'unavailable'; readonly reason: string }

/**
 * Render the embedded application, or the state that explains its absence.
 * @param props - the runtime share (unused) and the locale seat.
 * @returns the mode page.
 */
export function BotView({ t }: BotViewProps) {
  const host = useRef<HTMLDivElement | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'opening' })
  const [attempt, setAttempt] = useState(0)

  // A native view draws above the page, so any product overlay opened over this
  // column — a dialog, the mobile pairing sheet — would sit behind it. Conceal
  // the view while one is open and restore it once it closes.
  useEffect(() => {
    const bridge = botPanelBridge()
    if (bridge === undefined || phase.kind !== 'shown') return () => {}
    let concealed = false
    const sync = (): void => {
      const overlay = document.querySelector('[role="dialog"], dialog[open]') !== null
      if (overlay === concealed) return
      concealed = overlay
      void bridge.setVisible(!overlay).catch(() => {})
    }
    const observer = new MutationObserver(() => { sync() })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'role'],
    })
    sync()
    return () => {
      observer.disconnect()
      // Leaving the mode removes the view entirely; a concealed one must not
      // survive as an invisible overlay.
      if (concealed) void bridge.setVisible(true).catch(() => {})
    }
  }, [phase.kind])

  useEffect(() => {
    const bridge = botPanelBridge()
    if (bridge === undefined) {
      setPhase({ kind: 'desktop-only' })
      return () => {}
    }
    // A function, not a local flag: TypeScript narrows a tested local to the
    // literal it was compared against, and the cleanup that sets it lives in
    // another closure, so every later read would be typed `false`.
    const lifecycle = { stopped: false }
    const stopped = (): boolean => lifecycle.stopped
    let shown = false
    const element = host.current
    const boundsOf = (): ViewBounds => {
      const rect = element?.getBoundingClientRect()
      return {
        x: Math.max(0, Math.round(rect?.left ?? 0)),
        y: Math.max(0, Math.round(rect?.top ?? 0)),
        width: Math.max(0, Math.round(rect?.width ?? 0)),
        height: Math.max(0, Math.round(rect?.height ?? 0)),
      }
    }
    const sync = (): void => {
      if (shown) void bridge.setBounds(boundsOf()).catch(() => {})
    }
    setPhase({ kind: 'opening' })
    void (async () => {
      try {
        await bridge.open(boundsOf())
        if (stopped()) return
        shown = true
        setPhase({ kind: 'shown' })
      } catch (error) {
        // The shell knows why it refused (a taken data directory, a missing
        // payload, a busy port); the page repeats that reason instead of guessing.
        if (!stopped()) setPhase({ kind: 'unavailable', reason: error instanceof Error ? error.message : '' })
      }
    })()
    // The centre column resizes with the window, the rail, and the right column;
    // the native view has to follow every change or it drifts off its column.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(sync)
    if (observer !== undefined && element !== null) observer.observe(element)
    window.addEventListener('resize', sync)
    return () => {
      lifecycle.stopped = true
      observer?.disconnect()
      window.removeEventListener('resize', sync)
      // Leaving the mode hides the view; the embedded server keeps running.
      void bridge.close().catch(() => {})
    }
  }, [attempt])

  return (
    <div className={css.host} ref={host}>
      {phase.kind === 'shown' ? null : (
        <div className={css.state}>
          <p className={css.heading}>{t('view.title')}</p>
          <p className={css.detail}>
            {phase.kind === 'opening'
              ? t('view.probing')
              : phase.kind === 'desktop-only'
                ? t('view.desktopOnly')
                : t('view.unavailable', { reason: phase.reason === '' ? t('view.unavailableReason') : phase.reason })}
          </p>
          {phase.kind === 'unavailable' ? (
            <button
              type="button"
              className={css.retry}
              onClick={() => { setAttempt(current => current + 1) }}
            >
              {t('view.retry')}
            </button>
          ) : null}
        </div>
      )}
    </div>
  )
}
