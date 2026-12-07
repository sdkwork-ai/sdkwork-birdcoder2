/**
 * BirdCoder host adapter for the SDKWork App Store 需求大厅 (demand hall).
 *
 * The adapter maps the shared ui-sdkwork-env, ui-sdkwork-iam, and locale services to
 * the embeddable `AppstoreMarketsSurface` inputs (page `demands`). Environment changes remount
 * the App Store runtime; IAM and locale changes propagate through host props.
 */
import { createElement, useCallback, useState, useSyncExternalStore, type FC, type ReactNode } from 'react'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DemandHallItem } from '@sdkwork/appstore-pc-core'
import { SdkworkHostThemeSurface, type HostThemeBridge } from './sdkworkHostThemeSurface.tsx'
import { DemandHallEmptySurface } from './DemandHallEmptySurface.tsx'
import type { DemandProjectOutcome, DemandProjectPort } from './demandProject.ts'
import css from './DemandHallPage.module.css'
import '../../../../../../sdkwork-appstore/apps/sdkwork-appstore-pc/src/index.css'
import {
  AppstoreMarketsSurface,
  type AppstoreMarketsSurfaceSession,
} from '@sdkwork/appstore-pc-embed'

/* jscpd:ignore-start -- the SDKWork host adapter is one deliberate template
   shared with ui-sdkwork-markets' marketsHost.ts and the other SDKWork
   surface packages: cross-package value imports are forbidden by the
   client-bundle purity gate, so each SDKWork surface package owns a copy of
   the session/port adaptation. */
/** Session data supplied to the SDKWork App Store runtime. */
export type DemandHallHostSessionSnapshot = AppstoreMarketsSurfaceSession

/** Environment values consumed by the SDKWork host adapter. */
export interface DemandHallHostEnvironment {
  /** @returns the active API gateway origin. */
  apiBaseUrl(): string
  /** @returns the configured static access token, if any. */
  accessToken(): string
  /** Observe profile or active-environment changes. */
  subscribe(listener: () => void): () => void
}

/** Minimal IAM controller state consumed by the adapter. */
export interface DemandHallHostIam {
  controller: {
    /** @returns the current session, when authenticated. */
    getState(): { session: DemandHallHostSession | null }
    /** Observe login, refresh, and sign-out changes. */
    subscribe(listener: () => void): () => void
  }
}

/** Minimal locale runtime consumed by the adapter. */
export interface DemandHallHostLocale {
  /** @returns the active BirdCoder locale id. */
  getSnapshot(): { active: string }
  /** Observe active-locale changes. */
  subscribe(listener: () => void): () => void
}

/** Minimal theme runtime consumed by the adapter. */
export interface DemandHallHostTheme {
  /** @returns the resolved host color scheme for the embedded catalog page. */
  getColorScheme(): 'light' | 'dark'
  /** Observe resolved color-scheme changes. */
  subscribe(listener: () => void): () => void
}

/** IAM session fields accepted by the SDKWork App Store session bridge. */
export interface DemandHallHostSession {
  accessToken?: string
  authToken?: string
  refreshToken?: string
  sessionId?: string
  user?: unknown
  /** Signed-in identity context the host derives the remount key from. */
  context?: {
    tenantId?: string
    userId?: string
    organizationId?: string | null
    sessionId?: string
    appId?: string
    environment?: string
    deploymentMode?: string
    authLevel?: string
    dataScope?: string[]
    permissionScope?: string[]
    actorId?: string
    actorKind?: string
    deviceId?: string
  }
}

/** Dependencies used to configure the SDKWork surface. */
export interface ConfigureDemandHallHostOptions {
  env: DemandHallHostEnvironment
  iam: DemandHallHostIam
  locale: DemandHallHostLocale
  theme: DemandHallHostTheme
  /** Demand → project bootstrap, driving the host's workspace and session services. */
  project: DemandProjectPort
  /**
   * The SDKWork credential transport, handed in by the plugin from
   * `ctx.sdkworkTokenManager`. Reading it by runtime-importing `ui-sdkwork-iam`
   * is what the client-bundle purity gate rejects.
   */
  tokenManager: AuthTokenManager
}

function readHostUserId(session: DemandHallHostSession | null | undefined): string | undefined {
  if (typeof session?.user !== 'object' || session.user === null || !('id' in session.user)) return undefined
  return typeof session.user.id === 'string' ? session.user.id.trim() : undefined
}

function stableJson(value: unknown): string {
  return value === undefined ? '' : JSON.stringify(value)
}

function hostSessionsEqual(
  left: DemandHallHostSessionSnapshot | null,
  right: DemandHallHostSessionSnapshot | null,
): boolean {
  if (left === right) return true
  if (left === null || right === null) return false
  return left.accessToken === right.accessToken
    && left.authToken === right.authToken
    && left.refreshToken === right.refreshToken
    && left.sessionId === right.sessionId
    && stableJson(left.user) === stableJson(right.user)
}

