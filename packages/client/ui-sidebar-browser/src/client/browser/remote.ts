/**
 * Client carrier for the host's real browser: a WebSocket that receives
 * rendered frames and reports navigation state, plus input dispatch back.
 *
 * The chrome stays the same in every deployment; only the carrier changes.
 * Here the page lives in a real Chromium on the host, so sites that refuse
 * framing open normally, and the tab sends pointer and keyboard events in the
 * page's own CSS pixels.
 */
import type { BrowserFindState, BrowserFrame, BrowserFrameState } from '../browser/BrowserFrame.ts'
import type { BrowserGuestNotice } from '../browser/BrowserFrame.ts'
import { emptyBrowserFrame } from '../browser/BrowserFrame.ts'
import { browserAddressCheckpoint, currentBrowserTarget } from '../browser/BrowserPersistence.ts'
import type { BrowserPageOptions } from '../browser/BrowserPage.ts'
import { parseBrowserAddress, type BrowserTarget } from '../browser/url.ts'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

/** Where the host serves the browser stream; resolved against the page base. */
export const BROWSER_STREAM_PATH = 'browser-stream'

/** The frame the host reports for one page. */
interface HostState {
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly width: number
  readonly height: number
}

/** A message from the host. */
type HostMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'state'; readonly state: HostState }
  | { readonly type: 'frame'; readonly data: string; readonly state: HostState }

/** One decoded frame handed to the canvas. */
export interface RemoteFrame {
  readonly data: string
  readonly width: number
  readonly height: number
}

/** What the carrier tells the view. */
export interface RemotePageHandlers {
  /** A rendered frame arrived, tagged with its document generation. */
  readonly onFrame: (frame: RemoteFrame, revision: number) => void
  /** The page's navigation state moved. */
  readonly onState: (state: HostState) => void
  /** The stream itself failed. */
  readonly onFailure: (message: string) => void
}

/**
 * Resolve the stream URL against the page's own base, so a reverse-proxy
 * prefix is preserved (the same rule the rest of the client follows).
 * @returns the absolute WebSocket URL.
 */
export function browserStreamUrl(): string {
  const base = new URL(BROWSER_STREAM_PATH, document.baseURI)
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  return base.href
}

/**
 * The host-backed page. Navigation commands travel over the socket; the
 * frame state is what the host reports plus what the reader typed.
 */
export class RemotePage implements BrowserFrame {
  private readonly store: SnapshotStore<BrowserFrameState>
  private readonly socket: WebSocket
  private readonly handlers: RemotePageHandlers
  private readonly lifetime = new AbortController()
  private revision = 0
  private disposed = false
  private opened = false

  /**
   * @param options - saved navigation and the source-tab callback.
   * @param handlers - frame, state and failure consumers.
   */
  constructor(private readonly options: BrowserPageOptions, handlers: RemotePageHandlers) {
    this.handlers = handlers
    this.store = createSnapshotStore({ ...emptyBrowserFrame(), unsupported: false })
    const target = currentBrowserTarget(options.initial)
    if (target !== undefined) this.store.set({ ...this.store.getSnapshot(), target, address: 'requested' })
    this.socket = new WebSocket(browserStreamUrl())
    this.socket.addEventListener('open', () => { this.opened = true; this.start() })
    this.socket.addEventListener('error', () => { this.fail('the browser stream is unavailable') })
    this.socket.addEventListener('close', () => {
      if (!this.disposed) this.fail('the browser stream closed')
    })
    this.socket.addEventListener('message', (event) => { this.receive(String(event.data)) })
  }

