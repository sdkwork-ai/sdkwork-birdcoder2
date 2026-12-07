/**
 * BirdCoder host adapter for the SDKWork deploy publishing capability.
 *
 * Constructs the generated deploy/drive clients from the shared ui-sdkwork-env
 * and ui-sdkwork-iam services. The clients bind a PRIVATE token manager that
 * this adapter re-derives from the IAM session and the env access token on
 * every read — deliberately not the browser-global instance, which other
 * SDKWork surfaces have historically cleared under it (an embed's signed-out
 * hydration); a private manager keeps publish and scaffold flows immune to
 * whatever any other surface does to the shared one.
 */
import {
  createClient as createDeployClient,
  type SdkworkDeployAppClient,
} from '@sdkwork/deployments-app-sdk'
import {
  createClient as createDriveClient,
  type SdkworkDriveAppClient,
} from '@sdkwork/drive-app-sdk'
import { createTokenManager, type AuthTokenManager } from '@sdkwork/sdk-common'
import {
  DEPLOY_APP_CONFIG_FILE,
  parseDeployLink,
  resolveDeployProfileId,
  type DeployAppConfigLink,
} from './deployAppConfig.ts'
import { composeAppManifest, type AppManifestIdentity } from './appManifestCompose.ts'
import { readProjectAppState, type ProjectAppState } from './projectApp.ts'

/**
 * Merge this host's IAM session credentials with the deployment access token.
 *
 * The session wins for Access-Token; the env token fills it while signed out, which is
 * the credential the generated clients send as `Access-Token`. Kept beside the host
 * because the transport it feeds is this package's own manager: reaching into another
 * feature package for the same helper is what the client-bundle purity gate rejects.
 * @param session - current IAM session, or null when signed out.
 * @param staticAccessToken - the deployment's configured access token.
 * @returns only the credentials that are present.
 */
function mergeSessionTokens(
  session: DeployHostIamSession | null | undefined,
  staticAccessToken: string,
): { accessToken?: string; authToken?: string; refreshToken?: string } {
  const staticToken = staticAccessToken.trim()
  const iamAccessToken = session?.accessToken?.trim()
  const authToken = session?.authToken?.trim()
  const refreshToken = session?.refreshToken?.trim()
  const accessToken = iamAccessToken || staticToken
  const tokens: { accessToken?: string; authToken?: string; refreshToken?: string } = {}
  if (accessToken) tokens.accessToken = accessToken
  if (authToken) tokens.authToken = authToken
  if (refreshToken) tokens.refreshToken = refreshToken
  return tokens
}

