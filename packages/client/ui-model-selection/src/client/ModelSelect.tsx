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
 * them. The flyout hangs below its row and moves above it when the viewport's
 * end is too close — it never crosses back over the model list. It takes the
 * panel's own width, so it lines up with the panel edge to edge. The panel is
 * hover-only, so phones and tablets keep those rows in the root menu for the
 * current selection instead, with no flyout.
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
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent, type FocusEvent, type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import type { ModelReasoningEffort, ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCloseFillRegular,
  IconDataOutlineRegular, IconWarningOutlineRegular, Input, isMobileDevice, StateDot, Tag, Toast,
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
  const effortChoices = useMemo<readonly EffortChoice[]>(() => reasoning === undefined
    ? []
    : [
      ...reasoning.defaultEffort === undefined
        ? [{ key: 'provider-default', effort: undefined, label: t('effort.providerDefault') }]
        : [],
      ...reasoning.efforts.map((effort: ModelReasoningEffort) => ({
        key: `effort:${effort.id}`,
        effort: effort.id,
        label: effort.name,
      })),
    ], [reasoning, t])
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
      setFlyoutKey(null)
      return { provider, model }
    })
  }

  // A flyout stays open while the pointer is inside the row that opened it or
  // the flyout itself, so the pointer can travel the gap between them. Both
  // carry data-model-flyout with the open entry's key.
  const flyoutOwner = (event: MouseEvent): Element | null => {
    const { target } = event
    return target instanceof Element ? target.closest('[data-model-flyout]') : null
  }
  // The element the pointer was last inside, across both events: a leave is
  // decided against where the pointer actually went, not only against the
  // leave's own related target (which a leave for a child, a window edge, or
  // a synthetic event may omit).
  const flyoutFrom = useRef<Element | null>(null)
  // The first entry the pointer reaches opens its flyout; entering another
  // entry's row replaces it, and leaving every marked element closes it.
  const onPointerOver = (event: MouseEvent): void => {
    const owner = flyoutOwner(event)
    flyoutFrom.current = owner
    setFlyoutKey(owner === null ? null : owner.getAttribute('data-model-flyout'))
  }
  const onPointerOut = (event: MouseEvent): void => {
    const owner = flyoutOwner(event)
    if (owner === null) return
    flyoutFrom.current = null
    // Only a destination that is not the open entry itself (a point inside
    // the row, the panel, or the flyout) closes it. A destination the entry
    // leads to — the flyout it opened, or one of its rows — keeps it open, and
    // so does a leave without a destination: the press that follows settles
    // that case.
    const { relatedTarget } = event
    if (relatedTarget instanceof Node && owner.contains(relatedTarget)) return
    const next = relatedTarget instanceof Element ? relatedTarget.closest('[data-model-flyout]') : null
    if (next?.getAttribute('data-model-flyout') === owner.getAttribute('data-model-flyout')) return
    if (relatedTarget === null) return
    setFlyoutKey(null)
  }
  // A press decides with the element the pointer was last inside: one that
  // lands elsewhere closes the flyout before the click, so the click cannot
  // act on a row the pointer has already left.
  const onPress = (event: MouseEvent): void => {
    if (flyoutFrom.current === null) return
    if (event.target instanceof Node && flyoutFrom.current.contains(event.target)) return
    flyoutFrom.current = null
    setFlyoutKey(null)
  }

  useEffect(() => {
    if (!open) return
    // A body portal is outside the trigger subtree, so the card is checked too.
    const closeOutside = (event: MouseEvent): void => {
      const inside = (node: Element | null): boolean => node?.contains(event.target as Node) === true
      if (inside(rootRef.current) || inside(menuRef.current)) return
      flyoutFrom.current = null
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
    return () => {
      document.removeEventListener('pointerdown', onPress)
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('mousedown', onPress)
      document.removeEventListener('mousedown', closeOutside)
      document.removeEventListener('mouseover', onPointerOver)
      document.removeEventListener('mouseout', onPointerOut)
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

  const changeQuery = (next: string): void => {
    setQuery(next)
    setHighlightedIndex(0)
    // The row under the pointer is gone once the list is re-filtered.
    setPreview(null)
    setFlyoutKey(null)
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
                  onChange={(event) => { changeQuery(event.target.value) }}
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
                            className={clsx(
                              css.option, css.modelOption, selected && css.selected, index === activeModelIndex && css.optionActive,
                            )}
                            onMouseEnter={busy ? undefined : () => { previewModel(group.id, model.id) }}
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
          {/* Sits beside the previewed row (CSS anchor positioning on
              data-model-detail), outside the card's flow: the card keeps its
              width and the panel is never clipped by its scroll area. */}
          {pane.kind === 'model' && previewChoice !== undefined && (
            <div className={css.detail} role="group" aria-label={previewChoice.model.name} data-model-detail-panel="">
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
              {/* The open entry's quick pick, beside the panel and beside the row
                  that opened it: the row carries the same data-model-flyout, so
                  the pointer can travel from one to the other without closing
                  it. It lives inside the panel's box because the panel scopes
                  the anchor name to its own subtree — a flyout outside that
                  scope cannot see the row it must answer for. */}
              {detailFlyoutKey !== null && (
                <div
                  className={css.detailFlyout}
                  data-model-flyout={detailFlyoutKey}
                  aria-label={t('flyout.aria', { name: previewChoice.model.name })}
                  onMouseEnter={() => { setFlyoutKey(detailFlyoutKey) }}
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
          onDone={() => { setToast(null) }}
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
      renderLabel={owner => renderSlot('conversation.input.model.label', owner, {
        fallback: defaultModelLabel(owner, resolveText),
      })}
      renderAfterModel={owner => renderSlot('conversation.input.model.afterModel', owner)}
      renderDetails={owner => renderSlot('conversation.input.model.details', owner)}
      renderFlyout={(key, owner) => renderSlot('conversation.input.model.detail.flyout', owner, { entryKey: key })}
      renderOptions={owner => renderSlot('conversation.input.model.options', owner)}
      renderPane={(key, controls) => renderSlot('conversation.input.model.pane', controls, { entryKey: key })}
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
