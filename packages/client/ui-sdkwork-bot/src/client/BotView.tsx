/**
 * The Bot mode page: the embedded application in the frame's centre column.
 *
 * OpenMausBot is a React application, but not a component library: its modules
 * read the `window.ogb` preload bridge and its own server's API, and its styles
 * and assets are served from its own origin. Forking that into this bundle is not
 * an option, so the page frames the origin the shell answers with — a loopback
 * hop in front of the application's server, which presents this shell as the
 * owner and drops the application's framing refusals.
 *
 * An iframe rather than a native view is what keeps the shell's own chrome
 * legible: a native view always paints above the page, so every rail tooltip,
 * popover and dialog opened over this column used to be drawn behind the
 * application. Page content stacks over an iframe the way it stacks over any
 * other mode page.
 *
 * The page never names the origin: the shell owns discovery, port allocation and
 * the server's lifetime, and a browser build has no shell to answer at all.
 * @module @deepseek-ai/dsh-client-ui-sdkwork-bot/client/BotView
 */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the layout service's keyed `mode.page` seat into this program.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: the `bot` locale namespace this component's props resolve.
import type {} from './locales.ts'
import css from './BotView.module.css'

/** The shell's Bot panel controls, when this page runs inside the desktop shell. */
interface BotPanelBridge {
  open(): Promise<{ url: string }>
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
  | { readonly kind: 'shown'; readonly url: string }
  | { readonly kind: 'desktop-only' }
  | { readonly kind: 'unavailable' }

/**
 * Render the framed application, or the state that explains its absence.
 * @param props - the runtime share (unused) and the locale seat.
 * @returns the mode page.
 */
export function BotView({ t }: BotViewProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'opening' })
  const [attempt, setAttempt] = useState(0)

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
    setPhase({ kind: 'opening' })
    void (async () => {
      try {
        const opened = await bridge.open()
        if (lifecycle.stopped) return
        setPhase({ kind: 'shown', url: opened.url })
      } catch {
        if (!lifecycle.stopped) setPhase({ kind: 'unavailable' })
      }
    })()
    return () => {
      lifecycle.stopped = true
      // Leaving the mode releases the page's claim; the shell keeps the server
      // running, so the next visit is instant.
      void bridge.close().catch(() => {})
    }
  }, [attempt])

  return (
    <div className={css.host}>
      {phase.kind === 'shown' ? (
        <iframe
          className={css.frame}
          src={phase.url}
          title={t('view.title')}
          // The application reads its own origin's storage; anything beyond that
          // (camera, geolocation, downloads) stays refused.
          allow="clipboard-read; clipboard-write"
          referrerPolicy="no-referrer"
        />
      ) : (
        <div className={css.state}>
          <p className={css.heading}>{t('view.title')}</p>
          <p className={css.detail}>
            {phase.kind === 'opening'
              ? t('view.probing')
              : phase.kind === 'desktop-only' ? t('view.desktopOnly') : t('view.unavailable')}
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
