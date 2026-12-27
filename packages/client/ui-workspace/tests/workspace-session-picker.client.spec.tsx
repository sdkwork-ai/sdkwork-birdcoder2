// @vitest-environment jsdom
/**
 * Reusable Workspace/Session picker: the sidebar browser's project groups,
 * fold/unfold gesture, selected Session row and watermark controls.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { allowAllAccess, contextMenuHook, responsiveHooks, themeHooks, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type {
  EnvironmentId, WorkspaceId, WorkspaceSnapshot, WorkspaceView,
} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'

import { WorkspaceSessionPicker } from '../src/client/WorkspaceSessionPicker.tsx'
import type { WorkspaceSessionPickerProps } from '../src/client/contract/slots.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const useResource = (() => ({
  status: 'none' as const, value: undefined, failure: undefined, reload: () => {},
})) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({
  activePanelId: null, selectedEntryId: null,
})
const t: WorkspaceSessionPickerProps['t'] = makeTranslate(zh, commonZh)
const sid = (id: string): SessionId => id as SessionId
const wid = (id: string): WorkspaceId => id as WorkspaceId

/**
 * One Session summary row.
 * @param id - session id.
 * @param title - title and display title.
 * @param overrides - fields to replace.
 * @returns the summary.
 */
function summary(id: string, title: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: sid(id),
    title,
    displayTitle: title,
    running: false,
    blank: false,
    updatedAt: 1_700_000_000_000,
    retainedBy: {},
    ...overrides,
  }
}

/**
 * Session list snapshot.
 * @param items - rows.
 * @returns the snapshot.
 */
function sessionState(items: readonly SessionSummary[]): SessionListState {
  return {
    ids: items.map(item => item.id),
    byId: Object.fromEntries(items.map(item => [item.id, item])),
    phase: 'ready',
    projectionsBySession: {},
  }
}

/**
 * One Workspace row.
 * @param id - workspace id.
 * @param title - display title.
 * @param sessionIds - member session ids.
 * @returns the row.
 */
