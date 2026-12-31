// @vitest-environment jsdom
/**
 * Markets page spec: the page is public — it renders its catalog chrome
 * without any IAM gate face — the header renders the four market categories
 * with Experts selected first plus the per-category search field, the storefront
 * categories land on their cloud catalog (Skills and Connectors lead their chip
 * rows with it; Experts is that catalog), the Plugins tab lands on the community
 * SDKWork Plugins catalog, the Plugins tab carries
 * the add affordance (create-plugin dispatch / source install), the Skills
 * tab carries its own row of tools (search, installed filter, and the
 * find-skills / import-skill / skill-creator add menu), the other tabs keep
 * the inert my-catalog affordance, and switching tabs swaps the active panel
 * marker, the category's empty notice, and the tools' copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { SessionListState, WorkspaceListState } from '@deepseek-ai/dsh-client-runtime/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps, HostObservable, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  BundleInfo, ChangeResult, PluginInstallCancellation, PluginInventoryEntry,
  PluginSpecInspection,
} from '@deepseek-ai/dsh-api-remotes/client'
import { MarketsPage, type MarketsPageProps } from '../src/client/MarketsPage.tsx'
import type { MarketsHostRenderSnapshot } from '../src/client/marketsHost.ts'
import type { SkillsCatalogActions } from '../src/client/SkillsCatalogPage.tsx'
import type { ExpertsCatalogActions } from '../src/client/ExpertsCatalogPage.tsx'
import type { ConfigLedger, OfficialItem } from '../src/client/configItems.ts'
import type { MarketsConfigForms } from '../src/client/settingsForms.ts'
import { emptyInstallSession, type PluginStore, type PluginReadState, type PluginStoreState } from '../src/client/pluginStore.ts'
import { createPluginNavigation, type MarketsPluginNavigation } from '../src/client/plugin-navigation.ts'
import { createExpertsEntry, type ExpertsEntry } from '../src/client/expertsEntry.ts'
const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())

// The embedded SDKWork market page is mocked: its panel copy is rendered
// verbatim so assertions read the page contract without the App Store stack.
vi.mock('../src/client/marketsHost.ts', async () => {
  return {
    MarketsApp: ({ page, t, searchQuery }: {
      page: string
      t: (key: string) => string
      searchQuery?: string
    }) => (
      <div
        data-testid={`markets-app-${page}`}
        {...(searchQuery === undefined ? {} : { 'data-search-query': searchQuery })}
      >
        Market surface {page} {t(`panel.${page}.empty`)}
      </div>
    ),
    // The catalog double stands in for the real panel: it takes the header's
    // search query, publishes the count the header chip reads, and takes the
    // import request the header's add menu raises, so the page contract can be
    // asserted without the SDK.
    SkillsCatalogSurface: ({
      searchQuery, importRequest, installedOpen, onCloseInstalled, t, onInstalledCountChange, onFavoriteCountChange,
      favoritesOpen, onCloseFavorites, onImported,
    }: {
      searchQuery?: string
      importRequest?: number
      installedOpen?: boolean
      onCloseInstalled?: () => void
      t: (key: string) => string
      onInstalledCountChange: (count: number) => void
      onFavoriteCountChange?: (count: number) => void
      favoritesOpen?: boolean
      onCloseFavorites?: () => void
      onImported?: (imported: { name: string }) => void
    }) => (
      <div
        data-testid="markets-app-skills"
        data-import-request={String(importRequest ?? 0)}
        data-installed-open={String(installedOpen ?? false)}
        data-favorites-open={String(favoritesOpen ?? false)}
        {...(searchQuery === undefined ? {} : { 'data-search-query': searchQuery })}
      >
        Market surface skills {t('panel.skills.empty')}
        <button type="button" onClick={() => { onInstalledCountChange(3) }}>catalog.report.installed</button>
        <button type="button" onClick={() => { onFavoriteCountChange?.(2) }}>catalog.report.favorites</button>
        <button type="button" onClick={() => { onImported?.({ name: 'soe-state-grid' }) }}>catalog.report.imported</button>
        {installedOpen === true && onCloseInstalled !== undefined && (
          <button type="button" onClick={onCloseInstalled}>catalog.back.market</button>
        )}
        {favoritesOpen === true && onCloseFavorites !== undefined && (
          <button type="button" onClick={onCloseFavorites}>catalog.back.favorites</button>
        )}
      </div>
    ),
    // The cloud expert catalog double stands in for the real page: it renders
    // the search text the header owns and offers the use and summon actions, so
    // the page contract can be asserted without the Agents App SDK.
    ExpertsCatalogSurface: ({ searchQuery, onUseExpert, onSummonExpert, onUseTeam, t }: {
      searchQuery?: string
      onUseExpert: (expert: { slug: string; name: string }) => void
      onSummonExpert: (expert: { slug: string; name: string }) => void
      onUseTeam: (team: { teamId: string; name: string }) => void
      t: (key: string) => string
    }) => (
      <div
        data-testid="markets-app-experts"
        {...(searchQuery === undefined ? {} : { 'data-search-query': searchQuery })}
      >
        Market surface experts {t('panel.experts.empty')}
        <button
          type="button"
          onClick={() => { onUseExpert({ slug: 'engineering-code-reviewer', name: '代码审查专家' }) }}
        >
          catalog.use.expert
        </button>
        <button
          type="button"
          onClick={() => { onSummonExpert({ slug: 'engineering-code-reviewer', name: '代码审查专家' }) }}
        >
          catalog.summon.expert
        </button>
        <button type="button" onClick={() => { onUseTeam({ teamId: 'team-product', name: '产品评审团' }) }}>
          catalog.use.team
        </button>
      </div>
    ),
    SdkworkPluginsMarketplace: (props: {
      searchQuery: string
      onSearchChange: (value: string) => void
      onManage: () => void
      onAdd: () => void
      onSectionChange: (section: 'plugins' | 'skills' | 'partners') => void
    }) => (
      <div data-sdkwork-marketplace="" data-catalog-query={props.searchQuery}>
        <button type="button" onClick={() => { props.onSectionChange('plugins') }}>market.plugins</button>
        <button type="button" onClick={() => { props.onSectionChange('skills') }}>market.skills</button>
        <button type="button" onClick={() => { props.onSectionChange('partners') }}>market.partners</button>
      </div>
    ),
  }
})

// The embedded SDKWork create-expert flow is mocked for the same reason: the
// my-experts body renders without the Agents PC stack.
vi.mock('../src/client/expertsHost.tsx', () => ({
  useExpertsCreateConfigured: () => false,
  ExpertsCreateDialog: () => <div data-experts-dialog="" />,
  ExpertsCreateEditor: () => <div data-experts-editor="" />,
}))

afterEach(() => { cleanup() })

/** The dispatch double: records the composed prompts. */
const dispatchPrompt = vi.fn()

/** The installed tab's configure double: records the configured rows. */
const onConfigure = vi.fn()
/** The catalog's use actions: the page hands each card's click through. */
const onUseExpert = vi.fn()
const onSummonExpert = vi.fn()
const onUseTeam = vi.fn()
/**
 * The cloud expert catalog's reads. The surface is doubled above, so these
 * never run; they exist so the page's injected face stays type-checked against
 * the real action shape.
 */
const expertsCatalogDouble: ExpertsCatalogActions = {
  listDivisions: async () => ({ items: [] }),
  listExperts: async () => ({ items: [] }),
  listTeams: async () => ({ items: [] }),
  listCollections: async () => ({ items: [] }),
}
/**
 * The MCP connector's panel snapshot: the page the plugin serves, resolved the
 * way the page resolves it (the Connectors tab frames it; it draws no catalog
 * of its own).
 */
const connectorPanelSnapshot = { src: '/mcp-connector/ui/' }
/** The connector's host-side callbacks: the market page hands them through. */
const connectorBridge = {
  workspaceContext: () => null,
  workspaceOptions: () => [],
  startSession: () => {},
}
/** The page's `pluginNavigation` request ledger, recreated per render. */
let navigation: MarketsPluginNavigation
/** The page's acknowledgement double: records that a request was consumed. */
const onBundleRequestHandled = vi.fn()
/** The page's Experts landing ledger, recreated per render. */
let expertsEntry: ExpertsEntry
/** The page's Experts acknowledgement double: records that a request was consumed. */
const onExpertsRequestHandled = vi.fn()
const handleExpertsRequest = (): void => {
  expertsEntry.handled()
  onExpertsRequestHandled()
}

// The doubles are module-level; clear the per-test tally.
beforeEach(() => {
  dispatchPrompt.mockClear()
  requestSignIn.mockClear()
  onSkillAdded.mockClear()
  onSkillImported.mockClear()
  onSkillAddFailed.mockClear()
  onConfigure.mockClear()
  onBundleRequestHandled.mockClear()
  onExpertsRequestHandled.mockClear()
  clearStoreDoubles()
})

/** Empty global standard-kit hooks (the page reads none). */
function emptySessions() {
  const store = createSnapshotStore<SessionListState>({
    ids: [],
    byId: {},
    current: undefined,
    phase: 'ready',
    subagentsByParent: {},
    jobsBySession: {},
    currentAddress: undefined,
  })
  return bindSnapshotSelector(store)
}

function emptyWorkspaces() {
  const store = createSnapshotStore<WorkspaceListState>({
    items: [],
    archivedSessionIds: [],
    state: 'idle',
    phase: 'pending',
    error: null,
    baselinesReady: false,
    recentWorkspaceId: undefined,
  })
  return bindSnapshotSelector(store)
}

/** Empty pending-interaction source (the page reads none). */

/** Locale seat stand-in: keys render verbatim so assertions read the contract.
 * Parameters are appended, so a case that cares about the value a key was
 * given (an install's settled bundle name) can assert on it directly. */
const t = ((key: string, params?: Record<string, string>) => (
  params === undefined ? key : `${key}(${Object.values(params).join(',')})`
)) as MarketsPageProps['t']

/** What one interpolated key rendered, for assertions on the parameters. */
function spelled(key: string, ...values: string[]): string {
  return `${key}(${values.join(',')})`
}

/** The page reads none of the standard hooks; supply empty kit. */
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = sel => sel({ activePanelId: null })
const standard = {
  ...allowAllAccess,
  useContextMenu: contextMenuHook(),
  useSessions: emptySessions(), useWorkspaces: emptyWorkspaces(),
  useSessionStatus,
  useSessionRetainInfo: () => undefined,
  usePanelInfo, useResource,
}

/**
 * The plugin store double: the market panel reads one published state and
 * writes through the store, so the spec drives it exactly as the plugin
 * would — a read that answers the inventory plus the manager's roster and
 * bundles, and write doubles whose answers decide what the panel reports.
 *
 * The write seats are typed with their real signatures (not `ReturnType<typeof
 * vi.fn>`, which widens to `Mock<Procedure | Constructable>`) so a test can
 * program an answer with `.mockResolvedValue` and still call the seat.
 */
interface StoreDoubles {
  /** Register the answer to the entry-roster write. */
  setPluginEnabled: Mock<(id: string, enabled: boolean) => Promise<ChangeResult>>
  /** Register the answer to the bundle-layer write. */
  setBundleEnabled: Mock<(name: string, enabled: boolean) => Promise<ChangeResult>>
  /** Register the answer to the bundle uninstall. */
  removeBundle: Mock<(name: string) => Promise<ChangeResult>>
  /** Register the answer to the pre-install inspection. */
  inspect: Mock<(spec: string) => Promise<PluginSpecInspection>>
  /** Register the answer to the install run. */
  installBundle: Mock<(spec: string) => Promise<ChangeResult>>
  /** Register the answer to the run cancellation. */
  cancelInstall: Mock<() => Promise<PluginInstallCancellation>>
  /** How many times the panel asked for a re-read. */
  refreshes: number
}

function makeStoreDoubles(): StoreDoubles {
  return {
    setPluginEnabled: vi.fn(),
    setBundleEnabled: vi.fn(),
    removeBundle: vi.fn(),
    inspect: vi.fn(),
    installBundle: vi.fn(),
    cancelInstall: vi.fn(),
    refreshes: 0,
  }
}

let storeDoubles: StoreDoubles = makeStoreDoubles()

/** Reset the write doubles to their default applied answers. */
function clearStoreDoubles(): void {
  storeDoubles = makeStoreDoubles()
  storeDoubles.setPluginEnabled.mockResolvedValue(
    { changed: true, application: 'applied', stage: 'enable', target: 'include:shell' })
  storeDoubles.setBundleEnabled.mockResolvedValue(
    { changed: true, application: 'applied', stage: 'enable', target: 'b1' })
  storeDoubles.removeBundle.mockResolvedValue(
    { changed: true, application: 'applied', stage: 'remove', target: 'b1' })
  storeDoubles.inspect.mockResolvedValue({ status: 'accepted', kind: 'registry', name: 'demo-plugin', bundle: true, registry: null })
  storeDoubles.installBundle.mockResolvedValue(
    { changed: true, application: 'applied', stage: 'enable', target: 'demo-plugin', bundle: 'demo-plugin' })
  storeDoubles.cancelInstall.mockResolvedValue({ status: 'cancelled' })
}

