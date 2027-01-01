// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type {
  WorkspaceId, WorkspaceSnapshot, WorkspaceView,
} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { ContextMenuTarget } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { WorkspaceActionRequest, WorkspaceBrowserProps } from '../src/client/contract/slots.ts'
import { createWorkspaceViewStore } from '../src/client/stores.ts'
import { WorkspaceBrowser } from '../src/client/rows/WorkspaceBrowser.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  createWorkspaceViewStore().create().actions.setOrderBy('manual', {})
  Element.prototype.scrollIntoView = vi.fn()
})

const t: WorkspaceBrowserProps['t'] = makeTranslate(zh, commonZh)
const sid = (id: string) => id as SessionId
const wid = (id: string) => id as WorkspaceId
const summary = (id: string, updatedAt: number): SessionSummary => ({
  // The browser titles a row from the durable log-backed `title`, not from
  // `displayTitle` (which is the host's fallback label), so the fixture carries
  // both: without `title` every row renders the localized untitled placeholder.
  id: sid(id), title: id, displayTitle: id, running: false, blank: false, updatedAt,
  // The browser derives its main Session row from the retention counts
  // (`retainedBy.mainView`), so every fixture row must carry the required
  // SessionRetainInfo account rather than leaving it undefined.
  retainedBy: {},
})
const sessionState = (items: readonly SessionSummary[]): SessionListState => ({
  ids: items.map(item => item.id),
  byId: Object.fromEntries(items.map(item => [item.id, item])),
  phase: 'ready',
  projectionsBySession: {},
})
const workspace = (id: string, sessionIds: string[], title = id): WorkspaceView => ({
  workspaceId: wid(id), defaultEnvironmentId: `env-${id}` as WorkspaceView['defaultEnvironmentId'], path: `/projects/${id}`, title,
  sessionIds: sessionIds.map(sid), createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})
const workspaceState = (
  items: readonly WorkspaceView[],
  pinnedSessionIds: readonly string[] = [],
  sessionDelete = true,
): WorkspaceSnapshot =>
  ({
    items, archivedSessionIds: [], pinnedSessionIds: pinnedSessionIds.map(sid),
    deletingSessionIds: [], capabilities: { sessionDelete }, state: 'idle', phase: 'ready', error: null,
  })
const noPendingInteraction: SessionStatusSnapshot = new Map()
// Every fixture carries the resource hook the resources plugin merges into GlobalStandardProps.
const useResource = (() => ({ status: 'none' as const, value: undefined, failure: undefined })) as GlobalStandardProps['useResource']
const usePanelInfo: GlobalStandardProps['usePanelInfo'] = selector => selector({ activePanelId: null, selectedEntryId: null })
function hook<T>(snapshot: T) {
  return function select<S>(selector: (state: T) => S): S { return selector(snapshot) }
}

/**
 * Plugin-shaped row menus: the renderer the ui-sdkwork-workspace-row-menus
 * plugin produces through its list registration, exercised through the same
 * renderSlot dispatch the browser uses. The stub filters by key exactly like
 * the real outlet dispatch (the browser also renders the directoryFlow hole
 * through the same renderSlot seat) and the fixture expands the workspace
 * group so the session row exists.
 *
 * The stub also wires the right-click command channel: the owner passes
 * `contextMenu: { open }` to every dispatch; the channel call is recorded
 * per row so the right-click suites can assert the pointer forwarding
 * (the real plugin menu overrides `open` at mount — a functional stub keeps
 * the same channel shape without importing the plugin package).
 */
