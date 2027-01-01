/**
 * Workspace (project) and session row menus: the plugin-owned twins of the
 * built-in menus in ui-workspace's ProjectRowItem / SessionNodeItem, plus
 * right-click support and the SDKWork path/export actions. Behavior contract
 * kept verbatim:
 * - the trigger stops row-click propagation (no group toggle on open);
 * - the list renders through a portal with pointer-leave grace (row hover
 *   cards would otherwise clip or steal the pointer);
 * - the delete row carries the danger styling;
 * - unknown ids leave before the dispatch so a future menu row cannot
 *   inherit the destructive branch as an else fallback.
 *
 * Right-click interaction: the row forwards the pointer position through
 * the `contextMenu` command channel (the component overrides `open` at
 * mount); the same entry rows then open at the pointer instead of the
 * trigger. Trigger-open and context-open are mutually exclusive open modes
 * on one state slot, so flipping one closes the other. The open state is
 * reported through `onMenuOpenChange` either way (hover-card suppression).
 *
 * Path/export actions degrade gracefully when their service or data is
 * absent: a row without a working directory (the ungrouped bucket, or a
 * session with no cwd) disables the folder/copy/terminal rows, and a missing
 * injected service keeps the corresponding action a no-op. The two Host RPCs
 * (open folder, open terminal) report their outcome through the shared
 * result banner — the dictionary's acknowledged copy on success, the
 * retryable copy on failure — so a refused `host.openPath` never presents as
 * a dead click.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconArchiveOutlineRegular, IconBranchOutlineRegular, IconCodeOutlineRegular, IconCopyOutlineRegular,
  IconDownloadOutlineRegular, IconEditOutlineRegular, IconEllipsisOutlineRegular, IconFolderOpenOutlineRegular,
  IconLayersOutlineRegular, IconLinkOutlineRegular, IconPinFillRegular, IconPinOutlineRegular,
  IconSendOutlineRegular, IconShieldOutlineRegular, IconTrashOutlineRegular,
  Menu, SubmenuMenu, Toast,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { appBuildMenuRows, decodeAppBuildRow, familyName } from './menuRows.tsx'
import type { AppBuildCatalog, AppBuildService } from './contract.ts'
import type {
  RowContextMenuChannel, RowMenusAccessTokenPort, RowMenusDeployPublishPort,
  RowMenusSessionLogDownloadPort, RowMenusWorkspacesPort, SessionRowMenuOwnerProps,
  WorkspaceRowMenuActions, WorkspaceRowMenuOwnerProps,
} from '../contract/slots.ts'

/** Shared row-menu action services (injected; absent degrades the rows to no-ops). */
export interface RowMenuActionsServices {
  workspaces?: RowMenusWorkspacesPort | undefined
  sessionLogDownload?: RowMenusSessionLogDownloadPort | undefined
  deployPublish?: RowMenusDeployPublishPort | undefined
  appBuild?: AppBuildService | undefined
  accessToken?: RowMenusAccessTokenPort | undefined
}

/**
 * Whether one project directory carries the SDKWork project prefix.
 *
 * The access-token row is offered only for `sdkwork-*` project directories:
 * the initializer reads and writes an SDKWork application root's committed
 * token matrix, so every other project keeps the menu without that verb.
 * @param cwd - the row's workspace directory.
 * @returns true when the directory name starts with `sdkwork-`.
 */
function isSdkworkProjectDirectory(cwd: string | undefined): boolean {
  if (cwd === undefined || cwd === '') return false
  const segments = cwd.split(/[\\/]+/u).filter(segment => segment !== '')
  return (segments[segments.length - 1] ?? '').toLowerCase().startsWith('sdkwork-')
}

/** One path/export/copy action invocation that must not throw out of the menu. */
type Run = () => Promise<void> | void

