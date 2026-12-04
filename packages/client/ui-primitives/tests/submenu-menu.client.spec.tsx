// @vitest-environment jsdom
/**
 * `SubmenuMenu`: the contract the fork's menu owners depend on, plus the three
 * defenses the fork adds over upstream `Menu`'s nested card.
 *
 * jsdom has no layout, so the geometry that placement and the pointer sweep
 * read is stubbed per element. What is asserted is the wiring: a diagonal
 * transit leaving the 40px row box must not drop the flyout, the card must land
 * where `placeSubmenu` puts it, and a click inside the card must not read as an
 * outside click.
 */
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { POINTER_GRACE_MS } from '../src/client/pointer-grace.ts'
import { SubmenuMenu, MENU_FLYOUT_WIDTH } from '../src/client/index.ts'
import type { MenuEntry } from '../src/client/index.ts'

/** The viewport the browser measurement used; jsdom installs 1024x768. */
const VIEWPORT = { width: 1418, height: 802 }
const MEASURED_FLYOUT = { left: 244, top: 216, right: 407, bottom: 584 }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  setViewport(1024, 768)
})

/** jsdom reports `innerWidth`/`innerHeight` from these own properties. */
function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true })
}

/** Stub an element's viewport rect, which jsdom reports as all zeros. */
function stubRect(element: Element, rect: { left: number; top: number; right: number; bottom: number }): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    ...rect,
    width: rect.right - rect.left,
    height: rect.bottom - rect.top,
    x: rect.left,
    y: rect.top,
    toJSON: () => ({}),
  })
}

/** Stub an element's laid-out box, which jsdom reports as zero offsets. */
function stubSize(element: Element, width: number, height: number): void {
  Object.defineProperty(element, 'offsetWidth', { value: width, configurable: true })
  Object.defineProperty(element, 'offsetHeight', { value: height, configurable: true })
}

/** The compile fixture: one row with a two-item submenu, one leaf row. */
const ITEMS: readonly MenuEntry[] = [
  {
    id: 'compile',
    label: 'Compile',
    submenu: [
      { id: 'build-h5', label: 'H5' },
      { id: 'build-pc', label: 'PC' },
    ],
  },
  { id: 'rename', label: 'Rename' },
]

interface Handles {
  readonly onSelect: ReturnType<typeof vi.fn>
  readonly onClose: ReturnType<typeof vi.fn>
  readonly parentRow: HTMLElement
  readonly parentButton: HTMLElement
  readonly leafButton: HTMLElement
}

/**
 * Mount the menu open and resolve the row handles.
 * @param options - item override and a handler on the wrapping element.
 * @returns the spies and the row/button elements.
 */
function mount(options?: {
  items?: readonly MenuEntry[]
  anchor?: ReactNode
  enclosing?: () => void
}): Handles {
  const onSelect = vi.fn()
  const onClose = vi.fn()
  render(
    <div onClick={options?.enclosing}>
      <SubmenuMenu
        open
        anchor={options?.anchor ?? <span>trigger</span>}
        items={options?.items ?? ITEMS}
        onSelect={onSelect}
        onClose={onClose}
      />
    </div>)
  const parentButton = screen.getByRole('menuitem', { name: 'Compile' })
  const leafButton = screen.getByRole('menuitem', { name: 'Rename' })
  return { onSelect, onClose, parentRow: parentButton.parentElement as HTMLElement, parentButton, leafButton }
}

/** Open the flyout by hovering its row and return the portaled card. */
function openFlyout(handles: Handles): HTMLElement {
  fireEvent.mouseEnter(handles.parentRow)
  // The list renders in place, the card is portaled to the body after it.
  return screen.getAllByRole('menu')[1]
}

/** Give the card a real measured box and replay the placement, as a scroll would. */
function measureFlyout(
  flyout: HTMLElement,
  rect: { left: number; top: number; right: number; bottom: number },
  width: number,
  height: number,
): void {
  stubRect(flyout, rect)
  stubSize(flyout, width, height)
  fireEvent.scroll(window)
}

