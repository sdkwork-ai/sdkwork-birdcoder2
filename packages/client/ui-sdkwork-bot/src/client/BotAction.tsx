/**
 * The bot sidebar entry: the quick-entry row in the New Session button
 * area (the `sidebar.actions` list seat declared by the sidebar shell). It is
 * the row the product's sidebar shows for the persona-bot surface — the same
 * seat, geometry, and hover treatment as the scheduled-tasks entry beside it —
 * and it replaces the plugin's own `sidebar.panellist` row, which the plugin
 * draws with its avatar artwork and an onboarding badge.
 *
 * Clicking opens the surface as a code-surface overlay through the layout
 * service: the panel takes the center column while the rail selection stays
 * `code`, exactly as the bot rail cell and the plugin's own row do.
 */
import clsx from 'clsx'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls ui-sidebar's SlotMap merge (the 'sidebar.actions' seat).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-sidebar/client'
import { BotIcon } from './BotIcon.tsx'
import css from './BotAction.module.css'

/** Injected business face: the surface this entry opens. */
export interface BotActionInjected {
  /** Open the bot main panel. */
  open: () => void
}

/** Full component props: runtime share (owner + standard) + injected face + locale seat. */
export type BotActionProps =
  PropsRuntime<'sidebar.actions'>
  & BotActionInjected
  & PropsLocale<'bot'>

/**
 * Render the bot sidebar entry.
 * @param props - composed slot props (owner share + injected face + locale seat).
 * @returns the entry button element tree.
 */
export function BotAction({ open, wide, t }: BotActionProps) {
  return (
    <button
      type="button"
      className={clsx(css.action, wide ? css.wide : css.rail)}
      aria-label={t('entry.aria')}
      onClick={() => { open() }}
    >
      <BotIcon size={wide ? 16 : 18} />
      {wide && <span className={css.label}>{t('entry.label')}</span>}
    </button>
  )
}
