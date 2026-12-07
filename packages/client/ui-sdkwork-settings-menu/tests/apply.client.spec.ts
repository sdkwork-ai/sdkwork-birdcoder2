// @vitest-environment jsdom
/** Registrations, the account service, theme mirror, dictionaries, and teardown. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-sdkwork-settings-menu/client'
import { AccountRuntime } from '../src/client/account.ts'
import { createSettingsMenuStore } from '../src/client/menu-store.ts'
import { CloseLabel, HeaderContent, TriggerContent } from '../src/client/chrome.tsx'
import { GeneralSection } from '../src/client/GeneralSection.tsx'
import { SettingsDocumentAction } from '../src/client/SettingsDocumentAction.tsx'
import type { SettingsDocumentActionInjected } from '../src/client/SettingsDocumentAction.tsx'

// The service reads its initial locale from the browser; these specs assert
// the shipped Chinese copy, so they state the browser they assume.
usePinnedBrowserLanguages('zh-CN')

/** The seats this plugin fills for a loopback browser (slot name → expected component). */
const SEATS = [
  ['settings.trigger', TriggerContent],
  ['settings.header', HeaderContent],
  ['settings.action', SettingsDocumentAction],
  ['settings.close', CloseLabel],
  ['settings.section', GeneralSection],
] as const

async function bench(isLoopback = true) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  const settingsDescribe = vi.fn(() => Promise.resolve({
    rpcId: 'settings-menu' as never,
    result: {
      ok: true as const,
      value: {
        writable: true,
        hasDocument: true,
        namespaces: [],
      },
    },
  }))
  const settingsOpenDocument = vi.fn(() => Promise.resolve({
    rpcId: 'settings-open' as never,
    result: { ok: true as const, value: { opened: true as const } },
  }))
  ctx.provide('connection', {
    api: { settings: { describe: settingsDescribe, openDocument: settingsOpenDocument } },
    isLoopback,
  } as never)
  const theme = {
    getTheme: () => ({ preference: 'light', revision: 0 }),
    setTheme: vi.fn(),
  }
  ctx.provide('theme', theme as never)
  // The merged ui-renderer registry also augments the 'slots' key, so the
  // accessor's static type is that class; the mounted service is the runtime's.
  return { ctx, slots: ctx.get('slots') as unknown as SlotRegistry, locale, settingsDescribe, settingsOpenDocument, theme }
}

/**
 * Declare the declaration chain the way ui-layout + ui-sdkwork-app-modes do: the
 * root entry declares the mode rail and the rail entry declares the settings
 * seat; the settings child slots come from the shell occupant's own register.
 */
function declare(slots: SlotRegistry): () => void {
  const rootDispose = slots.register(
    { name: 'root', children: { 'mode.rail': { kind: 'single', scope: 'root' } } } as never,
    () => null,
  )
  const railDispose = slots.register(
    {
      name: 'mode.rail',
      children: { 'mode.rail.settings': { kind: 'single', scope: 'root' } },
    } as never,
    () => null,
  )
  return () => { rootDispose(); railDispose() }
}

function generalEntry(slots: SlotRegistry) {
  return slots.entries('settings.section').find(e => e.component === GeneralSection)
}