describe('SubmenuMenu rows', () => {
  it('applies a caller-supplied class to the list card', () => {
    render(
      <SubmenuMenu
        open
        anchor={<span>trigger</span>}
        items={ITEMS}
        listClassName="settings-menu-panel"
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    )
    expect(screen.getByRole('menu').classList.contains('settings-menu-panel')).toBe(true)
  })

  it('marks a row that opens a flyout with a chevron and aria-haspopup, leaving leaf rows unmarked', () => {
    const { parentButton, leafButton } = mount()
    expect(parentButton.getAttribute('aria-haspopup')).toBe('menu')
    expect(parentButton.getAttribute('aria-expanded')).toBe('false')
    // The fixture row carries no icon, so its only glyph is the indicator.
    expect(parentButton.querySelectorAll('svg')).toHaveLength(1)
    expect(parentButton.querySelector('svg')?.getAttribute('class')).toMatch(/chevron/)
    expect(leafButton.querySelectorAll('svg')).toHaveLength(0)
    expect(leafButton.getAttribute('aria-haspopup')).toBeNull()
  })

  it('opens the flyout on hover, marks the row expanded, and selects a nested row without selecting the parent', () => {
    const { onSelect, parentButton, parentRow } = mount()
    fireEvent.click(parentButton)
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.mouseEnter(parentRow)
    expect(parentButton.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('menuitem', { name: 'H5' }))
    expect(onSelect).toHaveBeenCalledWith('build-h5')
    expect(onSelect).not.toHaveBeenCalledWith('compile')
  })

  it('caps the list height even when it holds submenu rows', () => {
    mount()
    // Upstream has to drop the cap for these menus because its in-place nested
    // card would be cropped; a portaled card has no such constraint.
    expect(screen.getByRole('menu').className).toMatch(/scrollable/)
  })

  it('renders both cards through the shared menu material', () => {
    const handles = mount()
    stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
    const flyout = openFlyout(handles)
    // `data-menu-material` marks `MenuSurface`, which owns the translucent fill
    // and its backdrop filter. A feature-owned fill here loses the filter and
    // leaves the page text behind the card readable through it.
    const list = handles.parentRow.closest('[role="menu"]')
    expect(list?.getAttribute('data-menu-material')).toBe('translucent')
    expect(flyout.getAttribute('data-menu-material')).toBe('translucent')
  })
})

