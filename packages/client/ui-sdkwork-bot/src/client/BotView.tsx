/**
 * The Bot mode page: a rectangle the shell draws the embedded application in.
 *
 * OpenMausBot is a React application, but not a component library: its modules
 * read the `window.ogb` preload bridge and its own server's API, and its styles
 * and assets are served from its own origin. Mounting them in this tree would
 * mean forking that whole application into this bundle, so the shell hosts it the
 * way Electron hosts any second application — a native view over this column —
 * and this page owns only the rectangle, the states around it, and the one
 * consequence of that stacking: a native view paints above the page, so a page
 * surface opened over the column has to make room for it.
 *
 * Making room never blanks the column. The page takes a frame of the view first
 * and stamps it under the surface as a placeholder, so the application area keeps
 * its last picture while a rail tooltip, hover card, menu or dialog draws above
 * it, and the live view returns as soon as the surface closes.
 *
 * The page never names the application's origin: the desktop module discovers a
 * payload, starts the server and answers with the origin it mounted.
 *
 * The surface runs with the person's own account — the shell seeds the
 * application's provider from the signed-in session — so the page never launches
 * it signed out. A restored mode or an expired session lands on a sign-in gate
 * instead: one explanation, one action, and the surface starts the moment the
 * session exists.
 * @module @deepseek-ai/dsh-client-ui-sdkwork-bot/client/BotView
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the layout service's keyed `mode.page` seat into this program.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: the `bot` locale namespace this component's props resolve.
import type {} from './locales.ts'
import { BotIcon } from './BotIcon.tsx'
import { overlayCoversColumn } from './overlay-probe.ts'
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
  open(bounds: ViewBounds, sessionToken?: string): Promise<{ url: string }>
  setBounds(bounds: ViewBounds): Promise<void>
  setVisible(visible: boolean): Promise<void>
  capture(): Promise<string>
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

/**
 * How long one captured frame stays reusable.
 *
 * Sweeping the rail opens and closes the same hover card within a second; reusing
 * the frame it already captured keeps that gesture from paying the capture twice
 * and from flickering the placeholder between two nearly identical pictures.
 */
const RECENT_FRAME_MS = 400

/**
 * How often the column may be re-probed.
 *
 * The probe runs a grid of hit tests, and pointer movement and mutations arrive
 * far faster than an overlay can appear; one probe per ~80ms still catches a
 * hover card that waits 140ms before it opens.
 */
const PROBE_INTERVAL_MS = 80

/**
 * How long a signed-out page waits before it shows the gate.
 *
 * A session restored at startup flips the gate open within a few frames; waiting
 * one beat means a person who is already signed in never sees a sign-in prompt.
 */
const GATE_GRACE_MS = 350

/** Injected business face: the session the surface requires. */
export interface BotViewInjected {
  hooks: {
    /** Live session state; the gate the whole page hangs on. */
    signedIn: HostObservable<boolean>
  }
  /** Demand a session from the in-page sign-in surface; true once signed in. */
  requestSignIn: () => Promise<boolean>
  /** The session token that seeds the application's provider, when held. */
  authToken: () => string | undefined
}

/** Full component props: the keyed `mode.page` seats, the session face, and the locale seat. */
export type BotViewProps =
  PropsRuntime<'mode.page'>
  & InjectFace<BotViewInjected>
  & PropsLocale<'bot'>

/** What the page is waiting on. */
type Phase =
  | { readonly kind: 'opening' }
  | { readonly kind: 'shown' }
  | { readonly kind: 'desktop-only' }
  | { readonly kind: 'unavailable'; readonly reason: string }

/**
 * Render the embedded application, the sign-in gate that precedes it, or the
 * state that explains its absence.
 * @param props - the runtime share (unused), the session face, and the locale seat.
 * @returns the mode page.
 */