function mountWithPluginMenus({ pinned = false, sessionDelete = true }: { pinned?: boolean; sessionDelete?: boolean } = {}) {
  const pluginDispatches: Array<Record<string, unknown>> = []
  const contextOpens: Array<{ x: number; y: number }> = []
  const pluginRename = vi.fn()
  const pluginFork = vi.fn()
  const pluginArchive = vi.fn()
  const pluginSessionDelete = vi.fn()
  const pluginWorkspaceRename = vi.fn()
  const pluginWorkspaceDelete = vi.fn()

  const renderSlot = ((_key: string, owner: Record<string, unknown>) => {
    // The directoryFlow hole shares the seat; only rowMenus dispatches are
    // plugin menu occurrences.
    if (_key !== 'sidebar.workspaces.rowMenus') {
      const flow = owner as { open: boolean }
      return flow.open ? <div data-testid="directory-flow" /> : null
    }
    // Owner share includes the context-menu command channel: wire it like
    // the real renderer does (override open at dispatch) and record calls.
    const channel = owner.contextMenu as { open: (x: number, y: number) => void } | undefined
    if (channel !== undefined) {
      channel.open = (x: number, y: number) => { contextOpens.push({ x, y }) }
    }
    pluginDispatches.push(owner)
    const isSession = owner.sessionId !== undefined
    // Pin leads, exactly as the real renderer orders it, and its label flips on
    // the owner's `pinned` fact — that flip is what proves the seam carries the
    // row's pin state, not merely the verb.
    const sessionPinned = owner.pinned === true
    const sessionPinVerb = (sessionPinned ? owner.onUnpin : owner.onPin) as (id: unknown) => void
    const actions = isSession
      ? [
        {
          id: 'pin',
          label: sessionPinned ? '插件·取消置顶' : '插件·置顶',
          click: () => { sessionPinVerb(owner.sessionId) },
        },
        { id: 'rename', label: '插件·重命名', click: () => { pluginRename(owner.sessionId, owner.title) } },
        { id: 'fork', label: '插件·分叉会话', click: () => { pluginFork(owner.sessionId) } },
        { id: 'archive', label: '插件·归档会话', click: () => { pluginArchive(owner.sessionId) } },
        ...(owner.canDelete === true && typeof owner.onDelete === 'function'
          ? [{
            id: 'delete',
            label: '插件·删除会话',
            click: () => { (owner.onDelete as (id: unknown) => void)(owner.sessionId) },
          }]
          : []),
      ]
      : [
        { id: 'rename', label: '插件·重命名', click: () => { pluginWorkspaceRename() } },
        { id: 'delete', label: '插件·删除工作区', click: () => { pluginWorkspaceDelete() } },
      ]
    return (
      <span data-testid="plugin-menu">
        {actions.map(action => (
          <button
            key={action.id}
            type="button"
            onClick={(e) => { e.stopPropagation(); action.click() }}
          >
            {action.label}
          </button>
        ))}
      </span>
    )
  }) as never

  const store = createWorkspaceViewStore().create()
  const session = summary('s1', 1)
  const open = vi.fn()
  const props: WorkspaceBrowserProps = {
    ...allowAllAccess, ...responsiveHooks(), ...themeHooks(),
    useContextMenu: contextMenuHook(),
    useContextMenuOpener: selector => selector(null),
    // The merged browser also reads the Workspace action-request channel and the
    // active context-menu target; both are root-provided hooks in production.
    useWorkspaceActionRequest: hook(null as WorkspaceActionRequest | null),
    useContextMenuTarget: hook(null as ContextMenuTarget | null),
    // The sidebar header action count is the upstream header slot's read model;
    // this fixture exercises plugin row menus only, so the count is zero.
    useHeaderActionCount: hook(0),
    settleWorkspaceAction: vi.fn(),
    requestWorkspaceAction: vi.fn(),
    // The plugin renderer replaces the shared `contextMenu.button` factory, so
    // the factory itself never renders in this composition.
    renderFactorySlot: vi.fn(() => null),
    wide: true,
    expandSidebar: vi.fn(),
    requestSearch: vi.fn(),
    requestAddWorkspace: vi.fn(),
    closeAddWorkspace: vi.fn(),
    setDirectoryBusy: vi.fn(),
    useShortcuts: hook([]),
    useWorkspaceShortcuts: hook({
      search: false, add: false, searchRequest: 0, addRequested: false,
      directoryBusy: false, renameTarget: null,
    }),
    useSessions: hook(sessionState([session])),
    useSessionStatus: hook(noPendingInteraction),
    useSessionRetainInfo: () => undefined,
    usePanelInfo, useResource,
    useSearchRetryMs: selector => selector(2000),
    useSearchRetryMaxMs: selector => selector(30_000),
    useWorkspaces: hook(workspaceState([
      { ...workspace('project', ['s1'], 'Project') },
    ], pinned ? ['s1'] : [], sessionDelete)),
    useStore: bindSnapshotSelector(store),
    actions: store.actions,
    startSession: vi.fn(),
    open,
    searchSessions: vi.fn(async () => ({ items: [], hasMore: false })),
    searchResultLimit: 20,
    requestSessionRename: vi.fn(),
    requestSessionDelete: pluginSessionDelete,
    notifyArchivedNotOpenable: vi.fn(),
    forkSession: vi.fn(),
    pinSession: vi.fn(),
    unpinSession: vi.fn(),
    deleteWorkspace: vi.fn(async () => {}),
    archiveSession: vi.fn(async () => {}),
    unarchiveSession: vi.fn(async () => {}),
    insertWorkspaceBefore: vi.fn(async () => {}),
    createWorkspace: vi.fn(async () => workspace('created', [])),
    useDirectoryFlow: bindSnapshotSelector({ getSnapshot: () => true, subscribe: () => () => {} }),
    useHostInfo: selector => selector({ home: undefined, isLoopback: true }),
    useRowMenus: bindSnapshotSelector({ getSnapshot: () => true, subscribe: () => () => {} }),
    // Upstream binds the sidebar's own vertical scroller through this hook.
    useSectionScroller: () => ({ bindScrollerRef: () => {} }),
    renderSlot,
    t,
  }
  const view = render(<WorkspaceBrowser {...props} />)
  // Groups start collapsed: open the workspace group so the session row
  // renders (mirrors the user gesture in the built-in suites).
  fireEvent.click(screen.getByText('Project'))
  return {
    view, props, open, pluginDispatches, contextOpens,
    pluginRename, pluginFork, pluginArchive, pluginSessionDelete, pluginWorkspaceRename, pluginWorkspaceDelete,
  }
}

