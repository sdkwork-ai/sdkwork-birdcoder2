/**
 * The browser-side state behind the composer's summoned-expert chip.
 *
 * One conversation carries at most a handful of pinned experts. The chip and
 * the market card both read this store, and every write goes through the
 * package's `sdkworkExperts` Remote so the Host's prompt section can tell the
 * model which expert a pinned conversation delegates to. The store keeps the
 * Host's answer rather than its own optimistic guess: a refused write leaves
 * the chip exactly as it was.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-experts/summon-store
 */
import type { AgencySummonRemote } from './remote.js'

/** The client service the market's summon action calls. */
export const AGENCY_SUMMON_CLIENT_SERVICE = 'agencyExpertSummon'

/** One pinned expert. */
export interface SummonedExpertView {
  slug: string
  name: string
  /** The market card's avatar glyph, kept so the chip matches the card. */
  emoji?: string
}

/** Shared empty snapshot: one reference, so an unpinned conversation never re-renders. */
const NONE: readonly SummonedExpertView[] = Object.freeze([])

/** The pin store one plugin instance owns. */
export interface AgencySummonStore {
  /** One conversation's pins, stable until they change. */
  snapshot(sessionId: string | undefined): readonly SummonedExpertView[]
  /** Subscribe to any conversation's pin changes. */
  subscribe(listener: () => void): () => void
  /**
   * Add experts to one conversation's pin, ignoring ones already pinned.
   * @param fresh - a conversation the summon just opened; it has no Host pin to
   *   read, so the write must not wait for that read to answer.
   */
  bind(sessionId: string, experts: readonly SummonedExpertView[], options?: { fresh?: boolean }): Promise<boolean>
  /** Remove one pinned expert. */
  remove(sessionId: string, slug: string): Promise<boolean>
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

  const publish = (sessionId: string, experts: readonly SummonedExpertView[]): void => {
    known.add(sessionId)
    if (experts.length === 0) bySession.delete(sessionId)
    else bySession.set(sessionId, Object.freeze(experts.map(expert => ({ ...expert }))))
    for (const listener of [...listeners]) listener()
  }

  /** Merge two pins by slug, keeping the first occurrence's order. */
  const merge = (
    current: readonly SummonedExpertView[],
    incoming: readonly SummonedExpertView[],
  ): SummonedExpertView[] => {
    const merged: SummonedExpertView[] = []
    const seen = new Set<string>()
    for (const expert of [...current, ...incoming]) {
      const slug = expert.slug.trim()
      const name = expert.name.trim()
      if (slug === '' || name === '' || seen.has(slug)) continue
      seen.add(slug)
      const emoji = (expert.emoji ?? '').trim()
      merged.push(emoji === '' ? { slug, name } : { slug, name, emoji })
    }
    return merged
  }

  /** Ensure one conversation's pins were read from the Host at least once. */
  const ensure = async (sessionId: string): Promise<void> => {
    if (known.has(sessionId)) return
    await store.hydrate(sessionId)
  }

  const write = async (sessionId: string, next: readonly SummonedExpertView[]): Promise<boolean> => {
    const face = remote()
    if (face === undefined) return false
    const result = await face.setSummoned(sessionId, [...next])
    if (!result.ok) return false
    generations.set(sessionId, (generations.get(sessionId) ?? 0) + 1)
    publish(sessionId, result.value.experts)
    return true
  }

  const store: AgencySummonStore = {
    snapshot: sessionId => (sessionId === undefined ? NONE : (bySession.get(sessionId) ?? NONE)),
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async bind(sessionId, experts, options) {
      if (options?.fresh === true) {
        // The market just opened this conversation, so a Host read can only
        // answer "no pin yet"; skipping it keeps a slow Remote from gating the
        // first pin (and the chip that shows it).
        known.add(sessionId)
        return write(sessionId, merge([], experts))
      }
      await ensure(sessionId)
      return write(sessionId, merge(store.snapshot(sessionId), experts))
    },
    async remove(sessionId, slug) {
      await ensure(sessionId)
      return write(sessionId, store.snapshot(sessionId).filter(expert => expert.slug !== slug))
    },
    async hydrate(sessionId) {
      const face = remote()
      if (face === undefined) return
      const generation = generations.get(sessionId) ?? 0
      const result = await face.getSummoned(sessionId)
      if (!result.ok) return
      // The composer mounts while the market is still pinning the expert, so a
      // read that started before a write must not overwrite that write's pin.
      if ((generations.get(sessionId) ?? 0) !== generation) return
      publish(sessionId, result.value.experts)
    },
  }
  return store
}
