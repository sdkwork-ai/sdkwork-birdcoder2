/** Connectors workspace section with custom MCP servers detail, import action, and confirmation overlay, over `connectors` Remote. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-plugin-manager/types'

import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-connectors/remote'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { ConnectorsController } from './connectors-store.ts'
import { createConnectorsSectionSource } from './connectors-section-source.ts'
import { ConnectorDetail, SERVER_ENTRY_PREFIX } from './ConnectorDetail.tsx'
import { ConnectorsTab, type ConnectorsTabFace } from './ConnectorsTab.tsx'
import { CustomServersController, type CustomServersFace, type CustomServersState } from './custom-servers-store.ts'
import { CustomServersFailureToast } from './CustomServersFailureToast.tsx'
import { CustomServersSection } from './CustomServersSection.tsx'
import { ImportServersController } from './import-store.ts'
import { ImportServersOverlay } from './ImportServersAction.tsx'
import { AddServerDialog } from './AddServerDialog.tsx'
import { StdioEnableConfirmation } from './StdioEnableConfirmation.tsx'
import { en, ja, es, fr, de, ru, pt, zh } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /**
     * The Connectors view of a composition that hosts this tab as one surface, such as the SDKWork market's built-in
     * view: the host declares the seat and passes its own locale, and the surface draws the official connectors and
     * custom servers with no page of its own.
     */
    'connectors.builtin': {
      kind: 'single'
      scope: 'root'
      owner: { readonly locale: string }
    }
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'connectors'
/** The section's id in `ctx.pluginSections` and key in `plugins.section.detail`. */
const SECTION_ID = 'connectors'

/** Services the section and its state reads need. */
export const inject = ['slots', 'locale', 'remote', 'remote.pluginManager']

/**
 * Contribute the Connectors section to the Installed Plugins sidebar, the fork's built-in Connectors view, and follow
 * the Host's bundle changes, then mount the `connectors` Remote and attach the custom servers detail, import action,
 * and confirmation overlay once the manager's Remote exists.
 * @param ctx - the browser plugin context.
 * @param contribution - the generated `connectors` Remote definitions.
 * @returns the disposer that withdraws the custom servers registrations before their Remote.
 */