describe('ui-sdkwork-settings-menu apply', () => {
  it('declares the services it uses', () => {
    expect(inject).toEqual(['slots', 'locale', 'theme', 'connection'])
  })

  it('provides the anonymous account service', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const account = b.ctx.get('account')
    expect(account).toBeInstanceOf(AccountRuntime)
    expect(account!.getSnapshot()).toEqual({ signedIn: false })
    await expect(account!.logout()).resolves.toBeUndefined()
  })

  it('fills all five seats for declarations before or after apply', async () => {
    const before = await bench()
    declare(before.slots)
    await before.ctx.plugin({ inject: [...inject], apply }).await()
    for (const [name, component] of SEATS) {
      expect(before.slots.entries(name)[0].component).toBe(component)
    }
    const entry = generalEntry(before.slots)!
    expect(entry.options).toMatchObject({ id: 'general', order: -200 })
    // The nav label is a locale-following thunk; owners resolve at read time.
    expect(resolveSlotLabel(entry.options.label)).toBe('通用')
    expect(before.slots.spec('settings.general.item')).toEqual({ kind: 'list', scope: 'root' })
    expect(before.slots.entries('settings.general.item')).toEqual([])
    // The onboarding hole stays declared for feature-owned steps; this plugin
    // no longer seats one.
    expect(before.slots.entries('settings.onboarding')).toEqual([])
    const action = before.slots.entries('settings.action')[0]
    const actionInjected = (action.inject as unknown as () => SettingsDocumentActionInjected)()
    expect(actionInjected.controller.store.getSnapshot().status).toBe('idle')
    // The snapshot rides the reserved `hooks` compartment; the renderer binds it
    // to a `useSnapshot` prop, so the inject face carries the bare source.
    expect(actionInjected.hooks.snapshot.getSnapshot().status).toBe('idle')
    // Copy rides the standard locale seat: every seat declares the namespace.
    for (const [name] of SEATS) {
      expect(before.slots.entries(name)[0].locale).toBe('settings.menu')
    }
    const after = await bench()
    await after.ctx.plugin({ inject: [...inject], apply }).await()
    for (const [name] of SEATS) expect(after.slots.entries(name)).toHaveLength(0)
    declare(after.slots)
    await Promise.resolve()
    for (const [name, component] of SEATS) {
      expect(after.slots.entries(name)[0].component).toBe(component)
      // The self-inflicted ledger notifications hit the duplicate guard.
      expect(after.slots.entries(name)).toHaveLength(1)
    }
    await vi.waitFor(() => {
      expect(after.slots.spec('settings.general.item')).toEqual({ kind: 'list', scope: 'root' })
    })
  })

  it('registers the zh/en settings dictionaries and frees the seats on teardown', async () => {
    const b = await bench()
    declare(b.slots)
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.locale.bind('settings.menu')('title')).toBe('设置')
    expect(b.locale.bind('settings.menu')('menu.logout')).toBe('退出登录')
    b.locale.setLocale('en')
    expect(b.locale.bind('settings.menu')('close')).toBe('Close')
    b.locale.setLocale('zh')
    await fiber.dispose()
    // The (ns, locale) seats are free again — the dictionary disposer ran.
    expect(() => b.locale.register('settings.menu', 'zh', {})).not.toThrow()
    expect(() => b.locale.register('settings.menu', 'en', {})).not.toThrow()
  })

  it('the nav label thunk follows the active locale without re-registration', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const zhVersions = SEATS.map(([name]) => b.slots.getVersion(name))
    b.locale.setLocale('en')
    // No ledger churn: freshness rides the thunk (and the renderer's locale
    // subscription), not re-registration.
    SEATS.forEach(([name], i) => {
      expect(b.slots.getVersion(name)).toBe(zhVersions[i])
      expect(b.slots.entries(name)).toHaveLength(1)
    })
    expect(resolveSlotLabel(generalEntry(b.slots)!.options.label)).toBe('General')
    b.locale.setLocale('zh')
    expect(resolveSlotLabel(generalEntry(b.slots)!.options.label)).toBe('通用')
  })

  it('mirrors theme/change into the shell hooks compartment', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const entry = b.slots.entries('mode.rail.settings')[0]
    const injected = (entry.inject as unknown as () => { hooks: { theme: { getSnapshot(): unknown } }; setTheme: (id: string) => void })()
    expect(injected.hooks.theme.getSnapshot()).toEqual({ preference: 'light', revision: 0 })
    b.ctx.emit('theme/change', {
      preference: 'dark',
      fontSizes: { text: 14, code: 11, terminal: 13 },
      fontFamilies: { text: '', code: '', terminal: '' },
      active: { id: 'dark', colorScheme: 'dark', tokens: {} },
      themes: [],
      revision: 1,
    })
    expect(injected.hooks.theme.getSnapshot()).toEqual({ preference: 'dark', revision: 1 })
    injected.setTheme('dark')
    expect(b.theme.setTheme).toHaveBeenCalledWith('dark')
  })

  it('opens the About dialog through the provided service, and hides the row without it', async () => {
    const b = await bench()
    declare(b.slots)
    const open = vi.fn()
    b.ctx.provide('about', { open, close: vi.fn(), refresh: vi.fn() })
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const entry = b.slots.entries('mode.rail.settings')[0]
    const injected = (entry.inject as never as () => {
      aboutAvailable: boolean
      openAbout: () => void
    })()
    expect(injected.aboutAvailable).toBe(true)
    injected.openAbout()
    expect(open).toHaveBeenCalledTimes(1)

    const without = await bench()
    declare(without.slots)
    await without.ctx.plugin({ inject: [...inject], apply }).await()
    const bare = (without.slots.entries('mode.rail.settings')[0].inject as never as () => {
      aboutAvailable: boolean
      openAbout: () => void
    })()
    expect(bare.aboutAvailable).toBe(false)
    expect(() => { bare.openAbout() }).not.toThrow()
  })

  it('provides the persona seam, projects an installed source into the shell hook, and restores the default on unload', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const persona = b.ctx.get('persona')!
    expect(persona.getSnapshot()).toEqual({ available: false })
    const entry = b.slots.entries('mode.rail.settings')[0]
    const injected = (entry.inject as never as () => {
      hooks: { persona: { getSnapshot(): { available: boolean; roleLabel?: string } } }
      openPersona: () => void
    })()
    expect(injected.hooks.persona.getSnapshot()).toEqual({ available: false })
    // The persona plugin installs its source; the menu row follows it live.
    const open = vi.fn()
    const listeners = new Set<() => void>()
    let profile: { available: boolean; roleLabel?: string } = { available: true }
    const restore = persona.setSource({
      getSnapshot: () => profile,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      open,
    })
    expect(injected.hooks.persona.getSnapshot()).toEqual({ available: true })
    profile = { available: true, roleLabel: '学员' }
    for (const listener of [...listeners]) listener()
    expect(injected.hooks.persona.getSnapshot()).toEqual({ available: true, roleLabel: '学员' })
    injected.openPersona()
    expect(open).toHaveBeenCalledTimes(1)
    // Unloading the persona plugin restores the unavailable default.
    restore()
    expect(injected.hooks.persona.getSnapshot()).toEqual({ available: false })
    expect(listeners.size).toBe(0)
    expect(() => { injected.openPersona() }).not.toThrow()
  })

  it('provides the deep-link service over the same dialog store the shell renders', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const entry = b.slots.entries('mode.rail.settings')[0]
    const shell = entry.store as ReturnType<typeof createSettingsMenuStore>
    const instance = shell.create()
    // Registration and the service share one instance: the caller opens the
    // same dialog the shell renders, on the section it asked for.
    expect(instance.getSnapshot()).toEqual({ dialogOpen: false, activeId: undefined, focusProvider: undefined })
    b.ctx.get('settingsMenu')!.openSection('models', { focusProvider: 'birdcoder' })
    expect(instance.getSnapshot()).toEqual({ dialogOpen: true, activeId: 'models', focusProvider: 'birdcoder' })
    instance.actions.close()
    expect(instance.getSnapshot()).toEqual({ dialogOpen: false, activeId: undefined, focusProvider: undefined })
  })

  it('refreshes loaded document availability on reconnect without reading it eagerly', async () => {
    const b = await bench()
    declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const entry = b.slots.entries('settings.action')[0]
    const { controller } = (entry.inject as unknown as () => SettingsDocumentActionInjected)()
    b.ctx.emit('connection/reset')
    expect(b.settingsDescribe).not.toHaveBeenCalled()
    await controller.load()
    expect(b.settingsDescribe).toHaveBeenCalledOnce()
    b.ctx.emit('connection/reset')
    await vi.waitFor(() => { expect(b.settingsDescribe).toHaveBeenCalledTimes(2) })
  })

  it('withholds the loopback-only document action off-loopback', async () => {
    const b = await bench(false)
    declare(b.slots)
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries('settings.action')).toEqual([])
    expect(b.settingsDescribe).not.toHaveBeenCalled()
    await fiber.dispose()
    for (const [name] of SEATS) expect(b.slots.entries(name)).toEqual([])
  })

  it('re-registers after an HMR collapse of the declaring chain (stale disposers must not block)', async () => {
    const b = await bench()
    const redeclare = declare(b.slots)
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    // Declarer unload: the cascade removes every seat entry and the item
    // declaration while our local disposers go stale.
    redeclare()
    for (const [name] of SEATS) expect(b.slots.entries(name)).toHaveLength(0)
    expect(b.slots.spec('settings.general.item')).toBeUndefined()
    declare(b.slots)
    await Promise.resolve()
    for (const [name, component] of SEATS) {
      expect(b.slots.entries(name)[0].component).toBe(component)
    }
    expect(b.slots.entries('settings.general.item')).toEqual([])
    expect(b.slots.spec('settings.general.item')).toEqual({ kind: 'list', scope: 'root' })
    // The recovered registrations still ride the locale path.
    b.locale.setLocale('en')
    expect(resolveSlotLabel(generalEntry(b.slots)!.options.label)).toBe('General')
    b.locale.setLocale('zh')
  })

  it('removes every seat and the item declaration on teardown', async () => {
    const b = await bench()
    declare(b.slots)
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries('mode.rail.settings')).toHaveLength(1)
    await fiber.dispose()
    for (const [name] of SEATS) expect(b.slots.entries(name)).toEqual([])
    expect(b.slots.spec('settings.general.item')).toBeUndefined()
    expect(b.slots.entries('mode.rail.settings')).toEqual([])
    expect(b.ctx.get('account')).toBeUndefined()
    expect(b.ctx.get('persona')).toBeUndefined()
  })
})
