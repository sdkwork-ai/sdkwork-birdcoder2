/**
 * Markets mode plugin, browser half: registers its quick entry into the
 * sidebar shell's `sidebar.actions` list seat (declared by ui-sidebar) and its
 * market page into the keyed `mode.page` seat (declared by ui-layout's frame),
 * both keyed by the `markets` mode id. The page's header hosts the market
 * categories (Plugins, Experts, Skills, Connectors). The Skills cloud catalog
 * reads the generated Skills SDK directly; the Experts and Connectors cloud
 * catalogs render their SDKWork App Store pages through the host adapter
 * configured from the shared environment, IAM, and locale services. Each cloud
 * catalog is the category's landing view. The Skills tab is that catalog end to
 * end — no second package owns the SkillHub surface. The MCP connector on the
 * Connectors tab is the one embedded third-party panel. The Plugins tab hosts
 * the SDKWork Plugins catalog and this application's own plugin management
 * surface. Create requests dispatch a composed prompt into a fresh
 * conversation through sessions/workspaces.
 *
 * The Plugins tab is also the product's plugin surface, so this plugin declares
 * the seven seats the upstream Plugins page declares — `plugins.item`,
 * `plugins.bundle.config`, `plugins.row.config`, `plugins.bundle.activation`,
 * and the three `plugins.detail.*` — and declares them HERE, on the market
 * page. A seat that nobody declares does not exist: the registrants keep
 * their registrations in the ledger, but no page can render them, which is how
 * the official group silently lost every configuration card once already.
 *
 * This plugin REPLACES upstream's Plugins page rather than sitting beside it:
 * the composition hides `ui-plugin-manager` while this row is enabled (see the
 * REPLACEMENT RULE at that row in the web-app bundle patch), so exactly one
 * plugin surface is ever live. The upstream page's contract survives the swap:
 * the seats above come from its own `slot-contract.ts`, so a plugin that
 * contributes a configuration card registers against the same contract it
 * always did.
 *
 * The Skills tab hosts the SDKWork skill market itself: the cloud catalog of
 * `SkillsCatalogPage` plus the local installer routes of
 * `@deepseek-ai/dsh-sdkwork-skillhub` (install, update, enable/disable,
 * uninstall, upstream detail). The third-party `@montersy123/dsh-skill-market`
 * panel this tab used to embed is retired; nothing here reads a foreign
 * `main` panel for skills.
 *
 * The Experts tab hosts the expert market, which is the built-in
 * `@deepseek-ai/dsh-client-ui-sdkwork-experts` package's own roster panel: the
 * same live-ledger read, the same in-place draw, and the same row suppression.
 * The plugin registers its panel only while its own entry is enabled, which is
 * why the web-app row pins `entryLocation: both`; a deployment without the
 * row, or with that entry switched to settings-only, keeps the tab's cloud
 * catalog and shows the market chip's unavailable notice
 * ([expertMarketPanel.ts](./expertMarketPanel.ts)).
 *
 * The Connectors tab is the same arrangement for the SDKWork MCP connector
 * plugin, except that its panel is a page its Host half serves: this plugin
 * frames that page, answers the page's two host questions (the Workspace scope
 * and the conversation an example Prompt opens), and suppresses the plugin's
 * row the same way ([mcpConnectorPanel.ts](./mcpConnectorPanel.ts),
 * [connectorBridge.ts](./connectorBridge.ts)).
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the layout service Context merge (ctx.layout) and the
// AppModeId vocabulary (ui-layout's frame contract).
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: the sidebar actions seat contract (ui-sidebar's declaration) and
// the fork-owned column registry (`ctx.sdkworkSidebar`), which owns which panel
// rows the column draws.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-sidebar/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the sessions/workspaces Context merges (the prompt
// dispatch's services, provided by the runtime plugin).
import type {} from '@deepseek-ai/dsh-client-runtime/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls ctx.env and ctx.iam into this program (the SDKWork host
// adapter's services).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
// Type-only: the Plugins page's SlotMap merge (the seats the market page
// declares and the official group's configuration cards are rendered from).
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import type { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
// Type-only: the ctx.remote Context merge and the plugin-management records
// the store reads and writes. The records cross in both directions: the
// manager Remote resolves write targets by entry id, and `pluginInventory.list`
// answers the running tree's own enablement, so a row's switch is enabled by
// this call and confirmed by the very next inventory read.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import {
  MarketsHostIamFace,
  MarketsHostTheme,
} from './marketsHost.ts'
import { configureMarketsHost } from './marketsHost.ts'
import {
  configureExpertsCreateHost,
  type ExpertsCreateHostIam,
} from './expertsHost.tsx'
import { getAgentsAppSdkClient } from '@sdkwork/agents-pc-core/sdk/agentsAppSdkClient'
import { getDriveAppSdkClient } from '@sdkwork/agents-pc-core/sdk/driveAppSdkClient'
import type { ExpertCatalogSyncRemote } from './expertCatalogSync.ts'
import { startExpertCatalogSync } from './expertCatalogSyncRunner.ts'
export type { OfficialItem } from './configItems.ts'
import { MarketsAction, type MarketsActionInjected } from './MarketsAction.tsx'
import {
  editInstalledSkillPrompt, pluginSettingsPrompt, resolveRegisteredSkill, skillTryDraft,
} from './skillPrompts.ts'
import { MarketsPage, type MarketsPageInjected } from './MarketsPage.tsx'
import type {
  ExpertRecord, ExpertsCatalogActions,
} from './ExpertsCatalogPage.tsx'
export { MarketplaceTabs } from './MarketplaceTabs.tsx'
export type { MarketplaceTab, MarketplaceTabsProps } from './MarketplaceTabs.tsx'
import { configLedgerSource } from './configItems.ts'
import { createConfigForms, isServed, namespaceOfEntry } from './settingsForms.ts'
import { createPluginStore } from './pluginStore.ts'
import { createPluginNavigation } from './plugin-navigation.ts'
import { createExpertsEntry } from './expertsEntry.ts'
import { EXPERT_LIBRARY_PANEL_ID } from './expertUsage.ts'
import {
  catalogSlugForAgent,
  directArchiveUrl,
  hasDownloadableLocalPackage,
  localPackageDriveUri,
  managedAgentFailureKey,
  validateManagedAgentLive,
  type ManagedAgentRecord,
  type SummonableManagedAgent,
} from './managedAgents.ts'
import type { MineExpertsActions } from './MineExpertsPage.tsx'
import {
  autoSyncLocalExpertPackages,
  buildLocalExpertPackageDescriptor,
  type LocalExpertPackagesRemote,
} from './localExpertPackage.ts'
import { createMcpConnectorPanelSource, MCP_CONNECTOR_PANEL_ID } from './mcpConnectorPanel.ts'
import { createMcpConnectorBridge } from './connectorBridge.ts'
import { en, zh, type MarketsKey } from './locales.ts'
import {
  enableExpert, enableTeam, expertMention, EXPERT_SUMMON_SERVICE,
  type AgencyExpertSummon, type AgencyExpertsRemote,
} from './expertUsage.ts'
import { createSkillsToastSource, SkillsToast } from './SkillsToast.tsx'
import { marketErrorMessage } from './marketErrors.ts'
import { createSummonToastSource, SummonToast } from './SummonToast.tsx'
import { createSummonAction, type SummonFailure, type SummonSelectionInput } from './summonExpertAction.ts'
import { focusComposerWhenReady } from './composerFocus.ts'

export type {
  MarketsActionInjected, MarketsActionProps,
} from './MarketsAction.tsx'
export type {
  MarketsPageInjected, MarketsPageProps, PluginsSubTab,
} from './MarketsPage.tsx'
export type { SkillsCatalogActions, SkillsCatalogPageProps } from './SkillsCatalogPage.tsx'
export type {
  ExpertRecord, ExpertsCatalogActions, ExpertsCatalogPageProps,
} from './ExpertsCatalogPage.tsx'
export type {
  McpConnectorPanel, McpConnectorPanelSource, McpConnectorWorkspace,
} from './mcpConnectorPanel.ts'
export type {
  McpConnectorBridge, McpConnectorBridgeServices, McpConnectorWorkspaceSnapshot,
} from './connectorBridge.ts'
export type { McpConnectorSurfaceProps } from './McpConnectorSurface.tsx'
export type {
  OfficialPluginsPanelInjected, OfficialPluginsPanelProps, OfficialPluginsScope,
  PluginOrigin, PluginRow,
} from './OfficialPluginsPanel.tsx'
export type { PluginInstallDialogProps } from './PluginInstallDialog.tsx'
export type {
  InstallLogLine, InstallSession, PluginReadState, PluginSnapshot, PluginStore, PluginStoreState,
} from './pluginStore.ts'
export { createPluginStore, emptyInstallSession, PluginStoreError } from './pluginStore.ts'
export type {
  MarketsHostAdapter, MarketsHostEnvironment, MarketsHostIam, MarketsHostIamFace,
  MarketsHostLocale, MarketsHostSession, MarketsHostSignIn, MarketsHostTheme,
  MarketsHostRenderSnapshot,
} from './marketsHost.ts'
export { marketplaceInstallSpec, toMarketsSession } from './marketsHost.ts'
export type { ConfigLedger } from './configItems.ts'
export type { MarketsConfigForms } from './settingsForms.ts'
export { isServed, namespaceOfEntry } from './settingsForms.ts'
export type {
  DetailEntry, DetailRow, MarketsPluginSlots, PluginDetailTarget, PluginDetailViewProps,
} from './PluginDetail.tsx'
export { bundleReference, detailKey, PluginDetailView, subjectOf } from './PluginDetail.tsx'
export type { MarketsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The Markets mode's copy (sidebar entry, tabs). */
    markets: MarketsKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'markets'

