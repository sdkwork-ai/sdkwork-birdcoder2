/**
 * The Markets page: the center-column surface for the `markets` mode, keyed
 * into the frame's `mode.page` slot. The page header carries the category tab
 * bar (Plugins, Experts, Skills, Connectors) on the left and the catalog
 * tools on the right: a per-category search field, the Skills tab's installed
 * filter and its add affordance (find / upload / create skill), and the Plugins
 * add affordance (create or install plugin). The Skills cloud catalog draws no
 * toolbar of its own: it obeys the filter and search this row owns and
 * publishes the installed count the chip shows. The Experts tab's
 * my-catalog affordance opens the full-page My-experts view ({@link
 * MineExpertsPage}), which the view's back control leaves.
 * The Experts tab renders this package's own cloud catalog over the SDKWork
 * Agents app SDK. Skills renders a BirdCoder-owned catalog over the Skills app
 * SDK. Connectors renders the SDKWork MCP connector plugin's own panel page
 * ({@link McpConnectorSurface}). A crash boundary keeps any failed panel from
 * collapsing blank. Those catalogs read the SDKWork app-api and need the
 * application Access-Token the host environment provides. The adapter draws the
 * sign-in face when the host holds no credential at all and hands the gesture to
 * this application's own login entry; the catalog loads once a session lands.
 * The page stays the single owner of market navigation chrome. The embedded
 * Plugins catalog keeps its toolbar behavior, but the host places that toolbar
 * in the category row; the other embedded surfaces render without their own
 * headers.
 *
 * The Experts tab leads with its **cloud catalog** and lands on it. It no
 * longer splits into a cloud catalog and an expert market: `ExpertsCatalogPage`
 * draws the divisions, experts, teams and collections, and the built-in
 * `@deepseek-ai/dsh-client-ui-sdkwork-experts` package keeps the duties a
 * catalog cannot carry — the `@` picker, the summon tools, the team engine and
 * its settings page.
 *
 * The Connectors tab is one surface, not a sub-root: it frames the SDKWork MCP
 * connector plugin's panel page ({@link McpConnectorSurface}) — the connector
 * market (served from the `sdkwork-mcp` application's catalog), the installed
 * connections and their authorization, the cross-connection tool workbench, and
 * the connection diagnostics. There is no separate cloud-catalog chip: the
 * connector's own market *is* the cloud catalog, and a second, empty App Store
 * page beside it was dead chrome. The panel carries its own search, filters and
 * actions, and the two facts it needs from this side (the Workspace scope, and
 * the conversation an example Prompt opens) travel through {@link
 * McpConnectorBridge}.
 *
 * The Plugins tab is this application's own plugin surface — it replaces
 * upstream's Plugins page. The SDKWork Plugins catalog leads the tab, and the
 * application's official and installed views remain available alongside it.
 *
 * The Skills tab is one surface: its cloud catalog over the Skills app SDK,
 * which renders a featured shelf and a recommendation grid with categories,
 * sorting, cloud-library installation state, and details. The interface it
 * obeys lives in the header row — the search field, the installed filter and
 * the find / upload / create add menu — because those are the page's tools for
 * this category rather than a toolbar of the catalog's own. The catalog
 * publishes the installed count the header chip shows, so the two can never
 * disagree. A skill added here lands in the cloud library; the independent
 * SkillHub market owns local installation and execution, and a skill installed
 * there lands in the harness skill root and is published to `ctx.skills`, so
 * the Skills settings page lists it and the model can invoke it in the running
 * session.
 *
 * The page also declares — and therefore owns the render face of — the seven
 * seats the upstream Plugins page declares, so every configuration a plugin
 * registers for itself lands on a surface a person browses:
 *
 * - `plugins.item` — one card per configuration page, in the Official group;
 * - `plugins.bundle.config` / `plugins.row.config` — a bundle's own form and a
 *   declared row's own form, on that bundle's or row's page;
 * - `plugins.bundle.activation` — post-enable guidance, keyed by package name;
 * - `plugins.detail.actions` / `plugins.detail.badge` / `plugins.detail.section`
 *   — contributions to any open detail page, drawn with that page's subject.
 *
 * The page builds the whole face once ({@link MarketsPluginSlots}) and hands it
 * down, so the panels below draw a registrant's view without a slot call of
 * their own and the seat set lives in exactly one place.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import clsx from 'clsx'
import { Fragment, type ComponentType } from 'react'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { ModeIconProps } from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import {
  CheckPlateIcon, ConnectorsIcon, ExpertsIcon, InstalledIcon, OfficialIcon, MineIcon, PluginsIcon, PlusIcon,
  RefreshIcon, SearchIcon, SkillsIcon,
} from './icons.tsx'
import type { MarketsKey } from './locales.ts'
import type { ConfigLedger } from './configItems.ts'
import type { MarketsConfigForms } from './settingsForms.ts'
import type { PluginStore } from './pluginStore.ts'
import { MarketsAdd } from './MarketsAdd.tsx'
import { SkillsAdd } from './SkillsAdd.tsx'
import { PluginSourceDialog, type PluginSourceSubmission } from './PluginSourceDialog.tsx'
import { McpConnectorSurface } from './McpConnectorSurface.tsx'
import type { McpConnectorHostState, McpConnectorView } from './mcpConnectorPanel.ts'
import type { McpConnectorPanel } from './mcpConnectorPanel.ts'
import type { McpConnectorBridge } from './connectorBridge.ts'
import { ImportSkillDialog } from './ImportSkillDialog.tsx'
import {
  ExpertsCatalogSurface, SkillsCatalogSurface, SdkworkPluginsMarketplace,
  type MarketsHostRenderSnapshot,
} from './marketsHost.ts'
import type { SkillsCatalogActions } from './SkillsCatalogPage.tsx'
import type {
  ExpertRecord, ExpertsCatalogActions, ExpertTeamRecord,
} from './ExpertsCatalogPage.tsx'
import { findInstallation } from './pluginInstallation.ts'
import { SurfaceBoundary } from './SurfaceBoundary.tsx'
import { MineExpertsPage } from './MineExpertsPage.tsx'
import { PluginInstallDialog } from './PluginInstallDialog.tsx'
import { MarketplaceTabs } from './MarketplaceTabs.tsx'
import {
  OfficialPluginsPanel,
  type PluginRow,
} from './OfficialPluginsPanel.tsx'
import type { MarketsPluginSlots } from './PluginDetail.tsx'
import css from './MarketsPage.module.css'

/**
 * One market category tab id. The four top-level tabs are the market
 * categories; the three storefront categories are sub-roots whose panels switch
 * between the category's cloud catalog and its other views through the sub-tab
 * strip below the main bar. Plugins is the fourth: it is this application's own
 * plugin surface and has no cloud catalog.
 */
