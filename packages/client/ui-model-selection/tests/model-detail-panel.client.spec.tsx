// @vitest-environment jsdom
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { OwnerOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate, responsiveHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { ModelDirectoryState } from '../src/client/directory.ts'
import { ModelSelect } from '../src/client/ModelSelect.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

/**
 * How far the model list has scrolled, in pixels. The detail panel is docked to
 * the hovered row, so scrolling the list moves the panel — and the pick measured
 * against it.
 */
let listScroll = 0

// jsdom implements no layout, so the list's scroll-into-view needs a stub.
beforeEach(() => {
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: vi.fn() })
  // jsdom reports every box at the origin, which would put the pointer wherever
  // it moves inside the quick pick's region. Boxes are laid out explicitly
  // instead: the detail panel and its docked pick sit side by side, and the
  // viewport coordinates a test moves the pointer to are relative to the panel.
  // The stubs are plain records, the way a laid-out box reaches the picker.
  const box = (left: number, top: number, right: number, bottom: number): DOMRect => {
    const rect = { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top }
    return { ...rect, toJSON: () => rect }
  }
  const boxes = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect')
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value(this: Element): DOMRect {
      const panel = this.closest<HTMLElement>('[data-model-detail-panel]')
      if (panel === null) return box(0, 0, 0, 0)
      const top = 100 - listScroll
      return this === panel ? box(300, top, 600, top + 200) : box(604, top, 904, top + 120)
    },
  })
  onTestFinished(() => {
    listScroll = 0
    if (descriptor === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    else Object.defineProperty(Element.prototype, 'scrollIntoView', descriptor)
    if (boxes === undefined) Reflect.deleteProperty(Element.prototype, 'getBoundingClientRect')
    else Object.defineProperty(Element.prototype, 'getBoundingClientRect', boxes)
  })
})

const t = makeTranslate(en)

function directory(): ReturnType<typeof createSnapshotStore<ModelDirectoryState>> {
  return createSnapshotStore<ModelDirectoryState>({
    current: { provider: 'relay', model: 'alpha' },
    routable: true,
    groups: [{
      id: 'relay',
      name: 'BirdCoder',
      models: [
        { id: 'alpha', name: 'Alpha', description: 'First model' },
        { id: 'beta', name: 'Beta', description: 'Second model' },
      ],
    }],
    failures: [],
    status: 'ready',
    pending: null,
    error: null,
  })
}

/** Every contribution the picker asks for, recorded so the test can assert on its owner share. */
function setup(options: { mobile?: boolean; drill?: boolean } = {}) {
  const opened: Parameters<OwnerOf<'conversation.input.model.details'>['openPane']>[0][] = []
  const owners: OwnerOf<'conversation.input.model.details'>[] = []
  const flyouts: OwnerOf<'conversation.input.model.detail.flyout'>[] = []
  const renderSlot: ComponentProps<typeof ModelSelect>['renderSlot'] = (name, owner, slotOptions) => {
    if (name === 'conversation.input.model.details') {
      const controls = owner as object as OwnerOf<'conversation.input.model.details'>
      owners.push(controls)
      return <button
        type="button"
        role="menuitem"
        data-model-menu-pane="fixture"
        // The marker the panel watches: entering this row opens the flyout.
        data-model-flyout="fixture"
        disabled={controls.locked}
        onClick={() => {
          controls.openPane({ key: 'fixture', title: 'Fixture settings', target: { provider: controls.provider, model: controls.model } })
        }}
      >Group for {controls.model}</button>
    }
    if (name === 'conversation.input.model.detail.flyout') {
      const controls = owner as object as OwnerOf<'conversation.input.model.detail.flyout'>
      flyouts.push(controls)
      expect(slotOptions?.entryKey).toBe('fixture')
      return <button type="button" role="menuitemradio" aria-checked={false}
        onClick={() => {
          controls.openPane({ key: 'fixture', title: 'Fixture settings', target: { provider: controls.provider, model: controls.model } })
        }}>
        Flyout for {controls.model}
      </button>
    }
    if (name === 'conversation.input.model.pane') {
      const controls = owner as object as OwnerOf<'conversation.input.model.pane'>
      expect(slotOptions?.entryKey).toBe('fixture')
      return <p>Pane for {controls.target?.model ?? 'none'}</p>
    }
    return slotOptions?.fallback ?? null
  }
  render(<ModelSelect {...responsiveHooks({ mobile: options.mobile ?? false })} locked={false} available
    useProjection={(_key: string, selector?: (value: undefined) => unknown) => selector?.(undefined)}
    directory={directory()} load={vi.fn()} resolveText={text => typeof text === 'string' ? text : text.en}
    select={vi.fn()} t={t} renderSlot={renderSlot} />)
  fireEvent.click(screen.getByRole('button', { name: /^Select model/ }))
  if (options.drill ?? true) fireEvent.click(screen.getByRole('menuitem', { name: /^Model/ }))
  return { owners, opened, flyouts }
}

