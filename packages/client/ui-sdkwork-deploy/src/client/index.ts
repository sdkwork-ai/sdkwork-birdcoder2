/**
 * SDKWork deploy publishing plugin, browser half: registers the state-aware
 * publish entry into the session-header utilities seat (the header's right
 * cluster, just left of the Session-log ellipsis icon) and provides the
 * `deployPublish` service the workspace/session row menus open.
 *
 * One flow serves both surfaces: {@link DeployProjectAppFlow} reads the
 * project's `agent.app.config.json`, publishes the app it already records,
 * or creates the app from the manifest first (record + platform target +
 * canonical linkage) and continues into publish. The host adapter constructs
 * the generated deploy/drive clients from the shared ui-sdkwork-env gateway
 * origin and the shared SDKWork token manager (`ctx.sdkworkTokenManager`), so
 * the dialogs stay host-agnostic and reusable.
 *
 * The settings menu's "我的应用" row opens {@link DeployedAppsDialog}
 * through the `settings.myDeployments` seat: the caller's own `deploy_app`
 * rows and app-scaffold listings, each narrowed by its own facet. Both tabs
 * read the same clients and are read-only; publishing stays on the header and
 * row-menu flows.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
// Type-only: pulls the settings slot declarations (settings.myDeployments).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
import { DeployPublishAction } from './DeployPublishAction.tsx'
import { DeployedAppsDialog, type DeployedAppsDialogInjected } from './DeployedAppsDialog.tsx'
/* Host stylesheet for the AppOperationsDialogs the publish flow mounts: those
   components render the delivery-ledger class vocabulary unstyled and expect
   the host to style it. */
import './deployDialogHost.css'
import type { SdkworkDeploySite } from '@deepseek-ai/dsh-tool-sdkwork-deploy/types'
import type { DeployLocaleFace, DeployPublishThemePort } from './deployPorts.ts'
import { DeployPublishEntry, type DeployPublishEntryProps } from './DeployPublishEntry.tsx'
import { DeploySiteCard, type DeploySiteCardInjected } from './DeploySiteCard.tsx'
import { DeploySitePanel, type DeploySiteInjected } from './DeploySitePanel.tsx'
import { createAppFromConversation, publishFromConversation } from './deployConversation.ts'
import { DEPLOY_SITE_ID, DEPLOY_SITE_KIND, deploySiteDefinition, loadDeploySiteDashboard } from './deploySite.ts'
import { PublishScaffoldFlow, type PublishScaffoldFlowProps } from './PublishScaffoldFlow.tsx'
import { InstallScaffoldFlow, type InstallScaffoldFlowProps } from './InstallScaffoldFlow.tsx'
import { createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  DeployHost,
  type DeployHostBuild,
  type DeployHostEnvironment,
  type DeployHostIam,
  type DeployHostWorkspace,
  type DeployWorkspaceListing,
} from './deployHost.ts'
import {
  installScaffoldVersion,
  type ScaffoldInstallOutcome,
  type ScaffoldInstallProgress,
} from './installScaffold.ts'
import { en, NS, zh, type DeployKey } from './locales.ts'

export type { DeployPublishActionProps } from './DeployPublishAction.tsx'
export type { DeployPublishDialogProps } from './DeployPublishDialog.tsx'
export { DeployPublishDialog } from './DeployPublishDialog.tsx'
export type { DeployAppLibraryDialogProps } from './DeployAppLibraryDialog.tsx'
export { DeployAppLibraryDialog } from './DeployAppLibraryDialog.tsx'
export type { AppLibraryEntry, AppLibraryScanPort } from './appLibrary.ts'
export { discoverAppLibrary } from './appLibrary.ts'
export type { DeployAppSourceDialogProps } from './DeployAppSourceDialog.tsx'
export { DeployAppSourceDialog } from './DeployAppSourceDialog.tsx'
export type { DeployLocaleFace, DeployPublishThemePort } from './deployPorts.ts'
export type { PublishScaffoldFlowProps } from './PublishScaffoldFlow.tsx'
export type { InstallScaffoldFlowProps } from './InstallScaffoldFlow.tsx'
export type {
  InstallScaffoldVersionDeps,
  ScaffoldInstallOutcome,
  ScaffoldInstallProgress,
} from './installScaffold.ts'
export type {
  DeployDirectoryInspection,
  DeployHost,
  DeployHostBuild,
  DeployHostBuildFrame,
  DeployHostClients,
  DeployHostEnvironment,
  DeployHostIam,
  DeployHostIamSession,
  DeployHostWorkspace,
  DeployWorkspaceListing,
} from './deployHost.ts'
export type { DeployKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** SDKWork publish plugin copy. */
    deploy: DeployKey
  }
}