export function BotView({ t, useSignedIn, requestSignIn, authToken }: BotViewProps) {
  const host = useRef<HTMLDivElement | null>(null)
  const signedIn = useSignedIn(snapshot => snapshot)
  const [phase, setPhase] = useState<Phase>({ kind: 'opening' })
  const [attempt, setAttempt] = useState(0)
  /** Whether the startup grace has passed, so a restored session never flashes the gate. */
  const [settled, setSettled] = useState(false)
  /** Whether the in-page sign-in surface is currently up. */
  const [signingIn, setSigningIn] = useState(false)
  /** Whether the last demand ended without a session. */
  const [dismissed, setDismissed] = useState(false)
  /** The captured frame shown under an overlay, or null when the view paints. */
  const [frozen, setFrozen] = useState<string | null>(null)
  /** The last capture, reused while it is recent enough. */
  const capture = useRef<{ url: string; at: number } | undefined>(undefined)
  /** Whether a close during the last open already bought one automatic retry. */
  const retriedOpen = useRef(false)
  /** The session token callback, read at open time without re-running the effect. */
  const tokenOf = useRef(authToken)
  tokenOf.current = authToken

  // A session restored at startup arrives a beat after first paint; hold the gate
  // back for that beat so a signed-in person never sees a sign-in prompt.
  useEffect(() => {
    if (signedIn) {
      setSettled(true)
      return
    }
    setSettled(false)
    const timer = window.setTimeout(() => { setSettled(true) }, GATE_GRACE_MS)
    return () => { window.clearTimeout(timer) }
  }, [signedIn])

  /**
   * Ask for a session from this surface.
   *
   * The session source flips the page open on success; bumping the attempt covers
   * a source that has not notified yet, and a dismissal returns the gate to its
   * idle look with one line explaining why nothing started.
   */
  const signIn = useCallback((): void => {
    if (signingIn) return
    setSigningIn(true)
    setDismissed(false)
    void requestSignIn()
      .then((signedInNow) => {
        if (!signedInNow) {
          setDismissed(true)
          return
        }
        setAttempt(current => current + 1)
      })
      .catch(() => { setDismissed(true) })
      .finally(() => { setSigningIn(false) })
  }, [signingIn, requestSignIn])

  // A native view draws above the page, so any page surface over this column — a
  // rail tooltip, the mobile card, the settings panel, a menu — lands behind it.
  // Conceal the view while one is over the column, under a frame of the view so
  // the column does not go blank, and restore it once the surface closes.
  useEffect(() => {
    const bridge = botPanelBridge()
    if (bridge === undefined || phase.kind !== 'shown' || !signedIn) return () => {}
    const column = host.current
    const state = { concealed: false, disposed: false, frame: 0, lastProbe: 0, seq: 0 }

    /** Reveal the live view, then clear the placeholder it was standing behind. */
    const reveal = (token: number): void => {
      void (async () => {
        await bridge.setVisible(true).catch(() => {})
        // Dropping the placeholder before the view is back would show one blank
        // frame between the two, so it waits for the reveal.
        if (!state.disposed && token === state.seq) setFrozen(null)
      })()
    }

    /** Take the view out of the way, under a frame captured just now. */
    const conceal = (token: number): void => {
      void (async () => {
        const recent = capture.current
        let frame: string | undefined
        if (recent !== undefined && performance.now() - recent.at <= RECENT_FRAME_MS) {
          frame = recent.url
        } else {
          frame = await bridge.capture().catch(() => undefined)
          if (frame !== undefined) capture.current = { url: frame, at: performance.now() }
        }
        if (state.disposed || token !== state.seq) return
        // A failed capture still conceals: the surface is what the person asked
        // for, and an empty column only costs the picture it was standing on.
        if (frame !== undefined) setFrozen(frame)
        await bridge.setVisible(false).catch(() => {})
      })()
    }

    const probe = (): void => {
      state.frame = 0
      if (state.disposed) return
      state.lastProbe = performance.now()
      const covered = overlayCoversColumn(column)
      if (covered === state.concealed) return
      state.concealed = covered
      const token = ++state.seq
      if (covered) conceal(token)
      else reveal(token)
    }

    // Trailing throttle: mutations and pointer movement both report far faster
    // than a surface can appear, and the first report after a quiet moment
    // probes immediately.
    const schedule = (): void => {
      if (state.frame !== 0 || state.disposed) return
      const wait = Math.max(0, PROBE_INTERVAL_MS - (performance.now() - state.lastProbe))
      state.frame = window.setTimeout(() => { probe() }, wait)
    }

    const observer = new MutationObserver(() => { schedule() })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'role', 'class', 'style', 'hidden', 'aria-hidden'],
    })
    window.addEventListener('pointermove', () => { schedule() }, true)
    window.addEventListener('resize', () => { schedule() })
    schedule()
    return () => {
      state.disposed = true
      state.seq += 1
      observer.disconnect()
      window.clearTimeout(state.frame)
      // Leaving the mode removes the view entirely; a concealed one must not
      // survive as an invisible overlay.
      if (state.concealed) void bridge.setVisible(true).catch(() => {})
    }
  }, [phase.kind, signedIn])

  useEffect(() => {
    const bridge = botPanelBridge()
    if (bridge === undefined) {
      setPhase({ kind: 'desktop-only' })
      return () => {}
    }
    // No session, no surface: the gate owns the column, and anything a previous
    // session opened goes away with it.
    if (!signedIn) {
      setPhase({ kind: 'opening' })
      setFrozen(null)
      void bridge.close().catch(() => {})
      return () => {}
    }
    // A function, not a local flag: TypeScript narrows a tested local to the
    // literal it was compared against, and the cleanup that sets it lives in
    // another closure, so every later read would be typed `false`.
    const lifecycle = { stopped: false }
    const stopped = (): boolean => lifecycle.stopped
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
      // Report even while opening: the shell creates the native view only after
      // starting the server, and the rectangle measured at mount can be
      // superseded by the window or a column settling before that. The shell
      // keeps the newest report and applies it when it reveals the view.
      void bridge.setBounds(boundsOf()).catch(() => {})
    }
    setPhase({ kind: 'opening' })
    void (async () => {
      try {
        // The token travels with the open so the shell seeds the application from
        // the session that was just established, not from a mirror that may still
        // be catching up.
        await bridge.open(boundsOf(), tokenOf.current())
        if (stopped()) return
        retriedOpen.current = false
        setPhase({ kind: 'shown' })
        // The column can resize while the application starts (a sidebar or a
        // right column opening during the wait); the bounds passed to `open`
        // are already stale then, and the observer reported them while no view
        // existed to move. Re-report the current rectangle once it does.
        sync()
      } catch (error) {
        // The shell knows why it refused (a taken data directory, a missing
        // payload, a busy port); the page repeats that reason instead of guessing.
        if (stopped()) return
        // A document that went away during the startup wait closes the view this
        // open was building; the page still wants the application, so ask once
        // more instead of reporting a start that never had a chance.
        const reason = error instanceof Error ? error.message : ''
        if (reason.includes('closed while it opened') && !retriedOpen.current) {
          retriedOpen.current = true
          setAttempt(current => current + 1)
          return
        }
        setPhase({ kind: 'unavailable', reason })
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
  }, [attempt, signedIn])

  return (
    <div className={css.host} ref={host}>
      {signedIn && phase.kind === 'shown' && frozen !== null ? (
        <img className={css.frozen} src={frozen} alt="" aria-hidden="true" />
      ) : null}
      {!signedIn ? (
        <div className={css.gate}>
          {!settled ? (
            <p className={css.checking} role="status">{t('gate.checking')}</p>
          ) : (
            <>
              <span className={css.gateMark} aria-hidden="true">
                <BotIcon size={32} />
              </span>
              <p className={css.heading}>{t('gate.title')}</p>
              <p className={css.detail}>{t('gate.detail')}</p>
              <Button
                variant="primary"
                size="md"
                disabled={signingIn}
                aria-busy={signingIn || undefined}
                onClick={signIn}
              >
                {signingIn ? t('gate.pending') : t('gate.action')}
              </Button>
              {dismissed ? <p className={css.note} role="status">{t('gate.dismissed')}</p> : null}
            </>
          )}
        </div>
      ) : phase.kind === 'shown' ? null : (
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
