/**
 * The 个人主页 (profile) settings section: the signed-in SDKWork account as a
 * personal page. It reads the account facts from the IAM service's profile
 * snapshot (one stable value per change), presents the personal account and
 * the enterprise organization the session belongs to as two tabs, lists the
 * SDKWork products that share this account, and is the second place (beside
 * the settings popover's footer row) where the account can be signed out
 * through the shared confirmation flow.
 *
 * A signed-out visitor gets the sign-in entry instead: the section is the
 * account surface, so it must never render a blank page while anonymous.
 */
import { useState } from 'react'
import clsx from 'clsx'
import {
  IconGlobeOutlineRegular, IconLinkOutlineRegular, IconRightUpOutlineRegular,
  IconUserOutlineRegular, IconUsersOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  EnterpriseSeatAssignment,
  EnterpriseSeatPool,
  EnterpriseSeatSource,
} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: pulls the settings.section SlotMap row into this program.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the account facts the IAM service publishes (shared declaration,
// not a value import of the other feature plugin).
import type { IamProfileSnapshot } from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type { ProfileKey } from './locales.ts'
import css from './ProfileSection.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The 个人主页 section's copy. */
    'settings.profile': ProfileKey
  }
}

/** Which account page the section shows. */
type ProfileTab = 'personal' | 'enterprise'

/** Injected business face: the live account snapshot and the two gestures. */
export interface ProfileSectionInjected {
  /** Ask the IAM service for the sign-out confirmation. */
  requestSignOut: () => void
  /** Raise the shared sign-in surface. */
  signIn: () => void
  /** Open a management-center URL in the system browser (desktop) or a new tab (web). */
  openExternal: (url: string) => void
  /** Open the platform's hosted enterprise-certification flow for this organization. */
  openEnterpriseCertification: () => void
  hooks: {
    /** The signed-in account facts; identity is stable until a fact moves. */
    profile: HostObservable<IamProfileSnapshot>
  }
}

/** Full component props: section owner share + locale seat + injected face. */
export type ProfileSectionComponentProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.profile'>
  & InjectFace<ProfileSectionInjected>

/**
 * First one or two visible characters of an account name, for the avatar tile.
 * @param profile - the account snapshot.
 * @returns the initials, uppercased for Latin names.
 */
function accountInitials(profile: IamProfileSnapshot): string {
  const name = (profile.displayName || profile.username || profile.email || '?').trim()
  const [first = '', second = ''] = Array.from(name)
  return `${first}${second}`.toUpperCase()
}

/** Localized label key for one enterprise certification status. */
function verificationKey(status: IamProfileSnapshot['organizationVerificationStatus']): ProfileKey {
  switch (status) {
    case 'verified': return 'status.verified'
    case 'pending': return 'status.pending'
    case 'rejected': return 'status.rejected'
    case 'expired': return 'status.expired'
    case 'revoked': return 'status.revoked'
    case 'unverified': return 'status.unverified'
    default: return 'status.unknown'
  }
}

/** Semantic color treatment for the certification-state pill. */
function verificationToneClass(status: IamProfileSnapshot['organizationVerificationStatus']): string {
  switch (status) {
    case 'verified': return css.statusVerified
    case 'pending': return css.statusPending
    case 'rejected':
    case 'expired':
    case 'revoked': return css.statusDanger
    default: return css.statusNeutral
  }
}

/** Localized label key for one seat allocation source. */
function seatSourceKey(source: EnterpriseSeatSource): ProfileKey {
  switch (source) {
    case 'direct': return 'seat.source.direct'
    case 'dept_auto': return 'seat.source.dept_auto'
    case 'dept_login': return 'seat.source.dept_login'
    case 'external': return 'seat.source.external'
  }
}

/** Localized label key for one occupied seat state. */
function seatStateKey(state: EnterpriseSeatAssignment['state']): ProfileKey {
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
  t: (key: ProfileKey, params?: Record<string, string>) => string,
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

/**
 * Render one label/value pair inside an information card.
 * @param props - the localized label and the value to show.
 * @returns the row element.
 */
function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className={css.row}>
      <span className={css.rowLabel}>{label}</span>
      <span className={css.rowValue}>{value}</span>
    </div>
  )
}

/**
 * Render the 个人主页 settings section.
 * @param props - composed slot props (owner share, locale seat, injected face).
 * @returns the section element tree.
 */
