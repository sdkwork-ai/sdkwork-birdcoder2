/** Carrier-independent tab commands and renderer-facing state. */
import { createSnapshotStore, type BoundActions, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DesktopBrowserShortcut } from '../../types.ts'
import type {
  BrowserFindState, BrowserFrameState, BrowserGuestNotice, BrowserNavigationHistory,
} from './BrowserFrame.ts'
import type { DesktopBrowserGuestNotice } from '../../types.ts'
import type { BrowserPage, BrowserPageFactory } from './BrowserPage.ts'
import { currentBrowserTarget, rememberSuggestion, type BrowserTabState } from './BrowserPersistence.ts'
import type { BrowserStore } from './store.ts'
import {
  BROWSER_SEARCH_ENGINES, parseBrowserAddress, resolveBrowserAddress, searchEngineOf,
  type BrowserAddressFailure, type BrowserTarget, type BrowserSearchEngine,
} from './url.ts'

/** Live tab state; navigation comes from its provider and draft validation stays local. */
export interface BrowserControllerState {
  readonly frame: BrowserFrameState
  /** Saved address offered for explicit restoration before any page has been requested. */
  readonly restoreTarget: BrowserTarget | undefined
  readonly addressFailure: BrowserAddressFailure | undefined
  readonly addressRevision: number
  /** Address-bar history for autocomplete, most recent first. */
  readonly suggestions: readonly string[]
}

/** The chrome panels one tab can have open; at most one shows at a time. */
export type BrowserPanel = 'bookmarks' | 'history' | 'find' | 'menu'

/** Live chrome state that is not native navigation. */
export interface BrowserChromeState {
  readonly panel: BrowserPanel | undefined
  readonly find: { readonly query: string; readonly matches: number; readonly activeMatch: number }
  readonly notice: BrowserGuestNotice | undefined
  readonly muted: boolean
}

/** Construction inputs for one tab occurrence. */
export interface BrowserControllerOptions {
  readonly tabId: TabId
  readonly signal: AbortSignal
  readonly applicationOrigin: string
  readonly initial: BrowserTabState | undefined
  readonly actions: BoundActions<BrowserStore>
  readonly createPage: BrowserPageFactory
  readonly openTab: (url: string) => void
  /** A carrier notice this page should surface on its chrome. */
  readonly onNotice?: (notice: DesktopBrowserGuestNotice) => void
  /** Receives every committed visit (the chrome records it in the history). */
  readonly onVisited?: (url: string, title: string) => void
}

/** Owns input validation and page lifetime without inspecting the carrier type. */
export class BrowserController implements HostObservable<BrowserControllerState> {
  private readonly page: BrowserPage
  private readonly store: SnapshotStore<BrowserControllerState>
  private readonly chromeStore: SnapshotStore<BrowserChromeState>
  private readonly unsubscribe: () => void
  private actions: BoundActions<BrowserStore>
  private checkpoint: BrowserTabState | undefined
  private started = false
  private disposed = false
  private disposal: Promise<void> | undefined
  private findTimer: ReturnType<typeof setTimeout> | undefined
  /** The chrome handler for chords pressed inside the page. */
  private shortcutHandler: ((command: DesktopBrowserShortcut) => void) | undefined
  private readonly abort = (): void => { void this.dispose() }

