/**
 * Anchored dropdown menu whose nested flyouts are actually reachable.
 *
 * Why this sits next to upstream's `Menu` instead of fixing it. `Menu`'s
 * nested card closes on the row's `mouseleave` with no grace, and is placed by
 * plain CSS (`bottom: -4px; left: calc(100% + 10px)`) that never consults the
 * viewport. Driven with real mouse input on a 1418x802 viewport, a 9-row build
 * flyout measured as two independent defects:
 *
 * - the flyout disappeared ~25ms into a diagonal approach — pointer at
 *   `(1325, 213)` against a row box of `y 216..256`, i.e. 3px of vertical
 *   overshoot cleared the open row outright — so at speed the second level was
 *   effectively unreachable;
 * - the card is bottom-aligned to the list, so a row at `top: 216` opened a
 *   368px card at `top: -108` (108px above the viewport), and a row at
 *   `right: 1402` opened one at `right: 1575` (157px past the right edge).
 *
 * `Menu.tsx` is upstream-owned: its own spec pins the instant-close behavior
 * (`fireEvent.mouseLeave(wrap)` -> submenu gone), and fork fixes parked in it
 * are reverted by the next upstream merge — the same reasoning that put
 * `RailTooltip` next to `Tooltip` and `BirdLogo` next to `FishLogo`. So this is
 * a fork-owned file that keeps `Menu`'s props and DOM roles and adds the three
 * things upstream does not have:
 *
 * 1. a chevron on every row that opens a flyout, mirrored when the card
 *    resolved to the opposite side;
 * 2. a 200ms pointer grace on the open row plus a document `pointermove`
 *    geometry sweep, so row, corridor and card count as one region and a
 *    diagonal approach survives;
 * 3. a portaled, measured, viewport-clamped flyout (`placeSubmenu`) that flips
 *    left when the right side has no room.
 *
 * Levels nest: a row inside a card that declares a `submenu` opens a card of
 * its own, so a destination can sit under a family that is itself a child.
 * Every card is portaled to the body, so a card opened from a row inside a card
 * is a sibling of it in the DOM, not its descendant. Each level therefore keeps
 * a chain of the cards beneath it: the pointer stays inside a level while it is
 * over that level's row, its card, the gap between them, or any card deeper in
 * its chain and the gaps between those. Each row owns its own open state, grace,
 * and sweep, while the root keeps the document listeners: outside click closes
 * everything, and Escape peels one level at a time, innermost card first.
 *
 * It is not a general-purpose `Menu` replacement: it implements the prop
 * surface the fork's menus use (`dense` and keyboard `autoFocus` navigation
 * stay upstream-only).
 *
 * The list and every flyout render through `MenuSurface`, as upstream `Menu`
 * does: that component owns the card's material (the translucent
 * `--dsw-menu-surface-fill` plus `--dsw-menu-backdrop-filter`) and its outer
 * radius, while this module's stylesheet owns layout and elevation.
 * @module @deepseek-ai/dsh-client-ui-primitives/SubmenuMenu
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { IconCheckOutlineRegular, IconChevronRightOutlineRegular } from './icons/index.tsx'
import { MenuSurface } from './MenuSurface.tsx'
import { usePointerGrace } from './pointer-grace.ts'
import { isInsideRect, placeSubmenu, submenuCorridor } from './submenu-placement.ts'
import type { SubmenuPlacement, SubmenuRect } from './submenu-placement.ts'
import type { MenuEntry, MenuItem, MenuLabel, MenuSeparator } from './Menu.tsx'
import css from './SubmenuMenu.module.css'

/** Unplaced portal card: hidden but laid out at a fixed origin so offsetWidth/offsetHeight are real. */
const MEASURE_STYLE: CSSProperties = { visibility: 'hidden', left: 0, top: 0 }

/** Marks a nested card in the DOM: the root's outside-click test recognizes every level. */
const CARD_ATTRIBUTE = 'data-dsh-submenu-card'

/**
 * Width of every card a row opens, in pixels. A primary card lists families and
 * destinations, which are short; a card that matched the primary width would
 * spend most of its area on empty space beside three-word labels, so it stays
 * narrow and lets a long label truncate rather than pushing the chain wide.
 */
export const MENU_FLYOUT_WIDTH = 196

