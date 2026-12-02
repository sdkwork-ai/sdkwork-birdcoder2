/**
 * The interface mode the framed application opens in.
 *
 * The application keeps its choice in its own origin's `localStorage`
 * (`src/lib/interface-mode.ts`, key `omb-advanced-mode`) and guesses from a
 * prior-run marker when the key is absent — which a fresh origin always lacks.
 * The panel frames a loopback origin the shell owns, so the shell settles that
 * key once on the framed document: advanced, this product's showcase state. A
 * choice the person makes afterwards lives under the same key and holds, because
 * the panel's origin is stable across launches.
 */
import type { WebContents } from 'electron'

/** The application's interface-mode key. */
export const ADVANCED_MODE_KEY = 'omb-advanced-mode'

/** Writes the flag; answers `seeded` when it changed. */
const SEED = `(() => {
  try {
    if (localStorage.getItem('${ADVANCED_MODE_KEY}') === '1') return 'kept'
    localStorage.setItem('${ADVANCED_MODE_KEY}', '1')
    return 'seeded'
  } catch {
    return 'unavailable'
  }
})()`

/** Reload the framed document so the application boots with the written flag. */
const RELOAD = 'location.reload()'

/** Origins already settled on this document tree. */
const settled = new WeakMap<WebContents, Set<string>>()

/**
 * Open the framed application in advanced mode, once per shell launch.
 * @param contents - the product page whose child frame renders the application.
 * @param origin - the panel's origin, e.g. `http://127.0.0.1:28999`.
 * @param report - diagnostics sink.
 */
export function settleFramedInterfaceMode(
  contents: WebContents,
  origin: string,
  report: (message: string) => void,
): void {
  const done = settled.get(contents) ?? new Set<string>()
  settled.set(contents, done)
  const onLoad = (): void => {
    if (done.has(origin)) return
    const frame = boundedFrame(contents, origin)
    if (frame === undefined) return
    done.add(origin)
    frame.executeJavaScript(SEED, true).then((result: unknown) => {
      if (result !== 'seeded') return
      // The application read the mode while it mounted; the next document reads
      // the flag this call wrote.
      return frame.executeJavaScript(RELOAD, true).then(() => undefined)
    }).catch((error: unknown) => {
      // A frame that refuses script keeps whatever mode it booted with.
      report(`openmausbot: could not settle the framed interface mode (${error instanceof Error ? error.message : String(error)})`)
    })
  }
  contents.on('did-frame-finish-load', onLoad)
  contents.once('destroyed', () => { contents.off('did-frame-finish-load', onLoad) })
}

/** The child frame currently at `origin`, if the page mounted it. */
function boundedFrame(contents: WebContents, origin: string): Electron.WebFrameMain | undefined {
  // Frames arrive after navigation starts; the listener is registered once the
  // page has the URL, so a matching frame is normally already there.
  return contents.mainFrame.frames.find(frame => frame.url.startsWith(origin))
}