  /** @param options - identity, persistence, page factory and source-tab navigation. */
  constructor(private readonly options: BrowserControllerOptions) {
    this.actions = options.actions
    this.checkpoint = options.initial
    this.page = options.createPage({
      initial: options.initial,
      persist: (state) => {
        if (this.disposed) return
        // Keep chrome-owned facts the frame does not know about.
        const merged: BrowserTabState = { ...state, zoomPercent: this.checkpoint?.zoomPercent,
          ...(this.checkpoint?.suggestions === undefined ? {} : { suggestions: this.checkpoint.suggestions }) }
        this.checkpoint = merged
        this.actions.replace(options.tabId, merged)
      },
      openRequested: (value) => {
        if (this.disposed) return
        const result = parseBrowserAddress(value, options.applicationOrigin)
        if (!result.ok) { this.addressFailed(result.reason); return }
        options.openTab(result.target.url)
      },
      ...(options.onNotice === undefined ? {} : { onNotice: (notice: DesktopBrowserGuestNotice) => {
        if (!this.disposed) options.onNotice?.(notice)
      } }),
      // A chord pressed inside the page reaches the chrome through the same
      // handler its own controls use.
      shortcut: (command) => {
        if (!this.disposed) this.shortcutHandler?.(command)
      },
    })
    this.store = createSnapshotStore({ frame: this.page.frame.getSnapshot(),
      restoreTarget: currentBrowserTarget(this.checkpoint), addressFailure: undefined, addressRevision: 0,
      suggestions: this.checkpoint?.suggestions ?? [] })
    this.chromeStore = createSnapshotStore<BrowserChromeState>({ panel: undefined,
      find: { query: '', matches: 0, activeMatch: 0 }, notice: undefined, muted: false })
    this.unsubscribe = this.page.frame.subscribe(() => {
      if (this.disposed) return
      const current = this.store.getSnapshot()
      const frame = this.page.frame.getSnapshot()
      const changed = frame.target?.url !== current.frame.target?.url
      if (changed && frame.target !== undefined && frame.address === 'observed') {
        options.onVisited?.(frame.target.url, frame.target.title)
      }
      this.store.set({ frame, restoreTarget: frame.target === undefined ? currentBrowserTarget(this.checkpoint) : undefined,
        addressFailure: changed ? undefined : current.addressFailure,
        addressRevision: current.addressRevision + Number(changed),
        suggestions: current.suggestions })
    })
    options.signal.addEventListener('abort', this.abort, { once: true })
  }

