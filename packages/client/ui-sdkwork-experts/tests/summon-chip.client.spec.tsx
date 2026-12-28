// @vitest-environment jsdom
/**
 * The composer chip a summon leaves behind: one pinned expert, its removal
 * action, and the Host hand-off behind both. The spec drives the real store
 * against a Remote double, so a refused write is observable as a chip that
 * stays where it was.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { SummonChips } from '../src/client/summon-chip.tsx'
import { createSummonStore } from '../src/client/summon-store.ts'
import { zh } from '../src/client/locales.ts'
import type { AgencySummonRemote, SummonBindingSnapshotRecord, SummonedExpertRecord } from '../src/client/remote.ts'

const t = makeTranslate(zh)

/**
 * The Remote double: it owns the Host-side pin the chip describes.
 * @param initial - the pin the Host already holds for every session.
 * @param refuses - sessions whose write the Host refuses.
 * @returns the double with its mocks.
 */
function remoteDouble(initial: SummonedExpertRecord[] = [], refuses: readonly string[] = []) {
  const pins = new Map<string, SummonedExpertRecord[]>()
  const setSummoned = vi.fn(async (sessionId: string, experts: SummonedExpertRecord[]) => {
    if (refuses.includes(sessionId)) return { ok: false as const, error: new RemoteError('gateway/bad-request', 'refused', {}) }
    pins.set(sessionId, experts)
    const value: SummonBindingSnapshotRecord = { sessionId, experts }
    return { ok: true as const, value }
  })
  const getSummoned = vi.fn(async (sessionId: string) => {
    const value: SummonBindingSnapshotRecord = { sessionId, experts: pins.get(sessionId) ?? [...initial] }
    return { ok: true as const, value }
  })
  const remote: AgencySummonRemote = { setSummoned, getSummoned }
  return { remote, setSummoned, getSummoned }
}

/** Mount the chip for one session over one store. */
function mountChip(store: ReturnType<typeof createSummonStore>, sessionId = 'session-1') {
  return render(<SummonChips sessionId={sessionId} summon={store} t={t} />)
}

afterEach(() => { cleanup() })

