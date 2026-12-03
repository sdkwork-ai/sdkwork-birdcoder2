/**
 * The Collections mode's rail entry: its 44px icon cell inside the rail's
 * keyed `mode.rail.entry` slot. The rail shell passes live selection state as
 * owner props; this entry knows its mode id through the registration's inject
 * closure and swaps its glyph to the filled weight while active.
 */
import clsx from 'clsx'
import { RailTooltip } from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/sdkwork-rail-tooltip'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the rail-entry slot contract (ui-sdkwork-app-modes' declaration).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import { CollectionsIcon, CollectionsIconFilled } from './icons.tsx'
import css from './RailEntry.module.css'

/** Injected business face: this entry's mode id (the keyed registration's key). */
export interface CollectionsRailEntryInjected {
  /** The entry's own mode id. */
  mode: 'collections'
}

/** Full component props: runtime share (owner + standard) + injected mode + locale seat. */
export type CollectionsRailEntryProps =
  PropsRuntime<'mode.rail.entry'>
  & CollectionsRailEntryInjected
  & PropsLocale<'collections'>

/**
 * Render the Collections rail entry cell.
 * @param props - composed slot props (owner share + injected mode + locale seat).
 * @returns the entry button element tree.
 */
export function CollectionsRailEntry({
  mode, active, setMode, t,
}: CollectionsRailEntryProps) {
  const Icon = active ? CollectionsIconFilled : CollectionsIcon
  return (
    <RailTooltip label={t('mode.collections')} delayMs={500}>
      <button
        type="button"
        className={clsx(css.entry, active && css.active)}
        aria-label={t('mode.collections.label')}
        aria-pressed={active}
        onClick={() => { setMode(mode) }}
      >
        <Icon size={24} />
      </button>
    </RailTooltip>
  )
}