/**
 * The publish-project service this plugin provides for sibling surfaces (the
 * workspace/session row menus) to run the shared project publish flow and the
 * shared publish-as-scaffold flow with a default source directory. Exposes the
 * host adapter plus the reactive theme/locale ports the dialogs consume;
 * `open`/`openPublishScaffold`/`openInstallScaffold` mount into the body so
 * callers stay decoupled from the @sdkwork component tree. Publish and install
 * are separate surfaces with separate state.
 */
export interface DeployPublishService {
  /** Host adapter producing the deploy/drive clients and build/workspace ports. */
  host: DeployHost
  /** Reactive theme port for the shared dialog surface. */
  theme: DeployPublishThemePort
  /** Reactive locale face driving the dialog's locale mapping. */
  locale: DeployLocaleFace
  /**
   * Open the project publish flow: resolve the manifest's linked app and open
   * the publish dialog, or run the manifest-filled create step first and then
   * publish. A project that already records an app never offers creation.
   * @param options - `{ defaultDirectory }` names the project to read and
   *   write; omit for the session cwd.
   */
  open(options?: { defaultDirectory?: string | undefined }): void
  /**
   * Open the publish-as-scaffold dialog for one project directory.
   * @param options - `{ defaultDirectory }` names the project whose `apps/`
   *   tree is read; omit for the session cwd.
   */
  openPublishScaffold(options?: { defaultDirectory?: string | undefined }): void
  /**
   * Open the install-from-scaffold dialog for one project directory.
   * @param options - `{ defaultDirectory }` names the project whose `apps/`
   *   tree receives the default install; omit for the session cwd.
   */
  openInstallScaffold(options?: { defaultDirectory?: string | undefined }): void
  /**
   * Install one published scaffold's latest artifact version into a picked
   * directory: download through the Drive content API, screen, and write the
   * planned files through the host install bridge.
   * @param options - the scaffold id, the picked target directory, and an
   *   optional progress reporter (download percent, then per-file writes).
   * @returns the install facts for the caller's acknowledgement copy.
   * @throws when the host lacks the install bridge, the scaffold has no
   *   artifact version, or a download/write step fails.
   */
  installScaffold(options: {
    templateId: string
    targetDirectory: string
    reportProgress?: ((progress: ScaffoldInstallProgress) => void) | undefined
  }): Promise<ScaffoldInstallOutcome>
  /** Close the publish-project dialog if it is open. */
  close(): void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** SDKWork publish-project service; absent when this plugin is not loaded. */
    deployPublish: DeployPublishService
  }
}

/**
 * Build the reactive theme/locale ports shared by the header action and the
 * publish service. Closure-wrapped on purpose: useSyncExternalStore invokes
 * both members unbound, so a bare method extraction would crash the render.
 */
function deployPublishThemePort(ctx: ClientContext, themeRuntime: ThemeRuntime): DeployPublishThemePort {
  return {
    getColorScheme: () => themeRuntime.getTheme().active.colorScheme,
    subscribe: listener => ctx.on('theme/change', listener),
  }
}
function deployPublishLocalePort(ctx: ClientContext): DeployLocaleFace {
  return {
    getSnapshot: () => ctx.locale.getSnapshot(),
    subscribe: listener => ctx.locale.subscribe(listener),
  }
}

/**
 * Minimal sessions service face the workspace port reads the cwd from.
 * Structural slice of `SessionListState` (dsh-client-runtime): `current` is a
 * SESSION ID — the cwd lives on the row under `byId` — so reading
 * `current.cwd` off the raw snapshot is always undefined (the historical
 * "source directory is empty" regression).
 */
