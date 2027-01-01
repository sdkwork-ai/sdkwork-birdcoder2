import { PROVIDER_BASE_URLS } from '../generated/providerBaseUrls.generated'
/**
 * BirdCoder host adapter for the SDKWork App Store market pages.
 *
 * The adapter maps the shared ui-sdkwork-env, ui-sdkwork-iam, and locale services to
 * the embeddable `AppstoreMarketsSurface` inputs. Environment changes remount
 * the App Store runtime; IAM and locale changes propagate through host props.
 *
 * Every cloud catalog reads the SDKWork app-api, and an app-api call needs the
 * application Access-Token the environment provides — the generated app SDK
 * cannot dispatch without one. The adapter therefore owns the sign-in face both
 * ends of that edge need: the snapshot says whether the surface holds
 * credentials ({@link MarketsHostRenderSnapshot.authenticated}), and the runtime
 * hands the surface's sign-in gesture back to this application's own login entry
 * ({@link MarketsHostRuntime.requestSignIn}).
 */
import { createElement, Fragment, useState, useSyncExternalStore, type FC, type ReactNode } from 'react'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
import type { HostObservable, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SdkworkHostThemeSurface, type HostThemeBridge } from './sdkworkHostThemeSurface.tsx'
import { MarketsAuthSurface } from './MarketsAuthSurface.tsx'
import { MarketsEmptySurface } from './MarketsEmptySurface.tsx'
import { hasUserBearer } from './marketsAuth.ts'
import '../../../../../../sdkwork-appstore/apps/sdkwork-appstore-pc/src/index.css'
import {
  AppstoreMarketsSurface,
  type AppstoreMarketsPage,
  type AppstoreMarketsSurfaceProps,
  type AppstoreMarketsSurfaceSession,
} from '@sdkwork/appstore-pc-embed'
import type { PluginArtifactSource, PluginRecord, SdkworkPluginsAppClient } from '@sdkwork/plugins-app-sdk'
import { createPluginsAppClient } from '@sdkwork/plugins-app-sdk'
import { MarketplacePage, type MarketplaceAppClient, type MarketplaceInstallationState } from '@sdkwork/plugins-pc-marketplace'
import { createMarketplaceClientView } from './pluginMarketplaceClient.ts'
import type { SdkworkDriveAppClient } from '@sdkwork/drive-app-sdk'
import { createDriveAppClient } from '@sdkwork/drive-app-sdk'
import type { SkillRecord, SdkworkSkillsAppClient } from '@sdkwork/skills-app-sdk'
import { createSkillsAppClient } from '@sdkwork/skills-app-sdk'
import { parsePluginSource, pluginSourceSpec, parsePluginSourceSpec } from '@deepseek-ai/dsh-plugin-manager/source'
import type { PluginStore } from './pluginStore.ts'
import type { MarketsKey } from './locales.ts'
import { SkillsCatalogPage, type SkillsCatalogActions } from './SkillsCatalogPage.tsx'
import type { InstalledSkillItem } from './InstalledSkillsView.tsx'
import type { InstalledSkillIdentity, SkillTryTarget } from './skillPrompts.ts'
import { skillCatalogKey, type SkillCatalogArtifact } from './skillArtifacts.ts'
import { marketErrorMessage, withReadableClientErrors } from './marketErrors.ts'
import { importSkillArchive, importSkillFromUrl, importSkillGit } from './skillsInstaller.ts'
import type { SkillhubLocalImport } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import {
  ExpertsCatalogPage,
  type ExpertRecord,
  type ExpertsCatalogActions,
  type ExpertTeamRecord,
} from './ExpertsCatalogPage.tsx'
import {
  catalogPackageName, catalogVersion, findInstallation, installTargetOf,
  type MarketplaceInstallation,
} from './pluginInstallation.ts'
import css from './MarketsPage.module.css'

/**
 * Transport settings for one catalog read.
 *
 * The SDK's defaults are tuned for mutating calls: a 30-second budget and three
 * exponential retries, which turn one stalled page into two minutes of spinner.
 * A catalog page is cheap and re-requestable, so it gets a short budget and a
 * single retry; a failure then surfaces while the reader is still looking at the
 * page instead of after they have given up.
 */
const CATALOG_TRANSPORT = {
  timeout: 8_000,
  retry: { maxRetries: 1 },
} as const

/**
 * Transport settings for an artifact download or a package install.
 *
 * Those move megabytes through the generated SDK, so they keep the long default
 * budget and gain nothing from an early abort.
 */
const ARTIFACT_TRANSPORT = {
  timeout: 60_000,
  retry: { maxRetries: 1 },
} as const

/** Per-request timeout for an uploaded artifact archive download. */
const ARTIFACT_DOWNLOAD_TIMEOUT_MS = 60_000

/* jscpd:ignore-start -- the SDKWork host adapter is one deliberate template
   shared with ui-sdkwork-appstore's appstoreHost.ts and the other SDKWork
   surface packages: cross-package value imports are forbidden by the
   client-bundle purity gate, so each SDKWork surface package owns a copy of
   the session/port adaptation. */
/** Session data supplied to the SDKWork App Store runtime. */
export type MarketsHostSessionSnapshot = AppstoreMarketsSurfaceSession

/** Normalized application context the App Store runtime accepts. */
type MarketsHostSessionContext = NonNullable<AppstoreMarketsSurfaceSession['context']>

/** Environment values consumed by the SDKWork host adapter. */
export interface MarketsHostEnvironment {
  /** @returns the active API gateway origin. */
  apiBaseUrl(): string
  /** @returns the configured static access token, if any. */
  accessToken(): string
  /** Observe profile or active-environment changes. */
  subscribe(listener: () => void): () => void
}

/** Minimal IAM controller state consumed by the adapter. */
export interface MarketsHostIam {
  controller: {
    /** @returns the current session, when authenticated. */
    getState(): { session: MarketsHostSession | null }
    /** Observe login, refresh, and sign-out changes. */
    subscribe(listener: () => void): () => void
  }
}

/**
 * This application's sign-in entry, as the market catalogs' gate needs it.
 *
 * `openSignInOverlay` is the modal entry: it raises the login surface over the
 * market page, so a gated catalog returns to the tab the reader opened, and it
 * does not short-circuit on a session that exists but carries no usable user
 * token. `openSignIn` is the older entry the settings menu uses, which honours
 * the page/modal presentation setting.
 */
export interface MarketsHostSignIn {
  /** Open this application's own sign-in surface. */
  openSignIn(): void
  /** Open the modal sign-in overlay regardless of the presentation setting. */
  openSignInOverlay?(): void
}

/** The complete IAM face the market host adapter reads. */
export type MarketsHostIamFace = MarketsHostIam & MarketsHostSignIn

/** Minimal locale runtime consumed by the adapter. */
export interface MarketsHostLocale {
  /** @returns the active BirdCoder locale id. */
  getSnapshot(): { active: string }
  /** Observe active-locale changes. */
  subscribe(listener: () => void): () => void
}

/** Minimal theme runtime consumed by the adapter. */
export interface MarketsHostTheme {
  /** @returns the resolved host color scheme for the embedded market page. */
  getColorScheme(): 'light' | 'dark'
  /** Observe resolved color-scheme changes. */
  subscribe(listener: () => void): () => void
}

/** IAM session fields accepted by the SDKWork App Store session bridge. */
export interface MarketsHostSession {
  accessToken?: string
  authToken?: string
  refreshToken?: string
  sessionId?: string
  user?: unknown
  /** Signed-in identity context the host derives the remount key from. */
  context?: Partial<MarketsHostSessionContext> & {
    actorId?: string
    actorKind?: string
    deviceId?: string
  }
}

/** Dependencies used to configure the SDKWork surface. */
export interface ConfigureMarketsHostOptions {
  env: MarketsHostEnvironment
  /** The IAM controller plus the sign-in entry the catalogs' gate raises. */
  iam: MarketsHostIamFace
  locale: MarketsHostLocale
  theme: MarketsHostTheme
  /**
   * The SDKWork credential transport, handed in by the plugin from
   * `ctx.sdkworkTokenManager`. Reading it by runtime-importing `ui-sdkwork-iam`
   * is what the client-bundle purity gate rejects.
   */
  tokenManager: AuthTokenManager
}

