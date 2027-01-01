// @vitest-environment jsdom
// WORKSPACE-PATH:allow-fixture: fixtures name a foreign checkout root, drive, or home directory to exercise path handling,
// so the literal is the value under assertion rather than a binding this build resolves
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { SessionRowMenu, WorkspaceRowMenu } from '../src/client/appBuild/RowMenus.tsx'
import type { RowContextMenuChannel } from '../src/client/appBuild/RowMenus.tsx'
import { RowMenusEntry } from '../src/client/appBuild/RowMenusEntry.tsx'
import { WorkspaceContextMenu } from '../src/client/WorkspaceContextMenu.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh, commonZh)

const TRIGGER = 'row-trigger-class'

describe('WorkspaceRowMenu (plugin-owned workspace ellipsis menu)', () => {
  it('opens on the ellipsis, dispatches rename and danger delete, and reports open flips', () => {
    const onRename = vi.fn()
    const onDelete = vi.fn()
    const onMenuOpenChange = vi.fn()
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          actions={{ rename: onRename, delete: onDelete }}
          iconButtonClassName={TRIGGER}
          onMenuOpenChange={onMenuOpenChange}
          t={t}
        />
      </div>,
    )
    const trigger = screen.getByRole('button', { name: '工作区“Project”的操作' })
    expect(trigger.className).toBe(TRIGGER)
    fireEvent.click(trigger)
    expect(onMenuOpenChange).toHaveBeenCalledWith(true)
    expect(screen.getByRole('menuitem', { name: '删除工作区' }).className).toMatch(/danger/)
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    expect(onRename).toHaveBeenCalledOnce()
    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).toBeNull()
    // Escape closes without selecting.
    fireEvent.click(trigger)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(onMenuOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('renders nothing for the ungrouped bucket (no actions)', () => {
    render(
      <div>
        <WorkspaceRowMenu label="未分组" actions={undefined} iconButtonClassName={TRIGGER} t={t} />
      </div>,
    )
    expect(screen.queryByRole('button', { name: /工作区/ })).toBeNull()
  })
})

describe('SessionRowMenu (plugin-owned session ellipsis menu)', () => {
  type SessionMenuProps = Parameters<typeof SessionRowMenu>[0]
  /** Shared fixture: the row payload plus every upstream-native verb the seam hands through. */
  const sessionProps = (overrides: { pinned?: boolean; archived?: boolean } = {}): SessionMenuProps => ({
    sessionId: 's1' as never,
    title: 'One',
    onRename: vi.fn(),
    onFork: vi.fn(),
    onArchive: vi.fn(),
    onPin: vi.fn(),
    onUnpin: vi.fn(),
    pinned: overrides.pinned ?? false,
    archived: overrides.archived ?? false,
    iconButtonClassName: TRIGGER,
    t,
  })

  it('dispatches pin, rename, fork, and archive without opening the session', () => {
    const props = sessionProps()
    const onOpen = vi.fn()
    render(
      // The row click would open the session; the menu trigger must stop it.
      <div onClick={onOpen}>
        <SessionRowMenu {...props} />
      </div>,
    )
    const trigger = screen.getByRole('button', { name: '会话“One”的操作' })
    fireEvent.click(trigger)
    expect(onOpen).not.toHaveBeenCalled()
    // Archive is not destructive: no danger styling.
    expect(screen.getByRole('menuitem', { name: '归档会话' }).className).not.toMatch(/danger/)
    // Pin leads the upstream-native block, as it leads upstream's own list.
    fireEvent.click(screen.getByRole('menuitem', { name: '置顶会话' }))
    expect(props.onPin).toHaveBeenCalledWith('s1')
    expect(props.onUnpin).not.toHaveBeenCalled()
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    expect(props.onRename).toHaveBeenCalledWith('s1', 'One')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '分叉会话' }))
    expect(props.onFork).toHaveBeenCalledWith('s1')
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: '归档会话' }))
    expect(props.onArchive).toHaveBeenCalledWith('s1')
    expect(props.onRename).toHaveBeenCalledOnce()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('offers unpin and dispatches it for a pinned session', () => {
    const props = sessionProps({ pinned: true })
    render(<div><SessionRowMenu {...props} /></div>)
    fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
    // One row, two directions: the label and glyph follow the row's pin state.
    expect(screen.queryByRole('menuitem', { name: '置顶会话' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: '取消置顶' }))
    expect(props.onUnpin).toHaveBeenCalledWith('s1')
    expect(props.onPin).not.toHaveBeenCalled()
  })

  it('offers danger delete after archive only while the Host and access allow it', () => {
    const props = sessionProps()
    const onDelete = vi.fn()
    const view = render(<SessionRowMenu {...props} canDelete onDelete={onDelete} />)
    fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
    const item = screen.getByRole('menuitem', { name: '删除' })
    expect(item.className).toMatch(/danger/)
    fireEvent.click(item)
    expect(onDelete).toHaveBeenCalledWith('s1')
    view.unmount()

    // Without the capability the row is absent rather than a dead click.
    render(<SessionRowMenu {...props} canDelete={false} onDelete={onDelete} />)
    fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
    expect(screen.queryByRole('menuitem', { name: '删除' })).toBeNull()
  })

  it('drops the pin row entirely on an archived session', () => {
    const props = sessionProps({ archived: true })
    render(<div><SessionRowMenu {...props} /></div>)
    fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
    // The Host makes pin and archive mutually exclusive, so the row is absent
    // rather than a dead click (upstream's pin entry returns null the same way).
    expect(screen.queryByRole('menuitem', { name: '置顶会话' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '取消置顶' })).toBeNull()
    // The rest of the upstream-native block is untouched.
    expect(screen.getByRole('menuitem', { name: '归档会话' })).toBeTruthy()
  })
})