interface DeployHostSessions {
  list: {
    getSnapshot(): {
      byId: Readonly<Record<string, { cwd?: string; updatedAt?: number } | undefined>>
      current: string | undefined
    }
    subscribe(listener: () => void): () => void
  }
}

/** Structural slice of the sessions list snapshot the cwd resolver consumes. */
export interface DeploySessionsSnapshot {
  byId: Readonly<Record<string, { cwd?: string; updatedAt?: number } | undefined>>
  current: string | undefined
}

/**
 * Resolve the publish dialog's default source directory from the sessions
 * snapshot: the CURRENT session's workspace cwd first ("当前选中的项目"),
 * falling back to the most recently updated cwd-carrying row for the
 * just-booted app where nothing is selected yet. Empty/blank cwd values are
 * skipped in both paths; without any candidate the dialog stays empty.
 * @param snapshot - sessions list snapshot (structural minimum accepted).
 * @returns the resolved workspace cwd, or undefined without a usable row.
 */
export function sessionCwdOf(
  snapshot: DeploySessionsSnapshot | undefined,
): string | undefined {
  const currentId = snapshot?.current
  const fromCurrent = currentId === undefined ? undefined : snapshot?.byId[currentId]?.cwd
  if (fromCurrent !== undefined && fromCurrent.trim() !== '') return fromCurrent
  let latest: { cwd: string; updatedAt: number } | undefined
  for (const row of Object.values(snapshot?.byId ?? {})) {
    const cwd = row?.cwd
    if (cwd === undefined || cwd.trim() === '') continue
    const updatedAt = row?.updatedAt ?? 0
    if (latest === undefined || updatedAt > latest.updatedAt) latest = { cwd, updatedAt }
  }
  return latest?.cwd
}

/** Minimal uiWorkspace face the workspace port delegates browsing to. */
interface DeployHostUiWorkspace {
  pickDirectory(): Promise<string | null | undefined>
  listDirectory(path?: string): Promise<DeployWorkspaceListing>
  createDirectory?(path: string, name: string): Promise<string>
  readTextFile(path: string, signal?: AbortSignal): Promise<string>
  writeTextFile(path: string, content: string): Promise<string>
}

/** Required services for locale registration, the workspace port, and the header-slot contribution. */
export const inject = ['slots', 'locale', 'env', 'iam', 'theme', 'sessions', 'uiWorkspace', 'remote', 'remote.sdkworkAppBuild', 'remote.sdkworkScaffoldInstall', 'sidebarRightTabs', 'sidebarRight', 'sdkworkTokenManager']