it('describes the hovered model beside the list, with its contributed rows', () => {
  const { owners } = setup()
  expect(document.querySelector('[data-model-detail-panel]')).toBeNull()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  const panel = screen.getByRole('group', { name: 'Beta' })
  expect(panel.textContent).toContain('Second model')
  expect(panel.textContent).toContain('BirdCoder')
  expect(panel.textContent).toContain('Model IDbeta')
  expect(within(panel).getByRole('menuitem', { name: 'Group for beta' })).toBeTruthy()
  // The contribution answers for the previewed row, not the Session's selection.
  expect(owners.at(-1)).toMatchObject({ provider: 'relay', model: 'beta', locked: false })
})

it('moves the panel, and its anchor, to the row the pointer enters next', () => {
  setup()
  const alpha = screen.getByRole('menuitemradio', { name: 'Alpha' })
  const beta = screen.getByRole('menuitemradio', { name: 'Beta' })
  fireEvent.mouseEnter(alpha, { clientX: 150, clientY: 120 })
  expect(alpha.hasAttribute('data-model-detail')).toBe(true)
  expect(screen.getByRole('group', { name: 'Alpha' }).textContent).toContain('First model')
  fireEvent.mouseEnter(beta, { clientX: 150, clientY: 140 })
  expect(alpha.hasAttribute('data-model-detail')).toBe(false)
  expect(beta.hasAttribute('data-model-detail')).toBe(true)
  expect(screen.queryByRole('group', { name: 'Alpha' })).toBeNull()
})

it('opens the entered row\'s flyout beside the panel, naming the previewed model', () => {
  const { owners } = setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  const panel = screen.getByRole('group', { name: 'Beta' })
  expect(document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')).toBeNull()
  const row = within(panel).getByRole('menuitem', { name: 'Group for beta' })
  // The row learns whether its own flyout is the open one.
  expect(owners.at(-1)?.flyout).toBe('')
  fireEvent.mouseOver(row)
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout?.textContent).toBe('Flyout for beta')
  expect(flyout?.getAttribute('aria-label')).toBe('Quick pick for Beta')
  expect(owners.at(-1)?.flyout).toBe('fixture')
})

it('gives the flyout the previewed model, its own key, and the pane controls', () => {
  const { flyouts } = setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const flyout = flyouts.at(-1)
  expect(flyout?.flyout).toBe('fixture')
  expect(flyout?.provider).toBe('relay')
  expect(flyout?.model).toBe('beta')
  // The flyout is a pane's share: it names the model it describes and can
  // drill into the full pane for the same one.
  expect(flyout?.target).toEqual({ provider: 'relay', model: 'beta' })
  expect(typeof flyout?.openPane).toBe('function')
})

it('keeps the flyout inside the panel that scopes its anchor', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const panel = screen.getByRole('group', { name: 'Beta' })
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout).not.toBeNull()
  // The pick is a child of the panel whose box it is measured against, so the
  // two are one subtree for the pointer region around them.
  expect(panel.contains(flyout)).toBe(true)
})

