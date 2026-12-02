// @vitest-environment jsdom
/**
 * Bot mode page spec: it asks the desktop module to cover the column with the
 * embedded application, follows the column's rectangle, explains an absent
 * application, and tells a browser build the page is desktop-hosted. The
 * application is never framed here — the shell draws it in a native view.
 */
import { describe, expect, it, vi } from 'vitest'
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

/** The shell bridge the page drives; `open` answers the origin it mounted. */
function stubBridge(url = 'http://127.0.0.1:28899') {
  const bridge = {
    open: vi.fn(async () => ({ url })),
    setBounds: vi.fn(async () => {}),
    setVisible: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  }
  Reflect.set(globalThis, 'sdkworkDesktop', { botPanel: bridge })
  return bridge
}

/** Remove the bridge so the page sees a browser build. */
function clearBridge() {
  Reflect.deleteProperty(globalThis, 'sdkworkDesktop')
}

const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo = ((selector: (info: { activePanelId: null; selectedEntryId: null }) => unknown) =>
  selector({ activePanelId: null, selectedEntryId: null })) as GlobalStandardProps['usePanelInfo']

/** The page reads only its locale seat; the rest of the standard kit is inert. */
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

/** Render the mode page with the standard kit and its own copy. */
const renderPage = () => render(<BotView {...standard} t={t} />)

describe('BotView', () => {
  it('asks the shell to cover its rectangle, and reports the column again when it resizes', async () => {
    const bridge = stubBridge()
    const { unmount } = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })
    const [bounds] = bridge.open.mock.calls[0] as unknown as [{ width: number; height: number }]
    expect(typeof bounds.width).toBe('number')
    // The application is never framed: no iframe exists in the page.
    expect(document.querySelector('iframe')).toBeNull()

    act(() => { window.dispatchEvent(new Event('resize')) })
    await waitFor(() => { expect(bridge.setBounds).toHaveBeenCalled() })

    unmount()
    await waitFor(() => { expect(bridge.close).toHaveBeenCalled() })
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

  it('conceals the native view while a product dialog is open, and restores it after', async () => {
    const bridge = stubBridge()
    const { unmount } = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })

    // The mobile pairing sheet is one of these; a native view would paint over it.
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    await waitFor(() => { expect(bridge.setVisible).toHaveBeenCalledWith(false) })

    dialog.remove()
    await waitFor(() => { expect(bridge.setVisible).toHaveBeenLastCalledWith(true) })
    unmount()
    clearBridge()
  })

  it('tells a browser build that the page is desktop-hosted', async () => {
    clearBridge()
    const { getByText } = renderPage()
    await waitFor(() => { expect(getByText('view.desktopOnly')).toBeDefined() })
  })
})