/** The installed double: one removable layer with two declared rows, one locked. */
const bundleFixtures = [
  {
    name: 'demo-bundle', version: '1.2.3', description: 'A demo bundle', enabled: true,
    installed: true, optional: false, removable: true,
    // What the Host answers for a bundle the profile already holds, install
    // target included: the card must read as installed, never offer it again.
    installTarget: { spec: 'demo-bundle@1.2.3', version: '1.2.3' },
    rows: [
      { rowId: 'demo.row.one', moduleName: '@deepseek-ai/dsh-host-shell', entryId: 'include:shell' },
      { rowId: 'demo.row.two', moduleName: '@deepseek-ai/dsh-host-files' },
    ],
    overrides: ['base.row'],
  },
  {
    name: 'locked-bundle', enabled: false, installed: true, optional: false, removable: false,
    readOnlyReason: 'management-required', rows: [], overrides: [],
  },
  // An Official catalog entry the profile has not installed yet: the Host
  // lists it as missing, with no version and no removal right, and the card
  // installs it from the target the Host read for it.
  {
    name: 'catalog-bundle', description: 'A catalog bundle', enabled: false, installed: false, optional: false,
    availability: 'missing', removable: false, rows: [], overrides: [],
    installTarget: { spec: 'catalog-bundle@0.9.0', version: '0.9.0' },
  },
  // A catalog entry this deployment cannot install: the Host reports why and
  // offers no target, so the card states that instead of a dead dialog.
  {
    name: 'unsupported-bundle', enabled: false, installed: false, optional: false,
    availability: 'missing', removable: false, rows: [], overrides: [],
    listedByDefault: false, error: { code: 'unsupported-platform' },
  },
  // The installation ships this one for the person to switch on: the official
  // group's only member, and the other half of the upstream split.
  {
    name: 'shipped-bundle', version: '0.4.0', description: 'A bundle the installation ships',
    enabled: false, installed: false, optional: true, removable: false, rows: [], overrides: [],
  },
  // A built-in profile bundle: filtered out before either group's predicate,
  // exactly as the upstream page filters it.
  {
    name: '@deepseek-ai/dsh-base', enabled: true, installed: true, optional: false, removable: false,
    rows: [], overrides: [],
  },
] as unknown as BundleInfo[]

/** Build the store double the page reads and writes through. */
function makeStore(
  managementAvailable = true,
  bundles: readonly BundleInfo[] = bundleFixtures,
  read: PluginReadState = {
    status: 'ready',
    snapshot: {
      inventory: { entries: [...inventoryEntries] },
      rows: managerRows as never,
      bundles: bundles,
      managementAvailable,
    },
  },
): PluginStore {
  const listeners = new Set<() => void>()
  let state: PluginStoreState = { read, install: undefined }
  const publish = (): void => { for (const listener of [...listeners]) listener() }
  return {
    refresh: async () => { storeDoubles.refreshes += 1 },
    getSnapshot: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    setPluginEnabled: (...args) => storeDoubles.setPluginEnabled(...args),
    updatePlugin: async () => {},
    removePlugin: async () => {},
    setBundleEnabled: (...args) => storeDoubles.setBundleEnabled(...args),
    removeBundle: (...args) => storeDoubles.removeBundle(...args),
    openInstall: (spec) => { state = { ...state, install: emptyInstallSession(spec ?? '') }; publish() },
    closeInstall: () => { state = { ...state, install: undefined }; publish() },
    editInstallSpec: (spec) => {
      if (state.install === undefined) return
      state = { ...state, install: { ...state.install, spec } }
      publish()
    },
    inspectInstall: async () => {
      const install = state.install
      if (install === undefined) return
      const answer = await storeDoubles.inspect(install.spec)
      state = {
        ...state,
        install: answer.status === 'refused'
          ? { ...install, phase: 'ready', problem: { problem: answer.problem, reason: answer.reason } }
          : { ...install, phase: 'ready', inspection: answer },
      }
      publish()
    },
    // The double mirrors the real store: a single Install both inspects and
    // installs, so the dialog's one button reproduces the upstream behavior.
    runInstall: async (_approvedBuilds) => {
      const install = state.install
      if (install === undefined) return
      const spec = install.spec.trim()
      if (spec === '' || install.phase === 'checking') return
      if (install.phase === 'installing' || install.phase === 'cancelling' || install.phase === 'applying') return
      state = { ...state, install: { ...install, phase: 'checking', problem: undefined, inspection: undefined, detail: undefined, log: [] } }
      publish()
      const inspection = await storeDoubles.inspect(spec)
      if (inspection.status === 'refused') {
        state = { ...state, install: { ...install, phase: 'ready', problem: { problem: inspection.problem, reason: inspection.reason } } }
        publish()
        return
      }
      state = {
        ...state,
        install: { ...install, phase: 'installing', inspection: inspection, pendingBuilds: undefined, detail: undefined, log: [] },
      }
      publish()
      const result = await storeDoubles.installBundle(spec)
      state = {
        ...state,
        install: result.application === 'failed'
          ? { ...state.install!, phase: 'failed', detail: result.error?.diagnostic, pendingBuilds: result.pendingBuilds }
          : { ...state.install!, phase: 'done', bundle: result.bundle },
      }
      publish()
    },
    cancelInstall: async () => {
      const install = state.install
      if (install === undefined) return
      const answer = await storeDoubles.cancelInstall()
      state = {
        ...state,
        install: answer.status === 'cancelled'
          ? { ...install, phase: 'cancelled' }
          : { ...install, phase: 'failed', detail: answer.status },
      }
      publish()
    },
    dispose: () => { listeners.clear() },
  }
}

/** The store the current render reads through (rebuilt per `page()` call). */
let store: PluginStore

/** The official/installed tabs' doubles: an inventory answering two entries (one
 * enabled cloud module, one disabled local path) and a settings resolver that
 * makes the `shell` module configurable. */
/**
 * The namespaces this deployment serves. A row is configurable when the Host
 * answers for the entry's OWN id with the composition-only `include:` marker
 * removed — never when its module name merely looks like a namespace, which is
 * the guess that both missed served entries and matched entries that own
 * nothing.
 */
const servedNamespaces: readonly string[] = ['shell']

/**
 * The running tree the page reads: a host-plane entry the Loader composed
 * under `include:` (so its namespace is the bare id `shell`), and a disabled
 * local module the deployment serves nothing for.
 */
const inventoryEntries = [
  { entryId: 'include:shell', moduleName: '@deepseek-ai/dsh-host-shell', enabled: true, fiberPhase: 'active' },
  { entryId: 'include:local-plugin', moduleName: './packages/local-plugin', enabled: false, fiberPhase: null },
  // The page only reads and echoes entry ids back, so the doubles skip the
  // Loader's PluginEntryId branding.
] as unknown as readonly PluginInventoryEntry[]

/**
 * The manager's roster for the same two rows: the shell entry is addressable
 * through the profile patch, the local one is not (the deployment protects
 * it), so its switch must render locked rather than offering a write the
 * manager would refuse.
 */
const managerRows = [
  { entryId: 'include:shell', moduleName: '@deepseek-ai/dsh-host-shell', enabled: true, fiberPhase: 'active', patchId: 'include:shell' },
  { entryId: 'include:local-plugin', moduleName: './packages/local-plugin', enabled: false, fiberPhase: null, readOnlyReason: 'management-required' },
]

/**
 * The configuration entries the deployment registers on `plugins.item`: the
 * same host-plane namespaces the upstream Plugins page lists under Official
 * (`Shell`, `Agent loop`, `Subagent`, `Web search`). They carry no switch —
 * they are configuration pages, not bundles.
 */
const itemFixtures: readonly OfficialItem[] = [
  { id: 'bash', label: 'Shell' },
  { id: 'agent-loop', label: 'Agent loop' },
  { id: 'subagent', label: 'Subagent' },
  { id: 'web-search', label: 'Web search' },
]

/** One configuration entry's own one-liner, keyed by its registration id. */
const itemSummaries: Readonly<Record<string, string>> = {
  bash: 'Configure the shell the agent runs commands in.',
  'agent-loop': 'Configure how the agent loops.',
  subagent: 'Configure subagents.',
  'web-search': 'Configure the web search provider.',
}

/** The Host's form resolver double: the served namespaces, and no page forms. */
function configFormsDouble(served: readonly string[]): MarketsConfigForms {
  return {
    useServedNamespaces: () => served,
    servedNamespaces: () => served,
    // The registered views in this spec are stubs that ignore the Host form,
    // so the resolver never has to answer one.
    pageForm: () => undefined,
  }
}

/** The ledger double: the configuration items, plus whichever keyed seats a case registers. */
function ledgerDouble(items: readonly OfficialItem[], registered: {
  bundles?: readonly string[]
  rows?: readonly string[]
} = {}): HostObservable<ConfigLedger> {
  const snapshot: ConfigLedger = {
    items,
    bundles: new Set(registered.bundles ?? []),
    rows: new Set(registered.rows ?? []),
  }
  return { getSnapshot: () => snapshot, subscribe: () => () => {} }
}

/** Host and Skills doubles: page tests do not execute the catalog requests. */
const hostSnapshot: MarketsHostRenderSnapshot = {
  environmentRevision: 1,
  identityKey: 'test-user',
  apiBaseUrl: 'https://fixture.example',
  accessToken: '',
  locale: 'en',
  colorScheme: 'light',
  session: null,
  authenticated: true,
}
const skillsCatalog: SkillsCatalogActions = {
  listMarketplace: vi.fn<SkillsCatalogActions['listMarketplace']>(),
  listCategories: vi.fn<SkillsCatalogActions['listCategories']>(),
  listInstallations: vi.fn<SkillsCatalogActions['listInstallations']>(),
  listArtifacts: vi.fn<SkillsCatalogActions['listArtifacts']>(),
  createInstallation: vi.fn<SkillsCatalogActions['createInstallation']>(),
}
const requestSignIn = vi.fn()
const onSkillAdded = vi.fn()
const onSkillImported = vi.fn()
const onSkillAddFailed = vi.fn()

function page(options: {
  managementAvailable?: boolean
  bundles?: readonly BundleInfo[]
  items?: readonly OfficialItem[]
  /** The namespaces the Host serves. `['shell']` unless a case says otherwise. */
  served?: readonly string[]
  /** Which keyed configuration seats register, for the two keyed page forms. */
  registered?: { bundles?: readonly string[]; rows?: readonly string[] }
  /**
   * A marked locale seat for the one case that must tell a looked-up label
   * from a rendered key: the default seat is an identity, so it cannot.
   */
  translate?: MarketsPageProps['t']
  /** The store read the market gate branches on. A ready read by default. */
  read?: PluginReadState
  /** Leave the Plugins tab on the new SDKWork market view instead of entering plugin management. */
  startOnMarketplace?: boolean
  /** Stay on the page's own landing tab (Experts) instead of entering the Plugins surface. */
  onLanding?: boolean
  /**
   * Whether the host holds a usable user session. True by default: the
   * catalogs mount. A signed-out build renders the sign-in face instead.
   */
  authenticated?: boolean
  /**
   * Whether the MCP connector plugin registered its panel. True by default for
   * the same reason: the Connectors tab frames the page that plugin serves, and
   * a case that says false exercises the notice a deployment without the row
   * shows. `'loading'` leaves the presence probe in flight.
   */
  connector?: boolean | 'loading'
} = {}) {
  store = makeStore(
    options.managementAvailable ?? true,
    options.bundles ?? bundleFixtures,
    options.read,
  )
  const items = options.items ?? itemFixtures
  navigation = createPluginNavigation()
  expertsEntry = createExpertsEntry({
    openPanel: () => {},
    dispatchPrompt,
    createPrompt: () => 'create expert',
  })
  const view = render(
    <MarketsPage
      {...standard}
      mode="markets"
      t={options.translate ?? t}
      dispatchPrompt={dispatchPrompt}
      useHostSnapshot={bindSnapshotSelector(createSnapshotStore({
        ...hostSnapshot,
        authenticated: options.authenticated ?? true,
      }))}
      skillsCatalog={skillsCatalog}
      requestSignIn={requestSignIn}
      onSkillAdded={onSkillAdded}
      onSkillImported={onSkillImported}
      onSkillAddFailed={onSkillAddFailed}
      store={store}
      ledger={ledgerDouble(items, options.registered)}
      configForms={configFormsDouble(options.served ?? servedNamespaces)}
      onConfigure={onConfigure}
      // The `pluginNavigation` request the page consumes: a case that opens a
      // bundle through the service publishes here, exactly as the plugin does.
      bundleRequest={navigation.hooks.bundleRequest}
      onBundleRequestHandled={onBundleRequestHandled}
      // The composer's Experts landing ledger: a case that picks an expert
      // entry publishes here, exactly as `ctx.marketsExperts` does.
      expertsRequest={expertsEntry.hooks.expertsRequest}
      onExpertsRequestHandled={handleExpertsRequest}
      // The cloud expert catalog's reads and its use/summon actions: the
      // surface is doubled above, so these only have to satisfy the page's
      // contract.
      expertsCatalog={expertsCatalogDouble}
      onUseExpert={onUseExpert}
      onSummonExpert={onSummonExpert}
      onUseTeam={onUseTeam}
      // The connector's panel source: present by default (the shipped
      // composition mounts the row), so the Connectors tab frames the page the
      // plugin serves; a case that says false exercises the unavailable notice.
      mcpConnectorPanel={{
        getSnapshot: () => {
          if (options.connector === 'loading') return undefined
          return options.connector === false ? null : connectorPanelSnapshot
        },
        subscribe: () => () => {},
      }}
      connectorBridge={connectorBridge}
      // The child seats' render face: the page asks for each configuration
      // entry's own `summary`/`page` view, for a bundle's or a row's own form,
      // and for the detail contributions — exactly as the real props face
      // does. The stub names the view it was asked for so a case can assert
      // that an open page really drew the registrant's body.
      renderSlot={(slot, params, opts) => {
        if (slot === 'plugins.item') {
          const id = (opts as { only?: string }).only ?? ''
          return (params as { view?: string }).view === 'page' ? `page:${id}` : itemSummaries[id]
        }
        // The activation seat's owner props are what makes the guidance
        // actionable, so the double renders its two callbacks as controls.
        if (slot === 'plugins.bundle.activation') {
          const owner = params as Partial<PropsRuntime<'plugins.bundle.activation'>>
          return (
            <div data-activation={owner.packageName}>
              <button type="button" data-activation-dismiss onClick={owner.onDismiss}>dismiss</button>
              <button type="button" data-activation-open onClick={owner.onOpenDetails}>open</button>
            </div>
          )
        }
        // The connector add dropdown's owner labels are asserted through data
        // attributes; the real control lives in the connectors package.
        if (slot === 'connectors.add') {
          const owner = params as { label: string; addLabel: string; importLabel: string }
          return (
            <span
              data-connector-add-stub=""
              data-add-label={owner.addLabel}
              data-import-label={owner.importLabel}
            >
              {owner.label}
            </span>
          )
        }
        const key = (opts as { entryKey?: string } | undefined)?.entryKey
        return `${slot}:${key ?? 'root'}`
      }}
    />,
  )
  // The page lands on Experts; this suite's subject is the Plugins surface, so
  // every case enters it first. A case that says `onLanding` stays where the
  // page put itself.
  if (options.onLanding !== true) {
    const pluginsTab = view.container.querySelector<HTMLElement>('[data-market-tab="plugins"]')
    if (pluginsTab === null) throw new Error('the category row drew no Plugins tab')
    fireEvent.click(pluginsTab)
    if (!options.startOnMarketplace) {
      fireEvent.click(view.getByRole('button', { name: 'manage.plugins' }))
      clickPluginSubTab(view, 'official')
    }
  }
  return view
}