/**
 * A non-interactive block rendered in place among a menu's rows — the fork's
 * extension for content that is not a command: the settings menu's account
 * card sits under the account identity label and opens its own surface.
 * It renders through the list's flex column but contributes no `menuitem`, so
 * it stays out of the row walk and cannot be "selected".
 */
export interface SubmenuBlock {
  type: 'block'
  id: string
  node: ReactNode
}

/** One {@link SubmenuMenu} entry: a data row, a decoration, or a block. */
export type SubmenuEntry = MenuEntry | SubmenuBlock

function isSeparator(entry: MenuEntry): entry is MenuSeparator {
  return 'type' in entry && entry.type === 'separator'
}

function isLabel(entry: MenuEntry): entry is MenuLabel {
  return 'type' in entry && entry.type === 'label'
}

function isBlock(entry: SubmenuEntry): entry is SubmenuBlock {
  return 'type' in entry && entry.type === 'block'
}

/** Narrow a `DOMRect` to the plain numbers the placement module reads. */
function toRect(rect: DOMRect): SubmenuRect {
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
}

/** A pointer position in viewport coordinates. */
interface PointerPoint {
  readonly x: number
  readonly y: number
}

/** One card of an open chain: the element and the rect it last reported. */
interface ChainCard {
  /** The mounted card; the root chain fills this in once its card has a DOM node. */
  element: HTMLElement
  /** Cards opened beneath it, kept current by those cards. */
  readonly deeper: Set<ChainCard>
}

/**
 * The chain a row can hand its parent: the card it owns and every card opened
 * below it. Cards are portaled to the document body — a nested card is not a
 * DOM descendant of the card that opened it — so a level cannot find its
 * descendants by walking the DOM. Each level registers its own subtree with
 * its parent instead, which is what keeps a whole chain alive while the
 * pointer sits anywhere in it.
 */
interface CardChain {
  readonly card: ChainCard
}

/** Row render data shared by every level of one menu. */
interface RowContext {
  /** Row shown with the trailing check mark. */
  readonly selectedId: string | undefined
  /** Rows shown with the trailing check mark when a menu contains option groups. */
  readonly selectedIds: readonly string[] | undefined
  /** Leaf command: the owner closes whatever surface the row belongs to. */
  readonly onSelect: (id: string) => void
  /** Whether the owning surface is still showing; a row's card unmounts with it. */
  readonly open: boolean
  /** Row width the caller fixed for the whole chain, or undefined for the built-in. */
  readonly flyoutWidth: number | undefined
  /**
   * The chain this level belongs to, so rows opened inside its card can hand
   * their own cards back as descendants.
   */
  readonly chain: CardChain
}

/** Props of {@link SubmenuRow}: one row plus the card it opens. */
interface SubmenuRowProps {
  entry: MenuItem
  /** Nesting depth: 0 for the root list's rows, one more per card. */
  depth: number
  context: RowContext
  /** Reports this row's own close to its owner, so Escape can peel one level. */
  onCloserChange: (depth: number, closer: (() => void) | undefined) => void
}

/** Props of {@link MenuLevel}: the rows of one surface. */
interface MenuLevelProps {
  entries: readonly SubmenuEntry[]
  depth: number
  context: RowContext
  /** Reports an open card at `depth`, so the root can peel Escape one level at a time. */
  onCloserChange: (depth: number, closer: (() => void) | undefined) => void
}

/** Props of {@link SubmenuMenu} — a subset of upstream `Menu`'s, see the module note. */
export interface SubmenuMenuProps {
  /** Whether the list is showing (owner-controlled). */
  open: boolean
  /** The trigger element, rendered in place. */
  anchor: ReactNode
  /** Rows, separators, headings, and non-interactive blocks. A row with a `submenu` opens the flyout. */
  items: readonly SubmenuEntry[]
  /** Rows pinned below the scrolling items area, separated by a hairline. */
  footer?: readonly MenuEntry[] | undefined
  /** Row shown as selected (trailing check). */
  selectedId?: string | undefined
  /** Rows shown as selected when a menu contains independent option groups. */
  selectedIds?: readonly string[] | undefined
  /** Row click callback; a submenu parent opens its flyout instead. */
  onSelect: (id: string) => void
  /** Invoked on outside click, Escape, or a window blur that moved focus into an iframe. */
  onClose: () => void
  /** List alignment against the anchor (default `'start'`). */
  align?: 'start' | 'end'
  /** Open below/above the anchor, or to its right (portal mode only). */
  side?: 'bottom' | 'top' | 'right'
  /** Render the list into `document.body`, fixed-positioned from the anchor rect. */
  portal?: boolean
  /** Close the list once the pointer has left both trigger and list for the pointer grace. */
  closeOnPointerLeave?: boolean
  /** Portal mode only: supply the anchor rect directly instead of measuring the wrapper. */
  getAnchorRect?: () => DOMRect | null
  /** Extra class on the anchor wrapper. */
  className?: string | undefined
  /** Extra class on the anchored list card (non-portal layouts only). */
  listClassName?: string | undefined
  /**
   * Width of every card a row opens, in pixels, so all cards of one chain line
   * up as one column regardless of their labels (see
   * {@link MENU_FLYOUT_WIDTH}). Omitted leaves those cards content-sized.
   */
  submenuWidth?: number | undefined
}

