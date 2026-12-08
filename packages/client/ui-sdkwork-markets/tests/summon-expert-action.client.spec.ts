import { describe, expect, it, vi } from 'vitest'
import { createSummonExpertAction, type SummonExpertDeps } from '../src/client/summonExpertAction.ts'

/** Let the action's asynchronous chain run to completion. */
const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

/**
 * The surface double one summon drives.
 * @param overrides - per-case replacements.
 * @returns the dependencies plus their mocks.
 */
function deps(overrides: Partial<SummonExpertDeps> = {}) {
  const enable = vi.fn(async () => {})
  const openConversation = vi.fn(async () => 'session-1')
  const bind = vi.fn(async () => true)
  const resolveSummon = vi.fn(() => ({ bind }))
  const sendPrompt = vi.fn()
  const warn = vi.fn()
  const action = createSummonExpertAction({
    enable,
    openConversation,
    resolveSummon,
    sendPrompt,
    mention: name => `@${name}\u00A0`,
    warn,
    ...overrides,
  })
  return { action, enable, openConversation, bind, resolveSummon, sendPrompt, warn }
}

describe('summon expert action', () => {
  it('enables the expert and pins it, with its card avatar, to the conversation it opens', async () => {
    const d = deps()
    d.action({ slug: 'reviewer', name: '代码审查专家', emoji: '🔍' })
    await flush()

    expect(d.enable).toHaveBeenCalledWith('reviewer')
    expect(d.openConversation).toHaveBeenCalledTimes(1)
    expect(d.bind).toHaveBeenCalledWith('session-1', { slug: 'reviewer', name: '代码审查专家', emoji: '🔍' }, { fresh: true })
    // A pinned expert means the reader types the task in the composer; the
    // action must not send a message of its own.
    expect(d.sendPrompt).not.toHaveBeenCalled()
    expect(d.warn).not.toHaveBeenCalled()
  })

  it('still summons when enabling the expert fails', async () => {
    const d = deps({ enable: vi.fn(async () => { throw new Error('offline') }) })
    d.action({ slug: 'reviewer', name: '代码审查专家' })
    await flush()

    expect(d.warn).toHaveBeenCalledWith('[markets] could not enable the catalog expert:', expect.any(Error))
    expect(d.bind).toHaveBeenCalled()
  })

  it('pins the expert without waiting for a stalled enable write', async () => {
    const stalledEnable = vi.fn(() => new Promise<void>(() => {}))
    const d = deps({ enable: stalledEnable })
    d.action({ slug: 'reviewer', name: '代码审查专家' })
    await flush()

    expect(stalledEnable).toHaveBeenCalledWith('reviewer')
    expect(d.bind).toHaveBeenCalledWith('session-1', { slug: 'reviewer', name: '代码审查专家' }, { fresh: true })
    expect(d.sendPrompt).not.toHaveBeenCalled()
  })

  it('stops when no conversation lands', async () => {
    const d = deps({ openConversation: async () => undefined })
    d.action({ slug: 'reviewer', name: '代码审查专家' })
    await flush()

    expect(d.warn).toHaveBeenCalledWith('[markets] summon skipped: no session landed')
    expect(d.bind).not.toHaveBeenCalled()
    expect(d.sendPrompt).not.toHaveBeenCalled()
  })

  it('falls back to the mention hand-off when the package supplies no pin', async () => {
    const d = deps({ resolveSummon: () => undefined })
    d.action({ slug: 'reviewer', name: '代码审查专家' })
    await flush()

    expect(d.bind).not.toHaveBeenCalled()
    expect(d.sendPrompt).toHaveBeenCalledWith('session-1', '@代码审查专家\u00A0')
  })

  it('falls back when the package refuses the pin', async () => {
    const d = deps()
    d.bind.mockResolvedValueOnce(false)
    d.action({ slug: 'reviewer', name: '代码审查专家' })
    await flush()

    expect(d.sendPrompt).toHaveBeenCalledWith('session-1', '@代码审查专家\u00A0')
  })

  it('falls back when the pin call throws', async () => {
    const d = deps()
    d.bind.mockRejectedValueOnce(new Error('refused'))
    d.action({ slug: 'reviewer', name: '代码审查专家' })
    await flush()

    expect(d.warn).toHaveBeenCalledWith('[markets] could not pin the summoned expert:', expect.any(Error))
    expect(d.sendPrompt).toHaveBeenCalledWith('session-1', '@代码审查专家\u00A0')
  })
})
