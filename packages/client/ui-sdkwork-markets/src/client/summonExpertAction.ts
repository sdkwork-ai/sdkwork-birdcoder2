/**
 * The expert card's summon action, as one testable unit.
 *
 * A summon is enable → open a conversation → pin the expert to it. The pin is
 * the built-in expert package's own state: it renders the compositor chip and
 * tells the model to delegate, so this action only has to hand the expert over.
 * When that capability is absent (the package's row switched off) or refuses,
 * the action falls back to the older hand-off — the conversation still opens
 * with the expert's mention — rather than claiming a pin nothing owns.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/summonExpertAction
 */
import type { AgencyExpertSummon } from './expertUsage.ts'

/** Everything one summon needs from the surface that owns it. */
export interface SummonExpertDeps {
  /** Enable the expert in the built-in package; failures are reported, not fatal. */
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
}

/**
 * Build the card's summon action.
 * @param deps - the surface's enable, session, pin and fallback channels.
 * @returns the action the catalog page calls with one card's expert.
 */
export function createSummonExpertAction(deps: SummonExpertDeps): (expert: SummonedExpertInput) => void {
  return (expert) => {
    void (async () => {
      try {
        await deps.enable(expert.slug)
      } catch (error) {
        deps.warn('[markets] could not enable the catalog expert:', error)
      }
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
        if (!await summon.bind(sessionId, { slug: expert.slug, name: expert.name })) {
          deps.sendPrompt(sessionId, deps.mention(expert.name))
        }
      } catch (error) {
        deps.warn('[markets] could not pin the summoned expert:', error)
        deps.sendPrompt(sessionId, deps.mention(expert.name))
      }
    })()
  }
}
