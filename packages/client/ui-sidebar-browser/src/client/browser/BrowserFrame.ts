/** Carrier-neutral page navigation and observable state. */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BrowserTarget } from './url.ts'

/** A loading failure, optionally carrying the underlying browser's diagnostic. */
export interface BrowserLoadError {
  readonly code: number | undefined
  readonly description: string | undefined
}

/** State consumed by common browser chrome, without DOM or carrier identifiers. */
export interface BrowserFrameState {
  readonly target: BrowserTarget | undefined
  readonly address: 'empty' | 'requested' | 'observed' | 'unknown'
  readonly loading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly error: BrowserLoadError | undefined
  /** Undefined when this provider does not expose a sandbox control. */
  readonly sandboxEnabled: boolean | undefined
  /** Whether the page has started and can therefore be stopped (undefined when unsupported). */
  readonly canStop?: boolean | undefined
  /** Provider-maintained page zoom in percent (100 = none); undefined when unsupported. */
  readonly zoomPercent?: number | undefined
  /** The current document's own site icon, when its carrier publishes one. */
  readonly favicon?: string | undefined
  /** Whether the carrier can render ordinary web pages at all (undefined means yes). */
  readonly unsupported?: boolean | undefined
  /**
   * Whether the carrier can still abandon a load it started. False while a
   * settling page has reported loading but has nothing left to stop.
   */
  readonly stoppable?: boolean | undefined
}

/** Optional iframe policy control, not an Electron process-sandbox switch. */
export interface BrowserSandboxControl {
  /** @param enabled - whether the provider's embedding sandbox is enforced. */
  setEnabled(enabled: boolean): void
  /**
   * Whether the current document has not reported its load yet. A carrier with
   * no start/stop channel leaves `loading` set for a settling page, so the
   * chrome needs this to decide whether Stop is a real offer.
   */
  readonly inFlight?: boolean
}

/** In-page find results for the current query. */
export interface BrowserFindState {
  readonly matches: number
  readonly activeMatch: number
}

/** One entry of the page's own navigation history. */
export interface BrowserHistoryEntryState {
  readonly url: string
  readonly title: string
}

/** A page's navigation history and the entry it currently shows. */
export interface BrowserNavigationHistory {
  readonly entries: readonly BrowserHistoryEntryState[]
  readonly active: number
}

/** One page-owned notice the chrome surfaces to the user. */
export type BrowserGuestNotice = 'download-blocked' | 'permission-denied' | 'popup-blocked' | 'auth-required'

/**
 * Provider capabilities beyond navigation. Every member is optional so a
 * carrier without it simply renders no affordance for that ability.
 */
export interface BrowserFrameControls {
  /** @param fullscreen - whether the page should present itself full screen. */
  setFullscreen?(fullscreen: boolean): void
  /** Open the carrier's own page inspector. */
  openDevTools?(): void
  /** Stop the in-flight navigation. */
  stop?(): void
  /** Print the current document. */
  print?(): void
  /**
   * Find `query` in the current document.
   * @param query - the text; an empty string clears the selection.
   * @param options - direction and whether to step to the next match.
   */
  find?(query: string, options: { readonly forward: boolean; readonly findNext: boolean }): Promise<BrowserFindState>
  /** Clear the find selection without changing the query history. */
  stopFind?(): void
  /** @param percent - the page zoom in percent. */
  setZoom?(percent: number): void
  /** Mute or unmute the page's audio. */
  setMuted?(muted: boolean): void
  /** The page's own history, for the menu a browser shows on a long press. */
  history?(): Promise<BrowserNavigationHistory>
  /** @param index - the history entry to show. */
  goToHistory?(index: number): void
}

/** Navigation owns page lifetime; mounting and hiding belong to BrowserPresentation. */
export interface BrowserFrame extends HostObservable<BrowserFrameState> {
  readonly sandbox?: BrowserSandboxControl
  readonly controls?: BrowserFrameControls
  /** @param target - validated HTTP(S) address; loading failures are published in state. */
  loadUrl(target: BrowserTarget): void
  /**
   * Present a guest the user already picked, such as a `data:` URL the tenant
   * store produced. Carriers that cannot host anything but HTTP(S) fall back to
   * {@link BrowserFrame.loadUrl}'s allowlist by ignoring it.
   * @param url - an already-approved address.
   */
  loadApproved?(url: string): void
  /**
   * Present a local file the user picked for viewing.
   * @param url - a normalized `file:` URL chosen through a native dialog.
   */
  loadFile?(url: string): void
  /** Move backward when the provider reports an available entry. */
  goBack(): void
  /** Move forward when the provider reports an available entry. */
  goForward(): void
  /** Reload the current address without creating a new history entry. */
  reload(): void
  /** Reload bypassing the HTTP cache; carriers without that distinction reload normally. */
  reloadIgnoringCache?(): void
  /** @returns after the page, listeners and pending initialization have been released; repeated calls join disposal. */
  dispose(): Promise<void>
}

/**
 * Create idle navigation state without a page target.
 * @returns state before any page has been requested.
 */
export function emptyBrowserFrame(): BrowserFrameState {
  return { target: undefined, address: 'empty', loading: false, canGoBack: false, canGoForward: false,
    error: undefined, sandboxEnabled: undefined }
}
