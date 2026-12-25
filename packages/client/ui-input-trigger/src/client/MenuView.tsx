/**
 * Keeps editor focus during pointer picks. Pending groups retain previous results and show placeholders
 * only when empty. Closing the menu leaves its overlay mounted.
 * @see [Keyboard and mouse](../../README.md#keyboard-and-mouse)
 */
import {
  IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, isInsideRect, MENU_FLYOUT_WIDTH,
  MenuSurface, ReferenceIconRegular, useAnchoredMaxHeight, usePointerGrace,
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

/** Gap between the pointer and its hover submenu. */
const POINTER_SUBMENU_GAP = 6

/** Minimum distance between a pointer-anchored submenu and the viewport edge. */
const POINTER_SUBMENU_MARGIN = 8

/** A viewport point used as the hover submenu anchor. */
interface PointerAnchor {
  readonly x: number
  readonly y: number
}

/** Resolved fixed-position geometry for a pointer-anchored submenu. */
interface PointerSubmenuPlacement {
  readonly left: number
  readonly top: number
  readonly maxHeight?: number
}

/**
 * Place a hover submenu directly under the pointer, clamped horizontally into
 * the viewport. Near the bottom edge its height is capped and it scrolls, so
 * the card never jumps away from the pointer to the other side of the row.
 * @param anchor - pointer position in viewport coordinates.
 * @param size - measured submenu card size.
 * @param viewport - current viewport size.
 * @returns fixed-position coordinates and an optional height cap.
 */
function placePointerSubmenu(
  anchor: PointerAnchor,
  size: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
): PointerSubmenuPlacement {
  const width = Math.min(size.width, Math.max(0, viewport.width - POINTER_SUBMENU_MARGIN * 2))
  const left = Math.min(
    Math.max(anchor.x, POINTER_SUBMENU_MARGIN),
    Math.max(POINTER_SUBMENU_MARGIN, viewport.width - POINTER_SUBMENU_MARGIN - width),
  )
  const top = anchor.y + POINTER_SUBMENU_GAP
  const availableBelow = Math.max(0, viewport.height - POINTER_SUBMENU_MARGIN - top)
  return {
    left,
    top,
    ...(size.height > availableBelow ? { maxHeight: availableBelow } : {}),
  }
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
                          className={clsx(css.item, active && css.active)}
                          aria-haspopup={item.submenu !== undefined && item.submenu.length > 0 ? 'menu' : undefined}
                          aria-expanded={item.submenu !== undefined && item.submenu.length > 0
                            ? submenu !== null && submenu.source === group.source && submenu.index === index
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
 * One candidate's hover flyout. It portals under the pointer and closes after
 * the shared pointer grace once the pointer leaves both the owning row and the
 * flyout.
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
  const [placement, setPlacement] = useState<PointerSubmenuPlacement | null>(null)
  const pointerRef = useRef<{ x: number; y: number } | null>(null)
  const inside = useCallback((x: number, y: number): boolean | null => {
    const row = document.getElementById(rowId)
    const card = cardRef.current
    if (row === null || card === null) return null
    return isInsideRect(viewportRect(row), x, y) || isInsideRect(viewportRect(card), x, y)
  }, [cardRef, rowId])
  const { arm, cancel } = usePointerGrace(() => {
    const point = pointerRef.current
    if (point !== null && inside(point.x, point.y) === true) return
    onClose()
  })
  useLayoutEffect(() => {
    const place = (): void => {
      const card = cardRef.current
      if (card === null) return
      const measured = card.offsetWidth > 0 && card.offsetHeight > 0
        ? { width: card.offsetWidth, height: card.offsetHeight }
        : { width: MENU_FLYOUT_WIDTH, height: items.length * 36 + 8 }
      setPlacement(placePointerSubmenu(
        { x: anchorX, y: anchorY },
        measured,
        { width: window.innerWidth, height: window.innerHeight },
      ))
    }
    place()
    window.addEventListener('resize', place)
    const card = cardRef.current
    const observer = card !== null && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null
    if (card !== null) observer?.observe(card)
    return () => {
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [anchorX, anchorY, cardRef, items.length])
  useEffect(() => {
    const onMove = (event: PointerEvent): void => {
      const point = { x: event.clientX, y: event.clientY }
      pointerRef.current = point
      const state = inside(point.x, point.y)
      if (state === null) { onClose(); return }
      if (state) cancel()
      else arm()
    }
    document.addEventListener('pointermove', onMove)
    return () => {
      document.removeEventListener('pointermove', onMove)
      cancel()
    }
  }, [arm, cancel, inside, onClose])
  const style: CSSProperties = {
    position: 'fixed',
    left: placement?.left ?? 0,
    top: placement?.top ?? 0,
    width: MENU_FLYOUT_WIDTH,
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
          <span className={css.itemName}>{child.label ?? child.name}</span>
        </button>
      ))}
    </MenuSurface>,
    document.body,
  )
}
