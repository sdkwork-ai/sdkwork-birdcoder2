// @vitest-environment jsdom
/** ui-sdkwork-knowledge apply wiring: the rail entry and the SDKWork page, each keyed
 * by the `knowledge` mode id, register once their slot declarations are on the
 * ledger; the host adapter and slot contributions tear down together. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import { SlotRegistry } from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
import { apply, inject } from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'
import type {
  KnowledgePageInjected, KnowledgeRailEntryInjected,
} from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'
import { KnowledgeRailEntry } from '../src/client/RailEntry.tsx'
import { KnowledgePage } from '../src/client/KnowledgePage.tsx'

const RAIL_ENTRY = 'mode.rail.entry'
const PAGE = 'mode.page'

function fakeEnv() {
  return {
    apiBaseUrl: () => 'https://fixture.example',
    accessToken: () => '',
    subscribe: () => () => {},
  }
}

/**
 * The theme scope's accepted section. `ThemeRuntime.adopt()` reads the preference,
 * all three font sizes, and all three font-family lists, so the fixture carries the
 * schema defaults (`ThemeSettingsSchema`) rather than the preference alone.
 */
function fakeThemeSection() {
  return {
    preference: 'light' as const,
    fontSize: 14, codeFontSize: 11, terminalFontSize: 13,
    textFontFamily: '', codeFontFamily: '', terminalFontFamily: '',
  }
}

function fakeTheme(ctx: Context) {
  const host = {
    getSnapshot: () => ({ value: fakeThemeSection() }),
    subscribe: () => () => {},
    set: async () => {},
    bind: () => host,
  }
  return new ThemeRuntime(ctx, host as never)
}

function fakeIam(session: unknown = null, onSubscribe?: (listener: () => void) => void) {
  return {
    controller: {
      getState: () => ({ session }),
      subscribe: (listener: () => void) => {
        onSubscribe?.(listener)
        return () => {}
      },
    },
  }
}

/** The forwarded-event face the conversation bridge subscribes to. */
function fakeRemote() {
  return {
    $on: () => () => {},
  }
}

async function bench(
  declare = true,
  session: unknown = null,
  onIamSubscribe?: (listener: () => void) => void,
) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('env', fakeEnv())
  ctx.provide('iam', fakeIam(session, onIamSubscribe))
  ctx.provide('sdkworkTokenManager', createTokenManager())
  ctx.provide('theme', fakeTheme(ctx))
  ctx.provide('remote', fakeRemote() as never)
  const slots = ctx.get('slots') as SlotRegistry
  if (declare) {
    // Stand in for the rail shell and the frame: the root declares the rail
    // seat, the rail occupant declares the keyed entry seat, and the root
    // declares the keyed page seat.
    slots.register(
      {
        name: 'root',
        children: {
          'mode.rail': { kind: 'single', scope: 'root' },
          [PAGE]: { kind: 'keyed', scope: 'root' },
          'conversation.input.left': { kind: 'list', scope: 'session' },
          'tool.call.toolview': { kind: 'keyed', scope: 'session' },
        },
      } as never,
      () => null,
    )
    slots.register(
      { name: 'mode.rail', children: { [RAIL_ENTRY]: { kind: 'keyed', scope: 'root' } } } as never,
      () => null,
    )
  }
  return { ctx, slots }
}