function workspace(id: string, title: string, sessionIds: readonly SessionId[]): WorkspaceView {
  return {
    workspaceId: wid(id),
    defaultEnvironmentId: `env-${id}` as EnvironmentId,
    path: `/projects/${id}`,
    title,
    sessionIds: [...sessionIds],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

/**
 * Workspace snapshot.
 * @param items - Workspace rows.
 * @param archivedSessionIds - archived sessions.
 * @returns the snapshot.
 */
function workspaceState(
  items: readonly WorkspaceView[],
  archivedSessionIds: readonly SessionId[] = [],
): WorkspaceSnapshot {
  return {
    items,
    archivedSessionIds,
    pinnedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
  }
}

/**
 * Selector hook over one fixed snapshot.
 * @param snapshot - snapshot handed to selectors.
 * @returns the hook.
 */
function hook<T>(snapshot: T) {
  return function select<S>(selector: (state: T) => S): S { return selector(snapshot) }
}

/**
 * Mount the picker with a complete fixture.
 * @param overrides - props to replace.
 * @returns the render result and spies.
 */
function mount(overrides: Partial<WorkspaceSessionPickerProps> = {}) {
  const onPickSession = vi.fn()
  const addWorkspace = vi.fn(async () => {})
  const items = [
    summary('s1', 'First'),
    summary('s2', 'Second'),
    summary('s3', 'Third'),
    summary('s4', 'Loose'),
    summary('s5', 'Archived'),
    summary('s6', 'Blank', { blank: true }),
  ]
  const props: WorkspaceSessionPickerProps = {
    selectedSessionId: sid('s2'),
    onPickSession,
    addWorkspace,
    useSessions: hook(sessionState(items)),
    useSessionStatus: hook(new Map() as SessionStatusSnapshot),
    useSessionRetainInfo: () => undefined,
    usePanelInfo,
    useContextMenu: contextMenuHook(),
    useResource,
    useWorkspaces: hook(workspaceState([
      workspace('alpha', 'Alpha', [sid('s1'), sid('s2'), sid('s5'), sid('s6')]),
      workspace('beta', 'Beta', [sid('s3')]),
    ], [sid('s5')])),
    renderFactorySlot: () => null,
    useFactorySlot: () => () => null,
    ...allowAllAccess,
    ...responsiveHooks(),
    ...themeHooks(),
    t,
    ...overrides,
  }
  const view = render(<WorkspaceSessionPicker {...props} />)
  return { view, props, onPickSession, addWorkspace }
}

describe('WorkspaceSessionPicker', () => {
  it('expands every project by default and highlights the chosen session', () => {
    const { view } = mount()

    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(screen.getByText('Beta')).toBeTruthy()
    expect(screen.getByText('First')).toBeTruthy()
    expect(screen.getByText('Second').closest('[role="treeitem"]')?.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('First').closest('[role="treeitem"]')?.getAttribute('aria-selected')).toBe('false')
    expect(screen.getByText('Third')).toBeTruthy()
    expect(screen.queryByText('Archived')).toBeNull()
    expect(screen.queryByText('Blank')).toBeNull()
    expect(screen.getByText('未分组')).toBeTruthy()
    expect(screen.getByText('Loose')).toBeTruthy()
    expect(view.container.querySelector('[aria-expanded="true"]')?.textContent).toContain('Alpha')
    expect(screen.getByRole('treeitem', { name: 'Beta' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('folds a project on click and picks a session from another project', () => {
    const { onPickSession } = mount()

    fireEvent.click(screen.getByRole('treeitem', { name: 'Alpha' }))
    expect(screen.queryByText('First')).toBeNull()
    expect(screen.queryByText('Second')).toBeNull()

    fireEvent.click(screen.getByText('Third'))
    expect(onPickSession).toHaveBeenCalledWith(sid('s3'))
  })

  it('searches projects and session titles through the header search control', () => {
    mount()

    fireEvent.click(screen.getByRole('button', { name: t('search.sessions.aria') }))
    const input = screen.getByPlaceholderText(t('search.placeholder'))
    fireEvent.change(input, { target: { value: 'Third' } })

    expect(screen.getByText('Beta')).toBeTruthy()
    expect(screen.getByText('Third')).toBeTruthy()
    expect(screen.queryByText('First')).toBeNull()

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(screen.getByText('First')).toBeTruthy()
  })

  it('steps through a long project with the browser watermark control', () => {
    const longItems = Array.from({ length: 7 }, (_, index) => summary(`s${index + 1}`, `Task ${index + 1}`))
    mount({
      selectedSessionId: undefined,
      useSessions: hook(sessionState(longItems)),
      useWorkspaces: hook(workspaceState([
        workspace('alpha', 'Alpha', longItems.map(item => item.id)),
      ])),
    })

    expect(screen.getByText('Task 5')).toBeTruthy()
    expect(screen.queryByText('Task 6')).toBeNull()
    const expand = screen.getByRole('button', { name: t('sessions.expand', { n: 2 }) })
    fireEvent.click(expand)
    expect(screen.getByText('Task 7')).toBeTruthy()
    expect(screen.getByRole('button', { name: t('sessions.collapse') })).toBeTruthy()
  })

  it('raises the default watermark for a running Session like the sidebar browser', () => {
    const longItems = Array.from(
      { length: 8 },
      (_, index) => summary(`s${index + 1}`, `Task ${index + 1}`, { running: index === 6 }),
    )
    mount({
      selectedSessionId: undefined,
      useSessions: hook(sessionState(longItems)),
      useWorkspaces: hook(workspaceState([
        workspace('alpha', 'Alpha', longItems.map(item => item.id)),
      ])),
    })

    expect(screen.getByText('Task 7')).toBeTruthy()
    expect(screen.queryByText('Task 8')).toBeNull()
    expect(screen.getByRole('button', { name: t('sessions.expand', { n: 1 }) })).toBeTruthy()
  })

  it('offers the add-workspace action from the header', () => {
    const { addWorkspace } = mount()

    fireEvent.click(screen.getByRole('button', { name: t('workspace.add') }))
    expect(addWorkspace).toHaveBeenCalledOnce()
  })
})