  /** @returns immutable navigation state for the common toolbar. */
  getSnapshot = (): BrowserControllerState => this.store.getSnapshot()
  /** @param listener - state invalidation. @returns unsubscribe callback. */
  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener)

  /** @returns immutable chrome state (panel, find results, notice, mute). */
  getChromeSnapshot = (): BrowserChromeState => this.chromeStore.getSnapshot()
  /** @param listener - chrome state invalidation. @returns unsubscribe callback. */
  subscribeChrome = (listener: () => void): (() => void) => this.chromeStore.subscribe(listener)

  /**
   * Attach the page without transferring ownership of its tab occurrence.
   * @param viewportId - mounted content container.
   * @returns physical attachment cleanup only.
   */
  mount(viewportId: string): () => void {
    this.publishSaved()
    return this.page.presentation.mount(viewportId)
  }

  /**
   * Consume initial navigation once; a saved checkpoint alone never starts a page.
   * @param initialUrl - explicit typed-open address, or absence.
   */
  start(initialUrl: string | undefined): void {
    if (this.started || this.disposed) return
    this.started = true
    if (initialUrl !== undefined) this.loadUrl(initialUrl)
  }

  /** Load the saved address only after an explicit restore action. */
  restore(): void {
    const target = this.store.getSnapshot().restoreTarget
    if (target !== undefined) this.loadUrl(target.url)
  }

  /**
   * Validate an address-bar value, resolving free text to a web search.
   * @param value - address-bar or typed-open input.
   */
  loadUrl(value: string): void {
    if (this.disposed) return
    const engine = this.page.options?.searchEngine?.() ?? searchEngineOf(undefined)
    const resolved = resolveBrowserAddress(value, engine, this.options.applicationOrigin)
    if (resolved.kind === 'failure') { this.addressFailed(resolved.reason); return }
    if (resolved.kind === 'url') { this.command(() => { this.page.frame.loadUrl(resolved.target) }) }
    else {
      const parsed = parseBrowserAddress(resolved.url, this.options.applicationOrigin)
      if (!parsed.ok) { this.addressFailed(parsed.reason); return }
      this.command(() => { this.page.frame.loadUrl(parsed.target) })
    }
    this.remember(value)
  }

  /**
   * Present an address the page factory produced outside the HTTP(S) allowlist
   * (a `data:` URL the user generated, for instance).
   * @param url - the already-approved address.
   */
  loadApproved(url: string): void {
    if (this.disposed) return
    const frame = this.page.frame
    if (frame.loadApproved === undefined) { this.loadUrl(url); return }
    this.command(() => { frame.loadApproved?.(url) })
  }

  /**
   * Present a local file the user picked.
   * @param url - a normalized `file:` URL.
   */
  loadFile(url: string): void {
    if (this.disposed) return
    const frame = this.page.frame
    if (frame.loadFile === undefined) { this.loadUrl(url); return }
    this.command(() => { frame.loadFile?.(url) })
  }

  /** Delegate Back to the page's navigation provider. */
  goBack(): void { this.command(() => { this.page.frame.goBack() }) }
  /** Delegate Forward to the page's navigation provider. */
  goForward(): void { this.command(() => { this.page.frame.goForward() }) }
  /** Restore a saved address, or reload the already requested page. */
  reload(): void {
    if (this.store.getSnapshot().restoreTarget !== undefined) this.restore()
    else this.command(() => { this.page.frame.reload() })
  }
  /** Reload bypassing the HTTP cache. */
  reloadIgnoringCache(): void {
    const frame = this.page.frame
    if (frame.reloadIgnoringCache === undefined) { this.reload(); return }
    this.command(() => { frame.reloadIgnoringCache?.() })
  }
  /** Stop the navigation in flight. */
  stop(): void {
    if (this.store.getSnapshot().restoreTarget !== undefined) return
    this.command(() => { this.page.frame.controls?.stop?.() })
  }

  /**
   * Apply the optional embedding-sandbox control; unsupported providers remain unchanged.
   * @param enabled - whether to enforce the provider's embedding sandbox.
   */
  setSandbox(enabled: boolean): void {
    const sandbox = this.page.frame.sandbox
    if (sandbox !== undefined) this.command(() => { sandbox.setEnabled(enabled) })
  }

  /**
   * Change the page zoom by whole steps.
   * @param delta - steps to move; 0 resets to 100%.
   */
  zoom(delta: number): void {
    const controls = this.page.frame.controls
    if (controls?.setZoom === undefined) return
    const current = this.store.getSnapshot().frame.zoomPercent ?? 100
    const next = delta === 0 ? 100 : stepZoomOf(current, delta)
    this.command(() => { controls.setZoom?.(next) })
    this.rememberZoom(next)
  }

  /**
   * Set an absolute zoom level.
   * @param percent - the level in percent.
   */
  setZoom(percent: number): void {
    const controls = this.page.frame.controls
    if (controls?.setZoom === undefined) return
    this.command(() => { controls.setZoom?.(percent) })
    this.rememberZoom(percent)
  }

  /** Toggle the page's audio. */
  toggleMute(): void {
    const controls = this.page.frame.controls
    if (controls?.setMuted === undefined) return
    const muted = !this.chromeStore.getSnapshot().muted
    this.chromeStore.set({ ...this.chromeStore.getSnapshot(), muted })
    controls.setMuted(muted)
  }

  /** Print the current document. */
  print(): void { this.page.frame.controls?.print?.() }
  /** Open the carrier's inspector. */
  openDevTools(): void { this.page.frame.controls?.openDevTools?.() }
  /** @param fullscreen - whether the page presents itself full screen. */
  setFullscreen(fullscreen: boolean): void { this.page.frame.controls?.setFullscreen?.(fullscreen) }

  /** @returns the page's own navigation history, when its carrier exposes one. */
  async history(): Promise<BrowserNavigationHistory | undefined> {
    return await this.page.frame.controls?.history?.()
  }

  /** @param index - the entry of the page's own history to show. */
  goToHistory(index: number): void {
    if (this.disposed) return
    try { this.page.frame.controls?.goToHistory?.(index) }
    catch (error) { console.error('Desktop browser history navigation failed', error) }
  }

  /**
   * Bind the chrome's handler for chords pressed inside the page.
   * @param handler - receives the chord the carrier recognized.
   * @returns removes this binding, unless a newer one replaced it.
   */
  bindShortcuts(handler: (command: DesktopBrowserShortcut) => void): () => void {
    this.shortcutHandler = handler
    return () => {
      if (this.shortcutHandler === handler) this.shortcutHandler = undefined
    }
  }

  /** @param panel - the panel to show, or undefined to close whichever is open. */
  setPanel(panel: BrowserPanel | undefined): void {
    if (this.disposed) return
    const current = this.chromeStore.getSnapshot()
    if (current.panel === panel) return
    this.chromeStore.set({ ...current, panel })
    if (panel === 'find') this.find('')
  }

  /**
   * Run an in-page find.
   * @param query - the text to look for; empty clears the selection.
   * @param forward - search direction.
   */
  find(query: string, forward = true): void {
    if (this.disposed) return
    const current = this.chromeStore.getSnapshot()
    const previous = current.find.query
    if (query !== previous) this.chromeStore.set({ ...current, find: { query, matches: 0, activeMatch: 0 } })
    if (this.findTimer !== undefined) clearTimeout(this.findTimer)
    const run = (): void => {
      const controls = this.page.frame.controls
      if (controls?.find === undefined) return
      void controls.find(query, { forward, findNext: false }).then((result: BrowserFindState) => {
        if (this.disposed) return
        const live = this.chromeStore.getSnapshot()
        if (live.find.query !== query) return
        this.chromeStore.set({ ...live, find: { query, matches: result.matches, activeMatch: result.activeMatch } })
      })
    }
    // Typing debounces; stepping to the next match runs at once.
    if (query !== previous) this.findTimer = setTimeout(run, 180)
    else run()
  }

  /** Step to the next or previous match of the current query. */
  findNext(forward: boolean): void {
    const controls = this.page.frame.controls
    const query = this.chromeStore.getSnapshot().find.query
    if (controls?.find === undefined || query.trim() === '') return
    void controls.find(query, { forward, findNext: true }).then((result) => {
      if (this.disposed) return
      const live = this.chromeStore.getSnapshot()
      if (live.find.query !== query) return
      this.chromeStore.set({ ...live, find: { query, matches: result.matches, activeMatch: result.activeMatch } })
    })
  }

  /** Close the find bar and clear the page's selection. */
  closeFind(): void {
    if (this.findTimer !== undefined) clearTimeout(this.findTimer)
    this.page.frame.controls?.stopFind?.()
    const current = this.chromeStore.getSnapshot()
    this.chromeStore.set({ ...current, panel: current.panel === 'find' ? undefined : current.panel,
      find: { query: '', matches: 0, activeMatch: 0 } })
  }

  /** @param notice - the page-owned notice to show, or undefined to dismiss it. */
  setNotice(notice: BrowserGuestNotice | undefined): void {
    this.chromeStore.set({ ...this.chromeStore.getSnapshot(), notice })
  }

  /** The search engines the chrome offers. */
  get searchEngines(): readonly BrowserSearchEngine[] { return BROWSER_SEARCH_ENGINES }

  /**
   * Record the current address in the address-bar suggestion history only.
   * @param value - the typed value.
   */
  private remember(value: string): void {
    const current = this.store.getSnapshot()
    const suggestions = rememberSuggestion(current.suggestions, value)
    if (suggestions.length === current.suggestions.length && suggestions[0] === current.suggestions[0]) return
    this.store.set({ ...current, suggestions })
    this.persistChrome()
  }

  private rememberZoom(percent: number): void {
    if (this.checkpoint !== undefined) this.checkpoint = { ...this.checkpoint, zoomPercent: percent }
    else {
      const target = this.store.getSnapshot().frame.target
      if (target !== undefined) this.checkpoint = { entries: [target], index: 0, request: undefined,
        navigation: { status: 'known', revision: 0 }, failure: undefined, zoomPercent: percent }
    }
    this.persistChrome()
  }

  /** Write the chrome-owned fields without disturbing the frame's own checkpoint. */
  private persistChrome(): void {
    if (this.checkpoint === undefined || this.disposed) return
    this.actions.replace(this.options.tabId, this.checkpoint)
  }

  /**
   * Redirect future checkpoint writes to a replacement Session binding.
   * @param actions - replacement persistence writer.
   */
  rebind(actions: BoundActions<BrowserStore>): void { this.actions = actions }

  /**
   * Surface a carrier notice (blocked download, refused permission, blocked
   * pop-up) on this page's chrome.
   * @param notice - the notice to publish, or undefined to clear it.
   */
  notify(notice: BrowserGuestNotice | undefined): void { this.setNotice(notice) }

  /**
   * Release the page and detach occurrence and state listeners.
   * @returns after page teardown; repeated callers join the same disposal.
   */
  dispose(): Promise<void> {
    if (this.disposal !== undefined) return this.disposal
    this.disposed = true
    if (this.findTimer !== undefined) clearTimeout(this.findTimer)
    this.options.signal.removeEventListener('abort', this.abort)
    this.unsubscribe()
    this.disposal = this.page.frame.dispose()
    return this.disposal
  }

  private publishSaved(): void {
    if (this.checkpoint !== undefined) this.actions.replace(this.options.tabId, this.checkpoint)
  }

  private addressFailed(reason: BrowserAddressFailure): void {
    this.store.set({ ...this.store.getSnapshot(), addressFailure: reason })
  }

  private command(run: () => void): void {
    if (this.disposed) return
    const current = this.store.getSnapshot()
    this.store.set({ ...current, addressFailure: undefined, addressRevision: current.addressRevision + 1 })
    run()
  }
}