/** Click one row's switch by its accessible name. */
function clickRowSwitch(view: ReturnType<typeof page>, name: string): void {
  fireEvent.click(view.getByRole('switch', { name }))
}

/** Click one category tab by its verbatim key. */
function clickTab(view: ReturnType<typeof page>, name: string): void {
  let tabList = view.queryByRole('tablist', { name: 'tabs.label' })
  if (tabList === null) {
    fireEvent.click(view.getByRole('button', { name: 'plugins.manage.back' }))
    tabList = view.getByRole('tablist', { name: 'tabs.label' })
  }
  const tab = Array.from(tabList.querySelectorAll('[role="tab"]'))
    .find(candidate => candidate.textContent === name) as HTMLElement
  fireEvent.click(tab)
}

/** Click one Plugins sub-tab chip by its data-plugin-subtab id. */
function clickPluginSubTab(view: ReturnType<typeof page>, id: 'market' | 'official' | 'installed'): void {
  const chip = view.container.querySelector(`[data-plugin-subtab="${id}"]`) as HTMLElement
  fireEvent.click(chip)
}

/** The connector panel's frame, when the Connectors tab drew one. */
function connectorFrameOf(view: ReturnType<typeof page>): HTMLIFrameElement {
  const frame = view.container.querySelector<HTMLIFrameElement>('[data-mcp-connector-frame]')
  if (frame === null) throw new Error('the page drew no connector frame')
  return frame
}

/** The box the connector surface fills, so a case can see it step aside. */
function connectorFrameHostOf(view: ReturnType<typeof page>): HTMLElement {
  const host = view.container.querySelector<HTMLElement>('[data-connector-frame-host]')
  if (host === null) throw new Error('the page drew no connector frame host')
  return host
}

/**
 * Post one state report to the page as the framed connector page would.
 * @param view - the rendered page.
 * @param state - the report's members beyond its message type.
 */
function reportConnectorState(view: ReturnType<typeof page>, state: Record<string, unknown>): void {
  const frame = connectorFrameOf(view)
  act(() => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'mcp-connector:host-state', ...state },
      origin: window.location.origin,
      source: frame.contentWindow,
    }))
  })
}

/** Click one Experts sub-tab chip by its data-expert-subtab id. */

/** Wait for the official tab's bundle groups, whose cards render immediately. */
async function awaitBundleGroups(view: ReturnType<typeof page>): Promise<void> {
  await waitFor(() => {
    expect(view.container.querySelector('[data-bundle-group]')).not.toBeNull()
  })
}

/** The bundle cards of one group, in render order. */
function bundleCardsOf(view: ReturnType<typeof page>, group: 'official' | 'bundles'): HTMLElement[] {
  return Array.from(view.container.querySelectorAll<HTMLElement>(
    `[data-bundle-group="${group}"] [data-bundle]`,
  ))
}

/** The row switches of the installed tab's roster (bundle cards carry their own). */
function rowSwitches(view: ReturnType<typeof page>): HTMLElement[] {
  return Array.from(view.container.querySelectorAll<HTMLElement>('[data-plugin-module] [role="switch"]'))
}

/** The row whose module specifier ends with the given tail. */
function rowOf(view: ReturnType<typeof page>, tail: string): HTMLElement {
  const row = Array.from(view.container.querySelectorAll<HTMLElement>('[data-plugin-module]'))
    .find(candidate => candidate.getAttribute('data-plugin-module')?.endsWith(tail))
  if (row === undefined) throw new Error(`no roster row matching ${tail}`)
  return row
}

