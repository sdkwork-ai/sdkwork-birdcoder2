/**
 * The bot rail cell: one icon cell in the mode group, directly below Home.
 *
 * Activating it enters the `bot` mode through the shell's gate: a signed-in person
 * lands on the surface immediately, a signed-out one gets the sign-in surface and
 * the mode opens only after it reports a session. While that demand is outstanding
 * the cell stays busy and ignores further activation, so one gesture cannot raise
 * two sign-in requests.
 */
import { useState } from 'react'
import clsx from 'clsx'
import { RailTooltip } from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/sdkwork-rail-tooltip'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the rail's `mode.rail.entry` contract and the AppModeId
// vocabulary this cell's key belongs to.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import { BotIcon } from './BotIcon.tsx'
import css from './BotRailEntry.module.css'

/** Injected business face: the gated entry into the mode. */
export interface BotRailEntryInjected {
  /** Enter the bot mode, signing in first when no session is held. */
  enter: () => Promise<void>
}

/** Full component props: runtime share (owner + standard) + injected face + locale seat. */
export type BotRailEntryProps =
  PropsRuntime<'mode.rail.entry'>
  & BotRailEntryInjected
  & PropsLocale<'bot'>

/**
 * Render the bot rail cell.
 * @param props - mode selection owner data, the gated entry, and locale seat.
 * @returns the rail cell button.
 */
export function BotRailEntry({ enter, active, t }: BotRailEntryProps) {
  const [pending, setPending] = useState(false)
  const activate = (): void => {
    if (pending) return
    setPending(true)
    // The gate settles on the person's answer or on the session already being
    // there; either way the cell returns to its idle look.
    void enter().finally(() => { setPending(false) })
  }
  return (
    <RailTooltip label={t('entry.label')} delayMs={500}>
      <button
        type="button"
        className={clsx(css.entry, active && css.active, pending && css.pending)}
        aria-label={t('entry.aria')}
        aria-pressed={active}
        aria-busy={pending || undefined}
        disabled={pending}
        onClick={activate}
      >
        <BotIcon size={24} filled={active} />
      </button>
    </RailTooltip>
  )
}
