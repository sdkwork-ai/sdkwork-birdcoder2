// @vitest-environment jsdom
/**
 * ui-sdkwork-bot apply wiring: this package owns the Bot mode. It registers the
 * keyed `mode.page` that hosts the embedded application, plus the rail cell and
 * the sidebar quick entry that select the mode. Registering a mode (not a
 * code-surface panel) is what keeps the workspace sidebar out of the frame.
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-sdkwork-bot/client'
import { BotAction, type BotActionInjected } from '../src/client/BotAction.tsx'
import { BotRailEntry, type BotRailEntryInjected } from '../src/client/BotRailEntry.tsx'
import { BotView } from '../src/client/BotView.tsx'
import { en, zh } from '../src/client/locales.ts'

const RAIL_ENTRY = 'mode.rail.entry'
const MODE_PAGE = 'mode.page'
const SIDEBAR_ACTION = 'sidebar.actions'
const MAIN = 'main'

async function bench(iam?: {
  signedIn?: boolean
  requestSignInInPlace?: () => Promise<boolean>
}) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  const layout = { setMode: vi.fn(), selectPanel: vi.fn() }
  ctx.provide('layout', layout)
  const requestSignInInPlace = vi.fn(iam?.requestSignInInPlace ?? (async () => true))
  if (iam !== undefined) {
    const state = { signedIn: iam.signedIn ?? false }
    ctx.provide('iam', {
      isSignedIn: () => state.signedIn,
      subscribe: () => () => {},
      requestSignInInPlace,
      authToken: () => (state.signedIn ? 'session-token' : undefined),
    })
  }
  // The merged ui-renderer registry also augments the 'slots' key, so the
  // accessor's static type is that class; the mounted service is the runtime's.
  const slots = ctx.get('slots') as unknown as SlotRegistry
  // Stand in for the frame's root entry: the keyed rail and mode-page seats, the
  // sidebar's quick-entry list, and the main-panel seat this package must leave
  // alone (a Bot main panel would keep the workspace sidebar on screen).
  slots.register(
    {
      name: 'root',
      children: {
        [RAIL_ENTRY]: { kind: 'keyed', scope: 'root' },
        [MODE_PAGE]: { kind: 'keyed', scope: 'root' },
        [SIDEBAR_ACTION]: { kind: 'list', scope: 'root' },
        [MAIN]: { kind: 'keyed', scope: 'root' },
      },
    } as never,
    () => null,
  )
  return { ctx, slots, layout, requestSignInInPlace }
}

describe('ui-sdkwork-bot apply', () => {
  it('declares the services it uses', () => {
    expect(inject).toEqual(['slots', 'locale', 'layout'])
  })

  it('registers the mode page that hosts the application', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [page] = b.slots.entries(MODE_PAGE)
    expect(page?.options.key).toBe('bot')
    expect(page?.component).toBe(BotView)
    expect(page?.locale).toBe('bot')
  })

  it('leaves the main-panel seat alone, so the workspace sidebar stays a code-surface concern', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    expect(b.slots.entries(MAIN)).toEqual([])
  })

  it('registers both entries, and each one selects the mode instead of a panel', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()

    const [cell] = b.slots.entries(RAIL_ENTRY)
    expect(cell?.options.key).toBe('bot')
    expect(cell?.component).toBe(BotRailEntry)
    const cellInjected = (cell?.inject as unknown as () => BotRailEntryInjected)()
    expect(typeof cellInjected.enter).toBe('function')

    const [action] = b.slots.entries(SIDEBAR_ACTION)
    expect(action?.options.id).toBe('sdkwork-bot')
    expect(action?.options.order).toBe(35)
    expect(action?.component).toBe(BotAction)
    expect(action?.locale).toBe('bot')
    // The row's settings-page label resolves through the active locale, so it
    // reads one of the registered dictionaries rather than a fixed language.
    expect([zh['entry.label'], en['entry.label']])
      .toContain((action?.options.label as () => string)())

    const actionInjected = (action?.inject as unknown as () => BotActionInjected)()
    await actionInjected.open()
    expect(b.layout.setMode).toHaveBeenCalledExactlyOnceWith('bot')
    // A panel selection would open the column over the code surface, which is
    // exactly the arrangement this mode replaces.
    expect(b.layout.selectPanel).not.toHaveBeenCalled()
  })

  it('enters signed in without a prompt', async () => {
    const b = await bench({ signedIn: true })
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [cell] = b.slots.entries(RAIL_ENTRY)
    const injected = (cell?.inject as unknown as () => BotRailEntryInjected)()
    await injected.enter()
    expect(b.requestSignInInPlace).not.toHaveBeenCalled()
    expect(b.layout.setMode).toHaveBeenCalledWith('bot')
  })

  it('demands a session before entering, and only enters once it exists', async () => {
    let grant!: (signedIn: boolean) => void
    const b = await bench({
      signedIn: false,
      requestSignInInPlace: () => new Promise<boolean>((resolve) => { grant = resolve }),
    })
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [cell] = b.slots.entries(RAIL_ENTRY)
    const injected = (cell?.inject as unknown as () => BotRailEntryInjected)()
    const entering = injected.enter()
    expect(b.requestSignInInPlace).toHaveBeenCalledTimes(1)
    expect(b.layout.setMode).not.toHaveBeenCalled()
    grant(true)
    await entering
    expect(b.layout.setMode).toHaveBeenCalledExactlyOnceWith('bot')
  })

  it('stays out of the mode when the sign-in demand is dismissed', async () => {
    const b = await bench({ signedIn: false, requestSignInInPlace: async () => false })
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [action] = b.slots.entries(SIDEBAR_ACTION)
    const injected = (action?.inject as unknown as () => BotActionInjected)()
    await injected.open()
    expect(b.requestSignInInPlace).toHaveBeenCalledTimes(1)
    expect(b.layout.setMode).not.toHaveBeenCalled()
  })

  it('names the entries and explains every absent-application state', () => {
    expect(zh['entry.label']).toBe('Bot')
    expect(zh['entry.aria']).toBe('打开 Bot')
    expect(en['entry.label']).toBe('Bot')
    expect(en['entry.aria']).toBe('Open Bot')
    for (const key of [
      'view.title', 'view.probing', 'view.unavailable', 'view.desktopOnly', 'view.retry',
      'gate.checking', 'gate.title', 'gate.detail', 'gate.action', 'gate.pending', 'gate.dismissed',
    ] as const) {
      expect(typeof zh[key]).toBe('string')
      expect(typeof en[key]).toBe('string')
    }
  })

  it('teardown removes the page and both entries', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries(MODE_PAGE)).toHaveLength(1)
    expect(b.slots.entries(RAIL_ENTRY)).toHaveLength(1)
    expect(b.slots.entries(SIDEBAR_ACTION)).toHaveLength(1)
    await fiber.dispose()
    expect(b.slots.entries(MODE_PAGE)).toEqual([])
    expect(b.slots.entries(RAIL_ENTRY)).toEqual([])
    expect(b.slots.entries(SIDEBAR_ACTION)).toEqual([])
  })
})
