/** Composition of one navigation provider and its presentation. */
import type { DesktopBrowserGuestNotice, DesktopBrowserShortcut } from '../../types.ts'
import type { BrowserPresentation } from '../view/BrowserPresentation.ts'
import type { BrowserFrame } from './BrowserFrame.ts'
import type { BrowserTabState } from './BrowserPersistence.ts'
import type { BrowserSearchEngine } from './url.ts'

/** Provider construction inputs; persistence does not enter the live navigation interface. */
export interface BrowserPageOptions {
  readonly initial: BrowserTabState | undefined
  readonly persist: (state: BrowserTabState) => void
  readonly openRequested: (url: string) => void
  /**
   * A page-owned notice the carrier reports (a blocked download, a refused
   * permission, a blocked pop-up). Providers without such signals never call it.
   */
  readonly onNotice?: (notice: DesktopBrowserGuestNotice) => void
  /**
   * The search engine free address-bar text resolves through, read at submit
   * time so a preference change reaches the next search.
   */
  readonly searchEngine?: () => BrowserSearchEngine
  /**
   * A browser chord the carrier recognized while the page had focus; the
   * chrome answers it with the same action its own control performs.
   */
  readonly shortcut?: (command: DesktopBrowserShortcut) => void
}

/** The owning controller disposes frame; UI mounts only presentation. */
export interface BrowserPage {
  readonly frame: BrowserFrame
  readonly presentation: BrowserPresentation
  /**
   * The construction inputs, when the provider keeps them. The controller reads
   * the search engine through this bag at submit time.
   */
  readonly options?: BrowserPageOptions
}

/** Construct an idle provider without attaching DOM; saved navigation waits for an explicit frame command. */
export type BrowserPageFactory = (options: BrowserPageOptions) => BrowserPage
