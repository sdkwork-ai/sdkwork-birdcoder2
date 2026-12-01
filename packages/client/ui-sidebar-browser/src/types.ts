/** Type-only Electron bridge declarations shared by the desktop shell and browser provider. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Main-issued identity of one guest reservation. */
export type DesktopBrowserLeaseId = Branded<'DesktopBrowserLeaseId'>

/** A guest's approved, process-local storage partition. */
export interface DesktopBrowserReservation {
  readonly lease: DesktopBrowserLeaseId
  readonly partition: string
}

/** Main-approved request to open an HTTP(S) page from an existing guest. */
export interface DesktopBrowserOpenRequest {
  readonly lease: DesktopBrowserLeaseId
  readonly url: string
}

/** Bounded in-page text search the main process answers through `findInPage`. */
export interface DesktopBrowserFindRequest {
  readonly lease: DesktopBrowserLeaseId
  readonly text: string
  readonly forward: boolean
  readonly findNext: boolean
}

/** Where a find request settled: a match count, or the reason nothing ran. */
export interface DesktopBrowserFindResult {
  readonly activeMatchOrdinal: number
  readonly matches: number
  readonly final: boolean
}

/** One guest page asking the renderer to publish a page-level notice. */
export interface DesktopBrowserGuestNotice {
  readonly lease: DesktopBrowserLeaseId
  readonly kind: 'download' | 'permission' | 'popup-blocked'
  /** Renderer copy key: the stable name of the notice, never localized text. */
  readonly copy: string
  /** Values interpolated into the copy by the renderer. */
  readonly values: Readonly<Record<string, string>>
}

/** The guest capabilities the renderer drives through the main process. */
export interface DesktopBrowserGuestControls {
  /** Print the guest's current document through the system print dialog. */
  print(lease: DesktopBrowserLeaseId): Promise<void>
  /** Enter or leave the guest's full-screen presentation. */
  setFullscreen(lease: DesktopBrowserLeaseId, fullscreen: boolean): Promise<void>
  /** Stop the guest's current load. */
  stop(lease: DesktopBrowserLeaseId): Promise<void>
  /** Run the guest's own DevTools in a detached window (development builds only). */
  openDevTools(lease: DesktopBrowserLeaseId): Promise<void>
}

/** Origin-scoped operations; no Electron objects or arbitrary IPC cross this interface. */
export interface DesktopBrowserBridge {
  /** @param workspace - resolved storage account. @returns one approved guest reservation. */
  acquire(workspace: string): Promise<DesktopBrowserReservation>
  /** @param lease - the caller's reservation. @returns after its guest has been destroyed. */
  release(lease: DesktopBrowserLeaseId): Promise<void>
  /** @param lease - originating guest. @param listener - approved URL consumer. @returns unsubscribe callback. */
  onOpenRequested(lease: DesktopBrowserLeaseId, listener: (url: string) => void): () => void
  /**
   * Guest controls beyond navigation. Absent on a shell that predates them, so
   * the renderer hides the affordances instead of calling a missing method.
   */
  readonly guests?: DesktopBrowserGuestControls
  /**
   * Bounded in-page text search over one guest.
   * @param request - the guest, the query, and the direction/step flags.
   * @returns the settled match count.
   */
  find?(request: DesktopBrowserFindRequest): Promise<DesktopBrowserFindResult>
  /**
   * Main-owned page notices for one guest (blocked downloads, denied
   * permissions, blocked popups). The renderer owns the copy.
   * @param lease - originating guest.
   * @param listener - notice consumer.
   * @returns unsubscribe callback.
   */
  onGuestNotice?(lease: DesktopBrowserLeaseId, listener: (notice: DesktopBrowserGuestNotice) => void): () => void
}