/** IAM session shape consumed when syncing tokens. */
export interface DeployHostIamSession {
  authToken?: string
  accessToken?: string
  refreshToken?: string
  sessionId?: string
  user?: { id: string; displayName?: string; avatarUrl?: string; email?: string }
  context?: {
    tenantId: string
    userId: string
    organizationId?: string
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
  updatedAt?: string
}

/** Minimal IAM controller state consumed by the adapter. */
export interface DeployHostIam {
  controller: {
    getState(): { session: DeployHostIamSession | null }
    subscribe(listener: () => void): () => void
  }
  /** Raise the shared sign-in surface; optional so adapter doubles stay minimal. */
  startSignIn?(): void
}

/** Minimal environment service consumed by the adapter. */
export interface DeployHostEnvironment {
  /** @returns the active API gateway origin. */
  apiBaseUrl(): string
  /** @returns the configured static access token, if any. */
  accessToken(): string
  /**
   * @returns the active lifecycle tier (`development` | `testing` |
   * `production`), which keys the canonical deployment profile a linkage is
   * recorded under. Absent reads as `development`.
   */
  environment?(): string
  /** Observe profile or active-environment changes. */
  subscribe(listener: () => void): () => void
}

/** One directory row as served by the workspace listing port. */
export interface DeployWorkspaceListing {
  path: string
  entries: readonly { name: string; path: string; hidden: boolean }[]
}

/**
 * Host workspace port (structural minimum, declared locally to avoid a
 * compile-time dependency on the client runtime): directory browsing over the
 * host bridge plus the session's current working directory.
 */
export interface DeployHostWorkspace {
  pickDirectory(): Promise<string | null | undefined>
  listDirectory(path?: string): Promise<DeployWorkspaceListing>
  currentDirectory(): string | undefined
  /**
   * Read a small governed text file (agent.app.config.json-sized) through
   * the host directory bridge. Optional: absent keeps appId persistence off.
   */
  readTextFile?(path: string, signal?: AbortSignal): Promise<string>
  /**
   * Write a small governed text file, replacing previous content. Optional.
   * @returns the written absolute path.
   */
  writeTextFile?(path: string, content: string): Promise<string>
  /**
   * Write one bounded scaffold file under a caller-picked directory
   * (confinement-checked on the host; parents created). Optional: absent
   * keeps use-scaffold installs off while publish stays available.
   */
  writeScaffoldFile?(request: {
    targetDirectory: string
    relativePath: string
    contentBase64: string
  }): Promise<{ absolutePath: string; bytes: number }>
  /**
   * List the packaging-eligible files under one app directory (bounded,
   * symlink-free). Optional: absent keeps publishing from a project folder
   * off while the browser archive picker stays available.
   */
  listScaffoldFiles?(directory: string): Promise<{
    files: readonly { readonly path: string; readonly size: number }[]
    truncated: boolean
  }>
  /**
   * Read one bounded batch of app files (base64 on the wire). Optional:
   * paired with {@link listScaffoldFiles}.
   */
  readScaffoldFiles?(directory: string, paths: readonly string[]): Promise<readonly {
    readonly path: string
    readonly contentBase64: string
    readonly bytes: number
  }[]>
  /** Create one child directory under an existing parent; optional. */
  createDirectory?(parent: string, name: string): Promise<string>
}

/** Project detection snapshot handed to the create-deploy-app dialog. */
export interface DeployDirectoryInspection {
  rootPath: string
  childDirectories: string[]
  appsChildDirectories: string[]
  surfaceChildDirectories: Record<string, string[]>
}

/** Request to run one package-manager build in an absolute directory. */
export interface DeployHostBuildStartRequest {
  cwd: string
  script?: string
}

/** Acknowledged build spawn. */
export interface DeployHostBuildStartValue {
  buildId: string
  command: string
  cwd: string
}

/** One streamed build frame (wire mirror, dialog-facing shape). */
export type DeployHostBuildFrame =
  | { type: 'started'; buildId: string; command: string; cwd: string }
  | { type: 'output'; buildId: string; stream: 'stdout' | 'stderr'; text: string }
  | {
    type: 'exit'
    buildId: string
    outcome: 'succeeded' | 'failed' | 'cancelled'
    exitCode: number | null
    signal: string | null
    durationMs: number
  }

/**
 * Host build port (structural minimum over the generated sdkworkAppBuild
 * Remote): one-click packaging for the publish dialog when the build output
 * is missing. Optional — absent keeps the button hidden instead of breaking
 * the dialog on hosts without the sdkwork-app-build plugin.
 */
export interface DeployHostBuild {
  start(request: DeployHostBuildStartRequest): Promise<DeployHostBuildStartValue>
  /** Consume one build's frames until the exit frame; resolves when it ends. */
  follow(
    buildId: string,
    onFrame: (frame: DeployHostBuildFrame) => void,
    signal: AbortSignal,
  ): Promise<void>
  cancel(buildId: string): Promise<void>
}

/** Adapter options. */
export interface DeployHostOptions {
  env: DeployHostEnvironment
  iam: DeployHostIam
  workspace?: DeployHostWorkspace
  build?: DeployHostBuild
}

/** Constructed clients handed to the shared dialog. */
export interface DeployHostClients {
  deployClient: SdkworkDeployAppClient
  driveClient: SdkworkDriveAppClient
}

let activeHost: DeployHost | undefined

/** Resolve the active adapter (for tests / diagnostics). */
export function readActiveDeployHost(): DeployHost | undefined {
  return activeHost
}

/**
 * Host adapter: keeps the clients fresh across environment and IAM changes and
 * syncs the global token manager before every read.
 */
export class DeployHost {
  private readonly options: DeployHostOptions
  private readonly tokenManager: AuthTokenManager
  private deployClient: SdkworkDeployAppClient | undefined
  private driveClient: SdkworkDriveAppClient | undefined
  private clientBaseUrl: string | undefined
  private offEnvironment: (() => void) | undefined
  private offIam: (() => void) | undefined
  private readonly listeners = new Set<() => void>()
  private disposed = false

  constructor(options: DeployHostOptions) {
    this.options = options
    this.tokenManager = createTokenManager()
  }