describe('ui-sdkwork-knowledge apply', () => {
  it('declares the services it uses', () => {
    expect(inject).toEqual(['slots', 'locale', 'env', 'iam', 'theme', 'remote', 'sdkworkTokenManager'])
  })

  it('registers the rail entry and the page keyed by the knowledge mode id', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const [entry] = b.slots.entries(RAIL_ENTRY)
    expect(entry?.options.key).toBe('knowledge')
    expect(entry?.component).toBe(KnowledgeRailEntry)
    expect(entry?.locale).toBe('knowledge')
    expect((entry.inject as unknown as () => KnowledgeRailEntryInjected)().mode).toBe('knowledge')

    const [page] = b.slots.entries(PAGE)
    expect(page?.options.key).toBe('knowledge')
    expect(page?.component).toBe(KnowledgePage)
    expect((page.inject as unknown as () => KnowledgePageInjected)().mode).toBe('knowledge')
  })

  it('teardown removes the entries and the dictionaries', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries(RAIL_ENTRY)).toHaveLength(1)
    expect(b.slots.entries(PAGE)).toHaveLength(1)
    await fiber.dispose()
    expect(b.slots.entries(RAIL_ENTRY)).toHaveLength(0)
    expect(b.slots.entries(PAGE)).toHaveLength(0)
    expect(b.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(b.slots.entries('tool.call.toolview')).toHaveLength(0)
  })

  it('registers the composer knowledge-scope chip and the search citation card', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()

    const [chip] = b.slots.entries('conversation.input.left')
    expect(chip?.options.id).toBe('knowledge-rag')
    expect(chip?.locale).toBe('knowledge')

    const [card] = b.slots.entries('tool.call.toolview')
    expect(card?.options.key).toBe('sdkwork_knowledge_search')
    expect(card?.locale).toBe('knowledge')
  })

  it('clears the RAG scope on account change while preserving it across boot and token refresh', async () => {
    localStorage.clear()
    localStorage.setItem('dsh.knowledgeRagSelection.v1', JSON.stringify({
      bySession: { 's-1': { mode: 'all' } },
    }))
    let current: unknown = null
    let listener: () => void = () => {}
    const b = await bench(true, null, (next) => { listener = next })
    const iam = b.ctx.get('iam') as {
      controller: { getState: () => { session: unknown } }
    }
    iam.controller.getState = () => ({ session: current })
    try {
      await b.ctx.plugin({ inject: [...inject], apply }).await()
      const rag = b.ctx.get('knowledgeBases')!.rag
      expect(rag.get('s-1')).toEqual({ mode: 'all' })

      // Boot restore: signed-out placeholder -> real user keeps the persisted choice.
      current = { accessToken: 'token-a', user: { id: 'user-a' }, context: { tenantId: 'tenant-1' } }
      listener()
      expect(rag.get('s-1')).toEqual({ mode: 'all' })

      // Same-identity token refresh keeps it.
      current = { accessToken: 'token-a2', user: { id: 'user-a' }, context: { tenantId: 'tenant-1' } }
      listener()
      expect(rag.get('s-1')).toEqual({ mode: 'all' })

      // Another account's session must not reuse the previous tenant's spaces.
      current = { accessToken: 'token-b', user: { id: 'user-b' }, context: { tenantId: 'tenant-1' } }
      listener()
      expect(rag.get('s-1')).toBeUndefined()
    } finally {
      localStorage.clear()
    }
  })

  it('lists knowledge bases through the provided catalog before the Knowledge page mounts', async () => {
    localStorage.clear()
    const b = await bench(true, {
      accessToken: 'opaque-access',
      user: { id: 'user-a' },
      context: { tenantId: 'tenant-1' },
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      code: 0,
      data: {
        items: [{ id: '501', name: '我的知识库', scope: 'personal', status: 'active' }],
        pageInfo: { hasMore: false },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    try {
      await b.ctx.plugin({ inject: [...inject], apply }).await()
      const catalog = b.ctx.get('knowledgeBases')
      expect(catalog).toBeDefined()
      await expect(catalog!.list(new AbortController().signal)).resolves.toEqual([
        { id: '501', name: '我的知识库', kind: 'personal' },
      ])
      const urls = fetchSpy.mock.calls.map(call => String(call[0]))
      expect(urls).toEqual([
        'https://fixture.example/app/v3/api/knowledge/spaces?page_size=200',
      ])
    } finally {
      fetchSpy.mockRestore()
      localStorage.clear()
    }
  })
})
