/** The Connectors tab with its custom MCP servers section, add action, and import action, over the generated `connectors` Remote. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-plugin-manager/types'

import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-connectors/remote'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { AddServerAction } from './AddServerAction.tsx'
import { ConnectorsController } from './connectors-store.ts'
import { ConnectorsTab } from './ConnectorsTab.tsx'
import { CustomServersController } from './custom-servers-store.ts'
import { CustomServersSection } from './CustomServersSection.tsx'
import { ImportServersController } from './import-store.ts'
import { ImportServersAction } from './ImportServersAction.tsx'
import { en, ja, es, fr, de, ru, pt, zh } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /**
     * The Connectors view of a composition that hosts this tab as one surface, such as the SDKWork market's built-in
     * view: the host declares the seat and passes its own locale, the tab's surface declares the tab's
     * `connectors.actions` and `connectors.custom` children, and the tab draws its lists there with no page of its own.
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
/** The tab's id in `plugins.tab`. */
const TAB = 'connectors'
/** The add action's id in `connectors.actions`. */
const ADD_SERVER = 'add-server'
/** The import action's id in `connectors.actions`. */
const IMPORT_SERVERS = 'import-servers'

/** Services the tab and its state reads need. */
export const inject = ['slots', 'locale', 'remote', 'remote.pluginManager']

/**
 * Contribute the Connectors tab and follow the Host's bundle changes, then mount the `connectors` Remote and add the
 * custom servers section with its add and import actions once the manager's Remote exists.
 * @param ctx - the browser plugin context.
 * @param contribution - the generated `connectors` Remote definitions.
 * @returns the disposer that withdraws the section and its actions before their Remote.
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
  ctx.slots.inject('plugins.tab', () => ctx.slots.register({
    name: 'plugins.tab', id: TAB, label: () => t('title'), locale: NS, inject: () => face,
    children: { 'connectors.actions': { kind: 'list', scope: 'root' }, 'connectors.custom': { kind: 'single', scope: 'root' } },
  }, ConnectorsTab))
  // The same tab as one surface of a composition's own Connectors view. This registration declares the tab's own
  // children — which is what gives the tab its `renderSlot` — and the hosting page must not declare them again: a slot
  // has exactly one declarer, and a second declaration fails at registration.
  ctx.slots.inject('connectors.builtin', () => ctx.slots.register({
    name: 'connectors.builtin', locale: NS, inject: () => ({ ...face, showPages: false }),
    children: { 'connectors.actions': { kind: 'list', scope: 'root' }, 'connectors.custom': { kind: 'single', scope: 'root' } },
  }, ConnectorsTab))
  const unmountRemote = await ctx.remote.$mount(contribution)
  // A profile without the MCP manager keeps the tab without the section and its actions.
  const custom = ctx.inject(['remote.connectors', 'remote.mcpManager'], (scope) => {
    const servers = new CustomServersController(scope)
    scope.effect(() => async () => { await servers.dispose() }, 'connectors: custom servers')
    const section = servers.face()
    scope.slots.inject('connectors.custom', () => scope.slots.register({
      name: 'connectors.custom', locale: NS, inject: () => section,
    }, CustomServersSection))
    scope.slots.inject('connectors.actions', () => scope.slots.register({
      name: 'connectors.actions', id: ADD_SERVER, locale: NS, inject: () => section,
    }, AddServerAction))
    const imports = new ImportServersController(scope)
    scope.effect(() => () => { imports.dispose() }, 'connectors: import')
    const importing = imports.face(servers.store)
    // The import action stands before the add action.
    scope.slots.inject('connectors.actions', () => scope.slots.register({
      name: 'connectors.actions', id: IMPORT_SERVERS, order: -1, locale: NS, inject: () => importing,
    }, ImportServersAction))
  })
  return async () => {
    await custom.dispose()
    await unmountRemote()
  }
}