/** Zoom levels a real browser walks, in percent. */
const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500] as const

/**
 * The next zoom level in one direction.
 * @param current - the current percent.
 * @param delta - steps to move; positive zooms in.
 * @returns the clamped level.
 */
function stepZoomOf(current: number, delta: number): number {
  const clamped = Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], Math.max(ZOOM_STEPS[0], current))
  if (delta > 0) return ZOOM_STEPS.find(step => step > clamped) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
  return [...ZOOM_STEPS].reverse().find(step => step < clamped) ?? ZOOM_STEPS[0]
}

/** Values available once a Sidebar body has committed its content container. */
export interface BrowserMountRequest {
  readonly tabId: TabId
  readonly signal: AbortSignal
  readonly viewportId: string
  readonly applicationOrigin: string
  readonly initial: BrowserTabState | undefined
  readonly initialUrl: string | undefined
  readonly openTab: (url: string) => void
}

/** Plain Slot callbacks and a framework-bound state source, not a desktop protocol. */
export interface BrowserInjected {
  readonly keyedHooks: {
    readonly browserState: (key: string) => HostObservable<BrowserControllerState> | undefined
    /**
     * Chrome state (panel, find results, notice, mute) as a second keyed
     * source. The same controller answers both, so callers read them through
     * one map.
     */
    readonly browserChrome: (key: string) => HostObservable<BrowserChromeState> | undefined
  }
  /** @param request - committed tab and container. @returns ends physical attachment without closing the tab. */
  mount(request: BrowserMountRequest): () => void
  /** @returns after every page has been disposed. */
  dispose(): Promise<void>
  /** @param actions - writer from a recreated Session binding. */
  rebind(actions: BoundActions<BrowserStore>): void
  /** @param tabId - owning tab. @param value - address input. */
  loadUrl(tabId: TabId, value: string): void
  /** @param tabId - owning tab. @param url - an already-approved address. */
  loadApproved(tabId: TabId, url: string): void
  /** @param tabId - owning tab. @param url - a `file:` URL the user picked. */
  loadFile(tabId: TabId, url: string): void
  /** @param tabId - tab whose saved address the user requested to restore. */
  restore(tabId: TabId): void
  /** @param tabId - owning tab. */
  goBack(tabId: TabId): void
  /** @param tabId - owning tab. */
  goForward(tabId: TabId): void
  /** Restore a saved address or reload its page. @param tabId - owning tab. */
  reload(tabId: TabId): void
  /** @param tabId - owning tab. */
  reloadIgnoringCache(tabId: TabId): void
  /** @param tabId - owning tab. */
  stop(tabId: TabId): void
  /** @param tabId - owning tab. @param enabled - provider's optional sandbox control. */
  setSandbox(tabId: TabId, enabled: boolean): void
  /** @param tabId - owning tab. @param delta - zoom steps; 0 resets. */
  zoom(tabId: TabId, delta: number): void
  /** @param tabId - owning tab. @param percent - absolute zoom. */
  setZoom(tabId: TabId, percent: number): void
  /** @param tabId - owning tab. */
  toggleMute(tabId: TabId): void
  /** @param tabId - owning tab. */
  print(tabId: TabId): void
  /** @param tabId - owning tab. */
  openDevTools(tabId: TabId): void
  /** @param tabId - owning tab. @param fullscreen - the requested page presentation. */
  setFullscreen(tabId: TabId, fullscreen: boolean): void
  /** @param tabId - owning tab. @returns the page's own history for its back/forward menu. */
  history(tabId: TabId): Promise<BrowserNavigationHistory | undefined>
  /** @param tabId - owning tab. @param index - the history entry to show. */
  goToHistory(tabId: TabId, index: number): void
  /**
   * @param tabId - owning tab.
   * @param handler - consumer for browser chords pressed inside the page.
   * @returns removes this binding.
   */
  bindShortcuts(tabId: TabId, handler: (command: DesktopBrowserShortcut) => void): () => void
  /** @param tabId - owning tab. @param panel - panel to show, or undefined to close it. */
  setPanel(tabId: TabId, panel: BrowserPanel | undefined): void
  /** @param tabId - owning tab. @param query - in-page search text. @param forward - direction. */
  find(tabId: TabId, query: string, forward?: boolean): void
  /** @param tabId - owning tab. @param forward - direction. */
  findNext(tabId: TabId, forward: boolean): void
  /** @param tabId - owning tab. */
  closeFind(tabId: TabId): void
  /** @param tabId - owning tab. @param notice - page notice, or undefined to dismiss. */
  setNotice(tabId: TabId, notice: BrowserGuestNotice | undefined): void
}