/**
 * @param session - current host IAM session, or null when signed out.
 * @returns the signed-in identity (`tenant:user`), or an empty string when the
 * session names neither a tenant nor a user.
 */
function hostIdentityKey(session: DemandHallHostSession | null | undefined): string {
  const tenantId = session?.context?.tenantId?.trim() ?? ''
  const userId = (session?.context?.userId ?? readHostUserId(session) ?? '').trim()
  return tenantId === '' || userId === '' ? '' : `${tenantId}:${userId}`
}

/** Snapshot consumed by the embedded catalog page renderer. */
export interface DemandHallHostRenderSnapshot {
  environmentRevision: number
  /** Signed-in identity the surface was mounted for; an account switch remounts it. */
  identityKey: string
  /** Bumped when the host reopens the page; the embedded router resets to root. */
  navigationResetKey: number
  apiBaseUrl: string
  accessToken: string
  locale: string
  session: DemandHallHostSessionSnapshot | null
}

/**
 * Convert the host IAM state into SDKWork's session format.
 * The host forwards credentials only; the embedded surface derives identity
 * from JWT claims and lets session tokens supersede env bootstrap.
 * @param session - current host IAM session, or null when signed out.
 * @param staticAccessToken - ui-sdkwork-env access token used by non-interactive deployments.
 * @returns a credential snapshot, or null when no tokens are available.
 */
export function toDemandHallSession(
  session: DemandHallHostSession | null,
  staticAccessToken: string,
): DemandHallHostSessionSnapshot | null {
  const staticToken = staticAccessToken.trim()
  const iamAccessToken = session?.accessToken?.trim()
  const authToken = session?.authToken?.trim()
  const refreshToken = session?.refreshToken?.trim()
  const accessToken = iamAccessToken || staticToken
  if (!accessToken && !authToken && !refreshToken) return null

  const userId = readHostUserId(session)
  const user = userId === undefined
    ? session?.user
    : (typeof session?.user === 'object' && session.user !== null && 'id' in session.user
      ? session.user
      : { id: userId })

  return {
    ...(authToken ? { authToken } : {}),
    ...(accessToken ? { accessToken } : {}),
    ...(refreshToken ? { refreshToken } : {}),
    ...(session?.sessionId === undefined ? {} : { sessionId: session.sessionId }),
    ...(user === undefined ? {} : { user }),
  }
}

/** Lifecycle handle returned after configuring the SDKWork host. */
export interface DemandHallHostAdapter {
  /** Dispose environment and IAM subscriptions. */
  dispose(): void
  /** Reset the embedded catalog navigation to its page root. */
  resetNavigation(): void
}

/** Observable host-adapter operations used by focused integration tests. */
export interface DemandHallHostRuntime extends DemandHallHostAdapter {
  /** Start environment and IAM subscriptions. */
  start(): () => void
  /** Register a listener for adapter changes. */
  subscribe(listener: () => void): () => void
  /** @returns the revision used to remount after an environment switch. */
  getEnvironmentRevision(): number
  /**
   * @returns the signed-in identity (`tenant:user`) used to remount the surface
   * after an account switch, so the previous account's hall state is not kept
   * on screen.
   */
  getIdentityKey(): string
  /**
   * Reset the embedded catalog navigation to its root. The sidebar entry calls
   * this on every click so reopening "需求大厅" while a demand detail is open
   * returns to the hall home instead of leaving the detail route in place.
   */
  resetNavigation(): void
  /** @returns the current host session for the SDKWork session store. */
  readHostSession(): DemandHallHostSessionSnapshot | null
  /** @returns the active SDKWork locale tag. */
  resolveHostLanguage(): string
  /** @returns the render snapshot for the embedded host component. */
  getHostSnapshot(): DemandHallHostRenderSnapshot
  /**
   * Create and initialize a project for one demand through the host's
   * workspace and session services.
   * @param demand - the demand picked in the embedded hall.
   * @returns the created project, or cancellation when the directory pick was dismissed.
   */
  startDemandProject(demand: DemandHallItem): Promise<DemandProjectOutcome>
}

/** Host adapter implementation and SDKWork host prop owner. */
class DemandHallHostRuntimeImpl implements DemandHallHostRuntime {
  private readonly listeners = new Set<() => void>()
  private environmentRevision = 0
  private navigationResetKey = 0
  private cachedSnapshot: DemandHallHostRenderSnapshot | undefined
  private offEnvironment: (() => void) | undefined
  private offIam: (() => void) | undefined
  private offLocale: (() => void) | undefined
  private disposed = false

