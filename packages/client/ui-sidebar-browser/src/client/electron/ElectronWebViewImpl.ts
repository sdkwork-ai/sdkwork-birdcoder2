/** Electron navigation and guest lifetime, independent from DOM placement. */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { DesktopBrowserBridge, DesktopBrowserGuestNotice, DesktopBrowserLeaseId } from '../../types.ts'
import type { ElectronWebviewPresentation, WebviewElement } from './ElectronWebviewPresentation.ts'
import {
  emptyBrowserFrame, type BrowserFindState, type BrowserFrame, type BrowserFrameControls, type BrowserFrameState,
  type BrowserGuestNotice, type BrowserLoadError,
} from '../browser/BrowserFrame.ts'
import type { BrowserPageOptions } from '../browser/BrowserPage.ts'
import { browserAddressCheckpoint, currentBrowserTarget } from '../browser/BrowserPersistence.ts'
import { parseBrowserAddress, type BrowserTarget } from '../browser/url.ts'

interface NavigationEvent extends Event { readonly isMainFrame: boolean }
interface LoadFailureEvent extends NavigationEvent {
  readonly errorCode: number
  readonly errorDescription: string
}
interface ZoomEvent extends Event { readonly zoomFactor: number }

/** Zoom steps a real browser walks, in percent. */
const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500] as const
const MIN_ZOOM = ZOOM_STEPS[0]
const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1]

/**
 * The next zoom level in one direction.
 * @param current - the current percent.
 * @param delta - steps to move; positive zooms in.
 * @returns the clamped level.
 */
export function stepZoom(current: number, delta: number): number {
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current))
  if (delta > 0) return ZOOM_STEPS.find(step => step > clamped) ?? MAX_ZOOM
  if (delta < 0) return [...ZOOM_STEPS].reverse().find(step => step < clamped) ?? MIN_ZOOM
  return 100
}

/** Owns native history and translates Electron observations into common frame state. */
export class ElectronWebViewImpl implements BrowserFrame {
  readonly controls: BrowserFrameControls
  private readonly store: SnapshotStore<BrowserFrameState>
  private readonly lifetime = new AbortController()
  private guestLifetime: AbortController | undefined
  private element: WebviewElement | undefined
  private lease: DesktopBrowserLeaseId | undefined
  private workspaceKey: string | undefined
  private initializing: Promise<void> | undefined
  private ready = false
  private pending: BrowserTarget | undefined
  private pendingRaw: string | undefined
  private revision = 0
  private firstDocument = true
  private checkpoint: BrowserTarget | undefined
  private disposal: Promise<void> | undefined
  private attachment: AbortController | undefined
  private readonly releases = new Set<Promise<void>>()
  /** The page's own zoom in percent; the guest applies it on every attach. */
  private zoom = 100
  private muted = false

  /**
   * @param options - saved address, persistence and source-tab opening callback.
   * @param bridge - main-process guest operations.
   * @param workspace - resolves the storage account once for this frame lifetime.
   * @param presentation - tag and Sidebar placement adapter.
   * @param notices - one page-owned notice consumer, wired to the chrome.
   */
  constructor(private readonly options: BrowserPageOptions, private readonly bridge: DesktopBrowserBridge,
    private readonly workspace: (signal: AbortSignal) => Promise<string>,
    private readonly presentation: ElectronWebviewPresentation,
    private readonly notices: (notice: BrowserGuestNotice) => void = () => {}) {
    this.checkpoint = currentBrowserTarget(options.initial)
    this.store = createSnapshotStore(emptyBrowserFrame())
    this.controls = {
      stop: () => { this.stopLoading() },
      print: () => { this.withLease(lease => this.bridge.guests?.print(lease)) },
      openDevTools: () => { this.withLease(lease => this.bridge.guests?.openDevTools(lease)) },
      setFullscreen: (fullscreen) => { this.withLease(lease => this.bridge.guests?.setFullscreen(lease, fullscreen)) },
      find: async (query, findOptions) => this.find(query, findOptions),
      stopFind: () => { this.stopFind() },
      setZoom: (percent) => { this.applyZoom(percent) },
      setMuted: (muted) => { this.applyMuted(muted) },
      history: async () => {
        const lease = this.lease
        const bridge = this.bridge
        if (lease === undefined || bridge.history === undefined) return { entries: [], active: -1 }
        try { return await bridge.history(lease) }
        catch { return { entries: [], active: -1 } }
      },
      goToHistory: (index) => { this.withLease(lease => this.bridge.goToHistoryEntry?.(lease, index)) },
    }
  }

