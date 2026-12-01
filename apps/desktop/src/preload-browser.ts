/** Lease-scoped browser operations and one main-process event subscription per window. */
import { ipcRenderer } from 'electron'
import type {
  DesktopBrowserBridge,
  DesktopBrowserFindRequest,
  DesktopBrowserFindResult,
  DesktopBrowserGuestNotice,
  DesktopBrowserLeaseId,
} from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import { DESKTOP_IPC } from './ipc.ts'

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
  }
}
