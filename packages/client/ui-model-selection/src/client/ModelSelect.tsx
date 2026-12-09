/**
 * ModelSelect: the composer's named model seat (`conversation.input.model`).
 * Two-level selection per figma 496:26454's MenuDropdown: the root menu is
 * the Model / Effort row pair (label + current value + a right chevron),
 * each drilling into its own list — the provider-grouped model list over
 * the shared directory, and the effort levels. The trigger (313:14108's
 * ToggleButton) shows both: model name + effort in the caption tone.
 * Model catalogs above four entries show search, which retains focus while
 * ↑/↓ cycle the highlighted result; Enter and Tab accept it. Smaller model
 * catalogs, root panes, and effort panes move focus between rows. Escape and Shift+Tab leave a drilled pane first and otherwise close
 * back to the trigger. A drilled pane focuses the current effort or model
 * search field. Provider headings paint their background only while pinned
 * by scrolling. Clearing a query restores the full list and search focus.
 * Pointing at a model row — or highlighting one with ↑/↓ while searching —
 * opens that row's detail panel beside the card: name, badge, catalog
 * description and provider, then the `conversation.input.model.details` rows
 * plugins contribute for it (the model price group among them). A detail row
 * that marks itself `data-model-flyout` also opens its
 * `conversation.input.model.detail.flyout` contribution in a flyout next to
 * that row, so a one-of-N choice is a hover and a click rather than a drill;
 * the marker stays on the row and the flyout so the pointer can cross between
 * them. What keeps a pick open is the region the pointer is in, not the element
 * it happens to name: the row that opened it, the panel, the flyout, and the
 * band joining the panel to the flyout. A capture-phase sweep reads every
 * pointer interaction against that region, so leaving the row starts a short
 * grace instead of a close and entering the region again cancels it. The pick is
 * docked beside the panel while the window has room for it there, and goes
 * below or above the panel when it does not — never across the model list. Its
 * place is measured from the panel's box rather than taken from a CSS anchor
 * name: an anchor the browser cannot resolve leaves the box at the viewport's
 * corner, and drops it there for as long as the pick is open. Its height
 * follows its content up to the room it has. It takes the panel's own width, so
 * it lines up with the panel edge to edge. The panel is hover-only, so phones
 * and tablets keep those rows in the root menu for the current selection
 * instead, with no flyout.
 * Selecting restores trigger focus without a ring until the trigger loses focus
 * or the menu reopens. Mobile devices restore button focus when opening or
 * drilling; model search takes focus only after explicit user input.
 * Model names match a case-insensitive ordered subsequence
 * within each provider group, ranked by
 * prefix, alignment score, then catalog order. Returning to the root pane
 * hands focus back to the cell that opened it. Data and submission ride the
 * same per-session ModelDirectory as the /model popup; exact-model reasoning
 * metadata and the selected effort come from the Host rather than a
 * client-owned vocabulary. A rejected selection announces through the shared
 * transient Toast anchored to the composer card; the in-menu strip with
 * Retry remains the catalog-load surface. While the directory's pending
 * selection is unsettled, the trigger shows a spinner in place of its
 * chevron, and each row whose value that selection carries shows one in place
 * of its check mark.
 */
import { MenuGroup, MenuSurface, observeStickyMenuGroups } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ChangeEvent, type CSSProperties, type KeyboardEvent, type FocusEvent, type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelReasoningEffort } from '@deepseek-ai/dsh-api-settings-controller/types'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCloseFillRegular,
  IconDataOutlineRegular, IconWarningOutlineRegular, Input, isMobileDevice, StateDot, Tag, Toast, usePointerGrace,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  FactoryComponentPropsOf, PropsLocale, PropsRenderSlots, PropsRuntime, TranslateNS,
} from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: contributes the `useMobile` standard prop this seat picks up.
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import type {
  ModelDetailFlyoutOwner, ModelDetailOwner, ModelLabelOwner, ModelMenuControls, ModelMenuOptions, ModelMenuPaneOptions,
  ModelMenuPaneRef, ModelMenuTarget, ModelSelectInjected,
} from './slots.ts'
import type { ModelDirectoryState } from './directory.ts'
import css from './ModelSelect.module.css'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { orderModelProviders } from './provider-order.ts'
import { placePick, type PickPlacement } from './placement.ts'

/** Which pane the dropdown shows: the root menu, one drilled-in list, or a plugin-owned detail pane. */
type Pane =
  | { kind: 'root' }
  | { kind: 'model' }
  | { kind: 'effort' }
  | { kind: 'detail'; pane: ModelMenuPaneRef }

/** Any pane reached by drilling from the root menu. */
type DrilledPane = Exclude<Pane, { kind: 'root' }>

const ROOT_PANE: Pane = { kind: 'root' }
const MODEL_PANE: DrilledPane = { kind: 'model' }
const EFFORT_PANE: DrilledPane = { kind: 'effort' }

/**
 * A laid-out box in viewport coordinates. Read structurally rather than as a
 * `DOMRect`, so the containment test accepts the plain numbers it computes.
 */
interface ViewportRect {
  left: number
  top: number
  right: number
  bottom: number
}