  /** Register as the process-wide active adapter, disposing any predecessor. */
  static adopt(host: DeployHost): void {
    if (activeHost !== undefined && activeHost !== host) activeHost.dispose()
    activeHost = host
  }

  /** Start observing host changes; publish() on every transition. */
  mount(): void {
    this.offEnvironment = this.options.env.subscribe(() =>{  this.publish() })
    this.offIam = this.options.iam.controller.subscribe(() =>{  this.publish() })
    DeployHost.adopt(this)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.offEnvironment?.()
    this.offIam?.()
    this.listeners.clear()
    if (activeHost === this) activeHost = undefined
  }

  /** Subscribe to client identity changes (environment switches). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Publish a change that originates outside this adapter — currently the
   * sessions list, whose current row decides the workspace cwd the flows and
   * the app library read. Open surfaces re-read the cwd on this notification
   * and rescan when it moved.
   */
  notifyChange(): void {
    this.publish()
  }

  /** Build or reuse the generated deploy + drive clients. */
  readClients(): DeployHostClients {
    const baseUrl = this.readBaseUrl()
    this.syncTokens()
    if (
      this.deployClient === undefined
      || this.driveClient === undefined
      || this.clientBaseUrl !== baseUrl
    ) {
      this.clientBaseUrl = baseUrl
      const common = {
        authMode: 'dual-token' as const,
        platform: 'pc' as const,
        baseUrl,
        tokenManager: this.tokenManager,
      }
      this.deployClient = createDeployClient(common)
      this.driveClient = createDriveClient(common)
    }
    return { deployClient: this.deployClient, driveClient: this.driveClient }
  }

  /** Host directory-picker port: workspace bridge first, then the browser's File System Access API, else the manual path. */
  async pickDirectory(current: string | undefined): Promise<string | undefined> {
    const workspace = this.options.workspace
    if (workspace?.pickDirectory !== undefined) {
      try {
        const picked = await workspace.pickDirectory()
        return picked ?? current
      } catch {
        return current
      }
    }
    // globalThis (not window): the guard must also hold in non-DOM lanes.
    const picker = (globalThis as typeof globalThis & {
      showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<{ name: string } | null>
    }).showDirectoryPicker
    if (picker === undefined) return current
    try {
      const handle = await picker({ id: 'sdkwork-deploy-source-directory', mode: 'read' })
      return handle?.name ? handle.name : current
    } catch {
      // User cancelled (AbortError) — keep the current value.
      return current
    }
  }

  /** The session's current working directory, or undefined without the port. */
  readDefaultDirectory(): string | undefined {
    return this.options.workspace?.currentDirectory()
  }

  /**
   * The host build port for the dialog's one-click packaging, or undefined
   * when the host composition has no sdkwork-app-build plugin.
   */
  readBuildPort(): DeployHostBuild | undefined {
    return this.options.build
  }

  /**
   * List one directory through the workspace bridge. Degrades to undefined
   * without the port or on any failure; a failed listing also reads as "not a
   * directory" for the app library's bounded walk.
   */
  async listDirectory(path: string): Promise<DeployWorkspaceListing | undefined> {
    const list = this.options.workspace?.listDirectory
    if (list === undefined) return undefined
    try {
      return await list(path)
    } catch {
      return undefined
    }
  }

  /**
   * Detect the SDKWork project shape under a directory: the full child set,
   * the `apps/` child set, and each app's own children (third listing level —
   * backs the dialog's build-output detection). Any listing failure degrades
   * to undefined; the dialog falls back to manual entry.
   */
  async inspectDirectory(path: string): Promise<DeployDirectoryInspection | undefined> {
    const workspace = this.options.workspace
    if (workspace?.listDirectory === undefined) return undefined
    const root = path.replace(/[/\\]+$/u, '')
    try {
      const rootListing = await workspace.listDirectory(root)
      const appsListing = await workspace.listDirectory(joinWorkspaceChild(root, 'apps'))
      if (rootListing === undefined || appsListing === undefined) return undefined
      const childDirectories = listingNames(rootListing)
      const appsChildDirectories = listingNames(appsListing)
      const surfaceChildDirectories: Record<string, string[]> = {}
      for (const name of appsChildDirectories) {
        const listing = await workspace.listDirectory(joinWorkspaceChild(joinWorkspaceChild(root, 'apps'), name))
        surfaceChildDirectories[name] = listing === undefined ? [] : listingNames(listing)
      }
      return { rootPath: root, childDirectories, appsChildDirectories, surfaceChildDirectories }
    } catch {
      return undefined
    }
  }