export type MarketsTab = 'plugins' | 'experts' | 'skills' | 'connectors'

/**
 * The Plugins tab's sub-views. The SDKWork catalog is hosted by the page and
 * the local official and installed roster views are rendered by this package.
 */
export type PluginsSubTab = 'market' | 'official' | 'installed'

/**
 * The tabs that render an embedded App Store market page. Plugins is hosted by
 * the SDKWork Plugins catalog, Experts renders this package's own cloud catalog,
 * Skills renders its own catalog over the Skills app SDK, and Connectors frames
 * the connector plugin's own panel page — so no tab embeds an App Store page.
 */
type CloudMarketsTab = Exclude<MarketsTab, 'plugins'>

/** The cloud categories that also offer a personal my-catalog entry. */
type MineMarketsTab = Exclude<MarketsTab, 'connectors' | 'plugins'>

/**
 * The Plugins tab's local roster views. The SDKWork catalog has its own
 * navigation chrome and does not render this strip while active.
 */
const PLUGIN_VIEW_IDS: readonly PluginsSubTab[] = ['market', 'official', 'installed']

/**
 * The chips a group break precedes. Only the boundary between the market view
 * and the two local views is a group break; the break is whitespace, since the
 * page draws no dividers.
 */
const PLUGIN_SUB_TAB_BREAKS: ReadonlySet<PluginsSubTab> = new Set<PluginsSubTab>(['official'])

/** The market categories, in tab-bar order (the panel marker's id space). */
const TAB_IDS: readonly MarketsTab[] = ['plugins', 'experts', 'skills', 'connectors']

/** Each category's dictionary keys, in {@link TAB_IDS} order. */
const TAB_KEYS = {
  plugins: 'tab.plugins',
  experts: 'tab.experts',
  skills: 'tab.skills',
  connectors: 'tab.connectors',
} as const satisfies Record<MarketsTab, MarketsKey>

/** Each category tab's leading glyph, in {@link TAB_IDS} order. */
const TAB_ICONS: Record<MarketsTab, ComponentType<ModeIconProps>> = {
  plugins: PluginsIcon,
  experts: ExpertsIcon,
  skills: SkillsIcon,
  connectors: ConnectorsIcon,
}

/** Each storefront category's search placeholder key, in {@link TAB_IDS} order.
 * Plugins has none: its panels carry their own search. */
const SEARCH_KEYS = {
  experts: 'search.experts',
  skills: 'search.skills',
  connectors: 'search.connectors',
} as const satisfies Record<CloudMarketsTab, MarketsKey>

/** The Plugins sub-tab's per-scope search placeholder, narrowed from
 * the global search when the panel switches to a sub-view. */
const PLUGIN_SUB_TAB_SEARCH_KEYS = {
  market: 'search.market',
  official: 'search.official',
  installed: 'search.installed',
} as const satisfies Record<PluginsSubTab, MarketsKey>

/** Each cloud category's my-catalog label key, in {@link TAB_IDS} order.
 * Connectors and Plugins have none: the connector panel carries its own
 * installed view, and the Plugins tab is this application's own roster. */
const MINE_KEYS = {
  experts: 'mine.experts',
  skills: 'mine.skills',
} as const satisfies Record<MineMarketsTab, MarketsKey>

/** The connector panel's views, in the order the header lists them. */
const CONNECTOR_VIEW_IDS: readonly McpConnectorView[] = ['market', 'installed', 'tools']