/**
 * Run one menu action, swallowing failures so a host error never throws out
 * of a click. Both async rejections and synchronous throws are contained:
 * `Promise.resolve(run()).catch` alone leaks a synchronous throw from `run()`
 * out of the dispatch (the resolution wraps the call, it does not protect it).
 */
function runAction(run: Run): void {
  try {
    void Promise.resolve(run()).catch(() => {})
  } catch {
    // A synchronous throw from `run()` must never escape the menu click.
  }
}

/** One resolved path-action outcome shown as the transient result banner. */
interface PathActionFeedback {
  /** Resolved banner copy (already translated). */
  readonly text: string
  /** Remount key: a back-to-back action restarts the hold window. */
  readonly seq: number
}

/** Translate seat shared by the menu components. */
type Translate = (key: string, params?: Record<string, string>) => string

/**
 * Result-banner state for the path actions. A Host RPC that settles reports
 * through the dictionary's acknowledged copy on success and the retryable
 * copy on failure — the Host's raw error text is diagnostic (console only),
 * not product copy. Without this report a refused `host.openPath` (a Host
 * without a desktop opener, a stale carrier without the `/api` fallback) is
 * indistinguishable from a dead click.
 */
function usePathActionFeedback(t: Translate): {
  readonly feedback: PathActionFeedback | undefined
  readonly report: (run: Run, openedKey: string, failedKey: string) => void
  readonly clear: () => void
} {
  const [feedback, setFeedback] = useState<PathActionFeedback | undefined>(undefined)
  const seq = useRef(0)
  const report = (run: Run, openedKey: string, failedKey: string): void => {
    seq.current += 1
    const current = seq.current
    let settled: Promise<void> | void
    try {
      settled = run()
    } catch {
      // A synchronous throw from `run()` is a dispatch bug, not a Host answer.
      setFeedback({ text: t(failedKey), seq: current })
      return
    }
    void Promise.resolve(settled).then(
      () => { setFeedback({ text: t(openedKey), seq: current }) },
      (error: unknown) => {
        console.error('sdkwork-workspace-row-menus: path action failed:', error)
        setFeedback({ text: t(failedKey), seq: current })
      },
    )
  }
  const clear = (): void => { setFeedback(undefined) }
  return { feedback, report, clear }
}

/** The shared path-action banner: nothing while closed, one Toast per outcome. */
function PathActionToast({ feedback, onDone }: {
  feedback: PathActionFeedback | undefined
  onDone: () => void
}) {
  if (feedback === undefined) return null
  return <Toast key={feedback.seq} text={feedback.text} onDone={onDone} />
}

/** Rocket glyph for the publish-project row (self-contained, currentColor). */
/**
 * Build the path-related project rows shared by both menus (guarded on cwd +
 * the method the row dispatches). The `workspaces` service face the row
 * actions consume is a structural slice of the Host's runtime face: its
 * authoritative contract (`api-workspace-controller`'s `IWorkspaces`) exposes
 * no `openPath`/`openTerminal`, so those methods are present only when the
 * concrete provider is the full runtime face. A row is enabled only when the
 * exact method it dispatches is actually a function — a provider lacking the
 * method (the react-free controller, a test double) degrades the row to
 * disabled instead of crashing on click.
 */
function buildPathRows(
  cwd: string | undefined,
  workspaces: RowMenusWorkspacesPort | undefined,
  t: (key: string, params?: Record<string, string>) => string,
): MenuEntry[] {
  const hasCwd = cwd !== undefined && cwd !== ''
  return [
    {
      id: 'openFolder',
      label: t('menu.openFolder'),
      icon: <IconFolderOpenOutlineRegular />,
      disabled: !hasCwd || typeof workspaces?.openPath !== 'function',
    },
    {
      id: 'copyPath',
      label: t('menu.copyPath'),
      icon: <IconCopyOutlineRegular />,
      disabled: !hasCwd,
    },
    {
      id: 'openTerminal',
      label: t('menu.openTerminal'),
      icon: <IconCodeOutlineRegular />,
      disabled: !hasCwd || typeof workspaces?.openTerminal !== 'function',
    },
  ]
}