export function ProfileSection(props: ProfileSectionComponentProps) {
  const { useProfile, requestSignOut, signIn, openExternal, openEnterpriseCertification, t } = props
  const profile = useProfile(snapshot => snapshot)
  const [tab, setTab] = useState<ProfileTab>('personal')
  const empty = t('account.empty')

  if (!profile.signedIn) {
    return (
      <div className={css.section} data-testid="profile-section">
        <div className={css.signedOut}>
          <div className={css.signedOutIcon} aria-hidden="true">
            <IconUserOutlineRegular size={20} />
          </div>
          <div className={css.signedOutCopy}>
            <h3 className={css.signedOutTitle}>{t('signedOut.title')}</h3>
            <p className={css.signedOutDetail}>{t('signedOut.detail')}</p>
          </div>
          <button type="button" className={css.primaryButton} onClick={signIn}>
            {t('signedOut.action')}
          </button>
        </div>
      </div>
    )
  }

  const enterprise = profile.accountKind === 'enterprise'
  const managementCenterUrl = profile.managementCenterUrl
  const seats = enterprise ? profile.enterpriseSeats : undefined
  const assignment = seats?.assignment
  const pool = seats?.pool
  const seatAllocation = seats === undefined
    ? undefined
    : seats.ownSeatKnown
      ? t(assignment === undefined ? 'seat.unassigned' : 'seat.assigned')
      : t('seat.unknown')
  const assignedDate = seatDate(assignment?.assignedAt)
  const expiresDate = seatDate(pool?.expiresAt)

  return (
    <div className={css.section} data-testid="profile-section">
      <header className={css.header}>
        <div className={css.avatar} aria-hidden="true">{accountInitials(profile)}</div>
        <div className={css.identity}>
          <div className={css.nameRow}>
            <span className={css.name}>{profile.displayName || profile.username || empty}</span>
            <span className={clsx(css.badge, enterprise && css.badgeEnterprise)}>
              {enterprise ? t('badge.enterprise') : t('badge.personal')}
            </span>
          </div>
          <p className={css.email}>{profile.email || profile.username || empty}</p>
          {enterprise ? (
            <div className={css.enterpriseSummary}>
              <span className={css.enterpriseOrganization} title={profile.organizationName ?? profile.organizationId}>
                {profile.organizationName ?? profile.organizationId ?? empty}
              </span>
              <span className={clsx(css.badge, css.badgeVerification, verificationToneClass(profile.organizationVerificationStatus))}>
                {t(verificationKey(profile.organizationVerificationStatus))}
              </span>
              {seats !== undefined && (
                <span
                  className={clsx(css.badge, css.badgeSeat, assignment !== undefined && css.badgeSeatAssigned)}
                  data-seat-allocation={seats.ownSeatKnown ? (assignment === undefined ? 'unassigned' : 'assigned') : 'unknown'}
                >
                  {seatAllocation}
                </span>
              )}
            </div>
          ) : null}
        </div>
        {managementCenterUrl === undefined
          ? null
          : (
            <button
              type="button"
              className={css.secondaryButton}
              onClick={() => { openExternal(managementCenterUrl) }}
            >
              {t('header.manage')}
              <IconRightUpOutlineRegular size={14} />
            </button>
          )}
      </header>

      <div className={css.tabs} role="tablist" aria-label={t('nav')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'personal'}
          className={clsx(css.tab, tab === 'personal' && css.tabActive)}
          onClick={() => { setTab('personal') }}
        >
          {t('tab.personal')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'enterprise'}
          className={clsx(css.tab, tab === 'enterprise' && css.tabActive)}
          onClick={() => { setTab('enterprise') }}
        >
          {t('tab.enterprise')}
        </button>
      </div>

      {tab === 'personal' ? (
        <div className={css.panels} role="tabpanel">
          <section className={css.card}>
            <h3 className={css.cardTitle}>{t('account.section')}</h3>
            <div className={css.rows}>
              <InfoRow label={t('account.nickname')} value={profile.displayName || empty} />
              <InfoRow label={t('account.username')} value={profile.username || empty} />
              <InfoRow label={t('account.email')} value={profile.email || empty} />
              <InfoRow label={t('account.id')} value={profile.accountId || empty} />
              <InfoRow label={t('account.kind')} value={enterprise ? t('badge.enterprise') : t('badge.personal')} />
              <InfoRow label={t('account.environment')} value={profile.environment} />
            </div>
          </section>

          <section className={css.card}>
            <h3 className={css.cardTitle}>{t('linked.section')}</h3>
            <p className={css.cardHint}>{t('linked.hint')}</p>
            <div className={css.linkedList}>
              <div className={css.linkedRow}>
                <span className={css.linkedName}>
                  <IconLinkOutlineRegular size={16} />
                  {t('linked.birdcoder')}
                </span>
                <span className={css.linkedMeta}>{t('linked.current')}</span>
                <span className={css.linkedTag}>{t('linked.primary')}</span>
              </div>
              {managementCenterUrl === undefined
                ? null
                : (
                  <div className={css.linkedRow}>
                    <span className={css.linkedName}>
                      <IconGlobeOutlineRegular size={16} />
                      {t('linked.platform')}
                    </span>
                    <span className={css.linkedMeta}>{t('linked.shared')}</span>
                    <button
                      type="button"
                      className={css.linkButton}
                      onClick={() => { openExternal(managementCenterUrl) }}
                    >
                      {t('linked.open')}
                    </button>
                  </div>
                )}
            </div>
          </section>
        </div>
      ) : (
        <div className={css.panels} role="tabpanel">
          {enterprise ? (
            <section className={css.card}>
              <h3 className={css.cardTitle}>{t('enterprise.section')}</h3>
              <div className={css.rows}>
                <InfoRow label={t('enterprise.organizationName')} value={profile.organizationName ?? empty} />
                <InfoRow label={t('enterprise.certification')} value={t(verificationKey(profile.organizationVerificationStatus))} />
                <InfoRow label={t('enterprise.organizationId')} value={profile.organizationId ?? empty} />
                <InfoRow label={t('enterprise.tenantId')} value={profile.tenantId ?? empty} />
                {seats !== undefined && (
                  <>
                    <InfoRow label={t('enterprise.seatAllocation')} value={seatAllocation ?? empty} />
                    {assignment !== undefined && (
                      <>
                        <InfoRow label={t('enterprise.seatNo')} value={t('seat.number', { no: String(assignment.seatNo) })} />
                        <InfoRow label={t('enterprise.seatState')} value={t(seatStateKey(assignment.state))} />
                        {assignment.primarySource !== undefined && (
                          <InfoRow label={t('enterprise.seatSource')} value={t(seatSourceKey(assignment.primarySource))} />
                        )}
                        {assignedDate !== undefined && (
                          <InfoRow label={t('enterprise.seatAssignedAt')} value={assignedDate} />
                        )}
                      </>
                    )}
                    {pool !== undefined && (
                      <>
                        <InfoRow label={t('enterprise.seatPool')} value={seatPoolLabel(pool, t)} />
                        {pool.planName !== undefined && (
                          <InfoRow label={t('enterprise.seatPlan')} value={pool.planName} />
                        )}
                        {expiresDate !== undefined && (
                          <InfoRow label={t('enterprise.seatExpiresAt')} value={expiresDate} />
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
              {profile.organizationVerificationStatus !== 'verified'
                && profile.enterpriseCertificationUrl !== undefined ? (
                  <button
                    type="button"
                    className={css.secondaryButton}
                    onClick={openEnterpriseCertification}
                  >
                    {t('enterprise.certify')}
                    <IconRightUpOutlineRegular size={14} />
                  </button>
                ) : null}
            </section>
          ) : (
            <section className={css.card}>
              <div className={css.enterpriseEmpty}>
                <div className={css.enterpriseEmptyIcon} aria-hidden="true">
                  <IconUsersOutlineRegular size={20} />
                </div>
                <div>
                  <h3 className={css.cardTitle}>{t('enterprise.empty.title')}</h3>
                  <p className={css.cardHint}>{t('enterprise.empty.detail')}</p>
                </div>
              </div>
            </section>
          )}
          {managementCenterUrl === undefined
            ? null
            : (
              <button
                type="button"
                className={css.secondaryButton}
                onClick={() => { openExternal(managementCenterUrl) }}
              >
                {enterprise ? t('enterprise.manage') : t('enterprise.learn')}
                <IconRightUpOutlineRegular size={14} />
              </button>
            )}
        </div>
      )}

      <footer className={css.footer}>
        <p className={css.footerHint}>{t('signOut.hint')}</p>
        <button
          type="button"
          className={css.signOut}
          onClick={requestSignOut}
          data-testid="profile-sign-out"
        >
          {t('signOut.action')}
        </button>
      </footer>
    </div>
  )
}
