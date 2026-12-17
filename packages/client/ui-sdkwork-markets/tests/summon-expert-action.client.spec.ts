import { describe, expect, it, vi } from 'vitest'
import {
  createSummonAction,
  type SummonActionDeps,
  type SummonSelectionInput,
} from '../src/client/summonExpertAction.ts'

/** Let the action's asynchronous chain run to completion. */
const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

const EXPERT: SummonSelectionInput = { kind: 'expert', slug: 'reviewer', name: '代码审查专家', emoji: '🔍' }
const TEAM: SummonSelectionInput = { kind: 'team', slug: 'team-product', name: '产品方案评审团' }

/**
 * The surface double one summon drives.
 * @param overrides - per-case replacements.
 * @returns the dependencies plus their mocks.
 */
function deps(overrides: Partial<SummonActionDeps> = {}) {
  const enable = vi.fn(async (_selection: SummonSelectionInput) => {})
  const openConversation = vi.fn(async () => 'session-1')
  const bind = vi.fn(async () => true)
  const resolveSummon = vi.fn(() => ({ bind }))
  const focus = vi.fn()
  const fail = vi.fn()
  const warn = vi.fn()
  const action = createSummonAction({
    enable,
    openConversation,
    resolveSummon,
    focus,
    fail,
    warn,
    ...overrides,
  })
  return { action, enable, openConversation, bind, resolveSummon, focus, fail, warn }
}

describe('summon action', () => {
  it('enables an expert, opens and focuses its conversation, and pins the expert without sending', async () => {
    const d = deps()
    d.action(EXPERT)
    await flush()

    expect(d.enable).toHaveBeenCalledWith(EXPERT)
    expect(d.openConversation).toHaveBeenCalledTimes(1)
    expect(d.focus).toHaveBeenCalledWith('session-1')
    expect(d.bind).toHaveBeenCalledWith('session-1', {
      slug: 'reviewer',
      name: '代码审查专家',
      emoji: '🔍',
    })
    expect(d.fail).not.toHaveBeenCalled()
  })

  it('pins an expert team with its kind and stable team id', async () => {
    const d = deps()
    d.action(TEAM)
    await flush()

    expect(d.enable).toHaveBeenCalledWith(TEAM)
    expect(d.focus).toHaveBeenCalledWith('session-1')
    expect(d.bind).toHaveBeenCalledWith('session-1', {
      kind: 'team',
      slug: 'team-product',
      name: '产品方案评审团',
    })
    expect(d.fail).not.toHaveBeenCalled()
  })

  it('reports an enable failure with its reason and does not open a conversation', async () => {
    const error = new Error('configuration revision changed')
    const d = deps({ enable: vi.fn(async () => { throw error }) })
    d.action(TEAM)
    await flush()

    expect(d.fail).toHaveBeenCalledWith({ phase: 'enable', selection: TEAM, error })
    expect(d.openConversation).not.toHaveBeenCalled()
    expect(d.focus).not.toHaveBeenCalled()
    expect(d.bind).not.toHaveBeenCalled()
  })

  it('reports an open failure and a conversation that never lands', async () => {
    const error = new Error('connect failed')
    const rejected = deps({ openConversation: vi.fn(async () => { throw error }) })
    rejected.action(EXPERT)
    await flush()
    expect(rejected.fail).toHaveBeenCalledWith({ phase: 'open', selection: EXPERT, error })
    expect(rejected.focus).not.toHaveBeenCalled()

    const missing = deps({ openConversation: async () => undefined })
    missing.action(EXPERT)
    await flush()
    expect(missing.fail).toHaveBeenCalledWith({ phase: 'open', selection: EXPERT })
    expect(missing.focus).not.toHaveBeenCalled()
    expect(missing.bind).not.toHaveBeenCalled()
  })

  it('reports a missing pin service after opening and focusing the conversation', async () => {
    const d = deps({ resolveSummon: () => undefined })
    d.action(EXPERT)
    await flush()

    expect(d.focus).toHaveBeenCalledWith('session-1')
    expect(d.fail).toHaveBeenCalledWith({ phase: 'service', selection: EXPERT })
    expect(d.bind).not.toHaveBeenCalled()
  })

  it('reports a refused pin and a thrown pin write with the Host reason', async () => {
    const refused = deps()
    refused.bind.mockResolvedValueOnce(false)
    refused.action(EXPERT)
    await flush()
    expect(refused.fail).toHaveBeenCalledWith({ phase: 'bind', selection: EXPERT })
    expect(refused.focus).toHaveBeenCalledWith('session-1')

    const error = new Error('无效的会话标识')
    const thrown = deps()
    thrown.bind.mockRejectedValueOnce(error)
    thrown.action(TEAM)
    await flush()
    expect(thrown.fail).toHaveBeenCalledWith({ phase: 'bind', selection: TEAM, error })
    expect(thrown.focus).toHaveBeenCalledWith('session-1')
  })
})
