/**
 * The quota failure row's durable top-up gesture.
 *
 * Chat's failure row keeps the provider-neutral quota copy and appends whatever
 * gesture a feature can offer beside it. This entry answers the quota codes for
 * the account this product bills and opens the in-app membership purchase page:
 * an account without a membership is sold a subscription there, and one that
 * already holds a membership is offered points.
 *
 * The purchase page owns its own sign-in, so the durable row keeps that gesture
 * even before a credential is stored or after a sign-out while the row remains
 * in the transcript.
 *
 * @module @deepseek-ai/dsh-client-ui-settings-account/QuotaTopUpAction
 */

import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the turn-error repair seat and its owner props.
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import css from './QuotaTopUpAction.module.css'

/** Injected share of the account route's quota failure row entry. */
export interface QuotaTopUpActionInjected {
  /** Open the in-app membership purchase page (provided by the Token Plan plugin). */
  openMembershipPurchase: () => void
}

/** The failure codes a balance top-up can repair. */
const QUOTA_CODES: ReadonlySet<string> = new Set(['QUOTA', 'ACCOUNT_QUOTA'])

/**
 * @param props - failure code, localized label, and the purchase-page gesture.
 * @returns the label as the top-up gesture, or null when this entry cannot repair the failure.
 */
export function QuotaTopUpAction({
  code, label, openMembershipPurchase,
}: PropsRuntime<'conversation.chat.turn-error.top-up'> & InjectFace<QuotaTopUpActionInjected>) {
  if (code === undefined || !QUOTA_CODES.has(code)) return null
  return (
    <button type="button" className={css.link} onClick={() => { openMembershipPurchase() }}>
      {label}
    </button>
  )
}