/**
 * Render one row plus, while open, the card it owns.
 *
 * A row owns its own open state, its own 200ms grace, and its own pointer
 * sweep: the card is still wanted while the pointer is inside the row, inside
 * the card, or inside the corridor bridging them. A card opened below this one
 * is a separate portal, so the pointer inside it counts as inside this level
 * too: the chain a level owns travels with the card's ref.
 * @param props - see {@link SubmenuRowProps}.
 * @returns the row wrapper and its card.
 */
function SubmenuRow({ entry, depth, context, onCloserChange }: SubmenuRowProps) {
  const { flyoutWidth } = context
  const wrapRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  /** This row's own card and every card opened below it. */
  const chainRef = useRef<CardChain | null>(null)
  const pointerRef = useRef<PointerPoint | null>(null)
  const [submenuOpen, setSubmenuOpen] = useState(false)
  const [placement, setPlacement] = useState<SubmenuPlacement | null>(null)
  const submenu = entry.submenu ?? []
  const hasSub = submenu.length > 0
  // A closed list takes every card with it, even though the row still renders.
  const showing = context.open && submenuOpen && hasSub

  const keepsOpen = useCallback((point: PointerPoint): boolean => {
    const wrap = wrapRef.current
    const chain = chainRef.current
    if (wrap === null || chain === null) return false
    const rowRect = toRect(wrap.getBoundingClientRect())
    if (isInsideRect(rowRect, point.x, point.y)) return true
    const cardRect = toRect(chain.card.element.getBoundingClientRect())
    if (isInsideRect(cardRect, point.x, point.y)) return true
    if (isInsideRect(submenuCorridor(rowRect, cardRect), point.x, point.y)) return true
    // Deeper cards of this row's own chain, and the gaps between them: a card
    // two levels down is portaled beside this one, so its box is never inside
    // this card's box.
    for (const deeper of chain.card.deeper) {
      const deeperRect = toRect(deeper.element.getBoundingClientRect())
      if (isInsideRect(deeperRect, point.x, point.y)) return true
      if (isInsideRect(submenuCorridor(cardRect, deeperRect), point.x, point.y)) return true
    }
    return false
  }, [])

  // Re-decide on the geometry as it stands when the grace elapses: the sweep
  // that armed this close may have run before the pointer crossed into a card.
  const close = useCallback(() => {
    const point = pointerRef.current
    if (point !== null && keepsOpen(point)) return
    setSubmenuOpen(false)
  }, [keepsOpen])
  const { arm, cancel } = usePointerGrace(close)

  // Place the card from its row, clamped inside the viewport, and follow both
  // while open (scrolls, resizes). This is the reachability fix: upstream's
  // CSS placement never asks whether the result is on screen.
  useLayoutEffect(() => {
    if (!showing) { setPlacement(null); return }
    const place = () => {
      const wrap = wrapRef.current
      const card = cardRef.current
      if (wrap === null || card === null) return
      // `placeSubmenu` reads the measured box as the card's fixed size, so the
      // shared row width is asked for here rather than the card's built-in
      // content width: a shared-width card below the track's width would
      // otherwise be placed as if the wider, unwrapped card were on screen.
      const width = flyoutWidth === undefined
        ? card.offsetWidth
        : Math.min(flyoutWidth, card.offsetWidth)
      setPlacement(placeSubmenu(
        toRect(wrap.getBoundingClientRect()),
        { width, height: card.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ))
    }
    // Same commit as the card's mount, so the first painted frame already
    // carries resolved coordinates instead of the measuring origin.
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    // The card's rows can change height after it mounts (a deeper card opening
    // under it, a block arriving from its slot), and a placement kept from the
    // first frame would leave the grown card past the bottom edge.
    const card = cardRef.current
    const observer = card === null || typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    if (card !== null) observer?.observe(card)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [showing, flyoutWidth])

  // Continuous geometric sweep while the card is on screen. React's enter/leave
  // only reports the discrete boxes it is handed, so a diagonal approach
  // across the gap would otherwise read as "left the row".
  useEffect(() => {
    if (!showing) return
    const onMove = (event: PointerEvent) => {
      const point = { x: event.clientX, y: event.clientY }
      pointerRef.current = point
      if (keepsOpen(point)) cancel()
      else arm()
    }
    document.addEventListener('pointermove', onMove)
    return () => { document.removeEventListener('pointermove', onMove) }
  }, [showing, arm, cancel, keepsOpen])

  // Escape peels one level at a time: the innermost open card is the one that
  // goes first, and the root closes the list only when no card is open.
  useEffect(() => {
    onCloserChange(depth, showing ? close : undefined)
    return () => { onCloserChange(depth, undefined) }
  }, [depth, showing, close, onCloserChange])

  // Cards are portaled to the body, so the card this row owns is not a DOM
  // descendant of the card that opened this row. Registering it on mount and
  // removing it on unmount is how the parent learns about the chain below it.
  const parentChain = context.chain
  const attachCard = useCallback((element: HTMLDivElement | null) => {
    cardRef.current = element
    const previous = chainRef.current
    if (previous !== null) parentChain.card.deeper.delete(previous.card)
    if (element === null) {
      chainRef.current = null
      return
    }
    chainRef.current = { card: { element, deeper: new Set() } }
    parentChain.card.deeper.add(chainRef.current.card)
  }, [parentChain])

  const openCard = () => {
    if (!hasSub) return
    cancel()
    setSubmenuOpen(true)
  }

  // The card is portaled to the document body, so it cannot inherit a width
  // from the menu's root wrapper: the shared row width is written here, and a
  // deeper card repeats it from the same context value.
  const cardStyle: CSSProperties = {
    ...(placement === null
      ? MEASURE_STYLE
      : { left: placement.left, top: placement.top, maxHeight: placement.maxHeight }),
    ...(flyoutWidth === undefined ? {} : { width: `${flyoutWidth}px` }),
  }

  const selected = entry.id === context.selectedId || context.selectedIds?.includes(entry.id) === true
  const mirrored = showing && placement?.side === 'left'

  // Rows inside this card register the cards they open as descendants of this
  // one. A row in this card renders in the same commit as the card itself, so
  // the chain is resolved lazily: by the time a deeper card actually mounts,
  // this row's own `attachCard` has run and `chainRef.current` is real.
  const childChain: CardChain = {
    get card(): ChainCard {
      return chainRef.current?.card ?? { element: wrapRef.current ?? document.body, deeper: new Set() }
    },
  }
  const childContext: RowContext = { ...context, chain: childChain }

  return (
    <div
      ref={wrapRef}
      className={css.itemWrap}
      onMouseEnter={openCard}
      onMouseLeave={() => { if (hasSub) arm() }}
    >
      <button
        type="button"
        role="menuitem"
        className={clsx(css.item, selected && css.selected, entry.danger === true && css.danger)}
        disabled={entry.disabled}
        aria-haspopup={hasSub ? 'menu' : undefined}
        aria-expanded={hasSub ? showing : undefined}
        onFocus={openCard}
        onClick={() => {
          if (hasSub) {
            openCard()
            return
          }
          context.onSelect(entry.id)
        }}
      >
        {entry.icon !== undefined && <span className={css.itemIcon}>{entry.icon}</span>}
        <span className={css.itemLabel}>{entry.label}</span>
        {selected && <IconCheckOutlineRegular className={css.check} />}
        {/* Structural affordance: a row with a child level says so before it is
            hovered, and the glyph points at the side the card took. */}
        {hasSub && (
          <IconChevronRightOutlineRegular
            className={clsx(css.chevron, mirrored && css.chevronMirrored)}
          />
        )}
      </button>
      {showing && createPortal(
        <MenuSurface
          ref={attachCard}
          className={css.flyout}
          style={cardStyle}
          role="menu"
          // Consumed by the root's outside-click test: every nested card counts
          // as inside, so a click on a deep row is not an outside click.
          data-dsh-submenu-card=""
          onMouseEnter={cancel}
          onMouseLeave={arm}
          // React portals bubble synthetic events through the React tree:
          // without this stop the click reaches the row's own onClick.
          onClick={(event) => { event.stopPropagation() }}
        >
          {/* Rows scroll inside the card, never the card itself: the material
              layer is an absolutely positioned child of it, so scrolling the
              card would carry the fill off with the rows. A deeper card is its
              own portal beside this one, so this card renders the chain claims
              for it — see `keepsOpen`. */}
          <div className={clsx(css.viewport, css.flyoutViewport)} role="presentation">
            <MenuLevel entries={submenu} depth={depth + 1} context={childContext} onCloserChange={onCloserChange} />
          </div>
        </MenuSurface>,
        document.body,
      )}
    </div>
  )
}

/**
 * Render one surface's entries: rows, separators, headings, and blocks.
 * @param props - see {@link MenuLevelProps}.
 * @returns the entries in order.
 */
function MenuLevel({ entries, depth, context, onCloserChange }: MenuLevelProps) {
  return <>{entries.map((entry) => {
    if (isBlock(entry)) {
      // Contributes layout, not a row: the block's content joins the list's
      // flex column through `display: contents` and is never walked or selected.
      return <div key={entry.id} className={css.block} role="presentation">{entry.node}</div>
    }
    if (isSeparator(entry)) return <div key={entry.id} className={css.separator} role="separator" />
    if (isLabel(entry)) return <div key={entry.id} className={css.label} role="presentation">{entry.text}</div>
    return <SubmenuRow key={entry.id} entry={entry} depth={depth} context={context} onCloserChange={onCloserChange} />
  })}</>
}

/**
 * Render an anchored menu with viewport-aware nested flyouts.
 * @param props - see {@link SubmenuMenuProps}.
 * @returns the anchor wrapper with the conditional list and its cards.
 */
export function SubmenuMenu({
  open, anchor, items, footer, selectedId, selectedIds, onSelect, onClose,
  align = 'start', side = 'bottom', portal = false, closeOnPointerLeave = false,
  getAnchorRect, className, listClassName, submenuWidth,
}: SubmenuMenuProps) {
  const rootRef = useRef<HTMLSpanElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [fixedPos, setFixedPos] = useState<CSSProperties | null>(null)
  /** Open-card closers by depth; Escape invokes the deepest one. */
  const closersRef = useRef(new Map<number, () => void>())
  const { arm: armListClose, cancel: cancelListClose } = usePointerGrace(onClose)

  const onCloserChange = useCallback((depth: number, closer: (() => void) | undefined) => {
    if (closer === undefined) closersRef.current.delete(depth)
    else closersRef.current.set(depth, closer)
  }, [])

  // Portal mode: fixed-position the list from the anchor rect before paint, and
  // track the anchor while open (capture-phase scroll catches nested panes).
  //
  // The card's content settles after the first frame — a slot block such as the
  // account card grows when its figures arrive — so a single measurement taken
  // on open leaves a taller card pinned at the first, shorter placement and its
  // last row lands past the bottom edge. The list is therefore re-placed
  // whenever it changes size.
  useLayoutEffect(() => {
    if (!open || !portal) { setFixedPos(null); return }
    const place = () => {
      let rect: DOMRect | null
      if (getAnchorRect !== undefined) {
        rect = getAnchorRect()
      } else {
        /* v8 ignore next 2 -- the ref is attached before the layout effect runs. */
        rect = rootRef.current?.getBoundingClientRect() ?? null
      }
      if (rect === null) return
      const margin = 12
      const vw = window.innerWidth
      const vh = window.innerHeight
      const listEl = listRef.current
      const lw = listEl?.offsetWidth ?? 0
      const lh = listEl?.offsetHeight ?? 0
      let x: number
      let y: number
      if (side === 'right') {
        x = rect.right + 4
        y = rect.top
      } else if (align === 'start') {
        x = rect.left
        y = side === 'bottom' ? rect.bottom + 4 : rect.top - lh - 4
      } else {
        x = rect.right - lw
        y = side === 'bottom' ? rect.bottom + 4 : rect.top - lh - 4
      }
      if (lw > 0) x = Math.min(Math.max(x, margin), vw - lw - margin)
      if (lh > 0) y = Math.min(Math.max(y, margin), vh - lh - margin)
      setFixedPos({ left: x, top: y })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    const listEl = listRef.current
    const observer = listEl === null || typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    if (listEl !== null) observer?.observe(listEl)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [open, portal, align, side, getAnchorRect])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      // The portaled list is outside the anchor subtree and a card is outside
      // both, so a click on a card row must not read as an outside click. Cards
      // nest inside their parent's card, so one test covers every level.
      if (rootRef.current?.contains(event.target) === true) return
      if (listRef.current?.contains(event.target) === true) return
      if (event.target instanceof Element && event.target.closest(`[${CARD_ATTRIBUTE}]`) !== null) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // Escape closes the topmost layer only: the deepest open card, then the
      // list once no card is left.
      let deepest = -1
      let close: (() => void) | undefined
      for (const [depth, closer] of closersRef.current) {
        if (depth > deepest) { deepest = depth; close = closer }
      }
      if (close !== undefined) {
        close()
        return
      }
      onClose()
    }
    // A pointerdown inside a cross-origin iframe never reaches this document;
    // the focus move it causes blurs the window instead. Only that case closes.
    const onWindowBlur = () => {
      if (document.activeElement instanceof HTMLIFrameElement) onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', onWindowBlur)
    }
  }, [open, onClose])

  // A close from selection/Escape/outside click outruns a pending grace close;
  // left armed it would shut a list reopened inside the grace window.
  useEffect(() => {
    if (open) return
    cancelListClose()
    closersRef.current.clear()
  }, [open, cancelListClose])

  // The root card is the head of the chain: rows in it register the cards they
  // open here, and those cards carry the chain one level further down.
  // The root card is the head of the chain: rows in it register the cards they
  // open here, and those cards carry the chain one level further down. Rows
  // render in the same commit as the card, so the head starts as a stand-in and
  // `attachList` fills in the real element in place — rows captured this
  // object before the ref ran.
  const rootChainRef = useRef<CardChain>({ card: { element: document.body, deeper: new Set() } })
  const attachList = useCallback((element: HTMLDivElement | null) => {
    listRef.current = element
    if (element !== null) rootChainRef.current.card.element = element
  }, [])
  const rootChain = rootChainRef.current

  const context: RowContext = {
    selectedId,
    selectedIds,
    onSelect,
    open,
    flyoutWidth: submenuWidth,
    chain: rootChain,
  }

  const list = open && (
    <MenuSurface
      ref={attachList}
      // Always scroll-capped: a card is portaled, so the overflow clip that
      // upstream's in-place nested card had to avoid cannot crop it. The
      // Primary card keeps its caller-styled width; `submenuWidth` sizes only
      // the cards a row opens.
      className={clsx(css.list, css.scrollable, portal && css.portal, side === 'top' && !portal && css.sideTop, align === 'end' && !portal && css.alignEnd, listClassName)}
      style={portal ? fixedPos ?? MEASURE_STYLE : undefined}
      role="menu"
      onClick={(event) => { event.stopPropagation() }}
    >
      <div className={css.viewport} role="presentation">
        <MenuLevel entries={items} depth={0} context={context} onCloserChange={onCloserChange} />
      </div>
      {footer !== undefined && footer.length > 0 && (
        <div className={css.footer} role="presentation">
          <MenuLevel entries={footer} depth={0} context={context} onCloserChange={onCloserChange} />
        </div>
      )}
    </MenuSurface>
  )

  // Pointer-leave dismissal watches the WRAPPER, not the list: React's
  // enter/leave traversal runs over the React tree, so trigger, list, and every
  // portaled card are one region here — crossing the gap to reach a card
  // therefore never counts as leaving.
  return (
    <span
      ref={rootRef}
      className={clsx(css.root, className)}
      onPointerEnter={closeOnPointerLeave ? cancelListClose : undefined}
      onPointerLeave={closeOnPointerLeave ? () => { if (open) armListClose() } : undefined}
    >
      {anchor}
      {portal ? (list !== false && createPortal(list, document.body)) : list}
    </span>
  )
}
