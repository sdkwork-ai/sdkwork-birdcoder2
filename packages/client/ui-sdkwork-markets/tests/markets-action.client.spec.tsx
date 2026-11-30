// @vitest-environment jsdom
/**
 * Markets action spec: the sidebar quick entry renders the wide icon+label
 * row, forwards clicks to the injected setMode callback, and marks itself as
 * the current page when the shell reports its surface is on screen.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { SessionListState, WorkspaceListState } from '@deepseek-ai/dsh-client-runtime/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { MarketsAction, type MarketsActionProps } from '../src/client/MarketsAction.tsx'
import css from '../src/client/MarketsAction.module.css'
const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())

afterEach(() => { cleanup() })

/** Empty global standard-kit hooks (the entry reads none). */
function emptySessions() {
  const store = createSnapshotStore<SessionListState>({
    ids: [],
    byId: {},
    current: undefined,
    phase: 'ready',
    subagentsByParent: {},
    jobsBySession: {},
    currentAddress: undefined,
  })
  return bindSnapshotSelector(store)
}

function emptyWorkspaces() {
  const store = createSnapshotStore<WorkspaceListState>({
    items: [],
    archivedSessionIds: [],
    state: 'idle',
    phase: 'pending',
    error: null,
    baselinesReady: false,
    recentWorkspaceId: undefined,
  })
  return bindSnapshotSelector(store)
}

/** Empty pending-interaction source (the entry reads none). */

/** Locale seat stand-in: keys render verbatim so assertions read the contract. */
const t = ((key: string) => key) as MarketsActionProps['t']

/** The entry reads none of the standard hooks; supply empty kit. */
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = sel => sel({ activePanelId: null })
const standard = {
  ...allowAllAccess,
  useContextMenu: contextMenuHook(),
  useSessions: emptySessions(), useWorkspaces: emptyWorkspaces(),
  useSessionStatus,
  useSessionRetainInfo: () => undefined,
  usePanelInfo, useResource,
}

describe('MarketsAction', () => {
  it('renders the wide row and switches modes on click', () => {
    const setMode = vi.fn()
    const view = render(<MarketsAction {...standard} setMode={setMode} startSession={vi.fn()} wide active={false} t={t} />)
    const button = view.getByRole('button', { name: 'mode.markets.label' })
    expect(button.textContent).toContain('mode.markets')
    expect(button.hasAttribute('aria-current')).toBe(false)
    fireEvent.click(button)
    expect(setMode).toHaveBeenCalledTimes(1)
  })

  it('renders the collapsed rail icon without the label', () => {
    const setMode = vi.fn()
    const view = render(<MarketsAction {...standard} setMode={setMode} startSession={vi.fn()} wide={false} active={false} t={t} />)
    const button = view.getByRole('button', { name: 'mode.markets.label' })
    expect(button.textContent).not.toContain('mode.markets')
    fireEvent.click(button)
    expect(setMode).toHaveBeenCalledTimes(1)
  })

  it.each([true, false])('marks the row current while its own page is the surface (wide=%s)', (wide) => {
    const view = render(<MarketsAction {...standard} setMode={vi.fn()} startSession={vi.fn()} wide={wide} active t={t} />)
    const button = view.getByRole('button', { name: 'mode.markets.label' })
    expect(button.getAttribute('aria-current')).toBe('page')
    expect(button.className).toContain(css.active)
  })
})