/**
 * The path-action dispatch shared by both menus. `openPath`/`openTerminal`
 * are not part of the `workspaces` service's authoritative contract, so the
 * dispatch guards the exact method before invoking it — a provider without
 * the method (or without the service at all) makes the action a no-op rather
 * than throwing `workspaces.openPath is not a function` out of the click.
 * The two Host RPCs report their outcome through `reportPathAction`; the
 * clipboard write stays fire-and-forget.
 */
function dispatchPathAction(
  id: string, cwd: string | undefined,
  workspaces: RowMenusWorkspacesPort | undefined,
  reportPathAction: (run: Run, openedKey: string, failedKey: string) => void,
): void {
  if (cwd === undefined || cwd === '') return
  if (id === 'openFolder' && typeof workspaces?.openPath === 'function') {
    reportPathAction(() => workspaces.openPath(cwd), 'feedback.opened', 'feedback.openFailed')
  }
  if (id === 'openTerminal' && typeof workspaces?.openTerminal === 'function') {
    reportPathAction(() => workspaces.openTerminal(cwd), 'feedback.terminalOpened', 'feedback.terminalFailed')
  }
  if (id === 'copyPath') runAction(() => writeClipboard(cwd))
}

/**
 * Workspace menu body. The menu items derive from the locale seat; the
 * dispatch mirrors the built-in implementation exactly.
 */