it('docks the flyout beside the panel, on the side that faces the model list', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout).not.toBeNull()
  // The panel sits between the model list and the pick, so the pick takes the
  // panel's trailing edge: it always has room there, where a pick placed
  // between the panel and the viewport's end runs out of it and lands on top
  // of the row that opened it (the panel's last row), covering the very list
  // being browsed. The place comes from the panel's measured box, not from a
  // CSS anchor name: an unresolved name leaves the box at the viewport's
  // corner, which is exactly what a pick must never do.
  expect(flyout?.style.left).toBe('604px')
  expect(flyout?.style.top).toBe('100px')
  // Nothing pins the box to the viewport's own edges; those would override the
  // measured place.
  expect(flyout?.style.right).toBe('')
  expect(flyout?.style.bottom).toBe('')
  // It is not left hidden waiting for a measurement that already landed.
  expect(flyout?.hasAttribute('data-pending')).toBe(false)
})

it('follows the panel when the list it hangs off scrolls', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const flyout = (): HTMLElement | null =>
    document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout()?.style.top).toBe('100px')
  // The detail panel is docked to the hovered row, so scrolling the list moves
  // the panel; the pick measured against it has to move with it, or it stays
  // behind over a row nobody pointed at.
  listScroll = 40
  act(() => { document.dispatchEvent(new Event('scroll')) })
  expect(flyout()?.style.top).toBe('60px')
  // A resize moves nothing in this laid-out fixture, but it re-measures all the
  // same: the panel may have been placed against the old window.
  act(() => { window.dispatchEvent(new Event('resize')) })
  expect(flyout()?.style.top).toBe('60px')
})

it('hides the flyout until its place has been measured', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  // No open row yet, so no pick: the panel is showing and the pick is absent.
  expect(flyout).toBeNull()
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  // A rendered pick always carries its measured place, never an unpositioned
  // box that a stylesheet would leave at the viewport's corner.
  const mounted = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(mounted).not.toBeNull()
  expect(mounted?.style.left).not.toBe('')
})

it('gives the flyout the panel\'s width, so the two read as one column', async () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const flyout = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout).not.toBeNull()
  // The row the flyout answers for spans the panel's whole width, so a box of
  // the panel's own width lines the two up edge to edge. A narrower box would
  // hang off the panel's trailing edge as a detached strip.
  const sheet = await readFile(
    resolve(process.cwd(), 'packages/client/ui-model-selection/src/client/ModelSelect.module.css'),
    'utf8',
  )
  const widthOf = (selector: string): string | undefined => {
    const start = sheet.indexOf(`${selector} {`)
    expect(start).toBeGreaterThan(-1)
    const body = sheet.slice(start, sheet.indexOf('}', start))
    return body.match(/width:\s*([^;]+);/)?.[1].trim()
  }
  expect(widthOf('.detailFlyout')).toBe(widthOf('.detail'))
})

it('gives the flyout opener the full width without forcing its display, so a contributor flex row keeps its trailing value on its line', async () => {
  // The opener's own stylesheet owns its layout: a row that puts its current
  // value and chevron at the trailing edge with flex wrapped them under its
  // label while the panel forced `display: block` here. The panel may only
  // claim the row's width; how the row lays out inside that width is the
  // contributor's.
  const sheet = await readFile(
    resolve(process.cwd(), 'packages/client/ui-model-selection/src/client/ModelSelect.module.css'),
    'utf8',
  )
  const bodies = [...sheet.matchAll(/\.detailActions \[data-model-flyout\] \{([^}]*)\}/g)]
    .map(match => match[1])
  expect(bodies.length).toBeGreaterThan(0)
  const joined = bodies.join('\n')
  expect(joined).toContain('width: 100%')
  expect(joined).not.toContain('display: block')
})

it('keeps the flyout open while the pointer moves inside it', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const opened = document.querySelector<HTMLElement>('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(opened).not.toBeNull()
  const row = screen.getByRole('menuitem', { name: 'Group for beta' })
  const option = screen.getByRole('menuitemradio', { name: 'Flyout for beta' })
  const flyout = (): Element | null => document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')
  // Crossing into the flyout leaves the row, but the pointer is still inside
  // the flyout's own marker.
  fireEvent.mouseOut(row, { relatedTarget: option })
  fireEvent.mouseOver(option)
  expect(flyout()).not.toBeNull()
  // The panel the pick was opened from stays exactly where it was.
  expect(screen.getByRole('group', { name: 'Beta' })).toBeTruthy()
})

