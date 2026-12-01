/**
 * Carrier selection for the Web profile: the host's real-browser stream.
 *
 * The page is a real Chromium on the host, so sites that refuse framing open
 * normally. The carrier connects on creation; a deployment without a browser
 * engine reports that through the frame's own error, which is what the chrome
 * shows. Registration stays synchronous because the factory never awaits.
 */
import type { BrowserPage, BrowserPageFactory, BrowserPageOptions } from './browser/BrowserPage.ts'
import { RemotePage } from './browser/remote.ts'
import { RemotePresentation } from './view/RemoteSurface.tsx'

/** Path that reports engine availability, for a deployment's own diagnostics. */
export const BROWSER_STATUS_PATH = 'browser-status'

/**
 * Build the page over the host's stream.
 * @param options - saved navigation and the source-tab callback.
 * @returns the carrier-backed page.
 */
export function createBrowserPage(options: BrowserPageOptions): BrowserPage {
  // The page is built first because the presentation needs it; frames that
  // arrive before the presentation exists are dropped, and Chrome resends.
  const sink: { presentation?: RemotePresentation } = {}
  const page = new RemotePage(options, {
    onFrame: (frame) => { sink.presentation?.paint(frame) },
    onState: () => {},
    onFailure: (message) => { console.error(`Sidebar browser stream failed: ${message}`) },
  })
  const presentation = new RemotePresentation(page)
  sink.presentation = presentation
  return { frame: page, presentation, options }
}

/** The Web profile's page factory. */
export const browserPageFactory: BrowserPageFactory = createBrowserPage
