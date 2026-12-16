/**
 * Root-owned frame measurement, panel preferences, and presentation reports.
 * The registration supplies a fresh store, binds its actions to ctx.layout,
 * and saves its width preferences.
 */
import { defineStore, type EngineStoreHandle, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { MODE_DEFAULT, type AppModeId } from './modes.ts'
import type { MainPanelId } from './service.ts'
import {
  clampWidth, RIGHTBAR_DEFAULT_RATIO, RIGHTBAR_MAX_RATIO, RIGHTBAR_MIN,
  SIDEBAR_AUTO_COLLAPSE, SIDEBAR_DEFAULT, SIDEBAR_DRAWER_BREAKPOINT, SIDEBAR_MAX, SIDEBAR_MIN,
} from './columns.ts'

/** localStorage key of the saved sidebar and right panel widths. */
export const LAYOUT_WIDTHS_STORAGE_KEY = 'dsh.layout.widths'

/**
 * One sidebar entry that owns the center column. `id` names the entry in the
 * `sidebar.actions` seat (the id the shell's visibility preference uses);
 * `mode` is the keyed `mode.page` whose surface the entry shows.
 */
export type PanelSource = {
  readonly id: string
  readonly mode: AppModeId
}

/**
 * Layout preferences. Only the sidebar and right panel widths survive a
 * reload; responsive concessions never rewrite widths, and the right panel's
 * expanded state belongs to its occupant.

 */
type LayoutState = {
  panelInfo: {
    /** Null selects the Conversation; global panels keep the current Session intact. */
    activePanelId: MainPanelId | null
    /**
     * The `sidebar.actions` entry whose surface fills the center column, or
     * null while no such entry is selected. The sidebar rows paint their
     * selection from it, so an entry stays lit while anything else navigates
     * inside the surface it opened; a rail mode, a main panel, and the
     * Conversation all clear it.
     */
    selectedEntryId: string | null
  }
  layoutInfo: LayoutInfo
}

/** Frame geometry, the rail selection, and the surfaces competing for the center column. */
export type LayoutInfo = {
  sidebar: number
  /** Last positive frame measurement; window width bootstraps the first render. */
  viewportWidth: number
  narrowExpanded: boolean
  /**
   * The frame's *rail selection* — which app-mode entry stays lit in the mode
   * rail. `code` shows the main-panel surface (the Conversation by default);
   * every other id shows that mode's keyed `mode.page`.
   */
  mode: AppModeId
  /**
   * The *center-column surface* when it differs from the rail: the
   * sidebar-launched modules (Pull Request, automation, markets) open as
   * overlays *inside* the code surface, so `mode` stays `code`, the code rail
   * entry keeps its selection, and only the center column shows the module
   * page. Rail-driven modes switch `mode` directly and clear any overlay.
   */
  panelMode: AppModeId | undefined
  /**
   * Saved right panel width in px, or null before its first opening. Resizing
   * the frame and closing the panel preserve this preference.
   */
  rightbar: number | null
  /**
   * Whether the right panel is drawn at all, in either presentation.
   *
   * Derived chrome, not a source of truth: whether the right surface is
   * expanded is a recorded fact owned by that surface, reported here so the
   * frame can place the panel's resize handle. The occupant reports it; nothing
   * else writes it.
   */
  rightbarShown: boolean
  /**
   * Whether the normal panel width reserves a grid track, including beneath
   * fullscreen. Reported by the occupant; always false while hidden.
   */
  rightbarTrack: boolean
  /** Reported fullscreen presentation; hides the outer resize handle. */
  rightbarFullscreen: boolean
  /**
   * Suppress transitions until another geometry action, after a fullscreen exit
   * or a report its occupant marked instant.
   */
  rightbarInstant: boolean
}

/**
 * Annotation twin of the actions literal below (the export needs a declared
 * return type); drift fails assignability at the defineStore call.
 */
type LayoutActions = {
  selectPanel: (draft: LayoutState, panelId: MainPanelId | null) => void
  retainMainPanels: (draft: LayoutState, panelIds: readonly string[]) => void
  setSidebar: (draft: LayoutState, px: number) => void
  toggleSidebar: (draft: LayoutState) => void
  setViewportWidth: (draft: LayoutState, width: number) => void
  setRightbar: (draft: LayoutState, px: number) => void
  openRightbar: (draft: LayoutState, track: boolean, fullscreen: boolean, instant?: boolean) => void
  closeRightbar: (draft: LayoutState, instant?: boolean) => void
  setMode: (draft: LayoutState, mode: AppModeId) => void
  setPanelMode: (draft: LayoutState, source: PanelSource | undefined) => void
  selectPanelSource: (draft: LayoutState, source: PanelSource | null) => void
}

/** The width preferences saved across reloads. */
type LayoutWidths = Pick<LayoutInfo, 'sidebar' | 'rightbar'>

/** Read one finite number member of an unvalidated saved value. */
function savedWidth(saved: unknown, key: keyof LayoutWidths): number | undefined {
  if (typeof saved !== 'object' || saved === null) return undefined
  const width: unknown = Reflect.get(saved, key)
  return typeof width === 'number' && Number.isFinite(width) ? width : undefined
}

/**
 * Restore saved widths into their drag ranges. A missing or invalid member
 * keeps its default. A saved closed sidebar (0) restores the default width,
 * as reopening does; the right panel's 70% ceiling applies against the frame
 * at render time.
 */
function restoreWidths(saved: unknown): LayoutWidths {
  const sidebar = savedWidth(saved, 'sidebar')
  const rightbar = savedWidth(saved, 'rightbar')
  return {
    sidebar: sidebar === undefined || sidebar <= 0 ? SIDEBAR_DEFAULT : clampWidth(sidebar, SIDEBAR_MIN, SIDEBAR_MAX),
    rightbar: rightbar === undefined ? null : Math.max(RIGHTBAR_MIN, Math.round(rightbar)),
  }
}

/**
 * Create the layout panel store handle. For the sidebar the preference IS the
 * width, so closing it forgets its drag width — reopening restores the contract
 * default. The right panel initializes at 45% of the frame on first opening
 * and keeps that px preference across resizes and close. Drag writes clamp to
 * the current frame's range. Narrow sidebar toggles change only the expansion
 * override; opening the right panel clears that override.
 * @param saved - widths previously written by {@link saveLayoutWidths}, unvalidated; omitted starts from the defaults.
 * @returns the store handle (spec + type + identity + factory in one).
 */
export function createLayoutStore(saved?: unknown): EngineStoreHandle<LayoutState, LayoutActions>  {
  const widths = restoreWidths(saved)
  const handle = defineStore({
    init: (): LayoutState => ({
      panelInfo: { activePanelId: null, selectedEntryId: null },
      layoutInfo: {
        sidebar: widths.sidebar,
        viewportWidth: window.innerWidth,
        narrowExpanded: false,
        mode: MODE_DEFAULT,
        panelMode: undefined,
        rightbar: widths.rightbar,
        rightbarShown: false,
        rightbarTrack: false,
        rightbarFullscreen: false,
        rightbarInstant: false,
      },
    }),
    actions: {
      // A main-panel selection owns the center column: the code-surface overlay
      // is content for that same column, so leaving it open would keep the
      // module page up and make the selection invisible. The `main` slot renders
      // only in the code surface, so selecting a panel also returns the rail to
      // Code — a rail shortcut pressed on a mode page must not leave that page
      // in the column under a selected cell. Clearing the selection keeps the
      // current surface.
      selectPanel: (d, panelId: MainPanelId | null) => {
        d.panelInfo.activePanelId = panelId
        d.panelInfo.selectedEntryId = null
        d.layoutInfo.panelMode = undefined
        if (panelId !== null) d.layoutInfo.mode = MODE_DEFAULT
        if (d.layoutInfo.viewportWidth < SIDEBAR_DRAWER_BREAKPOINT) d.layoutInfo.narrowExpanded = false
      },
      retainMainPanels: (d, panelIds: readonly string[]) => {
        if (d.panelInfo.activePanelId !== null && !panelIds.includes(d.panelInfo.activePanelId)) {
          d.panelInfo.activePanelId = null
        }
      },
      setSidebar: (d, px: number) => {
        d.layoutInfo.rightbarInstant = false
        d.layoutInfo.sidebar = clampWidth(px, SIDEBAR_MIN, SIDEBAR_MAX)
      },
      // Narrow toggles flip only the override: the width preference survives
      // untouched, so re-widening restores the pre-squeeze layout.
      toggleSidebar: (d) => {
        d.layoutInfo.rightbarInstant = false
        if (d.layoutInfo.viewportWidth < SIDEBAR_AUTO_COLLAPSE) d.layoutInfo.narrowExpanded = !d.layoutInfo.narrowExpanded
        else d.layoutInfo.sidebar = d.layoutInfo.sidebar === 0 ? SIDEBAR_DEFAULT : 0
      },
      // Crossing the breakpoint in either direction drops the override: the
      // narrow default is auto-collapsed, the wide state is the preference.
      setViewportWidth: (d, width: number) => {
        if (d.layoutInfo.viewportWidth === width) return
        d.layoutInfo.rightbarInstant = false
        if ((d.layoutInfo.viewportWidth < SIDEBAR_AUTO_COLLAPSE) !== (width < SIDEBAR_AUTO_COLLAPSE)
          || (d.layoutInfo.viewportWidth < SIDEBAR_DRAWER_BREAKPOINT) !== (width < SIDEBAR_DRAWER_BREAKPOINT)) {
          d.layoutInfo.narrowExpanded = false
        }
        d.layoutInfo.viewportWidth = width
      },
      setRightbar: (d, px: number) => {
        d.layoutInfo.rightbarInstant = false
        d.layoutInfo.rightbar = clampWidth(px, RIGHTBAR_MIN, Math.max(RIGHTBAR_MIN, d.layoutInfo.viewportWidth * RIGHTBAR_MAX_RATIO))
      },
      openRightbar: (d, track: boolean, fullscreen: boolean, instant?: boolean) => {
        if (instant === true) d.layoutInfo.rightbarInstant = true
        else if (!d.layoutInfo.rightbarShown || d.layoutInfo.rightbarTrack !== track || d.layoutInfo.rightbarFullscreen !== fullscreen) {
          d.layoutInfo.rightbarInstant = d.layoutInfo.rightbarFullscreen && !fullscreen
        }
        if (!d.layoutInfo.rightbarShown && d.layoutInfo.viewportWidth < SIDEBAR_AUTO_COLLAPSE) d.layoutInfo.narrowExpanded = false
        d.layoutInfo.rightbar ??= Math.max(RIGHTBAR_MIN, Math.round(d.layoutInfo.viewportWidth * RIGHTBAR_DEFAULT_RATIO))
        d.layoutInfo.rightbarShown = true
        d.layoutInfo.rightbarTrack = track
        d.layoutInfo.rightbarFullscreen = fullscreen
      },
      closeRightbar: (d, instant?: boolean) => {
        if (instant === true) d.layoutInfo.rightbarInstant = true
        else if (d.layoutInfo.rightbarShown) d.layoutInfo.rightbarInstant = d.layoutInfo.rightbarFullscreen
        d.layoutInfo.rightbarShown = false
        d.layoutInfo.rightbarTrack = false
        d.layoutInfo.rightbarFullscreen = false
      },
      // A rail-mode switch owns the center column outright: switching mode
      // always dismisses any code-surface overlay and returns the main panel
      // to the Conversation (the conversation, a rail mode, or a returned
      // overlay all need the overlay cleared).
      setMode: (d, mode: AppModeId) => {
        d.layoutInfo.mode = mode
        d.layoutInfo.panelMode = undefined
        d.panelInfo.activePanelId = null
        d.panelInfo.selectedEntryId = null
      },
      // The code-surface overlay is content for the code surface: opening one
      // keeps the `code` rail entry selected, and opening it from a mode page
      // returns the rail to Code — the overlay cannot belong to a mode page the
      // column still shows. A caller that names the entry which opens the
      // overlay also selects that entry — the sidebar row the user pressed is
      // then the row that stays lit. Closing leaves the rail where it is and
      // forgets the entry: nothing the sidebar lists is on screen any more.
      setPanelMode: (d, source: PanelSource | undefined) => {
        d.layoutInfo.panelMode = source?.mode
        d.panelInfo.selectedEntryId = source?.id ?? null
        if (source !== undefined) d.layoutInfo.mode = MODE_DEFAULT
      },
      // A sidebar entry IS a destination, like a rail mode: selecting it owns
      // the center column outright, so an open mode page gives way and the
      // Conversation cannot stay selected beside it. The entry's own keyed
      // `mode.page` is what fills the column — the rail stays on `code` so the
      // code rail entry keeps its highlight beside the shown page.
      selectPanelSource: (d, source: PanelSource | null) => {
        d.layoutInfo.mode = MODE_DEFAULT
        d.layoutInfo.panelMode = source?.mode
        d.panelInfo.selectedEntryId = source?.id ?? null
        d.panelInfo.activePanelId = null
      },
    },
  })
  return handle
}

/**
 * Write a layout instance's sidebar and right panel widths whenever either
 * changes, including on every frame of a drag. The right panel's first-open
 * default (45% of the frame) stays unsaved, so a later reload computes it from
 * the frame at that time; only widths the panel takes after that are saved.
 * @param instance - the live layout store instance.
 * @param target - persisted store that receives `{ sidebar, rightbar }`.
 * @returns a disposer that stops saving.
 */
export function saveLayoutWidths(instance: ObservableSnapshot<LayoutState>, target: SnapshotStore<unknown>): () => void {
  const initial = instance.getSnapshot().layoutInfo
  // The in-memory right panel width before the current change; null until the first opening.
  let rightbar = initial.rightbar
  let saved: LayoutWidths = { sidebar: initial.sidebar, rightbar: initial.rightbar }
  return instance.subscribe(() => {
    const next = instance.getSnapshot().layoutInfo
    // Filling null with the first-open default is not a resize.
    const resized = rightbar !== null && next.rightbar !== rightbar
    const widths = { sidebar: next.sidebar, rightbar: resized ? next.rightbar : saved.rightbar }
    rightbar = next.rightbar
    if (widths.sidebar === saved.sidebar && widths.rightbar === saved.rightbar) return
    saved = widths
    target.set(saved)
  })
}