export function WorkspaceRowMenu({
  label, cwd, actions, onMenuOpenChange, t, iconButtonClassName, contextMenu, workspaces,
  deployPublish, appBuild, accessToken,
}: WorkspaceRowMenuOwnerProps & RowMenuActionsServices & {
  /** Report open-state flips so the owner can suppress its hover card. */
  onMenuOpenChange?: ((open: boolean) => void) | undefined
  /** Translate seat of the plugin's namespace. */
  t: (key: string, params?: Record<string, string>) => string
  /** Row-styled trigger class supplied by the owner's stylesheet. */
  iconButtonClassName: string
  /** Command channel the row drives on right-click (overridden here). */
  contextMenu?: RowContextMenuChannel | undefined
}) {
  const [open, setOpen] = useState(false)
  const [contextRect, setContextRect] = useState<DOMRect | null>(null)
  const [catalog, setCatalog] = useState<AppBuildCatalog | undefined>(undefined)
  const openRef = useRef(open)
  openRef.current = open
  const { feedback, report, clear } = usePathActionFeedback(t)
  // Probe the workspace's buildable families as soon as the row knows its cwd,
  // not when the menu opens: the menu must show its rows on first click. The
  // catalog is cached per workspace, so every row of one project shares a
  // single probe however many times the sidebar re-renders.
  useEffect(() => {
    if (appBuild === undefined || cwd === undefined || cwd === '') return
    let cancelled = false
    // `describe` degrades to undefined by contract; the trailing catch is
    // defence in depth so an unforeseen fault lands as "no compile/package
    // rows" rather than an unhandled rejection off a fire-and-forget call.
    void appBuild.describe(cwd).then((next) => {
      if (!cancelled) setCatalog(next)
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [appBuild, cwd])
  const setOpenAndReport = useCallback((next: boolean): void => {
    setOpen(next)
    onMenuOpenChange?.(next)
  }, [onMenuOpenChange])
  const closeMenu = useCallback((): void => { setOpenAndReport(false) }, [setOpenAndReport])
  const closeContextMenu = useCallback((): void => {
    setOpenAndReport(false)
    setContextRect(null)
  }, [setOpenAndReport])
  const dispatch = useCallback((id: string): void => {
    setOpenAndReport(false)
    setContextRect(null)
    // Build rows dispatch through their own service and resolve against the
    // catalog the menu was built from; a stale id (a re-probe between open and
    // click) decodes to undefined and falls through harmlessly.
    const target = decodeAppBuildRow(id, catalog)
    if (target !== undefined) {
      // A blocked row is disabled in the menu, but the catalog could have been
      // re-probed between open and click; the host refuses it too.
      if (!target.command.runnable) return
      appBuild?.run({
        cwd: target.family.rootPath,
        script: target.command.script,
        label: `${familyName(target.family.id, t)} · ${target.command.variant}`,
      })
      return
    }
    dispatchPathAction(id, cwd, workspaces, report)
    if (id === 'initializeAccessToken' && cwd !== undefined && cwd !== '') {
      accessToken?.open({ directory: cwd, displayTitle: label })
    }
    if (id === 'publish') deployPublish?.open({ defaultDirectory: cwd })
    if (id === 'publishScaffold') deployPublish?.openPublishScaffold?.({ defaultDirectory: cwd })
    if (id === 'installScaffold') deployPublish?.openInstallScaffold?.({ defaultDirectory: cwd })
    if (id === 'rename') actions?.rename()
    if (id === 'delete') actions?.delete()
  }, [accessToken, actions, appBuild, catalog, cwd, deployPublish, label, report, setOpenAndReport, t, workspaces])
  const getAnchorRect = useCallback((): DOMRect | null => contextRect, [contextRect])
  if (actions === undefined) return null
  const items: MenuEntry[] = [
    ...buildPathRows(cwd, workspaces, t),
    ...appBuildMenuRows({ catalog, t }),
    ...(accessToken !== undefined && isSdkworkProjectDirectory(cwd)
      ? [{ id: 'initializeAccessToken', label: t('menu.initializeAccessToken'), icon: <IconShieldOutlineRegular size={16} /> }]
      : []),
    ...(deployPublish !== undefined
      ? [{ id: 'publish', label: t('menu.publishProject'), icon: <IconSendOutlineRegular size={16} /> }]
      : []),
    ...(typeof deployPublish?.openPublishScaffold === 'function'
      ? [{ id: 'publishScaffold', label: t('menu.publishScaffold'), icon: <IconLayersOutlineRegular size={16} /> }]
      : []),
    ...(typeof deployPublish?.openInstallScaffold === 'function'
      ? [{ id: 'installScaffold', label: t('menu.installScaffold'), icon: <IconDownloadOutlineRegular size={16} /> }]
      : []),
    { id: 'separator-path', type: 'separator' },
    { id: 'rename', label: t('rename'), icon: <IconEditOutlineRegular /> },
    { id: 'delete', label: t('delete.workspace'), icon: <IconTrashOutlineRegular />, danger: true },
  ]
  // Right-click channel: the row calls open(x, y); the menu opens at that
  // pointer position showing the same entry rows as the trigger. The open
  // flip rides the same report channel as the trigger path.
  useEffect(() => {
    if (contextMenu === undefined) return
    contextMenu.open = (x: number, y: number): void => {
      setContextRect(new DOMRect(x, y, 0, 0))
      setOpenAndReport(true)
    }
  })
  return (
    <>
      {/* The compile/package rows carry submenus, and upstream `Menu`'s nested
          card both closes on the first pointer drift and hangs off the viewport
          (see the SubmenuMenu module note) — so this menu renders through the
          fork's submenu-capable one. */}
      <SubmenuMenu
        open={open && contextRect === null}
        onClose={closeMenu}
        items={items}
        onSelect={dispatch}
        portal
        closeOnPointerLeave
        anchor={(
          <button
            type="button"
            className={iconButtonClassName}
            aria-label={t('actions.workspace.aria', { name: label })}
            onClick={(e) => { e.stopPropagation(); setOpenAndReport(!openRef.current) }}
          >
            <IconEllipsisOutlineRegular />
          </button>
        )}
      />
      {/* Right-click opens the same rows at the pointer (a zero-width
          synthetic rect drives the portal placement, viewport-clamped). */}
      <SubmenuMenu
        open={open && contextRect !== null}
        onClose={closeContextMenu}
        items={items}
        onSelect={dispatch}
        portal
        getAnchorRect={getAnchorRect}
        anchor={<span style={{ display: 'none' }} />}
      />
      <PathActionToast feedback={feedback} onDone={clear} />
    </>
  )
}

/**
 * Session row menu: the plugin-owned twin of the built-in menu in
 * ui-workspace's SessionNodeItem, plus right-click support and the SDKWork
 * session actions (copy session id, export session log). Same contract:
 * portal + grace, trigger stops propagation, and every dispatch forwards
 * the row id/title verbatim.
 *
 * Upstream parity: upstream's own `sidebar.workspaces.session.menu.item`
 * list carries pin (100), rename (200), fork (300) and archive (400); this
 * seam replaces that whole menu, so every one of those verbs rides the owner
 * props instead. The pin row keeps upstream's two rules — one row whose
 * label and glyph flip with the row's pin state, and no pin row at all on an
 * archived Session (the Host makes pin and archive mutually exclusive).
 */
export function SessionRowMenu({
  sessionId, title, cwd, onRename, onFork, onArchive, onDelete, canDelete = false,
  onPin, onUnpin, pinned, archived,
  onMenuOpenChange, t, iconButtonClassName,
  contextMenu, workspaces, sessionLogDownload, deployPublish,
}: SessionRowMenuOwnerProps & RowMenuActionsServices & {
  /** Report open-state flips so the owner can suppress its hover card. */
  onMenuOpenChange?: ((open: boolean) => void) | undefined
  /** Translate seat of the plugin's namespace. */
  t: (key: string, params?: Record<string, string>) => string
  /** Row-styled trigger class supplied by the owner's stylesheet. */
  iconButtonClassName: string
  /** Command channel the row drives on right-click (overridden here). */
  contextMenu?: RowContextMenuChannel | undefined
}) {
  const [open, setOpen] = useState(false)
  const [contextRect, setContextRect] = useState<DOMRect | null>(null)
  const openRef = useRef(open)
  openRef.current = open
  const { feedback, report, clear } = usePathActionFeedback(t)
  const setOpenAndReport = useCallback((next: boolean): void => {
    setOpen(next)
    onMenuOpenChange?.(next)
  }, [onMenuOpenChange])
  const closeMenu = useCallback((): void => { setOpenAndReport(false) }, [setOpenAndReport])
  const closeContextMenu = useCallback((): void => {
    setOpenAndReport(false)
    setContextRect(null)
  }, [setOpenAndReport])
  const items: MenuEntry[] = [
    ...buildPathRows(cwd, workspaces, t),
    { id: 'separator-path', type: 'separator' },
    { id: 'copySessionId', label: t('menu.copySessionId'), icon: <IconLinkOutlineRegular /> },
    { id: 'exportSessionLog', label: t('menu.exportSessionLog'), icon: <IconDownloadOutlineRegular /> },
    ...(deployPublish !== undefined
      ? [{ id: 'publish', label: t('menu.publishProject'), icon: <IconSendOutlineRegular size={16} /> }]
      : []),
    ...(typeof deployPublish?.openPublishScaffold === 'function'
      ? [{ id: 'publishScaffold', label: t('menu.publishScaffold'), icon: <IconLayersOutlineRegular size={16} /> }]
      : []),
    ...(typeof deployPublish?.openInstallScaffold === 'function'
      ? [{ id: 'installScaffold', label: t('menu.installScaffold'), icon: <IconDownloadOutlineRegular size={16} /> }]
      : []),
    { id: 'separator-session', type: 'separator' },
    // Pin leads the upstream-native block exactly as it leads upstream's own
    // `session.menu.item` list (order 100), and an archived row drops it — the
    // Host refuses to pin an archived Session, so offering the row would be a
    // dead click.
    ...(archived
      ? []
      : [{
        id: 'pin',
        label: t(pinned ? 'menu.unpinSession' : 'menu.pinSession'),
        icon: pinned ? <IconPinFillRegular /> : <IconPinOutlineRegular />,
      }]),
    { id: 'rename', label: t('rename'), icon: <IconEditOutlineRegular /> },
    { id: 'fork', label: t('menu.fork'), icon: <IconBranchOutlineRegular /> },
    // 20-native glyph in the menu's 16px icon slot (Menu.module.css .itemIcon).
    { id: 'archive', label: t('menu.archiveSession'), icon: <IconArchiveOutlineRegular size={16} /> },
    // Delete follows Archive in the same group, only while the Host's Session
    // storage supports deletion and access allows `workspace/deleteSession`.
    ...(canDelete && onDelete !== undefined
      ? [{ id: 'delete', label: t('menu.deleteSession'), icon: <IconTrashOutlineRegular size={16} />, danger: true }]
      : []),
  ]
  const dispatch = useCallback((id: string): void => {
    setOpenAndReport(false)
    setContextRect(null)
    dispatchPathAction(id, cwd, workspaces, report)
    if (id === 'copySessionId') runAction(() => writeClipboard(String(sessionId)))
    if (id === 'exportSessionLog' && sessionLogDownload !== undefined) {
      runAction(() => sessionLogDownload.download(sessionId))
    }
    if (id === 'publish') deployPublish?.open({ defaultDirectory: cwd })
    if (id === 'publishScaffold') deployPublish?.openPublishScaffold?.({ defaultDirectory: cwd })
    if (id === 'installScaffold') deployPublish?.openInstallScaffold?.({ defaultDirectory: cwd })
    // One `pin` id carries both directions; the row already read the verb from
    // its state when it built the label, so read the same state to dispatch.
    if (id === 'pin') (pinned ? onUnpin : onPin)(sessionId)
    if (id === 'rename') onRename(sessionId, title)
    if (id === 'fork') onFork(sessionId)
    if (id === 'archive') onArchive(sessionId)
    if (id === 'delete') onDelete?.(sessionId)
  }, [
    cwd, deployPublish, onArchive, onDelete, onFork, onPin, onRename, onUnpin, pinned,
    report, sessionId, sessionLogDownload, setOpenAndReport, title, workspaces,
  ])
  // Right-click channel: same pointer-positioned surface as the workspace
  // menu, showing the session rows (rename/fork/archive). The open flip
  // rides the same report channel as the trigger path.
  useEffect(() => {
    if (contextMenu === undefined) return
    contextMenu.open = (x: number, y: number): void => {
      setContextRect(new DOMRect(x, y, 0, 0))
      setOpenAndReport(true)
    }
  })
  return (
    <>
      <Menu
        open={open && contextRect === null}
        onClose={closeMenu}
        items={items}
        onSelect={dispatch}
        portal
        closeOnPointerLeave
        anchor={(
          <button
            type="button"
            className={iconButtonClassName}
            aria-label={t('actions.session.aria', { name: title })}
            onClick={(e) => { e.stopPropagation(); setOpenAndReport(!openRef.current) }}
          >
            <IconEllipsisOutlineRegular />
          </button>
        )}
      />
      {/* Right-click opens the same rows at the pointer. */}
      <Menu
        open={open && contextRect !== null}
        onClose={closeContextMenu}
        items={items}
        onSelect={dispatch}
        portal
        // dsh-v0.2.2-rc.1 removed `Menu.getAnchorRect`: a pointer gesture now
        // passes its client coordinates as `anchorPoint` instead.
        anchorPoint={contextRect === null ? undefined : { x: contextRect.x, y: contextRect.y }}
        anchor={<span style={{ display: 'none' }} />}
      />
      <PathActionToast feedback={feedback} onDone={clear} />
    </>
  )
}

/** Type re-exports for extension authors composing over the menu props. */
export type {
  RowContextMenuChannel, WorkspaceRowMenuActions,
  WorkspaceRowMenuOwnerProps, SessionRowMenuOwnerProps,
}
