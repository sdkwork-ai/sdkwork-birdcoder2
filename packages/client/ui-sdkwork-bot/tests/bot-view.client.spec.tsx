// @vitest-environment jsdom
/**
 * Bot mode page spec: it asks the desktop module to cover the column with the
 * embedded application, follows the column's rectangle, refuses to start it while
 * no session is held, signs in from the gate and starts it with the session it
 * just established, makes room for a page surface that has to draw over that
 * column, explains an absent application, and tells a browser build the page is
 * desktop-hosted.
 *
 * The application is never framed here — the shell draws it in a native view, and
 * this page freezes one of its frames under whatever surface needs the view out
 * of the way.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BotView } from '../src/client/BotView.tsx'

/** Locale seat stand-in: keys render verbatim so assertions read the contract. */
const t = (key: string): string => key

/** The JPEG frame the shell answers with; the page shows it under an overlay. */
const FRAME = 'data:image/jpeg;base64,AAAA'

/** The session token the page hands over with an open. */
const TOKEN = 'session-token'

/** The shell bridge the page drives; `open` answers the origin it mounted. */
function stubBridge(url = 'http://127.0.0.1:28899') {
  const bridge = {
    open: vi.fn(async () => ({ url })),
    setBounds: vi.fn(async () => {}),
    setVisible: vi.fn(async () => {}),
    capture: vi.fn(async () => FRAME),
    close: vi.fn(async () => {}),
  }
  Reflect.set(globalThis, 'sdkworkDesktop', { botPanel: bridge })
  return bridge
}

/** Remove the bridge so the page sees a browser build. */
function clearBridge() {
  Reflect.deleteProperty(globalThis, 'sdkworkDesktop')
}

/**
 * Give the column a real box, and resolve hit tests to the column until a
 * surface is placed over it. jsdom lays nothing out, so both are stubbed.
 * @param host - the Bot page's own column element.
 */
function fakeGeometry(host: Element): { overlay: Element | null } {
  const box = { left: 56, top: 40, width: 1200, height: 700 } as const
  const state: { overlay: Element | null } = { overlay: null }
  host.getBoundingClientRect = () => ({
    ...box,
    x: box.left,
    y: box.top,
    right: box.left + box.width,
    bottom: box.top + box.height,
    toJSON: () => box,
  })
  // jsdom implements no hit testing, so the document's own resolver is installed
  // for the duration of the test.
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    writable: true,
    value: () => state.overlay ?? host,
  })
  return state
}

afterEach(() => {
  Reflect.deleteProperty(document, 'elementFromPoint')
})

const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo = ((selector: (info: { activePanelId: null; selectedEntryId: null }) => unknown) =>
  selector({ activePanelId: null, selectedEntryId: null })) as GlobalStandardProps['usePanelInfo']

/** The page's standard kit: inert, except the seats this spec drives. */
const standard = {
  ...allowAllAccess, ...responsiveHooks(), ...themeHooks(),
  useContextMenu: contextMenuHook(),
  useSessions: bindSnapshotSelector(createSnapshotStore<SessionListState>(
    { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} })),
  useWorkspaces: bindSnapshotSelector(createSnapshotStore<WorkspaceSnapshot>(
    { items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })),
  useSessionStatus,
  useSessionRetainInfo: () => undefined,
  useResource,
  usePanelInfo,
}

/** The session face the page injects, driven by a mutable state the test owns. */
function harness(options: {
  signedIn?: boolean
  requestSignIn?: () => Promise<boolean>
} = {}) {
  const state = { signedIn: options.signedIn ?? true }
  const requestSignIn = vi.fn(options.requestSignIn ?? (async () => true))
  const authToken = vi.fn(() => (state.signedIn ? TOKEN : undefined))
  // The injected hook is a generic snapshot selector: it returns whatever the
  // caller's selector projects, not `unknown`, so keep `S` flowing through.
  const useSignedIn = <S,>(selector: (value: boolean) => S): S => selector(state.signedIn)
  const props = { ...standard, useSignedIn, requestSignIn, authToken, t }
  return { state, props, requestSignIn, authToken }
}

/** Render the mode page with the standard kit, the session face, and its own copy. */
function renderPage(options: Parameters<typeof harness>[0] = {}) {
  const face = harness(options)
  const view = render(<BotView {...face.props} />)
  return { ...face, ...view }
}

