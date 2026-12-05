/**
 * Account-owned take-over of the frame-wide quota notice for account balances.
 *
 * The notice's top-up gesture hands the user to the in-app membership purchase
 * page. This plugin knows which balance ran out, not what to sell: the purchase
 * page decides between a subscription and points for the account it finds.
 *
 * The entry waits for the first account snapshot before painting anything, so a
 * still-unloaded account cannot flash the generic Toast a moment before the
 * balance Modal takes its place. A terminal stream failure ends that wait.
 */

import { useCallback, useEffect, useRef } from 'react'
import { Button, Modal, Toast, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, HostObservable, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { QuotaNoticeOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { AccountSnapshot } from './AccountSection.tsx'
import type { PlatformPageClaim } from './platform-pages.ts'

/** Injected share of the account route's frame-wide quota notice entry. */
export interface AccountQuotaNoticeInjected {
  /** Open the in-app membership purchase page (provided by the Token Plan plugin). */
  openMembershipPurchase: () => void
  hooks: {
    account: HostObservable<AccountSnapshot>
    /** The page the account feature's shared native host is showing, or null while it is closed. */
    platformPage: HostObservable<PlatformPageClaim | null>
  }
}

type AccountQuotaNoticeProps = PropsRuntime<'shell.quota-notice'>
  & { matched: QuotaNoticeOwnerProps }
  & PropsLocale<'settings.account'>
  & InjectFace<AccountQuotaNoticeInjected>

/** The balance Modal of a signed-in account, whose top-up opens the membership purchase page. */
function BalanceTopUp({ t, dismiss, openMembershipPurchase }: {
  readonly t: AccountQuotaNoticeProps['t']
  readonly dismiss: () => void
  readonly openMembershipPurchase: () => void
}) {
  const topUp = useCallback((): void => {
    // The purchase page is a mode of its own, so the notice would otherwise
    // hang over it: answer the notice in the same gesture that opens it.
    dismiss()
    openMembershipPurchase()
  }, [dismiss, openMembershipPurchase])
  return <Modal open title={t('quotaTitle')} closeLabel={t('close')} onClose={dismiss}
    description={t('quotaDescription')}
    footer={<>
      <Button variant="outline" onClick={dismiss}>{t('cancel')}</Button>
      <Button variant="primary" onClick={topUp}>{t('quotaTopUp')}</Button>
    </>} />
}

/**
 * @param props - the claimed notice, account state, and the purchase-page gesture.
 * @returns the balance Modal for a signed-in account, nothing while the first account snapshot is pending, or the fallback Toast.
 */
export function AccountQuotaNotice({ matched, openMembershipPurchase, useAccount, usePlatformPage, t }: AccountQuotaNoticeProps) {
  const { dismiss, message } = matched
  const accountStatus = useAccount(snapshot => snapshot.view?.status)
  const accountFailed = useAccount(snapshot => snapshot.failed)
  const signedIn = accountStatus === 'credential-stored'
  const platformPage = usePlatformPage(current => current)
  const previousSignedIn = useRef(signedIn)
  // The notice outlives the panel that raised it, so only a real sign-out takes
  // the balance surface down; the first, still unloaded snapshot must not.
  useEffect(() => {
    if (previousSignedIn.current && !signedIn) dismiss()
    previousSignedIn.current = signedIn
  }, [dismiss, signedIn])
  if (accountStatus === undefined && !accountFailed) return null
  // Signed out or unavailable: generic notice copy carries no gesture this entry
  // could perform on the account's behalf.
  if (!signedIn) {
    return <Toast text={message} icon={<IconWarningOutlineRegular size={18} />} onDone={dismiss} />
  }
  // An opaque native Platform page covers this document, so a Modal painted now
  // would be invisible and unclickable; it appears when that page closes.
  if (platformPage !== null) return null
  return <BalanceTopUp t={t} dismiss={dismiss} openMembershipPurchase={openMembershipPurchase} />
}
