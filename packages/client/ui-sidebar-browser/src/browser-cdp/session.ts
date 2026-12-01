/**
 * One real browser page, driven over the DevTools protocol.
 *
 * The session exposes exactly what the client chrome talks to: a JPEG stream
 * of the viewport, the navigation state a toolbar needs, and input events in
 * CSS pixels. The client never sees CDP, and the page behaves like Chrome —
 * form fields, scripts, cookies, and every site that refuses to be framed.
 */
import type { CdpConnection, CdpEvent } from './cdp.ts'

/** One pointer or wheel event the client forwards. */
export interface BrowserInputEvent {
  readonly type: 'mouse' | 'wheel' | 'key' | 'text' | 'navigation'
  readonly x?: number
  readonly y?: number
  readonly button?: 'left' | 'middle' | 'right'
  readonly action?: 'down' | 'up' | 'move'
  readonly deltaX?: number
  readonly deltaY?: number
  readonly key?: string
  readonly code?: string
  /** Modifier bits, as the DOM's `KeyboardEvent`/`MouseEvent` report them. */
  readonly modifiers?: number
  readonly text?: string
  /** For `navigation`: the command the toolbar issued. */
  readonly command?: 'back' | 'forward' | 'reload' | 'stop' | 'navigate' | 'hard-reload'
  readonly url?: string
  readonly width?: number
  readonly height?: number
}

/** What the client's toolbar and tab chip read. */
export interface BrowserViewportState {
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  /** The page's own viewport size in CSS pixels; frames scale to the client's box. */
  readonly width: number
  readonly height: number
}

/** One captured frame delivered to the client. */
export interface BrowserFrameMessage {
  readonly type: 'frame'
  readonly data: string
  readonly state: BrowserViewportState
}

/** The page behind a session; owned by the host plugin. */
export interface BrowserSession {
  readonly id: string
  /** The current navigation state. */
  getState(): BrowserViewportState
  /**
   * Send one input or navigation event.
   * @param event - the forwarded event.
   */
  input(event: BrowserInputEvent): Promise<void>
  /**
   * Resize the page's viewport.
   * @param width - CSS pixels.
   * @param height - CSS pixels.
   */
  resize(width: number, height: number): Promise<void>
  /** Close the session and its page. */
  close(): Promise<void>
}

/** How often the protocol's quality setting lets Chrome downgrade a frame. */
const FRAME_QUALITY = 62

/**
 * Open a page in an existing browser connection.
 * @param connection - the browser-level CDP connection.
 * @param initialUrl - the page to open, if the client already has one.
 * @param onFrame - called for every captured frame.
 * @param onState - called whenever the navigation state changes.
 * @returns the live session.
 */