function readHostUserId(session: MarketsHostSession | null | undefined): string | undefined {
  if (typeof session?.user !== 'object' || session.user === null || !('id' in session.user)) return undefined
  return typeof session.user.id === 'string' ? session.user.id.trim() : undefined
}

function stableJson(value: unknown): string {
  return value === undefined ? '' : JSON.stringify(value)
}

function hostSessionsEqual(
  left: MarketsHostSessionSnapshot | null,
  right: MarketsHostSessionSnapshot | null,
): boolean {
  if (left === right) return true
  if (left === null || right === null) return false
  return left.accessToken === right.accessToken
    && left.authToken === right.authToken
    && left.refreshToken === right.refreshToken
    && left.sessionId === right.sessionId
    && stableJson(left.context) === stableJson(right.context)
    && stableJson(left.user) === stableJson(right.user)
}

/**
 * Key one signed-in catalog surface by tenant, organization and user.
 *
 * An ORGANIZATION session includes its positive organization id so switching
 * between a TENANT and an ORGANIZATION login (or between organizations) with
 * the same user remounts every cloud catalog and reloads the scope-specific
 * data. The `0` sentinel is the TENANT login and keeps the historical
 * `tenant:user` form.
 *
 * @param session - current host IAM session, or null when signed out.
 * @returns the signed-in identity key, or an empty string when the session
 * names neither a tenant nor a user.
 */
function hostIdentityKey(session: MarketsHostSession | null | undefined): string {
  const tenantId = session?.context?.tenantId?.trim() ?? ''
  const userId = (session?.context?.userId ?? readHostUserId(session) ?? '').trim()
  if (tenantId === '' || userId === '') return ''
  const rawOrganizationId = session?.context?.organizationId
  const organizationId = typeof rawOrganizationId === 'string' ? rawOrganizationId.trim() : ''
  return organizationId === '' || organizationId === '0'
    ? `${tenantId}:${userId}`
    : `${tenantId}:${organizationId}:${userId}`
}

/** Snapshot consumed by the embedded market page renderer. */
export interface MarketsHostRenderSnapshot {
  environmentRevision: number
  /** Signed-in identity the surface was mounted for; an account switch remounts it. */
  identityKey: string
  apiBaseUrl: string
  accessToken: string
  locale: string
  /**
   * The application's resolved light/dark scheme. Embedded surfaces are separate
   * documents, so this is what makes a framed panel follow the running theme
   * instead of the operating system's preference.
   */
  colorScheme: 'light' | 'dark'
  session: MarketsHostSessionSnapshot | null
  /**
   * Whether the host holds a user session the gateway accepts: an IAM auth
   * token or access token. The environment's static application token alone is
   * not enough — the gateway requires `Authorization: Bearer <auth_token>` on
   * app-api and backend-api calls — so a deployment that only carries that
   * token shows the sign-in face instead of a catalog whose every request would
   * be rejected.
   */
  authenticated: boolean
}

/**
 * SDKWork app client and install callback bound to the active host account.
 *
 * `client` is the marketplace catalog view over the generated Plugins client:
 * it also resolves curated featured-shelf members into the featured list.
 */
export interface PluginsMarketplaceHost {
  readonly client: MarketplaceAppClient
  readonly canInstall: boolean
  install(plugin: PluginRecord, store: PluginStore): Promise<void>
  /** Install the catalog version over the installed one. */
  update(plugin: PluginRecord, installation: MarketplaceInstallation, store: PluginStore): Promise<void>
  /** Uninstall the profile dependency this catalog record installed. */
  remove(plugin: PluginRecord, installation: MarketplaceInstallation, store: PluginStore): Promise<void>
}

/** Why a catalog record cannot be installed from this surface, as a locale key. */
export type MarketInstallProblem = 'no-target' | 'unsupported-source'

/** A refused install whose cause the surface can word in its own language. */
export class MarketInstallError extends Error {
  constructor(readonly problem: MarketInstallProblem, detail?: string) {
    super(detail ?? problem)
    this.name = 'MarketInstallError'
  }
}

/**
 * A Host mutation that succeeded but whose catalog record could not be
 * persisted. The local operation already happened, so this is reported apart
 * from a failed mutation and never changes the Host result.
 */
export class MarketSyncError extends Error {
  constructor(detail: string) {
    super(detail)
    this.name = 'MarketSyncError'
  }
}

/**
 * Stable identifier for the Host a catalog mutation came from. The IAM
 * context's device id is the installation identity; a browser session without
 * one falls back to the signed-in `tenant:user`, so the same person on the
 * same build keeps one installation history.
 * @param session - current host IAM session, or null when none exists.
 * @returns a 1–128 character Host id accepted by the Plugins API.
 */
export function marketHostId(session: MarketsHostSession | null | undefined): string {
  const deviceId = session?.context?.deviceId?.trim()
  if (deviceId !== undefined && deviceId !== '' && deviceId.length <= 128) return deviceId
  const identity = hostIdentityKey(session)
  return identity === '' ? 'web-anonymous' : `web-${identity}`
}

/** The source metadata imported from the dsh-market catalog. */
interface DshMarketMetadata {
  readonly provider?: unknown
  readonly catalogUrl?: unknown
  readonly pageUrl?: unknown
  readonly url?: unknown
  readonly npmPackage?: unknown
  readonly tarballUrl?: unknown
  readonly repositoryUrl?: unknown
  readonly repositoryPath?: unknown
  readonly repositoryRef?: unknown
  readonly npm?: unknown
  readonly tarball?: unknown
  readonly git?: unknown
  readonly version?: unknown
  readonly releaseManifest?: unknown
}

/** A PluginRecord with the optional marketplace projection added by SDKWork. */
type MarketplacePluginRecord = PluginRecord & { marketplaceMetadata?: unknown }

const NPM_PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9._~-]*\/)?[a-z0-9-~][a-z0-9._~-]*$/iu
const RELEASE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u

function dshMarketMetadata(plugin: PluginRecord): DshMarketMetadata | undefined {
  const value = (plugin as MarketplacePluginRecord).marketplaceMetadata
  if (typeof value !== 'object' || value === null) return undefined
  const metadata = value as DshMarketMetadata
  return metadata.provider === 'dsh-market' ? metadata : undefined
}

function githubSourceFromCatalogUrl(value: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com'
    || parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') return undefined
  const parts = parsed.pathname.split('/').filter(Boolean)
  if (parts.length < 2) return undefined
  const repository = `https://github.com/${parts[0]}/${parts[1]}`
  if (parts.length === 2) return repository
  if (parts[2] !== 'tree' || parts.length < 4) return undefined
  const ref = parts[3]
  const directory = parts.slice(4).join('/')
  if (directory === '') return `${repository}#${ref}`
  return `${repository}#${ref}&path:/${directory}`
}

function githubReleaseArchiveBelongsToRepository(archive: string, repository: unknown): boolean {
  if (typeof repository !== 'string') return false
  try {
    const archiveUrl = new URL(archive)
    const repositoryUrl = new URL(repository)
    if (archiveUrl.protocol !== 'https:' || repositoryUrl.protocol !== 'https:') return false
    if (archiveUrl.hostname.toLowerCase() !== 'github.com' || repositoryUrl.hostname.toLowerCase() !== 'github.com') return false
    const repositoryPath = repositoryUrl.pathname.replace(/\.git$/iu, '').replace(/\/$/u, '')
    return archiveUrl.pathname.startsWith(`${repositoryPath}/releases/`)
  } catch {
    return false
  }
}

/**
 * Map an imported dsh-market entry to the one source vocabulary accepted by
 * the Harness plugin manager. The catalog's `install` text is intentionally
 * ignored because it is display data rather than a trusted target.
 *
 * @param plugin - SDKWork catalog record carrying marketplace metadata.
 * @returns a validated Harness install spec, or undefined when no supported
 * source was imported.
 */
