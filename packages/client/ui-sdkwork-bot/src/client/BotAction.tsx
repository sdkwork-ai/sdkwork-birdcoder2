/**
 * The bot sidebar entry: the quick-entry row beside the New Session button
 * (the `sidebar.actions` list seat declared by the sidebar shell). It is the row
 * the product's sidebar shows for the Bot surface — the same seat, geometry, and
 * hover treatment as the scheduled-tasks entry beside it.
 *
 * Activating it enters the `bot` mode through the shell's gate: a signed-out person
 * gets the sign-in surface first, and the mode opens only after it reports a
 * session. While that demand is outstanding the row stays busy and ignores further
 * activation.
 */
import { useState } from 'react'
import clsx from 'clsx'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls ui-sidebar's SlotMap merge (the 'sidebar.actions' seat).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-sidebar/client'
import { BotIcon } from './BotIcon.tsx'
import css from './BotAction.module.css'

/** Injected business face: the gated entry into the mode. */
export interface BotActionInjected {
  /** Enter the bot mode, signing in first when no session is held. */
  open: () => Promise<void>
}

/** Full component props: runtime share (owner + standard) + injected face + locale seat. */
export type BotActionProps =
  PropsRuntime<'sidebar.actions'>
  & BotActionInjected
  & PropsLocale<'bot'>

/**
 * Render the bot sidebar entry.
 * @param props - composed slot props (owner share + gated entry + locale seat).
 * @returns the entry button element tree.
 */
export function BotAction({ open, wide, t }: BotActionProps) {
  const [pending, setPending] = useState(false)
  const activate = (): void => {
    if (pending) return
    setPending(true)
    void open().finally(() => { setPending(false) })
  }
  return (
    <button
      type="button"
      className={clsx(css.action, wide ? css.wide : css.rail, pending && css.pending)}
      aria-label={t('entry.aria')}
      aria-busy={pending || undefined}
      disabled={pending}
      onClick={activate}
    >
      <BotIcon size={wide ? 16 : 18} />
      {wide && <span className={css.label}>{t('entry.label')}</span>}
    </button>
  )
}