describe('BotView', () => {
  it('asks the shell to cover its rectangle, and reports the column again when it resizes', async () => {
    const bridge = stubBridge()
    const { container, unmount } = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })
    const [bounds] = bridge.open.mock.calls[0] as unknown as [{ width: number; height: number }]
    expect(typeof bounds.width).toBe('number')
    // The application is never framed: no iframe exists in the page.
    expect(container.querySelector('iframe')).toBeNull()

    act(() => { window.dispatchEvent(new Event('resize')) })
    await waitFor(() => { expect(bridge.setBounds).toHaveBeenCalled() })

    unmount()
    await waitFor(() => { expect(bridge.close).toHaveBeenCalled() })
    clearBridge()
  })

  it('reports the column again after an open that outlived a resize', async () => {
    const bridge = stubBridge()
    let settle: ((opened: { url: string }) => void) | undefined
    bridge.open.mockImplementationOnce(() => new Promise((resolve) => { settle = resolve }))
    const { container, unmount } = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })

    const host = container.firstElementChild as Element
    const box = { left: 56, top: 40, width: 700, height: 600 } as const
    host.getBoundingClientRect = () => ({
      ...box,
      x: box.left,
      y: box.top,
      right: box.left + box.width,
      bottom: box.top + box.height,
      toJSON: () => box,
    })
    // The column shrinks while the application is starting: the observer reports
    // it, but there is no view yet to move.
    act(() => { window.dispatchEvent(new Event('resize')) })
    await act(async () => { settle?.({ url: 'http://127.0.0.1:28899' }) })

    await waitFor(() => {
      expect(bridge.setBounds).toHaveBeenLastCalledWith({ x: 56, y: 40, width: 700, height: 600 })
    })
    unmount()
    clearBridge()
  })

  it('retries an open the shell closed during startup, once', async () => {
    const bridge = stubBridge()
    bridge.open.mockRejectedValueOnce(new Error(
      "Error invoking remote method 'dsh-bot:open': Error: openmausbot: the Bot panel closed while it opened"))
    const { queryByText, unmount } = renderPage()

    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(2) })
    // The document that lost the first view still wants the application; the
    // second open owns the column instead of the page reporting a failed start.
    expect(queryByText('view.unavailable')).toBeNull()
    unmount()
    clearBridge()
  })

  it('hands the session to the shell so the application starts authenticated', async () => {
    const bridge = stubBridge()
    const view = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })
    const [, token] = bridge.open.mock.calls[0] as unknown as [unknown, string]
    expect(token).toBe(TOKEN)
    view.unmount()
    clearBridge()
  })

  it('refuses to start the application while signed out', async () => {
    const bridge = stubBridge()
    const view = renderPage({ signedIn: false })
    // The gate holds back one beat for a session restored at startup, then
    // explains itself; nothing started in the meantime.
    await waitFor(() => { expect(view.getByText('gate.title')).toBeDefined() }, { timeout: 2_000 })
    expect(bridge.open).not.toHaveBeenCalled()
    expect(bridge.close).toHaveBeenCalled()
    view.unmount()
    clearBridge()
  })

  it('signs in from the gate, then starts the application with the new session', async () => {
    const bridge = stubBridge()
    const view = renderPage({ signedIn: false })
    await waitFor(() => { expect(view.getByText('gate.action')).toBeDefined() }, { timeout: 2_000 })

    fireEvent.click(view.getByText('gate.action'))
    await waitFor(() => { expect(view.requestSignIn).toHaveBeenCalledTimes(1) })

    // The shell's session source reports the new session, which opens the page.
    view.state.signedIn = true
    act(() => { view.rerender(<BotView {...view.props} />) })
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })
    const [, token] = bridge.open.mock.calls[0] as unknown as [unknown, string]
    expect(token).toBe(TOKEN)
    view.unmount()
    clearBridge()
  })

  it('keeps the gate up, and says so, when sign-in is dismissed', async () => {
    const bridge = stubBridge()
    const view = renderPage({ signedIn: false, requestSignIn: async () => false })
    await waitFor(() => { expect(view.getByText('gate.action')).toBeDefined() }, { timeout: 2_000 })

    fireEvent.click(view.getByText('gate.action'))
    await waitFor(() => { expect(view.getByText('gate.dismissed')).toBeDefined() })
    expect(bridge.open).not.toHaveBeenCalled()
    view.unmount()
    clearBridge()
  })

  it('takes the application down when the session ends', async () => {
    const bridge = stubBridge()
    const view = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })

    bridge.close.mockClear()
    view.state.signedIn = false
    act(() => { view.rerender(<BotView {...view.props} />) })
    await waitFor(() => { expect(view.getByText('gate.title')).toBeDefined() }, { timeout: 2_000 })
    expect(bridge.close).toHaveBeenCalled()
    view.unmount()
    clearBridge()
  })

  it('explains an absent application and retries on request', async () => {
    const bridge = stubBridge()
    bridge.open.mockRejectedValueOnce(new Error('openmausbot: this build carries no application'))
    const { getByText } = renderPage()
    await waitFor(() => { expect(getByText('view.unavailable')).toBeDefined() })

    fireEvent.click(getByText('view.retry'))
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(2) })
    clearBridge()
  })

  it('makes room for a surface over the column, under that surface\'s own frame', async () => {
    const bridge = stubBridge()
    const { container, unmount } = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })
    const host = container.firstElementChild as Element
    const geometry = fakeGeometry(host)

    // The mobile card and the rail's tooltips are both this shape: a page
    // surface wins hit testing somewhere inside the column.
    const overlay = document.createElement('div')
    document.body.appendChild(overlay)
    geometry.overlay = overlay
    act(() => { document.body.appendChild(document.createElement('span')) })

    await waitFor(() => { expect(bridge.capture).toHaveBeenCalledTimes(1) })
    await waitFor(() => { expect(bridge.setVisible).toHaveBeenCalledWith(false) })
    // The column keeps the view's picture instead of going blank.
    await waitFor(() => { expect(container.querySelector('img')?.getAttribute('src')).toBe(FRAME) })

    overlay.remove()
    geometry.overlay = null
    act(() => { document.body.appendChild(document.createElement('i')) })
    await waitFor(() => { expect(bridge.setVisible).toHaveBeenLastCalledWith(true) })
    await waitFor(() => { expect(container.querySelector('img')).toBeNull() })
    unmount()
    clearBridge()
  })

  it('still makes room when the frame cannot be captured, without a placeholder', async () => {
    const bridge = stubBridge()
    bridge.capture.mockRejectedValueOnce(new Error('openmausbot: the view captured no frame'))
    const { container, unmount } = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })
    const geometry = fakeGeometry(container.firstElementChild as Element)
    geometry.overlay = document.body.appendChild(document.createElement('div'))

    await waitFor(() => { expect(bridge.setVisible).toHaveBeenCalledWith(false) })
    expect(container.querySelector('img')).toBeNull()
    unmount()
    clearBridge()
  })

  it('tells a browser build that the page is desktop-hosted', async () => {
    clearBridge()
    const { getByText } = renderPage()
    await waitFor(() => { expect(getByText('view.desktopOnly')).toBeDefined() })
  })
})
