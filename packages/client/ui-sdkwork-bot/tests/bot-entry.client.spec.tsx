// @vitest-environment jsdom
/**
 * Bot rail cell spec: the 44px cell below Home renders the robot glyph, hands its
 * activation to the gated entry (one demand at a time, reading busy meanwhile),
 * paints its selection from the owner's `active` flag, and labels itself Bot.
 */
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BotRailEntry, type BotRailEntryProps } from '../src/client/BotRailEntry.tsx'

const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())

/** Empty global standard-kit hooks (the cell reads only the mode selection). */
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

/** The frame's panel-selection seat; the cell reads only the mode selection. */
const usePanelInfo = ((selector: (info: { activePanelId: null; selectedEntryId: null }) => unknown) =>
  selector({ activePanelId: null, selectedEntryId: null })) as GlobalStandardProps['usePanelInfo']

/** The rail's standard kit; the cell reads only the mode selection. */
const standard = {
  ...allowAllAccess, ...responsiveHooks(), ...themeHooks(),
  useContextMenu: contextMenuHook(),
  useSessions: emptySessions(), useWorkspaces: emptyWorkspaces(),
  useSessionStatus,
  useSessionRetainInfo: () => undefined,
  useResource,
  usePanelInfo,
}

/** Props for one cell render with an explicit selection. */
function cellProps(active: boolean, enter = vi.fn(async () => {})) {
  // The rail owner's `setMode` is part of `mode.rail.entry`; the cell reads only
  // `active`, but the owner contract still requires the seat to be present.
  return { ...standard, active, setMode: vi.fn(), enter, t }
}

describe('BotRailEntry', () => {
  it('renders the robot glyph and hands its activation to the gated entry', () => {
    const enter = vi.fn(async () => {})
    const { container } = render(<BotRailEntry {...cellProps(false, enter)} />)
    const button = container.querySelector('button')!
    expect(button.getAttribute('aria-label')).toBe('entry.aria')
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.className).not.toContain('active')
    expect(button.querySelectorAll('svg')).toHaveLength(1)
    expect(button.querySelector('svg')?.getAttribute('data-variant')).toBe('outline')
    fireEvent.click(button)
    expect(enter).toHaveBeenCalledTimes(1)
  })

  it('paints the selection from the owner flag, with the filled glyph', () => {
    const { container } = render(<BotRailEntry {...cellProps(true)} />)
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

  it('reads busy while the gated entry is outstanding, and ignores a second click', async () => {
    let settle!: () => void
    const enter = vi.fn(() => new Promise<void>((resolve) => { settle = resolve }))
    const { container } = render(<BotRailEntry {...cellProps(false, enter)} />)
    const button = container.querySelector('button')!

    act(() => { fireEvent.click(button) })
    expect(enter).toHaveBeenCalledTimes(1)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.disabled).toBe(true)
    act(() => { fireEvent.click(button) })
    expect(enter).toHaveBeenCalledTimes(1)

    await act(async () => { settle(); await Promise.resolve() })
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-busy')).toBeNull()
  })

  it('labels the cell with the bot copy on hover', () => {
    const { container, getByRole } = render(<BotRailEntry {...cellProps(false)} />)
    const button = container.querySelector('button')!
    act(() => { button.focus() })
    expect(getByRole('tooltip').textContent).toBe('entry.label')
    act(() => { button.blur() })
    expect(container.querySelector('[role="tooltip"]')).toBeNull()
  })
})
