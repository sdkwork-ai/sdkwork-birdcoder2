/**
 * Pure placement for the price-group pick: given the detail panel's and the
 * pick's measured boxes and the viewport, resolve where the pick goes.
 *
 * The pick docks beside the panel on the model card's side, so it never covers
 * the panel's own content. When that side has no room — the card spans most of a
 * narrow window — it flips to the other side, and when neither fits it takes the
 * larger slice of the viewport, keeping its near edge on the panel and letting
 * the far edge clamp inside the viewport. It is always top-aligned with the
 * panel and clamped to the viewport's block range, so it can never land at a
 * corner or outside the window.
 * @module @deepseek-ai/dsh-client-ui-model-selection/placement
 */

/** A box in viewport coordinates: the fields this module reads. */
export interface PickBox {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** A box's edge lengths. */
export interface PickSize {
  readonly width: number
  readonly height: number
}

/** The viewport the pick must stay inside. */
export interface PickViewport {
  readonly width: number
  readonly height: number
}

/** Resolved fixed-position geometry for the pick. */
export interface PickPlacement {
  /** Viewport-relative left edge. */
  readonly left: number
  /** Viewport-relative top edge. */
  readonly top: number
  /** Height cap to apply, or undefined when the natural height fits. */
  readonly maxHeight: number | undefined
}

/** Distances kept between the pick and the panel and between the pick and the viewport. */
export interface PickPlacementOptions {
  /** Gap between the panel and the pick, on whichever side it took. */
  readonly gap?: number
  /** Margin kept against each viewport edge. */
  readonly margin?: number
}

/**
 * The side of the panel the pick should take. The panel is drawn between the
 * model card and the pick, so the pick belongs on the panel's inline-end side
 * while the window has room for it there; otherwise it falls back to the side
 * with more room, which for a narrow window is the card's side.
 * @param panel - the panel's viewport box.
 * @param width - the pick's laid-out width.
 * @param viewport - the viewport size.
 * @param options - gap and margin overrides.
 * @returns the resolved geometry, top-aligned with the panel.
 */
export function placePick(
  panel: PickBox,
  size: PickSize,
  viewport: PickViewport,
  options?: PickPlacementOptions,
): PickPlacement {
  const gap = options?.gap ?? 4
  const margin = options?.margin ?? 8
  const roomAfter = viewport.width - margin - panel.right - gap
  const roomBefore = panel.left - gap - margin
  const after = roomAfter >= size.width
  const side = after || roomAfter >= roomBefore ? 'after' : 'before'
  const left = side === 'after' ? panel.right + gap : panel.left - gap - size.width
  const usableHeight = Math.max(0, viewport.height - 2 * margin)
  const maxHeight = size.height > usableHeight ? usableHeight : undefined
  const height = maxHeight ?? size.height
  return {
    left: Math.min(Math.max(left, margin), Math.max(margin, viewport.width - margin - size.width)),
    top: Math.min(Math.max(panel.top, margin), Math.max(margin, viewport.height - margin - height)),
    maxHeight,
  }
}