export async function openBrowserSession(
  connection: CdpConnection,
  initialUrl: string | undefined,
  onFrame: (message: BrowserFrameMessage) => void,
  onState: (state: BrowserViewportState) => void,
): Promise<BrowserSession> {
  const state = {
    url: initialUrl ?? 'about:blank', title: '', loading: false,
    canGoBack: false, canGoForward: false, width: 1280, height: 800,
  }
  let closed = false

  /** Re-read history availability, which CDP only reports by probing. */
  const refreshHistory = async (): Promise<void> => {
    try {
      const history = await connection.sendTo(sessionId, 'Page.getNavigationHistory') as {
        currentIndex: number
        entries: readonly { readonly id: number; readonly url: string; readonly title: string }[]
      }
      state.canGoBack = history.currentIndex > 0
      state.canGoForward = history.currentIndex < history.entries.length - 1
      const current = history.entries[history.currentIndex]
      if (current !== undefined) {
        state.url = current.url
        if (current.title !== '') state.title = current.title
      }
      onState({ ...state })
    } catch {
      // A page mid-teardown cannot answer; the next event settles the state.
    }
  }

  const target = await connection.send('Target.createTarget', { url: initialUrl ?? 'about:blank' }) as { targetId: string }
  const attached = await connection.send('Target.attachToTarget', { targetId: target.targetId, flatten: true }) as { sessionId: string }
  const sessionId = attached.sessionId

  const send = async (method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> => {
    return await connection.sendTo(sessionId, method, params)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  // Screencast frames are how the page reaches the client; every frame carries
  // whatever the DOM has already painted.
  await send('Page.startScreencast', { format: 'jpeg', quality: FRAME_QUALITY, maxWidth: 1600, maxHeight: 1600, everyNthFrame: 1 })
  if (initialUrl !== undefined) {
    await send('Page.navigate', { url: initialUrl }).catch(() => {})
  }

  const unsubscribe = connection.subscribe((event: CdpEvent) => {
    if (closed) return
    const params = event.params as {
      readonly data?: string
      readonly sessionId?: string
      readonly frame?: { readonly url?: string }
      readonly timestamp?: number
    } | undefined
    if (event.method === 'Page.frameNavigated' && params?.frame !== undefined) {
      if (params.frame.url !== undefined && params.frame.url !== '') state.url = params.frame.url
      state.loading = true
      onState({ ...state })
      void refreshHistory()
      return
    }
    if (event.method === 'Page.screencastFrame' && params?.data !== undefined) {
      onFrame({ type: 'frame', data: params.data, state: { ...state } })
      // Chrome only sends the next frame after this acknowledgement. The ack's
      // id rides the top-level frame, not the event payload.
      const ackId = (event.params as { readonly sessionId?: unknown } | undefined)?.sessionId
      const session = typeof ackId === 'number' ? ackId : undefined
      if (session !== undefined) void send('Page.screencastFrameAck', { sessionId: session }).catch(() => {})
      return
    }
    if (event.method === 'Page.loadEventFired') {
      state.loading = false
      void refreshHistory()
      return
    }
    if (event.method === 'Page.domContentEventFired') {
      void refreshHistory()
      return
    }
    if (event.method === 'Page.frameStoppedLoading') {
      state.loading = false
      onState({ ...state })
      return
    }
    if (event.method === 'Page.frameStartedLoading') {
      state.loading = true
      onState({ ...state })
      return
    }
    if (event.method === 'Page.javascriptDialogOpening') {
      // An alert blocks the page forever in a headless browser; accept it so
      // the reader's page keeps working.
      void send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
    }
  })

  /** Run one navigation command the toolbar issued. */
  const navigate = async (command: BrowserInputEvent['command'], url?: string): Promise<void> => {
    try {
      if (command === 'navigate' && url !== undefined) await send('Page.navigate', { url })
      else if (command === 'reload') await send('Page.reload', {})
      else if (command === 'hard-reload') await send('Page.reload', { ignoreCache: true })
      else if (command === 'stop') await send('Page.stopLoading', {})
      else {
        const history = await send('Page.getNavigationHistory') as {
          currentIndex: number
          entries: readonly { readonly id: number }[]
        }
        const index = command === 'back' ? history.currentIndex - 1 : history.currentIndex + 1
        const entry = history.entries[index]
        if (entry !== undefined) await send('Page.navigateToHistoryEntry', { entryId: entry.id })
      }
      await refreshHistory()
    } catch (error) {
      console.error('browser: navigation command failed', error)
    }
  }

  /** Map a DOM mouse button index onto the protocol's names. */
  const buttonName = (button: BrowserInputEvent['button']): 'left' | 'middle' | 'right' =>
    button === 'middle' ? 'middle' : button === 'right' ? 'right' : 'left'

  return {
    id: target.targetId,
    getState: () => ({ ...state }),
    async input(event) {
      if (closed) return
      try {
        if (event.type === 'navigation') { await navigate(event.command, event.url); return }
        if (event.type === 'wheel') {
          await send('Input.dispatchMouseEvent', {
            type: 'mouseWheel', x: event.x ?? 0, y: event.y ?? 0,
            deltaX: event.deltaX ?? 0, deltaY: event.deltaY ?? 0, modifiers: event.modifiers ?? 0,
          })
          return
        }
        if (event.type === 'mouse') {
          await send('Input.dispatchMouseEvent', {
            type: event.action === 'down' ? 'mousePressed' : event.action === 'up' ? 'mouseReleased' : 'mouseMoved',
            x: event.x ?? 0, y: event.y ?? 0, button: buttonName(event.button),
            clickCount: event.action === 'move' ? 0 : 1,
            buttons: event.action === 'up' ? 0 : 1,
            modifiers: event.modifiers ?? 0,
          })
          return
        }
        if (event.type === 'text' && event.text !== undefined) {
          await send('Input.insertText', { text: event.text })
          return
        }
        if (event.type === 'key' && event.key !== undefined) {
          // The client sends a DOM key; the protocol wants a key descriptor.
          const text = event.key.length === 1 ? event.key : undefined
          await send('Input.dispatchKeyEvent', {
            type: text === undefined ? 'rawKeyDown' : 'keyDown',
            key: event.key,
            ...(text === undefined ? {} : { text }),
            modifiers: event.modifiers ?? 0,
          })
          await send('Input.dispatchKeyEvent', {
            type: 'keyUp', key: event.key, modifiers: event.modifiers ?? 0,
          })
        }
      } catch (error) {
        console.error('browser: input dispatch failed', error)
      }
    },
    async resize(width, height) {
      if (closed) return
      state.width = Math.max(320, Math.round(width))
      state.height = Math.max(240, Math.round(height))
      try {
        await send('Emulation.setDeviceMetricsOverride', {
          width: state.width, height: state.height, deviceScaleFactor: 1, mobile: false,
        })
        onState({ ...state })
      } catch (error) {
        console.error('browser: resize failed', error)
      }
    },
    async close() {
      if (closed) return
      closed = true
      unsubscribe()
      try {
        await send('Page.stopScreencast')
        await connection.send('Target.closeTarget', { targetId: target.targetId })
      } catch { /* the browser may already be gone */ }
    },
  }
}
