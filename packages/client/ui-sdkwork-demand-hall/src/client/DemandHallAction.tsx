/**
 * The Demand Hall sidebar entry: the quick entry in the New Session button
 * area (the `sidebar.actions` list seat declared by the sidebar shell),
 * ordered below the market entry. Clicking opens the demand hall page inside
 * the code surface AND selects this row through the layout service: the rail
 * selection stays `code`, and the entry that put the page there stays lit.
 * Wide renders the icon + label row; the collapsed rail renders the icon
 * control.
 */
import clsx from 'clsx'
import { DemandHallIcon } from './icons.tsx'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls ui-sidebar's SlotMap merge (the 'sidebar.actions' seat).
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import css from './DemandHallAction.module.css'

/** Injected business face: the code-surface overlay switch this entry drives. */
export interface DemandHallActionInjected {
  /** Open this entry's page and select this row. */
  setMode: () => void
}

/** Full component props: runtime share (owner + standard) + injected face + locale seat. */
export type DemandHallActionProps =
  PropsRuntime<'sidebar.actions'>
  & DemandHallActionInjected
  & PropsLocale<'demand-hall'>

/**
 * Render the Demand Hall entry row.
 * @param props - composed slot props (owner share + injected face + locale seat).
 * @returns the entry button element tree.
 */
export function DemandHallAction({ setMode, wide, active, t }: DemandHallActionProps) {
  return (
    <button
      type="button"
      className={clsx(css.action, wide ? css.wide : css.rail, active && css.active)}
      aria-label={t('mode.demand-hall.label')}
      aria-current={active ? 'page' : undefined}
      onClick={() => { setMode() }}
    >
      <DemandHallIcon size={wide ? 16 : 18} />
      {wide && <span className={css.label}>{t('mode.demand-hall')}</span>}
    </button>
  )
}
