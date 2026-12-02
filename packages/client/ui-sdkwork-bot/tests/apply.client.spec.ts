// @vitest-environment jsdom
/**
 * ui-sdkwork-bot apply wiring: this package owns the surface rather than
 * navigating to another plugin's. It registers the keyed `main` panel whose body
 * embeds OpenMausBot, plus the rail cell and the sidebar quick entry that select
 * it, so the mode rail and the sidebar keep their layout and the centre column
 * swaps to the embedded application. Teardown removes all three.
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
const SIDEBAR_ACTION = 'sidebar.actions'
const MAIN = 'main'
const BOT_PANEL = 'bot'

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  const layout = { setMode: vi.fn(), selectPanel: vi.fn() }
  ctx.provide('layout', layout)
  // The merged ui-renderer registry also augments the 'slots' key, so the
  // accessor's static type is that class; the mounted service is the runtime's.
  const slots = ctx.get('slots') as unknown as SlotRegistry
  // Stand in for the frame's root entry: the keyed mode-rail entry seat, the
  // sidebar's quick-entry list seat, and the keyed main-panel seat.
  slots.register(
    {
      name: 'root',
      children: {
        [RAIL_ENTRY]: { kind: 'keyed', scope: 'root' },
        [SIDEBAR_ACTION]: { kind: 'list', scope: 'root' },
        [MAIN]: { kind: 'keyed', scope: 'root' },
      },
    } as never,
    () => null,
  )
  return { ctx, slots, layout }
}

describe('ui-sdkwork-bot apply', () => {
  it('declares the services it uses', () => {
    expect(inject).toEqual(['slots', 'locale', 'layout'])
  })

  it('registers the panel whose body embeds the application', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [panel] = b.slots.entries(MAIN)
    expect(panel?.options.key).toBe(BOT_PANEL)
    expect(panel?.component).toBe(BotView)
    expect(panel?.locale).toBe('bot')
  })

  it('registers both navigation entries without waiting for another plugin', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()

    const [cell] = b.slots.entries(RAIL_ENTRY)
    expect(cell?.options.key).toBe('bot')
    expect(cell?.component).toBe(BotRailEntry)

    const [action] = b.slots.entries(SIDEBAR_ACTION)
    expect(action?.options.id).toBe('sdkwork-bot')
    expect(action?.options.order).toBe(35)
    expect(action?.component).toBe(BotAction)
    expect(action?.locale).toBe('bot')
    // The row's settings-page label resolves through the active locale, so it
    // reads one of the registered dictionaries rather than a fixed language.
    expect([zh['entry.label'], en['entry.label']])
      .toContain((action?.options.label as () => string)())

    const cellInjected = (cell?.inject as unknown as () => BotRailEntryInjected)()
    cellInjected.open()
    const actionInjected = (action?.inject as unknown as () => BotActionInjected)()
    actionInjected.open()
    // Both entries navigate by panel selection; the frame's mode never changes,
    // which is what keeps the rail and the sidebar exactly as they are.
    expect(b.layout.selectPanel).toHaveBeenCalledTimes(2)
    expect(b.layout.selectPanel).toHaveBeenNthCalledWith(1, BOT_PANEL)
    expect(b.layout.selectPanel).toHaveBeenNthCalledWith(2, BOT_PANEL)
    expect(b.layout.setMode).not.toHaveBeenCalled()
  })

  it('names both entries Bot / Bot and explains an absent application', () => {
    expect(zh['entry.label']).toBe('Bot')
    expect(zh['entry.aria']).toBe('打开 Bot')
    expect(en['entry.label']).toBe('Bot')
    expect(en['entry.aria']).toBe('Open Bot')
    // The panel's own states are copy owned by this dictionary, so a missing
    // application is explained in the active language rather than silently blank.
    for (const key of ['view.title', 'view.probing', 'view.unavailable', 'view.retry'] as const) {
      expect(typeof zh[key]).toBe('string')
      expect(typeof en[key]).toBe('string')
    }
  })

  it('teardown removes the panel and both entries', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries(MAIN)).toHaveLength(1)
    expect(b.slots.entries(RAIL_ENTRY)).toHaveLength(1)
    expect(b.slots.entries(SIDEBAR_ACTION)).toHaveLength(1)
    await fiber.dispose()
    expect(b.slots.entries(MAIN)).toEqual([])
    expect(b.slots.entries(RAIL_ENTRY)).toEqual([])
    expect(b.slots.entries(SIDEBAR_ACTION)).toEqual([])
  })
})