/** Services required by the Markets mode plugin. */
export const inject = ['slots', 'locale', 'layout', 'sessions', 'workspaces', 'env', 'iam', 'theme', // The local/installed plugin tabs read this deployment's own plugin tree
  // through the Host inventory (the same read-only source the Settings
  // plugin-inventory tab uses), so the market is a view over the running
  // application's plugin system rather than a second, divergent roster.
  'remote', 'remote.desktopFiles', 'remote.pluginInventory', // The roster's per-row switches write through the same manager Remote the
  // upstream Plugins page uses: the profile's desired enablement is persisted
  // and applied to the live tree, and the inventory read above observes the
  // result. The manager Remote mounts whether or not this Host manages a
  // profile; the inventory's `managementAvailable` says which.
  'remote.pluginManager', // The installed tab's Settings affordance resolves against the namespaces
  // the Host actually serves, so a row offers configuration only when this
  // deployment has one for it.
  // The "try it" hand-off validates the installed skill against the same
  // Host skill catalog the conversation composer reads, so it never opens a
  // conversation whose `/name` token is not selectable there.
  'configForms', 'sdkworkTokenManager', 'remote.skills']

/** How long the create/add flows wait for the New Session connect to land a current session. */
const DISPATCH_TIMEOUT_MS = 15000

/**
 * This plugin's `sidebar.actions` registration id. The layout keys the row's
 * selection by it, so the entry, its registration, and every programmatic
 * navigation to the market page agree on one name.
 */
const SIDEBAR_ENTRY_ID = 'sdkwork-markets'

/**
 * The one Workspace-navigation call the connector panel's Prompt hand-off
 * makes. The capability belongs to ui-workspace; this composition reads it as
 * an optional service, so the shape the hand-off needs is stated here instead
 * of importing the whole navigation contract.
 */
interface ConnectorSessionOpener {
  /**
   * Open the Workspace's blank conversation with `prompt` in its composer.
   * @param workspaceId - target Workspace.
   * @param options - the initial text and how it treats an existing draft.
   */
  startSession(
    workspaceId: WorkspaceId,
    options: { readonly prompt: string; readonly whenDraftExists: 'replace' },
  ): void
}

/**
 * The one Workspace-navigation call the market's "try it" hand-off makes: a
 * blank conversation whose composer already holds the draft. The capability
 * belongs to ui-workspace; this composition reads it as an optional service, so
 * the shape the hand-off needs is stated here instead of importing the whole
 * navigation contract.
 */
interface MarketDraftOpener {
  /**
   * Open a blank conversation with `prompt` in its composer, unsent.
   * @param workspaceId - target Workspace; undefined takes the current one.
   * @param options - the initial text and how it treats an existing draft.
   */
  startSession(
    workspaceId: WorkspaceId | undefined,
    options: { readonly prompt: string; readonly whenDraftExists: 'replace' },
  ): void
}