export function marketplaceInstallSpec(plugin: PluginRecord): string | undefined {
  const metadata = dshMarketMetadata(plugin)
  if (metadata !== undefined) {
    const spec = installSpecFromMarketMetadata(metadata)
    if (spec !== undefined) return spec
  }
  return installSpecFromMarketMetadata({
    npmPackage: typeof plugin.npmPackage === 'string' ? plugin.npmPackage : undefined,
    version: typeof plugin.registryVersion === 'string' ? plugin.registryVersion : undefined,
    tarballUrl: typeof plugin.tarballUrl === 'string' ? plugin.tarballUrl : undefined,
    repositoryUrl: typeof plugin.repositoryUrl === 'string' ? plugin.repositoryUrl : undefined,
    repositoryPath: typeof plugin.repositoryPath === 'string' ? plugin.repositoryPath : undefined,
    repositoryRef: typeof plugin.repositoryRef === 'string' ? plugin.repositoryRef : undefined,
    catalogUrl: typeof plugin.catalogUrl === 'string' ? plugin.catalogUrl : undefined,
    pageUrl: typeof plugin.catalogPageUrl === 'string' ? plugin.catalogPageUrl : undefined,
  })
}

function installSpecFromMarketMetadata(metadata: DshMarketMetadata): string | undefined {
  const npmPackage = typeof metadata.npmPackage === 'string' ? metadata.npmPackage : metadata.npm
  if (typeof npmPackage === 'string' && NPM_PACKAGE_NAME.test(npmPackage)) {
    const version = typeof metadata.version === 'string' && RELEASE_VERSION.test(metadata.version)
      ? metadata.version
      : undefined
    return `${npmPackage}${version === undefined ? '' : `@${version}`}`
  }

  const releaseManifest = typeof metadata.releaseManifest === 'object' && metadata.releaseManifest !== null
    ? metadata.releaseManifest as { tarball?: unknown }
    : undefined
  const tarball = typeof metadata.tarballUrl === 'string' ? metadata.tarballUrl : metadata.tarball
  const archive = typeof tarball === 'string' && tarball.trim() !== ''
    ? tarball
    : typeof releaseManifest?.tarball === 'string' && releaseManifest.tarball.trim() !== ''
      ? releaseManifest.tarball
      : undefined
  if (archive !== undefined && githubReleaseArchiveBelongsToRepository(archive, metadata.repositoryUrl)) {
    try {
      return pluginSourceSpec(parsePluginSource({ kind: 'archive', url: archive }))
    } catch {
      // A malformed optional release asset must not hide a valid repository
      // target. Continue with the same source precedence used by the catalog
      // importer and let the Harness inspector validate the repository.
    }
  }

  const repositoryUrl = typeof metadata.repositoryUrl === 'string' ? metadata.repositoryUrl : metadata.git
  const repositoryPath = typeof metadata.repositoryPath === 'string' && metadata.repositoryPath !== '.'
    ? metadata.repositoryPath
    : undefined
  const repositoryRef = typeof metadata.repositoryRef === 'string' && metadata.repositoryRef.trim() !== ''
    ? metadata.repositoryRef.trim()
    : undefined
  const git = typeof repositoryUrl === 'string' && repositoryUrl.trim() !== ''
    ? repositoryUrl.replace(/^git\+/iu, '')
    : typeof metadata.url === 'string'
      ? githubSourceFromCatalogUrl(metadata.url)
      : typeof metadata.catalogUrl === 'string'
        ? githubSourceFromCatalogUrl(metadata.catalogUrl)
        : typeof metadata.pageUrl === 'string' ? githubSourceFromCatalogUrl(metadata.pageUrl) : undefined
  if (git === undefined) return undefined
  const separator = git.indexOf('#')
  const url = separator === -1 ? git : git.slice(0, separator)
  const fragment = separator === -1 ? '' : git.slice(separator + 1)
  const [fragmentRef, path] = fragment.split('&path:/')
  const ref = fragmentRef === '' ? repositoryRef ?? '' : fragmentRef
  try {
    return pluginSourceSpec(parsePluginSource({
      kind: 'git',
      url,
      ...(ref === '' ? {} : { ref }),
      ...(path === undefined || path === '' ? repositoryPath === undefined ? {} : { directory: repositoryPath } : { directory: path }),
    }))
  } catch {
    return undefined
  }
}

/**
 * Resolve a GitHub ref to the commit that dsh-market pins before installing.
 *
 * The pinned spec keeps the source's own directory: re-deriving it from
 * catalog metadata used to drop a curated subdirectory and install the
 * repository root instead. An unreachable API leaves the spec unpinned rather
 * than refusing a target the Host can fetch itself.
 *
 * @param plugin - SDKWork catalog record carrying marketplace metadata.
 * @param spec - the install spec the catalog resolved.
 * @returns the pinned spec when a commit could be read, else the spec unchanged.
 */
export async function pinMarketplaceGitSpec(plugin: PluginRecord, spec: string): Promise<string> {
  let source
  try {
    source = parsePluginSourceSpec(spec)
  } catch {
    return spec
  }
  if (source?.kind !== 'git') return spec
  let parsed: URL
  try { parsed = new URL(source.url) } catch { return spec }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') return spec
  const parts = parsed.pathname.split('/').filter(Boolean)
  if (parts.length < 2) return spec
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/iu, '')
  const ref = source.ref ?? 'HEAD'
  try {
    const response = await fetch(
      `${PROVIDER_BASE_URLS.GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref)}`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BirdCoder-plugin-market' },
        signal: AbortSignal.timeout(5_000),
      },
    )
    if (!response.ok) return spec
    const payload: unknown = await response.json()
    const sha = typeof payload === 'object' && payload !== null && 'sha' in payload
      ? (payload as { sha?: unknown }).sha
      : undefined
    if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/iu.test(sha)) return spec
    return pluginSourceSpec({
      kind: 'git',
      url: source.url,
      ref: sha,
      ...(source.directory === undefined ? {} : { directory: source.directory }),
    })
  } catch {
    return spec
  }
}

/**
 * Convert the host IAM state into SDKWork's session format.
 * The host forwards credentials plus the server-projected application context
 * (tenant, organization, session) so catalog surfaces scope their data and
 * remount keys the same way the signed-in account does.
 * @param session - current host IAM session, or null when signed out.
 * @param staticAccessToken - ui-sdkwork-env access token used by non-interactive deployments.
 * @returns a credential snapshot, or null when no tokens are available.
 */
export function toMarketsSession(
  session: MarketsHostSession | null,
  staticAccessToken: string,
): MarketsHostSessionSnapshot | null {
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
  const hostContext = session?.context
  const context = hostContext?.appId === undefined
    || hostContext.authLevel === undefined
    || hostContext.dataScope === undefined
    || hostContext.deploymentMode === undefined
    || hostContext.environment === undefined
    || hostContext.permissionScope === undefined
    || hostContext.sessionId === undefined
    || hostContext.tenantId === undefined
    || hostContext.userId === undefined
    ? undefined
    : {
      appId: hostContext.appId,
      authLevel: hostContext.authLevel,
      dataScope: hostContext.dataScope,
      deploymentMode: hostContext.deploymentMode,
      environment: hostContext.environment,
      permissionScope: hostContext.permissionScope,
      sessionId: hostContext.sessionId,
      tenantId: hostContext.tenantId,
      userId: hostContext.userId,
      ...(hostContext.loginScope === undefined ? {} : { loginScope: hostContext.loginScope }),
      ...(hostContext.organizationId == null ? {} : { organizationId: hostContext.organizationId }),
      ...(hostContext.standardRoleCodes === undefined ? {} : { standardRoleCodes: hostContext.standardRoleCodes }),
      ...(hostContext.userSurface === undefined ? {} : { userSurface: hostContext.userSurface }),
    }

  return {
    ...(authToken ? { authToken } : {}),
    ...(accessToken ? { accessToken } : {}),
    ...(refreshToken ? { refreshToken } : {}),
    ...(session?.sessionId === undefined ? {} : { sessionId: session.sessionId }),
    ...(user === undefined ? {} : { user }),
    ...(context === undefined ? {} : { context }),
  }
}

