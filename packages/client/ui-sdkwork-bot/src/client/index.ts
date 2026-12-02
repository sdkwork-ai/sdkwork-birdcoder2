/**
 * SDKWork bot plugin, browser half: the surface itself.
 *
 * The rail cell directly below Home and the sidebar quick entry both open this
 * package's own keyed `main` panel, whose body embeds OpenMausBot — a separate
 * application, not a module — in a frame (see `BotView.tsx`). Registering the
 * panel here is what makes the entries live: the frame shows the panel while it
 * is selected, so the mode rail and the sidebar keep their current layout and
 * the centre column swaps to the embedded application.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the layout service Context merge (ctx.layout) and the
// AppModeId vocabulary.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the rail's entry seat declaration (mode.rail.entry).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
// Type-only: pulls the sidebar's Context merge (ctx.sdkworkSidebar) and the
// `sidebar.actions` seat declaration.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-sidebar/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { BotAction, type BotActionInjected } from './BotAction.tsx'
import { BotRailEntry, type BotRailEntryInjected } from './BotRailEntry.tsx'
import { BotView } from './BotView.tsx'
import { en, zh } from './locales.ts'
import { BOT_MODE, BOT_PANEL_ID } from './surface.ts'
// Type-only: registers the `bot` locale namespace for every prop alias.
import type {} from './types.ts'

export type { BotActionInjected, BotActionProps } from './BotAction.tsx'
export type { BotRailEntryInjected, BotRailEntryProps } from './BotRailEntry.tsx'
export type { BotViewProps } from './BotView.tsx'
export type { BotKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'bot'

/** Services required by the bot plugin. */
export const inject = ['slots', 'locale', 'layout']

/**
 * Client plugin body: register the dictionaries, the panel the entries open,
 * and both navigation entries.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-bot: dictionaries')

  // The surface: OpenMausBot's page in the centre column. The frame renders this
  // keyed `main` entry while it is selected, exactly like the other panel pages,
  // so the mode rail and the sidebar keep their layout.
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: BOT_PANEL_ID,
    locale: NS,
    inject: (): Record<never, never> => ({}),
  }, BotView))

  // The rail cell directly below Home selects that panel. The frame never
  // switches to this mode; the cell follows the main-panel selection.
  ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
    name: 'mode.rail.entry',
    key: BOT_MODE,
    locale: NS,
    inject: (): BotRailEntryInjected => ({
      open: () => { ctx.layout.selectPanel(BOT_PANEL_ID) },
    }),
  }, BotRailEntry))

  // The sidebar's quick entry, directly after the scheduled-tasks row.
  ctx.slots.inject('sidebar.actions', () => ctx.slots.register({
    name: 'sidebar.actions',
    id: 'sdkwork-bot',
    // Directly after the scheduled-tasks entry, ahead of the market entry.
    order: 35,
    // The Sidebar settings page lists this entry by this label; the row's
    // own copy comes from the component.
    label: () => ctx.locale.bind(NS)('entry.label'),
    locale: NS,
    inject: (): BotActionInjected => ({
      open: () => { ctx.layout.selectPanel(BOT_PANEL_ID) },
    }),
  }, BotAction))
}
