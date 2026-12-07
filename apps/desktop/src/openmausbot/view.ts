/**
 * The native view that shows OpenMausBot inside the frame's centre column.
 *
 * The application refuses framing (`Content-Security-Policy: frame-ancestors
 * 'none'` plus `X-Frame-Options: DENY` on its own document), so it cannot live in
 * an `<iframe>`; this view hosts it as a top-level document instead, where its
 * framing policy does not apply. The renderer that owns the column reports the
 * rectangle, and this class only keeps the native view in step with it.
 *
 * Isolation matches the rest of the shell: a persistent partition of its own
 * (never the product page's session), sandboxed preferences, no Node
 * integration, and navigation locked to the application's own origin — an
 * external link opens in the OS browser rather than replacing the panel.
 */

import { app, session, shell, WebContentsView, type BrowserWindow } from 'electron'
import type { ViewBounds } from './bridge.ts'
import { OWNER_HEADER } from './server.ts'

/** Partition holding the embedded application's own storage and cache. */
const BOT_PANEL_PARTITION = 'persist:openmausbot'

/**
 * The application's interface-mode flag, opened in its advanced value.
 *
 * The application stores the choice in its own origin's `localStorage`
 * (`src/lib/interface-mode.ts`, key `omb-advanced-mode`) and otherwise falls back
 * to a prior-run guess. An embedded surface starts advanced: the flag is written
 * once per shell launch, so the person's toggle survives their session and the
 * next launch opens advanced again. `DSH_DESKTOP_OPENMAUSBOT_ADVANCED=0` leaves
 * the application's own default in place.
 */
const ADVANCED_MODE_KEY = 'omb-advanced-mode'

/** Environment variable that leaves the application's own interface default alone. */
const ADVANCED_MODE_ENV = 'DSH_DESKTOP_OPENMAUSBOT_ADVANCED'

/**
 * How long a fresh document may wait for the page's settled rectangle.
 *
 * The page reports it as soon as the open resolves, so this only covers a bundle that
 * does not, where a hidden panel would be worse than one on a pre-layout rectangle.
 */
const REVEAL_FALLBACK_MS = 400

/** Writes the flag before the application reads it; answers `seeded` when it changed. */
const SEED_ADVANCED_MODE = `(() => {
  try {
    if (localStorage.getItem('${ADVANCED_MODE_KEY}') === '1') return 'kept'
    localStorage.setItem('${ADVANCED_MODE_KEY}', '1')
    return 'seeded'
  } catch {
    return 'unavailable'
  }
})()`

/** The window the view belongs to, resolved lazily because it outlives setup. */
export type ViewOwner = () => BrowserWindow | undefined

/** One hosted application view. */
export class OpenMausBotView {
  private view: WebContentsView | undefined
  private origin: string | undefined
  private generation = 0
  /** The rectangle the view was last placed on, reapplied when it is revealed. */
  private lastBounds: ViewBounds | undefined
  /** Whether this launch already opened the surface in advanced mode. */
  private advancedSettled = false
  /** Whether the view is currently a child of the owner's content track. */
  private attached = false
  /**
   * Whether a freshly loaded document is waiting for the page's settled rectangle.
   *
   * The page measures its column at mount, before its own layout settles (a rail or a
   * right column can open while the server starts), and re-reports the corrected
   * rectangle as soon as the open resolves. Revealing on the first measurement puts
   * the native view on a column that is about to move — above the page, since a native
   * view always paints above it — so the reveal waits for that second report.
   */
  private pendingReveal = false

  /**
   * @param owner - the primary application window whose content track hosts the view.
   * @param environment - launch environment; one variable tunes the interface default.
   */
  constructor(
    private readonly owner: ViewOwner,
    private readonly environment: NodeJS.ProcessEnv = process.env,
    /** Built desktop-bridge preload; absent when the shell did not build one. */
    private readonly preload?: string,
  ) {}

  /**
   * Send one message to the application's page.
   * @param channel - the channel the page listens on.
   * @param payload - the message.
   */
  send(channel: string, payload: unknown): void {
    this.view?.webContents.send(channel, payload)
  }

  /** Whether a view is currently attached. */
  get visible(): boolean {
    return this.view !== undefined && this.view.getVisible()
  }

