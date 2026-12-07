/**
 * The native view behind the Bot page paints above the page, so its lifetime is
 * narrow: a close that lands while the first document is still loading has to win,
 * a fresh document is only revealed once the page reports where its column actually
 * is, and leaving Bot mode conceals the view instead of destroying the application.
 */
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  views: [] as {
    bounds?: unknown
    visible: boolean
    webContents: {
      closed: boolean
      visibleCalls: boolean[]
      close(): void
      on(): void
      setWindowOpenHandler(): void
      loadURL(): Promise<void>
      executeJavaScript(): Promise<string>
      reload(): void
      capturePage(): Promise<{ isEmpty(): boolean }>
      send(): void
    }
  }[],
  blockLoad: false,
  releaseLoad: undefined as (() => void) | undefined,
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '0.0.0-test' },
  session: { fromPartition: () => ({ webRequest: { onBeforeSendHeaders: () => {} } }) },
  shell: { openExternal: async () => {} },
  WebContentsView: class {
    bounds: unknown = undefined
    visible = true
    webContents = {
      closed: false,
      visibleCalls: [] as boolean[],
      close() { (this as { closed: boolean }).closed = true },
      on() {},
      setWindowOpenHandler() {},
      async loadURL() {
        if (!state.blockLoad) return
        await new Promise<void>((resolve) => { state.releaseLoad = resolve })
      },
      async executeJavaScript() { return 'kept' },
      reload() {},
      async capturePage() { return { isEmpty: () => true } },
      send() {},
    }

    constructor() { state.views.push(this) }

    setBounds(bounds: unknown) { this.bounds = bounds }

    getVisible() { return this.visible }

    setVisible(visible: boolean) {
      this.visible = visible
      this.webContents.visibleCalls.push(visible)
    }
  },
}))

const { OpenMausBotView } = await import('../src/openmausbot/view.ts')

/**
 * A window-owner stub exposing only the child-view calls the view makes.
 * @returns the owner and its child list.
 */
function owner() {
  const children: unknown[] = []
  return {
    children,
    contentView: {
      addChildView: (view: unknown) => { children.push(view) },
      removeChildView: (view: unknown) => {
        const at = children.indexOf(view)
        if (at >= 0) children.splice(at, 1)
      },
    },
  }
}

const bounds = { x: 0, y: 0, width: 900, height: 700 }

describe('OpenMausBotView lifetime', () => {
  it('removes a view that was closed while its first document loaded', async () => {
    state.blockLoad = true
    const window = owner()
    const view = new OpenMausBotView(() => window as never)
    const opening = view.open(new URL('http://127.0.0.1:4321/'), bounds, 'owner')
    await vi.waitFor(() => { expect(window.children).toHaveLength(1) })
    view.close()
    state.releaseLoad?.()
    await opening
    expect(window.children).toHaveLength(0)
    const fake = state.views.at(-1)
    expect(fake?.webContents.closed).toBe(true)
    // Never revealed after the close: a revealed view paints above the page.
    expect(fake?.webContents.visibleCalls).toEqual([false])
  })

  it('conceals on hide without destroying the application, and destroys on close', async () => {
    state.blockLoad = false
    const window = owner()
    const view = new OpenMausBotView(() => window as never)
    await view.open(new URL('http://127.0.0.1:4321/'), bounds, 'owner')
    // A fresh document waits for the page's settled rectangle before it is revealed.
    expect(view.visible).toBe(false)
    view.setBounds(bounds)
    expect(view.visible).toBe(true)
    const fake = state.views.at(-1)
    expect(fake?.webContents.visibleCalls).toEqual([false, true])
    // Leaving Bot mode detaches and conceals, but keeps the document and its state.
    view.hide()
    expect(window.children).toHaveLength(0)
    expect(view.visible).toBe(false)
    expect(fake?.webContents.closed).toBe(false)
    // Quitting is what actually releases the process.
    view.close()
    expect(fake?.webContents.closed).toBe(true)
  })

  it('reveals the view at the newest rectangle reported after it loaded', async () => {
    state.blockLoad = true
    const window = owner()
    const view = new OpenMausBotView(() => window as never)
    const opening = view.open(new URL('http://127.0.0.1:4321/'), bounds, 'owner')
    await vi.waitFor(() => { expect(window.children).toHaveLength(1) })
    // The window or a column settles while the server and document load.
    const settled = { x: 56, y: 40, width: 700, height: 600 }
    view.setBounds(settled)
    state.releaseLoad?.()
    await opening
    // Still concealed: the reveal follows the page's next report, not the pre-layout one.
    expect(state.views.at(-1)?.visible).toBe(false)
    view.setBounds(settled)
    expect(state.views.at(-1)?.bounds).toEqual(settled)
    expect(state.views.at(-1)?.visible).toBe(true)
  })
})