describe('summoned-expert chip', () => {
  it('shows the expert name first, then its remove action', async () => {
    const { remote } = remoteDouble()
    const store = createSummonStore(() => remote)
    expect(await store.bind('session-1', [{ slug: 'reviewer', name: '代码审查专家', emoji: '🔍' }])).toBe(true)

    const view = mountChip(store)
    await waitFor(() => { expect(screen.getByText('代码审查专家')).toBeTruthy() })
    const row = view.container.querySelector('[data-agency-summon-row]')
    expect(row).not.toBeNull()
    expect(row!.getAttribute('data-agency-summon')).toBeNull()
    const chip = view.container.querySelector('[data-agency-summon="reviewer"]')
    expect(chip).not.toBeNull()
    // The card's avatar and the expert's name are the resting content; the
    // cross is the trailing hover/focus affordance.
    expect(chip!.firstElementChild?.className).toBe('aag-summon-avatar')
    expect(chip!.firstElementChild?.textContent).toBe('🔍')
    expect(chip!.querySelector('.aag-summon-name')?.textContent).toBe('代码审查专家')
    expect(chip!.querySelector('.aag-summon-remove')?.getAttribute('title')).toBe('取消召唤专家')
    // The accessible name names the expert, not just "remove".
    expect(screen.getByRole('button', { name: '取消召唤 代码审查专家' })).toBeTruthy()
  })

  it('restores the pin the Host already holds when the composer mounts', async () => {
    const { remote, setSummoned } = remoteDouble([{ slug: 'architect', name: '架构师' }])
    const store = createSummonStore(() => remote)
    mountChip(store)
    // A reloaded composer reads the Host's record instead of assuming none.
    await waitFor(() => { expect(screen.getByText('架构师')).toBeTruthy() })
    // A pin from a build without the avatar glyph still gets a readable one.
    expect(screen.getByText('架构师').parentElement?.firstElementChild?.textContent).toBe('架')
    expect(setSummoned).not.toHaveBeenCalled()
  })

  it('removes the expert from the conversation when the cross is clicked', async () => {
    const { remote, setSummoned } = remoteDouble()
    const store = createSummonStore(() => remote)
    await store.bind('session-1', [{ slug: 'reviewer', name: '代码审查专家' }])
    mountChip(store)
    await waitFor(() => { expect(screen.getByText('代码审查专家')).toBeTruthy() })

    fireEvent.click(screen.getByRole('button', { name: '取消召唤 代码审查专家' }))
    await waitFor(() => { expect(screen.queryByText('代码审查专家')).toBeNull() })
    expect(setSummoned).toHaveBeenCalledWith('session-1', [])
    // Removing the last pin leaves no empty row behind.
    expect(document.querySelector('[data-agency-summon-row]')).toBeNull()
  })

  it('keeps the chip when the Host refuses the removal', async () => {
    const { remote, setSummoned } = remoteDouble([{ slug: 'reviewer', name: '代码审查专家' }], ['session-1'])
    const store = createSummonStore(() => remote)
    mountChip(store)
    await waitFor(() => { expect(screen.getByText('代码审查专家')).toBeTruthy() })

    fireEvent.click(screen.getByRole('button', { name: '取消召唤 代码审查专家' }))
    await waitFor(() => { expect(setSummoned).toHaveBeenCalled() })
    // The chip still describes the Host's pin: a refused write is not a state.
    expect(screen.getByText('代码审查专家')).toBeTruthy()
  })

  it('fits an over-long name and avatar into the Host pin limits', async () => {
    const { remote, setSummoned } = remoteDouble()
    const store = createSummonStore(() => remote)
    const longName = '长'.repeat(80)
    const longEmoji = '😀'.repeat(20)
    expect(await store.bind('session-1', [{ slug: 'managed-agent-1', name: longName, emoji: longEmoji }]))
      .toBe(true)
    expect(setSummoned).toHaveBeenCalledWith('session-1', [{
      slug: 'managed-agent-1',
      name: '长'.repeat(64),
    }])
  })

  it('renders a summoned expert team with the team glyph and name', async () => {
    const { remote, setSummoned } = remoteDouble()
    const store = createSummonStore(() => remote)
    await store.bind('session-1', [{ kind: 'team', slug: 'team-product', name: '产品方案评审团' }])
    const view = mountChip(store)
    await waitFor(() => { expect(screen.getByText('产品方案评审团')).toBeTruthy() })
    const chip = view.container.querySelector('[data-agency-summon="team-product"]')
    expect(chip?.getAttribute('data-agency-summon-kind')).toBe('team')
    expect(chip?.querySelector('.aag-summon-avatar svg')).not.toBeNull()
    expect(chip?.querySelector('.aag-summon-remove')?.getAttribute('title')).toBe('取消召唤专家团')

    fireEvent.click(screen.getByRole('button', { name: '取消召唤 产品方案评审团' }))
    await waitFor(() => { expect(screen.queryByText('产品方案评审团')).toBeNull() })
    expect(setSummoned).toHaveBeenCalledWith('session-1', [])
  })
})

