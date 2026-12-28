/**
 * Settings menu root: the mode rail's bottom-pinned trigger (the hover
 * settings menu) plus the centered modal panel with the section nav rail
 * (figma 501:29947, 1080x700). The menu pops to the right of the trigger on
 * hover/focus/click: a header row with the account identity, the account
 * group (the usage card, the Token Plan wallet card, a sign-in row while a
 * provider advertises one, membership/points rows when the account provider
 * publishes them), then two ungrouped destinations (设置 → panel, 角色与兴趣 →
 * persona picker) and three families whose rows open a right-hand flyout: 账号与平台
 * (official account → 公众号账号 modal, mini program → 小程序账号 modal, relay
 * API keys → key modal), 业务与部署 (domain → 域名管理 modal, certificate →
 * 证书管理 modal, deployed apps and templates → 我的应用 modal), and 偏好与支持
 * (appearance → theme submenu, help → placeholder toast, feedback, About). The
 * families keep the card one screen tall however many destinations the
 * deployment adds. Grouping does not change what a row does. The desktop shell
 * group (desktop plugins → plugin
 * manager window, check-for-updates → desktop updater, quit) migrated from the
 * native application menu the shell hides on Windows/Linux, plus the pinned
 * sign-out footer row. The wallet card's top-up action opens the points
 * purchase modal the token-plan plugin contributes through
 * `settings.pointsRecharge`; it is a seat of its own because the popover
 * unmounts its content on close and a payment surface must outlive it.
 * Modal open state, active section id, and the provider row a deep link asks
 * the section to reveal live in the declared store; the popover's own open
 * state stays component-local viewing state. The onboarding coordinator mounts
 * exactly one ordered registrant while the sessions-derived empty-Hero fact is
 * active. Visible dialog chrome belongs to the step, so a mounted-but-deciding
 * step paints nothing here.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  IconAgentPresetOutlineRegular, IconAppsAddOutlineRegular, IconCloseOutlineRegular,
  IconDarkOutlineRegular, IconDataOutlineRegular, IconEditOutlineRegular,
  IconFollowsystemOutlineRegular, IconGlobeOutlineRegular, IconLayersOutlineRegular, IconLightOutlineRegular,
  IconLinkOutlineRegular, IconInfoOutlineRegular, IconPanelLeftOutlineRegular, IconPersonalizationOutlineRegular,
  IconQuestionOutlineRegular,
  IconRefreshOutlineRegular, IconShieldOutlineRegular,
  IconSettingsOutlineRegular, IconSkillOutlineRegular, IconUserOutlineRegular, IconUsersOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { IconCoinOutline16, IconCrownOutline16, IconKeyOutline16, IconLogoutOutline14, IconPowerOutline14 } from './sdkwork-icons.tsx'
import { IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { MENU_FLYOUT_WIDTH, SubmenuMenu, Toast, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SettingsMenuRootComponentProps, SettingsSectionRow } from './shell-contract.ts'
import type {
  AccountProfile,
  EnterpriseSeatAssignment,
  EnterpriseSeatPool,
  EnterpriseSeatSource,
} from './account.ts'
import type { SettingsMenuKey } from './locales.ts'
import css from './SettingsMenuRoot.module.css'

/** Localized copy key naming one enterprise certification state. */
function verificationLabelKey(status: AccountProfile['enterpriseVerificationStatus']): SettingsMenuKey {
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

/** Semantic color treatment shared by the enterprise status pill. */
function verificationToneClass(status: AccountProfile['enterpriseVerificationStatus']): string {
  switch (status) {
    case 'verified': return css.statusVerified
    case 'pending': return css.statusPending
    case 'rejected':
    case 'expired':
    case 'revoked': return css.statusDanger
    default: return css.statusUnverified
  }
}

/** Localized label key for one seat allocation source. */
function seatSourceKey(source: EnterpriseSeatSource): SettingsMenuKey {
  switch (source) {
    case 'direct': return 'seat.source.direct'
    case 'dept_auto': return 'seat.source.dept_auto'
    case 'dept_login': return 'seat.source.dept_login'
    case 'external': return 'seat.source.external'
  }
}

/** Localized label key for one occupied seat state. */
function seatStateKey(state: EnterpriseSeatAssignment['state']): SettingsMenuKey {
  return state === 'suspended' ? 'seat.state.suspended' : 'seat.state.active'
}

/** Compact seat-pool summary for the narrow identity block. */
function seatPoolSummary(
  pool: EnterpriseSeatPool,
  t: (key: SettingsMenuKey, params?: Record<string, string>) => string,
): string {
  if (!pool.hasSubscription) return t('seat.pool.noSubscription')
  if (pool.managementScope === 'departments') {
    return t('seat.pool.restrictedCompact', {
      used: String(pool.inScopeSeatsUsed ?? 0),
      available: String(pool.seatsAvailable ?? 0),
    })
  }
  return t('seat.pool.compact', {
    used: String(pool.seatsUsed ?? 0),
    total: String(pool.seatsPurchased ?? 0),
    available: String(pool.seatsAvailable ?? 0),
  })
}

/** Nav glyph by section id; unknown ids fall back to the settings gear. */
function navIcon(id: string) {
  // The About page (`ui-sdkwork-about`): the info glyph separates reference
  // material from the configuration pages above it.
  if (id === 'about') return <IconInfoOutlineRegular className={css.navIcon} size={16} />
  // The sidebar's own page (`ui-sdkwork-sidebar`) draws the column's glyph.
  if (id === 'sidebar-layout') return <IconPanelLeftOutlineRegular className={css.navIcon} size={16} />
  // The account's own page (`ui-sdkwork-profile`): the person glyph matches
  // the identity row the popover shows for the same account.
  if (id === 'profile') return <IconUserOutlineRegular className={css.navIcon} size={16} />
  if (id === 'models') return <IconDataOutlineRegular className={css.navIcon} size={16} />
  // The Token Plan plugin's plan/points page: same coin glyph as the wallet
  // card so the settings row and the account summary agree.
  if (id === 'points') return <IconCoinOutline16 className={css.navIcon} size={16} />
  // The fork's own Skills settings page, which shares the rail with a
  // marketplace skill manager; the skill glyph keeps the two rows apart.
  if (id === 'skills') return <IconSkillOutlineRegular className={css.navIcon} size={16} />
  if (id === 'agent-presets') return <IconAgentPresetOutlineRegular className={css.navIcon} size={16} />
  if (id === 'plugins') return <IconPersonalizationOutlineRegular className={css.navIcon} size={16} />
  return <IconSettingsOutlineRegular className={css.navIcon} size={16} />
}

type PanelProps = {
  rows: readonly SettingsSectionRow[]
  renderSlot: SettingsMenuRootComponentProps['renderSlot']
  activeId: string | undefined
  /** Provider row the shell was asked to reveal in the active section. */
  focusProvider: string | undefined
  onSelect: (id: string) => void
  onClose: () => void
}

/**
 * The modal layer: full-viewport mask + centered panel. Close paths: the
 * header button, a mask click, and document-level Escape (mounted only while
 * open, so the listener lifetime is the panel's).
 */
function SettingsPanel({ rows, renderSlot, activeId, focusProvider, onSelect, onClose }: PanelProps) {
  // Entries can unmount underneath the requested id, so the render-time
  // projection falls back to the first row when the id is gone.
  const active = rows.find(r => r.id === activeId)?.id ?? rows[0]?.id
  const titleId = useId()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [onClose])

  // Baseline focus management: entering the dialog lands on the close button.
  const closeButton = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { closeButton.current?.focus() }, [])

  return (
    <div className={css.overlay} role="presentation">
      <div className={css.mask} aria-hidden="true" onClick={onClose} />
      <div className={css.panel} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <nav className={css.nav}>
          <div className={css.navTitle} id={titleId}>{renderSlot('settings.header', {})}</div>
          <div className={css.navList}>
            {rows.map(row => (
              <button
                key={row.id}
                type="button"
                className={clsx(css.navCell, row.id === active && css.active)}
                aria-current={row.id === active ? 'true' : undefined}
                onClick={() => { onSelect(row.id) }}
              >
                {navIcon(row.id)}
                <span className={css.navLabel}>{row.label}</span>
              </button>
            ))}
          </div>
        </nav>
        <div className={css.content}>
          <div className={css.header}>
            <div className={css.actions}>{renderSlot('settings.action', {})}</div>
            <button ref={closeButton} type="button" className={css.close} onClick={onClose}>
              <IconCloseOutlineRegular size={14} />
              <span className={css.hiddenLabel}>{renderSlot('settings.close', {})}</span>
            </button>
          </div>
          <div className={css.options}>
            {renderSlot(
              'settings.section',
              {
                close: onClose,
                ...focusProvider === undefined ? {} : { focusProvider },
              },
              { only: active },
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * Render the settings trigger, its hover menu, and the settings panel.
 * @param props - composed slot props (shell-contract.ts).
 * @returns the settings menu element tree.
 */
export function SettingsMenuRoot(props: SettingsMenuRootComponentProps) {
  const {
    useSections, useOnboardingSteps, useTheme, useAccount, useSessions, useFeedback, usePersona,
    renderSlot, setTheme, signIn, logout, refreshAccount, openEnterpriseCertification, checkForUpdates,
    openFeedback, openPersona, openAbout, aboutAvailable,
    updatesAvailable,
    openDesktopPlugins, desktopPluginsAvailable, desktopPluginsUsable, quitApp, quitAvailable, t,
    useStore, actions,
  } = props
  const [menuOpen, setMenuOpen] = useState(false)
  // The menu re-reads provider facts on each open so a certification completed
  // in the system browser shows its new state without reloading the page.
  const menuWasOpen = useRef(false)
  useEffect(() => {
    if (menuOpen && !menuWasOpen.current) refreshAccount()
    menuWasOpen.current = menuOpen
  }, [menuOpen, refreshAccount])
  const [apiKeysOpen, setApiKeysOpen] = useState(false)
  const [officialAccountsOpen, setOfficialAccountsOpen] = useState(false)
  const [miniProgramsOpen, setMiniProgramsOpen] = useState(false)
  const [dnsOpen, setDnsOpen] = useState(false)
  const [certificatesOpen, setCertificatesOpen] = useState(false)
  const [myDeploymentsOpen, setMyDeploymentsOpen] = useState(false)
  const [pointsRechargeOpen, setPointsRechargeOpen] = useState(false)
  const [helpToastSeq, setHelpToastSeq] = useState(0)
  const [completedOnboarding, setCompletedOnboarding] = useState<ReadonlySet<string>>(() => new Set())
  // Dialog visibility, the active section, and the row a deep link asked to
  // reveal live in the declared store: a surface outside the rail opens the
  // same dialog through `ctx.settingsMenu`.
  const { dialogOpen, activeId, focusProvider } = useStore(state => state)
  const close = actions.close
  const closeApiKeys = useCallback(() => { setApiKeysOpen(false) }, [])
  const closeOfficialAccounts = useCallback(() => { setOfficialAccountsOpen(false) }, [])
  const closeMiniPrograms = useCallback(() => { setMiniProgramsOpen(false) }, [])
  const closeDns = useCallback(() => { setDnsOpen(false) }, [])
  const closeCertificates = useCallback(() => { setCertificatesOpen(false) }, [])
  const closeMyDeployments = useCallback(() => { setMyDeploymentsOpen(false) }, [])
  const closePointsRecharge = useCallback(() => { setPointsRechargeOpen(false) }, [])
  // The wallet card requests the purchase modal and dismisses the menu itself
  // (the `close` contract above), so this stays a pure visibility write: the
  // modal lives outside the popover and keeps rendering after the menu unmounts.
  const openPointsRecharge = useCallback(() => { setPointsRechargeOpen(true) }, [])
  const openSection = useCallback((id: string) => { actions.openSection(id) }, [actions])

  const rows = useSections(s => s)
  const theme = useTheme(s => s)
  const account = useAccount(s => s)
  const feedback = useFeedback(s => s)
  const persona = usePersona(s => s)
  const onboardingSteps = useOnboardingSteps(s => s)
  const closeMenu = useCallback(() => { setMenuOpen(false) }, [])
  const dismissHelpToast = useCallback(() => { setHelpToastSeq(0) }, [])
  const onboardingActive = useSessions((state) => {
    if (state.phase !== 'ready') return false
    if (state.current === undefined) return true
    return Object.values(state.byId).some(session => session.id === state.current && session.blank)
  })
  const onboardingStep = onboardingActive
    ? onboardingSteps.find(step => !completedOnboarding.has(step.id))
    : undefined

  useEffect(() => {
    if (onboardingActive) return
    setCompletedOnboarding(new Set())
  }, [onboardingActive])

  const completeOnboardingStep = useCallback((id: string) => {
    setCompletedOnboarding((previous) => {
      if (previous.has(id)) return previous
      return new Set([...previous, id])
    })
  }, [])

  // The account group carries the sign-in row while a provider advertises one
  // and the membership/points rows a signed-in provider publishes; the
  // anonymous default renders the settings/feature group directly.
  const items = useMemo<readonly MenuEntry[]>(() => {
    const entries: MenuEntry[] = []
    if (account.signedIn && account.username !== undefined) {
      const organizationLabel = account.organizationName ?? account.organizationId
      const seats = account.accountKind === 'enterprise' ? account.enterpriseSeats : undefined
      const assignment = seats?.assignment
      const pool = seats?.pool
      const seatCompactLabel = seats === undefined
        ? undefined
        : seats.ownSeatKnown
          ? t(assignment === undefined ? 'seat.compact.unassigned' : 'seat.compact.assigned')
          : t('seat.compact.unknown')
      const seatDetails: string[] = []
      if (assignment !== undefined) {
        const assignmentDetail = [
          t('seat.number', { no: String(assignment.seatNo) }),
          t(seatStateKey(assignment.state)),
          ...assignment.primarySource === undefined ? [] : [t(seatSourceKey(assignment.primarySource))],
        ]
        seatDetails.push(assignmentDetail.join(' · '))
      }
      if (pool !== undefined) seatDetails.push(seatPoolSummary(pool, t))
      if (pool?.planName !== undefined) seatDetails.push(`${t('account.seatPlan')} · ${pool.planName}`)
      const seatDetailLabel = seatDetails.join('\n')
      entries.push({
        type: 'block',
        id: 'account-identity',
        node: (
          <div className={css.accountIdentity} data-account-kind={account.accountKind}>
            <div className={css.accountIdentityRow}>
              <span className={css.accountUsername}>{account.username}</span>
              {account.accountKind !== undefined && (
                <span
                  className={clsx(
                    css.accountKindBadge,
                    account.accountKind === 'enterprise' && css.accountKindEnterprise,
                  )}
                >
                  {t(account.accountKind === 'enterprise' ? 'account.kind.enterprise' : 'account.kind.personal')}
                </span>
              )}
            </div>
            {account.accountKind === 'enterprise' && (
              <div className={css.enterpriseIdentityRow}>
                {organizationLabel !== undefined && (
                  <span className={css.enterpriseName} title={organizationLabel}>{organizationLabel}</span>
                )}
                <span
                  className={clsx(
                    css.enterpriseStatus,
                    verificationToneClass(account.enterpriseVerificationStatus),
                  )}
                  data-verification-status={account.enterpriseVerificationStatus ?? 'unknown'}
                >
                  {t(verificationLabelKey(account.enterpriseVerificationStatus))}
                </span>
              </div>
            )}
            {account.accountKind === 'enterprise' && seats !== undefined && (
              <div
                className={css.enterpriseSeatRow}
                data-seat-allocation={seats.ownSeatKnown ? (assignment === undefined ? 'unassigned' : 'assigned') : 'unknown'}
              >
                {seatDetailLabel.length > 0
                  ? (
                    <Tooltip
                      label={seatDetailLabel}
                      side="bottom"
                      delayMs={200}
                      maxWidth={260}
                      openOnClick
                      portal
                    >
                      <button type="button" className={css.enterpriseSeatBadge}>
                        <IconInfoOutlineRegular size={12} className={css.enterpriseSeatIcon} />
                        <span>{seatCompactLabel}</span>
                      </button>
                    </Tooltip>
                  )
                  : (
                    <span className={css.enterpriseSeatBadge}>
                      <IconInfoOutlineRegular size={12} className={css.enterpriseSeatIcon} />
                      <span>{seatCompactLabel}</span>
                    </span>
                  )}
              </div>
            )}
          </div>
        ),
      })
    }
    // The account card sits directly under the identity row, above every
    // command: in this fork the sidebar cost trigger is hidden by default, so
    // opening the gear is where "what did I spend today" gets answered. The
    // block is a slot outlet, not a row — it joins the list's flex column
    // without becoming selectable, and its content opens the dashboard through
    // `close` (the card dismisses the menu it was drawn in).
    entries.push({
      type: 'block',
      id: 'account-usage',
      node: renderSlot('settings.menu.account', { close: closeMenu }),
    })
    // The wallet card sits immediately after the usage card: the same account
    // group answers "what did I spend" and "what do I have left". Its upgrade
    // action leaves for the Token Plan surface through the same `close`
    // contract; its top-up action closes the menu through `close` too and then
    // asks the shell for the purchase modal, which is why the seat carries
    // `openPointsRecharge` on top of `close`. Absent without the token-plan
    // feature mounted.
    entries.push({
      type: 'block',
      id: 'account-plan',
      node: renderSlot('settings.menu.plan', { close: closeMenu, openPointsRecharge }),
    })
    // An enterprise session that is not certified yet gets the SDKWork
    // certification entry: clicking it opens the platform's hosted
    // enterprise-certification page in the system browser.
    if (
      account.signedIn
      && account.accountKind === 'enterprise'
      && account.enterpriseVerificationStatus !== 'verified'
      && account.enterpriseCertificationAvailable === true
    ) {
      entries.push({
        id: 'enterprise-certification',
        label: t('menu.enterpriseCertification'),
        icon: <IconShieldOutlineRegular size={16} />,
      })
    }
    if (!account.signedIn && account.signInAvailable === true) {
      entries.push({ id: 'sign-in', label: t('menu.signIn'), icon: <IconUserOutlineRegular size={14} /> })
    }
    if (account.membership !== undefined) {
      entries.push({ id: 'membership', label: account.membership, icon: <IconCrownOutline16 size={16} /> })
    }
    if (account.points !== undefined) {
      entries.push({ id: 'points', label: t('menu.points'), icon: <IconCoinOutline16 size={16} /> })
    }
    if (entries.length > 0) entries.push({ type: 'separator', id: 'account-separator' })
    // The two destinations used on every visit stay flat: 设置 opens the panel
    // and 角色与兴趣 opens the persona picker. Everything else is grouped, so
    // the card keeps a short list of self-describing families instead of one
    // row per destination — the flat list ran past the viewport once the
    // deployment surfaces were added.
    entries.push({ id: 'settings', label: t('menu.settings'), icon: <IconSettingsOutlineRegular size={14} /> })
    // The persona row exists only while the persona feature is mounted and its
    // settings section is served; the chosen role rides the label so the menu
    // answers "who am I here" without opening the picker.
    if (persona.available) {
      entries.push({
        id: 'persona',
        label: persona.roleLabel === undefined
          ? t('menu.persona')
          : <>{`${t('menu.persona')} · `}<span className={css.personaRole}>{persona.roleLabel}</span></>,
        icon: <IconUsersOutlineRegular size={16} />,
      })
    }
    // 账号与平台: the account surfaces and the relay credential, in the order
    // account → mini program → credential. The 小程序账号 row sits directly
    // below 公众号账号 because both are the WeChat provider family, and the
    // key pair closes the group because it is the one credential that is not
    // an account. All four open root-scoped modals (their surfaces need more
    // width than the settings panel).
    entries.push({
      id: 'account-platforms',
      label: t('menu.account'),
      icon: <IconGlobeOutlineRegular size={16} />,
      submenu: [
        { id: 'official-accounts', label: t('menu.officialAccounts'), icon: <IconGlobeOutlineRegular size={16} /> },
        { id: 'mini-programs', label: t('menu.miniPrograms'), icon: <IconAppsAddOutlineRegular size={16} /> },
        { id: 'api-keys', label: t('menu.apiKeys'), icon: <IconKeyOutline16 size={16} /> },
      ],
    })
    // 业务与部署: the deployment's public surface — domains, certificates, and
    // the app inventory — configured where the account that publishes it is
    // configured. All three are root-scoped modals for the same width reason.
    entries.push({
      id: 'business-deployment',
      label: t('menu.publicSurfaces'),
      icon: <IconLayersOutlineRegular size={16} />,
      submenu: [
        { id: 'dns', label: t('menu.dns'), icon: <IconLinkOutlineRegular size={16} /> },
        { id: 'certificates', label: t('menu.certificates'), icon: <IconShieldOutlineRegular size={16} /> },
        { id: 'my-deployments', label: t('menu.myDeployments'), icon: <IconLayersOutlineRegular size={16} /> },
      ],
    })
    // 偏好与支持: theme, help, feedback, and About. The appearance choices are
    // a third level under this family, which the flyout opens on hover the
    // same way it opens any other child.
    const support: MenuEntry[] = [
      {
        id: 'appearance',
        label: t('menu.appearance'),
        icon: <IconLightOutlineRegular size={16} />,
        submenu: [
          {
            id: 'light',
            label: t('menu.appearance.light'),
            icon: theme.preference === 'light'
              ? <><IconLightOutlineRegular size={16} /><IconCheckOutlineRegular className={css.check} size={14} /></>
              : <IconLightOutlineRegular size={16} />,
          },
          {
            id: 'dark',
            label: t('menu.appearance.dark'),
            icon: theme.preference === 'dark'
              ? <><IconDarkOutlineRegular size={16} /><IconCheckOutlineRegular className={css.check} size={14} /></>
              : <IconDarkOutlineRegular size={16} />,
          },
          {
            id: 'system',
            label: t('menu.appearance.system'),
            icon: theme.preference === 'system'
              ? <><IconFollowsystemOutlineRegular size={16} /><IconCheckOutlineRegular className={css.check} size={14} /></>
              : <IconFollowsystemOutlineRegular size={16} />,
          },
        ],
      },
      { id: 'help', label: t('menu.help'), icon: <IconQuestionOutlineRegular size={14} /> },
    ]
    if (feedback.available) {
      support.push({ id: 'feedback', label: t('menu.feedback'), icon: <IconEditOutlineRegular size={14} /> })
    }
    // The desktop application menu's About command in the web surface: the row
    // opens the same About dialog ui-sdkwork-about seats on the shell overlay
    // layer, so the settings page and the app menu share one design. Absent
    // without the plugin.
    if (aboutAvailable) {
      support.push({ id: 'about', label: t('menu.about'), icon: <IconInfoOutlineRegular size={16} /> })
    }
    entries.push({ id: 'support', label: t('menu.support'), icon: <IconQuestionOutlineRegular size={16} />, submenu: support })
    // The desktop shell group: the entries the native application menu owned
    // before the shell dropped its menu bar (Windows/Linux). Each row is
    // gated on its bridge face, so web compositions render neither the rows
    // nor the group separator. They stay flat: the group is short, and the
    // updater and quit are one-click commands rather than destinations.
    if (updatesAvailable || desktopPluginsAvailable || quitAvailable) {
      entries.push({ type: 'separator', id: 'desktop-separator' })
    }
    if (desktopPluginsAvailable) {
      entries.push({
        id: 'desktop-plugins',
        label: desktopPluginsUsable ? t('menu.desktopPlugins') : t('menu.desktopPlugins.packagedOnly'),
        icon: <IconPersonalizationOutlineRegular className={css.navIcon} size={16} />,
        disabled: !desktopPluginsUsable,
      })
    }
    if (updatesAvailable) {
      entries.push({ id: 'check-updates', label: t('menu.checkUpdates'), icon: <IconRefreshOutlineRegular size={14} /> })
    }
    if (quitAvailable) {
      entries.push({ id: 'quit-app', label: t('menu.quitApp'), icon: <IconPowerOutline14 size={14} /> })
    }
    return entries
  }, [
    account.membership, account.points, account.signInAvailable, account.signedIn, account.username,
    account.accountKind, account.organizationId, account.organizationName,
    account.enterpriseVerificationStatus, account.enterpriseCertificationAvailable, account.enterpriseSeats,
    feedback.available, aboutAvailable, persona.available, persona.roleLabel, theme.preference, t, renderSlot, closeMenu,
    openPointsRecharge, openEnterpriseCertification,
    updatesAvailable, desktopPluginsAvailable, desktopPluginsUsable, quitAvailable,
  ])

  const footer = useMemo<readonly MenuEntry[]>(() => [
    {
      id: 'logout',
      label: t('menu.logout'),
      icon: <IconLogoutOutline14 size={14} />,
      danger: true,
      disabled: !account.signedIn,
    },
  ], [account.signedIn, t])

  const onSelect = useCallback((id: string) => {
    setMenuOpen(false)
    if (id === 'settings') {
      actions.open()
    } else if (id === 'persona') {
      openPersona()
    } else if (id === 'api-keys') {
      setApiKeysOpen(true)
    } else if (id === 'official-accounts') {
      setOfficialAccountsOpen(true)
    } else if (id === 'mini-programs') {
      setMiniProgramsOpen(true)
    } else if (id === 'dns') {
      setDnsOpen(true)
    } else if (id === 'certificates') {
      setCertificatesOpen(true)
    } else if (id === 'my-deployments') {
      setMyDeploymentsOpen(true)
    } else if (id === 'light' || id === 'dark' || id === 'system') {
      setTheme(id)
    } else if (id === 'help') {
      setHelpToastSeq(seq => seq + 1)
    } else if (id === 'feedback') {
      openFeedback()
    } else if (id === 'about') {
      openAbout()
    } else if (id === 'check-updates') {
      checkForUpdates()
    } else if (id === 'desktop-plugins') {
      openDesktopPlugins()
    } else if (id === 'quit-app') {
      quitApp()
    } else if (id === 'enterprise-certification') {
      openEnterpriseCertification()
    } else if (id === 'sign-in') {
      signIn()
    } else if (id === 'logout') {
      logout()
    }
  }, [
    setTheme, signIn, logout, openEnterpriseCertification, checkForUpdates, openFeedback, openPersona, openAbout,
    openDesktopPlugins, quitApp, actions,
  ])

  return (
    <>
      {/* The appearance row carries a submenu, so this menu renders through the
          fork's submenu-capable one: upstream `Menu`'s nested card closes on
          the first pointer drift and is not clamped to the viewport. */}
      <SubmenuMenu
        open={menuOpen}
        side="right"
        portal
        closeOnPointerLeave
        anchor={(
          <button
            type="button"
            className={css.trigger}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onPointerEnter={() => { setMenuOpen(true) }}
            onFocus={() => { setMenuOpen(true) }}
            onClick={() => { setMenuOpen(true) }}
          >
            {renderSlot('settings.trigger', {})}
          </button>
        )}
        items={items}
        footer={footer}
        selectedIds={[theme.preference]}
        onSelect={onSelect}
        onClose={closeMenu}
        // The card's own width stays with the shell stylesheet; only the
        // family cards a row opens get a fixed narrow width, so a card holding
        // two short destinations is not as wide as the account card above it.
        submenuWidth={MENU_FLYOUT_WIDTH}
        listClassName={css.menuPanel}
      />
      {/* The API-key management modal is a root-scoped feature seat, not a
          settings section: the key table needs more width than the panel.
          Rendered ahead of the settings panel so the panel (when both open)
          stays the last-mounted dialog. */}
      {renderSlot('settings.apiKeys', { open: apiKeysOpen, onClose: closeApiKeys })}
      {/* The official-account dialog is the same kind of root-scoped feature
          seat (account table + menu editor), opened from the row above the
          relay API-key row. */}
      {renderSlot('settings.officialAccounts', { open: officialAccountsOpen, onClose: closeOfficialAccounts })}
      {/* The mini-program account dialog is the same kind of root-scoped
          feature seat, opened from the row directly below 公众号账号. */}
      {renderSlot('settings.miniPrograms', { open: miniProgramsOpen, onClose: closeMiniPrograms })}
      {/* The domain and certificate dialogs are the same kind of root-scoped
          feature seat, opened from the two rows below 小程序账号. */}
      {renderSlot('settings.dns', { open: dnsOpen, onClose: closeDns })}
      {renderSlot('settings.certificates', { open: certificatesOpen, onClose: closeCertificates })}
      {/* The app-inventory drawer is the same kind of root-scoped feature seat,
          opened from the row directly below 证书管理. Both its tabs are ledgers
          of the account's own deployments: applications and app templates. */}
      {renderSlot('settings.myDeployments', { open: myDeploymentsOpen, onClose: closeMyDeployments })}
      {/* The points purchase modal is the wallet card's own wider surface: the
          card closes the menu and asks for it, and it lives here so a settled
          payment order keeps rendering after the popover is gone. Rendered
          ahead of the settings panel for the same reason as the seats above. */}
      {renderSlot('settings.pointsRecharge', { open: pointsRechargeOpen, onClose: closePointsRecharge })}
      {dialogOpen && (
        <SettingsPanel
          rows={rows}
          renderSlot={renderSlot}
          activeId={activeId}
          focusProvider={focusProvider}
          onSelect={actions.select}
          onClose={close}
        />
      )}
      {helpToastSeq > 0 && (
        <Toast
          key={helpToastSeq}
          text={t('menu.help.soon')}
          icon={<IconQuestionOutlineRegular size={14} />}
          onDone={dismissHelpToast}
        />
      )}
      {/* Dialog chrome and `#root` inert ownership live inside each step's
          visible branch. A step still deciding (private facts loading)
          renders null, so nothing paints or blocks while it decides. */}
      {onboardingStep !== undefined && renderSlot('settings.onboarding', {
        stepId: onboardingStep.id,
        complete: () => { completeOnboardingStep(onboardingStep.id) },
        openSection,
      }, { only: onboardingStep.id })}
    </>
  )
}
