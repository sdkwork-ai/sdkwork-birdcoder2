/** In-memory pin choices for the guide's tool cards. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SidebarRightGuideBox } from '../../tab-registry.ts'

/** Tab kind whose card always shows and never enters the customization list. */
export const FIXED_GUIDE_KIND = 'files'

/** Key of the pinned card ids in the browser's device-local storage. */
export const GUIDE_PINS_STORAGE_KEY = 'dsh.sidebar-right.guide-pins.v1'

const NO_CARDS: readonly string[] = []

/**
 * The window's own `localStorage`, or undefined when the shell withholds it.
 * @returns the storage area, when readable.
 */
export function readGuidePinStorage(): Storage | undefined {
  try { return window.localStorage } catch { return undefined }
}

/**
 * Pin identity of one guide card; the kind survives an extension taking over that kind.
 * @param entry - Guide card from the tab registry.
 * @returns `kind:id`.
 */
export function guideEntryId(entry: Pick<SidebarRightGuideBox, 'kind' | 'id'>): string {
  return `${entry.kind}:${entry.id}`
}

/** Unpinned guide card ids and their mutations. */
export interface GuidePins {
  /** Unpinned `kind:id` card ids; ids of cards that are not registered stay listed. */
  readonly unpinned: ObservableSnapshot<readonly string[]>
  /**
   * Pin or unpin one guide card; cards of the fixed kind are ignored.
   * @param id - `kind:id` card id.
   * @param pinned - Whether the card is manually pinned.
   */
  readonly setPinned: (id: string, pinned: boolean) => void
  /**
   * Apply a provider's "off unless the reader turned it on" defaults, once.
   *
   * A card that should start hidden cannot be told so at registration: the
   * guide lists every registered card. The provider therefore names its cards
   * here, and they join the unpinned set unless this browser already settled
   * its own choices — so a reader who turned the card on keeps it on across
   * reloads, and a reader who never touched it still starts with it off.
   * @param ids - `kind:id` cards to hide by default.
   */
  readonly settleDefaults: (ids: readonly string[]) => void
}

/** Storage key recording that this browser settled its own guide defaults. */
export const GUIDE_PINS_SETTLED_KEY = 'dsh.sidebar-right.guide-pins.settled.v1'
/**
 * Read the remembered unpinned card ids.
 * @param storage - the window's `localStorage`, or undefined when withheld.
 * @returns the stored ids, or none when absent or unreadable.
 */
function readPins(storage: Storage | undefined): readonly string[] {
  try {
    const raw = storage?.getItem(GUIDE_PINS_STORAGE_KEY)
    if (raw === null || raw === undefined) return NO_CARDS
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : NO_CARDS
  } catch {
    return NO_CARDS
  }
}

/**
 * Create the guide pin list, restoring the user's own choices.
 *
 * The guide's pins outlive a window: a card the reader unpinned on the start
 * page stays off it after a reload, which is what makes the pin a setting
 * rather than a view toggle. The list is device-local and small, so it lives
 * in `localStorage`; a shell that withholds storage simply starts unpinned.
 * @param storage - the window's `localStorage`; read once and written on change.
 * @returns Unpinned card ids and the pin mutation.
 */
export function createGuidePins(storage?: Storage): GuidePins {
  /** Whether this browser already settled its own defaults, so they never re-apply. */
  const settled = (): boolean => {
    try { return (storage?.getItem(GUIDE_PINS_SETTLED_KEY) ?? null) !== null }
    catch { return false }
  }
  const store = createSnapshotStore<{ readonly unpinned: readonly string[] }>({ unpinned: readPins(storage) })
  const write = (unpinned: readonly string[]): void => {
    try { storage?.setItem(GUIDE_PINS_STORAGE_KEY, JSON.stringify(unpinned)) }
    catch { /* withheld or full storage: the session keeps its in-memory choice */ }
  }
  const apply = (unpinned: readonly string[]): void => {
    write(unpinned)
    store.set({ unpinned })
  }
  return {
    unpinned: { getSnapshot: () => store.getSnapshot().unpinned, subscribe: listener => store.subscribe(listener) },
    setPinned: (id, pinned) => {
      const current = store.getSnapshot().unpinned
      if (id.startsWith(`${FIXED_GUIDE_KIND}:`) || pinned !== current.includes(id)) return
      apply(pinned ? current.filter(entry => entry !== id) : [...current, id])
    },
    settleDefaults: (ids) => {
      // Already settled on this device: the reader's own choices stand.
      if (settled()) return
      // Remember that the defaults were applied, even when they hide nothing,
      // so a later reload cannot re-apply them over a reader's change.
      try { storage?.setItem(GUIDE_PINS_SETTLED_KEY, '1') } catch { /* withheld storage */ }
      const current = store.getSnapshot().unpinned
      const hidden = ids.filter(id => !id.startsWith(`${FIXED_GUIDE_KIND}:`) && !current.includes(id))
      apply(hidden.length === 0 ? current : [...current, ...hidden])
    },
  }
}