describe('summon store', () => {
  it('adds a pin to the conversation instead of replacing an existing one', async () => {
    const { remote, setSummoned } = remoteDouble([{ slug: 'architect', name: '架构师' }])
    const store = createSummonStore(() => remote)
    expect(await store.bind('session-1', [{ slug: 'reviewer', name: '审阅者', emoji: '🧐' }])).toBe(true)
    expect(setSummoned).toHaveBeenCalledWith('session-1', [
      { slug: 'architect', name: '架构师' },
      { slug: 'reviewer', name: '审阅者', emoji: '🧐' },
    ])
    expect(store.snapshot('session-1').map(expert => expert.slug)).toEqual(['architect', 'reviewer'])
  })

  it('publishes one stable snapshot until the pin changes', async () => {
    const { remote } = remoteDouble()
    const store = createSummonStore(() => remote)
    expect(store.snapshot('session-1')).toBe(store.snapshot('session-1'))
    const before = store.snapshot('session-1')
    await store.bind('session-1', [{ slug: 'reviewer', name: '审阅者' }])
    expect(store.snapshot('session-1')).not.toBe(before)
    expect(store.snapshot('session-2')).toBe(store.snapshot('session-2'))
  })

  it('rejects a refused bind with its reason and leaves the pin untouched', async () => {
    const { remote } = remoteDouble([], ['session-1'])
    const store = createSummonStore(() => remote)
    await expect(store.bind('session-1', [{ slug: 'reviewer', name: '审阅者' }]))
      .rejects.toThrow('refused')
    expect(store.snapshot('session-1')).toEqual([])
  })

  it('rejects a missing Remote rather than pretending the pin exists', async () => {
    const store = createSummonStore(() => undefined)
    await expect(store.bind('session-1', [{ slug: 'reviewer', name: '审阅者' }]))
      .rejects.toThrow('绑定服务不可用')
    expect(store.snapshot('session-1')).toEqual([])
  })

  it('serializes two quick summons so neither pin is lost', async () => {
    const { remote, setSummoned } = remoteDouble()
    const store = createSummonStore(() => remote)
    await Promise.all([
      store.bind('session-1', [{ slug: 'reviewer', name: '审阅者' }]),
      store.bind('session-1', [{ slug: 'architect', name: '架构师' }]),
    ])
    expect(store.snapshot('session-1').map(expert => expert.slug)).toEqual(['reviewer', 'architect'])
    expect(setSummoned).toHaveBeenLastCalledWith('session-1', [
      { slug: 'reviewer', name: '审阅者' },
      { slug: 'architect', name: '架构师' },
    ])
  })

  it('adds a team beside existing experts and replaces only a previous team', async () => {
    const { remote } = remoteDouble([{ slug: 'architect', name: '架构师' }])
    const store = createSummonStore(() => remote)
    await store.bind('session-1', [{ kind: 'team', slug: 'team-product', name: '产品方案评审团' }])
    expect(store.snapshot('session-1').map(item => `${item.kind ?? 'expert'}:${item.slug}`)).toEqual([
      'expert:architect',
      'team:team-product',
    ])
    await store.bind('session-1', [{ kind: 'team', slug: 'team-technical', name: '技术方案评审团' }])
    expect(store.snapshot('session-1').map(item => `${item.kind ?? 'expert'}:${item.slug}`)).toEqual([
      'expert:architect',
      'team:team-technical',
    ])
  })

  it('refuses to overwrite existing pins when the initial Host read fails', async () => {
    const { remote } = remoteDouble([{ slug: 'architect', name: '架构师' }])
    remote.getSummoned.mockRejectedValueOnce(new Error('offline'))
    const store = createSummonStore(() => remote)
    await expect(store.bind('session-1', [{ slug: 'reviewer', name: '审稿专家' }]))
      .rejects.toThrow(/读取|read/i)
    expect(remote.setSummoned).not.toHaveBeenCalled()
    expect(store.snapshot('session-1')).toEqual([])

    // A later retry reads the existing Host pin and merges instead of replacing it.
    await expect(store.bind('session-1', [{ slug: 'reviewer', name: '审稿专家' }]))
      .resolves.toBe(true)
    expect(remote.setSummoned).toHaveBeenCalledWith('session-1', [
      { slug: 'architect', name: '架构师' },
      { slug: 'reviewer', name: '审稿专家' },
    ])
  })

  it('lets a pin written during a slow read win over that read', async () => {
    const { remote } = remoteDouble()
    const store = createSummonStore(() => remote)
    // The conversation is already known, so a later bind writes without a read.
    await store.bind('session-1', [{ slug: 'architect', name: '架构师' }])
    // The read the composer starts on mount answers only after the market has
    // pinned another expert, and its payload predates that pin.
    let release: (() => void) | undefined
    const slowGet = vi.fn(async (sessionId: string) => {
      await new Promise<void>((resolve) => { release = resolve })
      return { ok: true as const, value: { sessionId, experts: [] } }
    })
    remote.getSummoned = slowGet

    const hydrating = store.hydrate('session-1')
    await store.bind('session-1', [{ slug: 'reviewer', name: '审阅者' }])
    release?.()
    await hydrating

    expect(store.snapshot('session-1').map(expert => expert.slug)).toEqual(['architect', 'reviewer'])
  })
})
