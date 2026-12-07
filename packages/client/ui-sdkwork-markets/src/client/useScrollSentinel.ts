/**
 * The scroll sentinel the Skills catalog hangs below its grid.
 *
 * The market pages as the reader scrolls instead of loading the whole catalog
 * up front: a long catalog is one continuous scroll, and the first page paints
 * as soon as it lands. This hook owns the only imperative part — watching that
 * sentinel — so the page component stays a projection of its state.
 *
 * Two facts the host panel makes non-obvious, and both are handled here:
 *
 * - The catalog does not own the scrollbar. `MarketsPage` puts every catalog
 *   inside its own `overflow: auto` viewport, so the observer roots on the
 *   nearest scrolling ancestor rather than on the window; otherwise it would
 *   sit in the window's viewport forever and page the entire catalog at once.
 * - `rootMargin` pre-loads one page-height early, so the reader reaches rows
 *   that already exist instead of watching a spinner at the bottom.
 *
 * Only one page is requested per sighting, and only while the list reports
 * more and is not already loading: the effect's dependencies make the observer
 * re-arm after each page settles, which is what turns "the sentinel is visible"
 * into one page at a time.
 */
import { useEffect, type RefObject } from 'react'

/** Distance above the scrollport the sentinel starts loading at. */
const PRELOAD_MARGIN = '320px 0px'

/**
 * The first ancestor that scrolls its own content, or null when the list
 * scrolls with the document.
 * @param node - the element whose scroll viewport is wanted.
 * @returns the scrolling ancestor, or null for the document.
 */
export function scrollParentOf(node: HTMLElement | null): HTMLElement | null {
  for (let parent = node?.parentElement ?? null; parent !== null; parent = parent.parentElement) {
    const { overflowY } = window.getComputedStyle(parent)
    if (overflowY === 'auto' || overflowY === 'scroll') return parent
  }
  return null
}

/**
 * @returns whether this browser can page automatically. Older engines fall
 *   back to the explicit "load more" control the caller renders.
 */
export function supportsAutoPaging(): boolean {
  return typeof IntersectionObserver !== 'undefined'
}

/** Inputs of the sentinel observer. */
export interface ScrollSentinelOptions {
  /** The sentinel element, mounted only while another page may exist. */
  sentinel: RefObject<HTMLElement | null>
  /** The catalog root, used to resolve the scroll viewport. */
  root: RefObject<HTMLElement | null>
  /** Whether the catalog reports another page. */
  hasMore: boolean
  /** Whether a page request is in flight. */
  loading: boolean
  /** Whether the last request failed; a failure waits for an explicit retry. */
  failed: boolean
  /** Called once per sighting. */
  onReach: () => void
}

/**
 * Request the next page when the sentinel scrolls into view.
 * @param options - the sentinel, the catalog root, and the paging state.
 */
export function useScrollSentinel({
  sentinel, root, hasMore, loading, failed, onReach,
}: ScrollSentinelOptions): void {
  useEffect(() => {
    if (!supportsAutoPaging()) return undefined
    const target = sentinel.current
    if (target === null || !hasMore || loading || failed) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) onReach()
    }, { root: scrollParentOf(root.current), rootMargin: PRELOAD_MARGIN })
    observer.observe(target)
    return () => { observer.disconnect() }
  }, [sentinel, root, hasMore, loading, failed, onReach])
}
