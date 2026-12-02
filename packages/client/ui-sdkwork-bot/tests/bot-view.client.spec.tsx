// @vitest-environment jsdom
/**
 * Bot mode page spec: it frames the origin the desktop module answers with,
 * releases it when the mode is left, explains an absent application, and tells a
 * browser build the page is desktop-hosted.
 *
 * The frame is page content on purpose: a native view would paint above the
 * page, so every rail tooltip and popover opened over this column would be drawn
 * behind the application.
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

/** The shell bridge the page drives; `open` answers the origin the page frames. */
function stubBridge(url = 'http://127.0.0.1:28899') {
  const bridge = {
    open: vi.fn(async () => ({ url })),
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
  it('frames the origin the shell answers with, and releases it when the mode is left', async () => {
    const bridge = stubBridge()
    const { container, unmount } = renderPage()
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(1) })
    // The rectangle is not the page's business: an iframe follows its box.
    expect(bridge.open.mock.calls[0]).toHaveLength(0)
    const frame = container.querySelector('iframe')
    expect(frame?.getAttribute('src')).toBe('http://127.0.0.1:28899')

    unmount()
    await waitFor(() => { expect(bridge.close).toHaveBeenCalledTimes(1) })
    clearBridge()
  })

  it('explains an absent application and retries on request', async () => {
    const bridge = stubBridge()
    bridge.open.mockRejectedValueOnce(new Error('openmausbot: this build carries no application'))
    const { getByText, container } = renderPage()
    await waitFor(() => { expect(getByText('view.unavailable')).toBeDefined() })
    expect(container.querySelector('iframe')).toBeNull()

    fireEvent.click(getByText('view.retry'))
    await waitFor(() => { expect(bridge.open).toHaveBeenCalledTimes(2) })
    await waitFor(() => { expect(container.querySelector('iframe')?.getAttribute('src')).toBe('http://127.0.0.1:28899') })
    act(() => { clearBridge() })
  })

  it('tells a browser build that the page is desktop-hosted', async () => {
    clearBridge()
    const { getByText, container } = renderPage()
    await waitFor(() => { expect(getByText('view.desktopOnly')).toBeDefined() })
    expect(container.querySelector('iframe')).toBeNull()
  })
})