  constructor(private readonly options: ConfigureDemandHallHostOptions) {}

  /** Start subscriptions and return the disposer for the plugin effect. */
  start(): () => void {
    this.offEnvironment = this.options.env.subscribe(() => {
      this.environmentRevision += 1
      this.publish()
    })
    this.offIam = this.options.iam.controller.subscribe(() => { this.publish() })
    this.offLocale = this.options.locale.subscribe(() => { this.publish() })
    return () => { this.dispose() }
  }

  /** Register a listener for adapter changes. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** @returns the revision used to remount after an environment switch. */
  getEnvironmentRevision(): number {
    return this.environmentRevision
  }

  /** @returns `tenant:user` of the signed-in host session, or an empty string. */
  getIdentityKey(): string {
    return hostIdentityKey(this.options.iam.controller.getState().session)
  }

  /** Reset the embedded catalog router to its page root. */
  resetNavigation(): void {
    this.navigationResetKey += 1
    this.publish()
  }

  /** @returns the current host session for the SDKWork session store. */
  readHostSession(): DemandHallHostSessionSnapshot | null {
    return toDemandHallSession(
      this.options.iam.controller.getState().session,
      this.options.env.accessToken(),
    )
  }

  /** @returns the active SDKWork locale tag. */
  resolveHostLanguage(): string {
    return this.options.locale.getSnapshot().active === 'zh' ? 'zh-CN' : 'en-US'
  }

  /** @returns the render snapshot for the embedded host component. */
  getHostSnapshot(): DemandHallHostRenderSnapshot {
    const apiBaseUrl = this.options.env.apiBaseUrl().trim()
    const staticAccessToken = this.options.env.accessToken().trim()
    const iamSession = this.options.iam.controller.getState().session
    const session = this.readHostSession()
    const accessToken = iamSession?.accessToken?.trim() ? '' : staticAccessToken
    const locale = this.resolveHostLanguage()
    const identityKey = this.getIdentityKey()
    const cached = this.cachedSnapshot
    if (
      cached !== undefined
      && cached.environmentRevision === this.environmentRevision
      && cached.identityKey === identityKey
      && cached.navigationResetKey === this.navigationResetKey
      && cached.apiBaseUrl === apiBaseUrl
      && cached.accessToken === accessToken
      && cached.locale === locale
      && hostSessionsEqual(cached.session, session)
    ) {
      return cached
    }
    this.cachedSnapshot = {
      environmentRevision: this.environmentRevision,
      identityKey,
      navigationResetKey: this.navigationResetKey,
      apiBaseUrl,
      accessToken,
      locale,
      session,
    }
    return this.cachedSnapshot
  }

  /** @returns the host theme bridge for the embedded catalog page. */
  readThemeBridge(): HostThemeBridge {
    return this.options.theme
  }

  /**
   * @returns the credential transport the embedded surface must authenticate with.
   *
   * Read from the adapter rather than from a module global: the plugin injects one
   * manager and this host owns it for the surface it renders.
   */
  readTokenManager(): AuthTokenManager {
    return this.options.tokenManager
  }

  /** {@inheritDoc DemandHallHostRuntime.startDemandProject} */
  startDemandProject(demand: DemandHallItem): Promise<DemandProjectOutcome> {
    return this.options.project.start({
      id: demand.id,
      title: demand.title,
      ...(demand.description === '' ? {} : { description: demand.description }),
      ...(demand.category === '' ? {} : { category: demand.category }),
      ...(demand.appForms !== undefined && demand.appForms.length > 0
        ? { appForms: demand.appForms }
        : demand.appForm === undefined
          ? {}
          : { appForms: [demand.appForm] }),
      ...(demand.budget === '' ? {} : { budget: demand.budget }),
      ...(demand.bidDeadline === undefined ? {} : { bidDeadline: demand.bidDeadline }),
    })
  }

  /** Dispose subscriptions and prevent later adapter notifications. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.offEnvironment?.()
    this.offIam?.()
    this.offLocale?.()
    this.offEnvironment = undefined
    this.offIam = undefined
    this.offLocale = undefined
    this.listeners.clear()
    if (activeAdapter === this) activeAdapter = undefined
  }

  private publish(): void {
    /* v8 ignore next 2 -- disposed guard: dispose() unsubscribes all
       sources first, so no callback can reach publish after disposal. */
    if (this.disposed) return
    this.cachedSnapshot = undefined
    for (const listener of this.listeners) listener()
  }
}

let activeAdapter: DemandHallHostRuntimeImpl | undefined

/**
 * Configure the global SDKWork host adapter for the embedded demands page,
 * replacing (and disposing) any previously configured adapter.
 * @param options - the shared environment, IAM, locale, theme, and project services.
 * @returns the started adapter; its `dispose()` detaches it.
 */