  /** @returns immutable carrier-neutral navigation state. */
  getSnapshot = (): BrowserFrameState => this.store.getSnapshot()
  /** @param listener - state invalidation. @returns unsubscribe callback. */
  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener)

  /** A physical mount may recreate a lost guest; ordinary Sidebar hiding never calls this. */
  attach(): void {
    if (this.lifetime.signal.aborted) return
    this.attachment = new AbortController()
    this.pending ??= this.store.getSnapshot().target
    if (this.pending !== undefined) {
      this.store.set({ ...this.store.getSnapshot(), address: 'requested', loading: true,
        canGoBack: false, canGoForward: false, error: undefined })
      this.initialize()
    }
  }

  /** Invalidate pending attachment before the containing DOM is removed. */
  detach(): void {
    this.attachment?.abort()
    this.attachment = undefined
    this.pending = this.store.getSnapshot().target
    void this.dropGuest()
  }

  /** @param target - validated address, loaded without replacing the guest. */
  loadUrl(target: BrowserTarget): void {
    this.navigateTo(target.url, target)
  }

  /** @param url - an already-approved address outside the HTTP(S) allowlist. */
  loadApproved(url: string): void {
    this.navigateTo(url, this.addressOf(url))
  }

  /** @param url - a normalized `file:` URL picked through a native dialog. */
  loadFile(url: string): void {
    this.navigateTo(url, this.addressOf(url))
  }

  /** Move backward through Chromium history. */
  goBack(): void {
    if (this.store.getSnapshot().canGoBack) this.navigate('goBack')
  }

  /** Move forward through Chromium history. */
  goForward(): void {
    if (this.store.getSnapshot().canGoForward) this.navigate('goForward')
  }

  /** Reload the actual current page, or retry failed guest creation. */
  reload(): void {
    const current = this.store.getSnapshot()
    if (this.lifetime.signal.aborted || current.target === undefined) return
    if (!this.ready || current.error !== undefined) {
      this.revision++
      this.pending = current.target
      this.store.set({ ...current, loading: true, error: undefined })
      if (this.ready) this.loadPending()
      else this.initialize()
    } else this.navigate('reload')
  }

  /** Reload bypassing the HTTP cache, the way a browser's hard reload does. */
  reloadIgnoringCache(): void {
    if (this.lifetime.signal.aborted) return
    this.revision++
    this.store.set({ ...this.store.getSnapshot(), loading: true, error: undefined })
    try { this.element?.reloadIgnoringCache() }
    catch (error) { this.commandFailed(error) }
  }

  /** @returns after pending initialization and the owned guest have been released. */
  dispose(): Promise<void> {
    if (this.disposal !== undefined) return this.disposal
    this.lifetime.abort()
    this.pending = undefined
    this.disposal = Promise.all([this.dropGuest(), this.initializing])
      .then(() => Promise.all(this.releases)).then(() => {})
    this.presentation.dispose()
    return this.disposal
  }

  /** Load one guest URL, publishing the address before the document commits. */
  private navigateTo(url: string, target: BrowserTarget | undefined): void {
    if (this.lifetime.signal.aborted) return
    const current = this.store.getSnapshot()
    if (this.ready && current.address === 'observed' && current.target?.url === url) {
      this.reload()
      return
    }
    this.revision++
    this.pending = target
    this.pendingRaw = url
    this.store.set({ ...current, ...(target === undefined ? {} : { target }), address: 'requested', loading: true, error: undefined })
    if (target !== undefined) this.persist(target)
    if (this.ready) this.loadPending()
    else this.initialize()
  }

  /** A normalized target for an address the HTTP(S) allowlist does not cover. */
  private addressOf(url: string): BrowserTarget | undefined {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const allowed = parseBrowserAddress(parsed.href)
        return allowed.ok ? allowed.target : undefined
      }
    } catch {
      return undefined
    }
    return undefined
  }

  private navigate(command: 'goBack' | 'goForward' | 'reload'): void {
    if (this.lifetime.signal.aborted || !this.ready || this.element === undefined) return
    this.revision++
    this.pending = undefined
    this.pendingRaw = undefined
    this.store.set({ ...this.store.getSnapshot(), loading: true, error: undefined })
    try { this.element[command]() }
    catch (error) { this.commandFailed(error) }
  }

  private stopLoading(): void {
    if (this.lifetime.signal.aborted) return
    if (this.lease !== undefined) this.withLease(lease => this.bridge.guests?.stop(lease))
    else this.element?.stop()
    this.pending = undefined
    this.pendingRaw = undefined
    this.store.set({ ...this.store.getSnapshot(), loading: false })
  }

  private initialize(): void {
    const attachment = this.attachment
    if (attachment === undefined || this.initializing !== undefined || this.element !== undefined || this.lifetime.signal.aborted) return
    const signal = AbortSignal.any([this.lifetime.signal, attachment.signal])
    this.initializing = this.createGuest(signal).catch(async (error: unknown) => {
      await this.dropGuest()
      if (!signal.aborted) this.commandFailed(error)
    }).finally(() => {
      this.initializing = undefined
      if (this.attachment !== attachment && this.pending !== undefined) this.initialize()
    })
  }

  private async createGuest(attachmentSignal: AbortSignal): Promise<void> {
    this.workspaceKey ??= await this.workspace(attachmentSignal)
    if (attachmentSignal.aborted) return
    const reservation = await this.bridge.acquire(this.workspaceKey)
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- The signal can abort while acquire is pending.
    if (attachmentSignal.aborted) { await this.release(reservation.lease); return }
    this.lease = reservation.lease
    this.guestLifetime = new AbortController()
    const signal = AbortSignal.any([attachmentSignal, this.guestLifetime.signal])
    const element = this.presentation.createElement(reservation)
    this.element = element
    const unsubscribeOpen = this.bridge.onOpenRequested(reservation.lease, (url) => {
      if (this.element === element && !signal.aborted) this.options.openRequested(url)
    })
    signal.addEventListener('abort', unsubscribeOpen, { once: true })
    // Shells older than the notice channel simply report nothing.
    if (this.bridge.onGuestNotice !== undefined) {
      const unsubscribeNotice = this.bridge.onGuestNotice(reservation.lease, (notice) => {
        if (this.element === element && !signal.aborted) this.notices(this.noticeOf(notice))
      })
      signal.addEventListener('abort', unsubscribeNotice, { once: true })
    }
    // The document's own site icon: a tab shows the site, not a placeholder.
    if (this.bridge.onFavicon !== undefined) {
      const unsubscribeFavicon = this.bridge.onFavicon(reservation.lease, (url) => {
        if (this.element !== element || signal.aborted) return
        this.store.set({ ...this.store.getSnapshot(), favicon: url })
      })
      signal.addEventListener('abort', unsubscribeFavicon, { once: true })
    }
    // A chord pressed inside the page arrives here, because a focused document
    // owns the keyboard; the chrome answers it exactly like its own control.
    if (this.bridge.onShortcut !== undefined) {
      const unsubscribeShortcut = this.bridge.onShortcut(reservation.lease, (command) => {
        if (this.element !== element || signal.aborted) return
        this.options.shortcut?.(command)
      })
      signal.addEventListener('abort', unsubscribeShortcut, { once: true })
    }
    /**
     * Attach one guest listener under a containment boundary. A DOM listener
     * that throws does not fail the navigation it observed — it propagates out
     * of the event dispatch and surfaces as an uncaught error, which is what
     * made a loading page report "browser operation failed". Every handler
     * below therefore runs through this one boundary.
     * @param name - the guest event name.
     * @param handler - the observer; may read native state freely.
     */
    const listen = (name: string, handler: (event: Event) => void): void => {
      element.addEventListener(name, (event) => {
        try { handler(event) }
        catch (error) { this.reportFailure(`guest event ${name}`, error) }
      }, { signal })
    }
    listen('dom-ready', () => {
      this.ready = true
      this.applyChromeState()
      this.observe(this.store.getSnapshot().address !== 'requested')
      this.loadPending()
    })
    listen('did-navigate', () => { this.observe(true) })
    listen('did-navigate-in-page', (event) => {
      if ((event as NavigationEvent).isMainFrame) this.observe(true)
    })
    listen('did-start-navigation', (event) => {
      if ((event as NavigationEvent).isMainFrame) {
        // A new document brings its own icon, so the previous site's is dropped.
        this.store.set({ ...this.store.getSnapshot(), loading: true, error: undefined, favicon: undefined })
      }
    })
    for (const name of ['did-start-loading', 'did-stop-loading', 'page-title-updated']) {
      listen(name, () => {
        this.observe(name === 'page-title-updated' && this.store.getSnapshot().address === 'observed')
      })
    }
    listen('zoom-changed', (event) => {
      const zoom = (event as ZoomEvent).zoomFactor
      if (!Number.isFinite(zoom)) return
      this.applyZoom(Math.round(zoom * 100))
    })
    listen('did-fail-load', (event) => {
      const failure = event as LoadFailureEvent
      // -3 (ERR_ABORTED) is a superseded navigation, not a failure.
      if (failure.isMainFrame && failure.errorCode !== -3) {
        this.failed({ code: failure.errorCode, description: failure.errorDescription })
      }
    })
    for (const name of ['render-process-gone', 'destroyed']) {
      listen(name, () => { void this.dropGuest(); this.failed() })
    }
    this.presentation.present(element)
  }

  private loadPending(): void {
    const target = this.pending
    const element = this.element
    if (!this.ready || target === undefined || element === undefined) return
    const raw = this.pendingRaw ?? target.url
    const revision = this.revision
    this.pending = undefined
    this.pendingRaw = undefined
    void element.loadURL(raw).catch((error: unknown) => {
      if (this.element !== element || this.lifetime.signal.aborted || this.revision !== revision) return
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_ABORTED') return
      if (this.store.getSnapshot().error === undefined) this.commandFailed(error)
    })
  }

  private observe(committed: boolean): void {
    if (!this.ready || this.element === undefined || this.lifetime.signal.aborted) return
    try { this.observeReady(this.element, committed) }
    catch (error) { this.commandFailed(error) }
  }

  private observeReady(element: WebviewElement, committed: boolean): void {
    const current = this.store.getSnapshot()
    // A real site can settle at any moment, including while the guest is
    // tearing down; every native read below is therefore best-effort. A thrown
    // read must not surface as a failed browser operation on a page the reader
    // is simply looking at.
    /** Best-effort native read: a torn-down guest answers the fallback. */
    const read = (value: () => string, fallback: string): string => {
      try { return value() }
      catch { return fallback }
    }
    /** Best-effort boolean native read, same contract. */
    const readFlag = (value: () => boolean): boolean => {
      try { return value() }
      catch { return false }
    }
    const parsed = committed ? parseBrowserAddress(read(() => element.getURL(), '')) : undefined
    if (parsed?.ok && this.firstDocument) {
      // The lease-bearing bootstrap document is not a user history entry.
      try { element.clearHistory() } catch { /* the guest already left */ }
      this.firstDocument = false
    }
    let target = current.target
    let address = current.address
    if (parsed?.ok) {
      target = { ...parsed.target, title: read(() => element.getTitle(), '') || parsed.target.title }
      address = 'observed'
      this.presentation.show(target.title)
    } else if (committed && read(() => element.getURL(), '').startsWith('file:')) {
      // A local file the user picked has no HTTP(S) target; it still navigates.
      address = 'observed'
      this.presentation.show(element.getTitle())
    }
    const loading = current.error === undefined && readFlag(() => element.isLoading())
    const canGoBack = readFlag(() => element.canGoBack())
    const canGoForward = readFlag(() => element.canGoForward())
    if (target?.url !== current.target?.url || target?.title !== current.target?.title || address !== current.address
      || loading !== current.loading || canGoBack !== current.canGoBack || canGoForward !== current.canGoForward) {
      this.store.set({ ...current, target, address, loading, canGoBack, canGoForward, canStop: loading })
    }
    if (parsed?.ok && target !== undefined) this.persist(target)
  }

  private persist(target: BrowserTarget): void {
    if (target.url === this.checkpoint?.url && target.title === this.checkpoint.title) return
    this.checkpoint = target
    this.options.persist(browserAddressCheckpoint(target, this.revision))
  }

  private failed(error: BrowserLoadError = { code: undefined, description: undefined }): void {
    if (this.lifetime.signal.aborted) return
    const current = this.store.getSnapshot()
    this.store.set({ ...current, loading: false, error, canStop: false,
      canGoBack: this.ready && current.canGoBack, canGoForward: this.ready && current.canGoForward })
  }

  private commandFailed(error: unknown): void {
    this.reportFailure('operation', error)
    this.failed()
  }

  /**
   * Report one contained failure with its cause. The page stays usable: an
   * observer that cannot read the guest, or a native command the guest
   * refused, is not the same thing as a page that failed to load, and the
   * reader must keep the document they are looking at.
   * @param phase - what was being observed or run.
   * @param error - the thrown value, reported verbatim.
   */
  private reportFailure(phase: string, error: unknown): void {
    console.error(`Desktop browser ${phase} failed:`, error)
  }

  private async find(query: string, options: { readonly forward: boolean; readonly findNext: boolean }): Promise<BrowserFindState> {
    const element = this.element
    if (element === undefined || !this.ready) return { matches: 0, activeMatch: 0 }
    // The renderer-side control is immediate feedback before the main process
    // answers; it also covers a shell that has no bridge find.
    try { element.findInPage(query, options) } catch { /* older guest: main-process path still runs */ }
    const lease = this.lease
    const bridge = this.bridge
    if (lease === undefined || bridge.find === undefined) return { matches: 0, activeMatch: 0 }
    const result = await bridge.find({ lease, text: query, forward: options.forward, findNext: options.findNext })
    return { matches: result.matches, activeMatch: result.activeMatchOrdinal }
  }

  /**
   * Push zoom and mute onto the live guest and publish both in frame state.
   *
   * A `<webview>` accepts these only once its `dom-ready` has fired: before
   * that Electron throws, and a guest that is still attaching would fail the
   * operation that created it instead of opening. The ready guest re-reads
   * both from `dom-ready`, so nothing is lost by waiting.
   */
  private applyChromeState(): void {
    if (this.ready) {
      try {
        this.element?.setZoomFactor?.(this.zoom / 100)
        this.element?.setAudioMuted?.(this.muted)
      } catch (error) {
        this.reportFailure('chrome state', error)
      }
    }
    const current = this.store.getSnapshot()
    if (current.zoomPercent !== this.zoom) this.store.set({ ...current, zoomPercent: this.zoom })
  }

  /** Clear the guest's find selection, ignoring one that is no longer live. */
  private stopFind(): void {
    try { this.element?.stopFindInPage('clearSelection') }
    catch (error) { this.reportFailure('find', error) }
  }

  private applyZoom(percent: number): void {
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(percent)))
    this.applyChromeState()
  }

  private applyMuted(muted: boolean): void {
    this.muted = muted
    this.applyChromeState()
  }

  /** Map a main-process notice onto the chrome's vocabulary. */
  private noticeOf(notice: DesktopBrowserGuestNotice): BrowserGuestNotice {
    return notice.kind === 'download' ? 'download-blocked'
      : notice.copy === 'auth-required' ? 'auth-required' : 'permission-denied'
  }

  /** Run a main-process guest operation against the live lease, ignoring a released guest. */
  private withLease(run: (lease: DesktopBrowserLeaseId) => Promise<void> | undefined): void {
    const lease = this.lease
    if (lease === undefined || this.lifetime.signal.aborted) return
    try { void run(lease)?.catch(() => {}) }
    catch (error) { this.commandFailed(error) }
  }

  private dropGuest(): Promise<void> {
    this.guestLifetime?.abort()
    this.guestLifetime = undefined
    this.presentation.clear()
    this.element = undefined
    this.ready = false
    this.firstDocument = true
    const lease = this.lease
    this.lease = undefined
    return lease === undefined ? Promise.resolve() : this.release(lease)
  }

  private release(lease: DesktopBrowserLeaseId): Promise<void> {
    const released = this.bridge.release(lease)
      .catch((error: unknown) => { console.error('Desktop browser guest release failed', error) })
      .finally(() => { this.releases.delete(released) })
    this.releases.add(released)
    return released
  }
}
