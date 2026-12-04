// @vitest-environment jsdom
/**
 * Column-overlay probe spec: the page decides whether something is painted over
 * the column the native view occupies. The decision is geometric, so these tests
 * drive the hit test directly and pin the cases the Bot page depends on.
 */
import { describe, expect, it } from 'vitest'
import { COLUMN_SAMPLES, overlayCoversColumn } from '../src/client/overlay-probe.ts'

/**
 * Build a column element with a real box (jsdom lays nothing out).
 * @param width - column width; zero exercises the empty-box case.
 * @param height - column height.
 * @returns the element.
 */
function column(width = 1200, height = 700): HTMLElement {
  const element = document.createElement('div')
  const box = { left: 56, top: 40, width, height }
  element.getBoundingClientRect = () => ({
    ...box,
    x: box.left,
    y: box.top,
    right: box.left + width,
    bottom: box.top + height,
    toJSON: () => box,
  })
  return element
}

describe('overlayCoversColumn', () => {
  it('reports the column as free while every sampled point stays inside it', () => {
    const host = column()
    expect(overlayCoversColumn(host, () => host)).toBe(false)
  })

  it('reports the column as free when its own placeholder is on top', () => {
    const host = column()
    const frame = document.createElement('img')
    host.appendChild(frame)
    expect(overlayCoversColumn(host, () => frame)).toBe(false)
  })

  it('reports coverage when a surface wins hit testing anywhere in the column', () => {
    const host = column()
    const overlay = document.createElement('div')
    let calls = 0
    // One edge point is enough: the rail's tooltips and the mobile card both come
    // in from the start edge and cover only a sliver of the column.
    expect(overlayCoversColumn(host, () => {
      calls += 1
      return calls === 1 ? overlay : host
    })).toBe(true)
  })

  it('ignores points the document does not answer for', () => {
    expect(overlayCoversColumn(column(), () => null)).toBe(false)
  })

  it('reports nothing for an unlaid-out or absent column', () => {
    expect(overlayCoversColumn(column(0, 0), () => document.body)).toBe(false)
    expect(overlayCoversColumn(null, () => document.body)).toBe(false)
  })

  it('samples the column densely enough to catch a start-edge sliver', () => {
    // A 66px surface at the start edge of a 1200px column is 5.5% wide; the
    // samples closest to that edge must land inside it.
    const covered = COLUMN_SAMPLES.filter(([fx]) => fx <= 0.055)
    expect(covered.length).toBeGreaterThan(0)
  })
})
