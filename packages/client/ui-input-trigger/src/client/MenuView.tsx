/**
 * Keeps editor focus during pointer picks. Pending groups retain previous results and show placeholders
 * only when empty. Closing the menu leaves its overlay mounted.
 * @see [Keyboard and mouse](../../README.md#keyboard-and-mouse)
 */
import {
  IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, isInsideRect,
  MenuSurface, ReferenceIconRegular, useAnchoredMaxHeight,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { InputTriggerCandidate } from '../types.ts'
import css from './MenuView.module.css'
import type { MenuViewInjected } from './slots.ts'
import type { MenuKey } from './locales.ts'

/** Full menu props: injected face + the locale seat. */
export type MenuViewProps = MenuViewInjected & PropsLocale<'slash.menu'>

/** Height cap that fits the two headings and eight built-in command rows. */
const MAX_HEIGHT = 400

/**
 * Viewport top margin: the conversation header's 76px block (title row plus
 * view tabs, ui-conversation) plus 8px of air, so a tall list stops below the
 * header instead of sliding under it.
 */
const TOP_MARGIN = 84

/** DOM id of one option row (the aria-activedescendant target). */
function optionId(source: string, index: number): string {
  return `dsh-slash-option-${source}-${index}`
}

/** Width of a candidate's hover flyout; wider than the shared side-menu card to fit labels and descriptions. */
const CANDIDATE_SUBMENU_WIDTH = 280

/** Gap between the owning row and its hover flyout. */
const CANDIDATE_SUBMENU_GAP = 4

/** Minimum distance between a hover flyout and the viewport edge. */
const CANDIDATE_SUBMENU_MARGIN = 8

/** Approximate row height used for the unmeasured fallback card height. */
const CANDIDATE_SUBMENU_ROW_HEIGHT = 44

/** A viewport point used as the hover submenu anchor. */
interface PointerAnchor {
  readonly x: number
  readonly y: number
}

/** A rectangle in viewport coordinates. */
interface SubmenuRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** Resolved fixed-position geometry for a pointer-anchored hover submenu. */
interface CandidateSubmenuPlacement {
  readonly left: number
  readonly top: number
  readonly maxHeight?: number
}

/** Clamp a number into a range, tolerating an inverted range. */
function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high))
}

/**
 * Place a hover submenu at the pointer, slightly below it and clamped inside
 * the viewport. When the card would run past the bottom edge it flips above
 * the pointer if more room is available there, and otherwise caps its height
 * and scrolls internally. The card stays close to the pointer the whole time,
 * so operating the child rows never requires a long horizontal travel.
 * @param anchor - pointer position in viewport coordinates.
 * @param size - measured submenu card size.
 * @param viewport - current viewport size.
 * @returns fixed-position coordinates and an optional height cap.
 */
function placeCandidateSubmenu(
  anchor: PointerAnchor,
  size: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
): CandidateSubmenuPlacement {
  const margin = CANDIDATE_SUBMENU_MARGIN
  const gap = CANDIDATE_SUBMENU_GAP
  const usableWidth = Math.max(0, viewport.width - margin * 2)
  const width = Math.min(size.width, usableWidth)
  const left = clamp(anchor.x, margin, viewport.width - margin - width)
  const belowTop = anchor.y + gap
  const roomBelow = Math.max(0, viewport.height - margin - belowTop)
  const roomAbove = Math.max(0, anchor.y - gap - margin)
  const openAbove = size.height > roomBelow && roomAbove > roomBelow
  const available = openAbove ? roomAbove : roomBelow
  const top = openAbove
    ? Math.max(margin, anchor.y - gap - Math.min(size.height, available))
    : belowTop
  return {
    left,
    top,
    ...(size.height > available ? { maxHeight: available } : {}),
  }
}

/**
 * The strip between two adjacent boxes, spanning the gap the pointer crosses
 * when it travels from the owning row into its flyout. Vertical placement
 * bridges the shared horizontal span; side placement bridges the shared
 * vertical span.
 * @param a - first viewport rect.
 * @param b - second viewport rect.
 * @returns the bridge rect, or null when the boxes overlap or share no edge span.
 */
function submenuBridge(a: SubmenuRect, b: SubmenuRect): SubmenuRect | null {
  if (a.bottom <= b.top || b.bottom <= a.top) {
    const upper = a.bottom <= b.top ? a : b
    const lower = upper === a ? b : a
    const left = Math.max(a.left, b.left)
    const right = Math.min(a.right, b.right)
    return left <= right ? { left, right, top: upper.bottom, bottom: lower.top } : null
  }
  if (a.right <= b.left || b.right <= a.left) {
    const left = a.right <= b.left ? a : b
    const right = left === a ? b : a
    return {
      left: left.right,
      right: right.left,
      top: Math.min(a.top, b.top),
      bottom: Math.max(a.bottom, b.bottom),
    }
  }
  return null
}