  /** Project the current IAM session user for the dialog identity chip. */
  readCurrentUser(): {
    id: string
    displayName: string
    avatarUrl?: string
    email?: string
  } | undefined {
    const user = this.options.iam.controller.getState().session?.user
    if (user === null || user === undefined) return undefined
    return {
      id: user.id,
      displayName: user.displayName ?? user.id,
      ...(user.avatarUrl === undefined || user.avatarUrl.trim() === '' ? {} : { avatarUrl: user.avatarUrl.trim() }),
      ...(user.email === undefined || user.email.trim() === '' ? {} : { email: user.email.trim() }),
    }
  }

  /**
   * Raise the shared sign-in surface for a rejected session.
   * The IAM controller owns the surface, so an adapter without one is a no-op
   * rather than a second login entry.
   */
  startSignIn(): void {
    this.options.iam.startSignIn?.()
  }

  /**
   * List one app root's packaging files through the host scaffold bridge.
   * Degrades to undefined without the bridge or on any failure; the caller
   * falls back to a browser-picked archive instead of publishing a guess.
   */
  async listScaffoldFiles(directory: string): Promise<{
    files: readonly { readonly path: string; readonly size: number }[]
    truncated: boolean
  } | undefined> {
    const workspace = this.options.workspace
    if (workspace?.listScaffoldFiles === undefined) return undefined
    try {
      return await workspace.listScaffoldFiles(directory)
    } catch {
      return undefined
    }
  }

  /**
   * Read one bounded batch of app files through the host scaffold bridge.
   * Degrades to undefined without the bridge or on any failure.
   */
  async readScaffoldFiles(directory: string, paths: readonly string[]): Promise<readonly {
    readonly path: string
    readonly contentBase64: string
    readonly bytes: number
  }[] | undefined> {
    const workspace = this.options.workspace
    if (workspace?.readScaffoldFiles === undefined) return undefined
    try {
      return await workspace.readScaffoldFiles(directory, paths)
    } catch {
      return undefined
    }
  }

  /**
   * Create one child directory under an existing parent.
   * @returns the created path, or undefined without the port or on failure
   *   (an already-existing child also reads as undefined).
   */
  async createDirectory(parent: string, name: string): Promise<string | undefined> {
    const workspace = this.options.workspace
    if (workspace?.createDirectory === undefined) return undefined
    try {
      return await workspace.createDirectory(parent, name)
    } catch {
      return undefined
    }
  }

  /**
   * Read a governed text file through the workspace bridge. Degrades to
   * undefined without the port or on any failure — never interrupts the
   * dialog flow.
   */
  async readTextFile(path: string, signal?: AbortSignal): Promise<string | undefined> {
    const read = this.options.workspace?.readTextFile
    if (read === undefined) return undefined
    try {
      return await read(path, signal)
    } catch {
      return undefined
    }
  }

  /**
   * Write a governed text file through the workspace bridge, replacing any
   * previous content. Degrades to false without the port or on any failure.
   */
  async writeTextFile(path: string, content: string): Promise<boolean> {
    const write = this.options.workspace?.writeTextFile
    if (write === undefined) return false
    try {
      await write(path, content)
      return true
    } catch {
      return false
    }
  }

  /**
   * Write one bounded scaffold file under a caller-picked directory through
   * the host install bridge.
   * @throws when the bridge is absent or the host refuses the write; the
   *   installer surfaces that failure to the caller.
   */
  async writeScaffoldFile(request: {
    targetDirectory: string
    relativePath: string
    contentBase64: string
  }): Promise<{ absolutePath: string; bytes: number }> {
    const write = this.options.workspace?.writeScaffoldFile
    if (write === undefined) {
      throw new Error('scaffold install is unavailable: the host composition has no scaffold-install bridge')
    }
    return write(request)
  }

  /**
   * Read a project's app-registration state: whether its
   * `agent.app.config.json` exists, what identity it declares, and which
   * deploy_app it already records.
   * @param directory - the project directory to read; omitted reads the
   *   session's current working directory (the header flow's target).
   * @returns the state; a missing port, directory, or file reads as an
   *   unlinked project with no identity — never an error.
   */
  async readProjectApp(directory?: string): Promise<ProjectAppState> {
    const cwd = directory ?? this.readDefaultDirectory()
    if (cwd === undefined || cwd.trim() === '') return { hasManifest: false }
    const raw = await this.readTextFile(joinWorkspaceChild(cwd, DEPLOY_APP_CONFIG_FILE))
    return readProjectAppState(raw, { directory: cwd, profileId: this.readDeployProfileId(raw) })
  }

