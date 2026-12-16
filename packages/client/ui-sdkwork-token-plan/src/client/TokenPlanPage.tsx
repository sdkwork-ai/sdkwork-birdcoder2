import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { AlertCircle, CheckCircle2, X } from 'lucide-react'
import { I18nextProvider } from 'react-i18next'
import { SdkworkThemeProvider } from '@sdkwork/ui-pc-react'
import {
  SdkworkSubscriptionCatalogPage,
  type SdkworkSubscriptionCatalogAngelProps,
  type SdkworkSubscriptionCatalogBoardProps,
  type SdkworkSubscriptionCatalogTranslate,
  type SdkworkSubscriptionCatalogTeamProps,
} from '@sdkwork/membership-pc-subscription/catalog'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { EnvServiceLike, IamServiceLike } from './token-plan-service.ts'
import { TokenPlanService } from './token-plan-service.ts'
import { createTokenPlanAccountStore, useTokenPlanAccount } from './token-plan-account.ts'
import { createTokenPlanCommerceComponents } from './commerce-components.tsx'
import { EnterpriseCertificationDialog } from './enterprise-certification.tsx'
import { createTokenPlanI18n } from './token-plan-i18n.ts'
import type { TokenPlanKey } from './locales.ts'
import css from './TokenPlanPage.module.css'
import './tokenPlan.css'

/** Host color-scheme bridge consumed by the Token Plan page. */
export interface TokenPlanTheme {
  /** @returns the resolved BirdCoder color scheme. */
  getColorScheme(): 'light' | 'dark'
  /** Observe resolved color-scheme changes. */
  subscribe(listener: () => void): () => void
}

export interface TokenPlanPageInjected {
  mode: 'token-plan'
  env: EnvServiceLike
  iam: IamServiceLike
  /** The SDKWork transport that carries the session and env Access-Token. */
  tokenManager: AuthTokenManager
  theme: TokenPlanTheme
  /** Answer the pending points purchase request the purchase entry queued. */
  clearPointsPurchase: () => void
  /** Whether the purchase entry is still waiting for the points dialog. */
  hooks: {
    pointsPurchase: HostObservable<boolean>
    /** Deployment-level membership/token-plan switch from the app runtime document. */
    membershipEnabled: HostObservable<boolean>
  }
}

export type TokenPlanPageProps =
  PropsRuntime<'mode.page'>
  & InjectFace<TokenPlanPageInjected>
  & PropsLocale<'tokenPlan'>

type NoticeTone = 'error' | 'info' | 'success'

const NOTICE_STYLE: Record<NoticeTone, string> = {
  success: 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 text-emerald-800 dark:text-emerald-200',
  error: 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/20 text-rose-800 dark:text-rose-200',
  info: 'bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/20 text-blue-800 dark:text-blue-200',
}

const NOTICE_ICON = {
  error: AlertCircle,
  info: AlertCircle,
  success: CheckCircle2,
} satisfies Record<NoticeTone, typeof AlertCircle>

/**
 * Accent the membership commerce surfaces share. The personal, team, angel and
 * private-board catalogs all paint their calls to action and price highlights
 * with `--sdk-color-brand-primary`, so one kit theme color turns the whole
 * page warm instead of patching four surfaces.
 */
const TOKEN_PLAN_THEME_COLOR = 'orange' as const

/**
 * Render the SDKWork membership catalog inside the Agents Token Plan chrome,
 * following the host light/dark scheme through SdkworkThemeProvider.
 * @param props - mode id, environment, IAM, theme, the purchase-request lifecycle, and locale seat.
 * @returns the Token Plan page.
 */
export function TokenPlanPage(props: TokenPlanPageProps) {
  const membershipEnabled = props.useMembershipEnabled(enabled => enabled)
  const { clearPointsPurchase, mode, t } = props
  useEffect(() => {
    if (!membershipEnabled) clearPointsPurchase()
  }, [clearPointsPurchase, membershipEnabled])
  if (!membershipEnabled) return <TokenPlanUnavailable mode={mode} t={t} />
  return <TokenPlanEnabledPage {...props} />
}

