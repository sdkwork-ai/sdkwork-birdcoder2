// @vitest-environment jsdom
/**
 * Automation action spec: the sidebar quick entry renders the wide icon+label
 * row, forwards clicks to the injected setMode callback, and marks itself as
 * the current page when the shell reports its surface is on screen.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { AutomationAction, type AutomationActionProps } from '../src/client/AutomationAction.tsx'
import css from '../src/client/AutomationAction.module.css'
const useSessionStatus: GlobalStandardProps['useSessionStatus'] = selector => selector(new Map())

afterEach(() => { cleanup() })

/** Empty global standard-kit hooks (the action reads none). */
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

/** Empty pending-interaction source (the action reads none). */

/** Locale seat stand-in: keys render verbatim so assertions read the contract. */
const t = ((key: string) => key) as AutomationActionProps['t']

/** The action reads none of the standard hooks; supply empty kit. */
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

describe('AutomationAction', () => {
  it('renders the wide row and switches modes on click', () => {
    const setMode = vi.fn()
    const view = render(<AutomationAction {...standard} setMode={setMode} startSession={vi.fn()} wide active={false} t={t} />)
    const button = view.getByRole('button', { name: 'mode.automation.label' })
    expect(button.textContent).toContain('mode.automation')
    expect(button.hasAttribute('aria-current')).toBe(false)
    fireEvent.click(button)
    expect(setMode).toHaveBeenCalledTimes(1)
  })

  it('renders the collapsed rail icon without the label', () => {
    const setMode = vi.fn()
    const view = render(<AutomationAction {...standard} setMode={setMode} startSession={vi.fn()} wide={false} active={false} t={t} />)
    const button = view.getByRole('button', { name: 'mode.automation.label' })
    expect(button.textContent).not.toContain('mode.automation')
    fireEvent.click(button)
    expect(setMode).toHaveBeenCalledTimes(1)
  })

  it.each([true, false])('marks the row current while its own page is the surface (wide=%s)', (wide) => {
    const view = render(<AutomationAction {...standard} setMode={vi.fn()} startSession={vi.fn()} wide={wide} active t={t} />)
    const button = view.getByRole('button', { name: 'mode.automation.label' })
    expect(button.getAttribute('aria-current')).toBe('page')
    expect(button.className).toContain(css.active)
  })
})
