// @vitest-environment jsdom
/**
 * Bot rail cell spec: the 44px cell below Home renders the robot glyph,
 * opens the linked layer's main panel on click, paints its selection from the
 * panel selection (the frame's mode never changes for this cell), and labels
 * itself Bot / Bot.
 */
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { BotRailEntry, type BotRailEntryProps } from '../src/client/BotRailEntry.tsx'
import { BotView } from '../src/client/BotView.tsx'
/** The loopback origins the panel probes, in the application's binding order. */
const CANDIDATES = ['http://127.0.0.1:8799/', 'http://127.0.0.1:18799/', 'http://127.0.0.1:28799/']

const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())

/** Empty global standard-kit hooks (the cell reads only the panel selection). */
function emptySessions() {
  const store = createSnapshotStore<SessionListState>(
    { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} })
  return bindSnapshotSelector(store)
}

function emptyWorkspaces() {
  const store = createSnapshotStore<WorkspaceSnapshot>({
    items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null,
  })
  return bindSnapshotSelector(store)
}

/** Locale seat stand-in: keys render verbatim so assertions read the contract. */
const t = ((key: string) => key) as BotRailEntryProps['t']

const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']

/** The rail's standard kit; the cell reads only the panel selection. */
const standard = {
  ...allowAllAccess, ...responsiveHooks(), ...themeHooks(),
  useContextMenu: contextMenuHook(),
  useSessions: emptySessions(), useWorkspaces: emptyWorkspaces(),
  useSessionStatus,
  useSessionRetainInfo: () => undefined,
  useResource,
}

/** Props for one cell render with an explicit panel selection. */
function cellProps(activePanelId: MainPanelId | null, open = vi.fn()) {
  const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId, selectedEntryId: null })
  return { ...standard, active: false, setMode: vi.fn(), open, usePanelInfo, t }
}

describe('BotRailEntry', () => {
  it('renders the robot glyph and opens the bot panel on click', () => {
    const open = vi.fn()
    const { container } = render(<BotRailEntry {...cellProps(null, open)} />)
    const button = container.querySelector('button')!
    expect(button.getAttribute('aria-label')).toBe('entry.aria')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.className).not.toContain('active')
    expect(button.querySelectorAll('svg')).toHaveLength(1)
    expect(button.querySelector('svg')?.getAttribute('data-variant')).toBe('outline')
    expect(button.querySelectorAll('svg [stroke]').length).toBeGreaterThan(0)
    fireEvent.click(button)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('paints the selection from the main-panel selection, not from the frame mode', () => {
    const { container } = render(<BotRailEntry {...cellProps('bot' as MainPanelId)} />)
    const button = container.querySelector('button')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.className).toContain('active')
    // The rail's other cells swap to their filled glyph when selected; the
    // bot must not stay a stroked outline while active.
    const svg = button.querySelector('svg')
    expect(svg?.getAttribute('data-variant')).toBe('filled')
    expect(svg?.querySelectorAll('[stroke]')).toHaveLength(0)
    expect(svg?.querySelector('[fill-rule="evenodd"]')).not.toBeNull()
  })

  it('labels the cell with the bot copy on hover', () => {
    const { container, getByRole } = render(<BotRailEntry {...cellProps(null)} />)
    const button = container.querySelector('button')!
    act(() => { button.focus() })
    expect(getByRole('tooltip').textContent).toBe('entry.label')
    act(() => { button.blur() })
    expect(container.querySelector('[role="tooltip"]')).toBeNull()
  })
})

describe('BotView', () => {
  it('embeds the first loopback origin that answers', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === CANDIDATES[0]) throw new TypeError('connection refused')
      return new Response(null)
    })
    vi.stubGlobal('fetch', fetchMock)
    const { container } = render(<BotView t={t} />)
    await act(async () => { await Promise.resolve() })
    expect(container.querySelector('iframe')?.getAttribute('src')).toBe(CANDIDATES[1])
    // The probe never reads the application: a no-cors request settles opaque.
    expect(fetchMock).toHaveBeenCalledWith(CANDIDATES[1], { mode: 'no-cors', cache: 'no-store' })
    vi.unstubAllGlobals()
  })

  it('explains an absent application and retries on request', async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError('connection refused') })
    vi.stubGlobal('fetch', fetchMock)
    const { container, getByText } = render(<BotView t={t} />)
    await act(async () => { await Promise.resolve() })
    // One request per candidate, then the unavailable state.
    expect(fetchMock).toHaveBeenCalledTimes(CANDIDATES.length)
    expect(getByText('view.unavailable')).toBeDefined()
    expect(container.querySelector('iframe')).toBeNull()

    const before = fetchMock.mock.calls.length
    fireEvent.click(getByText('view.retry'))
    await act(async () => { await Promise.resolve() })
    expect(fetchMock.mock.calls.length).toBe(before + CANDIDATES.length)
    vi.unstubAllGlobals()
  })

  it('shows the probing copy while the first check is outstanding', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    const { getByText } = render(<BotView t={t} />)
    expect(getByText('view.probing')).toBeDefined()
    vi.unstubAllGlobals()
  })
})