  /**
   * Show the application over one rectangle.
   *
   * A second visit to the same origin reuses the view that is already there: the
   * application keeps its conversation, scroll position, and in-flight work, and the
   * click is a rectangle update rather than a page load. A different origin — the
   * server restarted on another port — replaces it, because a page loaded from the
   * old one can no longer talk to its own server.
   * @param url - origin the embedded server answers on.
   * @param bounds - rectangle the owning renderer reported.
   * @param ownerToken - capability the server accepts as its owner.
   * @returns resolves once the document's first navigation settled.
   * @throws If the application never answered.
   */
  async open(url: URL, bounds: ViewBounds, ownerToken: string): Promise<void> {
    const owner = this.owner()
    if (owner === undefined) throw new Error('openmausbot: no application window')
    const live = this.view
    if (live !== undefined && this.origin === url.origin) {
      // Reattach in case a previous close detached it, then place and reveal it.
      if (!this.attached) {
        owner.contentView.addChildView(live)
        this.attached = true
      }
      live.setBounds(bounds)
      this.lastBounds = bounds
      live.setVisible(true)
      return
    }
    this.close()
    const generation = ++this.generation
    this.origin = url.origin
    const embedding = session.fromPartition(BOT_PANEL_PARTITION)
    const target = new URL(url)
    // Chromium adds this header below JavaScript, so the page cannot forge it and
    // a shell one cannot impersonate the person at the desktop — the same rule the
    // application's own shell applies to its window (electron/server-session.mjs).
    embedding.webRequest.onBeforeSendHeaders((details, callback) => {
      let owns = false
      try {
        const request = new URL(details.url)
        owns = (request.protocol === 'http:' || request.protocol === 'ws:')
          && request.hostname === target.hostname
          && Number(request.port || 80) === Number(target.port || 80)
      } catch {
        // A malformed request URL is not this panel's to interpret.
      }
      callback({ requestHeaders: owns ? { ...details.requestHeaders, [OWNER_HEADER]: ownerToken } : details.requestHeaders })
    })
    const view = new WebContentsView({ webPreferences: {
      session: embedding,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      // The desktop bridge the page expects; present only when the shell built it.
      ...(this.preload === undefined ? {} : { preload: this.preload }),
      // A sandboxed preload cannot ask the shell for the version; it reads this.
      additionalArguments: [`--dsh-app-version=${app.getVersion()}`],
    } })
    this.view = view
    // The application manages its own windows and links; anything leaving its
    // origin belongs in the OS browser, never in this panel.
    view.webContents.setWindowOpenHandler(({ url: target }) => {
      this.openExternal(target)
      return { action: 'deny' }
    })
    const allowNavigation = (target: string): boolean => {
      try {
        const parsed = new URL(target)
        return parsed.origin === this.origin
      } catch {
        return false
      }
    }
    view.webContents.on('will-navigate', (event, target) => { if (!allowNavigation(target)) event.preventDefault() })
    view.webContents.on('will-redirect', (event, target) => { if (!allowNavigation(target)) event.preventDefault() })
    view.webContents.on('will-attach-webview', (event) => { event.preventDefault() })
    view.webContents.on('render-process-gone', () => { if (this.view === view) this.close() })
    view.setVisible(false)
    owner.contentView.addChildView(view)
    this.attached = true
    view.setBounds(bounds)
    this.lastBounds = bounds
    try {
      await view.webContents.loadURL(url.href)
    } catch (error) {
      // The application may replace its own document URL while the first load
      // settles, which aborts the request with ERR_ABORTED rather than reporting
      // a failed page; the view stays open like any other top-level document.
      const aborted = error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED'
      if (!aborted) {
        if (generation === this.generation) this.close()
        throw error
      }
    }
    if (generation === this.generation && this.view === view) {
      // A rectangle reported while the document loaded is newer than the one this
      // open started with; applying it before the reveal keeps the first painted
      // frame on the column rather than at the pre-load layout.
      if (this.lastBounds !== undefined) view.setBounds(this.lastBounds)
      // The page reports its settled rectangle immediately after this resolves; the
      // reveal follows that report instead of this pre-layout measurement.
      this.pendingReveal = true
      // A page that never re-reports (an older bundle) must still become visible.
      setTimeout(() => {
        if (this.view !== view || !this.pendingReveal) return
        this.pendingReveal = false
        if (this.lastBounds !== undefined) view.setBounds(this.lastBounds)
        view.setVisible(true)
      }, REVEAL_FALLBACK_MS)
    }
    // The application reads its interface mode while it mounts, so a written flag
    // is only honoured by the next document: reload once when it changed. The
    // write happens once per launch, so a toggle the person makes afterwards
    // holds until they next start the application.
    try {
      const settled = await this.settleAdvancedMode(view)
      if (settled && generation === this.generation && this.view === view) {
        // `reload` starts a navigation and returns nothing; the next document is
        // what reads the written flag, and the view is already on screen.
        view.webContents.reload()
      }
    } catch {
      // A page that refuses script execution keeps whatever mode it booted with;
      // the surface itself still works.
    }
  }

