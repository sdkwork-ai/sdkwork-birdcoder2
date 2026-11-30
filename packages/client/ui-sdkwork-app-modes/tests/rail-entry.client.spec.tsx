// @vitest-environment jsdom
/**
 * Base-five rail entry spec: the 44px cell renders the outline glyph while
 * idle, swaps to the filled glyph with the selection chrome while active,
 * and switches the frame mode on click. Each base mode is exercised in both
 * weights so the outline and filled variants stay covered — the code entry's
 * home glyph included.
 */
import { describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { RailEntry, type RailEntryProps } from '../src/client/RailEntry.tsx'
import { BASE_MODES } from '../src/client/base-modes.ts'
const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())

/** Empty global standard-kit hooks (the entry reads neither). */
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

/** Empty pending-interaction source (the entry reads none). */

/** Locale seat stand-in: keys render verbatim so assertions read the contract. */
const t = ((key: string) => key) as RailEntryProps['t']

/** The entry reads neither standard hook; supply empty kit. */
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = sel => sel({ activePanelId: null, selectedEntryId: null })
const standard = {
  ...allowAllAccess, ...responsiveHooks(), ...themeHooks(),
  useContextMenu: contextMenuHook(),
  useSessions: emptySessions(), useWorkspaces: emptyWorkspaces(),
  useSessionStatus,
  useSessionRetainInfo: () => undefined,
  usePanelInfo, useResource,
}

describe('RailEntry', () => {
  it('renders the outline glyph for every base mode while idle', () => {
    for (const mode of BASE_MODES) {
      const { container } = render(
        <RailEntry {...standard} mode={mode} active={false} setMode={() => {}} t={t} />,
      )
      const button = container.querySelector('button')!
      expect(button.getAttribute('aria-label')).toBe(`mode.${mode}.label`)
      expect(button.getAttribute('aria-pressed')).toBe('false')
      // Idle keeps the outline glyph (stroke paths present, no selection class).
      expect(button.querySelector('[stroke]')).not.toBeNull()
      expect(button.className).not.toContain('active')
      cleanup()
    }
  })

  it('switches the frame mode on click', () => {
    const setMode = vi.fn()
    const { container } = render(
      <RailEntry {...standard} mode="work" active={false} setMode={setMode} t={t} />,
    )
    fireEvent.click(container.querySelector('button')!)
    expect(setMode).toHaveBeenCalledWith('work')
  })

  it('renders the filled glyph with the selection chrome while active for every base mode', () => {
    // Every base mode must exercise its filled variant: render the entry once
    // per mode and check the active cell swaps to the solid weight.
    for (const mode of BASE_MODES) {
      const { container } = render(
        <RailEntry {...standard} mode={mode} active={true} setMode={() => {}} t={t} />,
      )
      const button = container.querySelector('button')!
      expect(button.getAttribute('aria-pressed')).toBe('true')
      expect(button.querySelector('[stroke]')).toBeNull()
      expect(button.className).toContain('active')
      cleanup()
    }
  })
})
