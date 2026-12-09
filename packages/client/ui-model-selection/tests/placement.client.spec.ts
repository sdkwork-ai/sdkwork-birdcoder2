/**
 * Pick placement geometry: the price-group pick docks beside the detail panel,
 * and when the window has no room there it goes below or above the panel —
 * never across the model list, and never at a viewport corner.
 */
import { expect, it } from 'vitest'
import { placePick } from '../src/client/placement.ts'

const panel = { left: 300, top: 100, right: 600, bottom: 300 }
const viewport = { width: 1400, height: 800 }

it('docks after the panel, top-aligned with it', () => {
  expect(placePick(panel, { width: 300, height: 120 }, viewport))
    .toEqual({ left: 604, top: 100, maxHeight: undefined })
})

it('goes below the panel when the window has no room after it', () => {
  // The panel's trailing edge reaches the window's end, so the pick drops under
  // it, aligned with the panel's leading edge.
  const placement = placePick(panel, { width: 300, height: 120 }, { width: 640, height: 800 })
  expect(placement).toEqual({ left: 300, top: 304, maxHeight: undefined })
})

it('goes above the panel when there is no room below it either', () => {
  const low = { left: 300, top: 700, right: 600, bottom: 780 }
  const placement = placePick(low, { width: 300, height: 120 }, { width: 640, height: 800 })
  expect(placement).toEqual({ left: 300, top: 700 - 4 - 120, maxHeight: undefined })
})

it('caps a pick taller than the room below it instead of using the far side', () => {
  const tall = { left: 300, top: 200, right: 600, bottom: 260 }
  const placement = placePick(tall, { width: 300, height: 700 }, { width: 640, height: 600 })
  // Room below is 600 - 8 - 260 - 4 = 328 and above is 188, so it stays below
  // and scrolls internally.
  expect(placement).toEqual({ left: 300, top: 264, maxHeight: 328 })
})

it('caps a pick taller than the room above it when that side has more room', () => {
  const low = { left: 300, top: 600, right: 600, bottom: 780 }
  const placement = placePick(low, { width: 300, height: 700 }, { width: 640, height: 800 })
  // Room below is 8 and above is 588: the pick goes above, capped to the room
  // it has there rather than running off the window's top.
  expect(placement).toEqual({ left: 300, top: 8, maxHeight: 588 })
})

it('never moves to the panel\'s leading side, where the model list is', () => {
  const placement = placePick(panel, { width: 300, height: 120 }, { width: 640, height: 800 })
  expect(placement.left).toBeGreaterThanOrEqual(panel.left)
})

it('keeps the pick inside the viewport margins with no room on any side', () => {
  const placement = placePick({ left: 0, top: 0, right: 500, bottom: 780 }, { width: 2000, height: 2000 }, { width: 1024, height: 700 })
  expect(placement.left).toBe(8)
  expect(placement.top).toBe(8)
  // Taller than the window: capped to the viewport minus both margins so the
  // pick scrolls internally instead of running off screen.
  expect(placement.maxHeight).toBe(684)
})

it('caps a pick beside the panel to the window height', () => {
  expect(placePick(panel, { width: 300, height: 120 }, viewport).maxHeight).toBeUndefined()
  // A pick too tall for the window scrolls inside the height the window allows.
  expect(placePick(panel, { width: 300, height: 900 }, { width: 1400, height: 600 }).maxHeight).toBe(584)
})

it('pulls a pick up off the viewport end when the panel sits low', () => {
  // The panel's top leaves no room for the pick below it, so the pick's own
  // top is raised to keep its bottom inside the margin.
  expect(placePick({ left: 300, top: 700, right: 600, bottom: 780 }, { width: 300, height: 120 }, viewport).top)
    .toBe(800 - 8 - 120)
})
