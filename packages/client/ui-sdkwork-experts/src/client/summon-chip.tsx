/**
 * The composer chip that shows the expert summoned into one conversation.
 *
 * It sits in the composer tool row, to the right of the permission control, and
 * is the complete visible state of a summon: the expert's name plus the remove
 * action. Removing it drops the pin, and with it the Host's instruction to
 * delegate this conversation's tasks to that expert.
 *
 * The chip is display only: the store owns the pin and the Remote owns the
 * write, so a refused removal leaves the chip in place rather than lying about
 * a state the Host did not accept.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-experts/summon-chip
 */
import * as React from 'react'
import type { AgencyKey } from './locales.js'
import type { AgencySummonStore } from './summon-store.js'

/** Props of the summoned-expert chip entry. */
export interface SummonChipsProps {
  /** The conversation whose pin this chip renders. */
  sessionId: string
  /** The pin store shared with the market's summon action. */
  summon: AgencySummonStore
  /** The plugin's locale seat. */
  t: (key: AgencyKey, params?: Record<string, string | number>) => string
}

/**
 * Render every expert pinned to one conversation, each with its remove action.
 * @param props - the session, the pin store and the translator.
 * @returns the chip row, or null when this conversation has no pin.
 */
export function SummonChips({ sessionId, summon, t }: SummonChipsProps): React.ReactElement | null {
  const subscribe = React.useCallback(
    (listener: () => void) => summon.subscribe(listener),
    [summon],
  )
  const readSnapshot = React.useCallback(() => summon.snapshot(sessionId), [sessionId, summon])
  const experts = React.useSyncExternalStore(subscribe, readSnapshot)
  // A reloaded composer starts from the Host's record of the pin, so the chip
  // describes the conversation rather than this tab's memory of it.
  React.useEffect(() => { void summon.hydrate(sessionId) }, [sessionId, summon])
  if (experts.length === 0) return null
  return (
    <div className="aag-summon-row" data-agency-summon-row="">
      {experts.map(expert => (
        <span key={expert.slug} className="aag-summon-chip" data-agency-summon={expert.slug}>
          <button
            type="button"
            className="aag-summon-remove"
            aria-label={t('summon.remove', { name: expert.name })}
            title={t('summon.removeTitle')}
            onClick={() => { void summon.remove(sessionId, expert.slug) }}
          >
            <span aria-hidden="true">×</span>
          </button>
          <span className="aag-summon-name">{expert.name}</span>
        </span>
      ))}
    </div>
  )
}
