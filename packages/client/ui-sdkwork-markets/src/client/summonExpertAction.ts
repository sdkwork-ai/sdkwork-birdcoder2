/**
 * The expert and team cards' summon action, as one testable unit.
 *
 * A summon enables the selection, opens a conversation, focuses its composer
 * and pins the selection to that conversation. The pin is the built-in expert
 * package's own state: it renders the chip in the composer tool row beside the
 * permission control and tells the model to delegate, so this action only has
 * to hand the selection over.
 *
 * Summoning is never allowed to send a message. Every failure is reported with
 * its phase and reason so the surface can show a toast instead of silently
 * falling back to a message or claiming a pin the Host did not accept.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/summonExpertAction
 */
import type { AgencyExpertSummon } from './expertUsage.ts'

/** One expert or expert team the catalog card hands over. */
export interface SummonSelectionInput {
  kind: 'expert' | 'team'
  /** Stable expert slug, or the stable team id for a team. */
  slug: string
  name: string
  /** The avatar glyph the card showed, carried into the composer chip. */
  emoji?: string
  /** Managed agent id in `sdkwork-agents`, when the selection is a managed agent. */
  agentId?: string
  /** Delivery shape of a managed agent selection. */
  agentKind?: 'conversation' | 'local-execution'
  /** Where a managed-agent selection came from. */
  source?: 'catalog' | 'agent'
}

/** The step at which a summon failed. */
export type SummonFailurePhase = 'validate' | 'enable' | 'open' | 'service' | 'bind'

/** One failed summon, with the selection and underlying error for the toast. */
export interface SummonFailure {
  readonly phase: SummonFailurePhase
  readonly selection: SummonSelectionInput
  readonly error?: unknown
}

/** Everything one summon needs from the surface that owns it. */
export interface SummonActionDeps {
  /**
   * Confirm the selection is a legitimate summonable agent before any session
   * side effect. Resolving to a refined selection lets a live validation pass
   * canonical identity; rejection fails the summon with its reason.
   */
  validate?(selection: SummonSelectionInput): Promise<SummonSelectionInput | void>
  /** Enable the selection in the built-in package; rejection fails the summon. */
  enable(selection: SummonSelectionInput): Promise<void>
  /** Run the New Session flow and resolve the conversation that landed. */
  openConversation(): Promise<string | undefined>
  /** Resolve the package's pin capability at call time; it may mount later. */
  resolveSummon(): AgencyExpertSummon | undefined
  /** Return keyboard focus to the opened conversation's composer. */
  focus(sessionId: string): void
  /** Report one failed summon so the surface shows a toast with its reason. */
  fail(failure: SummonFailure): void
  /** Log the underlying failure without replacing the user-facing toast. */
  warn?(message: string, detail?: unknown): void
}

/**
 * Build the card's summon action.
 * @param deps - the surface's enable, session, focus, pin and failure channels.
 * @returns the action the catalog page calls with one card's expert or team.
 */
export function createSummonAction(deps: SummonActionDeps): (selection: SummonSelectionInput) => void {
  const fail = (failure: SummonFailure, message: string): void => {
    deps.warn?.(message, failure.error)
    deps.fail(failure)
  }
  return (initialSelection) => {
    void (async () => {
      let selection = initialSelection
      if (deps.validate !== undefined) {
        try {
          const refined = await deps.validate(selection)
          if (refined !== undefined) selection = refined
        } catch (error) {
          fail({ phase: 'validate', selection, error }, '[markets] summoned selection failed validation:')
          return
        }
      }
      try {
        await deps.enable(selection)
      } catch (error) {
        fail({ phase: 'enable', selection, error }, '[markets] could not enable the summoned selection:')
        return
      }
      let sessionId: string | undefined
      try {
        sessionId = await deps.openConversation()
      } catch (error) {
        fail({ phase: 'open', selection, error }, '[markets] could not open the summon conversation:')
        return
      }
      if (sessionId === undefined) {
        fail({ phase: 'open', selection }, '[markets] summon skipped: no session landed')
        return
      }
      // Focus before the pin write settles: even a refused pin must leave the
      // reader in the conversation they just opened, ready to type.
      deps.focus(sessionId)
      const summon = deps.resolveSummon()
      if (summon === undefined) {
        fail({ phase: 'service', selection }, '[markets] summon failed: the expert package pin service is unavailable')
        return
      }
      try {
        const accepted = await summon.bind(sessionId, selection.kind === 'team'
          ? { kind: 'team', slug: selection.slug, name: selection.name }
          : {
            slug: selection.slug,
            name: selection.name,
            ...(selection.emoji === undefined ? {} : { emoji: selection.emoji }),
          })
        if (accepted === false) fail({ phase: 'bind', selection }, '[markets] summon failed: the conversation pin was refused')
      } catch (error) {
        fail({ phase: 'bind', selection, error }, '[markets] could not pin the summoned selection:')
      }
    })()
  }
}