function TokenPlanEnabledPage({
  mode,
  env,
  iam,
  tokenManager,
  theme,
  clearPointsPurchase,
  usePointsPurchase,
  t,
}: TokenPlanPageProps) {
  // The service outlives a locale change; its sign-in notice reads the current
  // lookup through this ref instead of capturing the first one.
  const copyRef = useRef(t)
  useEffect(() => { copyRef.current = t }, [t])
  // The embedded membership catalog and the IAM certification wizard both call
  // `useTranslation()` themselves; one provider gives them a real instance
  // instead of the react-i18next "no instance" fallback.
  const i18n = useMemo(
    () => createTokenPlanI18n(typeof navigator === 'undefined' ? 'zh-CN' : navigator.language),
    [],
  )
  const [enterpriseCertificationOpen, setEnterpriseCertificationOpen] = useState(false)
  const [teamRefreshKey, setTeamRefreshKey] = useState(0)
  const openEnterpriseCertification = useCallback(() => {
    setEnterpriseCertificationOpen(true)
  }, [])
  const completeEnterpriseCertification = useCallback(() => {
    setTeamRefreshKey(value => value + 1)
  }, [])
  const closeEnterpriseCertification = useCallback(() => {
    setEnterpriseCertificationOpen(false)
  }, [])
  const service = useMemo(
    () => new TokenPlanService(
      env,
      iam,
      () => copyRef.current('commerce.signInRequired'),
      tokenManager,
      openEnterpriseCertification,
    ),
    [env, iam, openEnterpriseCertification, tokenManager],
  )
  // The Token Bank wallet is the points figure both dialogs and the catalog
  // render. The store keeps one read for the whole page so a payment, a
  // redemption, or a sign-in can settle every surface from one refresh.
  const accountStore = useMemo(
    () => createTokenPlanAccountStore({
      read: () => service.readComputeAccount(),
      signedIn: () => iam.controller.getState().session !== null,
    }),
    [iam, service],
  )
  const account = useTokenPlanAccount(accountStore)
  const [, forceUpdate] = useState(0)
  const [colorScheme, setColorScheme] = useState<'light' | 'dark'>(() => theme.getColorScheme())
  const { NotifyOutlet, onNotify } = useTokenPlanNotify(t)
  const openSignInInPlace = useCallback(() => { service.openSignInInPlace() }, [service])
  const onCompleted = useCallback(
    async () => { await accountStore.refresh() },
    [accountStore],
  )
  useEffect(() => { void accountStore.refresh() }, [accountStore])
  useEffect(
    () => service.subscribe(() => {
      forceUpdate(value => value + 1)
      void accountStore.refresh()
    }),
    [accountStore, service],
  )
  useEffect(() => theme.subscribe(() => { setColorScheme(theme.getColorScheme()) }), [theme])
  // A queued request belongs to this visit: closing the dialog or leaving the
  // mode answers it, so it can never reopen the dialog on a later visit.
  useEffect(() => clearPointsPurchase, [clearPointsPurchase])
  useLayoutEffect(() => {
    const root = document.documentElement
    const previousDark = root.classList.contains('dark')
    const previousLightMode = root.classList.contains('light-mode')
    const previousSdkColorMode = root.getAttribute('data-sdk-color-mode')
    root.classList.toggle('dark', colorScheme === 'dark')
    root.classList.toggle('light-mode', colorScheme === 'light')
    root.setAttribute('data-sdk-color-mode', colorScheme)
    return () => {
      root.classList.toggle('dark', previousDark)
      root.classList.toggle('light-mode', previousLightMode)
      if (previousSdkColorMode === null) root.removeAttribute('data-sdk-color-mode')
      else root.setAttribute('data-sdk-color-mode', previousSdkColorMode)
    }
  }, [colorScheme])
  const commerce = service.isConfigured() ? service.readCommerce() : undefined
  const commerceComponents = commerce === undefined
    ? undefined
    : createTokenPlanCommerceComponents({
      account: accountStore,
      commerce,
      onCompleted,
      openSignIn: () => { service.openSignIn() },
      t,
    })
  const isSignedIn = account.status !== 'signed-out'
  // The team catalog is public: a guest prices plans and picks seats exactly
  // like a signed-in buyer, and `signedIn` tells the shared surface which reads
  // it may make. Only the purchase and the organization-scoped overview need an
  // owner, so the surface hands a guest's purchase to the sign-in overlay.
  // One port per gateway origin: the service caches it, so the shared team
  // surface re-bootstraps only when the deployment itself changes, not on a
  // locale or theme render.
  const teamPort = service.isConfigured() ? service.readTeamSubscriptionPort() : undefined
  // The shared team surface looks up `token_plan.*` keys; this host publishes the
  // organization/seat copy under the same keys, so the unbound purchase and the
  // organization bind step are localized instead of falling back to the shared
  // Chinese defaults.
  const teamTranslate = useCallback<SdkworkSubscriptionCatalogTranslate>(
    (key, defaultValue) => {
      const translated = t(key as TokenPlanKey)
      // The locale service echoes the key when the namespace has no entry; the
      // shared surface's default copy is the correct fallback in that case.
      return translated === key ? (defaultValue ?? key) : translated
    },
    [t],
  )
  const team = useMemo<SdkworkSubscriptionCatalogTeamProps | undefined>(
    () => (teamPort === undefined
      ? undefined
      : { port: teamPort, signedIn: isSignedIn, translate: teamTranslate }),
    [isSignedIn, teamPort, teamTranslate],
  )
  // The angel program is operator-gated on the membership backend: the shared
  // catalog reads its switch and only then renders the angel audience tab, so
  // this host supplies the same localized lookup and leaves the decision to the
  // server. It is independent of the team port because an angel buyer is a
  // single user, not an organization.
  const angel = useMemo<SdkworkSubscriptionCatalogAngelProps>(
    () => ({ translate: teamTranslate }),
    [teamTranslate],
  )
  const board = useMemo<SdkworkSubscriptionCatalogBoardProps>(
    () => ({ translate: teamTranslate }),
    [teamTranslate],
  )
  // A guest has no Token Bank balance to show; a signed-in account forwards its
  // settled figure (or a stale one while a refresh is failing) to the dialogs.
  const currentPoints = account.status === 'signed-out' ? null : account.points
  // The purchase entry queues the dialog only for an account that already holds
  // a membership; every other visit keeps the subscription catalog unobstructed.
  const pointsPurchaseRequested = usePointsPurchase(pending => pending)
  const PointsPurchaseModal = commerceComponents?.pointsPurchaseModal

  return (
    <I18nextProvider i18n={i18n}>
      <div className={css.page} data-mode={mode} data-mode-page={mode}>
        <SdkworkThemeProvider
          className="h-full min-h-0 w-full min-w-0"
          themeColor={TOKEN_PLAN_THEME_COLOR}
          themeSelection={colorScheme}
        >
          <div
            className={clsx('h-full min-h-0 w-full min-w-0 overflow-y-auto', colorScheme === 'dark' && 'dark')}
            data-sdk-color-mode={colorScheme}
            data-token-plan-surface="sdkwork"
            style={{
              background: 'var(--sdk-color-surface-canvas)',
              color: 'var(--sdk-color-text-primary)',
            }}
          >
            <div className={clsx(css.catalog, 'mx-auto w-full max-w-7xl')} data-token-plan-catalog>
              {commerceComponents !== undefined && commerce !== undefined ? (
                <>
                  <SdkworkSubscriptionCatalogPage
                    angel={angel}
                    board={board}
                    checkoutPort={commerce.checkout}
                    components={commerceComponents}
                    currentPoints={currentPoints}
                    key={teamRefreshKey}
                    notifyOutlet={NotifyOutlet}
                    // In-place: a guest who picks a team plan and is sent to sign
                    // in comes back to the same catalog, with the choice the team
                    // surface kept. The settings-menu gesture can be configured to
                    // render a full account page, which would unmount it.
                    onLoginRequired={openSignInInPlace}
                    onNotify={onNotify}
                    team={team}
                  />
                  {pointsPurchaseRequested && PointsPurchaseModal !== undefined ? (
                    <PointsPurchaseModal
                      currentPoints={currentPoints}
                      isOpen
                      onClose={clearPointsPurchase}
                    />
                  ) : null}
                </>
              ) : (
                <div className="flex h-full items-center justify-center px-6 py-12 text-sm text-zinc-500 dark:text-zinc-400">
                  <p>{t('page.unconfigured')}</p>
                </div>
              )}
            </div>
          </div>
        </SdkworkThemeProvider>
        {teamPort === undefined ? null : (
          <div className={colorScheme === 'dark' ? 'dark' : undefined}>
            <EnterpriseCertificationDialog
              baseUrl={env.apiBaseUrl().trim().replace(/\/+$/u, '').replace(/\/app\/v3\/api$/u, '')}
              onClose={closeEnterpriseCertification}
              onCompleted={completeEnterpriseCertification}
              onLoginRequired={openSignInInPlace}
              open={enterpriseCertificationOpen}
              signedIn={isSignedIn}
              t={t}
              teamPort={teamPort}
              tokenManager={tokenManager}
            />
          </div>
        )}
      </div>
    </I18nextProvider>
  )
}