export async function mountConnectors(ctx: ClientContext, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'connectors: dictionaries')
  const controller = new ConnectorsController(ctx)
  ctx.effect(() => () => { controller.dispose() }, 'connectors: controller')
  ctx.effect(() => {
    const disposers = [
      ctx.remote.$on('plugin-manager/changed', () => { controller.changed() }),
      ctx.on('connection/reset', () => { controller.changed() }),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'connectors: host invalidations')
  const face = controller.face(process.env.DSH_CLIENT_VERSION)
  const t = ctx.locale.bind(NS)
  const sectionSource = createConnectorsSectionSource(ctx, t, controller)

  // FORK DIVERGENCE: the SDKWork market's built-in Connectors view. Upstream's Plugins-page tab became the workspace
  // section above; this surface mirrors the custom servers controller into the view and forwards its add/import
  // openers to the overlays registered below.
  const builtinCustom = createSnapshotStore<CustomServersState>({
    status: 'unavailable', revision: '', servers: [], saving: false, failure: undefined, probes: {}, pendingEnable: null,
  })
  let builtinActions: Pick<CustomServersFace, 'ensure' | 'retry' | 'toggleServer' | 'save' | 'remove' | 'probe'> | undefined
  let openAdd = (): void => {}
  let openImport = (): void => {}
  ctx.slots.inject('connectors.builtin', () => ctx.slots.register({
    name: 'connectors.builtin',
    locale: NS,
    inject: (): ConnectorsTabFace & { showPages: boolean } => ({
      ...face,
      hooks: { ...face.hooks, customServers: builtinCustom },
      ensureCustom: () => { builtinActions?.ensure() },
      retryCustom: () => { builtinActions?.retry() },
      toggleServer: (server, enabled) => { builtinActions?.toggleServer(server, enabled) },
      save: (draft, id) => builtinActions?.save(draft, id) ?? Promise.resolve(false),
      remove: (id) => { builtinActions?.remove(id) },
      probe: (name) => { builtinActions?.probe(name) },
      openAdd: () => { openAdd() },
      openImport: () => { openImport() },
      showPages: false,
    }),
  }, ConnectorsTab))

  ctx.inject(['pluginSections'], (scope) => {
    scope.effect(
      () => scope.pluginSections.register({ id: SECTION_ID, order: 0, source: sectionSource.observable }),
      'connectors: workspace section',
    )
  })
  ctx.slots.inject('plugins.section.detail', () => ctx.slots.register({
    name: 'plugins.section.detail',
    key: SECTION_ID,
    locale: NS,
    inject: () => face,
    children: { 'connectors.custom': { kind: 'single', scope: 'root' } },
  }, ConnectorDetail))

  const unmountRemote = await ctx.remote.$mount(contribution)
  // A profile without the MCP manager keeps the official connectors without custom MCP server entries or `+` action.
  const custom = ctx.inject(['remote.connectors', 'remote.mcpManager', 'pluginNavigation'], (scope) => {
    const servers = new CustomServersController(scope)
    const section = servers.face()
    builtinActions = {
      ensure: section.ensure,
      retry: section.retry,
      toggleServer: section.toggleServer,
      save: section.save,
      remove: section.remove,
      probe: section.probe,
    }
    scope.effect(() => {
      const sync = (): void => { builtinCustom.set(servers.store.getSnapshot()) }
      sync()
      const off = servers.store.subscribe(sync)
      return () => {
        off()
        builtinActions = undefined
      }
    }, 'connectors: builtin view mirror')
    scope.effect(() => async () => {
      sectionSource.setCustomServers(undefined)
      await servers.dispose()
    }, 'connectors: custom servers')
    scope.slots.inject('connectors.custom', () => scope.slots.register({
      name: 'connectors.custom',
      locale: NS,
      inject: () => section,
    }, CustomServersSection))
    const imports = new ImportServersController(scope)
    scope.effect(() => () => { imports.dispose() }, 'connectors: import')
    const importing = imports.face(servers.store)
    const adding = createSnapshotStore(false)
    const closeAdd = (): void => { if (!servers.store.getSnapshot().saving) adding.set(false) }
    const creation = {
      ...section,
      hooks: { ...section.hooks, addServer: adding },
      closeAdd,
      added: (name: string): void => {
        adding.set(false)
        scope.pluginNavigation.openSection(SECTION_ID, `${SERVER_ENTRY_PREFIX}mcp-server-${name}`)
      },
    }
    openAdd = () => { section.dismissFailure(); adding.set(true) }
    openImport = importing.openImport
    sectionSource.setCustomServers(servers, section, {
      add: () => { section.dismissFailure(); adding.set(true) },
      import: importing.openImport,
    })
    scope.slots.inject('shell.overlay', () => scope.slots.register({
      name: 'shell.overlay', id: 'connectors.add-server', locale: NS, inject: () => creation,
    }, AddServerDialog))
    scope.slots.inject('shell.overlay', () => scope.slots.register({
      name: 'shell.overlay', id: 'connectors.import-servers', locale: NS, inject: () => importing,
    }, ImportServersOverlay))
    scope.slots.inject('shell.overlay', () => scope.slots.register({
      name: 'shell.overlay', id: 'connectors.stdio-confirm', locale: NS, inject: () => section,
    }, StdioEnableConfirmation))
    scope.slots.inject('shell.overlay', () => scope.slots.register({
      name: 'shell.overlay', id: 'connectors.failure', locale: NS, inject: () => creation,
    }, CustomServersFailureToast))
  })
  return async () => {
    openAdd = () => {}
    openImport = () => {}
    await custom.dispose()
    await unmountRemote()
  }
}