/** Whether a viewport point falls inside `rect`, edges included. */
function insideRect(rect: ViewportRect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

/** Narrow a laid-out box to the plain numbers {@link insideRect} reads. */
function viewportRect(rect: ViewportRect): ViewportRect {
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
}

/**
 * The region that keeps a panel's flyout open: the flyout itself, plus the band
 * from the panel's inside edge where the pointer enters it to the flyout's near
 * edge. The band is the flyout's own marker stretched across the visual gap, so
 * the quick pick can be reached from its row, from the panel beside it, and
 * from below it, and the pointer may stream over anything between.
 * @param flyout - the open flyout's viewport box.
 * @param panel - the detail panel's viewport box.
 * @returns the keeping region, minus the flyout itself.
 */
function flyoutJoin(flyout: ViewportRect, panel: ViewportRect): ViewportRect {
  // The flyout sits outside the panel, so its near edge is on the side of the
  // panel edge nearest to it; reaching into the panel bridges the gap.
  return flyout.left >= panel.right
    ? { left: panel.right, right: flyout.left, top: flyout.top, bottom: flyout.bottom }
    : { left: flyout.right, right: panel.left, top: flyout.top, bottom: flyout.bottom }
}
// DeepSeek's own routes accept `off` in requests, but conversations with thinking
// disabled give poor results, so the seat offers it only as the model's default.
const OFF_HIDDEN_PROVIDERS: ReadonlySet<string> = new Set(['deepseek-account', 'deepseek-official'])

/** One dynamic effort row; undefined means preserve the provider default. */
interface EffortChoice {
  key: string
  effort: string | undefined
  label: string
}

/**
 * The default inline label: the model name, with the provider-authored badge
 * before the name in the trigger and after it in menus and option rows.
 * @param owner - provider/model plus placement and selection state.
 * @param resolveText - resolves the badge's localized text.
 * @returns the label node.
 */
function defaultModelLabel(owner: ModelLabelOwner, resolveText: ModelSelectInjected['resolveText']): ReactNode {
  const { model, placement } = owner
  return model.badge === undefined ? model.name : (
    <span className={css.badgedName}>
      {placement === 'trigger' ? <><Tag className={css.badge} tone={model.badge.tone}>{resolveText(model.badge.text)}</Tag>{' '}</> : null}
      <span className={css.badgedNameText}>{model.name}</span>
      {placement === 'trigger' ? null : <>{' '}<Tag className={css.badge} tone={model.badge.tone}>{resolveText(model.badge.text)}</Tag></>}
    </span>
  )
}

/**
 * The picker's owner-supplied data and verbs: the shared directory snapshot,
 * the catalog load, the selection submission, and the product sign-in gate.
 * Both the composer seat and the reusable `model.select` Factory render over
 * the same inputs; only where they come from differs.
 */
export interface ModelPickerInputs {
  /** The directory snapshot the trigger, menu and badges render from. */
  state: ModelDirectoryState
  /** Ensure the shared catalog is loaded (errors land on the snapshot). */
  load: () => void
  /** Submit a complete selection; the caller owns the snapshot it publishes. */
  select: (selection: ModelSelection) => Promise<RemoteResult<void> | undefined>
  /** Whether this surface may select at all; absent means available. */
  available?: boolean
  /** The trigger refuses input while the surface is locked. */
  locked?: boolean
  /**
   * Ask the product's sign-in surface for a session before a sign-in preview
   * model is submitted. Absent when the deployment mounts no such surface.
   */
  requestSignIn?: () => Promise<boolean>
  /** Wait until a just-signed-in model becomes selectable. */
  waitForSignedInModel?: (selection: ModelSelection, timeoutMs?: number) => Promise<boolean>
}

/** Owner share of the composer's child seats, supplied only by the seat. */
interface ModelPickerSeats {
  /** Render the inline model label share (badge aware). */
  renderLabel?: (owner: ModelLabelOwner) => ReactNode
  /** Render the root menu's rows placed directly below the model row. */
  renderAfterModel?: (owner: ModelMenuOptions) => ReactNode
  /** Render the model detail panel's rows for the previewed model. */
  renderDetails?: (owner: ModelDetailOwner) => ReactNode
  /**
   * Render the detail panel's flyout for one entry, opened when the pointer
   * enters the row carrying that entry's `data-model-flyout`.
   */
  renderFlyout?: (key: string, owner: ModelDetailFlyoutOwner) => ReactNode
  /** Render the root menu's additional option rows. */
  renderOptions?: (owner: ModelMenuOptions) => ReactNode
  /** Render one plugin-owned detail pane selected by `openPane`. */
  renderPane?: (key: string, controls: ModelMenuPaneOptions) => ReactNode
}

/** Complete props of the picker component. */
export type ModelPickerProps = ModelPickerInputs & ModelPickerSeats & {
  resolveText: ModelSelectInjected['resolveText']
  t: TranslateNS<'model'>
  /**
   * The `useMobile` standard prop of the hosting slot scope. The composer seat
   * passes it; a Factory caller may omit it and gets the desktop layout. A
   * phone has no room for the search field above the list, so the picker drops
   * it there instead of scrolling the menu under the keyboard.
   */
  useMobile?: () => boolean
}

/**
 * The model picker: a trigger that names the model and its effort, and a
 * two-level menu over an existing directory snapshot. The composer seat passes
 * the session directory and its child-slot renderers; a Factory caller passes
 * its own snapshot. All state below is presentation state.
 * @param props - picker inputs, dictionary seat and optional child renderers.
 * @returns the trigger and, while open, the two-level menu.
 */
export function ModelPicker(
  {
    state, load, select, available = true, locked, requestSignIn, waitForSignedInModel, resolveText, t,
    renderLabel, renderAfterModel, renderDetails, renderFlyout, renderOptions, renderPane, useMobile,
  }: ModelPickerProps,
) {
  const mobile = useMobile?.() ?? false
  const [open, setOpen] = useState(false)
  const [pane, setPane] = useState<Pane>(ROOT_PANE)
  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null)
  // The model the detail panel describes: the row the pointer rests on, or
  // the row ↑/↓ highlights while the search field keeps focus.
  const [preview, setPreview] = useState<ModelMenuTarget | null>(null)
  // The panel row whose flyout is open: a plugin entry the pointer entered.
  const [flyoutKey, setFlyoutKey] = useState<string | null>(null)
  const [selectionFocus, setSelectionFocus] = useState(false)
  // Whether a pick is waiting on the product's sign-in surface and the
  // credential it installs; the trigger shows the working state meanwhile.
  const [signInPending, setSignInPending] = useState(false)
  // The in-menu error strip serves catalog loads (its Retry re-runs the
  // load); a rejected SELECTION announces through the transient toast
  // instead, so the strip renders only while the latest failure-capable
  // action was a load.
  const lastActionRef = useRef<'load' | 'select'>('load')
  const [toast, setToast] = useState<{ seq: number; text: string } | null>(null)
  const toastSeq = useRef(0)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const groupsRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const id = useId()
  const anchorStyle: CSSProperties & Record<'--dsh-model-anchor' | '--dsh-model-detail-anchor', string> = {
    '--dsh-model-anchor': `--dsh-model-${id.replaceAll(':', '')}`,
    '--dsh-model-detail-anchor': `--dsh-model-detail-${id.replaceAll(':', '')}`,
  }

  const accountProviderName = t('provider.account')
  const groups = useMemo(() => orderModelProviders(state.groups).map(group => ({
    ...group,
    provider: {
      id: group.id,
      name: group.id === 'deepseek-account' ? accountProviderName : group.name,
    },
  })), [state.groups, accountProviderName])
  const choices = useMemo(() => groups.flatMap(group =>
    group.models.map(model => ({
      group,
      model,
      selection: {
        provider: group.id,
        model: model.id,
        ...model.reasoning?.defaultEffort === undefined
          ? {}
          : { reasoningEffort: model.reasoning.defaultEffort },
      } satisfies ModelSelection,
    }))), [groups])
  const showSearch = choices.length > 4 && !mobile
  const groupIndexes = useMemo(() => groups.map(group => ({
    group, index: new TextSearchIndex(group.models, model => ({ fuzzy: [model.name, model.id], substring: [model.description] })),
  })), [groups])
  const filteredGroups = useMemo(() => groupIndexes.map(({ group, index }) => ({
    ...group, models: index.search(showSearch ? query : ''),
  })).filter(group => group.models.length > 0), [groupIndexes, query, showSearch])
  const visibleModels = useMemo(() => filteredGroups.flatMap(group => group.models.map(model => ({
    provider: group.id, model: model.id,
  }))), [filteredGroups])
  const currentVisibleIndex = visibleModels.findIndex(model =>
    model.provider === state.current?.provider && model.model === state.current.model)
  const activeModelIndex = Math.min(highlightedIndex ?? Math.max(0, currentVisibleIndex), visibleModels.length - 1)
  const selectedIndex = state.current === null
    ? -1
    : choices.findIndex(c => c.selection.provider === state.current?.provider && c.selection.model === state.current.model)
  const currentChoice = choices[selectedIndex]
  const previewChoice = preview === null
    ? undefined
    : choices.find(choice => choice.group.id === preview.provider && choice.model.id === preview.model)
  const detailFlyoutKey = flyoutKey !== null && previewChoice !== undefined && renderFlyout !== undefined ? flyoutKey : null
  const reasoning = currentChoice?.model.reasoning
  const effectiveEffort = state.current?.reasoningEffort ?? reasoning?.defaultEffort
  const effortLabel = currentChoice === undefined
    ? undefined
    : reasoning === undefined
      ? state.retainedEffort
      : effectiveEffort === undefined
        ? t('effort.providerDefault')
        : reasoning.efforts.find(level => level.id === effectiveEffort)?.name ?? effectiveEffort
  const hidesOff = currentChoice !== undefined && OFF_HIDDEN_PROVIDERS.has(currentChoice.selection.provider)
  const effortChoices = useMemo<readonly EffortChoice[]>(() => {
    if (reasoning === undefined) return []
    const offered = hidesOff
      ? reasoning.efforts.filter(effort => effort.id !== 'off' || effort.id === reasoning.defaultEffort)
      : reasoning.efforts
    return [
      ...reasoning.defaultEffort === undefined
        ? [{ key: 'provider-default', effort: undefined, label: t('effort.providerDefault') }]
        : [],
      ...offered.map((effort: ModelReasoningEffort) => ({
        key: `effort:${effort.id}`,
        effort: effort.id,
        label: effort.name,
      })),
    ]
  }, [reasoning, hidesOff, t])
  const { pending } = state
  const busy = pending !== null || signInPending
  const report = (text: string): void => {
    toastSeq.current += 1
    setToast({ seq: toastSeq.current, text })
  }

  const reload = (): void => {
    lastActionRef.current = 'load'
    load()
  }

  const panelRef = useRef<HTMLDivElement | null>(null)
  const flyoutRef = useRef<HTMLDivElement | null>(null)
  /**
   * Where the pointer was last seen. A leave is settled from this position as
   * well as from its own related target, which the browser omits when the
   * pointer crosses the viewport edge.
   */
  const pointerAt = useRef<{ x: number; y: number } | null>(null)
  const trackPointer = (event: MouseEvent): void => {
    pointerAt.current = { x: event.clientX, y: event.clientY }
  }
  /**
   * The boxes that count as "inside the open quick pick": the flyout, the detail
   * panel it belongs to, the row in that panel which opened it, and the band
   * joining the panel to the flyout. The panel and the band are how the pointer
   * reaches the pick — it is docked beyond the model card, so the way there
   * crosses neither marked element — and the row is where the pick starts.
   * The boxes of a closing pick are still read during its grace, so a pointer
   * arriving there finds it where it is rather than after a re-render.
   * @returns the boxes, or none while the panel has never shown a pick.
   */
  const flyoutRegion = (): ViewportRect[] => {
    const panel = panelRef.current
    const flyout = flyoutRef.current
    if (panel === null || flyout === null) return []
    const panelBox = viewportRect(panel.getBoundingClientRect())
    const flyoutBox = viewportRect(flyout.getBoundingClientRect())
    // The row that opened the pick, found inside the panel it belongs to rather
    // than across the document, where another surface may carry the marker too.
    const opener = panel.querySelector('[data-model-flyout]')
    return [
      flyoutBox,
      panelBox,
      flyoutJoin(flyoutBox, panelBox),
      ...opener instanceof Element ? [viewportRect(opener.getBoundingClientRect())] : [],
    ]
  }
  const withinFlyout = (point: { x: number; y: number }): boolean =>
    flyoutRegion().some(box => insideRect(box, point.x, point.y))
  // Where the open pick sits, in viewport coordinates. It stays null until the
  // panel's own box has been measured, and the pick stays invisible for that
  // first frame instead of painting where a stylesheet would leave an
  // unpositioned box.
  const [flyoutPlacement, setFlyoutPlacement] = useState<PickPlacement | null>(null)
  const measureFlyout = useCallback((): PickPlacement | null => {
    const panel = panelRef.current
    const flyout = flyoutRef.current
    if (panel === null || flyout === null) return null
    // Natural size: the height cap of a previous placement and the fixed
    // positioning are dropped for the measurement, so a pick that grows keeps
    // growing on its own.
    const { style } = flyout
    const position = style.position
    const visibility = style.visibility
    const cap = style.maxHeight
    style.position = 'absolute'
    style.visibility = 'hidden'
    style.maxHeight = ''
    const width = flyout.offsetWidth
    const height = flyout.offsetHeight
    style.position = position
    style.visibility = visibility
    style.maxHeight = cap
    const box = panel.getBoundingClientRect()
    return placePick(
      { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
      { width, height },
      { width: window.innerWidth, height: window.innerHeight },
    )
  }, [])
  const applyPlacement = useCallback((next: PickPlacement | null): void => {
    setFlyoutPlacement(current => current === next
      || (current !== null && next !== null
        && current.left === next.left && current.top === next.top && current.maxHeight === next.maxHeight)
      ? current
      : next)
  }, [])
  // Measured in a layout effect so the first painted frame of an open pick is
  // already in place, and again whenever the panel can have moved: the panel is
  // anchored to the hovered row, so scrolling the list it hangs off, or
  // resizing the window, moves the box this pick is measured against.
  useLayoutEffect(() => {
    applyPlacement(flyoutKey === null ? null : measureFlyout())
  })
  useEffect(() => {
    if (flyoutKey === null) return
    const update = (): void => { applyPlacement(measureFlyout()) }
    window.addEventListener('resize', update)
    // Capture: the list that moves the panel is a scrolling descendant, and a
    // bubbling listener on the window would miss it.
    document.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      document.removeEventListener('scroll', update, true)
    }
  }, [flyoutKey, applyPlacement, measureFlyout])

  /**
   * Point the detail panel at one catalog row. Repeating the row it already
   * describes keeps the same state, so moving across a row's own content does
   * not re-render the panel. Another row closes the flyout the previous row
   * opened: its entry may not exist for the new model.
   * @param provider - provider route owning the row.
   * @param model - provider-owned model id of the row.
   */
  const previewModel = (provider: string, model: string): void => {
    setPreview((current) => {
      if (current !== null && current.provider === provider && current.model === model) return current
      // The picker is docked beyond the panel, so the way to it crosses the
      // model list and reports the rows passed on the way as entered. While the
      // pointer is inside the open pick, the row it started on keeps the panel:
      // swapping the preview would unmount the pick under the pointer. The
      // sweep over the same region already ran on that identical move, so a
      // pointer that is not merely passing through ends up outside the region
      // and the list takes over there. Both run in one transaction, so they
      // cannot disagree about where the pointer is.
      const point = pointerAt.current
      if (flyoutKey !== null && point !== null && withinFlyout(point)) return current
      setFlyoutKey(null)
      return { provider, model }
    })
  }
  // Both the row and the flyout carry data-model-flyout with the open entry's
  // key, which is how one finds the other, and the pointer the plugin rows are
  // reached with.
  const flyoutOwner = (event: MouseEvent): Element | null => {
    const { target } = event
    return target instanceof Element ? target.closest('[data-model-flyout]') : null
  }
  // The first entry the pointer reaches opens its flyout. Another entry's row
  // replaces it, and reaching the same row again reopens a pick its own close
  // took away — landing on a row reports no enter, so the open is decided here.
  // When the pointer meets no marker nothing is decided here at all: the pick's
  // region below, not one element under the pointer, is what keeps it alive.
  const onPointerOver = (event: MouseEvent): void => {
    const owner = flyoutOwner(event)
    if (owner === null) return
    setFlyoutKey(owner.getAttribute('data-model-flyout'))
  }
  // A leave keeps the pick for its grace: the next position is what decides.
  // The sweep below records it, before React's handlers run.
  const onPointerOut = (event: MouseEvent): void => {
    if (flyoutOwner(event) === null) return
    armFlyoutClose()
  }
  // A press outside the pick closes it before the click lands, so the click
  // cannot act on a row the pointer has already left. A press inside the pick —
  // its flyout, the row that opened it, or the panel it belongs to — leaves it
  // to the click.
  const onPress = (event: MouseEvent): void => {
    if (flyoutKey === null) return
    if (event.target instanceof Element
      && event.target.closest('[data-model-flyout], [data-model-detail-panel]') !== null) return
    cancelFlyoutClose()
    setFlyoutKey(null)
  }
  // The grace is the only automatic close of the pick. Enter and leave report
  // the one element under the pointer, while the region that keeps the pick
  // open is the row, the panel, the flyout, and the band joining them; passing
  // from one box to the next reports a leave with no destination, which cannot
  // be told apart from leaving the card. The leave therefore only arms this
  // grace, an event that finds the pointer still inside the region cancels it
  // again, and a close that runs out re-tests the position it was armed from.
  const { arm: armFlyoutClose, cancel: cancelFlyoutClose } = usePointerGrace(() => {
    const point = pointerAt.current
    if (point !== null && withinFlyout(point)) return
    setFlyoutKey(null)
  })
  // A pick that is already closed has no grace of its own left to run.
  useEffect(() => {
    if (flyoutKey !== null) cancelFlyoutClose()
  }, [flyoutKey, cancelFlyoutClose])
  // The continuous half of the reachability fix, and the reason a leave never
  // closes the pick on its own. The pick is docked beyond the model card, so
  // reaching it crosses the card — rows report themselves as entered, and no
  // enter or leave ever names both ends of that journey. Each interaction is
  // read against the whole region instead, for as long as this picker shows a
  // pick: inside it cancels a pending close (or reopens a pick that just
  // closed), and outside it starts one. A capture listener, so the very same
  // event that reports a row entered also settles the pick before React's own
  // handlers take that row as the previewed model.
  useEffect(() => {
    if (!open || flyoutRef.current === null) return
    const onInteraction = (event: MouseEvent): void => {
      trackPointer(event)
      if (flyoutRef.current === null) return
      const point = pointerAt.current
      if (point !== null && withinFlyout(point)) {
        setFlyoutKey(flyoutKey ?? flyoutRef.current.getAttribute('data-model-flyout') ?? null)
        cancelFlyoutClose()
        return
      }
      // A leave is where the old element stops being under the pointer, not
      // where the pointer went: the sweep decides on the move that follows.
      if (flyoutKey !== null && event.type !== 'mouseout') armFlyoutClose()
    }
    document.addEventListener('mousemove', onInteraction, true)
    document.addEventListener('mouseover', onInteraction, true)
    document.addEventListener('mouseout', onInteraction, true)
    return () => {
      document.removeEventListener('mousemove', onInteraction, true)
      document.removeEventListener('mouseover', onInteraction, true)
      document.removeEventListener('mouseout', onInteraction, true)
    }
  })
  useEffect(() => {
    if (!open) return
    // A body portal is outside the trigger subtree, so the card is checked too.
    const closeOutside = (event: MouseEvent): void => {
      const inside = (node: Element | null): boolean => node?.contains(event.target as Node) === true
      if (inside(rootRef.current) || inside(menuRef.current)) return
      cancelFlyoutClose()
      setFlyoutKey(null)
      setOpen(false)
    }
    // WebKit touch taps on non-clickable areas dispatch pointerdown without mousedown.
    document.addEventListener('pointerdown', onPress)
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('mousedown', onPress)
    document.addEventListener('mousedown', closeOutside)
    document.addEventListener('mouseover', onPointerOver)
    document.addEventListener('mouseout', onPointerOut)
    document.addEventListener('mousemove', trackPointer)
    return () => {
      document.removeEventListener('pointerdown', onPress)
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('mousedown', onPress)
      document.removeEventListener('mousedown', closeOutside)
      document.removeEventListener('mouseover', onPointerOver)
      document.removeEventListener('mouseout', onPointerOut)
      document.removeEventListener('mousemove', trackPointer)
    }
  })

  useLayoutEffect(() => {
    if (!showSearch) {
      setQuery('')
      setHighlightedIndex(null)
    }
  }, [showSearch])

  // Pane switches unmount the focused row; restore focus inside the menu so
  // keyboard navigation remains available.
  const paneFocus = useRef<'drill' | DrilledPane | null>(null)
  // Whether the next row focus is the surface restoring the keyboard on its
  // own. Opening a pane should not also open a row's detail panel; only a
  // pointer or the person's own keys do.
  const restoredFocus = useRef(false)
  const previousShowSearch = useRef(showSearch)
  useEffect(() => {
    const changedSearchMode = previousShowSearch.current !== showSearch
    previousShowSearch.current = showSearch
    const intent = paneFocus.current ?? (changedSearchMode && pane.kind === 'model' ? 'drill' : null)
    paneFocus.current = null
    if (!open || intent === null) return
    if (intent === 'drill') {
      if (pane.kind === 'detail') {
        // A detail pane places its own initial focus (autoFocus commits before
        // this effect); otherwise the surface keeps the menu's keys reachable.
        if (menuRef.current?.contains(document.activeElement) !== true) (menuRef.current ?? triggerRef.current)?.focus()
        return
      }
      if (pane.kind === 'model' && showSearch && !isMobileDevice()) {
        searchRef.current?.focus()
        return
      }
      // The checked row is the value in use; a pane without one opens on its
      // first row.
      const checked = menuRef.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]:not([disabled])')
      const target = checked ?? itemRefs.current.find(item => item !== null && !item.disabled)
      // Rows a selection in flight disabled cannot take the keyboard; the
      // trigger does, so the card's keys still reach the menu.
      restoredFocus.current = true
      ;(target ?? triggerRef.current)?.focus()
      restoredFocus.current = false
      return
    }
    const cell = intent.kind === 'detail'
      ? Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[data-model-menu-pane]') ?? [])
        .find(button => button.dataset.modelMenuPane === intent.pane.key)
      : itemRefs.current[intent.kind === 'effort' ? 1 : 0]
    ;(cell !== null && cell !== undefined && !cell.disabled ? cell : triggerRef.current)?.focus()
  }, [open, pane, showSearch])

  useEffect(() => {
    const viewport = groupsRef.current
    if (viewport === null) return
    return observeStickyMenuGroups(viewport)
  }, [available, open, pane, filteredGroups])

  useLayoutEffect(() => {
    if (open && pane.kind === 'model' && activeModelIndex >= 0) {
      itemRefs.current[activeModelIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, pane, activeModelIndex, visibleModels])

  const changeQuery = useCallback((next: string): void => {
    setQuery(next)
    setHighlightedIndex(0)
    // The row under the pointer is gone once the list is re-filtered.
    setPreview(null)
    setFlyoutKey(null)
  }, [])
  const updateQuery = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    changeQuery(event.target.value)
  }, [changeQuery])
  const dismissToast = useCallback((): void => { setToast(null) }, [])

  if (!available) return null

  const show = (): void => {
    setSelectionFocus(false)
    triggerRef.current?.focus()
    setQuery('')
    setHighlightedIndex(null)
    setPreview(null)
    setFlyoutKey(null)
    if (currentChoice === undefined) paneFocus.current = 'drill'
    setPane(currentChoice === undefined ? MODEL_PANE : ROOT_PANE)
    setOpen(true)
    reload()
  }

  const close = (restoreFocus = false): void => {
    setOpen(false)
    setPane(ROOT_PANE)
    setPreview(null)
    setFlyoutKey(null)
    if (restoreFocus) queueMicrotask(() => { triggerRef.current?.focus() })
  }

  const closeAfterSelection = (): void => {
    setSelectionFocus(true)
    close(true)
  }

  const drill = (next: DrilledPane): void => {
    setQuery('')
    setHighlightedIndex(null)
    setPreview(null)
    setFlyoutKey(null)
    paneFocus.current = 'drill'
    setPane(next)
  }

  /** Leave a drilled pane for the root one, handing the keyboard back to its cell. */
  const back = (from: DrilledPane): void => {
    setFlyoutKey(null)
    paneFocus.current = from
    setPane(ROOT_PANE)
  }

  const controls: ModelMenuControls = {
    locked: locked || busy,
    dismiss: () => {
      close()
      triggerRef.current?.focus()
    },
    reportFailure: (message) => { setToast({ seq: ++toastSeq.current, text: message }) },
  }

  const moveFocus = (offset: number): void => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(
      'button[role="menuitem"]:not([disabled]), button[role="menuitemradio"]:not([disabled]), button[role="switch"]:not([disabled])',
    ) ?? [])
    if (items.length === 0) return
    const active = items.findIndex(item => item === document.activeElement)
    // Focus outside the rows (the trigger, which keeps it while the menu
    // opens) enters at the end the step comes from: the first row forward,
    // the last row backward.
    const next = active === -1
      ? (offset > 0 ? 0 : items.length - 1)
      : (active + offset + items.length) % items.length
    items[next]?.focus()
  }

  const onRootKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      // Escape backs out of a drilled pane first, then closes.
      if (pane.kind === 'detail' || (pane.kind !== 'root' && currentChoice !== undefined)) back(pane)
      else close(true)
      return
    }
    if (!open) return
    if (pane.kind === 'detail' && event.key === 'Tab') {
      event.preventDefault()
      close(true)
      return
    }
    if (pane.kind === 'model' && showSearch && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      if (!busy && visibleModels.length > 0) {
        const direction = event.key === 'ArrowDown' ? 1 : -1
        const next = (activeModelIndex + direction + visibleModels.length) % visibleModels.length
        setHighlightedIndex(next)
        // The search field keeps focus, so the detail panel follows the
        // highlight instead of a row's focus event. The modulo keeps `next`
        // inside the non-empty list.
        const target = visibleModels[next]
        previewModel(target.provider, target.model)
        searchRef.current?.focus()
      }
      return
    }
    if (pane.kind === 'model' && showSearch && event.target instanceof HTMLInputElement
      && (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey))) {
      if (event.key === 'Tab' && visibleModels.length === 0) return
      event.preventDefault()
      const highlighted = visibleModels[activeModelIndex]
      if (!busy && highlighted !== undefined) choose(highlighted)
      return
    }
    // Tab settles like Enter and Shift+Tab leaves like Escape, so the menu's
    // keys mean what they mean in the composer. Both are consumed: the card
    // keeps the browser's focus traversal out while it is open.
    if (event.key === 'Tab') {
      if (event.shiftKey) {
        event.preventDefault()
        if (pane.kind !== 'root' && currentChoice !== undefined) back(pane)
        else close(true)
        return
      }
      // Settling activates the row the keyboard is on; with focus still on the
      // trigger, Tab enters the menu at the value in use instead. Any other
      // control inside the card (a retry button) keeps the browser's traversal,
      // so the keystroke stays unconsumed there.
      const focused = document.activeElement
      const rows = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not([disabled]), button[role="menuitemradio"]:not([disabled]), button[role="switch"]:not([disabled])',
      ) ?? [])
      if (focused instanceof HTMLButtonElement && rows.includes(focused)) {
        event.preventDefault()
        focused.click()
        return
      }
      if (focused !== triggerRef.current) return
      event.preventDefault()
      if (pane.kind === 'model' && showSearch) {
        setHighlightedIndex(null)
        searchRef.current?.focus()
        return
      }
      const checked = menuRef.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]:not([disabled])')
      ;(checked ?? rows.find(item => !item.disabled))?.focus()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveFocus(event.key === 'ArrowDown' ? 1 : -1)
    }
  }

  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    // Clicking explanation text can clear focus without leaving its page.
    if (pane.kind === 'detail' && event.relatedTarget === null) return
    if (event.relatedTarget instanceof Node && (
      rootRef.current?.contains(event.relatedTarget) === true
      || menuRef.current?.contains(event.relatedTarget) === true
    )) return
    close()
  }

  const settleSelection = (result: Awaited<ReturnType<ModelSelectInjected['select']>>): void => {
    if (result === undefined) return
    if (result.ok) {
      if (rootRef.current !== null) closeAfterSelection()
      return
    }
    const { error } = result
    report(error.code === 'session/writer-held'
      ? t('error.sessionInUse')
      : t('error.action', { message: `${error.code}: ${error.message}` }))
  }

  const submit = (selection: ModelSelection): void => {
    lastActionRef.current = 'select'
    // Disabled option rows cannot retain focus while a selection is pending.
    setSelectionFocus(true)
    triggerRef.current?.focus()
    void select(selection).then(settleSelection)
  }

  /**
   * A provider group the Host advertises before its credential exists: ask for
   * the product sign-in, wait for the route to become selectable, then submit.
   * Compositions without a sign-in surface fall through to the Host's refusal.
   * A rejected pick leaves the card and its flyout as they were, so another
   * group can be tried without reopening the menu.
   * @param selection - the picked model.
   */
  const chooseAfterSignIn = (selection: ModelSelection): void => {
    if (requestSignIn === undefined || waitForSignedInModel === undefined) {
      submit(selection)
      return
    }
    setSelectionFocus(true)
    triggerRef.current?.focus()
    setFlyoutKey(null)
    setSignInPending(true)
    void (async () => {
      try {
        const signedIn = await requestSignIn()
        // A welcome page can end with a stored credential instead of a session,
        // so a declined login still gets a short window for the route to appear.
        const ready = await waitForSignedInModel(selection, signedIn ? undefined : 3_000)
        if (!ready) {
          report(signedIn ? t('error.signInUnavailable') : t('error.signInCancelled'))
          return
        }
        submit(selection)
      } catch (error) {
        report(t('error.action', { message: error instanceof Error ? error.message : String(error) }))
      } finally {
        setSignInPending(false)
      }
    })()
  }

  const choose = (selection: ModelSelection, requiresSignIn = false): void => {
    if (state.current?.provider === selection.provider && state.current.model === selection.model) {
      closeAfterSelection()
      return
    }
    if (requiresSignIn) chooseAfterSignIn(selection)
    else submit(selection)
  }

  const chooseEffort = (effort: string | undefined): void => {
    if (state.current === null) return
    if (effectiveEffort === effort) {
      closeAfterSelection()
      return
    }
    const selection: ModelSelection = {
      provider: state.current.provider,
      model: state.current.model,
      ...effort === undefined ? {} : { reasoningEffort: effort },
    }
    if (currentChoice?.group.requiresSignIn === true) chooseAfterSignIn(selection)
    else submit(selection)
  }

  const waiting = currentChoice === undefined && state.status === 'loading'
  const modelLabel = waiting
    ? t('trigger.loading')
    : currentChoice?.model.name
      ?? t('trigger.fallback')
  const triggerLabel = effortLabel === undefined ? modelLabel : `${modelLabel} · ${effortLabel}`
  const triggerAria = waiting
    ? t('trigger.loading')
    : currentChoice === undefined
      ? t('trigger.selectAria')
      : effortLabel === undefined
        ? t('trigger.aria', { model: modelLabel })
        : t('trigger.ariaEffort', { model: modelLabel, effort: effortLabel })
  const renderModelLabel = (
    provider: ModelLabelOwner['provider'], model: ModelLabelOwner['model'],
    placement: ModelLabelOwner['placement'], selected: boolean,
  ) => {
    const owner: ModelLabelOwner = { provider, model, placement, selected }
    return (
      <span data-provider-id={provider.id} data-model-id={model.id}>
        {renderLabel === undefined ? defaultModelLabel(owner, resolveText) : renderLabel(owner)}
      </span>
    )
  }
  let itemIndex = 0
  let modelIndex = 0
  const itemRef = () => {
    const at = itemIndex++
    return (node: HTMLButtonElement | null) => { itemRefs.current[at] = node }
  }

  return (
    <div
      ref={rootRef}
      className={css.root}
      onKeyDown={onRootKeyDown}
      onBlur={onBlur}
      onMouseDown={(event) => {
        // WebKit blurs a focused row before click unless the button's mousedown
        // keeps focus. Pressing non-focusable card content (a provider heading,
        // padding, status text) would move focus to the body and close the card
        // through onBlur; other focusable controls, which plugin options may
        // render, keep their default focus, and a detail pane keeps the default
        // so its prose stays selectable.
        const { target } = event
        if (target instanceof Element && (
          target.closest('button') !== null
          || (pane.kind !== 'detail' && menuRef.current?.contains(target) === true
            && target.closest('a[href], input, select, textarea, [role="button"], [contenteditable], [tabindex]') === null)
        )) event.preventDefault()
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={css.trigger}
        style={anchorStyle}
        aria-label={triggerAria}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        title={triggerLabel}
        aria-busy={busy}
        data-selection-focus={selectionFocus ? '' : undefined}
        onBlur={() => { setSelectionFocus(false) }}
        disabled={locked}
        onClick={() => {
          if (open) {
            close(true)
          } else {
            show()
          }
        }}
      >
        <IconDataOutlineRegular className={css.triggerIcon} size={16} />
        <span className={css.triggerLabel}>
          {currentChoice === undefined ? modelLabel : renderModelLabel(currentChoice.group.provider, currentChoice.model, 'trigger', true)}
        </span>
        {effortLabel !== undefined && <span className={css.triggerEffort}>{effortLabel}</span>}
        {busy
          ? <StateDot state="ongoing" />
          : <IconChevronDownOutlineRegular className={clsx(css.chevron, open && css.chevronOpen)} />}
      </button>

      {/* Portaled to body (Menu primitive's portal mode) so the sidebar and
          column overflow clips cannot crop the card; synthetic events still
          bubble through this React subtree, keeping onKeyDown/onBlur live. */}
      {open && createPortal(
        <MenuSurface
          ref={menuRef}
          data-model-menu=""
          tabIndex={pane.kind === 'detail' ? -1 : undefined}
          id={`${id}-menu`}
          className={clsx(css.menu, (pane.kind === 'root' || pane.kind === 'detail') && css.settingsMenu)}
          style={anchorStyle}
          // A detail pane holds plugin controls and prose, not menu items.
          role={pane.kind === 'model' || pane.kind === 'detail' ? 'group' : 'menu'}
          aria-label={pane.kind === 'detail' ? pane.pane.title : t('menu.aria')}
          aria-busy={state.status === 'loading' || busy}
        >
          {pane.kind === 'root' && (
            <>
              <button ref={itemRef()} type="button" role="menuitem" className={css.cell} onClick={() => { drill(MODEL_PANE) }}>
                <span className={css.cellLabel}>{t('menu.model')}</span>
                <span className={css.cellValue}>
                  {currentChoice === undefined ? modelLabel : renderModelLabel(currentChoice.group.provider, currentChoice.model, 'menu', true)}
                </span>
                <IconChevronRightOutlineRegular className={css.cellChevron} />
              </button>
              {renderAfterModel?.({ ...controls, openPane: (pane) => { drill({ kind: 'detail', pane }) } })}
              {/* No hover on a phone or tablet, so the rows the model detail
                  panel would carry stay in the root menu for the selection.
                  selectedIndex is -1 when the current model is not in the catalog. */}
              {mobile && selectedIndex >= 0 && renderDetails?.({
                ...controls,
                provider: currentChoice.group.id,
                model: currentChoice.model.id,
                flyout: '',
                openPane: (pane) => { drill({ kind: 'detail', pane }) },
              })}
              {reasoning !== undefined && (
                <button ref={itemRef()} type="button" role="menuitem" className={css.cell} onClick={() => { drill(EFFORT_PANE) }}>
                  <span className={css.cellLabel}>{t('menu.effort')}</span>
                  <span className={css.cellValue}>{effortLabel}</span>
                  <IconChevronRightOutlineRegular className={css.cellChevron} />
                </button>
              )}
              {renderOptions?.({ ...controls, openPane: (pane) => { drill({ kind: 'detail', pane }) } })}
            </>
          )}

          {pane.kind === 'model' && (
            <>
              {showSearch && <div className={css.searchRow}>
                <Input
                  ref={searchRef}
                  className={clsx(css.search, query !== '' && css.searchWithQuery)}
                  type="text"
                  role="searchbox"
                  aria-label={t('search.placeholder')}
                  aria-controls={`${id}-models`}
                  aria-activedescendant={activeModelIndex < 0 ? undefined : `${id}-model-${activeModelIndex}`}
                  placeholder={t('search.placeholder')}
                  value={query}
                  readOnly={busy}
                  onChange={updateQuery}
                />
                {query !== '' && (
                  <button
                    type="button"
                    className={css.searchClear}
                    aria-label={t('search.clear')}
                    disabled={busy}
                    onClick={() => {
                      changeQuery('')
                      searchRef.current?.focus()
                    }}
                  >
                    <IconCloseFillRegular />
                  </button>
                )}
              </div>}
              {state.status === 'loading' && (
                <div className={css.status}>{t('status.loading')}</div>
              )}
              {state.error !== null && lastActionRef.current === 'load' && (
                <div className={css.error}>
                  <span>{t('error.action', { message: state.error })}</span>
                  <button type="button" className={css.retry} onClick={reload}>{t('retry')}</button>
                </div>
              )}
              {state.failures.map(failure => (
                <div className={css.warning} key={failure.id}>
                  <span>{t('warning.groupLoad', { name: failure.id === 'deepseek-account' ? t('provider.account') : failure.name, message: failure.message })}</span>
                  <button type="button" className={css.retry} onClick={reload}>{t('retry')}</button>
                </div>
              ))}
              <div
                ref={groupsRef}
                id={`${id}-models`}
                className={clsx(css.groups, 'scrollable')}
                role="menu"
                aria-label={t('menu.model')}
                hidden={filteredGroups.length === 0}
              >
                {filteredGroups.map((group) => {
                  return (
                    <MenuGroup key={group.id} label={group.provider.name}>
                      {group.models.map((model) => {
                        const index = modelIndex++
                        const selected = state.current?.provider === group.id && state.current.model === model.id
                        const previewed = preview?.provider === group.id && preview.model === model.id
                        return (
                          <button
                            ref={itemRef()}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            id={`${id}-model-${index}`}
                            tabIndex={showSearch ? -1 : 0}
                            onFocus={() => {
                              setHighlightedIndex(index)
                              if (!restoredFocus.current) previewModel(group.id, model.id)
                            }}
                            data-highlighted={index === activeModelIndex ? '' : undefined}
                            // Marks the anchor the detail panel hangs off; at
                            // most one row carries it, so the panel tracks the
                            // row the pointer (or the keyboard) is on.
                            data-model-detail={previewed ? '' : undefined}
                            onMouseEnter={busy ? undefined : () => { previewModel(group.id, model.id) }}
                            className={clsx(
                              css.option, css.modelOption, selected && css.selected, index === activeModelIndex && css.optionActive,
                            )}
                            onMouseMove={busy || index === activeModelIndex ? undefined : () => {
                              if (showSearch) setHighlightedIndex(index)
                              else itemRefs.current[index]?.focus()
                            }}
                            key={model.id}
                            title={model.name}
                            disabled={busy}
                            onClick={() => { choose({ provider: group.id, model: model.id }, group.requiresSignIn === true) }}
                          >
                            <span className={css.optionCopy}>
                              <span className={css.modelName}>{renderModelLabel(group.provider, model, 'option', selected)}</span>
                              {group.requiresSignIn === true && requestSignIn !== undefined
                                ? <Tag className={css.badge} tone="info">{t('option.signInRequired')}</Tag>
                                : null}
                            </span>
                            <span className={css.check}>
                              {pending?.provider === group.id && pending.model === model.id
                                ? <StateDot state="ongoing" />
                                : selected ? <IconCheckOutlineRegular /> : null}
                            </span>
                          </button>
                        )
                      })}
                    </MenuGroup>
                  )
                })}
              </div>
              {state.status === 'ready' && filteredGroups.length === 0 && (
                <div className={css.empty} role="status">{t(choices.length === 0 ? 'empty.models' : 'search.empty')}</div>
              )}
            </>
          )}

          {pane.kind === 'effort' && (
            <>
              {state.error !== null && lastActionRef.current === 'load' && (
                <div className={css.error}>
                  <span>{t('error.action', { message: state.error })}</span>
                  <button type="button" className={css.retry} onClick={reload}>{t('action.reload')}</button>
                </div>
              )}
              <div className={clsx(css.groups, 'scrollable')}>
                {effortChoices.length === 0
                  ? <div className={css.empty}>{t('empty.efforts')}</div>
                  : effortChoices.map(level => (
                    <button
                      ref={itemRef()}
                      type="button"
                      role="menuitemradio"
                      aria-checked={effectiveEffort === level.effort}
                      className={clsx(css.option, effectiveEffort === level.effort && css.selected)}
                      key={level.key}
                      disabled={busy}
                      onClick={() => { chooseEffort(level.effort) }}
                    >
                      <span className={css.optionCopy}>
                        <span className={css.modelName}>{level.label}</span>
                      </span>
                      <span className={css.check}>
                        {pending !== null && pending.provider === state.current?.provider
                          && pending.model === state.current.model && pending.reasoningEffort === level.effort
                          ? <StateDot state="ongoing" />
                          : effectiveEffort === level.effort ? <IconCheckOutlineRegular /> : null}
                      </span>
                    </button>
                  ))}
              </div>
            </>
          )}
          {pane.kind === 'detail' && (
            <div className={clsx(css.groups, 'scrollable')}>
              {renderPane?.(pane.pane.key, { ...controls, target: pane.pane.target })}
            </div>
          )}
          {/* Docked beside the previewed row (CSS anchor positioning on
              data-model-detail), outside the card's flow: the card keeps its
              width and the panel is never clipped by its scroll area. The
              panel is the box the pick beside it is measured against. */}
          {pane.kind === 'model' && previewChoice !== undefined && (
            <div
              ref={panelRef}
              className={css.detail}
              role="group"
              aria-label={previewChoice.model.name}
              data-model-detail-panel=""
            >
              <div className={css.detailSurface} />
              <div className={css.detailBody}>
                <div className={css.detailHeading}>
                  <span className={css.detailName}>{previewChoice.model.name}</span>
                  {previewChoice.model.badge !== undefined && (
                    <Tag className={css.badge} tone={previewChoice.model.badge.tone}>
                      {resolveText(previewChoice.model.badge.text)}
                    </Tag>
                  )}
                </div>
                {previewChoice.model.description !== undefined && (
                  <p className={css.detailDescription}>{previewChoice.model.description}</p>
                )}
                <dl className={css.detailFacts}>
                  <div className={css.detailFact}>
                    <dt>{t('detail.provider')}</dt>
                    <dd>{previewChoice.group.provider.name}</dd>
                  </div>
                  <div className={css.detailFact}>
                    <dt>{t('detail.modelId')}</dt>
                    <dd className={css.detailModelId} title={previewChoice.model.id}>{previewChoice.model.id}</dd>
                  </div>
                </dl>
                <div className={css.detailActions}>
                  {renderDetails?.({
                    ...controls,
                    provider: previewChoice.group.id,
                    model: previewChoice.model.id,
                    flyout: flyoutKey ?? '',
                    openPane: (next) => { drill({ kind: 'detail', pane: next }) },
                  })}
                </div>
              </div>
              {/* The open entry's quick pick: beside the panel while there is
                  room, otherwise under or over it, never across the model
                  list. It hangs off the panel rather than off the row that
                  opened it: a box placed against the row would cover the panel
                  it belongs to, and a box under the row has no room — the row
                  is the panel's last one. It carries its own marker as the row
                  does, so the pointer can cross between them, and it
                  lives inside the panel's box so the pointer region around the
                  two cards is one subtree. Its place comes from the panel's own
                  box (`placePick`), not from CSS anchor positioning: a name that
                  cannot be resolved there leaves the box at the viewport's
                  corner, which is where a pick must never appear. */}
              {detailFlyoutKey !== null && (
                <div
                  ref={flyoutRef}
                  className={css.detailFlyout}
                  style={flyoutPlacement === null ? undefined : {
                    left: flyoutPlacement.left,
                    top: flyoutPlacement.top,
                    ...flyoutPlacement.maxHeight === undefined ? {} : { maxHeight: flyoutPlacement.maxHeight },
                  }}
                  data-model-flyout={detailFlyoutKey}
                  data-pending={flyoutPlacement === null ? '' : undefined}
                  aria-label={t('flyout.aria', { name: previewChoice.model.name })}
                  onMouseEnter={() => {
                    setFlyoutKey(detailFlyoutKey)
                    cancelFlyoutClose()
                  }}
                >
                  {renderFlyout?.(detailFlyoutKey, {
                    ...controls,
                    provider: previewChoice.group.id,
                    model: previewChoice.model.id,
                    target: { provider: previewChoice.group.id, model: previewChoice.model.id },
                    flyout: detailFlyoutKey,
                    openPane: (next) => { drill({ kind: 'detail', pane: next }) },
                  })}
                </div>
              )}
            </div>
          )}
        </MenuSurface>,
        document.body,
      )}
      {toast !== null && (
        <Toast
          key={toast.seq}
          text={toast.text}
          icon={<IconWarningOutlineRegular />}
          anchor={rootRef.current?.closest<HTMLElement>('[data-composer-card]') ?? null}
          onDone={dismissToast}
        />
      )}
    </div>
  )
}

/**
 * The composer's model seat (`conversation.input.model`): the picker over the
 * session's shared directory, with the seat's child renderers passed through.
 * @param props - owner share (locked), injected directory face, locale seat and child slots.
 * @returns the picker.
 */
export function ModelSelect(
  {
    locked, available, directory, load, select, requestSignIn, waitForSignedInModel, resolveText, t, renderSlot, useMobile,
  }:
  ModelSelectInjected & Pick<PropsRuntime<'conversation.input.model'>, 'locked' | 'useMobile'> & PropsLocale<'model'>
    & Omit<PropsRenderSlots<
      | 'conversation.input.model.label'
      | 'conversation.input.model.afterModel'
      | 'conversation.input.model.details'
      | 'conversation.input.model.detail.flyout'
      | 'conversation.input.model.options'
      | 'conversation.input.model.pane'
    >, 'SessionProvider'>,
) {
  const state = useSyncExternalStore(
    fn => directory.subscribe(fn),
    () => directory.getSnapshot(),
  )
  // FORK DIVERGENCE: `ModelPicker` is memoised, so the six child slot renderers
  // are memoised here as well — an inline arrow would invalidate the picker on
  // every parent render (react-perf/jsx-no-new-function-as-prop).
  const renderLabel = useCallback((owner: ModelLabelOwner) => renderSlot('conversation.input.model.label', owner, {
    fallback: defaultModelLabel(owner, resolveText),
  }), [renderSlot, resolveText])
  const renderAfterModel = useCallback((owner: ModelMenuOptions) => renderSlot('conversation.input.model.afterModel', owner), [renderSlot])
  const renderDetails = useCallback((owner: ModelDetailOwner) => renderSlot('conversation.input.model.details', owner), [renderSlot])
  const renderFlyout = useCallback((key: string, owner: ModelDetailFlyoutOwner) => (
    renderSlot('conversation.input.model.detail.flyout', owner, { entryKey: key })
  ), [renderSlot])
  const renderOptions = useCallback((owner: ModelMenuOptions) => renderSlot('conversation.input.model.options', owner), [renderSlot])
  const renderPane = useCallback((key: string, controls: ModelMenuPaneOptions) => (
    renderSlot('conversation.input.model.pane', controls, { entryKey: key })
  ), [renderSlot])
  return (
    <ModelPicker
      state={state}
      load={load}
      select={select}
      available={available}
      locked={locked}
      requestSignIn={requestSignIn}
      waitForSignedInModel={waitForSignedInModel}
      resolveText={resolveText}
      t={t}
      useMobile={useMobile}
      renderLabel={renderLabel}
      renderAfterModel={renderAfterModel}
      renderDetails={renderDetails}
      renderFlyout={renderFlyout}
      renderOptions={renderOptions}
      renderPane={renderPane}
    />
  )
}

// FORK DIVERGENCE: expose the conversation picker to surfaces outside this
// seat so they render THIS component instead of a second model menu. The
// assistant's chat composer consumes it through `renderFactorySlot`; the
// factory never touches the session store, so any surface can hand it its own
// directory snapshot.
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /**
     * The composer model picker over a caller-supplied directory snapshot:
     * trigger, two-level root menu, provider-grouped search list, badges,
     * effort rows and the product sign-in gate, all the conversation seat's.
     */
    'model.select': {
      scope: 'root'
      props: ModelPickerInputs
      inject: Pick<ModelSelectInjected, 'resolveText'>
      locale: 'model'
    }
  }
}

/**
 * Factory component over the same picker.
 * @param props - caller inputs plus the framework locale and inject seats.
 * @returns the picker.
 */
export function ModelPickerFactory(props: FactoryComponentPropsOf<'model.select'>) {
  return <ModelPicker {...props} />
}
