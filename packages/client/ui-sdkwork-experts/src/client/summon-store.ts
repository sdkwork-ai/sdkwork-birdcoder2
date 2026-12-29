/**
 * The browser-side state behind the composer's summoned-selection chip.
 *
 * One conversation carries experts and at most one expert team. The chip and
 * the market card both read this store, and every write goes through the
 * package's `sdkworkExperts` Remote so the Host's prompt section can tell the
 * model which selection a pinned conversation delegates to. The store keeps
 * the Host's answer rather than its own optimistic guess: a refused write
 * leaves the chip exactly as it was and rejects with the Host's reason.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-experts/summon-store
 */
import { marketErrorMessage } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AgencySummonRemote } from './remote.js'

/** The client service the market's summon action calls. */
export const AGENCY_SUMMON_CLIENT_SERVICE = 'agencyExpertSummon'

/** One pinned expert or team. */
export interface SummonedExpertView {
  /** Absent on an expert pin written before teams could be pinned. */
  kind?: 'expert' | 'team'
  slug: string
  name: string
  /** The market card's avatar glyph, kept so the chip matches the card. */
  emoji?: string
}

/** Shared empty snapshot: one reference, so an unpinned conversation never re-renders. */
const NONE: readonly SummonedExpertView[] = Object.freeze([])

/** Matches the Host pin's display-name limit so managed agents with long names still bind. */
const SUMMON_NAME_LIMIT = 64
/** The Host drops longer avatar glyphs; mirror that before the Remote schema check. */
const SUMMON_EMOJI_LIMIT = 16

/** The pin store one plugin instance owns. */
export interface AgencySummonStore {
  /** One conversation's pins, stable until they change. */
  snapshot(sessionId: string | undefined): readonly SummonedExpertView[]
  /** Subscribe to any conversation's pin changes. */
  subscribe(listener: () => void): () => void
  /**
   * Add selections to one conversation's pin, ignoring ones already pinned.
   * Rejects with the Host's reason when the write cannot be accepted.
   */
  bind(sessionId: string, experts: readonly SummonedExpertView[]): Promise<boolean>
  /** Remove one pinned expert or team. */
  remove(sessionId: string, expert: Pick<SummonedExpertView, 'kind' | 'slug'>): Promise<boolean>
  /** Load one conversation's pin from the Host, for a reloaded or reopened composer. */
  hydrate(sessionId: string): Promise<void>
}

/**
 * Create the pin store for one plugin instance.
 * @param remote - resolves the `sdkworkExperts` Remote face lazily, because the
 *   remote row may mount after this plugin's browser half.
 * @returns the store.
 */