/** Stable callbacks and live data supplied to the Markets page. */
export interface MarketsHostAdapter {
  /** Host environment, identity, locale, and authentication snapshot. */
  readonly hooks: { readonly hostSnapshot: HostObservable<MarketsHostRenderSnapshot> }
  /** Skills API calls; the SDK client is created only when a call runs. */
  readonly skillsCatalog: SkillsCatalogActions
  /**
   * Resolve a team avatar Drive locator to a short-lived download URL, for
   * rendering the catalog team's own uploaded avatar.
   */
  resolveTeamAvatarUrl(driveUri: string): Promise<string>
  /** Open the application's own sign-in surface from a catalog's gate. */
  requestSignIn(): void
  /** Dispose environment, IAM, and locale subscriptions. */
  dispose(): void
}

/** Observable host-adapter operations used by focused integration tests. */
export interface MarketsHostRuntime extends MarketsHostAdapter {
  /** Start environment and IAM subscriptions. */
  start(): () => void
  /** Register a listener for adapter changes. */
  subscribe(listener: () => void): () => void
  /** @returns the revision used to remount after an environment switch. */
  getEnvironmentRevision(): number
  /**
   * @returns the signed-in identity key (`tenant:user` for a TENANT login,
   * `tenant:organization:user` for an ORGANIZATION login) used to remount the
   * surface after an account or scope switch.
   */
  getIdentityKey(): string
  /** @returns the current host session for the SDKWork session store. */
  readHostSession(): MarketsHostSessionSnapshot | null
  /** @returns the active SDKWork locale tag. */
  resolveHostLanguage(): string
  /** @returns the render snapshot for the embedded host component. */
  getHostSnapshot(): MarketsHostRenderSnapshot
  /** @returns the cached Skills SDK client bound to shared IAM credentials. */
  getSkillsCatalogClient(): SdkworkSkillsAppClient
  getPluginsMarketplaceHost(): PluginsMarketplaceHost
}

/** Host adapter implementation and SDKWork host prop owner. */
class MarketsHostRuntimeImpl implements MarketsHostRuntime {
  private readonly listeners = new Set<() => void>()
  private environmentRevision = 0
  private cachedSnapshot: MarketsHostRenderSnapshot | undefined
  private offEnvironment: (() => void) | undefined
  private offIam: (() => void) | undefined
  private offLocale: (() => void) | undefined
  private offTheme: (() => void) | undefined
  private disposed = false
  private pluginsClient: SdkworkPluginsAppClient | undefined
  private pluginsMarketplaceClient: MarketplaceAppClient | undefined
  private pluginsClientBaseUrl: string | undefined
  private skillsClient: SdkworkSkillsAppClient | undefined
  private skillsClientBaseUrl: string | undefined
  private driveClient: SdkworkDriveAppClient | undefined
  private driveClientBaseUrl: string | undefined

  readonly hooks: MarketsHostAdapter['hooks'] = {
    hostSnapshot: {
      getSnapshot: () => this.getHostSnapshot(),
      subscribe: listener => this.subscribe(listener),
    },
  }

  readonly skillsCatalog: SkillsCatalogActions = {
    listMarketplace: (...args) => this.getSkillsCatalogClient().skills.marketplace.list(...args),
    listCategories: (...args) => this.getSkillsCatalogClient().skills.skillCategories.list(...args),
    listInstallations: (...args) => this.getSkillsCatalogClient().skills.skillInstallations.list(...args),
    listArtifacts: (...args) => this.getSkillsCatalogClient().skills.skillPackages.artifacts.list(...args),
    createInstallation: (...args) => this.getSkillsCatalogClient().skills.skillPackages.installations.create(...args),
    installArtifact: (skill, artifact) => this.installSkillArtifact(skill, artifact),
    listFeaturedShelves: (...args) => this.getSkillsCatalogClient().skills.featuredShelves.list(...args),
  }

  constructor(private readonly options: ConfigureMarketsHostOptions) {}