  /**
   * Read the deploy linkage recorded in a project's `agent.app.config.json`
   * (`metadata.publishing.appIdByTarget`, tolerating the legacy `deploy`
   * section and `backend.appId` uuid).
   * @param directory - the project directory to read; omitted reads the
   *   session's current working directory (the header flows' target).
   * Degrades to undefined without the workspace port, without a directory, or
   * on any read/parse failure — never interrupts a flow.
   */
  async readDeployLink(directory?: string): Promise<DeployAppConfigLink | undefined> {
    const cwd = directory ?? this.readDefaultDirectory()
    if (cwd === undefined || cwd.trim() === '') return undefined
    const raw = await this.readTextFile(joinWorkspaceChild(cwd, DEPLOY_APP_CONFIG_FILE))
    return parseDeployLink(raw, this.readDeployProfileId(raw))
  }

  /**
   * Merge a linkage patch into a project's `agent.app.config.json` under the
   * project's canonical deployment profile. Without an existing manifest the
   * write composes the complete manifest skeleton the creation identity fills
   * (identity, per-type runtime, publish, media, the initial release entry)
   * instead of a linkage-only stub (APP_MANIFEST_SPEC §4.1); an existing
   * manifest keeps every section it carries.
   * @param patch - the linkage fields to record.
   * @param directory - the project directory to write; omitted writes the
   *   session's current working directory (the header flows' target).
   * @param identity - what the created app contributes to a composed manifest;
   *   omitted (or an existing manifest) reduces to the linkage merge.
   * Degrades to false without the workspace port, without a directory, or on
   * any write failure.
   */
  async writeDeployLink(
    patch: Partial<DeployAppConfigLink>,
    directory?: string,
    identity?: AppManifestIdentity,
  ): Promise<boolean> {
    const cwd = directory ?? this.readDefaultDirectory()
    if (cwd === undefined || cwd.trim() === '') return false
    const path = joinWorkspaceChild(cwd, DEPLOY_APP_CONFIG_FILE)
    const raw = await this.readTextFile(path)
    return this.writeTextFile(path, composeAppManifest(raw, patch, identity, {
      profileId: this.readDeployProfileId(raw),
    }))
  }

  /**
   * Resolve the canonical deployment profile id a manifest's linkage is
   * recorded under: the manifest's default deployment mode plus the active
   * lifecycle tier.
   * @param raw - raw manifest text.
   * @returns `<standalone|cloud>.<environment>`.
   */
  readDeployProfileId(raw: string | undefined): string {
    return resolveDeployProfileId(raw, this.options.env.environment?.())
  }

  private readBaseUrl(): string {
    const baseUrl = this.options.env.apiBaseUrl().trim()
    if (baseUrl === '') throw new Error('ui-sdkwork-deploy: SDKWork base URL is not configured')
    return baseUrl
  }

  private syncTokens(): void {
    // The merge this host performs is local to its own manager, so it stays here
    // rather than reaching into another feature package for the helper: the
    // client-bundle purity gate rejects a cross-plugin value import.
    const tokens = mergeSessionTokens(
      this.options.iam.controller.getState().session,
      this.options.env.accessToken(),
    )
    if (tokens.accessToken !== undefined || tokens.authToken !== undefined || tokens.refreshToken !== undefined) {
      this.tokenManager.setTokens(tokens)
    } else {
      this.tokenManager.clearTokens()
    }
  }

  private publish(): void {
    if (this.disposed) return
    for (const listener of this.listeners) listener()
  }
}

/** Entry names of a listing, hidden rows included (detection needs them). */
function listingNames(listing: DeployWorkspaceListing): string[] {
  return listing.entries.map(entry => entry.name)
}

/** Join one child segment onto a directory path (both separators tolerated). */
function joinWorkspaceChild(parent: string, child: string): string {
  return parent.endsWith('/') || parent.endsWith('\\') ? `${parent}${child}` : `${parent}/${child}`
}

/** Convenience: mount a host from the shared services and read the clients. */
export function createDeployHost(options: DeployHostOptions): DeployHost {
  const host = new DeployHost(options)
  host.mount()
  return host
}