describe('WorkspaceBrowser plugin row-menu integration', () => {
  it('routes both row menus through the plugin renderer and drops the built-in triggers', () => {
    const { props } = mountWithPluginMenus()
    // Every rendered row (one workspace header + one session row) dispatches
    // through the plugin: the built-in ellipsis triggers are gone.
    expect(screen.queryByRole('button', { name: /工作区“Project”的操作/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /会话“s1”的操作/ })).toBeNull()
    expect(screen.getAllByTestId('plugin-menu')).toHaveLength(2)
    // A shortcut fork failure reaches the user through the notice callback
    // installWorkspaceShortcuts receives, so the browser carries no fork-error
    // prop to dismiss; the row-menu seam hands over the fork verb instead.
    expect(props).not.toHaveProperty('dismissForkError')
    expect(typeof props.forkSession).toBe('function')
  })

  it('dispatches plugin menu actions with the row payloads', () => {
    const { pluginRename, pluginFork, pluginArchive, pluginWorkspaceRename, pluginWorkspaceDelete } = mountWithPluginMenus()
    const menus = screen.getAllByTestId('plugin-menu')
    expect(menus).toHaveLength(2)
    // First dispatch is the workspace header; second the session row.
    const workspaceButtons = menus[0].querySelectorAll('button')
    expect(workspaceButtons).toHaveLength(2)
    fireEvent.click(workspaceButtons[0])
    fireEvent.click(workspaceButtons[1])
    expect(pluginWorkspaceRename).toHaveBeenCalledOnce()
    expect(pluginWorkspaceDelete).toHaveBeenCalledOnce()
    // Pin leads the session menu now, so address its rows by label rather than
    // by index; the workspace menu shares two of those labels.
    const sessionMenu = menus[1]
    const sessionButton = (label: string): HTMLElement => {
      const found = [...sessionMenu.querySelectorAll('button')].find(button => button.textContent === label)
      if (found === undefined) throw new Error(`no session menu button: ${label}`)
      return found
    }
    fireEvent.click(sessionButton('插件·重命名'))
    fireEvent.click(sessionButton('插件·分叉会话'))
    fireEvent.click(sessionButton('插件·归档会话'))
    expect(pluginRename).toHaveBeenCalledWith('s1', 's1')
    expect(pluginFork).toHaveBeenCalledWith('s1')
    expect(pluginArchive).toHaveBeenCalledWith('s1')
  })

  it('hands the delete verb and its availability to the plugin renderer', () => {
    const { pluginDispatches, pluginSessionDelete } = mountWithPluginMenus()
    const sessionDispatch = pluginDispatches.find(dispatch => dispatch.sessionId !== undefined)!
    // Delete follows Archive only while the Host supports Session deletion and
    // access allows it; the plugin menu replaces upstream's shared menu, so the
    // verb and its availability ride the owner props like the other verbs.
    expect(sessionDispatch.canDelete).toBe(true)
    expect(typeof sessionDispatch.onDelete).toBe('function')
    fireEvent.click(screen.getByRole('button', { name: '插件·删除会话' }))
    expect(pluginSessionDelete).toHaveBeenCalledWith('s1')
  })

  it('withholds the delete verb when the Host does not support Session deletion', () => {
    const { pluginDispatches } = mountWithPluginMenus({ sessionDelete: false })
    const sessionDispatch = pluginDispatches.find(dispatch => dispatch.sessionId !== undefined)!
    expect(sessionDispatch.canDelete).toBe(false)
    expect(screen.queryByRole('button', { name: '插件·删除会话' })).toBeNull()
  })

  it('hands the pin verb and the row pin facts to the plugin renderer', () => {
    const { pluginDispatches, props } = mountWithPluginMenus()
    const sessionDispatch = pluginDispatches.find(dispatch => dispatch.sessionId !== undefined)!
    // The pinned/archived facts ride the node and the verbs ride the browser
    // share: without either the fork menu could not draw a pin row at all.
    expect(sessionDispatch.pinned).toBe(false)
    expect(sessionDispatch.archived).toBe(false)
    expect(typeof sessionDispatch.onPin).toBe('function')
    expect(typeof sessionDispatch.onUnpin).toBe('function')
    fireEvent.click(screen.getByRole('button', { name: '插件·置顶' }))
    expect(props.pinSession).toHaveBeenCalledWith('s1')
    expect(props.unpinSession).not.toHaveBeenCalled()
  })

  it('flips the plugin pin row to unpin for a pinned session', () => {
    const { props } = mountWithPluginMenus({ pinned: true })
    // The row reads the registry-global pin set, so the same row now offers unpin.
    expect(screen.queryByRole('button', { name: '插件·置顶' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '插件·取消置顶' }))
    expect(props.unpinSession).toHaveBeenCalledWith('s1')
    expect(props.pinSession).not.toHaveBeenCalled()
  })

  it('keeps the row click opening the session even when plugin menus render', () => {
    const { open } = mountWithPluginMenus()
    fireEvent.click(screen.getByText('s1'))
    expect(open).toHaveBeenCalledWith('s1')
  })

  it('forwards the workspace-row right-click through the plugin context channel', () => {
    const { contextOpens } = mountWithPluginMenus()
    // The workspace group header row (Project) carries the project menu.
    const projectRow = screen.getByText('Project').closest('[role="treeitem"]') as HTMLElement
    fireEvent.contextMenu(projectRow, { clientX: 101, clientY: 202 })
    // The owner forwards the pointer through the plugin's command channel
    // (the built-in menu is never mounted when the plugin renders).
    expect(screen.queryByRole('button', { name: /工作区“Project”的操作/ })).toBeNull()
    expect(contextOpens).toContainEqual({ x: 101, y: 202 })
  })

  it('forwards the session-row right-click through the plugin context channel', () => {
    const { contextOpens } = mountWithPluginMenus()
    const sessionRow = screen.getByText('s1').closest('[role="treeitem"]') as HTMLElement
    fireEvent.contextMenu(sessionRow, { clientX: 303, clientY: 404 })
    // The plugin path must forward the pointer (the built-in menu is not
    // mounted), so the session context menu can open at the pointer.
    expect(screen.queryByRole('button', { name: /会话“s1”的操作/ })).toBeNull()
    expect(contextOpens).toContainEqual({ x: 303, y: 404 })
  })

  it('does not open the session when the session row is right-clicked', () => {
    const { open, contextOpens } = mountWithPluginMenus()
    const sessionRow = screen.getByText('s1').closest('[role="treeitem"]') as HTMLElement
    fireEvent.contextMenu(sessionRow, { clientX: 55, clientY: 66 })
    expect(contextOpens).toContainEqual({ x: 55, y: 66 })
    expect(open).not.toHaveBeenCalled()
  })
})