  /** @returns the navigation state the chrome renders. */
  getSnapshot = (): BrowserFrameState => this.store.getSnapshot()
  /** @param listener - state invalidation. @returns unsubscribe callback. */
  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener)

  /**
   * Open the page once the stream is ready and an address is known.
   * @param target - the address to open, when the reader already has one.
   */
  open(target: BrowserTarget | undefined): void {
    if (target === undefined) return
    this.pending.open = target.url
    this.start()
  }

  /** @param target - validated address to navigate to. */
  loadUrl(target: BrowserTarget): void {
    this.revision++
    this.pending.open = target.url
    this.options.persist(browserAddressCheckpoint(target, this.revision))
    this.store.set({ ...this.store.getSnapshot(), target, address: 'requested', loading: true, error: undefined })
    this.start()
    this.command({ type: 'navigation', command: 'navigate', url: target.url })
  }

  /** @param url - an already-approved address outside the HTTP(S) allowlist. */
  loadApproved(url: string): void {
    const parsed = parseBrowserAddress(url)
    if (parsed.ok) { this.loadUrl(parsed.target); return }
    this.command({ type: 'navigation', command: 'navigate', url })
  }

  /** Move backward through the page's history. */
  goBack(): void { this.command({ type: 'navigation', command: 'back' }) }
  /** Move forward through the page's history. */
  goForward(): void { this.command({ type: 'navigation', command: 'forward' }) }
  /** Reload the current page. */
  reload(): void { this.command({ type: 'navigation', command: 'reload' }) }
  /** Reload bypassing the HTTP cache. */
  reloadIgnoringCache(): void { this.command({ type: 'navigation', command: 'hard-reload' }) }

  /** The controls the chrome offers for a host-rendered page. */
  readonly controls = {
    stop: () => { this.command({ type: 'navigation', command: 'stop' }) },
    setZoom: (percent: number) => {
      // The frame scales in CSS, so zoom is the view's concern; the host page
      // keeps its own layout width.
      this.store.set({ ...this.store.getSnapshot(), zoomPercent: percent })
    },
    // The host page owns its audio; the chrome keeps the toggle's own state.
    setMuted: (_muted: boolean) => {},
    find: (): Promise<BrowserFindState> => Promise.resolve({ matches: 0, activeMatch: 0 }),
    stopFind: () => {},
  }

  /** @returns after the socket and every listener are released. */
  dispose(): Promise<void> {
    if (!this.disposed) {
      this.disposed = true
      this.lifetime.abort()
      try { this.socket.close(1000, 'closed') } catch { /* already gone */ }
    }
    return Promise.resolve()
  }

  /** Send the open request once, then only the queued state. */
  private start(): void {
    if (!this.opened || this.disposed) return
    const open = this.pending.open
    if (open === undefined) return
    this.pending.open = undefined
    this.socket.send(JSON.stringify({ type: 'open', url: open }))
  }

  private readonly pending: { open?: string } = {}

  /** Forward one input or navigation message. */
  private command(message: Readonly<Record<string, unknown>>): void {
    if (this.disposed || this.socket.readyState !== WebSocket.OPEN) return
    try { this.socket.send(JSON.stringify(message)) } catch { /* closing */ }
  }

  /** Forward one pointer/keyboard/wheel event from the view. */
  input(event: Record<string, unknown>): void {
    this.command({ ...event, type: 'input' })
  }

  /** Report the view's pixel size so the host renders at the right scale. */
  resize(width: number, height: number): void {
    this.command({ type: 'resize', width: Math.round(width), height: Math.round(height) })
  }

  /** Apply one host message. */
  private receive(raw: string): void {
    let message: HostMessage
    try { message = JSON.parse(raw) as HostMessage }
    catch { return }
    if (message.type === 'ready') { this.start(); return }
    if (message.type === 'error') { this.fail(message.message); return }
    if (message.type === 'state') { this.applyState(message.state); return }
    {
      this.applyState(message.state)
      this.handlers.onFrame({ data: message.data, width: message.state.width, height: message.state.height }, this.revision)
    }
  }

  /** Mirror the host's navigation state into the chrome's frame state. */
  private applyState(state: HostState): void {
    const parsed = parseBrowserAddress(state.url)
    const target: BrowserTarget | undefined = parsed.ok ? { ...parsed.target, title: state.title || parsed.target.title } : undefined
    const current = this.store.getSnapshot()
    this.handlers.onState(state)
    this.store.set({
      ...current,
      ...(target === undefined ? {} : { target }),
      address: state.url === '' ? 'empty' : target === undefined ? 'unknown' : 'observed',
      loading: state.loading,
      canGoBack: state.canGoBack,
      canGoForward: state.canGoForward,
      error: undefined,
    })
    if (target !== undefined) this.options.persist(browserAddressCheckpoint(target, this.revision))
  }

  /** Publish the failure the chrome shows, and stop offering the stream. */
  private fail(message: string): void {
    if (this.disposed) return
    console.error(`Sidebar browser stream failed: ${message}`)
    this.store.set({ ...this.store.getSnapshot(), loading: false, error: { code: undefined, description: message } })
  }

  /** A notice channel the chrome reads; a host-rendered page reports none. */
  readonly notices: readonly BrowserGuestNotice[] = []
}
