/**
 * Focus a Conversation composer after navigation mounts its composer card.
 *
 * The navigation updates stores synchronously, while React mounts the target
 * composer on a later commit. Waiting for the composer card of the exact
 * Session makes focus independent of both the mount order and modal cleanup.
 */

/** What one post-navigation focus attempt reads and calls. */
export interface ComposerFocusOptions {
  /** Whether the target Session is still the main view. */
  readonly isCurrent: () => boolean
  /** Whether the navigation owner has been disposed. */
  readonly aborted?: () => boolean
  /** The mounted composer card for the target Session, when present. */
  readonly card: () => Element | null
  /** Focus the target Session's composer input. */
  readonly focus: () => void
  readonly now?: () => number
  readonly schedule?: (callback: () => void) => void
  readonly limitMs?: number
}

/**
 * Focus the composer once its card for the navigated Session is mounted,
 * retrying a bounded time while navigation or React rendering settles.
 * @param options - readiness readers and focus action.
 */
export function focusComposerWhenReady(options: ComposerFocusOptions): void {
  const now = options.now ?? (() => performance.now())
  const schedule = options.schedule ?? ((callback: () => void) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(callback)
    else setTimeout(callback, 16)
  })
  const deadline = now() + (options.limitMs ?? 2000)
  const attempt = (): void => {
    if (options.aborted?.() === true || !options.isCurrent()) return
    const card = options.card()
    if (card !== null) {
      options.focus()
      const active = card.ownerDocument.activeElement
      if (active !== null && card.contains(active)) return
    }
    if (now() < deadline) schedule(attempt)
  }
  schedule(attempt)
}
