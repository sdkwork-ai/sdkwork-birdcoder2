/** Recently visited pages, deduplicated by URL and bounded by age and count. */

/** One visit row. */
export interface BrowserHistoryEntry {
  /** Canonical URL (fragment dropped), also the dedupe key. */
  readonly url: string
  /** The title observed at the most recent visit. */
  readonly title: string
  /** Most recent visit, in epoch milliseconds. */
  readonly visitedAt: number
  /** How many times the page was recorded. */
  readonly visits: number
}

/** Upper bound on retained visits. */
export const MAX_HISTORY = 500

/** Retained visit window in days; older rows are dropped. */
export const HISTORY_RETENTION_DAYS = 30

/** Titles below this length are indistinguishable in the list. */
const MIN_TITLE = 1

/** Whether a URL is worth remembering at all. */
function recordable(url: string): boolean {
  try {
    const parsed = new URL(url)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.href.length <= 4096
  } catch {
    return false
  }
}

/** Drop fragments so one page is one row. */
function keyOf(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    return parsed.href
  } catch {
    return url
  }
}

/**
 * Record one visit.
 * @param list - the current history, most recent first.
 * @param url - the visited URL.
 * @param title - the observed title.
 * @param now - clock value.
 * @returns the new history, most recent first, bounded by count and age.
 */
export function recordVisit(list: readonly BrowserHistoryEntry[], url: string, title: string, now: number): readonly BrowserHistoryEntry[] {
  if (!recordable(url)) return list
  const key = keyOf(url)
  const previous = list.find(entry => entry.url === key)
  const next: BrowserHistoryEntry = {
    url: key,
    title: (title.trim().length < MIN_TITLE ? key : title.trim()).slice(0, 300),
    visitedAt: now,
    visits: (previous?.visits ?? 0) + 1,
  }
  const horizon = now - HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000
  return [next, ...list.filter(entry => entry.url !== key && entry.visitedAt >= horizon)].slice(0, MAX_HISTORY)
}

/**
 * Remove one page from the history.
 * @param list - the current history.
 * @param url - the page URL.
 * @returns the new history.
 */
export function forgetVisit(list: readonly BrowserHistoryEntry[], url: string): readonly BrowserHistoryEntry[] {
  const key = keyOf(url)
  return list.filter(entry => entry.url !== key)
}

/**
 * Filter the history for the chrome's own list.
 * @param list - the current history.
 * @param query - case-insensitive substring over title and URL.
 * @returns the matching entries in list order.
 */
export function matchHistory(list: readonly BrowserHistoryEntry[], query: string): readonly BrowserHistoryEntry[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return list
  return list.filter(entry => entry.title.toLowerCase().includes(needle) || entry.url.toLowerCase().includes(needle))
}

/**
 * Address-bar suggestions drawn from the history: pages whose host or title
 * starts with what was typed rank first.
 * @param list - the current history.
 * @param input - the address-bar value.
 * @param limit - maximum suggestions.
 * @returns ranked suggestions, most relevant first.
 */
export function suggestFromHistory(list: readonly BrowserHistoryEntry[], input: string, limit = 6): readonly BrowserHistoryEntry[] {
  const needle = input.trim().toLowerCase()
  if (needle === '') return list.slice(0, limit)
  const ranked: { entry: BrowserHistoryEntry; rank: number }[] = []
  for (const entry of list) {
    const url = entry.url.toLowerCase()
    const title = entry.title.toLowerCase()
    const rank = url.startsWith(needle) ? 0
      : title.startsWith(needle) ? 1
        : url.includes(needle) ? 2
          : title.includes(needle) ? 3 : -1
    if (rank >= 0) ranked.push({ entry, rank })
  }
  ranked.sort((left, right) => left.rank - right.rank || right.entry.visitedAt - left.entry.visitedAt)
  return ranked.slice(0, limit).map(row => row.entry)
}