/** Each connector view's chip label; the two list views also show their count. */
const CONNECTOR_VIEW_KEYS = {
  market: 'connectors.view.market',
  installed: 'connectors.view.installed',
  tools: 'connectors.view.tools',
} as const satisfies Record<McpConnectorView, MarketsKey>

/** The Plugins sub-tab's per-scope chip label, in {@link PLUGIN_VIEW_IDS} order. */
const PLUGIN_SUB_TAB_KEYS = {
  market: 'subtab.market',
  official: 'subtab.official',
  installed: 'subtab.installed',
} as const satisfies Record<PluginsSubTab, MarketsKey>

/** Each Plugins sub-tab's leading glyph, in {@link PLUGIN_VIEW_IDS} order. */
const PLUGIN_SUB_TAB_ICONS: Record<PluginsSubTab, ComponentType<ModeIconProps>> = {
  market: PluginsIcon,
  official: OfficialIcon,
  installed: InstalledIcon,
}

/**
 * The seven seats this page hosts. Written as one union so the props face and
 * the registration's `children` declaration cannot drift apart: every key here
 * is declared in `index.ts`, and `__renders` enforces that at the register
 * call site.
 */
type MarketsSeats =
  | 'plugins.item'
  | 'plugins.bundle.config'
  | 'plugins.row.config'
  | 'plugins.bundle.activation'
  | 'plugins.detail.actions'
  | 'plugins.detail.badge'
  | 'plugins.detail.section'

/**
 * Contain render crashes of the embedded market page: the shared
 * {@link SurfaceBoundary} renders a complete, host-themed panel with a retry
 * action instead of letting the slot system's empty marker blank the column.
 */
const MarketsSurfaceBoundary = SurfaceBoundary

/** Injected business data for the Markets page. */
export interface MarketsPageInjected {
  /** The page's own mode id (the keyed registration's key). */
  mode: 'markets'
  /**
   * Dispatch one composed prompt into a fresh conversation and switch the
   * frame there (the create/add plugin and find/upload/create skill flows'
   * execution channel, and the installed roster's own settings channel).
   */
  dispatchPrompt: (text: string) => void
  /**
   * The plugin store: one owner for every read of the running tree and every
   * write to the profile, shared by the official/installed panels and the
   * install dialog so a change made in one shows up in the other.
   */
  store: PluginStore
  /**
   * The configuration ledgers the panels render from — the official items, the
   * bundles with a page-level form, and the rows with a page — as one live
   * source, so a plugin that registers its page after the first render still
   * lands a card.
   */
  ledger: HostObservable<ConfigLedger>
  /**
   * The Host's configuration forms, gated by the namespaces this deployment
   * serves: the roster offers a Settings affordance exactly when the Host
   * answers for that entry's own id.
   */
  configForms: MarketsConfigForms
  /** Open one installed row's configuration. */
  onConfigure: (row: PluginRow) => void
  /**
   * The bundle one `pluginNavigation.openBundle` call asked for, or undefined.
   * This page hosts the plugin surface a fork composition runs, so the upstream
   * navigation contract's request lands here.
   */
  bundleRequest: HostObservable<string | undefined>
  /** Clear the request once the roster has opened it. */
  onBundleRequestHandled: () => void
  /**
   * The cloud expert catalog reads owned by the SDKWork host adapter. The
   * Experts tab has one view — the catalog — and the tab renders it from this
   * seat, so the page never falls back to a bundled roster of its own.
   */
  expertsCatalog: ExpertsCatalogActions
  /**
   * Start a conversation with one catalog expert. The plugin half enables the
   * expert first, so the mention resolves in the new conversation.
   */
  onUseExpert: (expert: ExpertRecord) => void
  /**
   * Summon one catalog expert. The plugin half enables the expert and pins it to
   * a fresh conversation, where it shows as a removable composer chip and every
   * task in that conversation is delegated to it.
   */
  onSummonExpert: (expert: ExpertRecord) => void
  /** Assemble one catalog team in a fresh conversation. */
  onUseTeam: (team: ExpertTeamRecord) => void
  /**
   * The SDKWork MCP connector's panel (the first-party
   * `@sdkwork/dsh-mcp-connector` plugin under `plugins/`), or
   * undefined while its row is off or its browser half has not loaded. The
   * Connectors tab embeds the page that plugin serves; while the panel is
   * absent the tab states the connector is unavailable instead of framing a
   * route nobody serves.
   */
  mcpConnectorPanel: HostObservable<McpConnectorPanel | undefined>
  /**
   * The two facts the connector panel needs from this side of the frame: the
   * Workspace scope a new connection defaults to, and the conversation an
   * example Prompt opens.
   */
  connectorBridge: McpConnectorBridge
  /** Framework-bound SDKWork environment, identity, locale, and authentication. */
  hooks: { hostSnapshot: HostObservable<MarketsHostRenderSnapshot> }
  /** Skills API callbacks owned by the SDKWork host adapter. */
  skillsCatalog: SkillsCatalogActions
  /** Open the application's shared sign-in surface. */
  requestSignIn: () => void
  /** Report a transient cloud-library installation success. */
  onSkillAdded: (name: string) => void
  /** Report a transient cloud-library installation failure. */
  onSkillAddFailed: () => void
}