/** One controller's chrome-state face; an absent controller answers undefined. */
function chromeSourceOf(target: BrowserController | undefined): HostObservable<BrowserChromeState> | undefined {
  if (target === undefined) return undefined
  return { getSnapshot: target.getChromeSnapshot, subscribe: target.subscribeChrome }
}

/**
 * Own tab-occurrence controllers behind Session-scoped callbacks.
 * @param actions - persisted view-state writer.
 * @param createPage - composition-selected provider.
 * @param isTabOpen - authoritative layout membership, independent of mounted bodies and plugin lifetime.
 * @returns tab callbacks.
 */
export function createBrowserControllers(actions: BoundActions<BrowserStore>, createPage: BrowserPageFactory,
  isTabOpen: (tabId: TabId) => boolean): BrowserInjected {
  let currentActions = actions
  const controllers = new Map<TabId, {
    readonly signal: AbortSignal
    readonly controller: BrowserController
    readonly forget: () => void
  }>()
  const controller = (id: TabId): BrowserController | undefined => controllers.get(id)?.controller
  return {
    keyedHooks: {
      browserState: key => controller(key as TabId),
      // Chrome state rides a wrapper so the ONE controller answers both keyed
      // sources while each keeps its own snapshot type.
      browserChrome: key => chromeSourceOf(controller(key as TabId)),
    },
    mount(request) {
      const { tabId, signal } = request
      if (signal.aborted) return () => {}
      let held = controllers.get(tabId)
      if (held?.signal !== signal) {
        if (held !== undefined) {
          held.signal.removeEventListener('abort', held.forget)
          void held.controller.dispose()
        }
        const created = new BrowserController({ ...request, actions: currentActions, createPage })
        const forget = (): void => {
          controllers.delete(tabId)
          // Plugin unload also aborts occurrences; only layout removal deletes saved navigation.
          if (!isTabOpen(tabId)) currentActions.forget(tabId)
        }
        held = { signal, controller: created, forget }
        controllers.set(tabId, held)
        signal.addEventListener('abort', forget, { once: true })
      }
      const hide = held.controller.mount(request.viewportId)
      held.controller.start(request.initialUrl)
      return hide
    },
    dispose: async () => {
      const pending = [...controllers.values()].map(({ signal, controller, forget }) => {
        signal.removeEventListener('abort', forget)
        return controller.dispose()
      })
      controllers.clear()
      await Promise.all(pending)
    },
    rebind: (actions) => {
      currentActions = actions
      for (const { controller } of controllers.values()) controller.rebind(actions)
    },
    loadUrl: (id, value) => { controller(id)?.loadUrl(value) },
    loadApproved: (id, url) => { controller(id)?.loadApproved(url) },
    loadFile: (id, url) => { controller(id)?.loadFile(url) },
    restore: (id) => { controller(id)?.restore() },
    goBack: (id) => { controller(id)?.goBack() },
    goForward: (id) => { controller(id)?.goForward() },
    reload: (id) => { controller(id)?.reload() },
    reloadIgnoringCache: (id) => { controller(id)?.reloadIgnoringCache() },
    stop: (id) => { controller(id)?.stop() },
    setSandbox: (id, enabled) => { controller(id)?.setSandbox(enabled) },
    zoom: (id, delta) => { controller(id)?.zoom(delta) },
    setZoom: (id, percent) => { controller(id)?.setZoom(percent) },
    toggleMute: (id) => { controller(id)?.toggleMute() },
    print: (id) => { controller(id)?.print() },
    openDevTools: (id) => { controller(id)?.openDevTools() },
    setFullscreen: (id, fullscreen) => { controller(id)?.setFullscreen(fullscreen) },
    history: async id => await controller(id)?.history(),
    goToHistory: (id, index) => { controller(id)?.goToHistory(index) },
    bindShortcuts: (id, handler) => controller(id)?.bindShortcuts(handler) ?? (() => {}),
    setPanel: (id, panel) => { controller(id)?.setPanel(panel) },
    find: (id, query, forward) => { controller(id)?.find(query, forward ?? true) },
    findNext: (id, forward) => { controller(id)?.findNext(forward) },
    closeFind: (id) => { controller(id)?.closeFind() },
    setNotice: (id, notice) => { controller(id)?.setNotice(notice) },
  }
}
