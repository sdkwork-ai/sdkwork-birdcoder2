import { describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'

vi.mock('../src/client/RailEntry.tsx', () => ({ TokenPlanRailEntry: 'TokenPlanRailEntry' }))
vi.mock('../src/client/TokenPlanPage.tsx', () => ({ TokenPlanPage: 'TokenPlanPage' }))

import { apply, inject } from '../src/client/index.ts'
import { PointsRechargeDialog } from '../src/client/PointsRechargeDialog.tsx'
import { TokenPlanRailEntry } from '../src/client/RailEntry.tsx'
import { TokenPlanPage } from '../src/client/TokenPlanPage.tsx'

function createContext(
  session: null | { accessToken?: string },
  options: { configured?: boolean; baseUrl?: string } = {},
) {
  const registrations: Array<{ name: string; key?: string; id?: string; component: unknown; inject: () => unknown }> = []
  const locale = { register: vi.fn(), bind: () => (key: string) => key }
  const slots = {
    inject: vi.fn((_name: string, register: () => () => void) => {
      const dispose = register()
      return () => { dispose() }
    }),
    register: vi.fn((options: { name: string; key?: string; id?: string; inject: () => unknown }, component: unknown) => {
      const entry = {
        name: options.name,
        ...(options.key === undefined ? {} : { key: options.key }),
        ...(options.id === undefined ? {} : { id: options.id }),
        component,
        inject: options.inject,
      }
      registrations.push(entry)
      return vi.fn(() => {
        const index = registrations.indexOf(entry)
        if (index >= 0) registrations.splice(index, 1)
      })
    }),
  }
  let envListener: (() => void) | undefined
  const env = {
    isConfigured: () => options.configured ?? false,
    apiBaseUrl: () => options.baseUrl ?? '',
    appKey: () => 'sdkwork-birdcoder',
    accessToken: () => '',
    subscribe: (listener: () => void) => {
      envListener = listener
      return () => { envListener = undefined }
    },
  }
  const iam = {
    controller: {
      getState: () => ({ session }),
      subscribe: () => vi.fn(),
    },
    openSignIn: vi.fn(),
  }
  const theme = {
    getTheme: () => ({ active: { colorScheme: 'light' as const } }),
  }
  const layout = { setMode: vi.fn() }
  const tokenManager = createTokenManager()
  const services: Record<string, unknown> = { env, iam, theme, layout, sdkworkTokenManager: tokenManager }
  const provided: Record<string, unknown> = {}
  return {
    context: {
      effect: (effect: () => unknown) => effect(),
      locale,
      slots,
      sdkworkTokenManager: tokenManager,
      get: (key: string) => services[key],
      on: vi.fn(() => vi.fn()),
      provide: (name: string, value: unknown) => { provided[name] = value; return vi.fn() },
    } as never,
    registrations,
    provided,
    notifyEnv: () => { envListener?.() },
  }
}

describe('ui-sdkwork-token-plan apply', () => {
  it('declares environment, IAM, theme, and the shared token manager', () => {
    expect(inject).toEqual(['slots', 'locale', 'env', 'iam', 'theme', 'layout', 'sdkworkTokenManager'])
    for (const session of [null, { accessToken: 'session-token' }] as const) {
      const { context, registrations } = createContext(session)
      apply(context)
      expect(registrations.some(entry => entry.name === 'mode.rail.entry' && entry.key === 'token-plan' && entry.component === TokenPlanRailEntry)).toBe(true)
      expect(registrations.some(entry => entry.name === 'mode.page' && entry.key === 'token-plan' && entry.component === TokenPlanPage)).toBe(true)
      expect(registrations.some(entry => entry.name === 'settings.menu.plan')).toBe(true)
      expect(registrations.some(entry => entry.name === 'settings.pointsRecharge' && entry.component === PointsRechargeDialog)).toBe(true)
      expect(registrations.some(entry => entry.name === 'settings.section' && entry.id === 'points')).toBe(true)
    }
  })

  it('defers the purchase-modal commerce port until the modal opens', async () => {
    const { context, registrations } = createContext(null)
    apply(context)
    const seat = registrations.find(entry => entry.name === 'settings.pointsRecharge')!
    const injected = seat.inject() as {
      readService: () => unknown
      readBalance: () => Promise<number | undefined>
    }
    // An unconfigured deployment has no Order client to build: the modal
    // reports the missing environment instead of throwing during render.
    expect(injected.readService()).toBeUndefined()
    // Signed out: the wallet read answers absence without touching commerce.
    await expect(injected.readBalance()).resolves.toBeUndefined()
  })

  it('resolves the environment, IAM, and theme when the page slot is rendered', () => {
    const { context, registrations } = createContext(null)
    apply(context)
    const rail = registrations.find(entry => entry.name === 'mode.rail.entry')!
    expect(rail.inject()).toEqual({ mode: 'token-plan' })
    const page = registrations.find(entry => entry.name === 'mode.page')!
    const injected = page.inject() as {
      mode: string
      env: unknown
      iam: unknown
      tokenManager: unknown
      clearPointsPurchase: () => void
      hooks: { pointsPurchase: { getSnapshot: () => boolean } }
      theme: { getColorScheme: () => string; subscribe: (listener: () => void) => void }
    }
    expect(injected.mode).toBe('token-plan')
    expect(injected.env).toBe((context as { get: (key: string) => unknown }).get('env'))
    expect(injected.iam).toBe((context as { get: (key: string) => unknown }).get('iam'))
    // The generated SDK clients throw before dispatch without the shared
    // transport, so the page must receive the same instance IAM publishes.
    expect(injected.tokenManager).toBe(
      (context as { sdkworkTokenManager: unknown }).sdkworkTokenManager,
    )
    expect(injected.theme.getColorScheme()).toBe('light')
    // The page consumes the dialog request the purchase entry queues.
    expect(typeof injected.clearPointsPurchase).toBe('function')
    expect(injected.hooks.pointsPurchase.getSnapshot()).toBe(false)
    const listener = vi.fn()
    injected.theme.subscribe(listener)
    expect((context as { on: ReturnType<typeof vi.fn> }).on).toHaveBeenCalledWith('theme/change', listener)
  })

  it('provides the membership purchase entry the quota gestures open', () => {
    const { context, provided } = createContext(null)
    apply(context)
    const purchase = provided.membershipPurchase as { open(): void }
    expect(typeof purchase.open).toBe('function')
    purchase.open()
    // The page opens on the gesture; the membership read only decides whether
    // the points dialog follows it.
    expect((context as { get: (key: string) => { setMode: ReturnType<typeof vi.fn> } }).get('layout').setMode)
      .toHaveBeenCalledWith('token-plan')
  })

  it('hides membership surfaces and blocks purchase gestures when the runtime switch is off', async () => {
    let enabled = false
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: { membershipEnabled: enabled } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    try {
      const { context, registrations, provided, notifyEnv } = createContext(null, {
        configured: true,
        baseUrl: 'https://api.example.test',
      })
      apply(context)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(
        'https://api.example.test/app/v3/api/system/app/runtime?app_id=sdkwork-birdcoder',
        { headers: { accept: 'application/json' } },
      )

      await vi.waitFor(() => {
        expect(registrations.some(entry => entry.name === 'mode.rail.entry')).toBe(false)
      })
      expect(registrations.some(entry => entry.name === 'mode.page')).toBe(true)
      expect(registrations.some(entry => entry.name === 'settings.menu.plan')).toBe(false)
      expect(registrations.some(entry => entry.name === 'settings.pointsRecharge')).toBe(false)
      expect(registrations.some(entry => entry.name === 'settings.section')).toBe(false)

      const purchase = provided.membershipPurchase as { open(): void }
      purchase.open()
      expect(
        (context as { get: (key: string) => { setMode: ReturnType<typeof vi.fn> } }).get('layout').setMode,
      ).not.toHaveBeenCalled()

      enabled = true
      notifyEnv()
      await vi.waitFor(() => {
        expect(registrations.some(entry => entry.name === 'mode.rail.entry')).toBe(true)
      })
      expect(registrations.some(entry => entry.name === 'settings.section')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
