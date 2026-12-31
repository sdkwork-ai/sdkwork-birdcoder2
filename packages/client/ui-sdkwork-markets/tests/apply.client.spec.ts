// @vitest-environment jsdom
/** ui-sdkwork-markets apply wiring: the sidebar quick entry and the public
 * market page, the page keyed by the `markets` mode id, registered once their
 * slot declarations are on the ledger; teardown cascades. The page's
 * injection also carries the create/add prompt dispatch over the sessions
 * and workspaces services. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SlotRegistry, createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import type { SessionListState } from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-sdkwork-markets/client'
import type {
  MarketsActionInjected, MarketsPageInjected,
} from '@deepseek-ai/dsh-client-ui-sdkwork-markets/client'
import { MarketsAction } from '../src/client/MarketsAction.tsx'
import { MarketsPage } from '../src/client/MarketsPage.tsx'
import { SkillsToast } from '../src/client/SkillsToast.tsx'
import { SummonToast } from '../src/client/SummonToast.tsx'

const ACTIONS = 'sidebar.actions'
const PAGE = 'mode.page'
const OVERLAY = 'shell.overlay'

async function bench(declare = true, withDraftOpener = true) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  const layout = {
    setMode: vi.fn(),
    openPanel: vi.fn(),
    selectPanelSource: vi.fn(),
    closePanel: vi.fn(),
    // The layout's panel selection, which this page no longer performs: the
    // SkillHub market is drawn inside the Skills tab rather than opened as a
    // full-page panel.
    selectPanel: vi.fn(),
  }
  ctx.provide('layout', layout)
  // The sessions/workspaces doubles: only the faces the dispatch reads.
  const sessions = {
    list: createSnapshotStore<SessionListState>(
      { ids: [], byId: {}, current: undefined, phase: 'ready', subagentsByParent: {}, jobsBySession: {}, currentAddress: undefined }),
    open: vi.fn(),
    scope: vi.fn(),
    sessionOf: vi.fn(),
  }
  ctx.provide('sessions', sessions)
  const workspaces = {
    startSession: vi.fn(),
    // The create/add flows resolve their target Workspace from this read face
    // before they hand the navigation to ui-workspace.
    list: createSnapshotStore({
      items: [{ workspaceId: 'workspace-1', sessionIds: [] }],
      archivedSessionIds: [],
      state: 'idle',
      phase: 'ready',
      error: null,
      baselinesReady: true,
      recentWorkspaceId: 'workspace-1',
    } as never),
  }
  ctx.provide('workspaces', workspaces)
  // The Workspace navigation face the "try it" hand-off opens a draft through.
  // A composition without it is a supported case (the hand-off then sends the
  // same text), so the bench can leave it out.
  const uiWorkspace = { startSession: vi.fn() }
  if (withDraftOpener) ctx.provide('uiWorkspace', uiWorkspace)
  // The SDKWork host adapter doubles: the adapter never mounts its App Store
  // runtime in this spec, so only the service keys the apply body reads.
  const env = {
    apiBaseUrl: () => '',
    accessToken: () => '',
    subscribe: () => () => {},
  }
  ctx.provide('env', env)
  const openSignIn = vi.fn()
  const iam = {
    controller: {
      getState: () => ({ session: null }),
      subscribe: () => () => {},
    },
    openSignIn,
  }
  ctx.provide('iam', iam)
  ctx.provide('sdkworkTokenManager', createTokenManager())
  const theme = {
    getTheme: () => ({ active: { colorScheme: 'light' as const } }),
  }
  ctx.provide('theme', theme)
  // The store's read path: a Host inventory Remote double, the manager Remote
  // double (roster + bundles + writes), and a settings scope double. The
  // inventory answers one empty snapshot; the scope serves no namespace, so
  // every row reads as not-yet-configurable. The `remote` root carries the
  // `$on` face the store subscribes its three Host events through, alongside
  // the dotted namespaces.
  const remote = {
    $on: vi.fn(() => () => {}),
    skills: {
      list: vi.fn(async () => ({
        ok: true as const,
        value: {
          skills: [{
            name: 'alpha-installed',
            description: 'installed alpha',
            modelInvocable: true,
            userInvocable: true,
            source: 'user',
            provider: 'skillhub',
          }],
        },
      })),
    },
    desktopFiles: {
      open: vi.fn(async () => ({ ok: true as const, value: { opened: true as const } })),
    },
    pluginInventory: {
      list: vi.fn(async () => ({
        ok: true as const,
        value: { entries: [], managementAvailable: true },
      })),
    },
    pluginManager: {
      listPlugins: vi.fn(async () => ({ ok: true as const, value: [] })),
      listBundles: vi.fn(async () => ({ ok: true as const, value: [] })),
      setPluginEnabled: vi.fn(async () => ({
        ok: true as const,
        value: { changed: true, application: 'applied', stage: 'enable', target: 'e1' },
      })),
      setBundleEnabled: vi.fn(async () => ({
        ok: true as const,
        value: { changed: true, application: 'applied', stage: 'enable', target: 'b1' },
      })),
      removeBundle: vi.fn(async () => ({
        ok: true as const,
        value: { changed: true, application: 'applied', stage: 'remove', target: 'b1' },
      })),
      inspect: vi.fn(async () => ({
        ok: true as const,
        value: { status: 'accepted', kind: 'registry', name: 'demo-plugin', bundle: true },
      })),
      installBundle: vi.fn(async () => ({
        ok: true as const,
        value: { changed: true, application: 'applied', stage: 'enable', target: 'demo-plugin', bundle: 'demo-plugin' },
      })),
      updateBundle: vi.fn(async () => ({
        ok: true as const,
        value: {
          from: 'demo-plugin', to: '2.0.0', step: 'install',
          result: { changed: true, application: 'applied', stage: 'enable', target: 'demo-plugin', bundle: 'demo-plugin' },
        },
      })),
      cancelInstall: vi.fn(async () => ({ ok: true as const, value: { status: 'cancelled' } })),
    },
  }
  ctx.provide('remote', remote as never)
  ctx.provide('remote.skills', remote.skills as never)
  ctx.provide('remote.desktopFiles', remote.desktopFiles as never)
  ctx.provide('remote.pluginInventory', remote.pluginInventory as never)
  const pluginManager = remote.pluginManager
  ctx.provide('remote.pluginManager', pluginManager as never)
  const configForm = {
    describe: () => ({
      getSnapshot: () => ({ view: { namespaces: [] } }),
      subscribe: () => () => {},
      ensure: async () => {},
      acceptView: () => {},
    }),
  }
  ctx.provide('configForms', configForm)
  // The fork sidebar's row registry, which owns which panel rows the column
  // draws: the page's apply declares the embedded SkillHub market there so the
  // plugin's own row is not a second entry to the same page.
  const suppressed: string[] = []
  const sdkworkSidebar = {
    suppressPanel: vi.fn((panelId: string) => {
      suppressed.push(panelId)
      return () => { suppressed.splice(suppressed.indexOf(panelId), 1) }
    }),
  }
  ctx.provide('sdkworkSidebar', sdkworkSidebar as never)
  // The merged ui-renderer registry also augments the 'slots' key, so the
  // accessor's static type is that class; the mounted service is the runtime's.
  const slots = ctx.get('slots') as unknown as SlotRegistry
  if (declare) {
    // Stand in for the sidebar shell and the frame: the root declares the
    // sidebar seat and the keyed page seat, the shell entry declares the
    // actions list seat.
    slots.register(
      {
        name: 'root',
        children: {
          'sidebar': { kind: 'single', scope: 'root' },
          [PAGE]: { kind: 'keyed', scope: 'root' },
          [OVERLAY]: { kind: 'list', scope: 'root' },
          // The frame declares the keyed `main` seat the SkillHub market (and
          // every other global panel) registers into; this bench stands in for
          // that declaration so a panel registration can be exercised.
          'main': { kind: 'keyed', scope: 'root' },
        },
      } as never,
      () => null,
    )
    slots.register(
      { name: 'sidebar', children: { [ACTIONS]: { kind: 'list', scope: 'root' } } } as never,
      () => null,
    )
  }
  return { ctx, slots, layout, sessions, workspaces, uiWorkspace, manager: pluginManager, remote, sdkworkSidebar, openSignIn }
}
describe('ui-sdkwork-markets apply', () => {
  it('declares the services it uses', () => {
    expect(inject).toEqual([
      'slots', 'locale', 'layout', 'sessions', 'workspaces', 'env', 'iam', 'theme',
      'remote', 'remote.desktopFiles', 'remote.pluginInventory', 'remote.pluginManager',
      'configForms', 'sdkworkTokenManager', 'remote.skills'])
  })

  it('registers the sidebar entry and the page keyed by the markets mode id', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [action] = b.slots.entries(ACTIONS)
    expect(action?.options.id).toBe('sdkwork-markets')
    expect(action?.options.order).toBe(40)
    expect(action?.component).toBe(MarketsAction)
    expect(action?.locale).toBe('markets')
    // The entry both opens the market page and selects its own row, which is
    // what keeps 专家·技能·插件·连接器 lit in the sidebar.
    ;(action.inject as unknown as () => MarketsActionInjected)().setMode()
    expect(b.layout.selectPanelSource).toHaveBeenCalledWith('sdkwork-markets', 'markets')
    expect(b.layout.openPanel).not.toHaveBeenCalled()

    const [page] = b.slots.entries(PAGE)
    expect(page?.options.key).toBe('markets')
    // The entry registers the page itself: one surface, one component, and the
    // child seats are authorized by that same registration. A wrapper between
    // the entry and the page splits that ownership.
    expect(page?.component).toBe(MarketsPage)
    // The Connectors built-in view's seats are declared here and its surface lands.
    // The Connectors built-in view's own seat. Its children (`connectors.actions`,
    // `connectors.custom`) belong to the view's registration, not this page's:
    // one declarer per slot.
    expect(b.slots.spec('connectors.builtin')).toMatchObject({ kind: 'single', scope: 'root' })
    expect(b.slots.spec('connectors.add')).toMatchObject({ kind: 'single', scope: 'root' })
    expect(b.slots.spec('connectors.actions')).toBeUndefined()
    expect(b.slots.spec('connectors.custom')).toBeUndefined()
    const overlays = b.slots.entries(OVERLAY)
    const toast = overlays.find(entry => entry.options.id === 'sdkwork-skills.toast')
    expect(toast?.component).toBe(SkillsToast)
    expect(toast?.locale).toBe('markets')
    const summonToast = overlays.find(entry => entry.options.id === 'sdkwork-summon.toast')
    expect(summonToast?.component).toBe(SummonToast)
    expect(summonToast?.locale).toBe('markets')
    // The market page declares the seven seats upstream's Plugins page
    // declared. That page is disabled in this composition, so without these
    // declarations the registrants have nowhere to land and the official group
    // silently loses every configuration card — a failure that shows up only as
    // a short list, not as an error.
    expect(b.slots.spec('plugins.item')).toMatchObject({ kind: 'list', scope: 'root' })
    for (const seat of ['plugins.detail.actions', 'plugins.detail.badge', 'plugins.detail.section'] as const) {
      expect(b.slots.spec(seat)).toMatchObject({ kind: 'list', scope: 'root' })
    }
    for (const seat of ['plugins.bundle.config', 'plugins.row.config', 'plugins.bundle.activation'] as const) {
      expect(b.slots.spec(seat)).toMatchObject({ kind: 'keyed', scope: 'root' })
    }
    const injected = (page.inject as unknown as () => MarketsPageInjected)()
    expect(injected.mode).toBe('markets')
    expect(typeof injected.dispatchPrompt).toBe('function')
    // The composer's Experts row reaches this page through the optional
    // `marketsExperts` service and its landing ledger. Both landings open the
    // market panel, publish the requested surface, and clear after the page
    // acknowledges them.
    const experts = b.ctx.get('marketsExperts') as
      | { createExpert(): void; openMarket(): void; openMine(): void }
      | undefined
    expect(typeof experts?.createExpert).toBe('function')
    expect(typeof experts?.openMarket).toBe('function')
    expect(typeof experts?.openMine).toBe('function')
    expect(injected.expertsRequest.getSnapshot()).toBeUndefined()
    b.layout.selectPanelSource.mockClear()
    experts?.openMarket()
    expect(b.layout.selectPanelSource).toHaveBeenCalledWith('sdkwork-markets', 'markets')
    expect(injected.expertsRequest.getSnapshot()).toBe('market')
    injected.onExpertsRequestHandled()
    expect(injected.expertsRequest.getSnapshot()).toBeUndefined()
    experts?.openMine()
    expect(injected.expertsRequest.getSnapshot()).toBe('mine')
    injected.onExpertsRequestHandled()
    expect(injected.expertsRequest.getSnapshot()).toBeUndefined()
    expect(injected.hooks.hostSnapshot.getSnapshot()).toMatchObject({ authenticated: false })
    expect(typeof injected.skillsCatalog.listMarketplace).toBe('function')
    expect(typeof injected.skillsCatalog.createInstallation).toBe('function')
    expect(typeof injected.requestSignIn).toBe('function')
    injected.requestSignIn()
    expect(b.openSignIn).toHaveBeenCalledOnce()
    expect(typeof injected.onSkillAdded).toBe('function')
    expect(typeof injected.onSkillImported).toBe('function')
    expect(typeof injected.onSkillAddFailed).toBe('function')
    expect(typeof injected.onEditInstalledSkill).toBe('function')
    expect(typeof injected.onOpenInstalledFolder).toBe('function')
    // The upstream navigation contract this page took over: `pluginNavigation`
    // is provided beside the page declaration (the only production consumer is
    // voice input, which opens its own bundle's configuration through it) and
    // the page consumes the request it publishes.
    const navigation = b.ctx.get('pluginNavigation') as {
      openBundle(name: string): void
      openSection(sectionId: string, entryId: string): void
    } | undefined
    expect(typeof navigation?.openBundle).toBe('function')
    expect(typeof navigation?.openSection).toBe('function')
    navigation?.openBundle('@deepseek-ai/dsh-experimental-voice-input-bundle')
    // The request opens the market page from outside the sidebar, and the
    // column shows the market, so the market row is what carries the selection.
    expect(b.layout.selectPanelSource).toHaveBeenCalledWith('sdkwork-markets', 'markets')
    expect(injected.bundleRequest.getSnapshot()).toBe('@deepseek-ai/dsh-experimental-voice-input-bundle')
    injected.onBundleRequestHandled()
    expect(injected.bundleRequest.getSnapshot()).toBeUndefined()
    // A tab that embeds another package's panel suppresses that package's own
    // sidebar row instead of listing it twice. The declaration is an owned
    // effect: unloading this plugin restores the rows. The Skills tab embeds no
    // foreign panel any more — its market is this page's own catalog — so no
    // skill-market key is suppressed here.
    expect(b.sdkworkSidebar.suppressPanel).not.toHaveBeenCalledWith('skill-market')
    // The expert library's row is suppressed the same way: the Experts tab is
    // the expert navigation entry, so the built-in experts package's own
    // sidebar row would be a second entry to the same experts.
    expect(b.sdkworkSidebar.suppressPanel).toHaveBeenCalledWith('sdkwork-experts')
    // The official group's second source rides the same injection as one live
    // ledger over the three seats the page renders from. With no registrant the
    // projection is empty, not absent. (The registrants' own views are drawn
    // through the page's child-slot render face, which the renderer supplies as
    // a prop — never through the injection.)
    const ledger = injected.ledger.getSnapshot()
    expect(ledger.items).toEqual([])
    expect(ledger.bundles.size).toBe(0)
    expect(ledger.rows.size).toBe(0)
    // Settings reachability is the Host's own answer, never a guess made from a
    // module name: a row is configurable when the Host serves the namespace
    // named after the entry's own id.
    expect(Array.isArray(injected.configForms.servedNamespaces())).toBe(true)
    expect(typeof injected.configForms.pageForm).toBe('function')
    expect(typeof injected.configForms.useServedNamespaces).toBe('function')
    expect('items' in injected).toBe(false)
    expect('renderItem' in injected).toBe(false)
    // The page is public: its injection carries no IAM session face.
    expect('authGate' in injected).toBe(false)
    // The plugin store is the page's one read/write face, wired from both
    // Remotes and already subscribed to the Host's three plugin events (plus
    // the connection reset) so a change from any surface lands here.
    const store = injected.store
    await store.refresh()
    const state = store.getSnapshot()
    expect(state.read.status).toBe('ready')
    expect(b.remote.$on).toHaveBeenCalledWith('plugin-manager/changed', expect.any(Function))
    expect(b.remote.$on).toHaveBeenCalledWith('plugin-manager/install-state', expect.any(Function))
    expect(b.remote.$on).toHaveBeenCalledWith('plugin-manager/install-log', expect.any(Function))
    // The write face unwraps the RemoteResult, so the page never handles the
    // transport envelope itself.
    await expect(store.setPluginEnabled('e1' as never, false)).resolves.toMatchObject({
      changed: true, application: 'applied',
    })
    expect(b.manager.setPluginEnabled).toHaveBeenCalledWith('e1', false)
  })

  it('starts the guided local-expert conversation through the Experts service', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const prompt = vi.fn(async () => ({ ok: true as const }))
    const uiWorkspace = b.uiWorkspace as typeof b.uiWorkspace & {
      openWorkspace?: (workspaceId: string, beforeOpen?: (sessionId: string) => void) => Promise<void>
    }
    uiWorkspace.openWorkspace = vi.fn(async (_workspaceId, beforeOpen) => {
      beforeOpen?.('session-1')
    })
    b.sessions.scope.mockReturnValue('scope-1')
    b.sessions.sessionOf.mockReturnValue({ prompt })
    const experts = b.ctx.get('marketsExperts') as { createExpert(): void }
    experts.createExpert()
    await vi.waitFor(() => {
      expect(prompt).toHaveBeenCalledWith(
        [{ type: 'text', text: expect.stringMatching(/本地运行专家|locally running expert/) }],
        'queue',
      )
    })
    expect(b.layout.setMode).toHaveBeenCalledWith('code')
    expect(uiWorkspace.openWorkspace).toHaveBeenCalledWith('workspace-1', expect.any(Function))
  })

  it('reads the official configuration entries off the live slot ledger', async () => {
    // The official group's second source is the `plugins.item` ledger. The
    // registrants are other plugins (in a stock deployment the host-plane
    // configuration pages: Shell, Agent loop, Subagent, Web search), so this
    // spec registers real entries on a real registry and checks that the
    // page's injected face observes them — the join between the two halves.
    const b = await bench(false)
    // The root declares the page seat; the market page declares `plugins.item`
    // itself, which is exactly what lets the registrants below land.
    b.slots.register(
      {
        name: 'root',
        children: { [PAGE]: { kind: 'keyed', scope: 'root' }, [OVERLAY]: { kind: 'list', scope: 'root' } },
      } as never,
      () => null,
    )
    await b.ctx.plugin({ inject: [...inject], apply }).await()

    // A registrant lands its entry, declaring its own order and title.
    b.slots.register({
      name: 'plugins.item', id: 'web-search', order: 40, label: () => 'Web search',
    } as never, () => null)
    b.slots.register({
      name: 'plugins.item', id: 'bash', order: 10, label: () => 'Shell',
    } as never, () => null)

    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()
    // The injected ledger is the ledger's own order, not the registration order.
    const items = injected.ledger.getSnapshot().items
    expect(items.map(item => item.id)).toEqual(['bash', 'web-search'])
    expect(items.map(item => item.label)).toEqual(['Shell', 'Web search'])
    // The entries' own views reach the panel through the page's props face
    // (`PropsRenderSlots<MarketsSeats>`), not through the injection: the
    // ctx-level renderSlot only serves `root`, so a call here would throw.
    expect('items' in injected).toBe(false)
    expect('renderItem' in injected).toBe(false)
  })

  it('raises a failed manager write instead of reporting an absent outcome', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()
    b.manager.setPluginEnabled.mockResolvedValueOnce({
      ok: false,
      error: { code: 'unavailable', message: 'no profile' },
    } as never)
    await expect(injected.store.setPluginEnabled('e1' as never, true)).rejects.toThrow(/setPluginEnabled/)
  })

  it('surfaces a ProblemDetail from a failed manager write with its field errors', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()
    b.manager.setPluginEnabled.mockResolvedValueOnce({
      ok: false,
      error: Object.assign(new Error('request failed'), {
        httpStatus: 422,
        code: 'VALIDATION_ERROR',
        problem: {
          status: 422,
          code: 40001,
          title: 'Validation failed',
          detail: 'The plugin row is locked.',
          errors: [{ field: 'entryId', message: 'must be writable' }],
        },
      }),
    } as never)
    await expect(injected.store.setPluginEnabled('e1' as never, true))
      .rejects.toThrow(/pluginManager\.setPluginEnabled: The plugin row is locked\. \(entryId: must be writable\)/)
  })

  it('covers the bundle and install faces through the same unwrapped store', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const store = (page.inject as unknown as () => MarketsPageInjected)().store

    // Bundle-layer write, bundle uninstall, and the install pair all reach
    // their own manager method and unwrap its envelope the same way.
    await expect(store.setBundleEnabled('demo-bundle', false)).resolves.toMatchObject({ application: 'applied' })
    expect(b.manager.setBundleEnabled).toHaveBeenCalledWith('demo-bundle', false)
    await expect(store.removeBundle('demo-bundle')).resolves.toMatchObject({ stage: 'remove' })
    expect(b.manager.removeBundle).toHaveBeenCalledWith('demo-bundle')

    // Opening the dialog, inspecting, then installing: the store carries the
    // inspection result and the settled bundle onto the session.
    store.openInstall('@scope/demo')
    await store.inspectInstall()
    expect(b.manager.inspect).toHaveBeenLastCalledWith('@scope/demo', {})
    expect(store.getSnapshot().install?.inspection).toMatchObject({ status: 'accepted', name: 'demo-plugin' })
    await store.runInstall()
    expect(b.manager.inspect).toHaveBeenLastCalledWith('@scope/demo', {})
    expect(b.manager.installBundle).toHaveBeenCalledWith('@scope/demo', expect.objectContaining({
      requestId: expect.any(String),
    }))
    expect(store.getSnapshot().install).toMatchObject({ phase: 'done', bundle: 'demo-plugin' })
  })

  it('refuses an inspect that names a problem, without installing anything', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const store = (page.inject as unknown as () => MarketsPageInjected)().store
    b.manager.inspect.mockResolvedValueOnce({
      ok: true,
      value: { status: 'refused', problem: 'already-installed', reason: 'already there' },
    } as never)

    store.openInstall('demo-plugin')
    await store.inspectInstall()
    const install = store.getSnapshot().install
    expect(install?.problem).toEqual({ problem: 'already-installed', reason: 'already there' })
    expect(install?.inspection).toBeUndefined()
    // Nothing was installed: the refusal is a pre-check, not a failed run.
    expect(b.manager.installBundle).not.toHaveBeenCalled()
  })

  it('rejects an install whose manager call fails, carrying the transport word', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const store = (page.inject as unknown as () => MarketsPageInjected)().store
    b.manager.installBundle.mockResolvedValueOnce({
      ok: false,
      error: { code: 'timeout', message: 'pnpm took too long' },
    } as never)

    store.openInstall('demo-plugin')
    await store.runInstall()
    const install = store.getSnapshot().install
    expect(install?.phase).toBe('failed')
    // The line a person reads is the Host's own message, prefixed with the
    // call it came from — never a generic "something went wrong".
    expect(install?.detail).toContain('pnpm took too long')
    expect(install?.detail).toContain('pluginManager.installBundle')
  })

  it('does not resurrect a closed install session after its run settles', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const store = (page.inject as unknown as () => MarketsPageInjected)().store
    let resolveInstall: ((value: unknown) => void) | undefined
    b.manager.installBundle.mockImplementationOnce(() => new Promise((resolve) => { resolveInstall = resolve }))
    store.openInstall('demo-plugin')
    const running = store.runInstall()
    await vi.waitFor(() => { expect(b.manager.installBundle).toHaveBeenCalled() })
    store.closeInstall()
    expect(store.getSnapshot().install).toBeUndefined()
    resolveInstall?.({
      ok: true,
      value: { changed: true, application: 'cancelled', stage: 'install', target: 'demo-plugin' },
    })
    await running
    await Promise.resolve()
    expect(store.getSnapshot().install).toBeUndefined()
  })

  it('surfaces structured server detail from a failed install settlement', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const store = (page.inject as unknown as () => MarketsPageInjected)().store
    b.manager.installBundle.mockResolvedValueOnce({
      ok: true,
      value: {
        changed: false,
        application: 'failed',
        stage: 'install',
        target: 'demo-plugin',
        error: Object.assign(new Error('request failed'), {
          code: 'VALIDATION_ERROR',
          problem: {
            status: 422,
            title: 'Validation failed',
            detail: 'The plugin package is invalid.',
            errors: [{ field: 'manifest', message: 'is required' }],
          },
        }),
      },
    } as never)
    store.openInstall('demo-plugin')
    await store.runInstall()
    const install = store.getSnapshot().install
    expect(install?.phase).toBe('failed')
    expect(install?.detail).toBe('The plugin package is invalid. (manifest: is required)')
  })

  it('surfaces structured server detail from failed update and remove changes', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const store = (page.inject as unknown as () => MarketsPageInjected)().store
    const failure = {
      application: 'failed',
      stage: 'remove',
      target: 'demo-plugin',
      error: {
        code: 'VALIDATION_ERROR',
        detail: 'The plugin record is locked.',
        errors: [{ field: 'version', message: 'must be semver' }],
      },
    }
    b.manager.updateBundle.mockResolvedValueOnce({
      ok: true,
      value: { from: 'demo-plugin', to: '2.0.0', step: 'install', result: failure },
    } as never)
    await expect(store.updatePlugin('demo-plugin', '2.0.0'))
      .rejects.toMatchObject({ message: 'pluginManager.updateBundle: The plugin record is locked. (version: must be semver)' })
    b.manager.removeBundle.mockResolvedValueOnce({ ok: true, value: { changed: false, ...failure } } as never)
    await expect(store.removePlugin('demo-plugin'))
      .rejects.toMatchObject({ message: 'pluginManager.removeBundle: The plugin record is locked. (version: must be semver)' })
  })

  it('dispatches a prompt: new session flow, then the prompt into the landed face', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()

    // A fresh session's face accepts the prompt.
    const sessionId = 'session-1' as SessionId
    const session = { prompt: vi.fn().mockResolvedValue({ ok: true, value: { accepted: true } }) }
    b.sessions.scope.mockReturnValue({ sessionId })
    b.sessions.sessionOf.mockReturnValue(session)

    injected.dispatchPrompt('prompt.create')
    // The flow switched the frame to the conversation surface and ran the
    // shared New Session action.
    expect(b.layout.setMode).toHaveBeenCalledWith('code')
    expect(b.uiWorkspace.startSession).toHaveBeenCalledTimes(1)
    expect(b.workspaces.startSession).not.toHaveBeenCalled()

    // The fresh session lands on the list (the connect resolves); the
    // dispatch's wait observes it and sends the prompt into the face.
    b.sessions.list.set({ ...b.sessions.list.getSnapshot(), ids: [sessionId], current: sessionId })
    await vi.waitFor(() => {
      expect(session.prompt).toHaveBeenCalledWith([{ type: 'text', text: 'prompt.create' }], 'queue')
    })
  })

  it('addresses the blank conversation New Session reuses', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()

    const sessionId = 'session-blank' as SessionId
    const session = { prompt: vi.fn().mockResolvedValue({ ok: true, value: { accepted: true } }) }
    b.sessions.scope.mockReturnValue({ sessionId })
    b.sessions.sessionOf.mockReturnValue(session)
    // New Session reuses the first reusable blank member, which can already be
    // the selected session; no current-id change follows the call.
    b.sessions.list.set({
      ...b.sessions.list.getSnapshot(),
      ids: [sessionId],
      current: sessionId,
      byId: {
        [sessionId]: { id: sessionId, displayTitle: 'New', running: false, blank: true, updatedAt: 0 },
      } as never,
    })

    injected.dispatchPrompt('prompt.reuse')
    expect(b.uiWorkspace.startSession).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => {
      expect(session.prompt).toHaveBeenCalledWith([{ type: 'text', text: 'prompt.reuse' }], 'queue')
    })
  })

  it('opens the summon conversation through the Workspace navigator', async () => {
    const b = await bench()
    const landedId = 'session-navigator' as SessionId
    const navigator = b.uiWorkspace as unknown as {
      openWorkspace: (workspaceId: string, beforeOpen?: (sessionId: SessionId) => void) => Promise<void>
    }
    navigator.openWorkspace = vi.fn(async (
      _workspaceId: string,
      beforeOpen?: (sessionId: SessionId) => void,
    ) => { beforeOpen?.(landedId) })
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()

    const session = { prompt: vi.fn().mockResolvedValue({ ok: true, value: { accepted: true } }) }
    b.sessions.scope.mockReturnValue({ sessionId: landedId })
    b.sessions.sessionOf.mockReturnValue(session)

    injected.dispatchPrompt('prompt.navigator')
    await vi.waitFor(() => {
      expect(navigator.openWorkspace).toHaveBeenCalledWith('workspace-1', expect.any(Function))
    })
    // The navigator names the destination before it opens, so the caller can
    // select and address it explicitly.
    expect(b.sessions.open).toHaveBeenCalledWith(landedId)
    await vi.waitFor(() => {
      expect(session.prompt).toHaveBeenCalledWith([{ type: 'text', text: 'prompt.navigator' }], 'queue')
    })
  })

  it('summons a team into a focused conversation and pins it without prompting', async () => {
    const b = await bench()
    const landedId = 'session-team' as SessionId
    const navigator = b.uiWorkspace as unknown as {
      openWorkspace: (workspaceId: string, beforeOpen?: (sessionId: SessionId) => void) => Promise<void>
    }
    navigator.openWorkspace = vi.fn(async (
      _workspaceId: string,
      beforeOpen?: (sessionId: SessionId) => void,
    ) => { beforeOpen?.(landedId) })
    b.sessions.list.set({ ...b.sessions.list.getSnapshot(), ids: [landedId], current: landedId })
    b.sessions.scope.mockReturnValue({ sessionId: landedId })
    const session = { prompt: vi.fn().mockResolvedValue({ ok: true, value: { accepted: true } }) }
    b.sessions.sessionOf.mockReturnValue(session)

    const card = document.createElement('div')
    card.setAttribute('data-composer-session-id', landedId)
    const input = document.createElement('input')
    card.append(input)
    document.body.append(card)
    const focus = vi.fn(() => { input.focus() })
    b.ctx.provide('conversation', { input: { for: () => ({ focus }) } })
    const bind = vi.fn(async () => undefined)
    b.ctx.provide('agencyExpertSummon', { bind })
    const enablement = { teams: [{ id: 'team-product' }], enabledTeams: [], enabledExperts: [], revision: 1 }
    b.ctx.provide('remote.sdkworkExperts', {
      getTeams: vi.fn(async () => ({ ok: true, value: enablement })),
      setTeamEnabled: vi.fn(async () => ({
        ok: true,
        value: { ...enablement, enabledTeams: ['team-product'], revision: 2 },
      })),
    })

    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()
    injected.onUseTeam({ teamId: 'team-product', name: '产品方案评审团' } as never)

    await vi.waitFor(() => {
      expect(bind).toHaveBeenCalledWith(landedId, {
        kind: 'team',
        slug: 'team-product',
        name: '产品方案评审团',
      })
    })
    expect(focus).toHaveBeenCalled()
    expect(input).toBe(document.activeElement)
    expect(session.prompt).not.toHaveBeenCalled()
    expect(b.uiWorkspace.startSession).not.toHaveBeenCalled()
    card.remove()
  })

  it('toasts the enable refusal and opens no conversation when a team summon fails', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const enablement = { teams: [{ id: 'team-product' }], enabledTeams: [], enabledExperts: [], revision: 1 }
    b.ctx.provide('remote.sdkworkExperts', {
      getTeams: vi.fn(async () => ({ ok: true, value: enablement })),
      setTeamEnabled: vi.fn(async () => ({ ok: false, error: { message: '配置版本冲突' } })),
    })
    const entry = b.slots.entries(OVERLAY).find(item => item.options.id === 'sdkwork-summon.toast')
    const face = (entry?.inject as unknown as () => {
      hooks: { toast: { getSnapshot: () => { message: string } | null } }
    })()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()

    injected.onUseTeam({ teamId: 'team-product', name: '产品方案评审团' } as never)
    await vi.waitFor(() => {
      expect(face.hooks.toast.getSnapshot()?.message).toContain('配置版本冲突')
    })
    expect(b.uiWorkspace.startSession).not.toHaveBeenCalled()
    expect(b.layout.setMode).not.toHaveBeenCalled()
  })

  it('addresses a reused blank conversation hidden from the list snapshot', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()

    const sessionId = 'session-hidden' as SessionId
    const session = {
      prompt: vi.fn().mockResolvedValue({ ok: true, value: { accepted: true } }),
      getSnapshot: () => ({ blank: true }),
    }
    b.sessions.scope.mockReturnValue({ sessionId })
    b.sessions.sessionOf.mockReturnValue(session)
    // Blank sessions are hidden from `byId` until their first prompt; the
    // mounted session face still reports the blank bit New Session reused.
    b.sessions.list.set({
      ...b.sessions.list.getSnapshot(),
      ids: [sessionId],
      current: sessionId,
      byId: {},
    })

    injected.dispatchPrompt('prompt.hidden')
    expect(b.uiWorkspace.startSession).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => {
      expect(session.prompt).toHaveBeenCalledWith([{ type: 'text', text: 'prompt.hidden' }], 'queue')
    })
  })

  it('opens a conversation with the skill in its composer when "try it" is chosen', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()

    // The record and the installed file's identity reach the plugin's own
    // hand-off, which composes the draft from them.
    const opened = await injected.onTrySkill(
      {
        id: 'skill-1',
        name: 'Alpha',
        skillKey: 'alpha',
      } as Parameters<MarketsPageInjected['onTrySkill']>[0],
      { name: 'alpha-installed', userInvocable: true },
    )
    expect(opened).toBe(true)

    // The market leaves for the conversation with the skill in the input box,
    // unsent: the reader finishes the sentence, and the Host resolves the same
    // `/name` gesture when they send it.
    expect(b.layout.setMode).toHaveBeenCalledWith('code')
    expect(b.uiWorkspace.startSession).toHaveBeenCalledWith(
      undefined,
      { prompt: '/alpha-installed ', whenDraftExists: 'replace' },
    )
    // Nothing is sent on the reader's behalf.
    expect(b.workspaces.startSession).not.toHaveBeenCalled()
  })

  it('sends the request when the composition has no Workspace surface', async () => {
    const b = await bench(true, false)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()

    const sessionId = 'session-2' as SessionId
    const session = { prompt: vi.fn().mockResolvedValue({ ok: true, value: { accepted: true } }) }
    b.sessions.scope.mockReturnValue({ sessionId })
    b.sessions.sessionOf.mockReturnValue(session)

    const opened = await injected.onTrySkill(
      {
        id: 'skill-1',
        name: 'Alpha',
        skillKey: 'alpha',
      } as Parameters<MarketsPageInjected['onTrySkill']>[0],
      { name: 'alpha-installed', userInvocable: true },
    )
    expect(opened).toBe(true)

    // The degraded path still carries the request: the same draft leaves as a
    // sent prompt, so a shell without the Workspace surface keeps the flow.
    expect(b.workspaces.startSession).toHaveBeenCalledTimes(1)

    b.sessions.list.set({ ...b.sessions.list.getSnapshot(), ids: [sessionId], current: sessionId })
    await vi.waitFor(() => {
      const call = session.prompt.mock.calls[0] as [{ type: string; text: string }[], string] | undefined
      expect(call?.[0]?.[0]?.text).toBe('/alpha-installed ')
      expect(call?.[1]).toBe('queue')
    })
  })

  it('does not open a conversation when the target skill is absent from the Host catalog', async () => {
    const b = await bench()
    b.remote.skills.list.mockResolvedValueOnce({ ok: true, value: { skills: [] } } as never)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(PAGE)
    const injected = (page.inject as unknown as () => MarketsPageInjected)()

    const opened = await injected.onTrySkill(
      {
        id: 'skill-1',
        name: 'Alpha',
        skillKey: 'alpha',
      } as Parameters<MarketsPageInjected['onTrySkill']>[0],
      { name: 'alpha-installed', userInvocable: true },
    )

    // A draft the composer cannot select would be worse than staying in the
    // market: the page reports the failed preflight instead of navigating.
    expect(opened).toBe(false)
    expect(b.layout.setMode).not.toHaveBeenCalled()
    expect(b.uiWorkspace.startSession).not.toHaveBeenCalled()
    expect(b.workspaces.startSession).not.toHaveBeenCalled()
  })

  it('teardown removes the entries and the dictionaries', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries(ACTIONS)).toHaveLength(1)
    expect(b.slots.entries(PAGE)).toHaveLength(1)
    expect(b.slots.entries(OVERLAY)).toHaveLength(2)
    await fiber.dispose()
    expect(b.slots.entries(ACTIONS)).toHaveLength(0)
    expect(b.slots.entries(PAGE)).toHaveLength(0)
    expect(b.slots.entries(OVERLAY)).toHaveLength(0)
  })
})
