/**
 * The Search mode's rail entry: its 44px icon cell inside the rail's keyed
 * `mode.rail.entry` slot. The rail shell passes the live selection state
 * (active + setMode) as owner props, and this entry knows its own mode id
 * through the registration's inject closure; it swaps its glyph to the filled
 * weight while active.
 */
import clsx from 'clsx'
import { RailTooltip } from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/sdkwork-rail-tooltip'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the rail-entry slot contract (ui-sdkwork-app-modes' declaration).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import { SearchIcon, SearchIconFilled } from './icons.tsx'
import css from './RailEntry.module.css'

/** Injected business face: this entry's mode id (the keyed registration's key). */
export interface SearchRailEntryInjected {
  /** The entry's own mode id. */
  readonly mode: 'search'
}

/** Full component props: runtime share (owner + standard) + injected mode + locale seat. */
export type SearchRailEntryProps =
  PropsRuntime<'mode.rail.entry'>
  & SearchRailEntryInjected
  & PropsLocale<'search'>

/**
 * Render the Search rail entry cell.
 * @param props - composed slot props (owner share + injected mode + locale seat).
 * @returns the entry button element tree.
 */
export function SearchRailEntry({ mode, active, setMode, t }: SearchRailEntryProps) {
  const Icon = active ? SearchIconFilled : SearchIcon
  return (
    <RailTooltip label={t('mode.search')} delayMs={500}>
      <button
        type="button"
        className={clsx(css.entry, active && css.active)}
        aria-label={t('mode.search.label')}
        aria-pressed={active}
        onClick={() => { setMode(mode) }}
      >
        <Icon size={24} />
      </button>
    </RailTooltip>
  )
}
