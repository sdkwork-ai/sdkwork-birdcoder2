/**
 * SDKWork bot plugin, browser half: the Bot mode.
 *
 * The rail cell directly below Home selects this package's own `bot` mode page,
 * which frames the OpenMausBot application. The page never names its origin: the
 * shell starts the application's server and answers through a loopback hop that
 * presents this shell as the owner and drops the application's framing refusals.
 * An iframe (rather than a native view) is what keeps the rail's own tooltips and
 * popovers drawn over the application. Registering a rail mode (not a
 * code-surface panel) is what keeps the frame free of the workspace sidebar: only
 * the code surface renders that column.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: the layout service Context merge, the AppModeId vocabulary, and the
// keyed `mode.page` seat this mode fills.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the rail's entry seat declaration (mode.rail.entry).
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
// Type-only: pulls the sidebar's Context merge and `sidebar.actions` seat.
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-sidebar/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { BotAction, type BotActionInjected } from './BotAction.tsx'
import { BotRailEntry, type BotRailEntryInjected } from './BotRailEntry.tsx'
import { BotView } from './BotView.tsx'
import { en, zh } from './locales.ts'
import { BOT_MODE } from './surface.ts'

export type { BotActionInjected, BotActionProps } from './BotAction.tsx'
export type { BotRailEntryInjected, BotRailEntryProps } from './BotRailEntry.tsx'
export type { BotViewProps } from './BotView.tsx'
export type { BotKey } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'bot'

/** Services required by the bot plugin. */
export const inject = ['slots', 'locale', 'layout']

/**
 * Client plugin body: register the dictionaries, the mode page that hosts the
 * application, and the two entries that select the mode.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-sdkwork-bot: dictionaries')

  // The surface: the application in the frame's centre column.
  ctx.slots.inject('mode.page', () => ctx.slots.register({
    name: 'mode.page',
    key: BOT_MODE,
    locale: NS,
    inject: (): Record<never, never> => ({}),
  }, BotView))

  // The rail cell directly below Home selects that mode.
  ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
    name: 'mode.rail.entry',
    key: BOT_MODE,
    locale: NS,
    inject: (): BotRailEntryInjected => ({ mode: BOT_MODE }),
  }, BotRailEntry))

  // The sidebar's quick entry: a way into this mode from the code surface, where
  // the sidebar exists. It selects the same mode, so the two entries agree.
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
      open: () => { ctx.layout.setMode(BOT_MODE) },
    }),
  }, BotAction))
}