describe('SubmenuMenu reachability', () => {
  it('survives a transit that leaves the row box and reaches the card inside the grace', () => {
    vi.useFakeTimers()
    try {
      setViewport(VIEWPORT.width, VIEWPORT.height)
      const handles = mount()
      stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
      const flyout = openFlyout(handles)
      measureFlyout(flyout, MEASURED_FLYOUT, 163, 368)
      expect(flyout.style.left).toBe('244px')
      expect(flyout.style.top).toBe('216px')

      // The transit that killed upstream's card in ~25ms: the pointer leaves
      // the row box (3px above it) and is still short of the card, so it is
      // inside neither element and the row's leave fires.
      fireEvent.mouseLeave(handles.parentRow)
      fireEvent.pointerMove(document, { clientX: 240, clientY: 213 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS - 40) })
      expect(screen.getAllByRole('menu')).toHaveLength(2)

      // Arriving at the card within the grace keeps it.
      fireEvent.pointerMove(document, { clientX: 300, clientY: 250 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS * 4) })
      expect(screen.getAllByRole('menu')).toHaveLength(2)
      expect(screen.getByRole('menuitem', { name: 'H5' })).toBeDefined()

      // Leaving the region for good still closes the card, and only the card.
      fireEvent.pointerMove(document, { clientX: 900, clientY: 700 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS + 1) })
      expect(screen.getAllByRole('menu')).toHaveLength(1)
      expect(screen.getByRole('menuitem', { name: 'Compile' })).toBeDefined()
      expect(handles.parentButton.getAttribute('aria-expanded')).toBe('false')
    } finally {
      vi.useRealTimers()
    }
  })

  it('treats the corridor between row and card as inside, so a crossing never arms a close', () => {
    vi.useFakeTimers()
    try {
      setViewport(VIEWPORT.width, VIEWPORT.height)
      const handles = mount()
      stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
      const flyout = openFlyout(handles)
      measureFlyout(flyout, MEASURED_FLYOUT, 163, 368)

      // Inside the 10px gap, level with the card, having already left the row.
      fireEvent.pointerMove(document, { clientX: 240, clientY: 400 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS * 4) })
      expect(screen.getAllByRole('menu')).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-checks the geometry when a pending close fires', () => {
    vi.useFakeTimers()
    try {
      setViewport(VIEWPORT.width, VIEWPORT.height)
      const handles = mount()
      stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
      const flyout = openFlyout(handles)
      measureFlyout(flyout, MEASURED_FLYOUT, 163, 368)

      // The pointer is last seen on the row, then a leave arms the close. A
      // real browser can deliver that pair while the card is still under the
      // pointer, and closing then would shut a card the pointer never left.
      fireEvent.pointerMove(document, { clientX: 100, clientY: 236 })
      fireEvent.mouseLeave(handles.parentRow)
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS * 4) })
      expect(screen.getAllByRole('menu')).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('closes the card on a leave that is not followed by a return', () => {
    vi.useFakeTimers()
    try {
      setViewport(VIEWPORT.width, VIEWPORT.height)
      const handles = mount()
      stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
      const flyout = openFlyout(handles)
      measureFlyout(flyout, MEASURED_FLYOUT, 163, 368)
      fireEvent.pointerMove(document, { clientX: 900, clientY: 700 })
      fireEvent.mouseLeave(handles.parentRow)
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS + 1) })
      expect(screen.getAllByRole('menu')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('SubmenuMenu blocks', () => {
  it('renders a block in data order without making it a selectable row', () => {
    const onSelect = vi.fn()
    render(
      <SubmenuMenu
        open
        anchor={<span>trigger</span>}
        items={[
          { type: 'label', id: 'account', text: 'Super Administrator' },
          { type: 'block', id: 'usage-card', node: <button type="button">今日消耗 ¥47.6</button> },
          { id: 'settings', label: '设置' },
        ]}
        onSelect={onSelect}
        onClose={() => {}}
      />,
    )
    const label = screen.getByText('Super Administrator')
    const card = screen.getByRole('button', { name: '今日消耗 ¥47.6' })
    const settingsRow = screen.getByRole('menuitem', { name: '设置' })
    // Data order is DOM order: below the heading, above the first command row.
    expect(label.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(card.compareDocumentPosition(settingsRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // A block carries content, not a command: no menuitem wrapper, no selection.
    expect(card.closest('[role="menuitem"]')).toBeNull()
    fireEvent.click(card)
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('SubmenuMenu placement', () => {  it('flips the card to the row\'s left when the right side has no room, and mirrors the chevron', () => {
  setViewport(VIEWPORT.width, VIEWPORT.height)
  const handles = mount()
  // Measured upstream: this row opened a card at 1412..1575 in a 1418px
  // viewport, i.e. 157px past the right edge.
  stubRect(handles.parentRow, { left: 1192, top: 216, right: 1402, bottom: 256 })
  const flyout = openFlyout(handles)
  measureFlyout(flyout, { left: 1019, top: 216, right: 1182, bottom: 584 }, 163, 368)
  expect(flyout.style.left).toBe('1019px')
  expect(flyout.style.left).not.toBe('1412px')
  expect(flyout.style.top).toBe('216px')
  expect(handles.parentButton.querySelector('svg')?.getAttribute('class')).toMatch(/chevronMirrored/)
})

it('caps a card taller than the viewport and keeps it inside the top margin', () => {
  setViewport(VIEWPORT.width, VIEWPORT.height)
  const handles = mount()
  stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
  const flyout = openFlyout(handles)
  measureFlyout(flyout, { left: 244, top: 12, right: 407, bottom: 790 }, 163, 1000)
  expect(flyout.style.maxHeight).toBe('778px')
  expect(flyout.style.top).toBe('12px')
})

it('portals the card to the body, outside the list card', () => {
  const handles = mount()
  stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
  const flyout = openFlyout(handles)
  const list = screen.getAllByRole('menu')[0]
  expect(flyout.parentElement).toBe(document.body)
  expect(list.contains(flyout)).toBe(false)
})
})

describe('SubmenuMenu dismissal', () => {
  it('does not treat a click inside the card as an outside click', () => {
    const handles = mount()
    stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
    openFlyout(handles)
    fireEvent.pointerDown(screen.getByRole('menuitem', { name: 'H5' }))
    expect(handles.onClose).not.toHaveBeenCalled()
    fireEvent.pointerDown(document.body)
    expect(handles.onClose).toHaveBeenCalledTimes(1)
  })

  it('does not let a nested row click reach the element enclosing the anchor', () => {
    const enclosing = vi.fn()
    const handles = mount({ enclosing })
    stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
    openFlyout(handles)
    fireEvent.click(screen.getByRole('menuitem', { name: 'H5' }))
    expect(handles.onSelect).toHaveBeenCalledWith('build-h5')
    expect(enclosing).not.toHaveBeenCalled()
  })

  it('closes the card first and the list second on Escape', () => {
    const handles = mount()
    stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
    openFlyout(handles)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(handles.onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(handles.onClose).toHaveBeenCalledTimes(1)
  })
})

/** A two-level fixture: the family card holds a row that opens a third card. */
const NESTED_ITEMS: readonly MenuEntry[] = [
  {
    id: 'support',
    label: 'Support',
    submenu: [
      {
        id: 'appearance',
        label: 'Appearance',
        submenu: [{ id: 'dark', label: 'Dark' }],
      },
      { id: 'help', label: 'Help' },
    ],
  },
]

describe('SubmenuMenu viewport fit after growth', () => {
  /** Observers created while a spec runs, so a test can report a size change. */
  const observers: ResizeObserverCallback[] = []

  afterEach(() => { observers.length = 0 })

  /** A no-op observer that records its callback for the test to fire. */
  class RecordingResizeObserver implements ResizeObserver {
    constructor(readonly callback: ResizeObserverCallback) { observers.push(callback) }
    observe(): void { /* nothing to wire in jsdom */ }
    unobserve(): void { /* nothing to wire in jsdom */ }
    disconnect(): void { /* nothing to wire in jsdom */ }
  }

  it('re-clamps the primary card when its content grows after it opens', () => {
    vi.stubGlobal('ResizeObserver', RecordingResizeObserver)
    try {
      // A bottom-pinned trigger: a card placed from its top edge in a viewport
      // this tall cannot fit, and a card that grew after placement would push
      // its last row past the bottom edge.
      setViewport(800, 400)
      render(
        <SubmenuMenu
          open
          portal
          side="right"
          anchor={
            <span>
              trigger
            </span>
          }
          items={[{ id: 'settings', label: '设置' }, { id: 'help', label: '帮助' }]}
          onSelect={() => undefined}
          onClose={() => undefined}
        />,
      )
      const list = screen.getByRole('menu')
      // Short at first, so it is placed from the anchor's top edge.
      stubSize(list, 200, 100)
      const place = observers.at(-1)
      expect(place).toBeDefined()
      act(() => { place!([], {} as ResizeObserver) })
      expect(list.style.top).toBe('12px')

      // The account block arrives and the card no longer fits below the edge.
      stubSize(list, 200, 380)
      act(() => { place!([], {} as ResizeObserver) })
      // Placed at 12 with a 380px body, the card ends at 392 inside the 400px
      // viewport minus the 12px margin — i.e. it moved up instead of hanging out.
      expect(Number.parseFloat(list.style.top)).toBeLessThanOrEqual(400 - 380 - 12)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('re-places an opened card when its rows grow', () => {
    vi.stubGlobal('ResizeObserver', RecordingResizeObserver)
    try {
      setViewport(VIEWPORT.width, VIEWPORT.height)
      const handles = mount({ items: ITEMS })
      stubRect(handles.parentRow, { left: 24, top: 216, right: 234, bottom: 256 })
      const flyout = openFlyout(handles)
      measureFlyout(flyout, { left: 244, top: 12, right: 407, bottom: 300 }, 163, 100)
      const cardPlace = observers.at(-1)
      expect(cardPlace).toBeDefined()
      // Rows arrive and the card is now taller than the space below its row.
      stubSize(flyout, 163, 900)
      act(() => { cardPlace!([], {} as ResizeObserver) })
      // A card that no longer fits is capped to the viewport less both margins.
      expect(flyout.style.maxHeight).toBe(`${VIEWPORT.height - 24}px`)
      expect(flyout.style.top).toBe('12px')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('SubmenuMenu submenu width', () => {
  it('applies the caller width to every card it opens and leaves the primary card to its own stylesheet', () => {
    render(
      <SubmenuMenu
        open
        portal
        side="right"
        anchor={<span>trigger</span>}
        items={NESTED_ITEMS}
        onSelect={() => undefined}
        onClose={() => undefined}
        submenuWidth={MENU_FLYOUT_WIDTH}
      />,
    )
    // The primary card keeps whatever its owner sized it to.
    expect(screen.getByRole('menu').style.width).toBe('')
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Support' }).parentElement as HTMLElement)
    const secondLevel = screen.getAllByRole('menu')[1]
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Appearance' }).parentElement as HTMLElement)
    // Every card repeats the width on its own style: a portaled card cannot
    // inherit it from the menu wrapper, so each one has to carry it.
    for (const menu of [secondLevel, screen.getAllByRole('menu')[2]]) {
      expect(menu.style.width).toBe(`${MENU_FLYOUT_WIDTH}px`)
    }
  })

  it('leaves opened cards content-sized when the caller fixes no width', () => {
    render(
      <SubmenuMenu
        open
        anchor={<span>trigger</span>}
        items={NESTED_ITEMS}
        onSelect={() => undefined}
        onClose={() => undefined}
      />,
    )
    expect(screen.getByRole('menu').style.width).toBe('')
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Support' }).parentElement as HTMLElement)
    expect(screen.getAllByRole('menu')[1].style.width).toBe('')
  })
})

describe('SubmenuMenu nesting', () => {
  it('opens a third level from a row inside a card, marking both levels as expanded', () => {
    const onSelect = vi.fn()
    render(
      <SubmenuMenu
        open
        anchor={<span>trigger</span>}
        items={NESTED_ITEMS}
        onSelect={onSelect}
        onClose={() => undefined}
      />,
    )
    const family = screen.getByRole('menuitem', { name: 'Support' })
    fireEvent.mouseEnter(family.parentElement as HTMLElement)
    expect(family.getAttribute('aria-expanded')).toBe('true')
    // Each level states up front that it opens one, like the root row does.
    const appearance = screen.getByRole('menuitem', { name: 'Appearance' })
    expect(appearance.getAttribute('aria-haspopup')).toBe('menu')
    expect(appearance.getAttribute('aria-expanded')).toBe('false')
    fireEvent.mouseEnter(appearance.parentElement as HTMLElement)
    expect(appearance.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('menu')).toHaveLength(3)
    // A leaf at the deepest level reports its own id, never its ancestors'.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Dark' }))
    expect(onSelect).toHaveBeenCalledWith('dark')
    expect(onSelect).not.toHaveBeenCalledWith('appearance')
  })

  it('does not treat a click inside a third-level card as an outside click', () => {
    const onClose = vi.fn()
    render(
      <SubmenuMenu
        open
        anchor={<span>trigger</span>}
        items={NESTED_ITEMS}
        onSelect={() => undefined}
        onClose={onClose}
      />,
    )
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Support' }).parentElement as HTMLElement)
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Appearance' }).parentElement as HTMLElement)
    fireEvent.pointerDown(screen.getByRole('menuitem', { name: 'Dark' }))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps the inner card while the pointer crosses back over the row that opened it', () => {
    vi.useFakeTimers()
    try {
      render(
        <SubmenuMenu
          open
          anchor={<span>trigger</span>}
          items={NESTED_ITEMS}
          onSelect={() => undefined}
          onClose={() => undefined}
        />,
      )
      const familyRow = screen.getByRole('menuitem', { name: 'Support' }).parentElement as HTMLElement
      fireEvent.mouseEnter(familyRow)
      const appearanceRow = screen.getByRole('menuitem', { name: 'Appearance' }).parentElement as HTMLElement
      fireEvent.mouseEnter(appearanceRow)
      const inner = screen.getAllByRole('menu')[2]
      // jsdom lays nothing out, so the geometry is stubbed: the third level
      // sits to the right of its row, the second level wraps it.
      stubRect(familyRow, { left: 24, top: 216, right: 234, bottom: 256 })
      stubRect(appearanceRow, { left: 244, top: 216, right: 444, bottom: 256 })
      stubRect(screen.getAllByRole('menu')[1], { left: 244, top: 212, right: 450, bottom: 400 })
      stubRect(inner, { left: 454, top: 216, right: 654, bottom: 300 })

      // Back over the row that opened the third level, which sits inside the
      // second card, and outside the third level's own card.
      fireEvent.pointerMove(document, { clientX: 300, clientY: 236 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS * 4) })
      expect(screen.getAllByRole('menu')).toHaveLength(3)

      // Leaving the region for good still closes, innermost card first.
      fireEvent.pointerMove(document, { clientX: 900, clientY: 700 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS * 4) })
      expect(screen.getAllByRole('menu').length).toBeLessThan(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the whole chain open while the pointer sits inside a deeper card', () => {
    vi.useFakeTimers()
    try {
      render(
        <SubmenuMenu
          open
          anchor={<span>trigger</span>}
          items={NESTED_ITEMS}
          onSelect={() => undefined}
          onClose={() => undefined}
        />,
      )
      const familyRow = screen.getByRole('menuitem', { name: 'Support' }).parentElement as HTMLElement
      fireEvent.mouseEnter(familyRow)
      const appearanceRow = screen.getByRole('menuitem', { name: 'Appearance' }).parentElement as HTMLElement
      fireEvent.mouseEnter(appearanceRow)
      const [list, secondLevel, thirdLevel] = screen.getAllByRole('menu')
      // The three cards are separate portals side by side, as a real browser
      // lays them out: nothing here is inside anything else in the DOM.
      expect(secondLevel.contains(thirdLevel)).toBe(false)
      stubRect(familyRow, { left: 24, top: 216, right: 234, bottom: 256 })
      stubRect(list, { left: 54, top: 200, right: 288, bottom: 600 })
      stubRect(appearanceRow, { left: 244, top: 216, right: 444, bottom: 256 })
      stubRect(secondLevel, { left: 294, top: 212, right: 490, bottom: 400 })
      stubRect(thirdLevel, { left: 496, top: 216, right: 692, bottom: 300 })

      // Straight into the third card: inside neither the second card nor the
      // row that opened it, so the second level must count its own chain.
      fireEvent.pointerMove(document, { clientX: 560, clientY: 250 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS * 4) })
      expect(screen.getAllByRole('menu')).toHaveLength(3)

      // The bridge between the second and third cards still counts as inside.
      fireEvent.pointerMove(document, { clientX: 493, clientY: 250 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS * 4) })
      expect(screen.getAllByRole('menu')).toHaveLength(3)

      // Leaving every card and row still closes the chain.
      fireEvent.pointerMove(document, { clientX: 900, clientY: 700 })
      act(() => { vi.advanceTimersByTime(POINTER_GRACE_MS * 4) })
      expect(screen.getAllByRole('menu').length).toBeLessThan(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('peels the levels one Escape at a time, innermost card first', () => {
    const onClose = vi.fn()
    render(
      <SubmenuMenu
        open
        anchor={<span>trigger</span>}
        items={NESTED_ITEMS}
        onSelect={() => undefined}
        onClose={onClose}
      />,
    )
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Support' }).parentElement as HTMLElement)
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Appearance' }).parentElement as HTMLElement)
    expect(screen.getAllByRole('menu')).toHaveLength(3)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getAllByRole('menu')).toHaveLength(2)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
