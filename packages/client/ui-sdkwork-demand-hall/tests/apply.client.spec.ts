// @vitest-environment jsdom
/** ui-sdkwork-demand-hall apply wiring: the sidebar quick entry registered into
 * the `sidebar.actions` seat (ordered below the market entry) and the
 * page keyed by the `demand-hall` mode id, registered once their seat
 * declarations are on the ledger; teardown cascades. The host adapter's own
 * face is covered by the host spec. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots/client'
import { apply as hostApply } from '@deepseek-ai/dsh-client-ui-sdkwork-demand-hall'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-sdkwork-demand-hall/client'
import type { DemandHallPageInjected } from '@deepseek-ai/dsh-client-ui-sdkwork-demand-hall/client'
import { DemandHallAction } from '../src/client/DemandHallAction.tsx'
import { DemandHallPage } from '../src/client/DemandHallPage.tsx'

const ACTIONS = 'sidebar.actions'
const PAGE = 'mode.page'

async function bench(declare = true) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.locale.setLocale('zh')
  const layout = { setMode: vi.fn(), openPanel: vi.fn(), selectPanelSource: vi.fn(), closePanel: vi.fn() }
  ctx.provide('layout', layout)
  // The SDKWork host adapter doubles: the adapter never mounts its App Store
  // runtime in this spec, so only the service keys the apply body reads.
  const env = {
    apiBaseUrl: () => '',
    accessToken: () => '',
    subscribe: () => () => {},
  }
  ctx.provide('env', env)
  const iam = {
    controller: {
      getState: () => ({ session: null }),
      subscribe: () => () => {},
    },
  }
  ctx.provide('iam', iam)
  ctx.provide('sdkworkTokenManager', createTokenManager())
  const theme = {
    getTheme: () => ({ active: { colorScheme: 'light' as const } }),
  }
  ctx.provide('theme', theme)
  // The demand → project port drives these two services; this spec never runs
  // a bootstrap, so only the keys the apply body closes over are needed.
  ctx.provide('workspaces', {
    pickDirectory: async () => null,
    createDirectory: async () => '',
    create: async () => ({ workspaceId: 'ws' }),
    connectWorkspace: async () => 'session',
    rename: async () => ({}),
  })
  ctx.provide('sessions', {
    open: () => {},
    binding: () => undefined,
  })
  // The merged ui-renderer registry also augments the 'slots' key, so the
  // accessor's static type is that class; the mounted service is the runtime's.
  const slots = ctx.get('slots') as unknown as SlotRegistry
  if (declare) {
    // Stand in for the frame and the sidebar shell: the root declares the
    // sidebar seat and the keyed page seat, the shell entry declares the
    // actions list seat.
    slots.register(
      { name: 'root', children: { 'sidebar': { kind: 'single', scope: 'root' }, [PAGE]: { kind: 'keyed', scope: 'root' } } } as never,
      () => null,
    )
    slots.register(
      { name: 'sidebar', children: { [ACTIONS]: { kind: 'list', scope: 'root' } } } as never,
      () => null,
    )
  }
  return { ctx, slots, layout }
}

describe('ui-sdkwork-demand-hall apply', () => {
  it('declares the services it uses', () => {
    expect(inject).toEqual([
      'slots', 'locale', 'layout', 'env', 'iam', 'theme', 'sessions', 'workspaces', 'sdkworkTokenManager'])
  })

  it('keeps the host loader entry behavior-free', () => {
    expect(() => { hostApply() }).not.toThrow()
  })

  it('registers one sidebar quick entry below the market entry', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [action] = b.slots.entries(ACTIONS)
    expect(action?.options.id).toBe('sdkwork-demand-hall')
    // Below the market entry (order 40), last in the quick-entry stack.
    expect(action?.options.order).toBe(51)
    expect(action?.component).toBe(DemandHallAction)
    expect(action?.locale).toBe('demand-hall')
    // The Sidebar settings page lists the row by this registration label.
    expect(resolveSlotLabel(action?.options.label)).toBe('需求大厅')

    const [modePage] = b.slots.entries(PAGE)
    expect(modePage?.options.key).toBe('demand-hall')
    expect(modePage?.component).toBe(DemandHallPage)
    const injected = (modePage.inject as unknown as () => DemandHallPageInjected)()
    expect(injected.mode).toBe('demand-hall')
    // The page is public: its injection carries no IAM session face.
    expect('authGate' in injected).toBe(false)
  })

  it('opens the code-surface overlay and selects the row that opens it', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [action] = b.slots.entries(ACTIONS)
    const injected = (action.inject as unknown as () => { setMode: () => void })()
    // The row's own navigation, not a mode switch: the code rail entry keeps
    // its highlight while the demand hall renders in the center column, and
    // the entry that put it there is the one shown as selected.
    injected.setMode()
    expect(b.layout.selectPanelSource).toHaveBeenCalledWith('sdkwork-demand-hall', 'demand-hall')
    expect(b.layout.openPanel).not.toHaveBeenCalled()
    expect(b.layout.setMode).not.toHaveBeenCalled()
  })

  it('teardown removes the rows and the dictionaries', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries(ACTIONS)).toHaveLength(1)
    expect(b.slots.entries(PAGE)).toHaveLength(1)
    await fiber.dispose()
    expect(b.slots.entries(ACTIONS)).toHaveLength(0)
    expect(b.slots.entries(PAGE)).toHaveLength(0)
  })
})