describe('MarketsPage', () => {
  it('keeps the shared four-category tabs in product order on the Experts landing', () => {
    const labels: Record<string, string> = {
      'tab.plugins': '插件',
      'tab.experts': '专家',
      'tab.skills': '技能',
      'tab.connectors': '连接器',
    }
    const view = page({
      onLanding: true,
      translate: ((key: string) => labels[key] ?? key),
    })
    expect(view.container.querySelector('[data-mode-page="markets"]')).not.toBeNull()
    // Experts leads the row and is the page's landing tab: the Plugins
    // marketplace is one tab away, not the first screen.
    expect(view.getByTestId('markets-app-experts')).toBeTruthy()
    expect(view.container.querySelector('[data-sdkwork-marketplace]')).toBeNull()
    const tabList = view.getByRole('tablist', { name: 'tabs.label' })
    const tabs = Array.from(tabList.querySelectorAll<HTMLElement>('[role="tab"]'))
    expect(tabs.map(tab => tab.textContent)).toEqual(['专家', '技能', '插件', '连接器'])
    expect(tabs.map(tab => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false'])
    // The header draws the landing category's own tools.
    expect(view.getByRole('searchbox', { name: 'search.experts' })).not.toBeNull()
    expect(view.getByRole('button', { name: 'mine.experts' })).not.toBeNull()

    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' })
    expect(tabs[1].getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tabs[1])
  })

  it('keeps the Plugins tab on the shared category row, not a toolbar of its own', () => {
    const view = page({ startOnMarketplace: true })
    expect(view.container.querySelector('[data-sdkwork-marketplace]')).not.toBeNull()
    expect(view.container.querySelector('[data-plugin-market]')).not.toBeNull()
    expect(view.container.querySelector('[data-markets-tab]')).toBeNull()
    expect(view.getByRole('searchbox', { name: 'search.market' })).not.toBeNull()
    // The catalog draws no toolbar of its own: the row above owns the search
    // and the Manage / Add pair, exactly as it does for the other categories.
    expect(view.container.querySelector('[data-market-toolbar]')).toBeNull()
    expect(view.getByRole('button', { name: 'manage.plugins' })).not.toBeNull()
    expect(view.getByRole('button', { name: 'add.aria' })).not.toBeNull()
  })

  it('routes marketplace navigation to the existing Skills and Experts pages', () => {
    const view = page({ startOnMarketplace: true })
    fireEvent.click(view.getByRole('button', { name: 'market.skills' }))
    expect(view.getByTestId('markets-app-skills')).toBeTruthy()
    fireEvent.click(view.getByRole('tab', { name: 'tab.plugins' }))
    fireEvent.click(view.getByRole('button', { name: 'manage.plugins' }))
    expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
  })

  it('opens the plugin source installer from the page Add menu', () => {
    const view = page({ startOnMarketplace: true })
    fireEvent.click(view.getByRole('button', { name: 'add.aria' }))
    fireEvent.click(view.getByRole('menuitem', { name: 'add.install.title' }))
    expect(view.getByRole('dialog', { name: 'source.title.install' })).not.toBeNull()
  })

  it('drives the catalog query from the page search field', () => {
    const view = page({ startOnMarketplace: true })
    const field = view.getByRole('searchbox', { name: 'search.market' })
    fireEvent.change(field, { target: { value: 'git' } })
    expect(field).toHaveProperty('value', 'git')
    expect(view.container.querySelector('[data-sdkwork-marketplace]')?.getAttribute('data-catalog-query'))
      .toBe('git')
  })

  it('opens plugin management as its own page with a back control and local view switch', async () => {
    const view = page({ startOnMarketplace: true })
    fireEvent.click(view.getByRole('button', { name: 'manage.plugins' }))
    expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
    expect(view.container.querySelector('[data-plugins-subtabs]')).not.toBeNull()
    const header = view.container.querySelector('[data-markets-header]') as HTMLElement
    expect(header.hasAttribute('hidden')).toBe(true)
    const back = view.getByRole('button', { name: 'plugins.manage.back' })
    expect(back.hasAttribute('data-plugins-back')).toBe(true)
    expect(view.getByRole('searchbox', { name: 'search.installed' })).not.toBeNull()

    // The two local views remain reachable from the management header.
    fireEvent.click(view.container.querySelector('[data-plugin-subtab="official"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-official-scope="official"]')).not.toBeNull()
    })
    expect(header.hasAttribute('hidden')).toBe(true)
    expect(view.getByRole('button', { name: 'plugins.manage.back' })).toBeTruthy()

    // The back control owns the return to the SDKWork plugin catalog.
    fireEvent.click(view.getByRole('button', { name: 'plugins.manage.back' }))
    expect(view.container.querySelector('[data-sdkwork-marketplace]')).not.toBeNull()
    expect(view.getByRole('button', { name: 'manage.plugins' })).not.toBeNull()
  })

  it('switches the active panel and the tools copy on tab click', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    // The Skills tab lands on its cloud catalog: the page's own search is the
    // embedded page's controlled filter, and the installed filter plus the add
    // affordance ride beside it in the same header row.
    expect(view.container.querySelector('[data-markets-tab="skills"]')!.textContent)
      .toContain('panel.skills.empty')
    expect(view.getByTestId('markets-app-skills')).toBeTruthy()
    expect(view.getByRole('searchbox', { name: 'search.skills' }).getAttribute('placeholder'))
      .toBe('search.skills')
    expect(view.container.querySelector('[data-skills-installed]')).not.toBeNull()
    expect(view.container.querySelector('[data-markets-add="skills"]')).not.toBeNull()
    expect(view.queryByRole('button', { name: 'mine.skills' })).toBeNull()

    clickTab(view, 'tab.connectors')
    // The Connectors row is the page's whole chrome: Installed opens its own
    // page, Tools stays a view chip, and the market is the implicit landing
    // view. The search field obeys the framed page and the add and refresh
    // actions sit beside it, with the framed page's own copies hidden behind
    // the host toolbar.
    expect(
      [...view.container.querySelectorAll('[data-connector-view]')].map(chip => chip.getAttribute('data-connector-view')),
    ).toEqual(['installed', 'tools'])
    expect(view.container.querySelector('[data-connector-view="market"]')).toBeNull()
    expect(view.getByRole('searchbox', { name: 'search.connectors' })).not.toBeNull()
    const add = view.container.querySelector('[data-markets-add="connectors"]') as HTMLElement
    expect(add).not.toBeNull()
    expect(add.querySelector('[data-connector-add-stub]')?.getAttribute('data-add-label'))
      .toBe('connectors.add.mcp')
    expect(add.querySelector('[data-connector-add-stub]')?.getAttribute('data-import-label'))
      .toBe('connectors.add.import')
    expect(add.textContent).toBe('connectors.add')
    expect(view.container.querySelector('[data-connector-refresh]')).not.toBeNull()
    // The official connectors are the rail's local category, not a view.
    expect(view.container.querySelector('[data-connector-category="official"]')).not.toBeNull()
    expect(view.queryByText('connectors.builtin:root')).toBeNull()
    expect(view.queryByRole('button', { name: 'mine.connectors' })).toBeNull()
    // The skills filter and add belong to the skills row, not to every category.
    expect(view.container.querySelector('[data-skills-installed]')).toBeNull()
    expect(view.container.querySelector('[data-markets-add="skills"]')).toBeNull()

    // Back to Experts restores the experts panel and tools.
    clickTab(view, 'tab.experts')
    expect(view.container.querySelector('[data-markets-tab="experts"]')!.textContent)
      .toContain('panel.experts.empty')
    expect(view.getByRole('searchbox', { name: 'search.experts' })).not.toBeNull()

    // Plugins returns directly to its SDKWork marketplace page.
    clickTab(view, 'tab.plugins')
    expect(view.container.querySelector('[data-sdkwork-marketplace]')).not.toBeNull()
    expect(view.container.querySelector('[data-markets-tab]')).toBeNull()
  })

  it('shows the skills installed count in the header and opens the installed page from it', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    const chip = view.container.querySelector('[data-skills-installed]') as HTMLElement
    // The chip renders the catalog's published count; the catalog reports it
    // when its data settles, and the page only displays the fact.
    expect(chip.textContent).toContain(spelled('skills.catalog.installedCount', '0'))
    fireEvent.click(view.getByRole('button', { name: 'catalog.report.installed' }))
    expect(chip.textContent).toContain(spelled('skills.catalog.installedCount', '3'))
    // It is a route into the installed shelf, not a filter: pressing it must
    // not narrow the catalog, or the records a person installs from would
    // disappear.
    expect(chip.tagName).toBe('BUTTON')
    expect(chip.getAttribute('aria-pressed')).toBeNull()
    expect(chip.getAttribute('aria-label')).toBe('skills.installed.open')

    // The press opens the shelf, which is a page of its own: the category row
    // and its tools step aside, and the shelf's back control is the only exit.
    const catalog = view.getByTestId('markets-app-skills')
    const header = view.container.querySelector('[data-markets-header]') as HTMLElement
    expect(catalog.getAttribute('data-installed-open')).toBe('false')
    expect(header.hasAttribute('hidden')).toBe(false)
    fireEvent.click(chip)
    expect(catalog.getAttribute('data-installed-open')).toBe('true')
    expect(header.hasAttribute('hidden')).toBe(true)
    // Leaving the shelf restores the row — and the tab it was on.
    fireEvent.click(view.getByRole('button', { name: 'catalog.back.market' }))
    expect(catalog.getAttribute('data-installed-open')).toBe('false')
    expect(header.hasAttribute('hidden')).toBe(false)
    expect(view.getByRole('tab', { name: 'tab.skills' }).getAttribute('aria-selected')).toBe('true')
  })

  it('keeps the category row when a signed-out reader presses a skills page entry', () => {
    const view = page({ authenticated: false })
    clickTab(view, 'tab.skills')
    const header = view.container.querySelector('[data-markets-header]') as HTMLElement
    const chip = view.container.querySelector('[data-skills-installed]') as HTMLElement
    fireEvent.click(chip)
    // The signed-out surface is the sign-in face, which carries no back
    // control: stepping the row aside would strand the reader.
    expect(header.hasAttribute('hidden')).toBe(false)
    expect(view.getByTestId('markets-app-skills').getAttribute('data-installed-open')).toBe('false')
    const favorites = view.container.querySelector('[data-skills-favorites]') as HTMLElement
    fireEvent.click(favorites)
    expect(header.hasAttribute('hidden')).toBe(false)
    expect(view.getByTestId('markets-app-skills').getAttribute('data-favorites-open')).toBe('false')
  })

  it('opens favourites as its own page from the header and returns to the catalog', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    const chip = view.container.querySelector('[data-skills-favorites]') as HTMLElement
    // The entry opens a page like the installed count beside it, rather than
    // narrowing the catalog in place.
    expect(chip.tagName).toBe('BUTTON')
    expect(chip.textContent).toContain('skills.favorites.title')
    expect(chip.getAttribute('aria-pressed')).toBeNull()
    expect(chip.getAttribute('aria-label')).toBe('skills.favorites.open')
    // It leads the row: the installed count follows it.
    const installed = view.container.querySelector('[data-skills-installed]') as HTMLElement
    expect(chip.compareDocumentPosition(installed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // The count is the catalog's published fact, not a local guess.
    expect(chip.textContent).toContain('0')
    fireEvent.click(view.getByRole('button', { name: 'catalog.report.favorites' }))
    expect(chip.textContent).toContain('2')

    // Pressing it swaps the page chrome for the favourites page; its back
    // control restores the header and the skills tab.
    const catalog = view.getByTestId('markets-app-skills')
    const header = view.container.querySelector('[data-markets-header]') as HTMLElement
    expect(catalog.getAttribute('data-favorites-open')).toBe('false')
    expect(header.hasAttribute('hidden')).toBe(false)
    fireEvent.click(chip)
    expect(catalog.getAttribute('data-favorites-open')).toBe('true')
    expect(header.hasAttribute('hidden')).toBe(true)
    expect(catalog.getAttribute('data-installed-open')).toBe('false')
    fireEvent.click(view.getByRole('button', { name: 'catalog.back.favorites' }))
    expect(catalog.getAttribute('data-favorites-open')).toBe('false')
    expect(header.hasAttribute('hidden')).toBe(false)
    expect(view.getByRole('tab', { name: 'tab.skills' }).getAttribute('aria-selected')).toBe('true')
  })

  it('asks the catalog page to open its import dialog on every add-menu pick', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    const surface = view.getByTestId('markets-app-skills')
    expect(surface.getAttribute('data-import-request')).toBe('0')
    fireEvent.click(view.getByRole('button', { name: 'skills.add.aria' }))
    fireEvent.click(view.getByRole('menuitem', { name: 'skills.upload.title' }))
    expect(view.getByTestId('markets-app-skills').getAttribute('data-import-request')).toBe('1')
    // A second pick is a second request, not the same value again.
    fireEvent.click(view.getByRole('button', { name: 'skills.add.aria' }))
    fireEvent.click(view.getByRole('menuitem', { name: 'skills.upload.title' }))
    expect(view.getByTestId('markets-app-skills').getAttribute('data-import-request')).toBe('2')
  })

  it('reports an imported skill to the transient toast channel rather than the cloud-add channel', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    fireEvent.click(view.getByRole('button', { name: 'catalog.report.imported' }))
    expect(onSkillImported).toHaveBeenCalledWith('soe-state-grid')
    expect(onSkillAdded).not.toHaveBeenCalled()
  })

  it('lands the Experts tab on one cloud catalog with no sub-tab split', () => {
    const view = page()
    clickTab(view, 'tab.experts')
    // One view: the cloud catalog. The chip rail that used to split the tab
    // into an App Store catalog and the plugin's roster is gone, and the land
    // is the catalog itself.
    expect(view.queryByRole('tablist', { name: 'subtabs.experts.label' })).toBeNull()
    expect(view.container.querySelector('[data-experts-subtabs]')).toBeNull()
    expect(view.container.querySelector('[data-expert-subtab]')).toBeNull()
    expect(view.getByTestId('markets-app-experts')).toBeTruthy()
    // The page header owns the catalog's search, and the my-experts affordance
    // opens the management view beside it.
    expect(view.getByRole('searchbox', { name: 'search.experts' })).not.toBeNull()
    expect(view.getByRole('button', { name: 'mine.experts' })).not.toBeNull()

    // The catalog's own use and summon actions reach the page's handlers. A
    // summon hands over the expert alone: the task is typed in the conversation
    // the pin opens.
    fireEvent.click(view.getByRole('button', { name: 'catalog.use.expert' }))
    expect(onUseExpert).toHaveBeenCalledWith({ slug: 'engineering-code-reviewer', name: '代码审查专家' })
    fireEvent.click(view.getByRole('button', { name: 'catalog.summon.expert' }))
    expect(onSummonExpert).toHaveBeenCalledWith({ slug: 'engineering-code-reviewer', name: '代码审查专家' })
    fireEvent.click(view.getByRole('button', { name: 'catalog.use.team' }))
    expect(onUseTeam).toHaveBeenCalledWith({ teamId: 'team-product', name: '产品评审团' })

    // Leaving the tab and coming back keeps the single catalog: there is no
    // sub-tab state left to restore.
    clickTab(view, 'tab.plugins')
    fireEvent.click(view.getByRole('button', { name: 'market.partners' }))
    expect(view.getByTestId('markets-app-experts')).toBeTruthy()
  })

  it('opens installed connectors as a full-column page with a back control and title count', () => {
    const view = page()
    clickTab(view, 'tab.connectors')
    // The market is the connector plugin's page, framed in place.
    const frame = connectorFrameOf(view)
    expect(frame.getAttribute('src')).toBe('/mcp-connector/ui/')
    // The frame carries the product name as its accessible name.
    expect(frame.getAttribute('title')).toBe('connectors.surface.title')
    expect(view.queryByText('connectors.builtin:root')).toBeNull()
    // The market is the implicit landing view: only Installed and Tools are
    // buttons. The official connectors are a category, drawn by this page
    // because one of its categories is this page's.
    expect(
      [...view.container.querySelectorAll('[data-connector-view]')].map(chip => chip.getAttribute('data-connector-view')),
    ).toEqual(['installed', 'tools'])
    expect(view.container.querySelector('[data-connector-view="market"]')).toBeNull()
    expect(
      [...view.container.querySelectorAll('[data-connector-category]')].map(chip => chip.getAttribute('data-connector-category')),
    ).toEqual(['official'])

    const posts: Array<{ type?: unknown; view?: unknown }> = []
    Object.defineProperty(frame.contentWindow!, 'postMessage', {
      configurable: true,
      value: (message: { type?: unknown; view?: unknown }) => { posts.push(message) },
    })
    reportConnectorState(view, {
      view: 'market',
      category: '',
      categories: [
        { code: '', label: '全部' },
        { code: 'recommended', label: '推荐' },
        { code: 'enterprise-data', label: '企业数据' },
      ],
      counts: { market: 6, installed: 2 },
    })
    const header = view.container.querySelector('[data-markets-header]') as HTMLElement
    const installedChip = view.container.querySelector('[data-connector-view="installed"]') as HTMLElement
    expect(installedChip.textContent).toContain('2')
    expect(installedChip.getAttribute('aria-selected')).toBe('false')
    expect(header.hasAttribute('hidden')).toBe(false)

    // The press replaces the category row and market header with the installed
    // connections page: back control, count title, and its own search and add
    // tools. The framed page switches to its installed view.
    fireEvent.click(installedChip)
    expect(header.hasAttribute('hidden')).toBe(true)
    expect(view.container.querySelector('[data-connector-categories]')).toBeNull()
    const installedHeader = view.container.querySelector('[data-connector-installed-header]') as HTMLElement
    expect(installedHeader).not.toBeNull()
    expect(installedHeader.textContent).toContain(spelled('connectors.installed.titleCount', '2'))
    expect(view.getByRole('button', { name: 'connectors.installed.back' })).toBeTruthy()
    expect(view.getByRole('searchbox', { name: 'connectors.installed.search' })).toBeTruthy()
    expect(view.container.querySelector('[data-connector-installed-add]')).not.toBeNull()
    expect(
      view.container.querySelector('[data-connector-installed-add] [data-connector-add-stub]')?.textContent,
    ).toBe('connectors.add')
    expect(view.container.querySelector('[data-connector-installed-refresh]')).not.toBeNull()
    expect(posts.some(post => post.type === 'mcp-connector:host-view' && post.view === 'installed')).toBe(true)

    // Back restores the connector market chrome, while the market view chip
    // stays removed and the installed count remains available.
    fireEvent.click(view.getByRole('button', { name: 'connectors.installed.back' }))
    expect(header.hasAttribute('hidden')).toBe(false)
    expect(view.container.querySelector('[data-connector-installed-header]')).toBeNull()
    expect(view.container.querySelector('[data-connector-categories]')).not.toBeNull()
    expect(view.container.querySelector('[data-connector-view="market"]')).toBeNull()
    expect(view.container.querySelector('[data-connector-view="installed"]')?.textContent).toContain('2')
    expect(posts.some(post => post.type === 'mcp-connector:host-view' && post.view === 'market')).toBe(true)
  })

  it('draws the official connectors as a category, with the market chrome out of its way', () => {
    const view = page()
    clickTab(view, 'tab.connectors')
    fireEvent.click(view.container.querySelector('[data-connector-category="official"]') as HTMLElement)
    // The official connector list another package registers into this page's
    // seat replaces the framed page; the page keeps only the category rail and
    // the header's add dropdown, which owns the MCP server actions now that the
    // built-in view no longer draws a custom-servers section.
    expect(view.queryByText('connectors.builtin:root')).not.toBeNull()
    expect(connectorFrameHostOf(view).hasAttribute('hidden')).toBe(true)
    expect(view.container.querySelector('[data-connector-view]')).toBeNull()
    expect(view.queryByRole('searchbox', { name: 'search.connectors' })).toBeNull()
    expect(view.container.querySelector('[data-markets-add="connectors"]')).not.toBeNull()
    expect(view.container.querySelector('[data-connector-refresh]')).toBeNull()
    // The rail stays: it is the only way back to the catalog.
    expect(view.container.querySelector('[data-connector-categories]')).not.toBeNull()
  })

  it('reports the connector market categories in the page order and drives them by code', () => {
    const view = page()
    clickTab(view, 'tab.connectors')
    const frame = connectorFrameOf(view)
    const posts: Array<{ type?: unknown; category?: unknown }> = []
    Object.defineProperty(frame.contentWindow!, 'postMessage', {
      configurable: true,
      value: (message: { type?: unknown; category?: unknown }) => { posts.push(message) },
    })
    reportConnectorState(view, {
      view: 'market',
      category: '',
      categories: [
        { code: '', label: '全部' },
        { code: 'recommended', label: '推荐' },
        { code: 'enterprise-data', label: '企业数据' },
      ],
      counts: { market: 6, installed: 2 },
    })
    // The page's own rail keeps its order and its localized labels, and the
    // local official category sits right after the leading `全部` chip.
    expect(
      [...view.container.querySelectorAll('[data-connector-category]')].map(chip => chip.getAttribute('data-connector-category')),
    ).toEqual(['', 'official', 'recommended', 'enterprise-data'])
    expect(view.container.querySelector('[data-connector-category=""]')?.textContent).toBe('全部')
    expect(view.container.querySelector('[data-connector-category=""]')?.getAttribute('aria-selected')).toBe('true')
    expect(view.container.querySelector('[data-connector-view="market"]')).toBeNull()
    expect(view.container.querySelector('[data-connector-view="installed"]')?.textContent).toContain('2')

    fireEvent.click(view.container.querySelector('[data-connector-category="enterprise-data"]') as HTMLElement)
    expect(view.container.querySelector('[data-connector-category="enterprise-data"]')?.getAttribute('aria-selected'))
      .toBe('true')
    expect(posts.at(-1)).toMatchObject({ type: 'mcp-connector:host-category', category: 'enterprise-data' })
    expect(view.queryByText('connectors.builtin:root')).toBeNull()

    // A view change the framed page initiates (for example, after a connection
    // is added) opens the same installed page and carries the updated count.
    reportConnectorState(view, {
      view: 'installed',
      category: '',
      categories: [
        { code: '', label: '全部' },
        { code: 'recommended', label: '推荐' },
        { code: 'enterprise-data', label: '企业数据' },
      ],
      counts: { market: 6, installed: 3 },
    })
    expect(view.container.querySelector('[data-connector-installed-header]')?.textContent)
      .toContain(spelled('connectors.installed.titleCount', '3'))
  })

  it('keeps only the official category when no connector page is registered', () => {
    const view = page({ connector: false })
    clickTab(view, 'tab.connectors')
    // No connector page is registered, so the header offers none of its views
    // or tools; the local official category still describes what this page can
    // draw, and the notice names the missing page.
    expect(view.container.querySelector('[data-connector-view]')).toBeNull()
    expect(view.container.querySelector('[data-connector-refresh]')).toBeNull()
    expect(view.queryByText('connectors.unavailable.title')).not.toBeNull()
    expect(view.queryByText('connectors.builtin:root')).toBeNull()
    fireEvent.click(view.container.querySelector('[data-connector-category="official"]') as HTMLElement)
    expect(view.queryByText('connectors.builtin:root')).not.toBeNull()
    // The notice stays mounted with the surface it describes; its box steps
    // aside exactly as the framed page's does.
    expect(connectorFrameHostOf(view).hasAttribute('hidden')).toBe(true)
  })

  it('shows a loading state while the connector panel probe is in flight', () => {
    const view = page({ connector: 'loading' })
    clickTab(view, 'tab.connectors')
    expect(view.container.querySelector('[data-mcp-connector-loading]')).not.toBeNull()
    expect(view.queryByText('connectors.loading')).not.toBeNull()
    expect(view.queryByText('connectors.unavailable.title')).toBeNull()
    expect(view.container.querySelector('[data-connector-view]')).toBeNull()
  })

  it('opens the skills add menu from the page header', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    // The header's add trigger is the one add affordance of the Skills row: its
    // menu carries the three install paths, all owned by this page.
    fireEvent.click(view.getByRole('button', { name: 'skills.add.aria' }))
    const titles = Array.from(view.getByRole('menu', { name: 'skills.add.aria' }).querySelectorAll('[role="menuitem"]'))
      .map(item => item.getAttribute('aria-label'))
    expect(titles).toEqual(['skills.find.title', 'skills.upload.title', 'skills.create.title'])
    fireEvent.click(view.getByRole('menuitem', { name: 'skills.upload.title' }))
    expect(view.queryByRole('menu')).toBeNull()
    // The import dialog belongs to the catalog page (it uploads to the Host
    // installer), so the header only raises the request.
    expect(view.getByTestId('markets-app-skills').getAttribute('data-import-request')).toBe('1')
  })

  it('opens the my-experts page from the experts tab and returns through back', () => {
    const view = page()
    clickTab(view, 'tab.experts')
    // The Experts tab's my-catalog affordance opens the mine view; Connectors
    // has none, because the connector panel carries its own installed view.
    expect(view.getByRole('button', { name: 'mine.experts' }).getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(view.getByRole('button', { name: 'mine.experts' }))
    // The mine view owns the whole column: the market chrome is not mounted.
    expect(view.container.querySelector('[data-mine-experts]')).not.toBeNull()
    expect(view.queryByRole('tablist', { name: 'tabs.label' })).toBeNull()
    expect(view.getByText('mine.experts.title')).not.toBeNull()
    expect(view.container.querySelector('[data-mine-experts-empty]')).not.toBeNull()
    // The mine view's back control restores the market on the experts tab.
    fireEvent.click(view.container.querySelector('[data-mine-experts-back]') as HTMLElement)
    expect(view.container.querySelector('[data-mine-experts]')).toBeNull()
    expect(view.getByRole('tablist', { name: 'tabs.label' })).not.toBeNull()
    expect(view.container.querySelector('[data-markets-tab="experts"]')).not.toBeNull()
  })

  it('lands on the expert market or My experts from the composer Experts row and acknowledges each request', async () => {
    const view = page({ onLanding: true })
    // Start from another category so the market landing must switch tabs back.
    clickTab(view, 'tab.skills')
    expect(view.container.querySelector('[data-markets-tab="skills"]')).not.toBeNull()

    act(() => { expertsEntry.service.openMarket() })
    await waitFor(() => {
      expect(view.container.querySelector('[data-markets-tab="experts"]')).not.toBeNull()
    })
    expect(view.container.querySelector('[data-mine-experts]')).toBeNull()
    await waitFor(() => { expect(onExpertsRequestHandled).toHaveBeenCalledTimes(1) })
    expect(expertsEntry.hooks.expertsRequest.getSnapshot()).toBeUndefined()

    act(() => { expertsEntry.service.openMine() })
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts]')).not.toBeNull()
    })
    expect(view.queryByRole('tablist', { name: 'tabs.label' })).toBeNull()
    await waitFor(() => { expect(onExpertsRequestHandled).toHaveBeenCalledTimes(2) })
    expect(expertsEntry.hooks.expertsRequest.getSnapshot()).toBeUndefined()

    // Asking for the catalog while My experts is open closes the full-column
    // view and restores the market on the Experts tab.
    act(() => { expertsEntry.service.openMarket() })
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts]')).toBeNull()
    })
    expect(view.container.querySelector('[data-markets-tab="experts"]')).not.toBeNull()
    await waitFor(() => { expect(onExpertsRequestHandled).toHaveBeenCalledTimes(3) })
  })

  it('applies a pending landing that was published before the market page mounted', async () => {
    // Simulate the composer picking My experts while the market column is
    // closed: the request waits in the ledger until a page observes it.
    const pending = createExpertsEntry({
      openPanel: () => {},
      dispatchPrompt,
      createPrompt: () => 'create expert',
    })
    pending.service.openMine()
    const handled = vi.fn(() => { pending.handled() })
    const view = render(
      <MarketsPage
        {...standard}
        mode="markets"
        t={t}
        dispatchPrompt={dispatchPrompt}
        useHostSnapshot={bindSnapshotSelector(createSnapshotStore({ ...hostSnapshot, authenticated: true }))}
        skillsCatalog={skillsCatalog}
        requestSignIn={requestSignIn}
        onSkillAdded={onSkillAdded}
        onSkillImported={onSkillImported}
        onSkillAddFailed={onSkillAddFailed}
        store={makeStore(true, bundleFixtures)}
        ledger={ledgerDouble(itemFixtures)}
        configForms={configFormsDouble(servedNamespaces)}
        onConfigure={onConfigure}
        bundleRequest={createPluginNavigation().hooks.bundleRequest}
        onBundleRequestHandled={onBundleRequestHandled}
        expertsRequest={pending.hooks.expertsRequest}
        onExpertsRequestHandled={handled}
        expertsCatalog={expertsCatalogDouble}
        onUseExpert={onUseExpert}
        onSummonExpert={onSummonExpert}
        onUseTeam={onUseTeam}
        mcpConnectorPanel={{ getSnapshot: () => connectorPanelSnapshot, subscribe: () => () => {} }}
        connectorBridge={connectorBridge}
        renderSlot={() => null}
      />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts]')).not.toBeNull()
    })
    expect(handled).toHaveBeenCalledOnce()
    expect(pending.hooks.expertsRequest.getSnapshot()).toBeUndefined()
  })

  it('renders the official plugin roster from this application inventory', async () => {
    const view = page()
    clickPluginSubTab(view, 'installed')
    // The installed sub-tab is a view over the running application, not a
    // market page; the market surface leaves the panel.
    await waitFor(() => {
      expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
    })
    expect(view.container.querySelector('[data-plugin-market]')).toBeNull()
    // The header search placeholder narrows to the official scope.
    const search = view.getByRole('searchbox', { name: 'search.installed' })
    expect(search.getAttribute('placeholder')).toBe('search.installed')
    // The enabled inventory entry is listed, tagged by origin and enablement.
    // The origin axis still reads local/cloud: it names where the module came
    // from, which is a different question from the tab's scope.
    const rows = Array.from(view.container.querySelectorAll('[data-plugin-module]'))
    expect(rows.map(row => row.getAttribute('data-plugin-origin'))).toEqual(['cloud'])
    expect(rows.map(row => row.getAttribute('data-enabled'))).toEqual(['true'])
    // This tab is a roster, so no bundle cards ride along.
    expect(view.container.querySelector('[data-bundle]')).toBeNull()
  })

  it('renders only enabled plugins on the installed sub-tab', async () => {
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
    })
    const rows = Array.from(view.container.querySelectorAll('[data-plugin-module]'))
    // The disabled entry is filtered out of the installed set.
    expect(rows).toHaveLength(1)
    expect(rows[0].getAttribute('data-plugin-origin')).toBe('cloud')
    expect(rows[0].getAttribute('data-enabled')).toBe('true')
  })

  it('opens a configurable installed plugin settings from its row', async () => {
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.getByRole('button', { name: 'installed.settings' })).not.toBeNull()
    })
    fireEvent.click(view.getByRole('button', { name: 'installed.settings' }))
    expect(onConfigure).toHaveBeenCalledTimes(1)
    const [row] = onConfigure.mock.calls[0] as [{ name: string }]
    expect(row.name).toContain('shell')
  })

  it('renders an enable switch on every roster row, checked from the live tree', async () => {
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
    })
    const switches = rowSwitches(view)
    expect(switches).toHaveLength(1)
    // The switch reads the live tree's own enablement. The accessible name
    // names the action the click would take, and addresses the row by its own
    // shortened module specifier — so the assertion reads the row directly
    // instead of trusting the roster's ordering.
    const shellSwitch = rowOf(view, 'dsh-host-shell').querySelector('[role="switch"]') as HTMLElement
    expect(shellSwitch.getAttribute('aria-checked')).toBe('true')
    expect(shellSwitch.getAttribute('aria-label')).toBe(spelled('official.toggle.disable', 'shell'))
  })

  it('locks the switch of a row the manager cannot address, saying why', async () => {
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
    })
    const shellSwitch = rowOf(view, 'dsh-host-shell').querySelector('[role="switch"]') as HTMLButtonElement
    expect(shellSwitch.disabled).toBe(false)
    // The protected row is filtered out of this tab (it is disabled), and the
    // official tab is card-granular now, so a locked row is only reachable
    // through the card that declares it — the bundle cards assert their own
    // lock above.
    clickPluginSubTab(view, 'official')
    await waitFor(() => {
      expect(view.container.querySelector('[data-bundle-group]')).not.toBeNull()
    })
    const lockedBundleSwitch = view.container
      .querySelector('[data-bundle="locked-bundle"] [role="switch"]') as HTMLButtonElement
    expect(lockedBundleSwitch.disabled).toBe(true)
    expect(lockedBundleSwitch.getAttribute('title')).toBe('bundles.locked.management')
  })

  it('writes a row enablement through the manager and re-reads the roster', async () => {
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(rowSwitches(view)).toHaveLength(1)
    })
    clickRowSwitch(view, spelled('official.toggle.disable', 'shell'))
    // The write addresses the row's Loader entry id, not its display name.
    await waitFor(() => {
      expect(storeDoubles.setPluginEnabled).toHaveBeenCalledWith('include:shell', false)
    })
    // A settled apply leaves no outcome line behind.
    await waitFor(() => {
      expect(view.container.querySelector('[data-write-status]')).toBeNull()
    })
  })

  it('reports a restart-required write instead of flipping the switch locally', async () => {
    storeDoubles.setPluginEnabled.mockResolvedValue(
      { changed: true, application: 'restart-required', stage: 'enable', target: 'include:shell' })
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(rowSwitches(view)).toHaveLength(1)
    })
    clickRowSwitch(view, spelled('official.toggle.disable', 'shell'))
    await waitFor(() => {
      expect(view.container.querySelector('[data-write-status="restart"]')).not.toBeNull()
    })
    // The switch still shows the live tree's state; the panel never pretends
    // the change landed just because the write was accepted.
    expect(rowSwitches(view)[0].getAttribute('aria-checked')).toBe('true')
  })

  it('reports a failed write when the manager call rejects', async () => {
    storeDoubles.setPluginEnabled.mockRejectedValue(new Error('transport down'))
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(rowSwitches(view)).toHaveLength(1)
    })
    clickRowSwitch(view, spelled('official.toggle.disable', 'shell'))
    await waitFor(() => {
      expect(view.container.querySelector('[data-write-status="failed"]')).not.toBeNull()
    })
  })

  it('never writes a bundle whose switch is locked', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    // The locked bundle's switch refuses the click outright.
    fireEvent.click(view.container
      .querySelector('[data-bundle="locked-bundle"] [role="switch"]') as HTMLElement)
    expect(storeDoubles.setBundleEnabled).not.toHaveBeenCalled()
  })

  it('kicks the roster off the running tree when the installed tab renders it', async () => {
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
    })
    // The installed view filters to the live tree's enabled entries, and the
    // surviving row still carries a switch.
    const rows = Array.from(view.container.querySelectorAll('[data-plugin-module]'))
    expect(rows).toHaveLength(1)
    expect(view.getAllByRole('switch')).toHaveLength(1)
    expect(view.getAllByRole('switch')[0].getAttribute('aria-checked')).toBe('true')
  })

  it('collapses each sub-tab strip out of the DOM for the categories that do not mount it', () => {
    const view = page()
    expect(view.container.querySelector('[data-plugins-subtabs]')).not.toBeNull()
    clickTab(view, 'tab.experts')
    expect(view.container.querySelector('[data-plugins-subtabs]')).toBeNull()
    // Experts is a single surface like Skills: the cloud catalog is the whole
    // tab, so it mounts no chip row of its own.
    expect(view.container.querySelector('[data-experts-subtabs]')).toBeNull()
    expect(view.getByTestId('markets-app-experts')).toBeTruthy()
    clickTab(view, 'tab.skills')
    expect(view.container.querySelector('[data-experts-subtabs]')).toBeNull()
    // Skills is a single surface: its catalog is the whole tab, so it mounts no
    // chip row of its own and the tools ride the main header row.
    expect(view.container.querySelector('[data-skills-subtabs]')).toBeNull()
    expect(view.container.querySelector('[data-plugins-subtabs]')).toBeNull()
    expect(view.getByRole('searchbox', { name: 'search.skills' })).not.toBeNull()
    clickTab(view, 'tab.connectors')
    // Connectors is a single surface too: the connector panel is the whole tab,
    // so it mounts no chip row of its own.
    expect(view.container.querySelector('[data-connectors-subtabs]')).toBeNull()
    expect(view.container.querySelector('[data-skills-subtabs]')).toBeNull()
    clickTab(view, 'tab.plugins')
    // Re-entering Plugins restores the market page without the local roster chrome.
    expect(view.container.querySelector('[data-plugins-subtabs]')).toBeNull()
    expect(view.container.querySelector('[data-sdkwork-marketplace]')).not.toBeNull()
  })

  it('switches the active panel when the sub-tab changes', async () => {
    const view = page()
    expect(view.container.querySelector('[data-official-scope="official"]')).not.toBeNull()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => { expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull() })
    clickTab(view, 'tab.plugins')
    expect(view.container.querySelector('[data-sdkwork-marketplace]')).not.toBeNull()
  })

  it('accepts search input and clears it when the category switches', () => {
    const view = page()
    // The search field belongs to the local plugin views' tools.
    clickPluginSubTab(view, 'official')
    const search = view.getByRole('searchbox', { name: 'search.official' }) as HTMLInputElement
    fireEvent.change(search, { target: { value: 'code-review' } })
    expect(search.value).toBe('code-review')
    clickTab(view, 'tab.skills')
    expect((view.getByRole('searchbox', { name: 'search.skills' }) as HTMLInputElement).value).toBe('')
  })

  it('opens the source creation form and dispatches the standard creation prompt', () => {
    const view = page()
    // The add trigger lives in the Plugins tab's tools.
    fireEvent.click(view.getByRole('button', { name: 'add.aria' }))
    const menu = view.getByRole('menu', { name: 'add.aria' })
    expect(menu).not.toBeNull()
    fireEvent.click(view.getByRole('menuitem', { name: 'add.create.title' }))
    expect(view.queryByRole('menu')).toBeNull()

    const dialog = view.getByRole('dialog', { name: 'source.title.create' })
    expect(dialog).not.toBeNull()
    // Name and address are required; the submit stays off until both exist.
    expect((view.getByRole('button', { name: 'source.create' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(view.getByRole('textbox', { name: 'source.name' }), { target: { value: 'My plugin' } })
    fireEvent.change(view.getByRole('textbox', { name: 'source.url.git' }), { target: { value: 'sdkwork/plugins' } })
    fireEvent.change(view.getByRole('textbox', { name: 'source.directory' }), { target: { value: 'plugins/db' } })
    expect((view.getByRole('button', { name: 'source.create' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(view.getByRole('button', { name: 'source.create' }))
    expect(dispatchPrompt).toHaveBeenCalledTimes(1)
    expect(dispatchPrompt).toHaveBeenCalledWith('prompt.createFromSource')
  })

  it('installs a plugin from a Git source through the plugin manager', async () => {
    const view = page()
    // Starting from the installed roster still lands the run on the market
    // surface, which is where the progress dialog is mounted.
    clickPluginSubTab(view, 'installed')
    fireEvent.click(view.getByRole('button', { name: 'add.aria' }))
    fireEvent.click(view.getByRole('menuitem', { name: 'add.install.title' }))

    const dialog = view.getByRole('dialog', { name: 'source.title.install' })
    expect(dialog).not.toBeNull()
    fireEvent.change(view.getByRole('textbox', { name: 'source.url.git' }), { target: { value: 'sdkwork/plugins' } })
    fireEvent.change(view.getByRole('textbox', { name: 'source.ref' }), { target: { value: 'main' } })
    fireEvent.change(view.getByRole('textbox', { name: 'source.directory' }), { target: { value: 'plugins/ocr' } })
    fireEvent.click(view.getByRole('button', { name: 'source.install' }))

    await waitFor(() => {
      expect(storeDoubles.installBundle).toHaveBeenCalledWith('git+https://github.com/sdkwork/plugins.git#main&path:/plugins/ocr')
    })
    expect(dispatchPrompt).not.toHaveBeenCalled()
    // The run moved the page back to the SDKWork market surface.
    expect(view.container.querySelector('[data-sdkwork-marketplace]')).not.toBeNull()
  })

  it('refuses a source whose directory escapes it, before anything installs', () => {
    const view = page()
    fireEvent.click(view.getByRole('button', { name: 'add.aria' }))
    fireEvent.click(view.getByRole('menuitem', { name: 'add.install.title' }))
    fireEvent.change(view.getByRole('textbox', { name: 'source.url.git' }), { target: { value: 'sdkwork/plugins' } })
    fireEvent.change(view.getByRole('textbox', { name: 'source.directory' }), { target: { value: '../escape' } })
    fireEvent.click(view.getByRole('button', { name: 'source.install' }))
    expect(view.getByRole('alert').textContent).toBe('source.error.directory')
    expect(storeDoubles.installBundle).not.toHaveBeenCalled()
  })

  it('accepts an archive source and passes its checksum to the install', async () => {
    const view = page()
    fireEvent.click(view.getByRole('button', { name: 'add.aria' }))
    fireEvent.click(view.getByRole('menuitem', { name: 'add.install.title' }))
    fireEvent.click(view.getByRole('button', { name: 'source.kind.archive' }))
    fireEvent.change(view.getByRole('textbox', { name: 'source.url.archive' }), { target: { value: 'https://cdn.example.com/dsh-x.zip' } })
    fireEvent.change(view.getByRole('textbox', { name: 'source.sha256' }), { target: { value: 'A'.repeat(64) } })
    fireEvent.change(view.getByRole('textbox', { name: 'source.directory' }), { target: { value: 'package' } })
    fireEvent.click(view.getByRole('button', { name: 'source.install' }))
    await waitFor(() => {
      expect(storeDoubles.installBundle).toHaveBeenCalledWith(`https://cdn.example.com/dsh-x.zip#path:/package&sha256=${'a'.repeat(64)}`)
    })
  })

  it('dispatches the find-skills prompt from the skills add menu', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    fireEvent.click(view.getByRole('button', { name: 'skills.add.aria' }))
    const menu = view.getByRole('menu', { name: 'skills.add.aria' })
    expect(menu).not.toBeNull()
    fireEvent.click(view.getByRole('menuitem', { name: 'skills.find.title' }))
    expect(dispatchPrompt).toHaveBeenCalledTimes(1)
    expect(dispatchPrompt).toHaveBeenCalledWith('prompt.skills.find.template')
    expect(view.queryByRole('menu')).toBeNull()
  })

  it('dispatches the create-skill prompt from the skills add menu', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    fireEvent.click(view.getByRole('button', { name: 'skills.add.aria' }))
    fireEvent.click(view.getByRole('menuitem', { name: 'skills.create.title' }))
    expect(dispatchPrompt).toHaveBeenCalledTimes(1)
    expect(dispatchPrompt).toHaveBeenCalledWith('prompt.skills.create')
    expect(view.queryByRole('menu')).toBeNull()
  })

  it('filters the cloud skills catalog on Enter without dispatching a conversation prompt', () => {
    const view = page()
    clickTab(view, 'tab.skills')
    // The header's search field is the cloud catalog's controlled filter.
    const search = view.getByRole('searchbox', { name: 'search.skills' })
    fireEvent.change(search, { target: { value: 'pdf' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(view.getByTestId('markets-app-skills').getAttribute('data-search-query')).toBe('pdf')
    expect(dispatchPrompt).not.toHaveBeenCalled()
    // Other keys never dispatch either.
    fireEvent.keyDown(search, { key: 'a' })
    expect(dispatchPrompt).not.toHaveBeenCalled()
  })

  it('splits the official tab into the official and installed bundle groups', async () => {
    const view = page({ startOnMarketplace: true })
    // The SDKWork marketplace is a separate view from the local plugin roster.
    expect(view.container.querySelector('[data-bundle-group]')).toBeNull()
    fireEvent.click(view.getByRole('button', { name: 'manage.plugins' }))
    clickPluginSubTab(view, 'official')
    await waitFor(() => {
      expect(view.container.querySelector('[data-bundle-group]')).not.toBeNull()
    })
    // The groups follow what the deployment holds: a bundle it does not hold
    // yet is official and offers Install; one it holds is installed. The
    // built-in profile bundle is filtered out before either runs.
    expect(Array.from(view.container.querySelectorAll('[data-bundle-group]'))
      .map(group => group.getAttribute('data-bundle-group')))
      .toEqual(['official', 'bundles'])
    expect(bundleCardsOf(view, 'official').map(card => card.getAttribute('data-bundle')))
      .toEqual(['catalog-bundle', 'unsupported-bundle', 'shipped-bundle'])
    expect(bundleCardsOf(view, 'bundles').map(card => card.getAttribute('data-bundle')))
      .toEqual(['demo-bundle', 'locked-bundle'])
    expect(view.container.querySelector('[data-bundle="@deepseek-ai/dsh-base"]')).toBeNull()
    // The heading carries the group's own count, not the surface total: the
    // three bundles the deployment does not hold yet, plus the four
    // configuration entries the same group lists beside them.
    expect(view.container.querySelector('[data-bundle-group="official"][data-bundle-group-count]')
      ?.getAttribute('data-bundle-group-count') ?? '1').toBe('7')
    expect(view.container.querySelector('[data-bundle-group="bundles"][data-bundle-group-count]')
      ?.getAttribute('data-bundle-group-count')).toBe('2')

    const cards = bundleCardsOf(view, 'bundles')
    // Each card's declared rows start folded; the count tag discloses them.
    expect(cards[0].querySelectorAll('[data-bundle-row]')).toHaveLength(0)
    expect(cards[0].getAttribute('data-bundle-rows-expanded')).toBe('false')
    expect(cards[0].getAttribute('data-removable')).toBe('true')
    expect(cards[1].getAttribute('data-removable')).toBe('false')
    expect(cards[1].getAttribute('data-bundle-locked')).toBe('true')

    // The installed sub-tab drops the bundle groups: it lists entries in force.
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
    })
    expect(view.container.querySelector('[data-bundle-group]')).toBeNull()
  })

  it('renders an official bundle as the upstream card: icon, name, one-liner', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const card = view.container.querySelector('[data-bundle="shipped-bundle"]') as HTMLElement
    // The pinwheel in its framed box is what makes the card read as a plugin,
    // not as a row: it is the upstream card's leading element.
    const icon = card.querySelector('span[aria-hidden="true"] svg')
    expect(icon).not.toBeNull()
    expect(icon!.getAttribute('width')).toBe('20')
    // A bundle with copy of its own shows the localized name and one-liner,
    // never the raw npm specifier and never the English manifest sentence.
    expect(card.textContent).toContain('shipped-bundle')
    expect(card.textContent).toContain('A bundle the installation ships')
    expect(card.textContent).not.toContain('@deepseek-ai/')
    // The card the deployment does not hold yet offers exactly Install: no
    // switch to flip and nothing to uninstall before there is anything there.
    expect(card.querySelector('[data-bundle-install="shipped-bundle"]')).not.toBeNull()
    expect(card.querySelector('[role="switch"]')).toBeNull()
    expect(card.querySelector('[data-bundle-uninstall]')).toBeNull()
    expect(card.querySelector('[data-installed="false"]')!.textContent).toBe('bundles.state.not-installed')
  })

  it('localizes an official package that carries copy of its own', async () => {
    // The two experimental bundles are the real packages the surface meets, so
    // they exercise the BUILTIN_COPY path rather than the short-name fallback.
    const view = page({
      bundles: [
        ...bundleFixtures,
        {
          name: '@deepseek-ai/dsh-experimental-agent-team-profile',
          version: '0.1.6', description: 'Experimental profile bundle enabling Agent Teams over dsh-base',
          enabled: true, installed: false, optional: true, removable: false, rows: [], overrides: [],
        },
      ] as never,
    })
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const card = view.container
      .querySelector('[data-bundle="@deepseek-ai/dsh-experimental-agent-team-profile"]') as HTMLElement
    // The locale seat renders keys verbatim, so the card's copy is the key.
    expect(card.textContent).toContain('official.bundle.agentTeam.title')
    expect(card.textContent).toContain('official.bundle.agentTeam.description')
    expect(card.textContent).toContain('official.bundle.beta')
    // The raw npm name survives only as the card's tooltip, never as its label,
    // and the manifest's English sentence is gone entirely.
    expect(card.querySelector('strong')!.textContent).toBe('official.bundle.agentTeam.title')
    expect(card.querySelector('strong')!.getAttribute('title'))
      .toBe('@deepseek-ai/dsh-experimental-agent-team-profile')
    expect(card.textContent).not.toContain('Experimental profile bundle enabling Agent Teams over dsh-base')
  })

  it('lists the plugins that carry their own configuration beside the official bundles', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    // The Official group is the union of two sources: the bundles the
    // deployment does not hold yet and the plugins that registered a
    // configuration page of their own. The second kind is not a bundle at all —
    // it has nothing to install, enable, or remove — but it belongs on the
    // page, because that is where a person looks for it. Their order is the
    // registrants' declared order.
    const officialGroup = view.container
      .querySelector('section[data-bundle-group="official"]') as HTMLElement
    expect(Array.from(officialGroup.querySelectorAll('[data-plugin-item]'))
      .map(card => card.getAttribute('data-plugin-item')))
      .toEqual(['bash', 'agent-loop', 'subagent', 'web-search'])
    // Each card shows the registrant's localized title and its own one-liner.
    const cards = Array.from(officialGroup.querySelectorAll('[data-plugin-item]')) as HTMLElement[]
    expect(cards.map(card => card.querySelector('strong')!.textContent))
      .toEqual(['Shell', 'Agent loop', 'Subagent', 'Web search'])
    expect(cards[0].textContent).toContain('Configure the shell the agent runs commands in.')
    // The pinwheel marks them as plugins exactly as it does the bundles.
    expect(cards[0].querySelector('span[aria-hidden="true"] svg')).not.toBeNull()

    // No switch, no uninstall: a host-plane configuration page has no
    // enablement to flip, nothing to install, and no dependency to remove.
    for (const card of cards) {
      expect(card.querySelector('[role="switch"]')).toBeNull()
      expect(card.querySelector('[data-bundle-uninstall]')).toBeNull()
      expect(card.querySelector('[data-bundle-install]')).toBeNull()
      expect(card.querySelector('[data-bundle]')).toBeNull()
    }

    // The heading count is the group's whole membership: the three bundles the
    // deployment does not hold yet, plus the four configuration entries.
    expect(officialGroup.getAttribute('data-bundle-group-count')).toBe('7')
  })

  it('opens an official plugin configuration page from its card', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    // Upstream's listing is a set of doors: the card's head opens the entry's
    // own page, which renders the `page` view that entry declared. Before this
    // the official cards carried no click target at all, so a plugin's settings
    // page was reachable from nowhere in the product.
    fireEvent.click(view.container.querySelector('[data-plugin-item-open="bash"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-plugin-detail-kind="item"]')).not.toBeNull()
    })
    const detail = view.container.querySelector('[data-plugin-detail="item:bash"]') as HTMLElement
    expect(detail).not.toBeNull()
    // The page's configuration section carries the registrant's own `page`
    // view, and the contributed seats are drawn with the page's subject.
    expect(detail.querySelector('[data-plugin-config-present="true"]')!.textContent).toContain('page:bash')
    expect(detail.textContent).toContain('plugins.detail.badge:root')
    expect(detail.textContent).toContain('plugins.detail.section:root')

    // The crumb returns to the cards, which are still there behind it.
    fireEvent.click(detail.querySelector('[data-plugin-detail-back]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-plugin-detail]')).toBeNull()
    })
    expect(view.container.querySelector('[data-plugin-item="bash"]')).not.toBeNull()
  })

  it('opens the bundle the plugin-navigation service asked for, then acknowledges it', async () => {
    const view = page()
    // This is the request upstream's `pluginNavigation.openBundle` makes (voice
    // input opens its own bundle's configuration through it): it must land on
    // the plugin surface without the caller knowing which plugin owns it.
    act(() => { navigation.publish('demo-bundle') })

    await waitFor(() => {
      expect(view.container.querySelector('[data-plugin-detail-kind="bundle"]')).not.toBeNull()
    })
    expect(view.container.querySelector('[data-markets-tab="plugins"]')).not.toBeNull()
    expect(view.container.querySelector('[data-plugins-subtab]')?.getAttribute('data-plugins-subtab')).toBe('official')
    await waitFor(() => { expect(onBundleRequestHandled).toHaveBeenCalled() })
  })

  it('opens a bundle page from its card, with its own form and its declared rows', async () => {    const view = page({
    registered: { bundles: ['demo-bundle'], rows: ['demo-bundle#demo.row.one'] },
  })
  clickPluginSubTab(view, 'official')
  await awaitBundleGroups(view)
  fireEvent.click(view.container.querySelector('[data-bundle-open="demo-bundle"]') as HTMLElement)
  await waitFor(() => {
    expect(view.container.querySelector('[data-plugin-detail-kind="bundle"]')).not.toBeNull()
  })
  const detail = view.container.querySelector('[data-plugin-detail="bundle:demo-bundle"]') as HTMLElement
  expect(detail.querySelector('[data-plugin-config-present="true"]')!.textContent)
    .toContain('plugins.bundle.config:demo-bundle')
    // The rows section carries the bundle's whole declared list, whether or not
    // each row registered a form.
  const rowsSection = detail.querySelector('[data-plugin-detail-rows]') as HTMLElement
  expect(rowsSection.getAttribute('data-plugin-detail-row-count')).toBe('2')
  // A row that registered a page offers the configure control the upstream
  // page offers; a row that registered none offers none.
  expect(detail.querySelector('[data-plugin-detail-row-configure="demo.row.one"]')).not.toBeNull()
  expect(detail.querySelector('[data-plugin-detail-row-configure="demo.row.two"]')).toBeNull()
  // Both rows still open their own page from their identity, so the list is
  // never a dead end.
  fireEvent.click(detail.querySelector('[data-plugin-detail-row-open="demo.row.two"]') as HTMLElement)
  await waitFor(() => {
    expect(view.container.querySelector('[data-plugin-detail-kind="row"]')).not.toBeNull()
  })
  const rowDetail = view.container.querySelector('[data-plugin-detail="row:demo-bundle#demo.row.two"]') as HTMLElement
  // The row registered no form of its own, so its page says so in words.
  expect(rowDetail.querySelector('[data-plugin-config-present="false"]')).not.toBeNull()
  expect(rowDetail.querySelector('[data-plugin-config-missing]')).not.toBeNull()
  })

  it('offers a Settings affordance on exactly the entries the Host serves', async () => {
    const served = page()
    clickPluginSubTab(served, 'installed')
    await waitFor(() => {
      expect(served.container.querySelector('[data-plugin-settings="include:shell"]')).not.toBeNull()
    })
    // The affordance names the entry it configures by the Loader id the write
    // addresses, not by the namespace it happened to resolve to.
    expect(served.queryByRole('button', { name: 'installed.settings' })).not.toBeNull()

    // The same roster with nothing served: the row keeps its door and its
    // switch, and offers no Settings control at all — never a disabled one,
    // which cannot say whether the page was missing or the page was broken.
    cleanup()
    const unserved = page({ served: [] })
    clickPluginSubTab(unserved, 'installed')
    await waitFor(() => {
      expect(unserved.container.querySelector('[data-official-scope="installed"]')).not.toBeNull()
    })
    expect(unserved.container.querySelector('[data-plugin-settings]')).toBeNull()
    expect(unserved.queryByRole('button', { name: 'installed.settings' })).toBeNull()
    expect(unserved.container.querySelector('[data-plugin-open="include:shell"]')).not.toBeNull()
    expect(unserved.container.querySelector('[data-plugin-module] [role="switch"]')).not.toBeNull()
  })

  it('opens one installed entry own page, which says what the deployment ships for it', async () => {
    const view = page()
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.container.querySelector('[data-plugin-open="include:shell"]')).not.toBeNull()
    })
    fireEvent.click(view.container.querySelector('[data-plugin-open="include:shell"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-plugin-detail-kind="entry"]')).not.toBeNull()
    })
    const detail = view.container.querySelector('[data-plugin-detail="entry:include:shell"]') as HTMLElement
    // The page names the entry by the identity a settings write resolves
    // against: the bare namespace, with the composition marker stripped.
    expect(detail.querySelector('[data-plugin-detail-id]')!.textContent).toBe('shell')
    // The Host serves this entry's namespace, so its page offers the channel
    // that edits it, and the route back to the roster row the channel takes.
    expect(detail.querySelector('[data-plugin-config-present="true"]')).not.toBeNull()
    fireEvent.click(detail.querySelector('[data-plugin-detail-configure]') as HTMLElement)
    expect(onConfigure).toHaveBeenCalledTimes(1)
    const [configured] = onConfigure.mock.calls[0] as [{ key: string }]
    expect(configured.key).toBe('include:shell')
  })

  it('says in words when the deployment ships no settings for one entry', async () => {
    const view = page({ served: [] })
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.container.querySelector('[data-plugin-open="include:shell"]')).not.toBeNull()
    })
    fireEvent.click(view.container.querySelector('[data-plugin-open="include:shell"]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-plugin-detail-kind="entry"]')).not.toBeNull()
    })
    // Every installed entry has a page; a page with nothing to configure says
    // so instead of rendering an empty form. The upstream seat contract has no
    // subject for a bare Loader entry, so no contributed detail content is
    // drawn either — the page never borrows an identity it does not own.
    const detail = view.container.querySelector('[data-plugin-detail="entry:include:shell"]') as HTMLElement
    expect(detail.querySelector('[data-plugin-config-present="false"]')).not.toBeNull()
    expect(detail.querySelector('[data-plugin-config-missing]')).not.toBeNull()
    expect(detail.querySelector('[data-plugin-detail-configure]')).toBeNull()
    expect(detail.textContent).not.toContain('plugins.detail.section:root')
  })

  it('keeps the configuration entries out of the installed group', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    // Only the Official group is the union: the installed group lists the
    // bundles in force, and a configuration entry is not one of them.
    const installedGroup = view.container.querySelector('[data-bundle-group="bundles"]') as HTMLElement
    expect(installedGroup.querySelector('[data-plugin-item]')).toBeNull()
  })

  it('drops the configuration cards when the search does not match them', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const search = view.getByRole('searchbox', { name: 'search.official' }) as HTMLInputElement
    fireEvent.change(search, { target: { value: 'web-search' } })
    await waitFor(() => {
      expect(view.container.querySelector('[data-plugin-item="bash"]')).toBeNull()
    })
    // The match survives on either the localized title or the registration id.
    expect(view.container.querySelector('[data-plugin-item="web-search"]')).not.toBeNull()
  })

  it('keeps the official tab card-granular, with rows only inside a card', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    // The tab's top level is cards: a declared row is nowhere until its own
    // card's count tag is opened, so no flattened roster sits beside them.
    expect(view.container.querySelector('[data-plugin-module]')).toBeNull()
    const card = view.container.querySelector('[data-bundle="demo-bundle"]') as HTMLElement
    expect(card.getAttribute('data-bundle-rows-expanded')).toBe('false')
    expect(card.querySelector('[data-bundle-row]')).toBeNull()

    // The installed tab is the roster of entries in force, so it keeps the
    // flat list — and drops the bundle cards, which belong to the official
    // question rather than to "what is in force now".
    clickPluginSubTab(view, 'installed')
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-plugin-module]').length).toBeGreaterThan(0)
    })
    expect(view.container.querySelector('[data-bundle]')).toBeNull()
  })

  it('folds the bundle rows until their count tag is opened', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const card = view.container.querySelector('[data-bundle="demo-bundle"]') as HTMLElement
    expect(card.getAttribute('data-bundle-rows-expanded')).toBe('false')
    expect(card.querySelector('[data-bundle-row]')).toBeNull()

    // The count tag discloses that card's rows, and only that card's.
    const rowsToggle = view.container
      .querySelector('[data-bundle-rows-toggle="demo-bundle"]') as HTMLElement
    expect(rowsToggle.getAttribute('aria-expanded')).toBe('false')
    expect(rowsToggle.textContent).toBe(spelled('bundles.rows', '2'))
    fireEvent.click(rowsToggle)
    expect(rowsToggle.getAttribute('aria-expanded')).toBe('true')
    expect(card.getAttribute('data-bundle-rows-expanded')).toBe('true')
    await waitFor(() => {
      expect(card.querySelectorAll('[data-bundle-row]')).toHaveLength(2)
    })
    expect(view.container.querySelector('[data-bundle="locked-bundle"] [data-bundle-row]')).toBeNull()
  })

  it('writes a bundle enablement and reads the bundle switch from the live tree', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const bundleSwitch = view.container
      .querySelector('[data-bundle="demo-bundle"] [role="switch"]') as HTMLElement
    expect(bundleSwitch.getAttribute('aria-checked')).toBe('true')
    expect(bundleSwitch.getAttribute('aria-label')).toBe(spelled('bundles.toggle.disable', 'demo-bundle'))
    fireEvent.click(bundleSwitch)
    await waitFor(() => {
      expect(storeDoubles.setBundleEnabled).toHaveBeenCalledWith('demo-bundle', false)
    })
  })

  it('offers a bundle\'s own activation guidance once it is enabled, and retires it on dismiss', async () => {
    // A bundle the profile only installed, not merely offers: its switch is the
    // enable a person asks for, and the activation seat answers it.
    const view = page({ bundles: [
      {
        name: 'shipped-bundle', version: '0.4.0', description: 'A bundle the installation ships',
        enabled: false, installed: true, optional: true, removable: true, rows: [], overrides: [],
      },
    ] as never })
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const disabledSwitch = view.container
      .querySelector('[data-bundle="shipped-bundle"] [role="switch"]') as HTMLElement
    expect(view.container.querySelector('[data-activation]')).toBeNull()

    fireEvent.click(disabledSwitch)

    await waitFor(() => {
      expect(view.container.querySelector('[data-activation="shipped-bundle"]')).not.toBeNull()
    })
    fireEvent.click(view.container.querySelector('[data-activation-dismiss]') as HTMLElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-activation]')).toBeNull()
    })
  })

  it('locks a bundle the deployment protects and refuses its write', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const lockedSwitch = view.container
      .querySelector('[data-bundle="locked-bundle"] [role="switch"]') as HTMLButtonElement
    expect(lockedSwitch.disabled).toBe(true)
    expect(lockedSwitch.getAttribute('title')).toBe('bundles.locked.management')
    fireEvent.click(lockedSwitch)
    expect(storeDoubles.setBundleEnabled).not.toHaveBeenCalled()
  })

  it('uninstalls a removable bundle after the confirmation, and no other', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    // The locked bundle cannot be uninstalled, and the installation-supplied
    // rule is the Host's: `removable` is the only thing this panel reads.
    const lockedUninstall = view.container
      .querySelector('[data-bundle="locked-bundle"] [data-bundle-uninstall]') as HTMLButtonElement
    expect(lockedUninstall.disabled).toBe(true)

    fireEvent.click(view.container.querySelector('[data-bundle="demo-bundle"] [data-bundle-uninstall]') as HTMLElement)
    await waitFor(() => {
      expect(storeDoubles.removeBundle).toHaveBeenCalledWith('demo-bundle')
    })
  })

  it('never offers Install for a bundle the profile already holds', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    // An installed bundle keeps its install target in the Host's record. The
    // card must read that target as history, not as an invitation: the only
    // way a second copy could land was the Install control the card drew.
    for (const name of ['demo-bundle', 'locked-bundle']) {
      const card = view.container.querySelector(`[data-bundle="${name}"]`) as HTMLElement
      expect(card.querySelector('[data-bundle-install]')).toBeNull()
      expect(card.getAttribute('data-installable')).toBe('false')
      expect(card.querySelector('[data-installed="true"]')).not.toBeNull()
      expect(card.querySelector('[data-installed="true"]')!.textContent).toBe('bundles.state.installed')
    }
    // The bundles that do offer Install are exactly the ones the profile does
    // not hold; nothing the surface already holds draws that control.
    expect(Array.from(view.container.querySelectorAll('[data-bundle-install]'))
      .map(button => button.getAttribute('data-bundle-install')))
      .toEqual(['catalog-bundle', 'unsupported-bundle', 'shipped-bundle'])
  })

  it('installs a bundle the profile does not hold from the target the Host offers', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const install = view.container
      .querySelector('[data-bundle="catalog-bundle"] [data-bundle-install]') as HTMLButtonElement
    expect(install.disabled).toBe(false)
    expect(install.getAttribute('title')).toBe('bundles.install.title')
    fireEvent.click(install)
    // The Host installs from a spec, so the card opens the one install dialog
    // with that spec: every surface then reports the run the same way.
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-install-submit]')).not.toBeNull()
    })
    expect((view.baseElement.querySelector('input[type="text"]') as HTMLInputElement).value)
      .toBe('catalog-bundle@0.9.0')
  })

  it('says a bundle has no install source instead of opening a dead dialog', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const install = view.container
      .querySelector('[data-bundle="unsupported-bundle"] [data-bundle-install]') as HTMLButtonElement
    fireEvent.click(install)
    await waitFor(() => {
      expect(view.container.querySelector('[data-bundle="unsupported-bundle"] [data-bundle-install]')!
        .textContent).toBe('bundles.install.unavailable')
    })
    expect(view.baseElement.querySelector('[data-install-submit]')).toBeNull()
  })

  it('locks Install when the deployment exposes no plugin management', async () => {
    const view = page({ managementAvailable: false })
    clickPluginSubTab(view, 'official')
    await awaitBundleGroups(view)
    const install = view.container
      .querySelector('[data-bundle="catalog-bundle"] [data-bundle-install]') as HTMLButtonElement
    expect(install.disabled).toBe(true)
    expect(install.getAttribute('title')).toBe('official.write.unavailable')
  })

  it('opens the install dialog from the panel head and keeps Install inert until a spec is typed', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-markets-install-open]')).not.toBeNull()
    })
    fireEvent.click(view.baseElement.querySelector('[data-markets-install-open]') as HTMLElement)
    expect(view.getByRole('dialog', { name: 'install.title' })).not.toBeNull()
    // The single Install action stays inert until the field holds a spec; it
    // neither inspects nor installs on its own.
    expect((view.baseElement.querySelector('[data-install-submit]') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(view.getByRole('textbox', { name: 'install.spec' }), { target: { value: '@scope/demo' } })
    expect((view.baseElement.querySelector('[data-install-submit]') as HTMLButtonElement).disabled).toBe(false)
  })

  it('surfaces an inspection refusal with the Host reason instead of installing', async () => {
    storeDoubles.inspect.mockResolvedValue({ status: 'refused', problem: 'already-installed', reason: 'already there' })
    const view = page()
    clickPluginSubTab(view, 'official')
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-markets-install-open]')).not.toBeNull()
    })
    fireEvent.click(view.baseElement.querySelector('[data-markets-install-open]') as HTMLElement)
    fireEvent.change(view.getByRole('textbox', { name: 'install.spec' }), { target: { value: 'demo-plugin' } })
    // The single Install action inspects implicitly, so a refusal returns to the field.
    fireEvent.click(view.baseElement.querySelector('[data-install-submit]') as HTMLElement)
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-install-problem="already-installed"]')).not.toBeNull()
    })
    expect(view.getByText('already there')).not.toBeNull()
    expect(storeDoubles.installBundle).not.toHaveBeenCalled()
  })

  it('runs the install, streams its phase, and reports the settled bundle', async () => {
    const view = page()
    clickPluginSubTab(view, 'official')
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-markets-install-open]')).not.toBeNull()
    })
    fireEvent.click(view.baseElement.querySelector('[data-markets-install-open]') as HTMLElement)
    fireEvent.change(view.getByRole('textbox', { name: 'install.spec' }), { target: { value: '@scope/demo' } })
    fireEvent.click(view.baseElement.querySelector('[data-install-submit]') as HTMLElement)
    await waitFor(() => {
      expect(storeDoubles.installBundle).toHaveBeenCalledWith('@scope/demo')
    })
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-install-done]')).not.toBeNull()
    })
    expect(view.baseElement.querySelector('[data-install-done]')!.textContent)
      .toBe(spelled('install.done.known', 'demo-plugin'))
  })

  it('offers approval-and-retry when a failed run left install scripts pending', async () => {
    storeDoubles.installBundle.mockResolvedValue({
      changed: false, application: 'failed', stage: 'install', target: 'demo-plugin',
      error: { code: 'operation-error', diagnostic: 'build scripts blocked' },
      pendingBuilds: ['esbuild', 'sharp'],
    })
    const view = page()
    clickPluginSubTab(view, 'official')
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-markets-install-open]')).not.toBeNull()
    })
    fireEvent.click(view.baseElement.querySelector('[data-markets-install-open]') as HTMLElement)
    fireEvent.change(view.getByRole('textbox', { name: 'install.spec' }), { target: { value: 'demo-plugin' } })
    fireEvent.click(view.baseElement.querySelector('[data-install-submit]') as HTMLElement)
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-install-approval]')).not.toBeNull()
    })
    // The pending names are the Host's own, listed verbatim.
    const approval = view.baseElement.querySelector('[data-install-approval]')!
    expect(approval.textContent).toContain('esbuild')
    expect(approval.textContent).toContain('sharp')
    // The plain submit yields to the approval action, which retries with them.
    expect(view.baseElement.querySelector('[data-install-submit]')).toBeNull()
    storeDoubles.installBundle.mockClear()
    fireEvent.click(view.baseElement.querySelector('[data-install-approve]') as HTMLElement)
    await waitFor(() => {
      expect(storeDoubles.installBundle).toHaveBeenCalledWith('demo-plugin')
    })
  })

  it('cancels a run in flight and reports the Host cancellation answer', async () => {
    // Hold the install open so the cancel button is reachable mid-run.
    let release: (() => void) | undefined
    storeDoubles.installBundle.mockImplementation(() => new Promise((resolve) => {
      release = () => { resolve({ changed: true, application: 'applied', stage: 'enable', target: 'demo-plugin', bundle: 'demo-plugin' }) }
    }))
    const view = page()
    clickPluginSubTab(view, 'official')
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-markets-install-open]')).not.toBeNull()
    })
    fireEvent.click(view.baseElement.querySelector('[data-markets-install-open]') as HTMLElement)
    fireEvent.change(view.getByRole('textbox', { name: 'install.spec' }), { target: { value: 'demo-plugin' } })
    fireEvent.click(view.baseElement.querySelector('[data-install-submit]') as HTMLElement)
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-install-phase="installing"]')).not.toBeNull()
    })
    fireEvent.click(view.baseElement.querySelector('[data-install-cancel]') as HTMLElement)
    await waitFor(() => {
      expect(storeDoubles.cancelInstall).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(view.baseElement.querySelector('[data-install-cancelled]')).not.toBeNull()
    })
    release?.()
  })

  it('hides the install trigger and locks the switches when the deployment exposes no management', async () => {
    // A store whose read says this deployment manages no profile: every write
    // affordance must lock rather than offer a call the Host would refuse.
    const viewed = page({ managementAvailable: false })
    clickPluginSubTab(viewed, 'official')
    await awaitBundleGroups(viewed)
    expect(viewed.container.querySelector('[data-markets-install-open]')).toBeNull()
    const bundleSwitch = viewed.container
      .querySelector('[data-bundle="demo-bundle"] [role="switch"]') as HTMLButtonElement
    expect(bundleSwitch.disabled).toBe(true)
    expect(bundleSwitch.getAttribute('title')).toBe('official.write.unavailable')
    fireEvent.click(bundleSwitch)
    expect(storeDoubles.setBundleEnabled).not.toHaveBeenCalled()
  })
})