/**
 * The one Workspace-navigation call the create/add flows make: start a fresh
 * conversation. The capability belongs to ui-workspace; the runtime workspaces
 * provision this plugin also injects is its read face, which has no
 * session-flow method.
 */
interface MarketSessionStarter {
  /**
   * Start (or reuse) a blank conversation and navigate to it.
   * @param workspaceId - target Workspace; undefined takes the current one.
   */
  startSession(workspaceId?: WorkspaceId): void
}

/**
 * The Workspace-navigation call that opens a fresh conversation and reports
 * the session it landed in. The New Session flow may reuse a blank member, so
 * only this navigation face can name the destination before it opens.
 */
interface MarketWorkspaceNavigator {
  /**
   * Connect a Workspace and open its conversation.
   * @param workspaceId - target Workspace.
   * @param beforeOpen - receives the session the flow created or reused.
   */
  openWorkspace(workspaceId: WorkspaceId, beforeOpen?: (sessionId: SessionId) => void): Promise<void>
}

/** The conversation input service's per-session focus face. */
interface MarketConversationFace {
  readonly input: {
    for(scope: unknown): { focus(): void }
  }
}

/**
 * Client plugin body: register the sidebar entry and the market page, each
 * once its slot declaration is on the ledger.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-markets: dictionaries')
  const t = ctx.locale.bind(NS)

  // The SDKWork host adapter: the market pages read the active environment's
  // gateway (empty keeps the panel on its unconfigured face), the mounted IAM
  // session, and the host locale. Environment changes remount the App Store
  // runtime; IAM and locale changes propagate through host props.
  const themeRuntime = ctx.get('theme') as ThemeRuntime
  const theme: MarketsHostTheme = {
    getColorScheme: () => themeRuntime.getTheme().active.colorScheme,
    subscribe: listener => ctx.on('theme/change', listener),
  }
  const adapter = configureMarketsHost({
    env: ctx.get('env') as EnvService,
    iam: ctx.get('iam') as MarketsHostIamFace,
    locale: ctx.locale,
    theme,
    tokenManager: ctx.sdkworkTokenManager,
  })
  ctx.effect(() => () => { adapter.dispose() }, 'ui-sdkwork-markets: SDKWork host adapter')

  const skillsToast = createSkillsToastSource()
  const summonToast = createSummonToastSource()

  // The create-expert host adapter: the remote-expert flow (basic-info dialog
  // and agent editor) reads the same gateway, IAM session, and locale, and
  // binds the Agents app SDK clients (agents, memory, voice, skills,
  // knowledgebase, drive) to them. A request fired while signed out is held
  // at the transport gate until the sign-in overlay resolves; without a
  // configured gateway the my-experts page keeps the remote row disabled.
  const expertsAdapter = configureExpertsCreateHost({
    env: ctx.get('env') as EnvService,
    iam: ctx.get('iam') as ExpertsCreateHostIam,
    locale: ctx.locale,
    theme,
    tokenManager: ctx.sdkworkTokenManager,
  })
  ctx.effect(() => () => { expertsAdapter.dispose() }, 'ui-sdkwork-markets: SDKWork experts create host adapter')

  // Local expert packages: the Host verifies, extracts and activates each
  // version; the market resolves Drive archive URLs, switches installed
  // versions and auto-syncs installed packages when a new version is published.
  const localExpertPackagesRemote = (): LocalExpertPackagesRemote | undefined =>
    ctx.get('remote.sdkworkExperts') as LocalExpertPackagesRemote | undefined

  const resolveLocalPackageArchiveUrl = async (driveUri: string): Promise<string> => {
    const match = /^drive:\/\/spaces\/[^/]+\/nodes\/([^/]+)$/u.exec(driveUri.trim())
    const nodeId = match?.[1]
    if (nodeId === undefined || nodeId === '') throw new Error('本地安装包 Drive 地址无效')
    const grant = await getDriveAppSdkClient().drive.nodes.downloadUrls.retrieve(nodeId)
    const signed = typeof grant.signedSourceUrl === 'string' ? grant.signedSourceUrl.trim() : ''
    const url = typeof grant.downloadUrl === 'string' ? grant.downloadUrl.trim() : ''
    if (signed.startsWith('https://')) return signed
    if (url.startsWith('https://')) return url
    if (signed !== '') return signed
    if (url !== '') return url
    throw new Error('无法获取本地安装包下载地址')
  }

  const logLocalPackageSync = (message: string, error?: unknown): void => {
    console.warn(`[markets] ${message}`, error)
  }

  const autoSyncLocalPackages = async (agents: readonly SummonableManagedAgent[]) =>
    autoSyncLocalExpertPackages(agents, {
      remote: localExpertPackagesRemote(),
      resolveArchiveUrl: resolveLocalPackageArchiveUrl,
      log: logLocalPackageSync,
    })

  // Expert catalog data plane: once the gateway and IAM session are ready, read
  // the 410-expert catalog from the SDKWork Agents App API and push it into the
  // built-in expert market's Host overlay. The plugin's bundled roster remains
  // the offline fallback when this never succeeds. A failed local package
  // update rejects the sync so the runner schedules its bounded retry while the
  // previously active package version stays in place.
  const expertCatalogSync = startExpertCatalogSync({
    adapter: expertsAdapter,
    resolveRemote: () => {
      try {
        return ctx.get('remote.sdkworkExperts') as ExpertCatalogSyncRemote | undefined
      } catch {
        return undefined
      }
    },
    readClient: () => getAgentsAppSdkClient(),
    syncLocalPackages: async (agents) => {
      const summary = await autoSyncLocalPackages(agents)
      const firstFailure = summary.failed[0]
      if (firstFailure !== undefined) {
        throw new Error(`本地专家安装包自动同步失败（${firstFailure.name}）：${firstFailure.reason}`)
      }
    },
  })
  ctx.effect(() => () => { expertCatalogSync.dispose() }, 'ui-sdkwork-markets: expert catalog sync')

  // The plugin store: the one place the market reads the running tree and
  // writes to the profile. It owns the `RemoteResult` unwrapping (so an
  // absent outcome can never read as success), the one-read-at-a-time
  // concurrency guard, and the four Host subscriptions the marketplace
  // needs to stay live — `plugin-manager/changed` (a write from any surface
  // refreshes this one), `install-state` and `install-log` (a run's phases
  // and pnpm output stream into the dialog), and `connection/reset`.
  const store = createPluginStore(ctx)
  ctx.effect(() => () => { store.dispose() }, 'ui-sdkwork-markets: plugin store subscriptions')

  // The three configuration ledgers the page renders from: the plugins that
  // register a configuration page on `plugins.item` (Shell, Agent loop,
  // Subagent, Web search in a stock deployment), the bundles that registered a
  // page-level form, and the rows that registered one. They are listed as
  // configuration entries, not as toggleable bundles, so their cards carry no
  // switch. The projection is a uSES source over the slot ledgers and the
  // locale revision, so a card appears the moment its registrant does.
  const ledger = configLedgerSource(ctx)

  // The namespaces the Host serves right now, plus the per-namespace form each
  // `page` view renders with. A row is configurable only when the Host answers
  // for the entry's OWN id (with the composition-only `include:` marker
  // stripped) — the same rule the upstream Plugins page and the Settings
  // plugin-inventory tab apply. Resolution is never by module tail: a fork row
  // points at a differently named module (`ui-settings-general` loads
  // `ui-sdkwork-settings-menu`), so a name-shaped guess hands one plugin
  // another's settings page — it both missed served namespaces and matched
  // namespaces the row does not own.
  const configForms = createConfigForms(ctx)

  // Opening one row's configuration hands the plugin's settings namespace to
  // the conversation, which is this application's single configuration
  // channel for a plugin the market itself does not own a form for. The gate
  // is re-asked at click time: the roster draws the button only for a served
  // entry, but the Host's answer can have moved since that render.
  const onConfigure: MarketsPageInjected['onConfigure'] = (row) => {
    if (!isServed(configForms.servedNamespaces(), row.key)) return
    dispatchPrompt(pluginSettingsPrompt(t, row.name, namespaceOfEntry(row.key)))
  }

  // The `pluginNavigation` request ledger: this plugin took over the service
  // upstream's Plugins page provided (see the registration below).
  const pluginNavigation = createPluginNavigation()

  // The cloud expert catalog: the Experts tab's only view reads the SDKWork
  // Agents expert catalog API through the shared App SDK client. The tab used
  // to split into an embedded App Store catalog and the built-in expert
  // package's roster panel; one cloud shelf now answers both questions, and the
  // package's panel stays where it still owns behavior — the plugin's settings
  // page, the composer's @ picker and the summon tools.
  const expertsCatalog: ExpertsCatalogActions = {
    listDivisions: (...args) => getAgentsAppSdkClient().ai.experts.divisions.list(...args),
    listExperts: (...args) => getAgentsAppSdkClient().ai.experts.list(...args),
    // The team endpoint localizes server-side and only accepts the two catalog
    // locales, so the surface's UI locale narrows here rather than in the page.
    listTeams: (params, options) => getAgentsAppSdkClient().ai.expertTeams.list({
      ...params,
      locale: params.locale === 'en-US' ? 'en-US' : 'zh-CN',
    }, options),
    // The collection endpoint localizes its member labels server-side and names
    // the same two catalog locales, so the surface's UI locale narrows here too.
    listCollections: (params, options) => getAgentsAppSdkClient().ai.expertCollections.list({
      ...params,
      locale: params.locale === 'en-US' ? 'en-US' : 'zh-CN',
    }, options),
  }

  // The My-experts roster reads every managed agent the caller created in
  // `sdkwork-agents`; both conversation and local-execution agents are
  // validatable and summonable through the same action as catalog experts.
  // Local-execution agents also expose their archive package version: the
  // market resolves the Drive download URL and asks the Host package service
  // to verify, extract and activate it locally.
  const mineExperts: MineExpertsActions = {
    listMyAgents: async (params, options) => {
      const agents = getAgentsAppSdkClient().ai.agents
      try {
        return await agents.list({ ...params, scope: 'mine' }, options) as {
          items: ManagedAgentRecord[]
          pageInfo?: { hasMore?: boolean; totalItems?: string }
        }
      } catch {
        // An Agents API that predates the scope parameter rejects it and
        // returns the caller's own agents for an unscoped read; fall back so
        // the My-experts roster still loads on that backend.
        return await agents.list(params, options) as {
          items: ManagedAgentRecord[]
          pageInfo?: { hasMore?: boolean; totalItems?: string }
        }
      }
    },
    syncCatalog: () => expertCatalogSync.syncNow(),
    listLocalExpertPackages: async () => {
      const remote = localExpertPackagesRemote()
      if (remote?.listLocalExpertPackages === undefined) return { packages: [] }
      const result = await remote.listLocalExpertPackages()
      if (!result.ok) throw new Error(marketErrorMessage(result.error, '无法读取本地专家安装包状态'))
      return result.value
    },
    installLocalExpertPackage: async (agent) => {
      const localPackage = agent.localPackage
      if (localPackage === undefined || !hasDownloadableLocalPackage(localPackage)) {
        throw new Error('该专家尚未上传可下载的本地安装包')
      }
      const remote = localExpertPackagesRemote()
      if (remote?.installLocalExpertPackage === undefined) {
        throw new Error('本地专家安装包服务不可用，请重新加载专家插件')
      }
      const driveUri = localPackageDriveUri(localPackage)
      const archiveUrl = driveUri !== undefined
        ? await resolveLocalPackageArchiveUrl(driveUri)
        : directArchiveUrl(localPackage.archiveRef)
      if (archiveUrl === undefined) throw new Error('该专家尚未上传可下载的本地安装包')
      const result = await remote.installLocalExpertPackage(buildLocalExpertPackageDescriptor(agent, archiveUrl))
      if (!result.ok) throw new Error(marketErrorMessage(result.error, '本地专家安装包下载失败'))
      return {
        installedVersion: result.value.installedVersion,
        package: result.value.package,
      }
    },
    activateLocalExpertPackage: async (agent, version) => {
      const remote = localExpertPackagesRemote()
      if (remote?.activateLocalExpertPackage === undefined) {
        throw new Error('本地专家安装包服务不可用，请重新加载专家插件')
      }
      const result = await remote.activateLocalExpertPackage({
        agentId: agent.agentId,
        slug: agent.slug,
        version,
      })
      if (!result.ok) throw new Error(marketErrorMessage(result.error, '无法切换本地专家安装包版本'))
      const activeVersion = result.value.activeVersion ?? version
      return { activeVersion, package: result.value }
    },
    syncLocalExpertPackages: async agents => autoSyncLocalPackages(agents),
  }

  // "Use this expert" enables the expert in the built-in package and starts a
  // conversation that mentions it. The mention text is the package's own
  // contract (`@<display name>` + a no-break space), so a conversation started
  // here reads exactly like one started from the composer's @ picker.
  const expertDisplayName = (expert: Pick<ExpertRecord, 'name' | 'nameEn'>): string => {
    const english = ctx.locale.getSnapshot().active !== 'zh'
    // A mixed-version deployment may still serve the pre-translation payload.
    const translated = (expert as { nameEn?: string }).nameEn?.trim() ?? ''
    if (english) return translated === '' ? expert.name : translated
    return expert.name.trim() === '' ? translated : expert.name
  }
  const useExpert = (expert: ExpertRecord): void => {
    void (async () => {
      const name = expertDisplayName(expert)
      const initial: SummonSelectionInput = {
        kind: 'expert',
        slug: expert.slug,
        name,
        emoji: expert.emoji,
        ...(expert.agentId === undefined || expert.agentId.trim() === '' ? {} : { agentId: expert.agentId }),
      }
      let selection = initial
      try {
        const refined = await validateSummonSelection(initial)
        if (refined !== undefined) selection = refined
      } catch (error) {
        console.warn('[markets] catalog expert failed validation:', error)
        const detail = marketErrorMessage(error).trim()
        summonToast.report(t('experts.summon.failed.validate', {
          kind: t('experts.summon.kind.expert'),
          name,
          reason: detail === '' ? t('experts.summon.failed.unknownReason') : detail,
        }))
        return
      }
      try {
        const remote = ctx.get('remote.sdkworkExperts') as AgencyExpertsRemote | undefined
        if (remote === undefined) throw new Error(t('experts.summon.failed.remoteUnavailable'))
        await enableExpert(remote, selection.slug)
      } catch (error) {
        console.warn('[markets] could not enable the catalog expert:', error)
        const detail = marketErrorMessage(error).trim()
        summonToast.report(t('experts.summon.failed.enable', {
          kind: t('experts.summon.kind.expert'),
          name,
          reason: detail === '' ? t('experts.summon.failed.unknownReason') : detail,
        }))
        return
      }
      dispatchPrompt(expertMention(selection.name))
    })()
  }
  // "Summon" enables the expert or expert team and then pins it to a fresh
  // conversation instead of sending a message. The built-in package renders the
  // pin as a chip in the composer tool row beside the permission control and
  // tells the model, through its prompt section, to delegate that conversation's
  // tasks to the selection, so the reader types the task where they always type.
  //
  // The package supplies that pin through `agencyExpertSummon`. A missing or
  // refused pin is a failure shown as a toast, never a quiet fallback to a sent
  // mention: the user must be able to see that the selected expert or team is
  // actually attached to the conversation.

  // The MCP connector is the first-party SDKWork MCP connector plugin's own
  // surface: a page its Host half serves at `/mcp-connector/ui/`. The plugin
  // registers no panel of its own for this page to watch — the Connectors
  // category is its only surface — so the source asks the Host route whether
  // the panel is mounted once, and a disabled row leaves the tab on its
  // unavailable notice.
  const mcpConnectorPanel = createMcpConnectorPanelSource()
  ctx.effect(() => () => { mcpConnectorPanel.dispose() }, 'ui-sdkwork-markets: MCP connector panel')


  // What the connector panel's page asks its embedding frame for. The
  // Workspace scope comes from the same snapshots this page already reads, and
  // the example-Prompt hand-off goes through the Workspace surface's New
  // Session capability: `uiWorkspace.startSession(workspaceId, { prompt })`
  // opens (or reuses) that Workspace's blank conversation with the Prompt in
  // its composer, which is what the plugin's own panel does through its older
  // `conversation.input.shell` call.
  //
  // The capability is resolved per hand-off, not here: it is provided by
  // another row that may activate after this page, and a capability this
  // optional must never decide whether the page loads. A composition without
  // it reports the refusal instead of doing nothing.
  const connectorBridge = createMcpConnectorBridge({
    // The runtime projection behind `ctx.workspaces` adds the recent-Workspace
    // fact the scope falls back to; `McpConnectorWorkspaceSnapshot` states the
    // whole shape this bridge reads.
    workspaces: ctx.workspaces,
    sessions: ctx.sessions,
    openSessionWithDraft: (workspaceId, prompt) => {
      const opener = ctx.get('uiWorkspace') as ConnectorSessionOpener | undefined
      if (opener === undefined) throw new Error(t('connectors.bridge.unavailable'))
      // The hand-off leaves the market surface for the conversation, the same
      // way every other flow that lands a person in a session does.
      ctx.layout.setMode('code')
      opener.startSession(workspaceId, { prompt, whenDraftExists: 'replace' })
    },
    copy: t,
  })

  // A tab that embeds another package's panel makes that panel's own sidebar
  // row a second navigation entry to the same page. The fork sidebar publishes
  // which panel rows the column draws, and this is where the embedding surface
  // declares which ones it owns. Optional: a deployment without the fork column
  // (a bare web shell) has no panel list to filter.
  ctx.inject(['sdkworkSidebar'], (scope: ClientContext) => {
    // The Connectors tab embeds the connector's page, so the
    // plugin's row is that panel's second entry and the column leaves it out.
    scope.effect(
      () => scope.sdkworkSidebar.suppressPanel(MCP_CONNECTOR_PANEL_ID),
      'ui-sdkwork-markets: embedded MCP connector sidebar row',
    )
    // And the expert library panel's row: the Experts tab is the expert
    // navigation entry, so the built-in expert package's own sidebar row would
    // be the second one. The key is that package's `main` registration key; it
    // is the only string these two packages share, and the bundle acceptance
    // test pins it against both rows.
    scope.effect(
      () => scope.sdkworkSidebar.suppressPanel(EXPERT_LIBRARY_PANEL_ID),
      'ui-sdkwork-markets: expert library sidebar row',
    )
  })

  // The create/add flows' execution channel: switch the frame to the
  // conversation surface, run the shared New Session flow, and wait for the
  // fresh session to become current. The wait is bounded: a connect failure
  // (or no Workspace at all) leaves the frame on the conversation surface where
  // the user can act directly.
  const openConversation = async (): Promise<string | undefined> => {
    ctx.layout.setMode('code')
    const workspaces = ctx.workspaces.list.getSnapshot()
    const current = ctx.sessions.list.getSnapshot().current
    const currentWorkspaceId = current === undefined
      ? undefined
      : workspaces.items.find(item => item.sessionIds.includes(current))?.workspaceId
    const workspaceId = currentWorkspaceId ?? workspaces.recentWorkspaceId ?? workspaces.items[0]?.workspaceId
    // New Session is the Workspace surface's navigation capability, not the
    // workspaces read face this plugin also injects (that one has no
    // session-flow method). `openWorkspace` also names the session it reused
    // or created, which is the only way to pin an expert to the conversation
    // before the reader types.
    const navigator = ctx.get('uiWorkspace') as MarketWorkspaceNavigator | undefined
    if (workspaceId !== undefined && navigator !== undefined && typeof navigator.openWorkspace === 'function') {
      let landed: SessionId | undefined
      try {
        await navigator.openWorkspace(workspaceId, (sessionId) => { landed = sessionId })
      } catch (error) {
        console.warn('[markets] could not open the summon conversation:', error)
        throw error
      }
      if (landed === undefined) return undefined
      // The navigation may have been superseded; make this summon's
      // destination current rather than trusting a later selection.
      try {
        ctx.sessions.open(landed)
      } catch (error) {
        console.warn('[markets] could not select the summon conversation:', error)
      }
      return landed
    }
    // Fallback for a Workspace surface that predates `openWorkspace`: start
    // the New Session flow and wait for the session to become current.
    const before = current
    const opener = ctx.get('uiWorkspace') as MarketSessionStarter | undefined
    if (opener !== undefined && typeof opener.startSession === 'function') {
      opener.startSession()
    } else {
      const runtime = ctx.workspaces as { startSession?: () => void } | undefined
      if (typeof runtime?.startSession !== 'function') {
        console.warn('[markets] new session skipped: no Workspace session surface')
        return undefined
      }
      runtime.startSession()
    }
    return new Promise<string | undefined>((resolve) => {
      // finish hoists (a synchronous list tick cannot touch an uninitialized
      // binding); the timer lands before the subscription so any synchronous
      // tick finds both bindings live.
      function finish(value: string | undefined): void {
        clearTimeout(timer)
        unsubscribe()
        resolve(value)
      }
      const timer = setTimeout(() => { finish(undefined) }, DISPATCH_TIMEOUT_MS)
      // New Session reuses the first reusable blank member, which can be the
      // session already selected. That reused blank session is the destination
      // the dispatch must address, so an unchanged current is a result once it
      // is blank.
      const destination = (): string | undefined => {
        const snapshot = ctx.sessions.list.getSnapshot()
        const current = snapshot.current
        if (current === undefined) return undefined
        if (current !== before) return current
        if (snapshot.byId[current]?.blank === true) return current
        // Blank sessions are hidden from the list snapshot until their first
        // prompt, so the mounted session face is the authoritative bit for a
        // reused blank member.
        const scope = ctx.sessions.scope(current)
        const face = scope === undefined ? undefined : ctx.sessions.sessionOf(scope)
        return face?.getSnapshot().blank === true ? current : undefined
      }
      const settle = (): void => {
        const current = destination()
        if (current !== undefined) finish(current)
      }
      const unsubscribe = ctx.sessions.list.subscribe(settle)
      settle()
    })
  }

  /** Send one composed prompt into a session this surface just opened. */
  const sendPrompt = (sessionId: string, text: string): void => {
    void (async () => {
      const scope = ctx.sessions.scope(sessionId)
      const session = scope === undefined ? undefined : ctx.sessions.sessionOf(scope)
      if (session === undefined) {
        console.warn(`[markets] prompt dispatch skipped: session ${sessionId} has no face`)
        return
      }
      const result = await session.prompt([{ type: 'text', text }], 'queue')
      if (!result.ok) console.warn(`[markets] prompt dispatch failed: ${marketErrorMessage(result.error)}`)
    })().catch((reason: unknown) => {
      console.warn('[markets] prompt dispatch failed:', reason)
    })
  }

  /** Open a fresh conversation and send the composed prompt into it. */
  const dispatchPrompt = (text: string): void => {
    void openConversation().then((sessionId) => {
      if (sessionId === undefined) {
        console.warn('[markets] prompt dispatch skipped: no session landed')
        return
      }
      sendPrompt(sessionId, text)
    }, (reason: unknown) => {
      console.warn('[markets] prompt dispatch failed:', reason)
    })
  }

  // The composer's Experts row (ui-sdkwork-capabilities) reaches the expert
  // flows through this optional service. The catalog and My-experts landings
  // are published values the page consumes; creating an expert reuses the
  // guided prompt dispatch above, so it needs no page state at all.
  const expertsEntry = createExpertsEntry({
    openPanel: () => { ctx.layout.selectPanelSource(SIDEBAR_ENTRY_ID, 'markets') },
    dispatchPrompt,
    createPrompt: () => t('prompt.experts.create.local'),
  })
  const onExpertsRequestHandled = (): void => { expertsEntry.handled() }
  ctx.provide('marketsExperts', expertsEntry.service)

  const focusSummonedComposer = (sessionId: string): void => {
    focusComposerWhenReady({
      sessionId,
      isCurrent: () => ctx.sessions.list.getSnapshot().current === sessionId,
      card: () => Array.from(document.querySelectorAll('[data-composer-session-id]'))
        .find(node => node.getAttribute('data-composer-session-id') === sessionId) ?? null,
      focus: () => {
        try {
          const scope = ctx.sessions.scope(sessionId as SessionId)
          if (scope === undefined) return
          const conversation = ctx.get('conversation') as MarketConversationFace | undefined
          conversation?.input.for(scope).focus()
        } catch (error) {
          console.warn('[markets] could not focus the summon composer:', error)
        }
      },
    })
  }

  const summonFailureMessage = (failure: SummonFailure): string => {
    const kind = t(failure.selection.kind === 'team' ? 'experts.summon.kind.team' : 'experts.summon.kind.expert')
    const rawReason = marketErrorMessage(failure.error)
    const reason = rawReason.trim() === '' ? t('experts.summon.failed.unknownReason') : rawReason.trim()
    switch (failure.phase) {
      case 'validate':
        return t('experts.summon.failed.validate', { kind, name: failure.selection.name, reason })
      case 'enable':
        return t('experts.summon.failed.enable', { kind, name: failure.selection.name, reason })
      case 'open':
        return t('experts.summon.failed.open', {
          reason: failure.error === undefined ? t('experts.summon.failed.noSession') : reason,
        })
      case 'service':
        return t('experts.summon.failed.service', { kind, name: failure.selection.name })
      case 'bind':
        return t('experts.summon.failed.bind', { kind, name: failure.selection.name, reason })
    }
  }

  /**
   * Confirm a managed agent is still legitimate in `sdkwork-agents` before the
   * summon opens a conversation or pins it. The live read catches an agent that
   * was disabled, deleted or moved out of the caller's scope after the catalog
   * loaded. A deployment without a configured gateway keeps the previous
   * catalog-only behavior for seeded experts.
   */
  const validateSummonSelection = async (
    selection: SummonSelectionInput,
  ): Promise<SummonSelectionInput | void> => {
    if (!expertsAdapter.getSnapshot().configured) return
    if (selection.kind === 'team') {
      // A team may reference local-execution members whose installed packages
      // need the newest published version, and it may have just been edited.
      // Refresh the catalog and auto-sync packages before enabling the team;
      // the runner handles its own failures, so a refresh problem still lets
      // the enable step report the real outcome.
      try {
        await expertCatalogSync.syncNow()
      } catch (error) {
        console.warn('[markets] could not refresh the expert catalog before summoning the team:', error)
      }
      return
    }
    const agentId = (selection.agentId ?? '').trim()
    if (agentId === '') return
    const client = getAgentsAppSdkClient()
    if (typeof client.ai?.agents?.retrieve !== 'function') return
    const result = await validateManagedAgentLive(
      { ai: { agents: { retrieve: id => client.ai.agents.retrieve(id) } } },
      agentId,
    )
    if (!result.ok) {
      throw new Error(t(managedAgentFailureKey(result.reason) as MarketsKey))
    }
    // A just-created agent may not be in the Host overlay yet: refresh the
    // catalog before the enable write names its slug.
    try {
      await expertCatalogSync.syncNow()
    } catch (error) {
      console.warn('[markets] could not refresh the expert catalog before summon:', error)
    }
    // A local-execution expert's installed package auto-updates to a newly
    // published version before the summon uses its instructions. A failed
    // update keeps the previous active version and does not block the summon.
    if (result.agent.agentKind === 'local-execution' && hasDownloadableLocalPackage(result.agent.localPackage)) {
      try {
        const summary = await autoSyncLocalPackages([result.agent])
        const firstFailure = summary.failed[0]
        if (firstFailure !== undefined) {
          console.warn(`[markets] could not auto-sync local expert package for ${firstFailure.name}: ${firstFailure.reason}`)
        }
      } catch (error) {
        console.warn('[markets] could not auto-sync the local expert package before summon:', error)
      }
    }
    // The Host overlay resolves slug collisions (a managed agent may collide
    // with a seeded catalog slug), so use the slug the Host actually assigned
    // to this agent instead of the locally derived one.
    let canonicalSlug: string | undefined
    const remote = ctx.get('remote.sdkworkExperts') as AgencyExpertsRemote | undefined
    if (typeof remote?.getCatalog === 'function') {
      try {
        const catalog = await remote.getCatalog()
        if (catalog !== undefined && catalog.ok && catalog.value !== undefined) {
          canonicalSlug = catalogSlugForAgent(catalog.value.experts, result.agent.agentId)
        }
      } catch (error) {
        console.warn('[markets] could not read the refreshed expert catalog:', error)
      }
    }
    return {
      ...selection,
      slug: canonicalSlug ?? (selection.slug.trim() === '' ? result.agent.slug : selection.slug),
      agentId: result.agent.agentId,
      agentKind: result.agent.agentKind,
      source: 'agent',
      emoji: selection.emoji === undefined && result.agent.emoji !== '' ? result.agent.emoji : selection.emoji,
    }
  }

  const summon = createSummonAction({
    validate: validateSummonSelection,
    enable: async (selection) => {
      const remote = ctx.get('remote.sdkworkExperts') as AgencyExpertsRemote | undefined
      if (remote === undefined) throw new Error(t('experts.summon.failed.remoteUnavailable'))
      if (selection.kind === 'team') await enableTeam(remote, selection.slug)
      else await enableExpert(remote, selection.slug)
    },
    openConversation,
    resolveSummon: () => ctx.get(EXPERT_SUMMON_SERVICE) as AgencyExpertSummon | undefined,
    focus: focusSummonedComposer,
    fail: (failure) => { summonToast.report(summonFailureMessage(failure)) },
    warn: (message, detail) => { console.warn(message, detail) },
  })

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'sdkwork-skills.toast',
    locale: NS,
    inject: () => ({ hooks: skillsToast.hooks, dismiss: skillsToast.dismiss }),
  }, SkillsToast))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'sdkwork-summon.toast',
    locale: NS,
    inject: () => ({ hooks: summonToast.hooks, dismiss: summonToast.dismiss }),
  }, SummonToast))

  ctx.slots.inject('sidebar.actions', () => ctx.slots.register({
    name: 'sidebar.actions',
    id: SIDEBAR_ENTRY_ID,
    // Behind Automation; the demand-hall entry (order 51) sits below.
    order: 40,
    // The Sidebar settings page lists this entry by this label; the row's own
    // copy comes from the component.
    label: () => ctx.locale.bind(NS)('mode.markets'),
    locale: NS,
    inject: (): MarketsActionInjected => ({
      // Open the market inside the code surface AND select this row: the rail
      // selection stays `code` while the market page renders in the center
      // column, and the entry that put it there is the one shown as current.
      setMode: () => { ctx.layout.selectPanelSource(SIDEBAR_ENTRY_ID, 'markets') },
    }),
  }, MarketsAction))

  ctx.slots.inject('mode.page', function* () {
    yield ctx.slots.register({
      name: 'mode.page',
      key: 'markets',
      locale: NS,
      // The seven seats the upstream Plugins page declared. This page is the
      // plugin surface's only declarer in a fork composition — the composition
      // hides `ui-plugin-manager` while this row runs — so the seats must be
      // declared here: a seat exists only once someone declares it, and the
      // registrants — the host-plane configuration pages, and any bundle that
      // ships a form of its own — have nowhere to land otherwise.
      children: {
        'plugins.item': { kind: 'list', scope: 'root' },
        'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
        'plugins.row.config': { kind: 'keyed', scope: 'root' },
        'plugins.bundle.activation': { kind: 'keyed', scope: 'root' },
        'plugins.detail.actions': { kind: 'list', scope: 'root' },
        'plugins.detail.badge': { kind: 'list', scope: 'root' },
        'plugins.detail.section': { kind: 'list', scope: 'root' },
        // The Connectors built-in view's seat only. That view declares the tab's
        // own children (`connectors.actions`, `connectors.custom`) itself: a slot
        // has exactly one declarer, so declaring them here too fails at
        // registration with "slot is already declared".
        'connectors.builtin': { kind: 'single', scope: 'root' },
        // The Connectors header's add dropdown, contributed by the connectors
        // package so its add and import dialogs stay package-owned.
        'connectors.add': { kind: 'single', scope: 'root' },
      },
      inject: (): MarketsPageInjected => ({
        mode: 'markets',
        dispatchPrompt,
        store,
        ledger,
        configForms,
        onConfigure,
        bundleRequest: pluginNavigation.hooks.bundleRequest,
        onBundleRequestHandled: () => { pluginNavigation.handled() },
        expertsRequest: expertsEntry.hooks.expertsRequest,
        onExpertsRequestHandled,
        expertsCatalog,
        mineExperts,
        onUseExpert: useExpert,
        onSummonExpert: (expert) => {
          summon({
            kind: 'expert',
            slug: expert.slug,
            name: expertDisplayName(expert),
            emoji: expert.emoji,
            ...(expert.agentId === undefined || expert.agentId.trim() === '' ? {} : { agentId: expert.agentId }),
          })
        },
        onSummonAgent: (agent: SummonableManagedAgent) => {
          summon({
            kind: 'expert',
            slug: agent.slug,
            name: agent.name,
            emoji: agent.emoji,
            agentId: agent.agentId,
            agentKind: agent.agentKind,
            source: 'agent',
          })
        },
        onUseTeam: (team) => {
          summon({ kind: 'team', slug: team.teamId, name: team.name })
        },
        resolveTeamAvatarUrl: driveUri => adapter.resolveTeamAvatarUrl(driveUri),
        mcpConnectorPanel,
        connectorBridge,
        hooks: adapter.hooks,
        skillsCatalog: adapter.skillsCatalog,
        requestSignIn: () => { adapter.requestSignIn() },
        onSkillAdded: (name) => { skillsToast.report({ kind: 'added', name }) },
        onSkillImported: (name) => { skillsToast.report({ kind: 'imported', name }) },
        onSkillAddFailed: (detail) => {
          skillsToast.report({ kind: 'failed', ...(detail === undefined ? {} : { detail }) })
        },
        // "Try it" opens a blank conversation with the skill in its composer,
        // unsent: the reader sees the skill reference in the input box and
        // finishes the sentence. Before opening anything, confirm against the
        // Host's live catalog that this exact name is user-invocable in the
        // target conversation; otherwise the draft would be plain text that
        // cannot be selected. The catalog entry supplies the canonical name.
        onTrySkill: async (skill, identity) => {
          const sessionId = ctx.sessions.list.getSnapshot().current
          let listed
          try {
            listed = sessionId === undefined
              ? await ctx.remote.skills.list({ scope: 'all' })
              : await ctx.remote.skills.list({ sessionId })
          } catch {
            return false
          }
          if (!listed.ok) return false
          const registered = resolveRegisteredSkill(listed.value.skills, skill, identity)
          if (registered === undefined) return false
          const draft = skillTryDraft(t, skill, registered)
          const opener = ctx.get('uiWorkspace') as MarketDraftOpener | undefined
          if (opener === undefined) {
            // A composition without the Workspace surface still gets the request
            // through: the same text leaves as a sent prompt.
            dispatchPrompt(draft)
            return true
          }
          ctx.layout.setMode('code')
          opener.startSession(undefined, { prompt: draft, whenDraftExists: 'replace' })
          return true
        },
        onEditInstalledSkill: (item) => {
          dispatchPrompt(editInstalledSkillPrompt(t, item))
        },
        onOpenInstalledFolder: (item) => {
          void ctx.remote.desktopFiles.open({ path: item.entry.directory }).then((result) => {
            if (!result.ok) console.warn('[markets] could not open the installed skill folder:', result)
          }).catch((reason: unknown) => {
            console.warn('[markets] could not open the installed skill folder:', reason)
          })
        },
      }),
    }, MarketsPage)
    // The entry registers the page itself, never a wrapper: the page owns both
    // its content and its child seats, and a component between the entry and the
    // page splits that ownership (packages/client/AGENTS.md, "The SDKWork market
    // is one surface").
    // The other half of the contract this page took over: `pluginNavigation` is
    // provided beside the declaration and disposed with it, exactly as upstream
    // provided it beside its own page registration, so an upstream consumer
    // (voice input opens its bundle's configuration through it) keeps working
    // without knowing which plugin owns the surface.
    yield ctx.reflect.provide('pluginNavigation', {
      openList: () => {
        ctx.layout.selectPanelSource(SIDEBAR_ENTRY_ID, 'markets')
      },
      openItem: () => {
        ctx.layout.selectPanelSource(SIDEBAR_ENTRY_ID, 'markets')
      },
      openSection: () => {
        ctx.layout.selectPanelSource(SIDEBAR_ENTRY_ID, 'markets')
      },
      openBundle: (packageName: string) => {
        // The request opens the page from somewhere else (voice input), not
        // from this row: the page opens, and the row is what the column will
        // show, so it carries the selection the same way a press does.
        ctx.layout.selectPanelSource(SIDEBAR_ENTRY_ID, 'markets')
        pluginNavigation.publish(packageName)
      },
    })
  })
}