  /**
   * Open the application in advanced mode, once per launch.
   * @param view - the view whose document holds the flag.
   * @returns whether the document must reload to pick the written value up.
   */
  private async settleAdvancedMode(view: WebContentsView): Promise<boolean> {
    if (this.advancedSettled) return false
    this.advancedSettled = true
    const preference = (this.environment[ADVANCED_MODE_ENV] ?? '').trim()
    if (preference === '0') return false
    const result = await view.webContents.executeJavaScript(SEED_ADVANCED_MODE, true) as unknown
    return result === 'seeded'
  }

  /**
   * Move the live view onto a new rectangle.
   * @param bounds - rectangle the owning renderer reported.
   */
  setBounds(bounds: ViewBounds): void {
    this.lastBounds = bounds
    const view = this.view
    if (view === undefined) return
    view.setBounds(bounds)
    if (this.pendingReveal) {
      // The page has reported where its column actually is: reveal on that rectangle.
      this.pendingReveal = false
      view.setVisible(true)
    }
  }

  /**
   * Paint or conceal the view without destroying it.
   * @param visible - whether the application should be on screen.
   */
  setVisible(visible: boolean): void {
    const view = this.view
    if (view === undefined) return
    if (view.getVisible() === visible) {
      // The page's overlay watcher reports the same state several times per
      // gesture; a no-op here keeps those reports from re-triggering a paint.
      if (visible && this.lastBounds !== undefined) view.setBounds(this.lastBounds)
      return
    }
    view.setVisible(visible)
    // Concealing a view can leave it without a paint region: a revealed view is
    // only drawn once its rectangle is applied again.
    if (visible && this.lastBounds !== undefined) view.setBounds(this.lastBounds)
  }

  /**
   * Capture the current frame as a JPEG data URL.
   *
   * A native view always paints above the page, so a page overlay opened over
   * this column has to make room: the page takes this frame as its placeholder
   * and conceals the view, which keeps the application area looking live instead
   * of blank while the overlay is up.
   * @returns a `data:image/jpeg` URL of the view's current paint.
   * @throws If no view is mounted or it captured nothing.
   */
  async capture(): Promise<string> {
    const view = this.view
    if (view === undefined) throw new Error('openmausbot: no view to capture')
    const image = await view.webContents.capturePage()
    if (image.isEmpty()) throw new Error('openmausbot: the view captured no frame')
    // JPEG keeps the frame small enough to cross IPC on every conceal; the
    // placeholder is a frozen picture, so quality 82 is indistinguishable.
    return `data:image/jpeg;base64,${image.toJPEG(82).toString('base64')}`
  }

  /**
   * Take the application off screen without losing it.
   *
   * Leaving Bot mode must not reload the application on the way back in, so the view
   * is detached from the window and kept alive rather than closed. Its process, page
   * state, and any running conversation survive until {@link close} or quit.
   */
  hide(): void {
    const view = this.view
    // A concealed view must not be revealed by a rectangle that arrives later.
    this.pendingReveal = false
    if (view === undefined || !this.attached) return
    view.setVisible(false)
    try {
      this.owner()?.contentView.removeChildView(view)
    } catch {
      // A destroyed window already dropped its children; nothing is left to detach.
    }
    this.attached = false
  }

  /** Remove the view and release its process. Safe when nothing is shown. */
  close(): void {
    const view = this.view
    this.view = undefined
    this.generation += 1
    this.attached = false
    this.pendingReveal = false
    if (view === undefined) return
    try {
      this.owner()?.contentView.removeChildView(view)
    } catch {
      // A destroyed window already dropped its children; nothing is left to detach.
    }
    try {
      view.webContents.close()
    } catch {
      // The renderer may already be gone with its window; the view is detached either way.
    }
  }

  /** Release everything the view owns; called from the shell's quit path. */
  dispose(): void {
    this.close()
  }

  /** Open one link in the OS browser, ignoring a launch failure. */
  private openExternal(target: string): void {
    try {
      const url = new URL(target)
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        void shell.openExternal(url.href).catch(() => {
          // A refused OS launch leaves the panel available for a retry.
        })
      }
    } catch {
      // A malformed target is not worth surfacing: the panel keeps working.
    }
  }
}
