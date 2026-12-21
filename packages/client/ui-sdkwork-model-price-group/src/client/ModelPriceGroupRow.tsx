/**
 * Price-group row of the model list's detail panel: the group that serves the
 * previewed model, and the trigger of the quick pick beside it.
 * @module @deepseek-ai/dsh-client-ui-sdkwork-model-price-group/ModelPriceGroupRow
 */
import { useEffect } from 'react'
import { IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import { BIRDCODER_PROVIDER, PANE_KEY, effectiveMultiplierLabel, type PriceGroupState } from './model-price-groups.ts'
import type { ModelPriceGroupInjected } from './face.ts'
import type { NS } from './locales.ts'
import css from './ModelPriceGroup.module.css'

/**
 * Hover dwell before a previewed model's groups are read. Sweeping the pointer
 * down the model list would otherwise ask the app-api about every row it
 * crosses; only the row the pointer rests on is worth the round trip.
 */
const LOAD_DELAY_MS = 200

/** Full props of the model-menu price-group row. */
export type ModelPriceGroupRowProps = PropsRuntime<'conversation.input.model.details'>
  & InjectFace<ModelPriceGroupInjected> & PropsLocale<typeof NS>

/**
 * Show the previewed model's current price group and open its quick pick.
 *
 * The row describes the model the detail panel is showing, not the Session's
 * current selection, so a group can be read — and pinned — for a model the
 * person is still deciding on. Pointing at the row opens the picker beside it
 * (`data-model-flyout`), which lets a group be chosen without another click;
 * clicking the row still drills into the full pane, where the same choice is
 * offered with its description. It is invisible for every provider except the
 * BirdCoder relay route, so the panel only grows this entry where the app-api
 * can answer for the model.
 * @param props - previewed model, price-group state, and menu controls.
 * @returns the row, or nothing outside the relay provider.
 */
export function ModelPriceGroupRow(props: ModelPriceGroupRowProps) {
  const model = props.provider === BIRDCODER_PROVIDER ? props.model : null
  const { load } = props
  useEffect(() => {
    if (model === null) return
    const timer = setTimeout(() => { load(model) }, LOAD_DELAY_MS)
    return () => { clearTimeout(timer) }
  }, [load, model])
  const state = props.usePriceGroup(value => value)
  if (model === null) return null
  const multiplier = state.model === model ? effectiveMultiplierLabel(state) : null
  const groupLabel = currentGroupLabel(state, model, props.t)
  return (
    <button
      type="button"
      role="menuitem"
      className={css.summary}
      data-model-menu-pane={PANE_KEY}
      data-model-flyout={PANE_KEY}
      aria-haspopup="menu"
      aria-expanded={props.flyout === PANE_KEY}
      disabled={props.locked || state.saving}
      onClick={() => {
        props.openPane({ key: PANE_KEY, title: props.t('row.label'), target: { provider: props.provider, model } })
      }}
    >
      <span className={css.summaryLabel}>{props.t('row.label')}</span>
      <span className={css.summaryValue}>
        {/* A long group name ellipsizes in the value cell; its full text stays
            available here on hover and in the pick the row opens. */}
        <span className={css.summaryGroup} title={groupLabel === '' ? undefined : groupLabel}>{groupLabel}</span>
        {multiplier === null ? null : (
          // Named, so a pointer user gets the explanation on hover while the
          // row's own name stays "模型价格分组 · 高级池" for assistive technology.
          <span className={css.summaryMultiplier} aria-label={`${props.t('row.multiplier')} ${multiplier}`}>
            {multiplier}
          </span>
        )}
      </span>
      <IconChevronRightOutlineRegular className={css.chevron} aria-hidden="true" />
    </button>
  )
}

/**
 * The value cell: the pinned group, the effective default it inherits, the
 * neutral caption while the described model's groups are still being read, or
 * nothing at all before the picker has answered for any model.
 * @param state - loaded price-group state.
 * @param model - model the row describes.
 * @param t - localized text lookup.
 * @returns the visible current value.
 */
function currentGroupLabel(
  state: PriceGroupState,
  model: string,
  t: ModelPriceGroupRowProps['t'],
): string {
  if (state.model !== model) return state.status === 'idle' ? '' : t('row.value.pending')
  if (state.pinned !== null) {
    const pinned = state.groups.find(group => group.code === state.pinned)
    return pinned?.name ?? state.pinned
  }
  const effective = state.groups.find(group => group.selected)
    ?? state.groups.find(group => group.isDefault)
  return effective?.name ?? t('row.value.inherited')
}