  /** Start subscriptions and return the disposer for the plugin effect. */
  start(): () => void {
    this.offEnvironment = this.options.env.subscribe(() => {
      this.environmentRevision += 1
      this.publish()
    })
    this.offIam = this.options.iam.controller.subscribe(() => { this.publish() })
    this.offLocale = this.options.locale.subscribe(() => { this.publish() })
    this.offTheme = this.options.theme.subscribe(() => { this.publish() })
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

  /** @returns `tenant:user` or `tenant:organization:user` of the signed-in host session, or an empty string. */
  getIdentityKey(): string {
    return hostIdentityKey(this.options.iam.controller.getState().session)
  }

  /** @returns the current host session for the SDKWork session store. */
  readHostSession(): MarketsHostSessionSnapshot | null {
    return toMarketsSession(
      this.options.iam.controller.getState().session,
      this.options.env.accessToken(),
    )
  }

  /** @returns the active SDKWork locale tag. */
  resolveHostLanguage(): string {
    return this.options.locale.getSnapshot().active === 'zh' ? 'zh-CN' : 'en-US'
  }

  /** @returns the render snapshot for the embedded host component. */
  getHostSnapshot(): MarketsHostRenderSnapshot {
    const apiBaseUrl = this.options.env.apiBaseUrl().trim()
    const staticAccessToken = this.options.env.accessToken().trim()
    const iamSession = this.options.iam.controller.getState().session
    const session = this.readHostSession()
    const accessToken = iamSession?.accessToken?.trim() ? '' : staticAccessToken
    const locale = this.resolveHostLanguage()
    const colorScheme = this.options.theme.getColorScheme()
    const identityKey = this.getIdentityKey()
    const cached = this.cachedSnapshot
    if (
      cached !== undefined
      && cached.environmentRevision === this.environmentRevision
      && cached.identityKey === identityKey
      && cached.apiBaseUrl === apiBaseUrl
      && cached.accessToken === accessToken
      && cached.locale === locale
      && cached.colorScheme === colorScheme
      && hostSessionsEqual(cached.session, session)
    ) {
      return cached
    }
    this.cachedSnapshot = {
      environmentRevision: this.environmentRevision,
      identityKey,
      apiBaseUrl,
      accessToken,
      locale,
      colorScheme,
      session,
      authenticated: hasUserBearer(iamSession),
    }
    return this.cachedSnapshot
  }

  /** Build or reuse the generated Skills client for this host. */
  getSkillsCatalogClient(): SdkworkSkillsAppClient {
    const baseUrl = this.options.env.apiBaseUrl().trim()
    if (baseUrl === '') throw new Error('ui-sdkwork-markets: SDKWork base URL is not configured')
    if (this.skillsClient === undefined || this.skillsClientBaseUrl !== baseUrl) {
      this.skillsClientBaseUrl = baseUrl
      this.skillsClient = createSkillsAppClient({
        baseUrl,
        authMode: 'dual-token',
        tokenManager: this.options.tokenManager,
        ...CATALOG_TRANSPORT,
      })
    }
    return this.skillsClient
  }

  /** Build or reuse the generated Plugins and Drive clients for this host. */
  getPluginsMarketplaceHost(): PluginsMarketplaceHost {
    const baseUrl = this.options.env.apiBaseUrl().trim()
    const staticAccessToken = this.options.env.accessToken()
    if (baseUrl === '') throw new Error('ui-sdkwork-markets: SDKWork base URL is not configured')
    let marketplaceClient = this.pluginsMarketplaceClient
    if (this.pluginsClient === undefined || this.pluginsClientBaseUrl !== baseUrl) {
      this.pluginsClientBaseUrl = baseUrl
      this.pluginsClient = createPluginsAppClient({
        baseUrl,
        authMode: 'dual-token',
        tokenManager: this.options.tokenManager,
        ...CATALOG_TRANSPORT,
      })
      marketplaceClient = withReadableClientErrors(createMarketplaceClientView(this.pluginsClient))
      this.pluginsMarketplaceClient = marketplaceClient
    }
    const client = this.pluginsClient
    if (marketplaceClient === undefined) {
      marketplaceClient = withReadableClientErrors(createMarketplaceClientView(client))
      this.pluginsMarketplaceClient = marketplaceClient
    }
    const driveClient = this.getDriveClient()
    const canInstall = this.options.iam.controller.getState().session !== null || staticAccessToken.trim() !== ''
    return {
      client: marketplaceClient,
      canInstall,
      install: async (plugin, store) => {
        if (!canInstall) {
          this.requestSignIn()
          return
        }
        const spec = await this.resolveInstallSpec(plugin, client, driveClient)
        const pinned = await pinMarketplaceGitSpec(plugin, spec)
        store.openInstall(pinned)
        await store.runInstall()
        const settled = store.getSnapshot().install
        if (settled?.phase !== 'done') return
        await store.refresh().catch(() => {})
        const catalogInstallation = this.installedCatalogRecord(plugin, store)
        const target = installTargetOf(plugin)
        const packageName = catalogInstallation?.packageName ?? catalogPackageName(plugin) ?? target?.packageName ?? undefined
        const version = catalogInstallation?.installedVersion ?? catalogVersion(plugin) ?? target?.packageVersion ?? undefined
        await this.syncInstallation(client, 'installed', plugin, {
          ...(packageName === undefined ? {} : { packageName }),
          ...(version === undefined ? {} : { version }),
          installSpec: pinned,
        })
      },
      update: async (plugin, installation, store) => {
        if (!canInstall) {
          this.requestSignIn()
          return
        }
        const version = installation.version
        if (version === undefined) throw new MarketInstallError('no-target', 'the catalog declares no version')
        await store.updatePlugin(installation.packageName, version)
        await store.refresh().catch(() => {})
        const catalogInstallation = this.installedCatalogRecord(plugin, store)
        let installSpec: string | undefined
        try {
          installSpec = await this.resolveInstallSpec(plugin, client, driveClient)
        } catch {
          installSpec = undefined
        }
        const installedVersion = catalogInstallation?.installedVersion ?? version
        await this.syncInstallation(client, 'updated', plugin, {
          packageName: installation.packageName,
          ...(installedVersion === undefined ? {} : { version: installedVersion }),
          ...(installSpec === undefined ? {} : { installSpec }),
        })
      },
      remove: async (plugin, installation, store) => {
        if (!canInstall) {
          this.requestSignIn()
          return
        }
        await store.removePlugin(installation.packageName)
        await store.refresh().catch(() => {})
        await this.syncInstallation(client, 'removed', plugin, {
          packageName: installation.packageName,
          ...(installation.installedVersion === undefined ? {} : { version: installation.installedVersion }),
        })
      },
    }
  }

  /** Build or reuse the generated Drive client for signed artifact downloads. */
  private getDriveClient(): SdkworkDriveAppClient {
    const baseUrl = this.options.env.apiBaseUrl().trim()
    if (baseUrl === '') throw new Error('ui-sdkwork-markets: SDKWork base URL is not configured')
    if (this.driveClient === undefined || this.driveClientBaseUrl !== baseUrl) {
      this.driveClientBaseUrl = baseUrl
      this.driveClient = createDriveAppClient({
        baseUrl,
        authMode: 'dual-token',
        tokenManager: this.options.tokenManager,
        ...ARTIFACT_TRANSPORT,
      })
    }
    return this.driveClient
  }

  /**
   * Resolve one expert-team avatar Drive locator to a short-lived download
   * URL through the generated Drive app client, preferring the signed
   * source URL when the deployment issues one.
   * @param driveUri - the canonical `drive://spaces/{space}/nodes/{node}` locator.
   * @returns the image URL the catalog card renders.
   */
  async resolveTeamAvatarUrl(driveUri: string): Promise<string> {
    const nodeId = driveNodeIdOf(driveUri)
    const grant = await this.getDriveClient().drive.nodes.downloadUrls.retrieve(nodeId)
    return grant.signedSourceUrl === '' ? grant.downloadUrl : grant.signedSourceUrl
  }

  /**
   * Materialize one published Skills artifact into this machine's skill root.
   *
   * ZIP-backed sources (an uploaded archive or a Drive file) and Drive folders
   * are fetched through the Host importer, which applies its own size, checksum
   * and package validation. Git descriptors travel to the Host's Git route.
   * @param skill - the marketplace record that owns the artifact.
   * @param artifact - the chosen published artifact.
   * @returns the Host's local import result.
   */
  private async installSkillArtifact(
    skill: SkillRecord,
    artifact: SkillCatalogArtifact,
  ): Promise<SkillhubLocalImport> {
    const metadata = { catalogKey: skillCatalogKey(skill), version: artifact.versionLabel }
    const source = artifact.source
    switch (source.kind) {
      case 'upload': {
        const packageId = skill.packageId.trim() === '' ? artifact.packageId.trim() : skill.packageId.trim()
        const archive = await this.getSkillsCatalogClient().skills.skillArtifactContent.retrieve(
          packageId,
          artifact.id,
          { timeout: ARTIFACT_DOWNLOAD_TIMEOUT_MS },
        )
        const bytes = new Uint8Array(await archive.arrayBuffer())
        const result = await importSkillArchive(bytes, 'skill.zip', {
          ...metadata,
          checksumSha256: source.checksumSha256,
        })
        return result.imported
      }
      case 'drive_file': {
        const nodeId = driveNodeIdOf(source.driveUri)
        const grant = await this.getDriveClient().drive.nodes.downloadUrls.retrieve(nodeId)
        const url = signedArchiveUrl(grant.signedSourceUrl, grant.downloadUrl)
        const result = await importSkillFromUrl(url, 'skill.zip', {
          ...metadata,
          checksumSha256: source.checksumSha256,
        })
        return result.imported
      }
      case 'drive_directory': {
        const nodeId = driveNodeIdOf(source.driveUri)
        const archive = await this.getDriveClient().drive.downloadPackages.create({
          nodeIds: [nodeId],
          packageName: 'sdkwork-skill.zip',
        })
        const url = signedArchiveUrl(archive.signedSourceUrl, archive.downloadUrl)
        const result = await importSkillFromUrl(url, 'skill.zip', metadata)
        return result.imported
      }
      case 'git': {
        const gitRef = source.gitRef == null ? '' : source.gitRef.trim()
        const result = await importSkillGit({
          repositoryUrl: source.repositoryUrl.trim(),
          repositoryPath: source.repositoryPath.trim(),
          ...(gitRef === '' ? {} : { gitRef }),
        }, metadata)
        return result.imported
      }
      default: {
        /* v8 ignore next 2 -- the source union is closed and every member is handled above */
        const unexpected: never = source
        throw new Error(`ui-sdkwork-markets: unsupported skill artifact source ${JSON.stringify(unexpected)}`)
      }
    }
  }

  /** Join the catalog record with the bundle roster of the last Host read. */
  private installedCatalogRecord(
    plugin: PluginRecord,
    store: PluginStore,
  ): MarketplaceInstallation | undefined {
    const state = store.getSnapshot()
    return state.read.status === 'ready'
      ? findInstallation(plugin, state.read.snapshot.bundles)
      : undefined
  }

  /**
   * Persist one confirmed Host mutation with its catalog snapshot. Only called
   * after the Host reported success; a database refusal is reported as
   * {@link MarketSyncError} so it cannot be mistaken for a failed install.
   */
  private async syncInstallation(
    client: SdkworkPluginsAppClient,
    action: 'installed' | 'updated' | 'removed',
    plugin: PluginRecord,
    facts: { packageName?: string; version?: string; installSpec?: string },
  ): Promise<void> {
    const pluginKey = plugin.pluginKey.trim()
    if (pluginKey === '') throw new MarketSyncError('the catalog record has no plugin key')
    try {
      await client.plugins.pluginInstallations.update(
        marketHostId(this.options.iam.controller.getState().session),
        {
          pluginKey,
          action,
          ...(facts.packageName === undefined ? {} : { packageName: facts.packageName }),
          ...(facts.version === undefined ? {} : { version: facts.version }),
          ...(facts.installSpec === undefined ? {} : { installSpec: facts.installSpec }),
        },
      )
    } catch (error) {
      throw new MarketSyncError(marketErrorMessage(error, error instanceof Error ? error.message : String(error)))
    }
  }

  /**
   * Resolve the one target installation uses: the catalog record's own target,
   * or the imported catalog projection for a record from a catalog revision
   * that predates the target.
   *
   * Installation is a local Host action, so the server exposes the target as
   * record data rather than an endpoint this client has to call.
   */
  private async resolveInstallSpec(
    plugin: PluginRecord,
    _client: SdkworkPluginsAppClient,
    driveClient: SdkworkDriveAppClient,
  ): Promise<string> {
    const source = plugin.source
    const target = installTargetOf(plugin)
    let sourceError: unknown
    if (isInstallablePluginSource(source)) {
      try {
        return await pluginsInstallSpec(source, driveClient)
      } catch (error) {
        sourceError = error
      }
    }
    let targetError: unknown
    if (target !== undefined && target.spec.trim() !== '') {
      try {
        return await this.resolveTargetSpec(target, driveClient)
      } catch (error) {
        targetError = error
      }
    }
    if (sourceError !== undefined) throw sourceError
    if (targetError !== undefined) throw targetError
    if (source !== undefined && source !== null) throw new MarketInstallError('unsupported-source')
    const spec = marketplaceInstallSpec(plugin)
    if (spec === undefined) throw new MarketInstallError('no-target')
    return spec
  }

  /** Resolve a saved install target, including a raw Drive locator target. */
  private async resolveTargetSpec(
    target: { readonly kind: string; readonly spec: string },
    driveClient: SdkworkDriveAppClient,
  ): Promise<string> {
    const spec = target.spec.trim()
    if (target.kind !== 'drive') return spec
    if (/^drive\+https?:\/\//i.test(spec)) return spec
    const nodeId = matchDriveNodeId(spec)
    if (nodeId !== undefined) {
      try {
        const grant = await driveClient.drive.nodes.downloadUrls.retrieve(nodeId)
        const url = pluginArchiveUrl(grant.signedSourceUrl, grant.downloadUrl)
        return pluginSourceSpec(parsePluginSource({ kind: 'drive', url, nodeId }))
      } catch (fileError) {
        try {
          const directory = await driveClient.drive.downloadPackages.create({
            nodeIds: [nodeId],
            packageName: 'sdkwork-plugin.zip',
          })
          const url = pluginArchiveUrl(directory.signedSourceUrl, directory.downloadUrl)
          return pluginSourceSpec(parsePluginSource({ kind: 'drive', url, nodeId }))
        } catch {
          throw fileError
        }
      }
    }
    if (/^https?:\/\//i.test(spec)) {
      return pluginSourceSpec(parsePluginSource({ kind: 'drive', url: spec }))
    }
    return spec
  }

  /** @returns the host theme bridge for the embedded market page. */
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

  /**
   * Hand the catalog's sign-in gesture to this application's login entry. The
   * IAM service owns the presentation (modal overlay or full-page account
   * mode) and the methods it offers, so the market never re-implements either.
   */
  requestSignIn(): void {
    // Prefer the modal entry: a gated catalog stays on screen behind the
    // overlay, and a stale session that only holds a refresh token must not
    // short-circuit the gesture.
    const overlay = this.options.iam.openSignInOverlay
    if (typeof overlay === 'function') overlay.call(this.options.iam)
    else this.options.iam.openSignIn()
  }

  /** Dispose subscriptions and prevent later adapter notifications. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.offEnvironment?.()
    this.offIam?.()
    this.offLocale?.()
    this.offTheme?.()
    this.offEnvironment = undefined
    this.offIam = undefined
    this.offLocale = undefined
    this.offTheme = undefined
    this.pluginsClient = undefined
    this.pluginsMarketplaceClient = undefined
    this.pluginsClientBaseUrl = undefined
    this.skillsClient = undefined
    this.skillsClientBaseUrl = undefined
    this.driveClient = undefined
    this.driveClientBaseUrl = undefined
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

/** Read the Drive node id from one canonical `drive://spaces/{space}/nodes/{node}` URI. */
function driveNodeIdOf(driveUri: string): string {
  const parts = /^drive:\/\/spaces\/[^/]+\/nodes\/([^/]+)$/u.exec(driveUri)
  const nodeId = parts?.[1]
  if (nodeId === undefined || nodeId === '') throw new Error('skill artifact Drive source is invalid')
  return nodeId
}

/** Pick the HTTPS archive URL a Drive download grant offers, falling back when one is blank. */
function signedArchiveUrl(signedSourceUrl: unknown, downloadUrl: unknown): string {
  const signed = typeof signedSourceUrl === 'string' ? signedSourceUrl.trim() : ''
  if (signed.startsWith('https://')) return signed
  const fallback = typeof downloadUrl === 'string' ? downloadUrl.trim() : ''
  if (fallback === '') throw new Error('skill artifact Drive download URL is missing')
  return fallback
}

/** Whether one stored plugin artifact source can be materialized directly by the market host. */
export function isInstallablePluginSource(source: PluginArtifactSource | null | undefined): source is PluginArtifactSource {
  return source !== null && source !== undefined
    && (source.kind === 'git' || source.kind === 'drive_file' || source.kind === 'drive_directory')
}

/** Resolve the preferred HTTPS archive URL from one Drive download grant. */
function pluginArchiveUrl(signedSourceUrl: unknown, downloadUrl: unknown): string {
  const signed = typeof signedSourceUrl === 'string' ? signedSourceUrl.trim() : ''
  if (signed.startsWith('https://')) return signed
  const fallback = typeof downloadUrl === 'string' ? downloadUrl.trim() : ''
  if (fallback === '') throw new Error('Plugin artifact download URL is missing')
  return fallback
}

/** Convert the app API artifact descriptor into the Host plugin-manager spec. */
export async function pluginsInstallSpec(source: PluginArtifactSource, driveClient: SdkworkDriveAppClient): Promise<string> {
  switch (source.kind) {
    case 'git':
      return pluginSourceSpec(parsePluginSource({
        kind: 'git',
        url: source.repositoryUrl,
        ...(source.gitRef == null ? {} : { ref: source.gitRef }),
        ...(source.repositoryPath === '.' ? {} : { directory: source.repositoryPath }),
      }))
    case 'drive_file': {
      if (!/^[a-f0-9]{64}$/i.test(source.checksumSha256)) {
        throw new Error('Plugin artifact checksum is invalid')
      }
      const nodeId = pluginDriveNodeId(source.driveUri)
      const grant = await driveClient.drive.nodes.downloadUrls.retrieve(nodeId)
      return pluginSourceSpec(parsePluginSource({
        kind: 'archive',
        url: pluginArchiveUrl(grant.signedSourceUrl, grant.downloadUrl),
        sha256: source.checksumSha256,
      }))
    }
    case 'drive_directory': {
      const nodeId = pluginDriveNodeId(source.driveUri)
      const packageResponse = await driveClient.drive.downloadPackages.create({
        nodeIds: [nodeId],
        packageName: 'sdkwork-plugin.zip',
      })
      return pluginSourceSpec(parsePluginSource({
        kind: 'archive',
        url: pluginArchiveUrl(packageResponse.signedSourceUrl, packageResponse.downloadUrl),
      }))
    }
    case 'upload':
      throw new MarketInstallError('unsupported-source')
    default: {
      /* v8 ignore next 2 -- the source union is closed and every member is handled above */
      const unexpected: never = source
      throw new MarketInstallError('unsupported-source', JSON.stringify(unexpected))
    }
  }
}

function matchDriveNodeId(driveUri: unknown): string | undefined {
  if (typeof driveUri !== 'string') return undefined
  const parts = /^drive:\/\/spaces\/([^/]+)\/nodes\/([^/]+)$/u.exec(driveUri.trim())
  const nodeId = parts?.[2]
  return nodeId === undefined || nodeId === '' ? undefined : nodeId
}

function pluginDriveNodeId(driveUri: unknown): string {
  const nodeId = matchDriveNodeId(driveUri)
  if (nodeId === undefined) throw new Error('Plugin Drive source is invalid')
  return nodeId
}

let activeAdapter: MarketsHostRuntimeImpl | undefined

/** Configure the global SDKWork host adapter for the embedded market pages. */
export function configureMarketsHost(options: ConfigureMarketsHostOptions): MarketsHostAdapter {
  activeAdapter?.dispose()
  const adapter = new MarketsHostRuntimeImpl(options)
  activeAdapter = adapter
  adapter.start()
  return adapter
}

/** Build an unconfigured adapter for focused host-bridge tests. */
export function createMarketsHostRuntime(
  options: ConfigureMarketsHostOptions,
): MarketsHostRuntime {
  return new MarketsHostRuntimeImpl(options)
}

/** Props for the embedded market page renderer. */
export interface MarketsAppProps {
  /** The market page this surface instance renders. */
  page: AppstoreMarketsPage
  /**
   * The page header's search query, forwarded as the embedded catalog's
   * controlled text filter: the header field is the one search, and the
   * storefront page renders no local search input of its own.
   */
  searchQuery?: string
  /** Markets namespace translate seat for the no-data surface. */
  t: TranslateNS<'markets'>
}

/**
 * Render one SDKWork market page through the configured host adapter.
 * With no configured gateway the adapter mounts no SDKWork runtime and the
 * unconfigured status panel keeps the tab panel a complete themed surface.
 * With no credentials the panel states the sign-in requirement and hands the
 * gesture to this application's login entry: the generated app SDK cannot
 * dispatch an app-api call without an application Access-Token, and would
 * surface its own transport error instead of a market.
 * @param props - the market page id, the header query, and the Markets locale seat.
 * @returns the market page element tree.
 */
export function MarketsApp(props: MarketsAppProps): ReactNode {
  const { page, searchQuery, t } = props
  const adapter = activeAdapter
  if (adapter === undefined) {
    throw new Error('ui-sdkwork-markets: SDKWork host runtime is not configured')
  }
  const readSnapshot = (): MarketsHostRenderSnapshot => adapter.getHostSnapshot()
  const snapshot = useSyncExternalStore(
    (listener: () => void) => adapter.subscribe(listener),
    readSnapshot,
    readSnapshot,
  )
  if (snapshot.apiBaseUrl === '') {
    return createElement(MarketsEmptySurface, { t })
  }
  if (!snapshot.authenticated) {
    return createElement(MarketsAuthSurface, {
      t,
      onSignIn: () => { adapter.requestSignIn() },
    })
  }
  return createElement(
    SdkworkHostThemeSurface,
    { theme: adapter.readThemeBridge(), surface: `markets-${page}` },
    createElement(AppstoreMarketsSurface as FC<AppstoreMarketsSurfaceProps>, {
      // Remount on identity changes too: a signed-in token swap must not keep
      // the previous account's catalog, workspace, and drafts on screen.
      key: `${snapshot.environmentRevision}:${snapshot.identityKey}`,
      page,
      ...(searchQuery === undefined ? {} : { searchQuery }),
      apiBaseUrl: snapshot.apiBaseUrl,
      ...(snapshot.accessToken === '' ? {} : { accessToken: snapshot.accessToken }),
      locale: snapshot.locale,
      ...(snapshot.session === null ? { session: null } : { session: snapshot.session }),
      // The embedded surface binds the credential transport the plugin injected,
      // so every SDKWork client in the app uses exactly one TokenManager instance.
      tokenManager: adapter.readTokenManager(),
      resolveHostColorScheme: () => adapter.readThemeBridge().getColorScheme(),
      subscribeHostColorScheme: (listener: (scheme: 'light' | 'dark') => void) => {
        return adapter.readThemeBridge().subscribe(() => { listener(adapter.readThemeBridge().getColorScheme()) })
      },
    }),
  )
}

/** Props for the BirdCoder cloud Skills catalog. */
export interface SkillsCatalogSurfaceProps {
  snapshot: MarketsHostRenderSnapshot
  actions: SkillsCatalogActions
  requestSignIn: () => void
  onClearSearch?: () => void
  onAdded: (name: string) => void
  onAddFailed: (detail?: string) => void
  /** A local skill finished installing. */
  onImported?: (imported: SkillhubLocalImport) => void
  /** Open a fresh conversation on one catalog skill; `false` means preflight rejected it. */
  onTrySkill?: (
    skill: SkillTryTarget,
    identity?: InstalledSkillIdentity,
  ) => boolean | void | Promise<boolean | void>
  /** Send an edit request for an installed skill into a fresh conversation. */
  onEditInstalledSkill?: (item: InstalledSkillItem) => void
  /** Open an installed skill's directory in the file manager. */
  onOpenInstalledFolder?: (item: InstalledSkillItem) => void
  /** The header's import affordance, forwarded as a counter (each tick opens the dialog). */
  importRequest?: number
  /**
   * The installed shelf is open. Its owner keeps the switch because the shelf
   * replaces the whole column: while it is open the owner hides the category
   * row, and the shelf's back control is the only exit.
   */
  installedOpen?: boolean
  /** The shelf's back control: the owner restores the category row. */
  onCloseInstalled?: () => void
  /**
   * The catalog rejected its credential after the gate passed, so it now draws
   * the sign-in face. The owner uses this to restore any chrome it hid.
   */
  onAuthRequired?: () => void
  searchQuery?: string
  /** Publish the installed count the header chip shows. */
  onInstalledCountChange: (count: number) => void
  /** Publish how many skills the reader starred, for the header's favourites entry. */
  onFavoriteCountChange?: (count: number) => void
  /**
   * The favourites page is open. Its owner keeps the switch because the page
   * replaces the whole column while its back control is the only exit.
   */
  favoritesOpen?: boolean
  /** The favourites page's back control: the owner restores the category row. */
  onCloseFavorites?: () => void
  t: TranslateNS<'markets'>
}

/** Render the cloud Skills catalog from its framework-bound host snapshot. */
export function SkillsCatalogSurface({
  snapshot,
  actions,
  requestSignIn,
  onClearSearch,
  onAdded,
  onAddFailed,
  onImported,
  onTrySkill,
  onEditInstalledSkill,
  onOpenInstalledFolder,
  importRequest,
  installedOpen,
  onCloseInstalled,
  onAuthRequired,
  searchQuery,
  onInstalledCountChange,
  onFavoriteCountChange,
  favoritesOpen,
  onCloseFavorites,
  t,
}: SkillsCatalogSurfaceProps): ReactNode {
  // A request can still be rejected after the gate passed — an expired or
  // revoked token — and that failure is a sign-in prompt too, not a catalog.
  const [authRequired, setAuthRequired] = useState(false)
  if (snapshot.apiBaseUrl === '') return createElement(MarketsEmptySurface, { t })
  if (!snapshot.authenticated || authRequired) {
    return createElement(MarketsAuthSurface, { t, onSignIn: requestSignIn })
  }
  return createElement(SkillsCatalogPage, {
    key: `${snapshot.environmentRevision}:${snapshot.identityKey}`,
    actions,
    ...(searchQuery === undefined ? {} : { searchQuery }),
    locale: snapshot.locale,
    t,
    ...(onClearSearch === undefined ? {} : { onClearSearch }),
    ...(onCloseFavorites === undefined ? {} : { onCloseFavorites }),
    ...(favoritesOpen === undefined ? {} : { favoritesOpen }),
    onInstalledCountChange,
    ...(onFavoriteCountChange === undefined ? {} : { onFavoriteCountChange }),
    onAdded,
    onAddFailed,
    ...(onImported === undefined ? {} : { onImported }),
    ...(onTrySkill === undefined ? {} : { onTrySkill }),
    ...(onEditInstalledSkill === undefined ? {} : { onEditInstalledSkill }),
    ...(onOpenInstalledFolder === undefined ? {} : { onOpenInstalledFolder }),
    ...(importRequest === undefined ? {} : { importRequest }),
    ...(installedOpen === undefined ? {} : { installedOpen }),
    ...(onCloseInstalled === undefined ? {} : { onCloseInstalled }),
    onAuthRequired: () => {
      setAuthRequired(true)
      onAuthRequired?.()
    },
  })
}

/** Props for the BirdCoder cloud expert catalog. */
export interface ExpertsCatalogSurfaceProps {
  snapshot: MarketsHostRenderSnapshot
  actions: ExpertsCatalogActions
  requestSignIn: () => void
  onClearSearch?: () => void
  /** Hand one catalog expert to the conversation, enabling it first. */
  onUseExpert: (expert: ExpertRecord) => void
  /** Summon one catalog expert, enabling it and pinning it to the conversation first. */
  onSummonExpert: (expert: ExpertRecord) => void
  /** Assemble one catalog team in a fresh conversation. */
  onUseTeam: (team: ExpertTeamRecord) => void
  /** Resolve a team's Drive avatar locator to an image URL, when the host owns a Drive client. */
  resolveTeamAvatarUrl?: (driveUri: string) => Promise<string>
  searchQuery?: string
  t: TranslateNS<'markets'>
}

/**
 * Render the cloud expert catalog from its framework-bound host snapshot.
 *
 * The Experts tab has one view, so this is the whole tab: no sub-tab decides
 * between a cloud shelf and a local roster, and the sign-in and unconfigured
 * gates are the same ones every other cloud catalog in this page uses.
 */
export function ExpertsCatalogSurface({
  snapshot,
  actions,
  requestSignIn,
  onClearSearch,
  onUseExpert,
  onSummonExpert,
  onUseTeam,
  resolveTeamAvatarUrl,
  searchQuery,
  t,
}: ExpertsCatalogSurfaceProps): ReactNode {
  // Same promotion as the Skills catalog: a request rejected after the gate
  // passed (expired or revoked token) asks for a sign-in, not a failure line.
  const [authRequired, setAuthRequired] = useState(false)
  if (snapshot.apiBaseUrl === '') return createElement(MarketsEmptySurface, { t })
  if (!snapshot.authenticated || authRequired) {
    return createElement(MarketsAuthSurface, { t, onSignIn: requestSignIn })
  }
  return createElement(ExpertsCatalogPage, {
    key: `${snapshot.environmentRevision}:${snapshot.identityKey}`,
    actions,
    ...(searchQuery === undefined ? {} : { searchQuery }),
    locale: snapshot.locale,
    t,
    ...(onClearSearch === undefined ? {} : { onClearSearch }),
    onUseExpert,
    onSummonExpert,
    onUseTeam,
    ...(resolveTeamAvatarUrl === undefined ? {} : { resolveTeamAvatarUrl }),
    onAuthRequired: () => { setAuthRequired(true) },
  })
}

/** Props for the SDKWork Plugins marketplace hosted in the Plugins tab. */
export interface SdkworkPluginsMarketplaceProps {
  t: TranslateNS<'markets'>
  store: PluginStore
  managementAvailable: boolean
  installBusy: boolean
  /** Installed state of one catalog record, joined from the local profile. */
  installationOf: (plugin: PluginRecord) => MarketplaceInstallation | undefined
  /**
   * The catalog query. The page's header row owns the search field, so it owns
   * this text; the catalog renders its categories and cards only.
   */
  searchQuery: string
  /** Hand the next query back to the page. */
  onSearchChange: (value: string) => void
  onManage: () => void
  onAdd: () => void
  onSectionChange: (section: 'plugins' | 'skills' | 'partners') => void
}

/**
 * Render the SDKWork Plugins marketplace with the active BirdCoder credentials,
 * theme and locale. Marketplace artifacts use the Host's existing installer.
 */
export function SdkworkPluginsMarketplace({
  t, store, managementAvailable, installBusy, installationOf, searchQuery, onSearchChange,
  onManage, onAdd, onSectionChange,
}: SdkworkPluginsMarketplaceProps): ReactNode {
  const [installFailure, setInstallFailure] = useState<{ readonly key: MarketsKey; readonly detail?: string } | undefined>()
  const [installingKey, setInstallingKey] = useState<string | undefined>()
  const adapter = activeAdapter
  if (adapter === undefined) {
    throw new Error('ui-sdkwork-markets: SDKWork host runtime is not configured')
  }
  const readSnapshot = (): MarketsHostRenderSnapshot => adapter.getHostSnapshot()
  const snapshot = useSyncExternalStore(
    (listener: () => void) => adapter.subscribe(listener),
    readSnapshot,
    readSnapshot,
  )
  if (snapshot.apiBaseUrl === '') return createElement(MarketsEmptySurface, { t })
  if (!snapshot.authenticated) {
    return createElement(MarketsAuthSurface, { t, onSignIn: () => { adapter.requestSignIn() } })
  }

  const host = adapter.getPluginsMarketplaceHost()
  const canInstall = host.canInstall && managementAvailable && !installBusy
  const translate = t as (key: MarketsKey, params?: Record<string, string>) => string
  const fail = (error: unknown): void => {
    if (error instanceof MarketSyncError) {
      setInstallFailure({ key: 'market.sync.failed', detail: error.message })
      return
    }
    if (error instanceof MarketInstallError) {
      setInstallFailure({
        key: `market.install.problem.${error.problem}` as MarketsKey,
        ...(error.message === error.problem ? {} : { detail: error.message }),
      })
      return
    }
    const detail = marketErrorMessage(error)
    setInstallFailure({
      key: 'install.failed',
      ...(detail === '' ? {} : { detail }),
    })
  }
  const install = (plugin: PluginRecord): void => {
    setInstallFailure(undefined)
    setInstallingKey(plugin.pluginKey)
    void host.install(plugin, store).catch(fail).finally(() => { setInstallingKey(undefined) })
  }
  const update = (plugin: PluginRecord, _installation: MarketplaceInstallationState): void => {
    const installed = installationOf(plugin)
    if (installed === undefined) return
    setInstallFailure(undefined)
    setInstallingKey(plugin.pluginKey)
    void host.update(plugin, installed, store).catch(fail).finally(() => { setInstallingKey(undefined) })
  }
  const remove = (plugin: PluginRecord, _installation: MarketplaceInstallationState): void => {
    const installed = installationOf(plugin)
    if (installed === undefined) return
    setInstallFailure(undefined)
    void host.remove(plugin, installed, store).catch(fail)
  }
  const disabledReason = (plugin: PluginRecord): string | undefined => {
    if (!managementAvailable) return t('market.install.disabled.management')
    if (installBusy) return t('market.install.disabled.busy')
    if (!host.canInstall) return t('market.install.disabled.signIn')
    const hasTarget = installTargetOf(plugin) !== undefined
    const hasSource = isInstallablePluginSource(plugin.source)
    if (!hasTarget && !hasSource && marketplaceInstallSpec(plugin) === undefined) {
      return t(plugin.source !== undefined && plugin.source !== null
        ? 'market.install.disabled.unsupportedSource'
        : 'market.install.disabled.noSource')
    }
    return undefined
  }
  return createElement(
    SdkworkHostThemeSurface,
    { theme: adapter.readThemeBridge(), surface: 'markets-plugins', className: css.pluginMarketplace },
    createElement(
      Fragment,
      null,
      createElement(MarketplacePage, {
        key: `${snapshot.environmentRevision}:${snapshot.identityKey}`,
        appClient: host.client,
        locale: snapshot.locale === 'zh-CN' ? 'zh-CN' : 'en-US',
        showSectionNavigation: false,
        // The host's category row carries the search and the action pair, so the
        // catalog drops its own header and takes the query from above.
        hideToolbar: true,
        searchValue: searchQuery,
        onSearchValueChange: onSearchChange,
        canInstall,
        onManage,
        onAdd,
        onInstall: install,
        onUpdate: update,
        onRemove: remove,
        installationOf,
        installDisabledReason: disabledReason,
        installingKeys: new Set(installingKey === undefined ? [] : [installingKey]),
        onSectionChange,
      }),
      installFailure === undefined ? null : createElement(
        'p',
        { role: 'alert', className: css.marketInstallError },
        installFailure.detail === undefined
          ? translate(installFailure.key)
          : translate(installFailure.key, { detail: installFailure.detail }),
      ),
    ),
  )
}
/* jscpd:ignore-end */
