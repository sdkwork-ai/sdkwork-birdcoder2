/**
 * SDKWork bot plugin, browser half: the Bot mode.
 *
 * The rail cell directly below Home selects this package's own `bot` mode page,
 * which hosts the OpenMausBot application in the shell's native view — the
 * application refuses framing, so the page owns a rectangle and the shell draws
 * the application inside it. Registering a rail mode (not a code-surface panel)
 * is what keeps the frame free of the workspace sidebar: only the code surface
 * renders that column.
 *
 * Both entries demand a signed-in session first: the surface starts an application
 * with the person's own account, so entering it signed out would start that
 * application with nothing to authenticate as. The page enforces the same rule for
 * a mode reached any other way (a restored layout, or a session that ended while
 * it was open).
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
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { botSignIn, ensureSignedIn, signedInSource, type BotSignIn } from './auth.ts'
import { BotAction, type BotActionInjected } from './BotAction.tsx'
import { BotRailEntry, type BotRailEntryInjected } from './BotRailEntry.tsx'
import { BotView, type BotViewInjected } from './BotView.tsx'
import { en, zh } from './locales.ts'
import { BOT_MODE } from './surface.ts'

export type { BotActionInjected, BotActionProps } from './BotAction.tsx'
export type { BotRailEntryInjected, BotRailEntryProps } from './BotRailEntry.tsx'
export type { BotViewInjected, BotViewProps } from './BotView.tsx'
export type { BotSignIn } from './auth.ts'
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

  // The signed-in session this surface requires. The IAM service may arrive after
  // this plugin (a composition without one keeps opening the surface directly), so
  // the gate is resolved when it does and every reader looks it up live.
  let gate: BotSignIn | undefined
  // Resolved lazily as well as through the inject: a click that lands before the
  // IAM fiber did still sees the real service instead of opening ungated.
  const gateOf = (): BotSignIn | undefined => gate ?? botSignIn(ctx)
  const signedIn: HostObservable<boolean> = signedInSource(gateOf)
  ctx.inject(['iam'], (connected) => {
    gate = botSignIn(connected)
    connected.effect(() => () => { gate = undefined }, 'ui-sdkwork-bot: sign-in gate')
  })

  /**
   * Enter the Bot mode, demanding a session first.
   *
   * A signed-in person proceeds on the same tick; a signed-out one gets the
   * in-place sign-in surface and the mode opens only after it reports a session.
   */
  const enterBot = async (): Promise<void> => {
    if (!await ensureSignedIn(gateOf())) return
    ctx.layout.setMode(BOT_MODE)
  }

  // The surface: the application in the frame's centre column.
  ctx.slots.inject('mode.page', () => ctx.slots.register({
    name: 'mode.page',
    key: BOT_MODE,
    locale: NS,
    inject: (): BotViewInjected => ({
      hooks: { signedIn },
      requestSignIn: () => ensureSignedIn(gateOf()),
      authToken: () => gateOf()?.authToken(),
    }),
  }, BotView))

  // The rail cell directly below Home selects that mode.
  ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
    name: 'mode.rail.entry',
    key: BOT_MODE,
    locale: NS,
    inject: (): BotRailEntryInjected => ({ enter: enterBot }),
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
    inject: (): BotActionInjected => ({ open: enterBot }),
  }, BotAction))
}