export function configureDemandHallHost(options: ConfigureDemandHallHostOptions): DemandHallHostAdapter {
  activeAdapter?.dispose()
  const adapter = new DemandHallHostRuntimeImpl(options)
  activeAdapter = adapter
  adapter.start()
  return adapter
}

/**
 * Build an unconfigured adapter for focused host-bridge tests.
 * @param options - the host services the adapter reads.
 * @returns the adapter without starting its subscriptions.
 */
export function createDemandHallHostRuntime(
  options: ConfigureDemandHallHostOptions,
): DemandHallHostRuntime {
  return new DemandHallHostRuntimeImpl(options)
}

/** Props for the embedded demands page renderer. */
export interface DemandHallAppProps {
  /** Demand Hall namespace translate seat for the no-data surface. */
  t: TranslateNS<'demand-hall'>
}

/** One project-start attempt's user-visible state. */
type ProjectStatus =
  | { readonly kind: 'starting' }
  | { readonly kind: 'started'; readonly title: string }
  | { readonly kind: 'failed'; readonly message: string }

/**
 * Render the SDKWork demands catalog through the configured host adapter.
 * With no configured gateway the adapter mounts no SDKWork runtime and the
 * unconfigured status panel keeps the page a complete themed surface.
 * @param props - the Demand Hall locale seat.
 * @returns the demands catalog element tree.
 */
export function DemandHallApp(props: DemandHallAppProps): ReactNode {
  const { t } = props
  const adapter = activeAdapter
  if (adapter === undefined) {
    throw new Error('ui-sdkwork-demand-hall: SDKWork host runtime is not configured')
  }
  const readSnapshot = (): DemandHallHostRenderSnapshot => adapter.getHostSnapshot()
  const snapshot = useSyncExternalStore(
    (listener: () => void) => adapter.subscribe(listener),
    readSnapshot,
    readSnapshot,
  )
  const [status, setStatus] = useState<ProjectStatus | undefined>(undefined)
  const startProject = useCallback((demand: DemandHallItem): void => {
    setStatus({ kind: 'starting' })
    void adapter.startDemandProject(demand).then(
      (outcome) => {
        setStatus(outcome.kind === 'started'
          ? { kind: 'started', title: outcome.sessionTitle }
          : undefined)
      },
      (cause: unknown) => {
        setStatus({
          kind: 'failed',
          message: cause instanceof Error ? cause.message : String(cause),
        })
      },
    )
  }, [adapter])
  if (snapshot.apiBaseUrl === '') {
    return createElement(DemandHallEmptySurface, { t })
  }
  return createElement(
    'div',
    { className: css.surfaceStack, 'data-demand-hall-stack': 'sdkwork' },
    status === undefined ? null : createElement(
      'div',
      {
        className: css.projectStatus,
        role: status.kind === 'failed' ? 'alert' : 'status',
        'data-demand-project-status': status.kind,
      },
      status.kind === 'starting'
        ? t('project.starting')
        : status.kind === 'started'
          ? t('project.started', { title: status.title })
          : t('project.failed', { message: status.message }),
    ),
    createElement(
      SdkworkHostThemeSurface,
      {
        theme: adapter.readThemeBridge(),
        surface: 'demand-hall',
        // The shell root is the catalog's scroll container: the storefront page
        // and the frame's pageBody own none (see .catalogScroll in the page CSS).
        className: css.catalogScroll,
        scrollResetKey: snapshot.navigationResetKey,
      },
      createElement(AppstoreMarketsSurface as FC, {
        // Remount on identity changes too: a signed-in token swap must not keep
        // the previous account's hall data and open demand on screen.
        key: `${snapshot.environmentRevision}:${snapshot.identityKey}`,
        navigationResetKey: snapshot.navigationResetKey,
        page: 'demands',
        apiBaseUrl: snapshot.apiBaseUrl,
        ...(snapshot.accessToken === '' ? {} : { accessToken: snapshot.accessToken }),
        locale: snapshot.locale,
        ...(snapshot.session === null ? { session: null } : { session: snapshot.session }),
        // The embedded surface binds the shared global manager so every SDKWork
        // client in the app uses exactly one TokenManager instance.
        tokenManager: adapter.readTokenManager(),
        resolveHostColorScheme: () => adapter.readThemeBridge().getColorScheme(),
        subscribeHostColorScheme: (listener: (scheme: 'light' | 'dark') => void) => {
          return adapter.readThemeBridge().subscribe(() => { listener(adapter.readThemeBridge().getColorScheme()) })
        },
        // The demand detail's start-project affordance is host-owned: the
        // embedded storefront renders the button, this host creates the project.
        onStartProject: startProject,
      }),
    ),
  )
}
/* jscpd:ignore-end */