/**
 * The panel's explicit height.
 *
 * A mode frame is supposed to hand this page a definite height, and the panel's
 * `flex: 1` then takes whatever the category row leaves. A frame that sizes the
 * page by its content breaks that: the page grows past the window, the column
 * around it clips the overflow, and the panel — as tall as its content — never
 * scrolls. CSS cannot recover the missing height, so the panel measures the room
 * the window actually leaves below its own top edge and pins that. The measured
 * number equals the layout result in a well-behaved frame, and bounds the panel
 * in one that is not.
 *
 * @param panelRef - the scroll viewport this page mounts.
 * @returns the panel height in pixels, or undefined until the first measurement.
 */
function usePanelHeight(panelRef: { current: HTMLDivElement | null }): number | undefined {
  const [height, setHeight] = useState<number | undefined>()
  useEffect(() => {
    let frame = 0
    const measure = (): void => {
      const panel = panelRef.current
      if (panel === null) return
      const top = panel.getBoundingClientRect().top
      // Never taller than the window, and never taller than the room the mode
      // frame leaves below the page when that frame is smaller than the window.
      const pageBounds = panel.closest('[data-mode-page]')?.getBoundingClientRect()
      const bottom = Math.min(window.innerHeight, pageBounds === undefined ? window.innerHeight : pageBounds.bottom)
      setHeight(Math.max(160, Math.round(bottom - top - 2)))
    }
    // Measure after paint so the category row's own height is in place.
    frame = window.requestAnimationFrame(measure)
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    const page = panelRef.current?.closest('[data-mode-page]') ?? null
    if (observer !== undefined && page !== null) observer.observe(page)
    // The category row changes height when its chips wrap or the strip expands;
    // the panel's top moves with it, so the pinned height must follow.
    const header = page?.firstElementChild ?? null
    if (observer !== undefined && header !== null) observer.observe(header)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [panelRef])
  return height
}

/**
 * Full component props: runtime share + injected mode + the locale seat + the
 * child-slot render face.
 *
 * The seven seats are children of this page, so their views render through the
 * props face rather than through `ctx.slots.renderSlot` (which only serves
 * `root`). Declaring the seats is what lets other plugins register onto them;
 * holding the render face here is what lets the panels draw their views.
 */
export type MarketsPageProps =
  PropsRuntime<'mode.page'>
  & InjectFace<MarketsPageInjected>
  & PropsLocale<'markets'>
  & PropsRenderSlots<MarketsSeats>

/**
 * Render the Markets page with its category header and panel area.
 *
 * The Skills tab mirrors the Plugins tab's add affordance: its own trigger
 * (find via find-skills / upload via the import dialog / create via
 * skill-creator) rides the same prompt-dispatch channel. The cloud catalog's
 * header search filters Skills app SDK results.
 *
 * @param props - composed slot props (contract share + injected mode + locale seat).
 * @returns the page element tree.
 */
export function MarketsPage({
  mode, t, dispatchPrompt, store, ledger, configForms, onConfigure,
  bundleRequest, onBundleRequestHandled,
  expertsCatalog, onUseExpert, onUseTeam, mcpConnectorPanel, connectorBridge, renderSlot,
  onSummonExpert,
  useHostSnapshot, skillsCatalog, requestSignIn, onSkillAdded, onSkillAddFailed,
}: MarketsPageProps) {
  // The page builds the registrants' render face once and hands it down: each
  // panel draws a configuration entry's own `summary` or `page` view, a
  // bundle's or row's form, and the detail contributions, all through this one
  // object. The child seats render through the props face (the ctx-level one
  // only serves `root`), which is why the binding is closed over here.
  const slots: MarketsPluginSlots = {
    itemSummary: id => renderSlot('plugins.item', { view: 'summary' }, { only: id }),
    itemPage: (id, form) => renderSlot('plugins.item', { view: 'page', form }, { only: id }),
    bundleConfig: name => renderSlot('plugins.bundle.config', { view: 'page' }, { entryKey: name }),
    rowConfig: (key, form) => renderSlot('plugins.row.config', { view: 'page', form }, { entryKey: key }),
    detailActions: subject => renderSlot('plugins.detail.actions', { subject }),
    detailBadge: subject => renderSlot('plugins.detail.badge', { subject }),
    detailSection: subject => renderSlot('plugins.detail.section', { subject }),
    activation: (owner, name) => renderSlot('plugins.bundle.activation', owner, { entryKey: name }),
  }
  const hostSnapshot = useHostSnapshot(current => current)
  // The connector panel's Host half cannot read this browser's IAM session, and
  // `/app` catalog reads require `Authorization: Bearer <auth_token>`. Hand the
  // current credential over whenever it changes; signed out, the panel keeps
  // its previous static-token path.
  const connectorCredential = useMemo(() => {
    const authToken = hostSnapshot.session?.authToken?.trim() ?? ''
    if (authToken === '') return undefined
    const accessToken = hostSnapshot.session?.accessToken || hostSnapshot.accessToken
    return { apiBaseUrl: hostSnapshot.apiBaseUrl, accessToken, authToken }
  }, [
    hostSnapshot.apiBaseUrl,
    hostSnapshot.accessToken,
    hostSnapshot.session?.authToken,
    hostSnapshot.session?.accessToken,
  ])
  const [tab, setTab] = useState<MarketsTab>('plugins')
  // The SDKWork Plugins catalog is the default landing view.
  const [pluginSubTab, setPluginSubTab] = useState<PluginsSubTab>('market')
  const [query, setQuery] = useState('')
  // Which source-aware form is open: creating a plugin from a source, or
  // installing one from it. Both share one dialog so the three source forms
  // are described once.
  const [sourceMode, setSourceMode] = useState<'create' | 'install' | undefined>(undefined)
  const [skillDialogOpen, setSkillDialogOpen] = useState(false)
  // The Skills catalog's installed filter and its count. Both live here because
  // the header row — not the catalog panel — draws the chip: the catalog is
  // controlled by the filter and publishes the count it derives from the data
  // it loaded, so the chip and the panel can never disagree.
  const [skillsInstalledOnly, setSkillsInstalledOnly] = useState(false)
  const [skillsInstalledCount, setSkillsInstalledCount] = useState(0)
  // The Experts tab's my-catalog affordance swaps the whole market chrome for
  // the My-experts page; its back control restores the market exactly as it
  // stood (the market's own tab/query state lives above this flag).
  const [mineExpertsOpen, setMineExpertsOpen] = useState(false)
  // The connector panel's toolbar lives here, like the Skills tab's: the header
  // owns the view switch, the search field and the add action, and the framed
  // page reports its counts back so the chips and the panel can never disagree.
  const [connectorView, setConnectorView] = useState<McpConnectorView>('market')
  const [connectorQuery, setConnectorQuery] = useState('')
  const [connectorCounts, setConnectorCounts] = useState({ market: 0, installed: 0 })
  // One-shot "add connection" commands reach the frame through a counter, so a
  // second click is a new event rather than the same value.
  const [connectorAddSeq, setConnectorAddSeq] = useState(0)
  // The header's refresh control asks the page to reload the shelf from the
  // cloud catalog; a counter makes each click a new request.
  const [connectorRefreshSeq, setConnectorRefreshSeq] = useState(0)
  const onConnectorState = useCallback((state: McpConnectorHostState) => {
    setConnectorCounts(previous => (
      previous.market === state.counts.market && previous.installed === state.counts.installed
        ? previous
        : state.counts
    ))
    // The page's own view state follows the page when the page switches views
    // itself (a card action, the tool workbench's back control), so the header
    // chips stay the single description of what is on screen.
    setConnectorView(state.view)
  }, [])
  // The scroll viewport this page mounts. Each branch mounts one, and only one
  // is on screen at a time, so one ref and one measurement cover them all.
  const panelRef = useRef<HTMLDivElement>(null)
  const panelHeight = usePanelHeight(panelRef)
  const panelStyle = panelHeight === undefined ? undefined : { height: `${panelHeight}px` }

  const selectTab = (id: MarketsTab) => {
    setTab(id)
    setQuery('')
    setPluginSubTab('market')
    // A search field and a filter belong to the tab that showed them; entering
    // a category starts from its unfiltered catalog. The connector panel is
    // remounted with the tab, so its own view and search reset with it.
    setSkillsInstalledOnly(false)
    setSkillsInstalledCount(0)
    setConnectorView('market')
    setConnectorQuery('')
    setConnectorCounts({ market: 0, installed: 0 })
  }
  const categoryTabs = (
    <MarketplaceTabs
      tabs={TAB_IDS.map(id => ({ id, label: t(TAB_KEYS[id]), icon: TAB_ICONS[id] }))}
      selected={tab}
      ariaLabel={t('tabs.label')}
      onSelect={selectTab}
    />
  )

  // One `pluginNavigation.openBundle(name)` call — the contract upstream's
  // Plugins page served — lands the page on the Plugins tab and on a local
  // roster view, because a bundle's detail page lives under those two. The
  // request itself is handed to the roster below, which owns the open detail.
  const requestedBundle = useSyncExternalStore(bundleRequest.subscribe, bundleRequest.getSnapshot)
  useEffect(() => {
    if (requestedBundle === undefined) return
    setTab('plugins')
    setPluginSubTab(current => current === 'market' ? 'official' : current)
  }, [requestedBundle])

  // The MCP connector's panel, read the same way and for the same reason: the
  // Connectors tab swaps between the embedded connector page and the notice a
  // deployment without that row shows, live, without a reload.
  const connector = useSyncExternalStore(mcpConnectorPanel.subscribe, mcpConnectorPanel.getSnapshot)
  // The plugin store drives the local roster and shared installation dialog.
  const storeState = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => {
    // Refresh the Host management capability while the Plugins surface is open.
    if (tab !== 'plugins' || pluginSubTab !== 'market') return
    if (storeState.read.status !== 'loading') return
    void store.refresh().catch(() => {})
  }, [store, tab, pluginSubTab, storeState.read.status])

  // The mine view owns the whole column: the market chrome (tabs, tools,
  // panels) is not mounted behind it, so its back control is the only exit.
  if (mineExpertsOpen) {
    return (
      <MineExpertsPage
        t={t}
        dispatchPrompt={dispatchPrompt}
        onBack={() => { setMineExpertsOpen(false) }}
      />
    )
  }

  const marketSubTab = tab === 'plugins' && pluginSubTab === 'market'
  const showLocalPanel = tab === 'plugins' && (pluginSubTab === 'official' || pluginSubTab === 'installed')
  // The Connectors tab is one surface: the connector plugin's own panel page.
  // That page carries its own search and filters, so the header draws no
  // second, dead field beside it.
  const connectorPanelSubTab = tab === 'connectors'
  const embeddedPanelSubTab = connectorPanelSubTab
  const searchKey = tab === 'plugins' ? PLUGIN_SUB_TAB_SEARCH_KEYS[pluginSubTab] : SEARCH_KEYS[tab]
  const installBusy = storeState.install !== undefined && (
    storeState.install.phase === 'checking'
    || storeState.install.phase === 'installing'
    || storeState.install.phase === 'cancelling'
    || storeState.install.phase === 'applying'
  )
  const managementAvailable = storeState.read.status === 'ready' && storeState.read.snapshot.managementAvailable

  // One search field for the whole page: it filters the embedded catalog on
  // every category, and the Plugins catalog takes its query from here too.
  const pageSearch = (
    <div className={css.search}>
      <SearchIcon size={14} className={css.searchIcon} />
      <input
        className={css.searchInput}
        type="search"
        value={query}
        placeholder={t(searchKey)}
        aria-label={t(searchKey)}
        onChange={(e) => { setQuery(e.target.value) }}
      />
    </div>
  )

  if (marketSubTab) {
    return (
      <div className={css.page} data-mode={mode} data-mode-page={mode} data-markets-surface="sdkwork" data-plugin-market="">
        {/* The Plugins catalog is hosted by this page, so the row carries the
            same tools as every other category: the catalog's search and its
            Manage / Add pair live here, not inside the embedded page. The
            catalog itself renders only its category strip and cards. */}
        <div className={css.pluginMarketHeader}>
          {categoryTabs}
          <div className={css.tools}>
            {pageSearch}
            <button
              type="button"
              className={clsx(css.mineButton, css.mineButtonLive)}
              data-manage-plugins=""
              onClick={() => { setPluginSubTab('installed') }}
            >
              <InstalledIcon size={14} className={css.mineIcon} />
              {t('manage.plugins')}
            </button>
            <MarketsAdd
              t={t}
              onCreatePlugin={() => { setSourceMode('create') }}
              onInstallPlugin={() => { setSourceMode('install') }}
            />
          </div>
        </div>
        <SurfaceBoundary t={t}>
          <div className={clsx(css.marketScroll, css.pluginMarketViewport)} ref={panelRef} style={panelStyle}>
            <SdkworkPluginsMarketplace
              t={t}
              store={store}
              managementAvailable={managementAvailable}
              installBusy={installBusy}
              searchQuery={query}
              onSearchChange={setQuery}
              installationOf={plugin => findInstallation(
                plugin,
                storeState.read.status === 'ready' ? storeState.read.snapshot.bundles : [],
              )}
              onManage={() => { setPluginSubTab('installed') }}
              onAdd={() => { setSourceMode('install') }}
              onSectionChange={(section) => {
                setQuery('')
                if (section === 'plugins') {
                  setTab('plugins')
                  setPluginSubTab('market')
                } else if (section === 'skills') {
                  setTab('skills')
                } else {
                  setTab('experts')
                }
              }}
            />
          </div>
        </SurfaceBoundary>
        {!showLocalPanel && storeState.install !== undefined && <PluginInstallDialog t={t} store={store} install={storeState.install} />}
        {/* The row's Add menu offers both paths here too: a created plugin goes
            to the conversation, an install runs through this surface. */}
        {sourceMode !== undefined && (
          <PluginSourceDialog
            t={t}
            mode={sourceMode}
            {...sourceMode === 'create'
              ? { onGuided: () => { setSourceMode(undefined); dispatchPrompt(t('prompt.create')) } }
              : {}}
            onSubmit={(submission) => {
              setSourceMode(undefined)
              if (sourceMode === 'create') {
                dispatchPrompt(createFromSourcePrompt(t, submission))
                return
              }
              store.openInstall(submission.spec)
              void store.runInstall()
            }}
            onClose={() => { setSourceMode(undefined) }}
          />
        )}
      </div>
    )
  }

  return (
    <div
      className={css.page}
      data-mode={mode}
      data-mode-page={mode}
      data-markets-surface="sdkwork"
    >
      <div className={css.header}>
        {categoryTabs}
        {/* The embedded panels hand the column to their own page, which
            carries its own search and filters — so this header keeps only the
            category's own tools there, and draws no second, dead search field
            beside the panel's own. The storefront cloud catalogs and the local
            plugin views are the surfaces the header search serves. */}
        <div className={css.tools}>
          {!embeddedPanelSubTab && pageSearch}
          {/* The Skills catalog's row carries its own tools: the installed
              filter the catalog obeys and the add affordance, in the order the
              category pages use (search, filter, add). */}
          {tab === 'skills' && (
            <>
              <button
                type="button"
                className={clsx(css.installedFilter, skillsInstalledOnly && css.installedFilterActive)}
                aria-pressed={skillsInstalledOnly}
                data-skills-installed=""
                onClick={() => { setSkillsInstalledOnly(value => !value) }}
              >
                <CheckPlateIcon size={15} className={css.toolIcon} />
                {t('skills.catalog.installedCount', { count: String(skillsInstalledCount) })}
              </button>
              <SkillsAdd
                t={t}
                dispatchPrompt={dispatchPrompt}
                onImportSkill={() => { setSkillDialogOpen(true) }}
              />
            </>
          )}
          {tab === 'plugins' && pluginSubTab !== 'market' && (
            <MarketsAdd
              t={t}
              onCreatePlugin={() => { setSourceMode('create') }}
              onInstallPlugin={() => { setSourceMode('install') }}
            />
          )}
          {/* The Experts tab's my-catalog affordance opens the full-page
              My-experts view: the catalog above is the cloud shelf every
              reader starts from, and this is where a person manages the
              experts they created. Connectors has no such entry: the connector
              panel carries its own installed view, so a second one would be
              dead chrome. */}
          {tab === 'experts' && (
            <button
              type="button"
              className={clsx(css.mineButton, css.mineButtonLive)}
              data-mine-experts-entry=""
              onClick={() => { setMineExpertsOpen(true) }}
            >
              <MineIcon size={14} className={css.mineIcon} />
              {t(MINE_KEYS[tab])}
            </button>
          )}
          {/* The Connectors tab's row carries the connector page's own toolbar:
              the three views with their counts, the search field the page obeys,
              and the add action that opens the page's add dialog. This is the
              Skills tab's arrangement — one header row, no second toolbar inside
              the panel — so the category keeps a single line of chrome. */}
          {tab === 'connectors' && connector !== undefined && (
            <>
              <div
                className={css.connectorViews}
                role="tablist"
                aria-label={t('connectors.views.label')}
                data-connector-views=""
              >
                {CONNECTOR_VIEW_IDS.map(id => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={connectorView === id}
                    className={clsx(css.connectorViewChip, connectorView === id && css.connectorViewChipActive)}
                    data-connector-view={id}
                    onClick={() => { setConnectorView(id) }}
                  >
                    {t(CONNECTOR_VIEW_KEYS[id])}
                    {id !== 'tools' && (
                      <span className={css.connectorViewCount}>{connectorCounts[id]}</span>
                    )}
                  </button>
                ))}
              </div>
              <label className={css.search}>
                <SearchIcon size={14} className={css.searchIcon} />
                <input
                  className={css.searchInput}
                  type="search"
                  value={connectorQuery}
                  aria-label={t('search.connectors')}
                  placeholder={t('search.connectors')}
                  data-connector-search=""
                  onChange={(event) => { setConnectorQuery(event.currentTarget.value) }}
                />
              </label>
              <button
                type="button"
                className={clsx(css.mineButton, css.mineButtonLive)}
                data-markets-add="connectors"
                onClick={() => { setConnectorAddSeq(sequence => sequence + 1) }}
              >
                <PlusIcon size={14} className={css.mineIcon} />
                {t('connectors.add')}
              </button>
              <button
                type="button"
                className={css.connectorRefresh}
                data-connector-refresh=""
                title={t('connectors.refresh')}
                aria-label={t('connectors.refresh')}
                onClick={() => { setConnectorRefreshSeq(sequence => sequence + 1) }}
              >
                <RefreshIcon size={15} />
              </button>
            </>
          )}
        </div>
      </div>
      {/* The local plugin views keep their catalog entry beside Official and
          Installed. The SDKWork catalog renders its own navigation. */}
      {tab === 'plugins' && (
        <div
          className={css.subTabs}
          role="tablist"
          aria-label={t('subtabs.label')}
          data-plugins-subtabs
        >
          {PLUGIN_VIEW_IDS.map((id) => {
            const Icon = PLUGIN_SUB_TAB_ICONS[id]
            return (
              <Fragment key={id}>
                {PLUGIN_SUB_TAB_BREAKS.has(id) && <span className={css.subTabBreak} aria-hidden="true" />}
                <button
                  type="button"
                  role="tab"
                  className={clsx(css.subTab, pluginSubTab === id && css.subTabActive)}
                  aria-selected={pluginSubTab === id}
                  data-plugin-subtab={id}
                  onClick={() => { setPluginSubTab(id) }}
                >
                  <Icon size={12} className={css.subTabIcon} />
                  {t(PLUGIN_SUB_TAB_KEYS[id])}
                </button>
              </Fragment>
            )
          })}
        </div>
      )}
      <div
        className={css.panelArea}
        role="tabpanel"
        data-markets-tab={tab}
        data-plugins-subtab={tab === 'plugins' ? pluginSubTab : undefined}
      >
        <MarketsSurfaceBoundary t={t}>
          {connectorPanelSubTab
            ? (
              <McpConnectorSurface
                t={t}
                panel={connector}
                bridge={connectorBridge}
                colorScheme={hostSnapshot.colorScheme}
                view={connectorView}
                query={connectorQuery}
                locale={hostSnapshot.locale.startsWith('zh') ? 'zh-CN' : 'en'}
                addSeq={connectorAddSeq}
                refreshSeq={connectorRefreshSeq}
                onState={onConnectorState}
                credential={connectorCredential}
              />
            )
            : showLocalPanel
              ? (
                <OfficialPluginsPanel
                  scope={pluginSubTab === 'installed' ? 'installed' : 'official'}
                  t={t}
                  query={query}
                  store={store}
                  onConfigure={onConfigure}
                  ledger={ledger}
                  configForms={configForms}
                  slots={slots}
                  openRequest={requestedBundle}
                  onOpenRequestHandled={onBundleRequestHandled}
                />
              )
              : tab === 'experts'
                ? (
                  <div className={css.marketScroll} ref={panelRef} style={panelStyle}>
                    {/* The header's search field is the one search: its query
                            drives the catalog's controlled filter. */}
                    <ExpertsCatalogSurface
                      snapshot={hostSnapshot}
                      actions={expertsCatalog}
                      requestSignIn={requestSignIn}
                      onUseExpert={onUseExpert}
                      onSummonExpert={onSummonExpert}
                      onUseTeam={onUseTeam}
                      t={t}
                      searchQuery={query}
                      onClearSearch={() => { setQuery('') }}
                    />
                  </div>
                )
                : tab === 'skills'
                  ? (
                    <div className={css.marketScroll} ref={panelRef} style={panelStyle}>
                      <SkillsCatalogSurface
                        snapshot={hostSnapshot}
                        actions={skillsCatalog}
                        requestSignIn={requestSignIn}
                        onAdded={onSkillAdded}
                        onAddFailed={onSkillAddFailed}
                        t={t}
                        searchQuery={query}
                        onClearSearch={() => { setQuery('') }}
                        installedOnly={skillsInstalledOnly}
                        onInstalledOnlyChange={setSkillsInstalledOnly}
                        onInstalledCountChange={setSkillsInstalledCount}
                      />
                    </div>
                  )
                  : null}
        </MarketsSurfaceBoundary>
      </div>
      {/* The install dialog follows whichever plugin view started the run.
          The local official/installed panels mount their own copy inside the
          roster, so this page-level one stays off those views to keep a single
          overlay. */}
      {!showLocalPanel && storeState.install !== undefined && (
        <PluginInstallDialog t={t} store={store} install={storeState.install} />
      )}
      {sourceMode !== undefined && (
        <PluginSourceDialog
          t={t}
          mode={sourceMode}
          {...sourceMode === 'create'
            ? { onGuided: () => { setSourceMode(undefined); dispatchPrompt(t('prompt.create')) } }
            : {}}
          onSubmit={(submission) => {
            setSourceMode(undefined)
            if (sourceMode === 'install') {
              // Progress belongs to the market surface the install started from.
              setPluginSubTab('market')
              store.openInstall(submission.spec)
              void store.runInstall()
              return
            }
            dispatchPrompt(createFromSourcePrompt(t, submission))
          }}
          onClose={() => { setSourceMode(undefined) }}
        />
      )}
      {skillDialogOpen && (
        <ImportSkillDialog
          t={t}
          onSubmit={(text) => {
            setSkillDialogOpen(false)
            dispatchPrompt(text)
          }}
          onClose={() => { setSkillDialogOpen(false) }}
        />
      )}
    </div>
  )
}

/**
 * Compose the create-plugin prompt from one validated source.
 *
 * The conversation is still the creation channel (it writes the package), but
 * it now starts from the standard's own vocabulary: the form, the address, the
 * directory that distinguishes several plugins in one repository, the install
 * spec it must verify, and the requirement that the package declare its bundle
 * the way every installed plugin does.
 * @param t - the page's locale seat.
 * @param submission - the validated source and the identity the form recorded.
 * @returns the prompt text sent as one queued user turn.
 */
function createFromSourcePrompt(t: MarketsPageProps['t'], submission: PluginSourceSubmission): string {
  const source = submission.source
  const kind = t(source.kind === 'git' ? 'source.kind.git' : source.kind === 'archive' ? 'source.kind.archive' : 'source.kind.drive')
  return t('prompt.createFromSource')
    .replace('{name}', submission.name ?? '')
    .replace('{description}', submission.description ?? t('source.description.fallback'))
    .replace('{kind}', kind)
    .replace('{url}', source.url)
    .replace('{directory}', source.directory ?? t('prompt.sparse.fallback'))
    .replace('{spec}', submission.spec)
}
