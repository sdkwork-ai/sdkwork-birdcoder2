// @vitest-environment jsdom
/**
 * A started demand project leaves the hall for the session it created. The hall
 * opens as a sidebar overlay (the rail selection stays `code`) or as its own
 * mode page from a search hit; closing an overlay that a mode-page opening never
 * had is a no-op, so the launch dismissal must return the frame to the Code
 * surface.
 */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { ConfigureDemandHallHostOptions } from '../src/client/demandHallHost.ts'
import type { DemandProjectInput } from '../src/client/demandProject.ts'
import { apply, inject } from '../src/client/index.ts'

const hoisted = vi.hoisted(() => ({
  configured: [] as ConfigureDemandHallHostOptions[],
}))

vi.mock('../src/client/demandHallHost.ts', () => ({
  configureDemandHallHost: (options: ConfigureDemandHallHostOptions) => {
    hoisted.configured.push(options)
    return { dispose: () => {} }
  },
}))

/** One demand the embedded hall hands to the host. */
function demandInput(): DemandProjectInput {
  return {
    id: 'demand-1',
    title: 'Monthly campaign page',
    description: 'Three H5 screens',
    category: 'Marketing',
    appForms: ['h5'],
    budget: 'CNY 10,000',
    bidDeadline: '2026-12-31T00:00:00.000Z',
  }
}

/**
 * Mount the demand-hall apply body against the real workspace/session port and
 * a captured host configuration.
 * @param directory - the directory picker answer; null dismisses it.
 * @returns the captured layout face and the project port the adapter received.
 */
async function bench(directory: string | null = '/work') {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  locale.setLocale('zh')
  const layout = { setMode: vi.fn(), openPanel: vi.fn(), closePanel: vi.fn(), selectPanel: vi.fn() }
  ctx.provide('layout', layout)
  ctx.provide('env', { apiBaseUrl: () => '', accessToken: () => '', subscribe: () => () => {} })
  ctx.provide('iam', { controller: { getState: () => ({ session: null }), subscribe: () => () => {} } })
  ctx.provide('sdkworkTokenManager', createTokenManager())
  ctx.provide('theme', { getTheme: () => ({ active: { colorScheme: 'light' as const } }) })
  ctx.provide('workspaces', {
    pickDirectory: async () => directory,
    createDirectory: async (_parent: string, name: string) => `/work/${name}`,
    create: async () => ({ workspaceId: 'ws-1' }),
    rename: async () => ({}),
    connectWorkspace: async () => 'session-1',
  })
  ctx.provide('sessions', {
    open: () => {},
    binding: () => ({ session: { prompt: async () => ({ ok: true as const }) } }),
  })
  hoisted.configured.length = 0
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  const options = hoisted.configured.at(-1)
  if (options === undefined) throw new Error('demand-hall: host adapter was not configured')
  return { fiber, layout, project: options.project }
}

describe('demand-hall project launch', () => {
  it('returns the frame to the Code surface after a started project', async () => {
    const b = await bench()
    const outcome = await b.project.start(demandInput())
    expect(outcome.kind).toBe('started')
    // The same rail switch dismisses a sidebar overlay and replaces a mode page.
    expect(b.layout.setMode).toHaveBeenCalledExactlyOnceWith('code')
    expect(b.layout.closePanel).not.toHaveBeenCalled()
    await b.fiber.dispose()
  })

  it('keeps the hall on screen when the directory pick is dismissed', async () => {
    const b = await bench(null)
    expect(await b.project.start(demandInput())).toEqual({ kind: 'cancelled' })
    expect(b.layout.setMode).not.toHaveBeenCalled()
    await b.fiber.dispose()
  })
})
