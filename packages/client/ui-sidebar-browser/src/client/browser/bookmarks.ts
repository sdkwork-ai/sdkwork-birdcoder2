/** The user's saved pages: one flat list, newest first, keyed by normalized URL. */

/** One bookmark row. */
export interface BrowserBookmark {
  /** Canonical URL, also the identity used for the toggle. */
  readonly url: string
  /** The title observed when it was saved; carries no live page state. */
  readonly title: string
  /** When it was saved, in epoch milliseconds. */
  readonly addedAt: number
  /** Optional user-chosen folder name; empty/absent means "unfiled". */
  readonly folder?: string
}

/** Upper bound on retained bookmarks; the oldest entries are dropped past it. */
export const MAX_BOOKMARKS = 500

/** Upper bound on one bookmark's title, in characters. */
const MAX_BOOKMARK_TITLE = 300

/**
 * Normalize a URL for bookmark identity: fragment dropped, trailing slash kept
 * (it changes the resource for some servers), everything else verbatim.
 * @param url - any absolute URL.
 * @returns the identity form, or the input unchanged when it does not parse.
 */
export function bookmarkKeyOf(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    return parsed.href
  } catch {
    return url
  }
}

/**
 * Insert or update one bookmark.
 * @param list - the current list.
 * @param url - the page URL.
 * @param title - the observed or user-edited title.
 * @param now - clock value for `addedAt`.
 * @returns the new list, newest first and bounded.
 */
export function addBookmark(list: readonly BrowserBookmark[], url: string, title: string, now: number): BrowserBookmark[] {
  const key = bookmarkKeyOf(url)
  const next: BrowserBookmark = {
    url: key,
    title: (title.trim() === '' ? key : title.trim()).slice(0, MAX_BOOKMARK_TITLE),
    addedAt: now,
  }
  return [next, ...list.filter(entry => entry.url !== key)].slice(0, MAX_BOOKMARKS)
}

/**
 * Remove one bookmark.
 * @param list - the current list.
 * @param url - the page URL.
 * @returns the new list.
 */
export function removeBookmark(list: readonly BrowserBookmark[], url: string): BrowserBookmark[] {
  const key = bookmarkKeyOf(url)
  return list.filter(entry => entry.url !== key)
}

/**
 * Whether a page is already saved.
 * @param list - the current list.
 * @param url - the page URL.
 * @returns whether a bookmark carries that identity.
 */
export function hasBookmark(list: readonly BrowserBookmark[], url: string | undefined): boolean {
  if (url === undefined) return false
  const key = bookmarkKeyOf(url)
  return list.some(entry => entry.url === key)
}

/**
 * Filter bookmarks for the chrome's own list.
 * @param list - the current list.
 * @param query - case-insensitive substring over title, URL, and folder.
 * @returns the matching entries in list order.
 */
export function matchBookmarks(list: readonly BrowserBookmark[], query: string): readonly BrowserBookmark[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return list
  return list.filter(entry => entry.title.toLowerCase().includes(needle)
    || entry.url.toLowerCase().includes(needle)
    || (entry.folder ?? '').toLowerCase().includes(needle))
}
