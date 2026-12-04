/**
 * Quick pick beside the model detail panel: the price groups that can serve the
 * previewed model, each chosen with one click.
 * @module @deepseek-ai/dsh-client-ui-sdkwork-model-price-group/ModelPriceGroupPane
 */
import { useEffect, useState } from 'react'
import { IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import { BIRDCODER_PROVIDER, inheritedMultiplierLabel, multiplierLabel } from './model-price-groups.ts'
import { relayModelOf } from './selection.ts'
import type { ModelPriceGroupInjected } from './face.ts'
import type { NS } from './locales.ts'
import css from './ModelPriceGroup.module.css'

/** Full props of the model-menu price-group quick pick. */
export type ModelPriceGroupPaneProps = PropsRuntime<'conversation.input.model.detail.flyout'>
  & InjectFace<ModelPriceGroupInjected> & PropsLocale<typeof NS>

/**
 * Present one model's groups and persist the newly chosen one.
 *
 * "Follow the default group" clears the user rule, which is the empty-list form
 * of the app-api write; choosing a group pins that group for the model only, so
 * a vendor- or modality-scoped rule stays untouched. A successful choice closes
 * the menu — the pick is the whole interaction — while a rejected one keeps the
 * picker open with the reason, so another group can be tried.
 *
 * The picker describes the model its row named — the row the person hovered in
 * the model list — and falls back to the Session's current selection when no
 * target was named (the touch layout renders the row in the root menu).
 * @param props - target model, price-group state, and menu controls.
 * @returns the picker, or nothing outside the relay provider.
 */
export function ModelPriceGroupPane(props: ModelPriceGroupPaneProps) {
  const target = props.target
  const selectionModel = relayModelOf(props.useProjection('modelSelection'))
  const model = target === undefined
    ? selectionModel
    : target.provider === BIRDCODER_PROVIDER ? target.model : null
  const { load } = props
  useEffect(() => {
    if (model !== null) load(model)
  }, [load, model])
  const state = props.usePriceGroup(value => value)
  const [pending, setPending] = useState(false)
  if (model === null) return null
  const busy = pending || state.saving
  const choose = (groupCode: string | null): void => {
    if (busy || props.locked) return
    setPending(true)
    void props.select({ model, groupCode }).then((failure) => {
      if (failure === null) props.dismiss()
      else props.reportFailure(props.t('save.failed', { message: failure }))
    }).finally(() => {
      setPending(false)
    })
  }
  if (state.status === 'loading' || state.status === 'idle') {
    return <div className={css.status} role="status">{props.t('pane.loading')}</div>
  }
  if (state.status === 'failed') {
    return (
      <div className={css.error} role="alert">
        <span>{props.t('pane.error', { message: state.error ?? '' })}</span>
        <button
          type="button"
          className={css.retry}
          disabled={props.locked || busy}
          onClick={() => { props.load(model) }}
        >
          {props.t('pane.retry')}
        </button>
      </div>
    )
  }
  return (
    <div className={css.pane} role="menu" aria-label={props.t('row.label')}>
      {state.groups.length === 0 && (
        <div className={css.status} role="status">{props.t('pane.empty')}</div>
      )}
      <button
        type="button"
        role="menuitemradio"
        aria-checked={state.pinned === null}
        className={css.option}
        disabled={props.locked || busy}
        onClick={() => { choose(null) }}
      >
        <span className={css.optionName}>{props.t('pane.inherit')}</span>
        <OptionMultiplier multiplier={inheritedMultiplierLabel(state)} />
        <span className={css.check}>
          {state.pinned === null ? <IconCheckOutlineRegular aria-hidden="true" /> : null}
        </span>
      </button>
      {state.groups.map((group) => {
        const checked = state.pinned === group.code
        return (
          <button
            key={group.code}
            type="button"
            role="menuitemradio"
            aria-checked={checked}
            className={css.option}
            title={group.code}
            disabled={props.locked || busy}
            onClick={() => { choose(group.code) }}
          >
            <span className={css.optionName}>{group.name}</span>
            <OptionMultiplier multiplier={multiplierLabel(group.multiplier)} />
            <span className={css.check}>
              {checked ? <IconCheckOutlineRegular aria-hidden="true" /> : null}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * The 倍率 cell of one picker row: a fixed-width column so the multipliers line
 * up down the list and can be compared at a glance, which is the whole reason
 * they are shown here.
 *
 * The number is hidden from assistive technology. The row already names its
 * group and its checked state, and the pane's description explains what the
 * trailing number means; reading `×1.5` after every group name would only add
 * noise between the names a person is comparing.
 * @param props - already-formatted caption, or null to keep the column's width.
 * @param props.multiplier - caption such as `×1.0`, or null.
 * @returns the cell, empty when there is no multiplier.
 */
function OptionMultiplier(props: { multiplier: string | null }) {
  return (
    <span className={css.optionMultiplier} aria-hidden="true">{props.multiplier ?? ''}</span>
  )
}