function TokenPlanUnavailable({
  mode,
  t,
}: {
  mode: 'token-plan'
  t: TokenPlanPageProps['t']
}) {
  return (
    <div className={css.page} data-mode={mode} data-mode-page={mode} data-token-plan-disabled>
      <div className="flex h-full items-center justify-center px-6 py-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
        <p>{t('page.disabled')}</p>
      </div>
    </div>
  )
}

function useTokenPlanNotify(t: TokenPlanPageProps['t']) {
  const [notice, setNotice] = useState<{ id: number; message: string; tone: NoticeTone } | null>(null)
  useEffect(() => {
    if (notice === null) return
    const timer = window.setTimeout(() => { setNotice(null) }, 3200)
    return () =>{  window.clearTimeout(timer) }
  }, [notice])
  const onNotify = useCallback((message: string, tone: NoticeTone) => {
    setNotice({ id: Date.now(), message, tone })
  }, [])
  const dismissNotice = useCallback(() => { setNotice(null) }, [])
  const NotifyOutlet = useCallback(() => (
    notice === null ? null : <TokenPlanNotice notice={notice} onDismiss={dismissNotice} t={t} />
  ), [dismissNotice, notice, t])
  return { NotifyOutlet, onNotify }
}

function TokenPlanNotice({
  notice,
  onDismiss,
  t,
}: {
  notice: { message: string; tone: NoticeTone }
  onDismiss: () => void
  t: TokenPlanPageProps['t']
}) {
  const Icon = NOTICE_ICON[notice.tone]
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[70] flex flex-col items-center gap-2 px-4">
      <div
        className={clsx(
          'token-plan-toast pointer-events-auto flex max-w-lg items-center gap-3 rounded-2xl border px-5 py-3.5 shadow-xl backdrop-blur-md',
          NOTICE_STYLE[notice.tone],
        )}
        role="status"
      >
        <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1 text-sm font-semibold tracking-wide">{notice.message}</span>
        <button
          aria-label={t('notify.close')}
          className="rounded-full p-1 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
          onClick={onDismiss}
          type="button"
        >
          <X aria-hidden="true" className="h-4 w-4 opacity-70" />
        </button>
      </div>
    </div>
  )
}
