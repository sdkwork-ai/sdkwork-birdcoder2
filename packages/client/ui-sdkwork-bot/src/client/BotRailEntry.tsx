/**
 * The bot rail cell: one icon cell in the mode group, directly below Home.
 * Clicking it selects the `bot` mode, whose page hosts the embedded application.
 */
import clsx from 'clsx'
import { RailTooltip } from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/sdkwork-rail-tooltip'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the rail's `mode.rail.entry` contract and the AppModeId
// vocabulary this cell's key belongs to.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import type { AppModeId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { BotIcon } from './BotIcon.tsx'
import css from './BotRailEntry.module.css'

/** Injected business face: the mode this cell selects. */
export interface BotRailEntryInjected {
  /** The keyed mode id owned by this entry. */
  mode: AppModeId
}

/** Full component props: runtime share (owner + standard) + injected face + locale seat. */
export type BotRailEntryProps =
  PropsRuntime<'mode.rail.entry'>
  & BotRailEntryInjected
  & PropsLocale<'bot'>

/**
 * Render the bot rail cell.
 * @param props - mode selection owner data, injected mode id, and locale seat.
 * @returns the rail cell button.
 */
export function BotRailEntry({ mode, active, setMode, t }: BotRailEntryProps) {
  return (
    <RailTooltip label={t('entry.label')} delayMs={500}>
      <button
        type="button"
        className={clsx(css.entry, active && css.active)}
        aria-label={t('entry.aria')}
        aria-pressed={active}
        onClick={() => { setMode(mode) }}
      >
        <BotIcon size={24} filled={active} />
      </button>
    </RailTooltip>
  )
}
