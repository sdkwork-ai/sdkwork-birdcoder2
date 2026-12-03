/**
 * Bookmark and visit-history lists for one Session's browser.
 *
 * The data is device-local and per Session, so it lives in `localStorage`
 * rather than the Host: a bookmark is the reader's own shortcut, not a
 * workspace fact. Each list is one observable handle with a fixed identity —
 * the chrome subscribes through `useSyncExternalStore`, and every
 * `getSnapshot()` returns the same array reference until the list changes,
 * which is the contract that hook requires.
 *
 * Two tabs of the same Session share one handle through the module-level
 * registry below; the registry is bounded and evicts least-recently-used
 * entries so a long-lived page cannot accumulate one handle per Session.
 * `storage` events keep sibling windows in step.
 */
import { useSyncExternalStore } from 'react'
import {
  addBookmark, hasBookmark, matchBookmarks, MAX_BOOKMARKS, removeBookmark, type BrowserBookmark,
} from './bookmarks.ts'
import {
  matchHistory, recordVisit, forgetVisit, MAX_HISTORY, rememberFavicon, suggestFromHistory,
  type BrowserHistoryEntry,
} from './history.ts'

/** The observable face one list exposes to the chrome. */
export interface BrowserList<T> {
  /** Reference-stable snapshot; changes identity only when the list changes. */
  readonly snapshot: readonly T[]
  /** @param listener - change callback. @returns unsubscribe callback. */
  subscribe(listener: () => void): () => void
}

/** Bookmark list plus the commands the chrome runs on it. */
export interface BrowserBookmarkList extends BrowserList<BrowserBookmark> {
  /** @param url - the page. @param title - the title to show. */
  add(url: string, title: string): void
  /** @param url - the page. */
  remove(url: string): void
  /** @param url - the page. @returns whether it is saved. */
  has(url: string | undefined): boolean
  /** @param query - title/URL/folder substring. @returns matching rows. */
  match(query: string): readonly BrowserBookmark[]
}

/** Visit history plus the commands the chrome runs on it. */
export interface BrowserHistoryList extends BrowserList<BrowserHistoryEntry> {
  /**
   * @param url - the visited page.
   * @param title - the observed title.
   * @param favicon - the site icon the page published, when the carrier reported one.
   */
  visit(url: string, title: string, favicon?: string): void
  /**
   * Attach the site icon a carrier published after the visit was recorded.
   * @param url - the page the icon belongs to.
   * @param favicon - the published icon URL.
   */
  rememberFavicon(url: string, favicon: string): void
  /** @param url - the page. */
  forget(url: string): void
  /** @param query - title/URL substring. @returns matching rows. */
  match(query: string): readonly BrowserHistoryEntry[]
  /** @param input - address-bar text. @param limit - maximum rows. @returns ranked rows. */
  suggest(input: string, limit?: number): readonly BrowserHistoryEntry[]
}

/** Upper bound on live handles held per list kind. */
const MAX_HANDLES = 32

/**
 * One list stored under a `localStorage` key: the value is the whole array,
 * replaced on every change so a stale reader can never observe a partial edit.
 */
function createStoredList<T>(
  key: string,
  parse: (raw: unknown) => readonly T[],
  limit: number,
): BrowserList<T> & { update: (next: readonly T[]) => void } {
  const listeners = new Set<() => void>()
  let snapshot = read()

  /** Read the stored array, tolerating absent, unparsable, and foreign shapes. */
  function read(): readonly T[] {
    try {
      const raw = window.localStorage.getItem(key)
      if (raw === null) return []
      const parsed: unknown = JSON.parse(raw)
      return parse(parsed)
    } catch {
      // Storage withheld (a sandboxed shell) or the value is not JSON: start empty.
      return []
    }
  }

  const list = {
    get snapshot(): readonly T[] { return snapshot },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    update(next: readonly T[]): void {
      snapshot = next.slice(0, limit)
      try { window.localStorage.setItem(key, JSON.stringify(snapshot)) } catch { /* quota or withheld storage */ }
      for (const listener of [...listeners]) listener()
    },
  }
  // A sibling window changing the same list re-reads it, so both agree.
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key !== key) return
      snapshot = read()
      for (const listener of [...listeners]) listener()
    })
  }
  return list
}

/** Whether an unknown JSON payload is a bookmark row. */
function isBookmark(value: unknown): value is BrowserBookmark {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Partial<BrowserBookmark>
  return typeof row.url === 'string' && typeof row.title === 'string' && typeof row.addedAt === 'number'
}