/** Whether a pointer event can open a hover submenu (touch input never does). */
function hoverSubmenuAllowed(event: { pointerType: string }): boolean {
  return event.pointerType !== 'touch' && window.matchMedia('(any-hover: hover)').matches
}

/** Convert an element's viewport rect into the plain numeric shape placement reads. */
function viewportRect(element: Element) {
  const rect = element.getBoundingClientRect()
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
}

/**
 * Render the candidate menu overlay entry.
 * @param props - injected face (the menu store and the pick route); `t` rides the standard locale seat.
 * @returns the dropdown while open; null while closed.
 */
export function MenuView({ menu, headers, onPick, onCrumb, onHover, onDismiss, t }: MenuViewProps) {
  const state = useSyncExternalStore(
    fn => menu.subscribe(fn),
    () => menu.getSnapshot(),
  )
  const crumbs = useSyncExternalStore(
    fn => headers.subscribe(fn),
    () => headers.getSnapshot(),
  )
  const listRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const submenuCardRef = useRef<HTMLDivElement | null>(null)
  const [hasOverflowBelow, setHasOverflowBelow] = useState(false)
  const [submenu, setSubmenu] = useState<(PointerAnchor & { source: string; index: number }) | null>(null)
  const closeSubmenu = useCallback(() => { setSubmenu(null) }, [])
  const openHoverSubmenu = useCallback((
    event: { readonly pointerType: string; readonly clientX: number; readonly clientY: number },
    source: string,
    index: number,
  ): void => {
    if (!hoverSubmenuAllowed(event)) return
    setSubmenu(current => current !== null && current.source === source && current.index === index
      ? current
      : { source, index, x: event.clientX, y: event.clientY })
  }, [])
  // The list is bottom-anchored above the composer; clamp the design cap to
  // the space above it, re-measured on every store update (the anchor moves
  // when the composer grows).
  const maxHeight = useAnchoredMaxHeight(listRef, MAX_HEIGHT, state, TOP_MARGIN)
  const updateOverflowHint = useCallback(() => {
    const viewport = viewportRef.current
    setHasOverflowBelow(viewport !== null
      && viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1)
  }, [])
  useLayoutEffect(() => {
    updateOverflowHint()
  }, [state, maxHeight, updateOverflowHint])
  const highlight = state.open ? state.highlight : null
  const submenuGroup = submenu === null
    ? undefined
    : state.groups.find(group => group.source === submenu.source && group.status === 'ready')
  const submenuParent = submenu === null ? undefined : submenuGroup?.items[submenu.index]
  const submenuItems = submenuParent?.submenu
  const showSubmenu = state.open && submenu !== null && submenuItems !== undefined && submenuItems.length > 0
  const pickSubmenu = useCallback((subIndex: number) => {
    if (submenu === null) return
    onPick(submenu.source, submenu.index, 'pick', subIndex)
  }, [onPick, submenu])
  useEffect(() => {
    setSubmenu(null)
  }, [state.open, state.generation])
  // Focus stays in the textarea (combobox pattern), so the browser never
  // scrolls the active option into view on keyboard moves — do it here.
  useEffect(() => {
    if (highlight === null) return
    document.getElementById(optionId(highlight.source, highlight.index))
      ?.scrollIntoView({ block: 'nearest' })
  }, [highlight])
  // Dismiss on pointer outside the menu AND outside the composer card
  // (clicking the textarea or bottom bar must not close the menu).
  useEffect(() => {
    if (!state.open) return
    const onPointerDown = (ev: PointerEvent): void => {
      const target = ev.target as Node
      if (listRef.current?.contains(target) || submenuCardRef.current?.contains(target)) return
      const composerCard = listRef.current?.closest('[data-composer-card]')
      if (composerCard?.contains(target)) return
      onDismiss()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => { document.removeEventListener('pointerdown', onPointerDown, true) }
  }, [state.open, onDismiss])
  if (!state.open) return null
  return (
    // The listbox role sits on the scrolling viewport, not this shell: a
    // breadcrumb header is not an option, and a listbox may not carry one.
    <Fragment>
      <MenuSurface
        ref={listRef}
        className={css.menu}
        style={{ maxHeight }}
        data-trigger-menu=""
        data-overflow-below={hasOverflowBelow || undefined}
      >
        {state.groups.map((group) => {
          const trail = crumbs.get(group.source)
          return trail === undefined ? null : (
            <nav key={group.source} className={css.crumbs} aria-label={t('crumbs.aria')}>
              {trail.map((crumb, index) => (
                <Fragment key={`${String(index)}-${crumb.value}`}>
                  {index > 0 && <span className={css.crumbSeparator} aria-hidden><IconChevronRightOutlineRegular /></span>}
                  <button
                    type="button"
                    className={clsx(css.crumb, crumb.current === true && css.crumbCurrent)}
                    aria-current={crumb.current === true ? 'location' : undefined}
                    disabled={crumb.current === true}
                    // mousedown, not click: the composer keeps focus, same as a row.
                    onMouseDown={(ev) => {
                      ev.preventDefault()
                      onCrumb(group.source, index)
                    }}
                  >
                    {crumb.label}
                  </button>
                </Fragment>
              ))}
            </nav>
          )
        })}
        <div
          ref={viewportRef}
          className={css.viewport}
          role="listbox"
          aria-label={t('suggestions.aria')}
          aria-activedescendant={highlight !== null ? optionId(highlight.source, highlight.index) : undefined}
          onScroll={updateOverflowHint}
        >
          {state.groups.map(group => (group.status === 'ready' && group.items.length === 0)
            ? null
            : (
              <Fragment key={group.source}>
                {/* Source names key the dictionary open-endedly: the lookup chain
                  returns an unknown key verbatim, so an unregistered source
                  shows its raw name — hence the cast past the typed key union. */}
                {group.showGroupTitle === false || group.items.some(item => item.section !== undefined)
                  ? null
                  : <div className={css.groupTitle} role="presentation" data-source={group.source}>{t(group.source as MenuKey)}</div>}
                {group.status === 'pending' && group.items.length === 0
                  ? (
                    <div role="status" aria-label={t('loading')} data-source={group.source}>
                      <div className={css.skeletonRow}><span className={css.skeletonBar} style={{ width: '32%' }} /></div>
                      <div className={css.skeletonRow}><span className={css.skeletonBar} style={{ width: '48%' }} /></div>
                    </div>
                  )
                  : group.items.map((item, index) => {
                    const active = highlight !== null && highlight.source === group.source && highlight.index === index
                    const submenuOpen = submenu !== null && submenu.source === group.source && submenu.index === index
                    return (
                      <Fragment key={optionId(group.source, index)}>
                        {item.section !== undefined && item.section !== group.items[index - 1]?.section
                          ? <div className={css.sectionTitle} role="presentation">{item.section}</div>
                          : null}
                        <button
                          id={optionId(group.source, index)}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={clsx(css.item, (active || submenuOpen) && css.active)}
                          aria-haspopup={item.submenu !== undefined && item.submenu.length > 0 ? 'menu' : undefined}
                          aria-expanded={item.submenu !== undefined && item.submenu.length > 0
                            ? submenuOpen
                            : undefined}
                          // mousedown, not click: the textarea keeps focus (combobox
                          // pattern) — preventing default stops the focus steal, and the
                          // pick runs before any blur-driven teardown.
                          onMouseDown={(ev) => {
                            ev.preventDefault()
                            onPick(group.source, index)
                          }}
                          // mousemove, not mouseenter: real pointer motion moves the
                          // shared highlight; keyboard scrolling rows under a resting
                          // pointer must not steal it back.
                          onMouseMove={active ? undefined : () => { onHover(group.source, index) }}
                          onPointerEnter={item.submenu !== undefined && item.submenu.length > 0
                            ? (ev) => { openHoverSubmenu(ev, group.source, index) }
                            : undefined}
                          onPointerMove={item.submenu !== undefined && item.submenu.length > 0
                            ? (ev) => { openHoverSubmenu(ev, group.source, index) }
                            : undefined}
                        >
                          {item.icon !== undefined && (
                            <span className={css.itemIcon} aria-hidden>
                              {typeof item.icon === 'string'
                                ? <ReferenceIconRegular kind={item.icon} size={14} />
                                : <item.icon size={14} />}
                            </span>
                          )}
                          <span className={css.itemName}>{item.label ?? item.name}</span>
                          {item.label !== undefined && item.label.toLowerCase() !== item.name.toLowerCase() && (
                            <span className={css.itemAlias}>{item.name}</span>
                          )}
                          {item.description !== undefined && <span className={css.itemDescription}>{item.description}</span>}
                          {item.submenu !== undefined && item.submenu.length > 0 && (
                            <span className={css.submenuChevron} aria-hidden>
                              <IconChevronDownOutlineRegular size={12} />
                            </span>
                          )}
                          {item.drill === true && (
                            <span className={css.trailing}>
                              {/* Visual hint only: Tab drills the highlighted row (the
                                keyboard twin of the chevron, which owns the aria label). */}
                              <span className={css.drillHintText} aria-hidden>{t('drill.hint')}</span>
                              <kbd className={css.drillHint} aria-hidden>{t('drill.key')}</kbd>
                              <span
                                role="button"
                                aria-label={t('drill.aria')}
                                className={css.drill}
                                // mousedown so the composer keeps focus, same as the row;
                                // stopPropagation keeps the row's settling pick out of it.
                                onMouseDown={(ev) => {
                                  ev.preventDefault()
                                  ev.stopPropagation()
                                  onPick(group.source, index, 'drill')
                                }}
                              >
                                <IconChevronRightOutlineRegular size={12} />
                              </span>
                            </span>
                          )}
                        </button>
                      </Fragment>
                    )
                  })}
              </Fragment>
            ))}
        </div>
      </MenuSurface>
      {showSubmenu && submenu !== null && submenuItems !== undefined && submenuParent !== undefined && (
        <CandidateSubmenu
          source={submenu.source}
          index={submenu.index}
          anchor={{ x: submenu.x, y: submenu.y }}
          items={submenuItems}
          label={submenuParent.label ?? submenuParent.name}
          cardRef={submenuCardRef}
          onPick={pickSubmenu}
          onClose={closeSubmenu}
        />
      )}
    </Fragment>
  )
}

/**
 * One candidate's hover flyout. It portals at the pointer and closes as soon
 * as the pointer leaves the owning row, the flyout, and the narrow bridge
 * between them.
 * @param props - owning row identity, pointer anchor, and child rows.
 * @returns the portaled submenu card.
 */
function CandidateSubmenu({ source, index, anchor, items, label, cardRef, onPick, onClose }: {
  readonly source: string
  readonly index: number
  readonly anchor: PointerAnchor
  readonly items: readonly InputTriggerCandidate[]
  readonly label: string
  readonly cardRef: RefObject<HTMLDivElement | null>
  readonly onPick: (subIndex: number) => void
  readonly onClose: () => void
}) {
  const rowId = optionId(source, index)
  const { x: anchorX, y: anchorY } = anchor
  const [placement, setPlacement] = useState<CandidateSubmenuPlacement | null>(null)
  useLayoutEffect(() => {
    const place = (): void => {
      const card = cardRef.current
      if (card === null) return
      const measured = card.offsetWidth > 0 && card.offsetHeight > 0
        ? { width: card.offsetWidth, height: card.offsetHeight }
        : { width: CANDIDATE_SUBMENU_WIDTH, height: items.length * CANDIDATE_SUBMENU_ROW_HEIGHT + 8 }
      setPlacement(placeCandidateSubmenu(
        { x: anchorX, y: anchorY },
        measured,
        { width: window.innerWidth, height: window.innerHeight },
      ))
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    const card = cardRef.current
    const observer = card !== null && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null
    if (card !== null) observer?.observe(card)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      observer?.disconnect()
    }
  }, [anchorX, anchorY, cardRef, items.length])
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      const row = document.getElementById(rowId)
      const card = cardRef.current
      if (row === null || card === null) { onClose(); return }
      const rowRect = viewportRect(row)
      const cardRect = viewportRect(card)
      if (isInsideRect(rowRect, event.clientX, event.clientY)
        || isInsideRect(cardRect, event.clientX, event.clientY)) return
      const bridge = submenuBridge(rowRect, cardRect)
      if (bridge !== null && isInsideRect(bridge, event.clientX, event.clientY)) return
      onClose()
    }
    const onLeaveDocument = (): void => { onClose() }
    document.addEventListener('pointermove', onMove, true)
    document.documentElement.addEventListener('pointerleave', onLeaveDocument)
    return () => {
      document.removeEventListener('pointermove', onMove, true)
      document.documentElement.removeEventListener('pointerleave', onLeaveDocument)
    }
  }, [cardRef, onClose, rowId])
  const style: CSSProperties = {
    position: 'fixed',
    left: placement?.left ?? 0,
    top: placement?.top ?? 0,
    width: CANDIDATE_SUBMENU_WIDTH,
    visibility: placement === null ? 'hidden' : 'visible',
    ...(placement?.maxHeight === undefined ? {} : { maxHeight: placement.maxHeight }),
  }
  return createPortal(
    <MenuSurface ref={cardRef} className={css.submenu} style={style} role="menu" aria-label={label} data-dsh-submenu-card="">
      {items.map((child, subIndex) => (
        <button
          key={child.name}
          type="button"
          role="menuitem"
          className={clsx(css.item, css.submenuItem)}
          title={child.description}
          onMouseDown={(ev) => {
            ev.preventDefault()
            ev.stopPropagation()
            onPick(subIndex)
          }}
        >
          {child.icon !== undefined && (
            <span className={css.itemIcon} aria-hidden>
              {typeof child.icon === 'string'
                ? <ReferenceIconRegular kind={child.icon} size={14} />
                : <child.icon size={14} />}
            </span>
          )}
          <span className={css.submenuText}>
            <span className={css.submenuLabel}>{child.label ?? child.name}</span>
            {child.description !== undefined && (
              <span className={css.submenuDescription}>{child.description}</span>
            )}
          </span>
        </button>
      ))}
    </MenuSurface>,
    document.body,
  )
}
