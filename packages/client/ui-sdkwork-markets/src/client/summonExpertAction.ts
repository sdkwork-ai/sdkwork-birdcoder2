/**
 * The expert card's summon action, as one testable unit.
 *
 * A summon is open a conversation → pin the expert to it, while enabling the
 * expert is best effort in the background. The pin is the built-in expert
 * package's own state: it renders the compositor chip and tells the model to
 * delegate, so this action only has to hand the expert over. Enabling is the
 * catalog's curation step; awaiting it would let a slow or unavailable
 * settings Remote decide whether the summon happens at all.
 * When that capability is absent (the package's row switched off) or refuses,
 * the action falls back to the older hand-off — the conversation still opens
 * with the expert's mention — rather than claiming a pin nothing owns.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/summonExpertAction
 */
import type { AgencyExpertSummon } from './expertUsage.ts'

/** Everything one summon needs from the surface that owns it. */
export interface SummonExpertDeps {
  /** Enable the expert in the built-in package; best effort, never awaited by the summon. */
  enable(slug: string): Promise<void>
  /** Run the New Session flow and resolve the conversation that landed. */
  openConversation(): Promise<string | undefined>
  /** Resolve the package's pin capability at call time; it may mount later. */
  resolveSummon(): AgencyExpertSummon | undefined
  /** Send one composed message into an already-opened conversation. */
  sendPrompt(sessionId: string, text: string): void
  /** The mention text the fallback hand-off sends. */
  mention(name: string): string
  /** Report a degraded step without failing the summon. */
  warn(message: string, detail?: unknown): void
}

/** The expert shape a catalog card hands over. */
export interface SummonedExpertInput {
  slug: string
  name: string
  /** The avatar glyph the card showed, carried into the composer chip. */
  emoji?: string
}

/**
 * Build the card's summon action.
 * @param deps - the surface's enable, session, pin and fallback channels.
 * @returns the action the catalog page calls with one card's expert.
 */
export function createSummonExpertAction(deps: SummonExpertDeps): (expert: SummonedExpertInput) => void {
  return (expert) => {
    void (async () => {
      // The pin alone makes the expert runnable in this conversation (the
      // Host honors a pinned expert even when its enable write has not
      // landed), so a settings write must never block the conversation.
      void Promise.resolve().then(() => deps.enable(expert.slug)).catch((error: unknown) => {
        deps.warn('[markets] could not enable the catalog expert:', error)
      })
      const sessionId = await deps.openConversation()
      if (sessionId === undefined) {
        deps.warn('[markets] summon skipped: no session landed')
        return
      }
      const summon = deps.resolveSummon()
      if (summon === undefined) {
        deps.sendPrompt(sessionId, deps.mention(expert.name))
        return
      }
      try {
        if (!await summon.bind(
          sessionId,
          {
            slug: expert.slug,
            name: expert.name,
            ...(expert.emoji === undefined ? {} : { emoji: expert.emoji }),
          },
          { fresh: true },
        )) {
          deps.sendPrompt(sessionId, deps.mention(expert.name))
        }
      } catch (error) {
        deps.warn('[markets] could not pin the summoned expert:', error)
        deps.sendPrompt(sessionId, deps.mention(expert.name))
      }
    })()
  }
}
