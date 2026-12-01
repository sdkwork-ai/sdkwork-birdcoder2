/**
 * The Browser mode's rail entry: one 44px icon cell in the left mode rail.
 * The rail shell passes the live selection as owner props and the entry
 * switches the frame to the Browser page through that shared `setMode`.
 */
import { RailTooltip } from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/sdkwork-rail-tooltip'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import { BrowserIcon, BrowserIconFilled } from './icons.tsx'
import css from './RailEntry.module.css'

/** Injected business face: which mode this keyed entry renders. */
export interface BrowserRailEntryInjected {
  /** The entry's own mode id (the keyed registration's key). */
  mode: 'browser'
}

/** Full component props: runtime share (owner + standard) + injected mode + locale seat. */
export type BrowserRailEntryProps =
  PropsRuntime<'mode.rail.entry'>
  & BrowserRailEntryInjected
  & PropsLocale<'sidebarBrowser'>

/**
 * Render the Browser rail button.
 * @param props - composed slot props (owner share + injected mode + locale seat).
 * @returns the entry button element tree.
 */
export function BrowserRailEntry({ mode, active, setMode, t }: BrowserRailEntryProps) {
  const Icon = active ? BrowserIconFilled : BrowserIcon
  return (
    <RailTooltip label={t('mode.browser')} delayMs={500}>
      <button
        type="button"
        className={active ? `${css.entry} ${css.active}` : css.entry}
        aria-label={t('mode.browser.label')}
        aria-pressed={active}
        onClick={() => { setMode(mode) }}
      >
        <Icon size={24} />
      </button>
    </RailTooltip>
  )
}
