/**
 * The IAM-backed account source: binds the settings-menu account seam
 * (`ctx.account.setSource`) to the IAM controller state. Snapshot identity
 * follows the controller's state object — a stable reference until the
 * session moves. The source's presence means the ui-sdkwork-iam plugin is active, so
 * the menu advertises the sign-in row while signed out even before the IAM
 * base URL is configured — the modal then opens into the configuration
 * notice instead of a silent no-op.
 */

import type {
  AccountProfile,
  AccountSource,
  EnterpriseVerificationStatus,
} from '@deepseek-ai/dsh-client-ui-sdkwork-settings-menu/client'
import type { SdkworkAuthControllerState } from '@sdkwork/auth-pc-react'
import type { IamProfileSnapshot, IamService } from './iam-service.ts'

/**
 * Project the controller state onto the menu's account profile.
 * @param state - the live controller state.
 * @param profile - optional IAM profile snapshot carrying enterprise facts.
 * @returns the account profile the menu renders.
 */
export function toAccountProfile(
  state: SdkworkAuthControllerState,
  profile?: IamProfileSnapshot,
): AccountProfile {
  if (!state.isAuthenticated || state.user === null) {
    return { signedIn: false, signInAvailable: true }
  }
  const user = state.user
  const base: AccountProfile = {
    signedIn: true,
    username: user.displayName ?? user.username ?? user.email ?? user.id,
  }
  if (profile === undefined) return base
  const enterprise = profile.accountKind === 'enterprise'
  const status: EnterpriseVerificationStatus | undefined = profile.organizationVerificationStatus
  return {
    ...base,
    accountKind: profile.accountKind,
    ...(profile.organizationId === undefined ? {} : { organizationId: profile.organizationId }),
    ...(profile.organizationName === undefined ? {} : { organizationName: profile.organizationName }),
    ...(status === undefined ? {} : { enterpriseVerificationStatus: status }),
    ...(enterprise && profile.enterpriseCertificationUrl !== undefined
      ? { enterpriseCertificationAvailable: true }
      : {}),
    ...(enterprise && profile.enterpriseSeats !== undefined
      ? { enterpriseSeats: profile.enterpriseSeats }
      : {}),
  }
}

/**
 * Build the account source the settings menu consumes.
 * @param service - the IAM service face.
 * @returns the source bound through `ctx.account.setSource`.
 */
export function createIamAccountSource(service: IamService): AccountSource {
  let lastState: SdkworkAuthControllerState | undefined
  let lastSnapshot: IamProfileSnapshot | undefined
  let lastProfile: AccountProfile | undefined

  return {
    getSnapshot(): AccountProfile {
      const state = service.controller.getState()
      const snapshot = service.profileSnapshot()
      if (state !== lastState || snapshot !== lastSnapshot) {
        lastState = state
        lastSnapshot = snapshot
        lastProfile = toAccountProfile(state, snapshot)
      }
      return lastProfile as AccountProfile
    },
    subscribe: listener => service.subscribe(listener),
    // The menu row routes through the confirmation the service owns: the same
    // question the 个人主页 section asks, and the same hosted sign-out page.
    logout: () => { service.requestSignOut() },
    signIn: () => { service.openSignIn() },
    refresh: () => { service.refreshEnterpriseProfile() },
    openEnterpriseCertification: () => { service.openEnterpriseCertification() },
  }
}
