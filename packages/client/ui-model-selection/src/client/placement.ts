/**
 * Pure placement for the price-group pick: given the detail panel's and the
 * pick's measured boxes and the viewport, resolve where the pick goes.
 *
 * The pick prefers the panel's trailing side, where it reads as a second column
 * beside the detail. When the window has no room there — the model card and the
 * panel already reach the window's end — it moves below the panel, and above it
 * when there is no room below either. It never moves to the panel's leading
 * side: that side is the model list the person is browsing, and a pick covering
 * it hides the rows being compared. Whichever side it takes, it keeps the
 * panel's width, stays inside the viewport's margins, and is capped in height so
 * the remaining rows stay reachable.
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

/** Clamp `value` into `[low, high]`, tolerating a `high` below `low`. */
function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high))
}

/**
 * Resolve the pick's fixed-position geometry against the panel and the window.
 *
 * Sides are tried in order: the panel's trailing side while the pick fits there,
 * then below the panel, then above it. A pick that fits none of them takes the
 * lower-or-upper side with more room and is capped to it, so its trailing rows
 * scroll instead of running off screen; a window too short for either keeps the
 * pick over the panel's own box rather than collapsing it.
 * @param panel - the panel's viewport box.
 * @param size - the pick's natural box.
 * @param viewport - the viewport size.
 * @param options - gap and margin overrides.
 * @returns the resolved geometry, aligned with the panel.
 */
export function placePick(
  panel: PickBox,
  size: PickSize,
  viewport: PickViewport,
  options?: PickPlacementOptions,
): PickPlacement {
  const gap = options?.gap ?? 4
  const margin = options?.margin ?? 8
  const left = clamp(panel.left, margin, viewport.width - margin - size.width)
  const usable = Math.max(0, viewport.height - 2 * margin)

  // Beside the panel: the same column as the detail, aligned with its top.
  const roomAfter = viewport.width - margin - panel.right - gap
  if (roomAfter >= size.width) {
    const height = Math.min(size.height, usable)
    return {
      left: panel.right + gap,
      top: clamp(panel.top, margin, viewport.height - margin - height),
      maxHeight: height < size.height ? usable : undefined,
    }
  }

  // Below or above the panel, never across the model list.
  const roomBelow = viewport.height - margin - panel.bottom - gap
  const roomAbove = panel.top - gap - margin
  if (roomBelow >= size.height || roomAbove >= size.height) {
    const below = roomBelow >= size.height
    return {
      left,
      top: below ? panel.bottom + gap : panel.top - gap - size.height,
      maxHeight: undefined,
    }
  }
  const room = Math.max(roomBelow, roomAbove, 0)
  if (room === 0) {
    // No room on any side of the panel: hold the viewport instead, so the
    // pick keeps the panel's width and scrolls internally.
    return { left, top: clamp(panel.top, margin, viewport.height - margin - usable), maxHeight: usable }
  }
  const below = roomBelow >= roomAbove
  const height = Math.min(size.height, room)
  return {
    left,
    top: below ? panel.bottom + gap : panel.top - gap - height,
    maxHeight: height,
  }
}
