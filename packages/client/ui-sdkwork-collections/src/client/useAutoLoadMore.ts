/**
 * Scroll sentinel for the Collections item list.
 *
 * The list loads its first page as soon as the page opens and appends the next
 * page when the reader reaches the bottom of the list column instead of
 * requiring a press of the "load more" control. This hook owns the only
 * imperative part — watching the footer inside the list's own scroll viewport
 * — so the page component stays a projection of its state.
 *
 * The list column scrolls itself (`overflow-y: auto`), not the window. The
 * observer therefore roots on that scroll container; a window-rooted observer
 * would leave the footer inside the viewport at all times and page the whole
 * collection in one go. `rootMargin` pre-loads one footer-height ahead of the
 * visible edge, so the next page is usually already appended by the time the
 * reader arrives at the end.
 *
 * The observer is rebuilt whenever loading, failure or availability changes:
 * one sighting asks for one page, the store refuses overlapping requests, and a
 * failed append waits for the explicit retry control instead of retrying on
 * every scroll event.
 */
import { useEffect, type RefObject } from 'react'

/** Distance above the bottom edge of the scrollport at which loading starts. */
const PRELOAD_MARGIN = '240px 0px'

/**
 * @returns whether this browser can page automatically. Older engines keep the
 *   explicit load-more control the page renders in the same footer.
 */
export function supportsAutoLoadMore(): boolean {
  return typeof IntersectionObserver === 'function'
}

/** Inputs of the scroll sentinel observer. */
export interface AutoLoadMoreOptions {
  /** The list's own scroll container. */
  scrollRoot: RefObject<HTMLElement | null>
  /** The footer below the last row, mounted while another page may exist. */
  sentinel: RefObject<HTMLElement | null>
  /** Whether the store reports another page. */
  hasMore: boolean
  /** Whether any page request is in flight. */
  loading: boolean
  /** Whether the last append failed and waits for an explicit retry. */
  failed: boolean
  /** Request the next page; called at most once per observation. */
  onReach: () => void
}

/**
 * Request the next page when the list footer scrolls into view.
 * @param options - the scroll viewport, the footer, and the paging state.
 */
export function useAutoLoadMore({
  scrollRoot, sentinel, hasMore, loading, failed, onReach,
}: AutoLoadMoreOptions): void {
  useEffect(() => {
    if (!hasMore || loading || failed || !supportsAutoLoadMore()) return undefined
    const root = scrollRoot.current
    const target = sentinel.current
    if (root === null || target === null) return undefined
    // A single observation may report several intersection changes; arm once
    // per effect run so one sighting issues at most one request.
    let fired = false
    const observer = new IntersectionObserver((entries) => {
      if (fired || !entries.some(entry => entry.isIntersecting)) return
      fired = true
      onReach()
    }, { root, rootMargin: PRELOAD_MARGIN })
    observer.observe(target)
    return () => { observer.disconnect() }
  }, [scrollRoot, sentinel, hasMore, loading, failed, onReach])
}