it('drops the flyout before a press elsewhere can act on a row the pointer left', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  const flyout = (): Element | null => document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout()).not.toBeNull()
  // A press outside the pick closes it before its click lands.
  fireEvent.mouseDown(document.body)
  expect(flyout()).toBeNull()
})

it('does not close the quick pick when the pointer is on the panel', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }), { clientX: 450, clientY: 220 })
  const row = screen.getByRole('menuitem', { name: 'Group for beta' })
  fireEvent.mouseOver(row)
  const flyout = (): Element | null => document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout()).not.toBeNull()
  // The pick is docked beyond the panel, so reaching it means leaving the row
  // and crossing the model list. This leave may not close it on the spot —
  // doing so is what made the pick unreachable with a real mouse.
  fireEvent.mouseOut(row, { relatedTarget: screen.getByRole('menuitemradio', { name: 'Alpha' }), clientX: 450, clientY: 220 })
  // The pointer lands on the panel. The background region puts the pick
  // back even though the pointer is not on a marked element at all.
  fireEvent.mouseMove(document.body, { clientX: 450, clientY: 220 })
  expect(flyout()).not.toBeNull()
  expect(screen.getByRole('group', { name: 'Beta' })).toBeTruthy()
})

it('does not close the quick pick when the pointer is on the band to it', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }), { clientX: 450, clientY: 220 })
  const row = screen.getByRole('menuitem', { name: 'Group for beta' })
  fireEvent.mouseOver(row)
  const flyout = (): Element | null => document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout()).not.toBeNull()
  // The pick is docked beyond the panel, so reaching it means leaving the row
  // and crossing the model list. This leave may not close it on the spot —
  // doing so is what made the pick unreachable with a real mouse.
  fireEvent.mouseOut(row, { relatedTarget: screen.getByRole('menuitemradio', { name: 'Alpha' }), clientX: 602, clientY: 200 })
  // The pointer lands on the band joining the panel to it. The background region puts the pick
  // back even though the pointer is not on a marked element at all.
  fireEvent.mouseMove(document.body, { clientX: 602, clientY: 200 })
  expect(flyout()).not.toBeNull()
  expect(screen.getByRole('group', { name: 'Beta' })).toBeTruthy()
})

it('does not close the quick pick while the pointer stands in its region', () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }), { clientX: 450, clientY: 220 })
  const row = screen.getByRole('menuitem', { name: 'Group for beta' })
  fireEvent.mouseOver(row)
  const flyout = (): Element | null => document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')
  expect(flyout()).not.toBeNull()
  fireEvent.mouseOut(row, { relatedTarget: screen.getByRole('menuitemradio', { name: 'Alpha' }), clientX: 450, clientY: 220 })
  expect(flyout()).not.toBeNull()
  // The pointer rests on the panel. Every close the leave started runs out
  // with the pointer still inside the pick, and the pick stays.
  act(() => { vi.advanceTimersByTime(400) })
  expect(flyout()).not.toBeNull()
  expect(screen.getByRole('group', { name: 'Beta' })).toBeTruthy()
})

it('picks from the flyout for the previewed model and closes the menu', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Flyout for beta' }))
  expect(screen.getByText('Pane for beta')).toBeTruthy()
})
it('drops the flyout when the panel follows another model', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.mouseOver(screen.getByRole('menuitem', { name: 'Group for beta' }))
  expect(document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')).not.toBeNull()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Alpha' }))
  expect(document.querySelector('[data-model-flyout="fixture"]:not([role="menuitem"])')).toBeNull()
})

it('opens a pane for the previewed model, and drops the panel with it', () => {
  setup()
  fireEvent.mouseEnter(screen.getByRole('menuitemradio', { name: 'Beta' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Group for beta' }))
  expect(screen.getByText('Pane for beta')).toBeTruthy()
  expect(document.querySelector('[data-model-detail-panel]')).toBeNull()
})

it('keeps the contributed rows in the root menu where hover does not exist', () => {
  setup({ mobile: true, drill: false })
  // The trigger opened the root pane; the current model's rows sit in it.
  expect(screen.getByRole('menuitem', { name: 'Group for alpha' })).toBeTruthy()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Group for alpha' }))
  expect(screen.getByText('Pane for alpha')).toBeTruthy()
})