/** Whether an unknown JSON payload is a history row. */
function isVisit(value: unknown): value is BrowserHistoryEntry {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Partial<BrowserHistoryEntry>
  return typeof row.url === 'string' && typeof row.title === 'string'
    && typeof row.visitedAt === 'number' && typeof row.visits === 'number'
    && (row.favicon === undefined || typeof row.favicon === 'string')
}

const bookmarkHandles = new Map<string, BrowserBookmarkList>()
const historyHandles = new Map<string, BrowserHistoryList>()

/** Bound one handle registry, dropping its least-recently-used key. */
function bound<K, V>(registry: Map<K, V>, limit: number): void {
  while (registry.size > limit) {
    const oldest = registry.keys().next()
    if (oldest.done === true) return
    registry.delete(oldest.value)
  }
}

/**
 * The bookmark list of one Session, created on first use and shared by every
 * mounted tab of that Session.
 * @param sessionId - the owning Session.
 * @returns the live list handle.
 */
export function createBookmarkList(sessionId: string): BrowserBookmarkList {
  const existing = bookmarkHandles.get(sessionId)
  if (existing !== undefined) {
    // Re-insert to mark this Session as recently used.
    bookmarkHandles.delete(sessionId)
    bookmarkHandles.set(sessionId, existing)
    return existing
  }
  const stored = createStoredList<BrowserBookmark>(`dsh.sidebar-browser.bookmarks.v1:${sessionId}`,
    value => Array.isArray(value) ? value.filter(isBookmark) : [], MAX_BOOKMARKS)
  const handle: BrowserBookmarkList = {
    get snapshot() { return stored.snapshot },
    subscribe: listener => stored.subscribe(listener),
    add: (url, title) => { stored.update(addBookmark(stored.snapshot, url, title, Date.now())) },
    remove: (url) => { stored.update(removeBookmark(stored.snapshot, url)) },
    has: url => hasBookmark(stored.snapshot, url),
    match: query => matchBookmarks(stored.snapshot, query),
  }
  bookmarkHandles.set(sessionId, handle)
  bound(bookmarkHandles, MAX_HANDLES)
  return handle
}

/**
 * The visit history of one Session.
 * @param sessionId - the owning Session.
 * @returns the live list handle.
 */
export function createHistoryList(sessionId: string): BrowserHistoryList {
  const existing = historyHandles.get(sessionId)
  if (existing !== undefined) {
    historyHandles.delete(sessionId)
    historyHandles.set(sessionId, existing)
    return existing
  }
  const stored = createStoredList<BrowserHistoryEntry>(`dsh.sidebar-browser.history.v1:${sessionId}`,
    value => Array.isArray(value) ? value.filter(isVisit) : [], MAX_HISTORY)
  const handle: BrowserHistoryList = {
    get snapshot() { return stored.snapshot },
    subscribe: listener => stored.subscribe(listener),
    visit: (url, title, favicon) => { stored.update(recordVisit(stored.snapshot, url, title, Date.now(), favicon)) },
    rememberFavicon: (url, favicon) => {
      const next = rememberFavicon(stored.snapshot, url, favicon)
      if (next !== stored.snapshot) stored.update(next)
    },
    forget: (url) => { stored.update(forgetVisit(stored.snapshot, url)) },
    match: query => matchHistory(stored.snapshot, query),
    suggest: (input, limit) => suggestFromHistory(stored.snapshot, input, limit),
  }
  historyHandles.set(sessionId, handle)
  bound(historyHandles, MAX_HANDLES)
  return handle
}

/**
 * Subscribe a component to a Session's bookmark list.
 * @param sessionId - the owning Session.
 * @returns the live snapshot.
 */
export function useBookmarkList(sessionId: string): BrowserBookmarkList {
  const handle = createBookmarkList(sessionId)
  const snapshot = useSyncExternalStore(
    listener => handle.subscribe(listener),
    () => handle.snapshot,
  )
  // Return a view bound to the snapshot the hook just read, so `has`/`match`
  // and the rendered rows always describe the same list.
  return {
    ...handle,
    snapshot,
    has: url => hasBookmark(snapshot, url),
    match: query => matchBookmarks(snapshot, query),
  }
}

/**
 * Subscribe a component to a Session's visit history.
 * @param sessionId - the owning Session.
 * @returns the live snapshot.
 */
export function useHistoryList(sessionId: string): BrowserHistoryList {
  const handle = createHistoryList(sessionId)
  const snapshot = useSyncExternalStore(
    listener => handle.subscribe(listener),
    () => handle.snapshot,
  )
  return {
    ...handle,
    snapshot,
    match: query => matchHistory(snapshot, query),
    suggest: (input, limit) => suggestFromHistory(snapshot, input, limit),
  }
}
