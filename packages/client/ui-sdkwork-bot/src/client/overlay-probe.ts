/**
 * Whether a page surface is painted over the column the native view occupies.
 *
 * A native `WebContentsView` always paints above the page, so a page overlay that
 * lands over that column — a rail tooltip, the mobile hover card, the settings
 * panel — is drawn behind the application and cannot be read or clicked. The Bot
 * page therefore has to take the view out of the way while one is over the
 * column, and this module answers the one question that needs: is anything from
 * the page actually on top of the column right now?
 *
 * The answer is deliberately geometric rather than a list of overlay kinds: a
 * hit test over a grid inside the column reports every surface that wins there,
 * including menus, popovers, hover cards, toasts and dialogs this package has
 * never heard of. The column's own box is where the page's placeholder sits, so a
 * point that still resolves inside it is not covered.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-bot/client/overlay-probe
 */

/**
 * Sample points inside the column, as fractions of its box.
 *
 * Dense at the start edge, where the rail's own tooltips and the mobile card come
 * in, and sparse across the middle where only full-window surfaces land.
 */
export const COLUMN_SAMPLES: readonly (readonly [number, number])[] = [
  [0.01, 0.01], [0.05, 0.02], [0.2, 0.02], [0.5, 0.02], [0.8, 0.02], [0.95, 0.02], [0.99, 0.01],
  [0.01, 0.1], [0.05, 0.1], [0.2, 0.1], [0.5, 0.1], [0.8, 0.1], [0.95, 0.1], [0.99, 0.1],
  [0.01, 0.3], [0.2, 0.3], [0.5, 0.3], [0.8, 0.3], [0.99, 0.3],
  [0.01, 0.5], [0.2, 0.5], [0.5, 0.5], [0.8, 0.5], [0.99, 0.5],
  [0.01, 0.7], [0.2, 0.7], [0.5, 0.7], [0.8, 0.7], [0.99, 0.7],
  [0.01, 0.9], [0.05, 0.9], [0.2, 0.9], [0.5, 0.9], [0.8, 0.9], [0.95, 0.9], [0.99, 0.9],
  [0.01, 0.99], [0.05, 0.98], [0.2, 0.98], [0.5, 0.98], [0.8, 0.98], [0.95, 0.98], [0.99, 0.99],
]

/**
 * The element the page paints at one point, in viewport coordinates.
 * @param x - horizontal position.
 * @param y - vertical position.
 * @returns the topmost hit-testable element, or null outside the document.
 */
export type HitTest = (x: number, y: number) => Element | null

/**
 * Test one column against the page's hit testing.
 * @param column - the element occupying the column (the view's placeholder).
 * @param hitTest - how the caller resolves a viewport point to an element.
 * @returns true when at least one sampled point resolves outside the column.
 */
export function overlayCoversColumn(column: Element | null, hitTest?: HitTest): boolean {
  if (column === null) return false
  const rect = column.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return false
  const at = hitTest ?? defaultHitTest
  for (const [fx, fy] of COLUMN_SAMPLES) {
    const hit = at(rect.left + rect.width * fx, rect.top + rect.height * fy)
    // A point outside the document says nothing about the column.
    if (hit === null) continue
    // The placeholder, or anything it renders (the frozen frame), is the column.
    if (hit === column || column.contains(hit)) continue
    return true
  }
  return false
}

/**
 * Resolve one viewport point with the document's own hit testing.
 * @param x - horizontal position.
 * @param y - vertical position.
 * @returns the topmost element, or null where the document cannot answer.
 */
function defaultHitTest(x: number, y: number): Element | null {
  // A document without hit testing (jsdom, a detached frame) reports nothing
  // rather than throwing inside the probe's timer.
  if (typeof document === 'undefined') return null
  if (typeof document.elementFromPoint !== 'function') return null
  return document.elementFromPoint(x, y)
}
