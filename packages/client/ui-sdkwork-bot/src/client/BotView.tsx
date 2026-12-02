/**
 * The bot panel: OpenMausBot's web UI embedded in the frame's centre column.
 *
 * The application is a separate process serving its own page, so this component
 * owns only the frame and its states: probing which loopback origin answered,
 * showing the application once it does, and explaining the absence when no
 * origin answers (a Web build without the bundled application, or a desktop
 * build launched with `DSH_DESKTOP_OPENMAUSBOT_AUTOSTART=0`).
 * @module @deepseek-ai/dsh-client-ui-sdkwork-bot/client/BotView
 */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BOT_ORIGIN_CANDIDATES } from './origins.ts'
// Type-only: the `bot` locale namespace this component's props resolve.
import type {} from './types.ts'
import css from './BotView.module.css'

/**
 * Full component props: the keyed `main` panel seats plus the locale seat.
 *
 * The panel injects nothing — it owns the whole surface it shows — so there is
 * no business face to compose in.
 */
export type BotViewProps =
  PropsRuntime<'main'>
  & PropsLocale<'bot'>

/**
 * Which origin is serving, or why none is.
 *
 * `probing` covers the first check only: a `no-cors` request resolves for any
 * reachable origin (the response is opaque) and rejects when nothing listens, so
 * its settlement is the answer without reading a byte of the application.
 */
type Origin =
  | { readonly kind: 'probing' }
  | { readonly kind: 'ready'; readonly url: string }
  | { readonly kind: 'unavailable' }

/**
 * Probe the candidate origins in order and keep the first that answers.
 * @param attempt - increments on every retry the user requests.
 * @returns the resolved origin state.
 */
function useServedOrigin(attempt: number): Origin {
  const [origin, setOrigin] = useState<Origin>({ kind: 'probing' })
  useEffect(() => {
    let cancelled = false
    setOrigin({ kind: 'probing' })
    const probe = async (): Promise<void> => {
      for (const candidate of BOT_ORIGIN_CANDIDATES) {
        try {
          await fetch(candidate, { mode: 'no-cors', cache: 'no-store' })
          if (!cancelled) setOrigin({ kind: 'ready', url: candidate })
          return
        } catch {
          // Nothing listens on this one; the next candidate owns the surface.
        }
      }
      if (!cancelled) setOrigin({ kind: 'unavailable' })
    }
    void probe()
    return () => { cancelled = true }
  }, [attempt])
  return origin
}

/**
 * Render the embedded application, or the state that explains its absence.
 * @param props - the runtime share and the locale seat.
 * @returns the panel body.
 */
export function BotView({ t }: BotViewProps) {
  const [attempt, setAttempt] = useState(0)
  const origin = useServedOrigin(attempt)
  if (origin.kind === 'ready') {
    return (
      <iframe
        className={css.frame}
        src={origin.url}
        title={t('view.title')}
        // The application is a first-party loopback surface, not third-party
        // content: it keeps its own origin and storage rather than a sandbox.
        referrerPolicy="no-referrer"
      />
    )
  }
  return (
    <div className={css.state}>
      <p className={css.heading}>{t('view.title')}</p>
      <p className={css.detail}>
        {origin.kind === 'probing' ? t('view.probing') : t('view.unavailable')}
      </p>
      {origin.kind === 'unavailable' ? (
        <button
          type="button"
          className={css.retry}
          onClick={() => { setAttempt(current => current + 1) }}
        >
          {t('view.retry')}
        </button>
      ) : null}
    </div>
  )
}
