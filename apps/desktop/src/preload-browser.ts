/** Lease-scoped browser operations and one main-process event subscription per window. */
import { ipcRenderer } from 'electron'
import type {
  DesktopBrowserBridge,
  DesktopBrowserFindRequest,
  DesktopBrowserFindResult,
  DesktopBrowserGuestNotice,
  DesktopBrowserHistoryResult,
  DesktopBrowserShortcut,
  DesktopBrowserLeaseId,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

/** Chords the chrome answers; anything else a payload names is ignored. */
const SHORTCUTS: ReadonlySet<string> = new Set<DesktopBrowserShortcut>([
  'new-tab', 'close-tab', 'focus-address', 'reload', 'find', 'zoom-in', 'zoom-out',
  'zoom-reset', 'back', 'forward', 'bookmark', 'history', 'devtools',
])

/**
 * Validate one main-process notice payload.
 * @param request - the raw IPC payload.
 * @param lease - the lease this listener registered under.
 * @returns the notice for that lease, or undefined for anything malformed.
 */
function noticeOf(request: unknown, lease: DesktopBrowserLeaseId): DesktopBrowserGuestNotice | undefined {
  if (typeof request !== 'object' || request === null) return undefined
  // A cross-process payload is untrusted, so every member is re-read as unknown.
  const raw = request as Record<string, unknown>
  if (raw.lease !== lease) return undefined
  const kind = raw.kind
  if (kind !== 'download' && kind !== 'permission' && kind !== 'popup-blocked') return undefined
  const copy = raw.copy
  if (typeof copy !== 'string') return undefined
  const values: Record<string, string> = {}
  if (typeof raw.values === 'object' && raw.values !== null) {
    for (const [key, value] of Object.entries(raw.values)) if (typeof value === 'string') values[key] = value
  }
  return { lease, kind, copy, values }
}

/** @returns browser operations that expose neither IPC nor Electron objects. */
export function createDesktopBrowserBridge(): DesktopBrowserBridge {
  const listeners = new Map<DesktopBrowserLeaseId, Set<(url: string) => void>>()
  const noticeListeners = new Map<DesktopBrowserLeaseId, Set<(notice: DesktopBrowserGuestNotice) => void>>()
  const faviconListeners = new Map<DesktopBrowserLeaseId, Set<(url: string) => void>>()
  const shortcutListeners = new Map<DesktopBrowserLeaseId, Set<(command: DesktopBrowserShortcut) => void>>()
  const deliver = <T>(registry: Map<DesktopBrowserLeaseId, Set<(value: T) => void>>, lease: DesktopBrowserLeaseId, value: T): void => {
    const callbacks = registry.get(lease)
    if (callbacks === undefined) return
    for (const callback of [...callbacks]) {
      try { callback(value) }
      catch (error) { console.error('Desktop browser handler failed', error) }
    }
  }
  ipcRenderer.on(DESKTOP_IPC.browserOpenRequested, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || !('url' in request)
      || typeof request.lease !== 'string' || typeof request.url !== 'string') return
    deliver(listeners, request.lease as DesktopBrowserLeaseId, request.url)
  })
  ipcRenderer.on(DESKTOP_IPC.browserGuestNotice, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || typeof request.lease !== 'string') return
    const lease = request.lease as DesktopBrowserLeaseId
    const notice = noticeOf(request, lease)
    if (notice !== undefined) deliver(noticeListeners, lease, notice)
  })
  ipcRenderer.on(DESKTOP_IPC.browserFavicon, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || !('url' in request)) return
    if (typeof request.lease !== 'string' || typeof request.url !== 'string') return
    // Main already filtered the scheme; re-check here because a payload crossing
    // a process boundary is untrusted on this side too.
    if (request.url.length > 4096 || !/^(?:https?:|data:image\/)/u.test(request.url)) return
    deliver(faviconListeners, request.lease as DesktopBrowserLeaseId, request.url)
  })
  ipcRenderer.on(DESKTOP_IPC.browserShortcut, (_event, request: unknown) => {
    if (typeof request !== 'object' || request === null || !('lease' in request) || !('command' in request)) return
    if (typeof request.lease !== 'string' || typeof request.command !== 'string') return
    if (!SHORTCUTS.has(request.command)) return
    deliver(shortcutListeners, request.lease as DesktopBrowserLeaseId, request.command as DesktopBrowserShortcut)
  })
  /** Attach one callback under a lease and hand back its own disposer. */
  const subscribe = <T>(
    registry: Map<DesktopBrowserLeaseId, Set<(value: T) => void>>,
    lease: DesktopBrowserLeaseId,
    listener: (value: T) => void,
  ): () => void => {
    let callbacks = registry.get(lease)
    if (callbacks === undefined) { callbacks = new Set(); registry.set(lease, callbacks) }
    callbacks.add(listener)
    return () => {
      callbacks.delete(listener)
      if (callbacks.size === 0 && registry.get(lease) === callbacks) registry.delete(lease)
    }
  }
  return {
    acquire: workspace => ipcRenderer.invoke(DESKTOP_IPC.browserAcquire, workspace) as ReturnType<DesktopBrowserBridge['acquire']>,
    release: lease => ipcRenderer.invoke(DESKTOP_IPC.browserRelease, lease) as Promise<void>,
    onOpenRequested: (lease, listener) => subscribe(listeners, lease, listener),
    guests: {
      print: lease => ipcRenderer.invoke(DESKTOP_IPC.browserPrint, lease) as Promise<void>,
      setFullscreen: (lease, fullscreen) => ipcRenderer.invoke(DESKTOP_IPC.browserFullscreen, { lease, fullscreen }) as Promise<void>,
      stop: lease => ipcRenderer.invoke(DESKTOP_IPC.browserStop, lease) as Promise<void>,
      openDevTools: lease => ipcRenderer.invoke(DESKTOP_IPC.browserDevTools, lease) as Promise<void>,
    },
    find: (request: DesktopBrowserFindRequest) =>
      ipcRenderer.invoke(DESKTOP_IPC.browserFind, request) as Promise<DesktopBrowserFindResult>,
    onGuestNotice: (lease, listener) => subscribe(noticeListeners, lease, listener),
    onFavicon: (lease, listener) => subscribe(faviconListeners, lease, listener),
    history: lease => ipcRenderer.invoke(DESKTOP_IPC.browserHistory, { lease }) as Promise<DesktopBrowserHistoryResult>,
    goToHistoryEntry: (lease, index) =>
      ipcRenderer.invoke(DESKTOP_IPC.browserHistoryGo, { lease, index }) as Promise<void>,
    onShortcut: (lease, listener) => subscribe(shortcutListeners, lease, listener),
  }
}
