/** Main-process ownership and fixed isolation policy for Sidebar webview guests. */
import { randomUUID } from 'node:crypto'
import { app, session, type BrowserWindow, type Session, type WebContents } from 'electron'
import type {
  DesktopBrowserShortcut,
  DesktopBrowserFindRequest,
  DesktopBrowserFindResult,
  DesktopBrowserGuestNotice,
  DesktopBrowserLeaseId,
  DesktopBrowserOpenRequest,
  DesktopBrowserReservation,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

/** Characters Electron's `findInPage` accepts; the renderer's query is bounded to this. */
const MAX_FIND_LENGTH = 512

/**
 * The browser chord a focused page must not swallow.
 * @param input - Chromium's description of the key event.
 * @param allowDevTools - whether this build carries an inspector.
 * @returns the chrome command, or undefined for an ordinary page keystroke.
 */
export function guestShortcut(input: Electron.Input, allowDevTools: boolean): DesktopBrowserShortcut | undefined {
  if (input.type !== 'keyDown' || input.isAutoRepeat) return undefined
  const primary = input.control || input.meta
  const key = input.key.toLowerCase()
  if (input.alt && !primary) {
    if (key === 'arrowleft') return 'back'
    if (key === 'arrowright') return 'forward'
    return undefined
  }
  if (!primary) {
    if (key === 'f5') return 'reload'
    return key === 'f12' && allowDevTools ? 'devtools' : undefined
  }
  if (input.shift) return allowDevTools && key === 'i' ? 'devtools' : undefined
  // Ctrl/Cmd+T, W and R already belong to the shell's shortcut registry
  // (`browser.new`, `page.close`, `page.refresh`), including a user's remap of
  // them; claiming those chords here would make a remapped binding unreachable
  // from a focused page.
  switch (key) {
    case 'l': return 'focus-address'
    case 'f': return 'find'
    case 'd': return 'bookmark'
    case 'h': return 'history'
    case '=':
    case '+': return 'zoom-in'
    case '-': return 'zoom-out'
    case '0': return 'zoom-reset'
    default: return undefined
  }
}

/** One renderer notice pushed to its owning window; the copy key stays untranslated. */
type GuestNotice = Omit<DesktopBrowserGuestNotice, 'lease'>

/** Builds the page menu for one attached guest; the shell owns its copy and edition policy. */
export type GuestPageMenu = (guest: WebContents, owner: WebContents, params: Electron.ContextMenuParams) => void

interface GuestLease {
  readonly owner: WebContents
  readonly partition: string
  attached: boolean
  guest?: WebContents | undefined
  releaseInput?: () => void
  /** Removes every main-process listener this module added to the guest. */
  releaseGuest?: (() => void) | undefined
  /** Senders of the last blocked download, so repeats collapse into one notice. */
  lastDownloadUrl?: string
}

/** Owns workspace storage partitions independently from individual tab guests. */
export class DesktopBrowserGuests {
  private readonly partitions = new Map<string, string>()
  private readonly leases = new Map<DesktopBrowserLeaseId, GuestLease>()

  /**
   * @param hostUrl - current authenticated DSH Host, which guests cannot request.
   * @param pageMenu - builds the guest's right-click menu; absent shells keep none.
   */
  constructor(
    private readonly hostUrl: () => string | undefined,
    private readonly pageMenu?: GuestPageMenu,
  ) {}

  /**
   * Reserve one guest in a workspace's process-lifetime partition.
   * @param owner - authenticated primary application WebContents.
   * @param workspace - workspace identity received over IPC.
   * @returns opaque lease and the partition approved for it.
   */
  acquire(owner: WebContents, workspace: unknown): DesktopBrowserReservation {
    if (typeof workspace !== 'string' || workspace.length === 0 || workspace.length > 4096) {
      throw new Error('desktop browser: a workspace storage identity is required')
    }
    let partition = this.partitions.get(workspace)
    if (partition === undefined) {
      partition = `dsh-sidebar-browser-${randomUUID()}`
      this.configureSession(session.fromPartition(partition))
      this.partitions.set(workspace, partition)
    }
    const lease = randomUUID() as DesktopBrowserLeaseId
    this.leases.set(lease, { owner, partition, attached: false })
    return { lease, partition }
  }

  /**
   * Release only a lease issued to this application window; workspace storage survives.
   * @param owner - authenticated IPC sender.
   * @param id - lease received over IPC.
   */
  async release(owner: WebContents, id: unknown): Promise<void> {
    if (typeof id !== 'string') throw new Error('desktop browser: invalid guest lease')
    const key = id as DesktopBrowserLeaseId
    const lease = this.leases.get(key)
    if (lease === undefined) return
    if (lease.owner !== owner) throw new Error('desktop browser: guest belongs to another window')
    this.leases.delete(key)
    lease.releaseInput?.()
    lease.releaseGuest?.()
    await this.destroyGuest(lease)
  }

  /**
   * Search the guest's document for bounded text, or clear its selection when the query is empty.
   * @param owner - authenticated IPC sender.
   * @param request - lease, query, and direction/step flags.
   * @returns the settled match count.
   */
  async find(owner: WebContents, request: unknown): Promise<DesktopBrowserFindResult> {
    const guest = this.guestOf(owner, request, 'find')
    const input = request as Partial<DesktopBrowserFindRequest>
    const text = typeof input.text === 'string' ? input.text.slice(0, MAX_FIND_LENGTH) : ''
    if (text.trim() === '') {
      guest.stopFindInPage('clearSelection')
      return { activeMatchOrdinal: 0, matches: 0, final: true }
    }
    return await new Promise<DesktopBrowserFindResult>((resolve) => {
      let settled = false
      const settle = (result: DesktopBrowserFindResult): void => {
        if (settled) return
        settled = true
        guest.removeListener('found-in-page', listener)
        resolve(result)
      }
      const listener = (_event: Electron.Event, result: Electron.FoundInPageResult): void => {
        // `finalUpdate` marks the last result of one search; every intermediate
        // update is reported so the counter fills in while the page scans.
        settle({ activeMatchOrdinal: result.activeMatchOrdinal, matches: result.matches, final: result.finalUpdate })
      }
      guest.on('found-in-page', listener)
      guest.once('destroyed', () => { settle({ activeMatchOrdinal: 0, matches: 0, final: true }) })
      guest.findInPage(text, { forward: input.forward !== false, findNext: input.findNext === true })
    })
  }

  /**
   * Print the guest's current document through the system print dialog. The
   * guest has no window of its own, so the product window hosts the dialog.
   * @param owner - authenticated IPC sender.
   * @param request - the guest lease.
   */
  print(owner: WebContents, request: unknown): void {
    const guest = this.guestOf(owner, request, 'print')
    guest.print({ silent: false, printBackground: true }, (success, reason) => {
      if (!success && reason !== 'cancelled') console.error('desktop browser: print failed:', reason)
    })
  }

  /**
   * Enter or leave the guest's full-screen presentation.
   * @param owner - authenticated IPC sender.
   * @param request - the guest lease plus the requested state.
   */
  setFullscreen(owner: WebContents, request: unknown): void {
    const guest = this.guestOf(owner, request, 'fullscreen')
    guest.setAudioMuted(false)
    const enabled = (request as { fullscreen?: unknown }).fullscreen === true
    guest.executeJavaScript(
      enabled
        ? 'if (document.fullscreenElement === null) document.documentElement.requestFullscreen?.().catch(() => {})'
        : 'if (document.fullscreenElement !== null) document.exitFullscreen?.().catch(() => {})',
    ).catch((error: unknown) => { console.error('desktop browser: full-screen toggle failed', error) })
  }

  /**
   * Stop the guest's current load.
   * @param owner - authenticated IPC sender.
   * @param request - the guest lease.
   */
  stop(owner: WebContents, request: unknown): void {
    this.guestOf(owner, request, 'stop').stop()
  }

  /**
   * Read the guest's own navigation history for its back/forward menu.
   * @param owner - authenticated IPC sender.
   * @param request - the guest lease.
   * @returns the entries and the active index.
   */
  history(owner: WebContents, request: unknown): { entries: Array<{ url: string; title: string }>; active: number } {
    const guest = this.guestOf(owner, request, 'history')
    const history = guest.navigationHistory
    return {
      entries: history.getAllEntries().map(entry => ({
        url: entry.url.slice(0, 4096),
        title: entry.title.slice(0, 300),
      })),
      active: history.getActiveIndex(),
    }
  }

  /**
   * Show one entry of the guest's own navigation history.
   * @param owner - authenticated IPC sender.
   * @param request - the guest lease plus the entry index.
   */
  goToHistoryEntry(owner: WebContents, request: unknown): void {
    const guest = this.guestOf(owner, request, 'history')
    const index = (request as { readonly index?: unknown }).index
    const history = guest.navigationHistory
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= history.getAllEntries().length) return
    history.goToIndex(index)
  }

  /**
   * Open the guest's own DevTools. Gated to unpackaged builds like the rest of
   * the shell's development surfaces: a packaged product ships without them.
   * @param owner - authenticated IPC sender.
   * @param request - the guest lease.
   */
  openDevTools(owner: WebContents, request: unknown): void {
    if (app.isPackaged) throw new Error('desktop browser: DevTools are unavailable in a packaged build')
    const guest = this.guestOf(owner, request, 'devtools')
    guest.openDevTools({ mode: 'detach', activate: true })
  }

  /**
   * Install attachment checks before the application document can create a webview.
   * @param window - primary application window.
   * @param attachInput - attaches native input after guest ownership is verified and returns its disposer.
   */
  bind(window: BrowserWindow, attachInput: (guest: WebContents, name: DesktopBrowserLeaseId) => () => void): void {
    const owner = window.webContents
    owner.on('will-attach-webview', (event, preferences, params) => {
      const id = typeof params.src === 'string' && params.src.startsWith('about:blank#')
        ? params.src.slice('about:blank#'.length) : ''
      const lease = this.leases.get(id as DesktopBrowserLeaseId)
      if (lease === undefined || lease.owner !== owner || lease.attached || params.partition !== lease.partition) {
        event.preventDefault()
        return
      }
      lease.attached = true
      // Keep Electron's allowpopups dispatch flag; the guest handler still denies native windows.
      for (const key of Object.keys(preferences)) {
        if (key !== 'disablePopups') Reflect.deleteProperty(preferences, key)
      }
      Object.assign(preferences, {
        partition: lease.partition,
        nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
        contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
        webviewTag: false, plugins: false, navigateOnDragDrop: false, disableDialogs: true,
        devTools: !app.isPackaged,
      })
      params.httpreferrer = ''
    })
    owner.on('did-attach-webview', (_event, guest) => {
      let attachedLease: DesktopBrowserLeaseId | undefined
      // Every guest observer this module installs, so a released lease leaves
      // none behind on a guest the shell no longer owns.
      const releaseGuestListeners: Array<() => void> = []
      const onGuest = (event: string, handler: (...args: never[]) => void): void => {
        guest.on(event as never, handler as never)
        releaseGuestListeners.push(() => { guest.removeListener(event as never, handler as never) })
      }
      const releaseGuest = (): void => {
        for (const cleanup of releaseGuestListeners.splice(0)) cleanup()
      }
      // The first document is an inert about:blank carrying the approved lease.
      // Bind on the main-process event before the renderer can navigate the ready guest.
      guest.once('dom-ready', () => {
        try {
          const url = guest.getURL()
          const id = (url.startsWith('about:blank#') ? url.slice('about:blank#'.length) : '') as DesktopBrowserLeaseId
          const lease = this.leases.get(id)
          if (lease === undefined || lease.owner !== owner || lease.guest !== undefined) {
            guest.close({ waitForBeforeUnload: false })
            return
          }
          lease.guest = guest
          attachedLease = id
          lease.releaseInput = attachInput(guest, id)
          lease.releaseGuest = releaseGuest
          guest.once('destroyed', () => { lease.releaseInput?.(); releaseGuest(); this.leases.delete(id) })
        } catch (error) {
          // A guest that cannot be bound is closed rather than left headless in
          // the window: the renderer then reports the tab as unable to load.
          console.error('desktop browser: cannot bind the guest', error)
          guest.close({ waitForBeforeUnload: false })
        }
      })
      guest.setWindowOpenHandler(({ url, postBody }) => {
        const lease = attachedLease === undefined ? undefined : this.leases.get(attachedLease)
        if (attachedLease !== undefined && lease?.guest === guest && lease.owner === owner && !owner.isDestroyed()
          && postBody === undefined && this.allowedNavigation(url)) {
          const request: DesktopBrowserOpenRequest = { lease: attachedLease, url: new URL(url).href }
          owner.send(DESKTOP_IPC.browserOpenRequested, request)
        } else if (lease !== undefined) {
          this.notify(lease, 'popup-blocked', 'popup-blocked', { url: url.slice(0, 2048) })
        }
        return { action: 'deny' }
      })
      // Every guest observer is contained: a listener that throws must not end
      // the navigation it was watching, because the renderer would then show a
      // load failure for a page the guest is actually still loading.
      const guard = (phase: string, handler: (event: Electron.Event, ...args: unknown[]) => void) =>
        (event: Electron.Event, ...args: unknown[]): void => {
          try { handler(event, ...args) }
          catch (error) { console.error(`desktop browser: ${phase} failed:`, error) }
        }
      onGuest('will-frame-navigate', guard('will-frame-navigate', (event) => {
        const navigation = event as Electron.Event & { readonly isMainFrame: boolean; readonly url: string }
        if (navigation.isMainFrame && !this.allowedNavigation(navigation.url)) event.preventDefault()
      }))
      onGuest('will-redirect', guard('will-redirect', (event, url) => {
        const redirect = event as Electron.Event & { readonly isMainFrame: boolean }
        if (redirect.isMainFrame && typeof url === 'string' && !this.allowedNavigation(url)) event.preventDefault()
      }))
      onGuest('will-attach-webview', (event: Electron.Event) => { event.preventDefault() })
      // HTTP authentication has no credential prompt in the sidebar: keep the
      // refusal explicit instead of failing silently.
      onGuest('login', (event: Electron.Event, _details: unknown, _authInfo: unknown, callback: () => void) => {
        event.preventDefault()
        callback()
        if (attachedLease !== undefined) {
          const lease = this.leases.get(attachedLease)
          if (lease !== undefined) this.notify(lease, 'permission', 'auth-required', {})
        }
      })
      // The document publishes its own icon here; a tab then carries the site's
      // identity instead of a generic glyph. Only an approved icon URL is
      // forwarded, and only for the guest this lease owns.
      onGuest('page-favicon-updated', (_event, favicons: unknown) => {
        if (attachedLease === undefined) return
        const lease = this.leases.get(attachedLease)
        if (lease === undefined || lease.guest !== guest || lease.owner.isDestroyed()) return
        const icon = Array.isArray(favicons)
          ? favicons.find((value): value is string =>
            typeof value === 'string' && value.length <= 4096 && /^(?:https?:|data:image\/)/u.test(value))
          : undefined
        if (icon === undefined) return
        lease.owner.send(DESKTOP_IPC.browserFavicon, { lease: attachedLease, url: icon })
      })
      // A guest has no native menu of its own: the shell answers the click with
      // the navigation and selection actions a browser offers on a page.
      onGuest('context-menu', (_event, params: Electron.ContextMenuParams) => {
        if (attachedLease === undefined || this.pageMenu === undefined) return
        const lease = this.leases.get(attachedLease)
        if (lease === undefined || lease.guest !== guest || lease.owner.isDestroyed()) return
        try { this.pageMenu(guest, lease.owner, params) }
        catch (error) { console.error('desktop browser: the page menu failed', error) }
      })
      // A focused document keeps the keyboard, so the browser's own chords are
      // recognized here and handed to the chrome, the way a window-level browser
      // receives them. Preventing the event also keeps the shell's shortcut
      // layer from running the same chord as a page shortcut.
      onGuest('before-input-event', (event: Electron.Event, input: Electron.Input) => {
        if (attachedLease === undefined) return
        const command = guestShortcut(input, !app.isPackaged)
        if (command === undefined) return
        event.preventDefault()
        const lease = this.leases.get(attachedLease)
        if (lease === undefined || lease.guest !== guest || lease.owner.isDestroyed()) return
        lease.owner.send(DESKTOP_IPC.browserShortcut, { lease: attachedLease, command })
      })
      onGuest('enter-html-full-screen', () => {
        if (attachedLease === undefined || owner.isDestroyed()) return
        owner.send(DESKTOP_IPC.browserFullscreen, { lease: attachedLease, fullscreen: true })
      })
      onGuest('leave-html-full-screen', () => {
        if (attachedLease === undefined || owner.isDestroyed()) return
        owner.send(DESKTOP_IPC.browserFullscreen, { lease: attachedLease, fullscreen: false })
      })
    })
    const releaseAll = (): void => {
      for (const [id, lease] of this.leases) {
        if (lease.owner === owner) void this.release(owner, id).catch((error: unknown) => { console.error(error) })
      }
    }
    owner.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) releaseAll()
    })
    owner.on('render-process-gone', releaseAll)
    owner.once('destroyed', releaseAll)
  }

  /**
   * Resolve the guest behind one authenticated control request.
   * @param owner - authenticated IPC sender.
   * @param request - payload that must name a lease.
   * @param operation - operation name, used in the refusal message.
   * @returns the live guest, which may still be navigating.
   * @throws when the sender does not own a live guest under that lease.
   */
  private guestOf(owner: WebContents, request: unknown, operation: string): WebContents {
    const lease = typeof request === 'object' && request !== null
      ? this.leases.get((request as { lease?: unknown }).lease as DesktopBrowserLeaseId)
      : undefined
    if (lease === undefined || lease.owner !== owner || lease.guest === undefined || lease.guest.isDestroyed()) {
      throw new Error(`desktop browser: ${operation} was asked for a guest this window does not own`)
    }
    return lease.guest
  }

  /** Push one untranslated notice to the owning renderer. */
  private notify(lease: GuestLease, kind: GuestNotice['kind'], copy: string, values: GuestNotice['values']): void {
    if (lease.owner.isDestroyed()) return
    const notice: GuestNotice = { kind, copy, values }
    lease.owner.send(DESKTOP_IPC.browserGuestNotice, notice)
  }

  /** Destroy one lease's guest and wait for the process to go away. */
  private async destroyGuest(lease: GuestLease): Promise<void> {
    const guest = lease.guest
    lease.guest = undefined
    if (guest === undefined || guest.isDestroyed()) return
    const destroyed = new Promise<void>((resolve) => { guest.once('destroyed', resolve) })
    guest.close({ waitForBeforeUnload: false })
    await destroyed
  }

  private configureSession(browserSession: Session): void {
    // Every permission the guest asks for is refused, and the refusal is
    // reported rather than left as a silent no-op: a page that needs a camera
    // or a clipboard has to say so in the sidebar instead of doing nothing.
    browserSession.setPermissionRequestHandler((_contents, permission, callback) => {
      callback(false)
      const lease = this.activeLeaseOf(browserSession)
      if (lease !== undefined) this.notify(lease, 'permission', 'permission-denied', { permission })
    })
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setDevicePermissionHandler(() => false)
    browserSession.setDisplayMediaRequestHandler((_request, callback) => { callback({}) })
    browserSession.on('will-download', (event, item) => {
      event.preventDefault()
      const urls = item.getURLChain()
      const url = urls.at(-1) ?? item.getURL()
      // will-download carries no owner WebContents on every Electron line, so the
      // active lease of this session is the reporting page.
      const lease = this.activeLeaseOf(browserSession)
      if (lease === undefined || lease.lastDownloadUrl === url) return
      lease.lastDownloadUrl = url
      this.notify(lease, 'download', 'download-blocked', { filename: item.getFilename().slice(0, 256) })
    })
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      const url = new URL(details.url)
      const network = ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
      callback({ cancel: network
        ? url.username !== '' || url.password !== '' || this.isApplicationHost(url)
        : !['about:', 'data:', 'blob:'].includes(url.protocol) })
    })
  }

  /** The live lease our session stores its cookies under, when one exists. */
  private activeLeaseOf(browserSession: Session): GuestLease | undefined {
    for (const lease of this.leases.values()) {
      if (lease.guest === undefined || lease.guest.isDestroyed()) continue
      if (session.fromPartition(lease.partition) === browserSession) return lease
    }
    return undefined
  }

  private allowedNavigation(value: string): boolean {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && url.username === '' && url.password === ''
      && !this.isApplicationHost(url)
  }

  private isApplicationHost(url: URL): boolean {
    const value = this.hostUrl()
    if (value === undefined) return false
    const host = new URL(value)
    return url.port === host.port
      && (url.hostname === host.hostname || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  }
}