export function createSummonStore(remote: () => AgencySummonRemote | undefined): AgencySummonStore {
  const bySession = new Map<string, readonly SummonedExpertView[]>()
  const listeners = new Set<() => void>()
  const known = new Set<string>()
  /** Per-session write generation, so a slow read cannot undo a newer pin. */
  const generations = new Map<string, number>()
  /** Per-session write chains, so two quick summons cannot overwrite each other. */
  const pending = new Map<string, Promise<void>>()

  const publish = (sessionId: string, experts: readonly SummonedExpertView[]): void => {
    known.add(sessionId)
    if (experts.length === 0) bySession.delete(sessionId)
    else bySession.set(sessionId, Object.freeze(experts.map(expert => ({ ...expert }))))
    for (const listener of [...listeners]) listener()
  }

  const kindOf = (expert: SummonedExpertView): 'expert' | 'team' =>
    expert.kind === 'team' ? 'team' : 'expert'

  /** Merge two pins by kind and id, keeping the first occurrence's order. */
  const merge = (
    current: readonly SummonedExpertView[],
    incoming: readonly SummonedExpertView[],
  ): SummonedExpertView[] => {
    // A conversation works one expert team at a time: a new team replaces the
    // previous team while experts already pinned stay alongside it.
    const keep = incoming.some(expert => kindOf(expert) === 'team')
      ? current.filter(expert => kindOf(expert) !== 'team')
      : current
    const merged: SummonedExpertView[] = []
    const seen = new Set<string>()
    let hasTeam = false
    for (const expert of [...keep, ...incoming]) {
      const slug = expert.slug.trim()
      const name = Array.from(expert.name.trim()).slice(0, SUMMON_NAME_LIMIT).join('')
      const kind = kindOf(expert)
      if (slug === '' || name === '') continue
      if (kind === 'team') {
        if (hasTeam) continue
        hasTeam = true
      }
      const key = `${kind}:${slug}`
      if (seen.has(key)) continue
      seen.add(key)
      const emojiCandidate = (expert.emoji ?? '').trim()
      const emoji = Array.from(emojiCandidate).length <= SUMMON_EMOJI_LIMIT ? emojiCandidate : ''
      const base = kind === 'team' ? { kind: 'team' as const, slug, name } : { slug, name }
      merged.push(emoji === '' ? base : { ...base, emoji })
      if (merged.length === 8) break
    }
    return merged
  }

  /** Ensure one conversation's pins were read from the Host at least once. */
  const ensure = async (sessionId: string): Promise<void> => {
    if (known.has(sessionId)) return
    // A missing Remote is reported by write with its own canonical error.
    if (remote() === undefined) return
    await store.hydrate(sessionId)
    // Merging a new pin over an unread Host state would silently drop the
    // pins the Host already holds; refuse the write until the read succeeds.
    if (!known.has(sessionId)) throw new Error('会话专家绑定读取失败，请重试')
  }

  const write = async (sessionId: string, next: readonly SummonedExpertView[]): Promise<boolean> => {
    const face = remote()
    if (face === undefined) throw new Error('专家会话绑定服务不可用，请重新加载专家插件。')
    const result = await face.setSummoned(sessionId, [...next])
    if (!result.ok) throw new Error(marketErrorMessage(result.error, '会话绑定写入被拒绝。'))
    generations.set(sessionId, (generations.get(sessionId) ?? 0) + 1)
    publish(sessionId, result.value.experts)
    return true
  }

  /** Serialize one session's writes so concurrent summons merge instead of racing. */
  const enqueue = <T>(sessionId: string, task: () => Promise<T>): Promise<T> => {
    const previous = pending.get(sessionId) ?? Promise.resolve()
    const next = previous.then(task, task)
    const settled = next.then(() => undefined, () => undefined)
    pending.set(sessionId, settled)
    void settled.then(() => {
      if (pending.get(sessionId) === settled) pending.delete(sessionId)
    })
    return next
  }

  const store: AgencySummonStore = {
    snapshot: sessionId => (sessionId === undefined ? NONE : (bySession.get(sessionId) ?? NONE)),
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    bind(sessionId, experts) {
      return enqueue(sessionId, async () => {
        // New Session can reuse an existing blank conversation, so its pin may
        // already hold experts. Always merge with the Host's answer instead of
        // assuming the destination is empty.
        await ensure(sessionId)
        return write(sessionId, merge(store.snapshot(sessionId), experts))
      })
    },
    remove(sessionId, target) {
      return enqueue(sessionId, async () => {
        try {
          await ensure(sessionId)
          const kind = target.kind === 'team' ? 'team' : 'expert'
          return await write(sessionId, store.snapshot(sessionId).filter(expert =>
            kindOf(expert) !== kind || expert.slug !== target.slug))
        } catch {
          // The chip stays in place because the Host still holds the pin.
          return false
        }
      })
    },
    async hydrate(sessionId) {
      try {
        const face = remote()
        if (face === undefined) return
        const generation = generations.get(sessionId) ?? 0
        const result = await face.getSummoned(sessionId)
        if (!result.ok) return
        // The composer mounts while the market is still pinning the expert, so a
        // read that started before a write must not overwrite that write's pin.
        if ((generations.get(sessionId) ?? 0) !== generation) return
        publish(sessionId, result.value.experts)
      } catch {
        // A failed hydration leaves the current snapshot; the next write or
        // mount retries and no chip is fabricated from a failed read.
      }
    },
  }
  return store
}