describe('RowMenusEntry (the list-slot dispatch component)', () => {
  it('routes session payloads to the session menu', () => {
    const onRename = vi.fn()
    render(
      <RowMenusEntry
        sessionId={'s9'}
        title="Nine"
        onRename={onRename}
        onFork={vi.fn()}
        onArchive={vi.fn()}
        onPin={vi.fn()}
        onUnpin={vi.fn()}
        pinned={false}
        archived={false}
        iconButtonClassName={TRIGGER}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '会话“Nine”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    expect(onRename).toHaveBeenCalledWith('s9', 'Nine')
  })

  it('routes workspace payloads to the workspace menu', () => {
    const onDelete = vi.fn()
    render(
      <RowMenusEntry
        label="Project"
        actions={{ rename: vi.fn(), delete: onDelete }}
        iconButtonClassName={TRIGGER}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '删除工作区' }))
    expect(onDelete).toHaveBeenCalledOnce()
  })

  it('renders nothing without a complete payload', () => {
    render(<RowMenusEntry iconButtonClassName={TRIGGER} t={t} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('shared menu material (project and session row menus)', () => {
  /**
   * The material layer `MenuSurface` paints inside a menu card — the element
   * carrying the theme's translucent fill and its backdrop filter. A card that
   * paints the fill on itself has no such child, and the sidebar rows behind it
   * stay legible straight through the card.
   */
  const materialLayer = (card: HTMLElement): Element | null =>
    card.querySelector(':scope > [aria-hidden="true"]')

  it('paints the project ellipsis and right-click cards through MenuSurface', () => {
    const channel: RowContextMenuChannel = { open: () => {} }
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          contextMenu={channel}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    expect(screen.getByRole('menu').getAttribute('data-menu-material')).toBe('translucent')
    expect(materialLayer(screen.getByRole('menu'))).toBeTruthy()
    // The right-click surface is a second card and carries the same material.
    fireEvent.keyDown(document, { key: 'Escape' })
    act(() => { channel.open(140, 90) })
    expect(screen.getByRole('menu').getAttribute('data-menu-material')).toBe('translucent')
    expect(materialLayer(screen.getByRole('menu'))).toBeTruthy()
  })

  it('paints the session menu card through MenuSurface', () => {
    render(
      <div>
        <SessionRowMenu
          sessionId={'s1' as never}
          title="One"
          onRename={vi.fn()}
          onFork={vi.fn()}
          onArchive={vi.fn()}
          onPin={vi.fn()}
          onUnpin={vi.fn()}
          pinned={false}
          archived={false}
          iconButtonClassName={TRIGGER}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
    expect(screen.getByRole('menu').getAttribute('data-menu-material')).toBe('translucent')
    expect(materialLayer(screen.getByRole('menu'))).toBeTruthy()
  })
})

describe('WorkspaceContextMenu (project-row right-click menu)', () => {
  it('anchors the portal at the pointer through Menu.anchorPoint', () => {
    const { container } = render(
      <WorkspaceContextMenu actions={{ rename: vi.fn(), delete: vi.fn() }} t={t}>
        {({ onContextMenu }) => (
          <div data-testid="project-row" onContextMenu={onContextMenu}>Project</div>
        )}
      </WorkspaceContextMenu>,
    )
    fireEvent.contextMenu(screen.getByTestId('project-row'), { clientX: 120, clientY: 80 })
    // dsh-v0.2.2-rc.1 removed `Menu.getAnchorRect`: the wrapper must become the
    // zero-size fixed anchor at the pointer, or the list falls back to the row.
    const point = container.lastElementChild as HTMLElement
    expect(point.style.position).toBe('fixed')
    expect(point.style.left).toBe('120px')
    expect(point.style.top).toBe('80px')
  })

  it('opens at the pointer on contextmenu and dispatches through the same actions', () => {
    const onRename = vi.fn()
    const onDelete = vi.fn()
    render(
      <WorkspaceContextMenu actions={{ rename: onRename, delete: onDelete }} t={t}>
        {({ onContextMenu }) => (
          <div data-testid="project-row" onContextMenu={onContextMenu}>Project</div>
        )}
      </WorkspaceContextMenu>,
    )
    const row = screen.getByTestId('project-row')
    fireEvent.contextMenu(row, { clientX: 120, clientY: 80 })
    // jsdom lacks real layout: the portal list renders hidden until placed.
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    expect(onRename).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('suppresses the browser context menu on the row', () => {
    const prevented = vi.fn()
    render(
      <WorkspaceContextMenu actions={{ rename: vi.fn(), delete: vi.fn() }} t={t}>
        {({ onContextMenu }) => (
          <div
            data-testid="project-row"
            onContextMenu={(e) => { onContextMenu(e); prevented(e.defaultPrevented) }}
          >
            Project
          </div>
        )}
      </WorkspaceContextMenu>,
    )
    fireEvent.contextMenu(screen.getByTestId('project-row'))
    expect(prevented).toHaveBeenCalledWith(true)
  })
})

describe('right-click command channel (contextMenu.open)', () => {
  it('WorkspaceRowMenu opens the pointer-positioned list with the same rows on channel open', () => {
    const onRename = vi.fn()
    const onMenuOpenChange = vi.fn()
    const channel: RowContextMenuChannel = { open: () => {} }
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          actions={{ rename: onRename, delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          onMenuOpenChange={onMenuOpenChange}
          contextMenu={channel}
          t={t}
        />
      </div>,
    )
    // No menu before the command.
    expect(screen.queryByRole('menu')).toBeNull()
    // The component overrode channel.open at mount; invoke it. The call
    // flips two state slots, so it needs act() to flush before asserting.
    act(() => { channel.open(140, 90) })
    const menus = screen.getAllByRole('menu')
    expect(menus).toHaveLength(1)
    expect(screen.getByRole('menuitem', { name: '重命名' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '删除工作区' }).className).toMatch(/danger/)
    // The open flip rides the same report channel as the trigger path.
    expect(onMenuOpenChange).toHaveBeenLastCalledWith(true)
    // Selection dispatches and closes.
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    expect(onRename).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('SessionRowMenu opens the pointer-positioned list on channel open and dispatches', () => {
    const onRename = vi.fn()
    const onFork = vi.fn()
    const channel: RowContextMenuChannel = { open: () => {} }
    render(
      <div>
        <SessionRowMenu
          sessionId={'s1' as never}
          title="One"
          onRename={onRename}
          onFork={onFork}
          onArchive={vi.fn()}
          onPin={vi.fn()}
          onUnpin={vi.fn()}
          pinned={false}
          archived={false}
          iconButtonClassName={TRIGGER}
          contextMenu={channel}
          t={t}
        />
      </div>,
    )
    act(() => { channel.open(50, 60) })
    expect(screen.getAllByRole('menuitem', { name: '分叉会话' }).length).toBeGreaterThanOrEqual(1)
    fireEvent.click(screen.getAllByRole('menuitem', { name: '分叉会话' })[0])
    expect(onFork).toHaveBeenCalledWith('s1')
  })

  it('trigger-open and context-open are mutually exclusive open modes', () => {
    const channel: RowContextMenuChannel = { open: () => {} }
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          contextMenu={channel}
          t={t}
        />
      </div>,
    )
    // Trigger path first.
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    // Only the trigger-anchored list shows (context list closed).
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    // Escape closes the trigger list, then the channel opens the context list.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => { channel.open(10, 20) })
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })
})

describe('SDKWork path/export actions in the row menus', () => {
  const openPath = vi.fn(async () => {})
  const openTerminal = vi.fn(async () => {})
  const workspaces = { openPath, openTerminal }

  afterEach(() => {
    openPath.mockClear()
    openTerminal.mockClear()
  })

  it('dispatches the workspace path actions through the injected workspaces service', () => {
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          cwd="/w/alpha"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          workspaces={workspaces}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '打开文件夹' }))
    expect(openPath).toHaveBeenCalledWith('/w/alpha')
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '在终端打开' }))
    expect(openTerminal).toHaveBeenCalledWith('/w/alpha')
  })

  it('acknowledges a settled open-folder RPC through the result banner', async () => {
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          cwd="/w/alpha"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          workspaces={workspaces}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '打开文件夹' }))
    // The banner proves the Host RPC was accepted — a silent click cannot be
    // told apart from a refused one.
    await act(async () => {})
    expect(screen.getByText('已打开')).toBeTruthy()
  })

  it('reports a refused open-folder RPC as the retryable banner instead of silence', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const refusing = { openPath: vi.fn(async () => { throw new Error('path open failed') }), openTerminal }
      render(
        <div>
          <WorkspaceRowMenu
            label="Project"
            cwd="/w/alpha"
            actions={{ rename: vi.fn(), delete: vi.fn() }}
            iconButtonClassName={TRIGGER}
            workspaces={refusing}
            t={t}
          />
        </div>,
      )
      fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
      fireEvent.click(screen.getByRole('menuitem', { name: '打开文件夹' }))
      await act(async () => {})
      expect(screen.getByText('无法打开文件夹，请重试')).toBeTruthy()
      // The Host's raw failure stays on the console as diagnostics.
      expect(errorSpy).toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('disables the workspace folder/terminal rows when the row has no cwd', () => {
    render(
      <div>
        <WorkspaceRowMenu
          label="未分组"
          cwd={undefined}
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          workspaces={workspaces}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“未分组”的操作' }))
    const openFolder = screen.getByRole('menuitem', { name: '打开文件夹' }) as HTMLButtonElement
    const openTerminalItem = screen.getByRole('menuitem', { name: '在终端打开' }) as HTMLButtonElement
    const copyPath = screen.getByRole('menuitem', { name: '复制路径' }) as HTMLButtonElement
    // Every path action needs a cwd; without one the row has nothing to open or copy.
    expect(openFolder.disabled).toBe(true)
    expect(openTerminalItem.disabled).toBe(true)
    expect(copyPath.disabled).toBe(true)
  })

  it('degrades the path rows and dispatch when the workspaces provider lacks openPath/openTerminal', () => {
    // The authoritative `workspaces` service contract (api-workspace-controller
    // IWorkspaces) exposes no openPath/openTerminal: a provider that implements
    // only that face (the react-free controller, a test double) must not crash
    // the menu when the open-folder/terminal rows are clicked.
    const bareWorkspaces = { list: { getSnapshot: () => ({ items: [] }), subscribe: () => () => {} } }
    const onRename = vi.fn()
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          cwd="/w/alpha"
          actions={{ rename: onRename, delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          workspaces={bareWorkspaces as never}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    // The folder/terminal rows are disabled (no method to dispatch), copy stays enabled.
    const openFolder = screen.getByRole('menuitem', { name: '打开文件夹' }) as HTMLButtonElement
    const openTerminalItem = screen.getByRole('menuitem', { name: '在终端打开' }) as HTMLButtonElement
    expect(openFolder.disabled).toBe(true)
    expect(openTerminalItem.disabled).toBe(true)
    // Clicking the disabled rows must not throw (regression: workspaces.openPath is not a function).
    expect(() => {
      fireEvent.click(openFolder)
      fireEvent.click(openTerminalItem)
    }).not.toThrow()
    // Other rows still dispatch normally.
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    expect(onRename).toHaveBeenCalledOnce()
  })

  it('does not throw when a path dispatch races an openPath that is not a function', () => {
    // A provider that exposes openPath as a non-function (a partial/stale face)
    // must be a no-op, not a TypeError escaping the click.
    const broken = { openPath: undefined, openTerminal: null }
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          cwd="/w/alpha"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          workspaces={broken as never}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    expect(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: '打开文件夹' }))
      fireEvent.click(screen.getByRole('menuitem', { name: '在终端打开' }))
    }).not.toThrow()
  })

  it('copies the workspace path to the clipboard', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    try {
      render(
        <div>
          <WorkspaceRowMenu
            label="Project"
            cwd="/w/alpha"
            actions={{ rename: vi.fn(), delete: vi.fn() }}
            iconButtonClassName={TRIGGER}
            t={t}
          />
        </div>,
      )
      fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
      fireEvent.click(screen.getByRole('menuitem', { name: '复制路径' }))
      await vi.waitFor(() =>{  expect(writeText).toHaveBeenCalledWith('/w/alpha') })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('copies the session id and downloads the session log', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const download = vi.fn(async () => {})
    const sessionLogDownload = { download }
    try {
      render(
        <div>
          <SessionRowMenu
            sessionId={'s1' as never}
            title="One"
            cwd="/w/alpha"
            onRename={vi.fn()}
            onFork={vi.fn()}
            onArchive={vi.fn()}
            onPin={vi.fn()}
            onUnpin={vi.fn()}
            pinned={false}
            archived={false}
            iconButtonClassName={TRIGGER}
            sessionLogDownload={sessionLogDownload}
            t={t}
          />
        </div>,
      )
      fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
      fireEvent.click(screen.getByRole('menuitem', { name: '复制会话ID' }))
      await vi.waitFor(() =>{  expect(writeText).toHaveBeenCalledWith('s1') })
      fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
      fireEvent.click(screen.getByRole('menuitem', { name: '导出会话日志' }))
      await vi.waitFor(() =>{  expect(download).toHaveBeenCalledWith('s1') })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('runs the project publish flow with the row cwd when the publish service is present', () => {
    const open = vi.fn()
    const deployPublish = { open }
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          cwd="/w/alpha"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          deployPublish={deployPublish}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '发布应用' }))
    expect(open).toHaveBeenCalledWith({ defaultDirectory: '/w/alpha' })
  })

  it('hides the publish row when the publish service is absent', () => {
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          cwd="/w/alpha"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    expect(screen.queryByRole('menuitem', { name: '发布应用' })).toBeNull()
  })

  it('opens the independent publish and install dialogs with the row cwd', () => {
    const open = vi.fn()
    const openPublishScaffold = vi.fn()
    const openInstallScaffold = vi.fn()
    const deployPublish = { open, openPublishScaffold, openInstallScaffold }
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          cwd="/w/alpha"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          deployPublish={deployPublish}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '发布为脚手架' }))
    expect(openPublishScaffold).toHaveBeenCalledWith({ defaultDirectory: '/w/alpha' })
    expect(openInstallScaffold).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '从脚手架安装' }))
    expect(openInstallScaffold).toHaveBeenCalledWith({ defaultDirectory: '/w/alpha' })
    expect(openPublishScaffold).toHaveBeenCalledTimes(1)
    expect(open).not.toHaveBeenCalled()
  })

  it('hides both template rows when the service exposes neither dialog', () => {
    render(
      <div>
        <WorkspaceRowMenu
          label="Project"
          cwd="/w/alpha"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          deployPublish={{ open: vi.fn() }}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Project”的操作' }))
    expect(screen.queryByRole('menuitem', { name: '发布为脚手架' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '从脚手架安装' })).toBeNull()
    // The publish row itself is unaffected by the narrower provider.
    expect(screen.getByRole('menuitem', { name: '发布应用' })).toBeTruthy()
  })

  it('opens the independent template dialogs from the session menu with the session cwd', () => {
    const openPublishScaffold = vi.fn()
    const openInstallScaffold = vi.fn()
    render(
      <div>
        <SessionRowMenu
          sessionId={'s1' as never}
          title="One"
          cwd="/w/beta"
          onRename={vi.fn()}
          onFork={vi.fn()}
          onArchive={vi.fn()}
          onPin={vi.fn()}
          onUnpin={vi.fn()}
          pinned={false}
          archived={false}
          iconButtonClassName={TRIGGER}
          deployPublish={{ open: vi.fn(), openPublishScaffold, openInstallScaffold }}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '发布为脚手架' }))
    expect(openPublishScaffold).toHaveBeenCalledWith({ defaultDirectory: '/w/beta' })
    fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '从脚手架安装' }))
    expect(openInstallScaffold).toHaveBeenCalledWith({ defaultDirectory: '/w/beta' })
  })

  it('hides both session template rows when the service exposes neither dialog', () => {
    render(
      <div>
        <SessionRowMenu
          sessionId={'s1' as never}
          title="One"
          cwd="/w/beta"
          onRename={vi.fn()}
          onFork={vi.fn()}
          onArchive={vi.fn()}
          onPin={vi.fn()}
          onUnpin={vi.fn()}
          pinned={false}
          archived={false}
          iconButtonClassName={TRIGGER}
          deployPublish={{ open: vi.fn() }}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '会话“One”的操作' }))
    expect(screen.queryByRole('menuitem', { name: '发布为脚手架' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '从脚手架安装' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: '发布应用' })).toBeTruthy()
  })
})

