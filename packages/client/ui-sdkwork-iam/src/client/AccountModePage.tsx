/**
 * Account mode page: the center-column surface for the `account` mode. With
 * the IAM base URL configured it mounts the sdkwork full-page auth surface
 * while signed out (the "全新页面" presentation) and the account summary with
 * the sign-out gesture while signed in; unconfigured it fails loud with the
 * configuration notice.
 */
import { MemoryRouter } from 'react-router-dom'
import clsx from 'clsx'
import {
  SdkworkAuthPage,
  SDKWORK_AUTH_I18N_CATALOG,
  type SdkworkAuthController,
  type SdkworkAuthControllerState,
  type SdkworkAuthRuntimeConfig,
} from '@sdkwork/auth-pc-react'
import { SdkworkI18nProvider } from '@sdkwork/i18n-pc-react'
import { Button, IconUserOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { IconLogoutOutline14 } from './icons.tsx'
import { type HostObservable, type InjectFace, type PropsLocale, type PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
// Type-only: pulls ui-layout's SlotMap merge ('mode.page' owner share).
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { sdkworkAuthAppearanceFor } from './auth-appearance.ts'
import type {
  EnterpriseSeatAssignment,
  EnterpriseSeatPool,
  EnterpriseSeatSource,
  IamProfileSnapshot,
} from './iam-service.ts'
import type { UiIamKey } from './locales.ts'
import { ConfigureNotice } from './ConfigureNotice.tsx'
import { SdkworkAuthThemeFrame } from './SdkworkAuthThemeFrame.tsx'
import css from './AccountModePage.module.css'

/** Localized label key for one enterprise certification status. */
function verificationKey(status: IamProfileSnapshot['organizationVerificationStatus']): UiIamKey {
  switch (status) {
    case 'verified': return 'enterprise.verification.verified'
    case 'pending': return 'enterprise.verification.pending'
    case 'rejected': return 'enterprise.verification.rejected'
    case 'expired': return 'enterprise.verification.expired'
    case 'revoked': return 'enterprise.verification.revoked'
    case 'unverified': return 'enterprise.verification.unverified'
    default: return 'enterprise.verification.unknown'
  }
}

/** Semantic color treatment for the certification-state pill. */
function verificationToneClass(status: IamProfileSnapshot['organizationVerificationStatus']): string {
  switch (status) {
    case 'verified': return css.verificationVerified
    case 'pending': return css.verificationPending
    case 'rejected':
    case 'expired':
    case 'revoked': return css.verificationDanger
    default: return css.verificationNeutral
  }
}

/** The sdkwork i18n locale tag for the harness locale id. */
export function toSdkworkLocale(locale: string): string {
  return locale === 'zh' ? 'zh-CN' : 'en-US'
}

/** Localized label key for one seat allocation source. */
function seatSourceKey(source: EnterpriseSeatSource): UiIamKey {
  switch (source) {
    case 'direct': return 'seat.source.direct'
    case 'dept_auto': return 'seat.source.dept_auto'
    case 'dept_login': return 'seat.source.dept_login'
    case 'external': return 'seat.source.external'
  }
}

/** Localized label key for one occupied seat state. */
function seatStateKey(state: EnterpriseSeatAssignment['state']): UiIamKey {
  return state === 'suspended' ? 'seat.state.suspended' : 'seat.state.active'
}

/** Display only the calendar date of an ISO timestamp. */
function seatDate(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const match = /^(\d{4}-\d{2}-\d{2})/u.exec(value)
  return match?.[1] ?? value
}

/** Summarize one readable seat pool using the scoped counts the caller received. */
function seatPoolLabel(
  pool: EnterpriseSeatPool,
  t: (key: UiIamKey, params?: Record<string, string>) => string,
): string {
  if (!pool.hasSubscription) return t('seat.pool.noSubscription')
  if (pool.managementScope === 'departments') {
    return t('seat.pool.restricted', {
      used: String(pool.inScopeSeatsUsed ?? 0),
      available: String(pool.seatsAvailable ?? 0),
    })
  }
  return t('seat.pool.all', {
    used: String(pool.seatsUsed ?? 0),
    total: String(pool.seatsPurchased ?? 0),
    available: String(pool.seatsAvailable ?? 0),
  })
}

/** Injected business face: mode id, controller, config, hooks, gestures. */
export interface AccountModePageInjected {
  /** The page's own mode id (the keyed registration's key). */
  mode: 'account'
  /** The auth controller the auth surfaces drive. */
  controller: SdkworkAuthController
  /** The auth-surface runtime config derived from the live settings. */
  runtimeConfig: SdkworkAuthRuntimeConfig
  /** The end-session gesture. */
  onSignOut: () => void
  /** Open the platform's hosted enterprise-certification flow. */
  openEnterpriseCertification: () => void
  /** The harness locale id mapped to the sdkwork tag. */
  locale: string
  hooks: {
    /** Whether the IAM base URL is configured (false renders the notice). */
    available: HostObservable<boolean>
    /** The live controller state feeding the page's three branches. */
    authState: HostObservable<SdkworkAuthControllerState>
    /** The signed-in profile facts feeding the identity and enterprise summary. */
    profile: HostObservable<IamProfileSnapshot>
    /** The resolved harness theme snapshot feeding the sdkwork appearance. */
    theme: HostObservable<ThemeSnapshot>
  }
}

/** Full component props: runtime share + injected face + locale seat. */
export type AccountModePageProps =
  PropsRuntime<'mode.page'>
  & InjectFace<AccountModePageInjected>
  & PropsLocale<'uiIam'>

/**
 * Render the account mode page.
 * @param props - composed slot props (contract share + injected face + locale seat).
 * @returns the page element tree.
 */
export function AccountModePage({
  controller,
  runtimeConfig,
  useAvailable,
  useAuthState,
  useProfile,
  useTheme,
  onSignOut,
  openEnterpriseCertification,
  locale,
  t,
}: AccountModePageProps) {
  const available = useAvailable(available => available)
  const state = useAuthState(state => state)
  const profile = useProfile(snapshot => snapshot)
  const theme = useTheme(snapshot => snapshot)
  const colorScheme = theme.active.colorScheme

  if (!available) {
    return (
      <SdkworkAuthThemeFrame colorScheme={colorScheme} surface="iam-account">
        <div className={css.page} data-mode="account" data-mode-page="account">
          <ConfigureNotice t={t} />
        </div>
      </SdkworkAuthThemeFrame>
    )
  }

  if (!state.isAuthenticated || state.user === null) {
    return (
      <SdkworkAuthThemeFrame colorScheme={colorScheme} surface="iam-auth-page">
        <div className={css.authHost} data-mode="account" data-mode-page="account">
          <MemoryRouter initialEntries={['/auth/login']}>
            <SdkworkI18nProvider catalogs={[SDKWORK_AUTH_I18N_CATALOG]} locale={locale}>
              <SdkworkAuthPage
                key={colorScheme}
                basePath="/auth"
                controller={controller}
                homePath="/"
                presentation="page"
                runtimeConfig={runtimeConfig}
                appearance={sdkworkAuthAppearanceFor(colorScheme)}
              />
            </SdkworkI18nProvider>
          </MemoryRouter>
        </div>
      </SdkworkAuthThemeFrame>
    )
  }

  const user = state.user
  const username = user.displayName ?? user.username ?? user.email ?? user.id
  const enterprise = profile.accountKind === 'enterprise'
  const seats = enterprise ? profile.enterpriseSeats : undefined
  const assignment = seats?.assignment
  const pool = seats?.pool
  const seatAllocation = seats === undefined
    ? undefined
    : seats.ownSeatKnown
      ? t(assignment === undefined ? 'seat.unassigned' : 'seat.assigned')
      : t('seat.unknown')
  return (
    <SdkworkAuthThemeFrame colorScheme={colorScheme} surface="iam-account">
      <div className={css.page} data-mode="account" data-mode-page="account">
        <IconUserOutlineRegular size={56} className={css.avatar} />
        <div className={css.titleRow}>
          <div className={css.title}>{username}</div>
          <span className={clsx(css.kindBadge, enterprise && css.kindBadgeEnterprise)}>
            {t(enterprise ? 'account.kind.enterprise' : 'account.kind.personal')}
          </span>
        </div>
        {enterprise ? (
          <div className={css.enterpriseIdentity}>
            <span className={css.enterpriseName} title={profile.organizationName ?? profile.organizationId}>
              {profile.organizationName ?? profile.organizationId}
            </span>
            <span className={clsx(css.verificationStatus, verificationToneClass(profile.organizationVerificationStatus))}>
              {t(verificationKey(profile.organizationVerificationStatus))}
            </span>
          </div>
        ) : null}
        <div className={css.summary}>
          {enterprise && profile.organizationName !== undefined && (
            <div className={css.row}>
              <span className={css.rowLabel}>{t('account.enterpriseName')}</span>
              <span className={css.rowValue}>{profile.organizationName}</span>
            </div>
          )}
          {enterprise && (
            <div className={css.row}>
              <span className={css.rowLabel}>{t('account.certification')}</span>
              <span className={css.rowValue}>{t(verificationKey(profile.organizationVerificationStatus))}</span>
            </div>
          )}
          {seats !== undefined && (
            <>
              <div className={css.row} data-seat-allocation={seats.ownSeatKnown ? (assignment === undefined ? 'unassigned' : 'assigned') : 'unknown'}>
                <span className={css.rowLabel}>{t('account.seatAllocation')}</span>
                <span className={css.rowValue}>{seatAllocation}</span>
              </div>
              {assignment !== undefined && (
                <>
                  <div className={css.row}>
                    <span className={css.rowLabel}>{t('account.seatNo')}</span>
                    <span className={css.rowValue}>{t('seat.number', { no: String(assignment.seatNo) })}</span>
                  </div>
                  <div className={css.row}>
                    <span className={css.rowLabel}>{t('account.seatState')}</span>
                    <span className={css.rowValue}>{t(seatStateKey(assignment.state))}</span>
                  </div>
                  {assignment.primarySource !== undefined && (
                    <div className={css.row}>
                      <span className={css.rowLabel}>{t('account.seatSource')}</span>
                      <span className={css.rowValue}>{t(seatSourceKey(assignment.primarySource))}</span>
                    </div>
                  )}
                  {seatDate(assignment.assignedAt) !== undefined && (
                    <div className={css.row}>
                      <span className={css.rowLabel}>{t('account.seatAssignedAt')}</span>
                      <span className={css.rowValue}>{seatDate(assignment.assignedAt)}</span>
                    </div>
                  )}
                </>
              )}
              {pool !== undefined && (
                <>
                  <div className={css.row}>
                    <span className={css.rowLabel}>{t('account.seatPool')}</span>
                    <span className={css.rowValue}>{seatPoolLabel(pool, t)}</span>
                  </div>
                  {pool.planName !== undefined && (
                    <div className={css.row}>
                      <span className={css.rowLabel}>{t('account.seatPlan')}</span>
                      <span className={css.rowValue}>{pool.planName}</span>
                    </div>
                  )}
                  {seatDate(pool.expiresAt) !== undefined && (
                    <div className={css.row}>
                      <span className={css.rowLabel}>{t('account.seatExpiresAt')}</span>
                      <span className={css.rowValue}>{seatDate(pool.expiresAt)}</span>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {user.username !== undefined && user.username !== username && (
            <div className={css.row}>
              <span className={css.rowLabel}>{t('account.username')}</span>
              <span className={css.rowValue}>{user.username}</span>
            </div>
          )}
          {user.id !== undefined && (
            <div className={css.row}>
              <span className={css.rowLabel}>{t('account.id')}</span>
              <span className={css.rowValue}>{user.id}</span>
            </div>
          )}
          {user.email !== undefined && (
            <div className={css.row}>
              <span className={css.rowLabel}>{t('account.email')}</span>
              <span className={css.rowValue}>{user.email}</span>
            </div>
          )}
        </div>
        {enterprise
          && profile.organizationVerificationStatus !== 'verified'
          && profile.enterpriseCertificationUrl !== undefined ? (
            <Button
              variant="outline"
              className={css.certificationAction}
              onClick={openEnterpriseCertification}
            >
              {t('account.certify')}
            </Button>
          ) : null}
        <Button
          variant="outline"
          icon={<IconLogoutOutline14 size={14} />}
          className={css.signOut}
          onClick={onSignOut}
        >
          {t('account.signOut')}
        </Button>
      </div>
    </SdkworkAuthThemeFrame>
  )
}