/**
 * Client plugin body: register the dictionaries, the host adapter, and the
 * session-header publish action.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-deploy: dictionaries')

  const themeRuntime = ctx.get('theme') as ThemeRuntime
  const env = ctx.get('env') as DeployHostEnvironment
  const iam = ctx.get('iam') as DeployHostIam
  const uiWorkspace = ctx.get('uiWorkspace') as DeployHostUiWorkspace | undefined
  const sessions = ctx.get('sessions') as DeployHostSessions | undefined
  // The install namespace is optional at runtime: a composition whose bundle
  // predates the scaffold-install rows mounts these menus without it, and the
  // install port then stays absent while publish keeps working.
  const scaffoldInstallRemote = (ctx.remote).sdkworkScaffoldInstall
  const workspace: DeployHostWorkspace | undefined =
    uiWorkspace === undefined
      ? undefined
      : {
        pickDirectory: () => uiWorkspace.pickDirectory(),
        listDirectory: path => uiWorkspace.listDirectory(path),
        currentDirectory: () => sessionCwdOf(sessions?.list.getSnapshot()),
        ...(typeof uiWorkspace.createDirectory === 'function'
          ? {
            createDirectory: async (parent: string, name: string): Promise<string> => {
              if (uiWorkspace.createDirectory === undefined) {
                throw new Error('ui-workspace: createDirectory is unavailable')
              }
              return uiWorkspace.createDirectory(parent, name)
            },
          }
          : {}),
        readTextFile: (path, signal) => uiWorkspace.readTextFile(path, signal),
        writeTextFile: (path, content) => uiWorkspace.writeTextFile(path, content),
        ...(scaffoldInstallRemote === undefined
          ? {}
          : {
            writeScaffoldFile: async (request) => {
              const result = await scaffoldInstallRemote.writeFile(request)
              if (!result.ok) {
                throw new Error(`sdkworkScaffoldInstall.writeFile failed: ${result.error.code}: ${result.error.message}`)
              }
              return result.value
            },
            listScaffoldFiles: async (directory) => {
              const result = await scaffoldInstallRemote.listFiles({ directory })
              if (!result.ok) {
                throw new Error(`sdkworkScaffoldInstall.listFiles failed: ${result.error.code}: ${result.error.message}`)
              }
              return result.value
            },
            readScaffoldFiles: async (directory, paths) => {
              const result = await scaffoldInstallRemote.readFiles({ directory, paths: [...paths] })
              if (!result.ok) {
                throw new Error(`sdkworkScaffoldInstall.readFiles failed: ${result.error.code}: ${result.error.message}`)
              }
              return result.value.files
            },
          }),
      }
  const build: DeployHostBuild | undefined = (() => {
    const namespace = (ctx.remote).sdkworkAppBuild
    if (namespace === undefined) return undefined
    return {
      async start(request) {
        const result = await namespace.start(request)
        if (!result.ok) {
          throw new Error(`sdkworkAppBuild.start failed: ${result.error.code}: ${result.error.message}`)
        }
        return result.value
      },
      async follow(buildId, onFrame, signal) {
        for await (const frame of namespace.follow(buildId, signal)) {
          onFrame(frame)
        }
      },
      async cancel(buildId) {
        const result = await namespace.cancel({ buildId })
        if (!result.ok) {
          throw new Error(`sdkworkAppBuild.cancel failed: ${result.error.code}: ${result.error.message}`)
        }
      },
    }
  })()
  const host = new DeployHost({
    env,
    iam,
    tokenManager: ctx.sdkworkTokenManager,
    workspace,
    build,
  })
  host.mount()
  // Session switches move the workspace cwd the flows and the app library
  // read: forward every sessions-list change so open surfaces re-read it.
  const offSessions = sessions?.list.subscribe(() => { host.notifyChange() })
  ctx.effect(() => () => { offSessions?.(); host.dispose() }, 'ui-sdkwork-deploy: SDKWork host adapter')

  // The settings-menu drawer's host facts: a revision that moves whenever the
  // clients' identity changes (gateway switch, IAM hydration or token
  // rotation), so the open ledger re-reads them instead of pinning the first
  // pair. Session switches deliberately do not move it — the inventory is not
  // scoped to a session.
  let deployedAppsRevision = 0
  const deployedAppsRevisionListeners = new Set<() => void>()
  const bumpDeployedAppsRevision = (): void => {
    deployedAppsRevision += 1
    for (const listener of deployedAppsRevisionListeners) listener()
  }
  const offDeployedAppsEnv = env.subscribe(bumpDeployedAppsRevision)
  const offDeployedAppsIam = iam.controller.subscribe(bumpDeployedAppsRevision)
  ctx.effect(() => () => {
    offDeployedAppsEnv()
    offDeployedAppsIam()
    deployedAppsRevisionListeners.clear()
  }, 'ui-sdkwork-deploy: deployed-apps revision source')

  // Shared reactive theme/locale ports for the header action and the
  // publish-project service (see the port helpers above).
  const theme = deployPublishThemePort(ctx, themeRuntime)
  const locale = deployPublishLocalePort(ctx)
  // Expose the publish service so sibling surfaces (workspace/session row
  // menus) can run the shared project publish flow and the two scaffold
  // surfaces with a default cwd. The project flow resolves or creates the
  // project's app from its manifest, then mounts the publish dialog;
  // `openPublishScaffold` and `openInstallScaffold` mount independent dialogs.
  // Each mounts into the body through an isolated React root so callers stay
  // decoupled from the @sdkwork component tree and the slot renderer; `close`
  // tears it down. A single root is reused across opens (the surfaces are
  // modal and never on screen together, so a re-render swaps the content).
  let publishRoot: Root | undefined
  let publishContainer: HTMLDivElement | undefined
  const renderPublishSurface = (element: ReactElement): void => {
    if (publishRoot !== undefined) {
      publishRoot.render(element)
      return
    }
    const container = document.createElement('div')
    document.body.appendChild(container)
    publishContainer = container
    publishRoot = createRoot(container)
    publishRoot.render(element)
  }
  const closePublish = (): void => {
    publishRoot?.unmount()
    publishRoot = undefined
    publishContainer?.remove()
    publishContainer = undefined
  }
  const renderPublish = (defaultDirectory: string | undefined): void => {
    renderPublishSurface(createElement(DeployPublishEntry, {
      host,
      theme,
      locale,
      t: ctx.locale.bind(NS),
      directory: defaultDirectory,
      // The flow's outcomes mean the workspace manifests changed (creation,
      // linkage, publish registration): forward them as host change
      // notifications so an open app library re-scans without closing.
      onDone: () => { host.notifyChange() },
      onClose: closePublish,
    } satisfies DeployPublishEntryProps))
  }
  const renderPublishScaffold = (defaultDirectory: string | undefined): void => {
    renderPublishSurface(createElement(PublishScaffoldFlow, {
      host,
      theme,
      t: ctx.locale.bind(NS),
      directory: defaultDirectory,
      startSignIn: () => { iam.startSignIn?.() },
      onClose: closePublish,
    } satisfies PublishScaffoldFlowProps))
  }
  const renderInstallScaffold = (defaultDirectory: string | undefined): void => {
    renderPublishSurface(createElement(InstallScaffoldFlow, {
      host,
      theme,
      t: ctx.locale.bind(NS),
      directory: defaultDirectory,
      startSignIn: () => { iam.startSignIn?.() },
      onClose: closePublish,
    } satisfies InstallScaffoldFlowProps))
  }
  ctx.provide('deployPublish', {
    host, theme, locale,
    open: (options) => { renderPublish(options?.defaultDirectory) },
    openPublishScaffold: (options) => { renderPublishScaffold(options?.defaultDirectory) },
    openInstallScaffold: (options) => { renderInstallScaffold(options?.defaultDirectory) },
    installScaffold: async (options) => {
      // Login gate: the API answers a tokenless call with a raw 401; saying so
      // up front names the fix instead.
      if (host.readCurrentUser() === undefined) {
        throw new Error(ctx.locale.bind(NS)('install.loginRequired'))
      }
      const clients = host.readClients()
      const writeScaffoldFile = workspace?.writeScaffoldFile
      if (writeScaffoldFile === undefined) {
        throw new Error('scaffold install is unavailable: the host composition has no scaffold-install bridge')
      }
      const outcome = await installScaffoldVersion({
        scaffolds: {
          appScaffolds: clients.deployClient.app.scaffolds,
          appScaffoldVersions: clients.deployClient.app.scaffolds.versions,
        },
        artifacts: clients.deployClient,
        drive: clients.driveClient,
        writeFile: request => writeScaffoldFile(request),
        reportProgress: options.reportProgress,
      }, { templateId: options.templateId, targetDirectory: options.targetDirectory })
      // Record the scaffold identity in the installed project's manifest (best
      // effort), so a repeat install or a later update relates by ID.
      await host.writeDeployLink({
        templateId: options.templateId,
        templateKey: outcome.templateKey,
        templateName: outcome.templateName,
        sourceDirectory: options.targetDirectory,
      }, options.targetDirectory).catch(() => false)
      return outcome
    },
    close: closePublish,
  })

  ctx.slots.inject(
    // The conversation header's right utility cluster: the publish icon sits
    // LEFT of the Session-log ellipsis icon (the session-log-download "…"
    // more-button at the default order 0), after the open-in-app split
    // button (order -10).
    'conversation.session.header.utilities',
    () => ctx.slots.register({
      name: 'conversation.session.header.utilities',
      id: 'sdkwork-deploy-publish',
      order: -8,
      locale: NS,
      inject: (): DeployPublishService => ({
        host,
        theme,
        locale,
      }),
    }, DeployPublishAction),
  )

  // The settings-menu popover's "我的应用" row: the shell owns the row and the
  // drawer's visibility, this plugin owns the two ledgers behind it. The seat
  // is declared by ui-sdkwork-settings-menu, so `slots.inject` waits for that
  // declaration rather than assuming an activation order.
  ctx.slots.inject('settings.myDeployments', () => ctx.slots.register({
    name: 'settings.myDeployments',
    locale: NS,
    inject: (): DeployedAppsDialogInjected => ({
      host,
      startSignIn: () => { iam.startSignIn?.() },
      hooks: {
        available: {
          getSnapshot: () => env.apiBaseUrl().trim() !== '',
          subscribe: listener => env.subscribe(listener),
        },
        signedIn: {
          getSnapshot: () => {
            const session = iam.controller.getState().session
            return session !== null && session !== undefined
          },
          subscribe: listener => iam.controller.subscribe(listener),
        },
        revision: {
          getSnapshot: () => deployedAppsRevision,
          subscribe: (listener) => {
            deployedAppsRevisionListeners.add(listener)
            return () => { deployedAppsRevisionListeners.delete(listener) }
          },
        },
      },
    }),
  }, DeployedAppsDialog))

  // Deploy from the conversation: the Host's `sdkwork_deploy_app` tool relays
  // each publish request over the forwarded `sdkwork-deploy/request` waterfall.
  // Publishing runs here because the signed-in IAM session and the generated
  // deploy clients live in this browser client; the tool only formats the
  // answer. The listener lives exactly as long as this plugin.
  const boundT = ctx.locale.bind(NS)
  ctx.effect(() => ctx.remote.$on('sdkwork-deploy/request', (request) => {
    const ports = {
      host,
      isSignedIn: () => {
        const session = iam.controller.getState().session
        return session !== null && session !== undefined
      },
    }
    return request.action === 'create'
      ? createAppFromConversation(ports, request)
      : publishFromConversation(ports, request)
  }), 'ui-sdkwork-deploy: conversation lifecycle bridge')

  // The `sdkwork-deploy-site` right-Sidebar type and its body. The card opens
  // it with the published site facts; the body re-reads the live dashboard
  // through the same host adapter.
  ctx.effect(() => ctx.sidebarRightTabs.register(deploySiteDefinition(boundT)), 'ui-sdkwork-deploy: site tab type')
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: DEPLOY_SITE_ID,
    locale: NS,
    inject: (): DeploySiteInjected => ({
      loadDashboard: (appId, signal) => loadDeploySiteDashboard(host.readClients(), appId, signal),
    }),
  }, DeploySitePanel))

  // The lifecycle result card: a publish renders as the site row, a create as
  // the registered-application row; selecting either opens the tab above in
  // the right Sidebar. A `create` result opens the same tab on the
  // application's own facts, so the panel's live dashboard is the app details
  // page before any deployment exists.
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview',
    key: 'sdkwork_deploy_app',
    locale: NS,
    inject: (): DeploySiteCardInjected => ({
      openSite: (site) => { ctx.sidebarRight.openContent(DEPLOY_SITE_KIND, { site }, { key: site.appId }) },
      openApp: (app) => {
        const site: SdkworkDeploySite = {
          appId: app.appId,
          appName: app.appName,
          environment: app.environment,
          ...(app.appKind === undefined ? {} : { appKind: app.appKind }),
          ...(app.appStatus === undefined ? {} : { appStatus: app.appStatus }),
          ...(app.siteUrl === undefined ? {} : { siteUrl: app.siteUrl }),
          ...(app.domain === undefined ? {} : { domain: app.domain }),
          ...(app.domainDefault === undefined ? {} : { domainDefault: app.domainDefault }),
          ...(app.coverUrl === undefined ? {} : { coverUrl: app.coverUrl }),
        }
        ctx.sidebarRight.openContent(DEPLOY_SITE_KIND, { site }, { key: app.appId })
      },
    }),
  }, DeploySiteCard))
}