describe('WorkspaceRowMenu access-token initializer row', () => {
  it('offers 初始化 Access Token for an sdkwork-* project directory and dispatches the directory', () => {
    const accessToken = { open: vi.fn() }
    render(
      <div>
        <WorkspaceRowMenu
          label="IM"
          cwd="/work/sdkwork-im"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          accessToken={accessToken}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“IM”的操作' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '初始化 Access Token' }))
    expect(accessToken.open).toHaveBeenCalledWith({ directory: '/work/sdkwork-im', displayTitle: 'IM' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('keeps the row off non-SDKWork directories and without an initializer service', () => {
    const accessToken = { open: vi.fn() }
    render(
      <div>
        <WorkspaceRowMenu
          label="Other"
          cwd="/work/other-app"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          accessToken={accessToken}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“Other”的操作' }))
    expect(screen.queryByRole('menuitem', { name: '初始化 Access Token' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: '删除工作区' })).toBeTruthy()
    cleanup()
    render(
      <div>
        <WorkspaceRowMenu
          label="IM"
          cwd="/work/sdkwork-im"
          actions={{ rename: vi.fn(), delete: vi.fn() }}
          iconButtonClassName={TRIGGER}
          t={t}
        />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '工作区“IM”的操作' }))
    expect(screen.queryByRole('menuitem', { name: '初始化 Access Token' })).toBeNull()
  })
})
