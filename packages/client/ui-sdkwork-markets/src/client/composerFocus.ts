/**
 * Bring keyboard focus to a conversation composer after a summon.
 *
 * The market unmounts while the conversation mounts, and New Session can reuse
 * a blank conversation whose composer already existed. Waiting for the
 * composer card of the exact session makes the focus independent of both.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/composerFocus
 */

/** What one post-navigation focus attempt reads and calls. */
export interface ComposerFocusOptions {
  readonly sessionId: string
  /** Whether this summon's conversation is still the selected one. */
  readonly isCurrent: () => boolean
  /** The mounted composer card for the session, when the render has landed. */
  readonly card: () => Element | null
  /** Focus the session's composer input. */
  readonly focus: () => void
  readonly now?: () => number
  readonly schedule?: (callback: () => void) => void
  readonly limitMs?: number
}

/**
 * Focus the composer once its card for `sessionId` is mounted, retrying a
 * bounded time while navigation or React rendering settles.
 * @param options - the session identity, readiness readers and focus action.
 */
export function focusComposerWhenReady(options: ComposerFocusOptions): void {
  const now = options.now ?? (() => performance.now())
  const schedule = options.schedule ?? ((callback: () => void) => { requestAnimationFrame(callback) })
  const deadline = now() + (options.limitMs ?? 2000)
  const attempt = (): void => {
    if (!options.isCurrent()) return
    const card = options.card()
    if (card !== null) {
      options.focus()
      if (card.contains(document.activeElement)) return
    }
    if (now() < deadline) schedule(attempt)
  }
  schedule(attempt)
}
