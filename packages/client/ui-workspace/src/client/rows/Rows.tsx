/**
 * Renders Session and workspace rows (Figma 14:3080). Use the same captured actions for menu buttons and
 * right-click. Suppress hover cards while the corresponding menu is open.
 *
 * Menu seam: each row accepts an optional `menu` renderer prop (the
 * sdkwork row-menus plugin contributes it through the browser's
 * `sidebar.workspaces.rowMenus` hole). Absent a renderer the row draws the
 * shared `contextMenu.button` factory, so compositions without the plugin
 * keep the stock behavior.
 * @see [Hover cards](../../../README.md#hover-cards)
 */
// FORK DIVERGENCE: `useState` is fork-side only (the rowMenus seam keeps the
// menu open state in the row). An upstream merge that adopts upstream's import
// line silently drops it and crashes every workspace row at render.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, PointerEvent, RefObject } from 'react'
import clsx from 'clsx'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  HoverCard, IconArchiveOutlineRegular,
  IconFolderCloseRegular, IconFolderOpenRegular,
  IconNewChatOutlineRegular, IconPinFillRegular,
  IconTriangleRightFillRegular, IconUnarchiveOutlineRegular, relativeTime, StateDot, Tooltip, useRowDragPreview,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { abbreviateHomePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { SessionDragType, WorkspaceBrowserProps } from '../contract/slots.ts'
import type { GroupNode, SearchResultNode, SessionNode } from '../tree.ts'
import css from './Rows.module.css'

/** Sidebar-owned layout values needed by row copies mounted outside the sidebar. */
const DRAG_PREVIEW_PROPERTIES = [
  '--dsh-sidebar-row-padding',
  '--dsh-sidebar-label-gap',
  '--dsh-sidebar-paint-inset',
] as const

/** Drag data type carrying a dragged Session row's id. */
const SESSION_DRAG_TYPE: SessionDragType = 'application/x-dsh-session'

/** The standard locale seat, prop-passed from the browser root. */
export type RowTranslate = WorkspaceBrowserProps['t']

/**
 * Plugin menu seam shapes. Structural twins of the sdkwork plugin's
 * contract (the owner never imports that package): the renderer receives
 * the row payload plus the owner's trigger class and menu-open channel.
 */
export interface RowContextMenuChannel {
  /** Open the plugin menu at the pointer position (right-click site). */
  open: (x: number, y: number) => void
}

export interface WorkspaceRowMenuRendererProps {
  label: string
  /** The workspace's directory path, absent for the ungrouped bucket. */
  cwd?: string | undefined
  actions?: { rename: () => void; delete: () => void } | undefined
  /** Row-styled trigger class from this package's stylesheet. */
  iconButtonClassName: string
  /** Report open-state flips (hover-card suppression rides it). */
  onMenuOpenChange?: ((open: boolean) => void) | undefined
  /**
   * Command channel the row drives on right-click; present when the
   * renderer supports pointer-positioned (context) opening.
   */
  contextMenu?: RowContextMenuChannel | undefined
}

export interface SessionRowMenuRendererProps {
  sessionId: SessionNode['id']
  title: string
  /** Session-scoped working directory, when the session carries one. */
  cwd?: string | undefined
  onRename: (id: SessionNode['id'], currentTitle: string) => void
  onFork: (id: SessionNode['id']) => void
  onArchive: (id: SessionNode['id']) => void
  /**
   * Request permanent deletion of this Session (fork rowMenus seam). Upstream
   * draws Delete from its own `delete` entry in the
   * `sidebar.workspaces.session.menu.item` list; this seam replaces that menu
   * wholesale, so the delete verb rides the owner props like Fork and Archive.
   */
  onDelete?: ((id: SessionNode['id']) => void) | undefined
  /**
   * The Host's Session storage supports deletion and access allows
   * `workspace/deleteSession` (fork rowMenus seam; see `onDelete`).
   */
  canDelete?: boolean | undefined
  /**
   * Pin this Session. FORK DIVERGENCE: upstream draws the Pin verb from its
   * own `pin` entry in the `sidebar.workspaces.session.menu.item` list, which
   * this seam replaces wholesale, so the renderer needs the verb handed
   * through exactly like Fork and Archive.
   */
  onPin: (id: SessionNode['id']) => void
  /** Unpin this Session (fork rowMenus seam; see `onPin`). */
  onUnpin: (id: SessionNode['id']) => void
  /** Registry-global pin membership: a pinned row offers unpin, not pin. */
  pinned: boolean
  /** The Session is archived; pin does not apply (upstream hides its pin row too). */
  archived: boolean
  /** Row-styled trigger class from this package's stylesheet. */
  iconButtonClassName: string
  /** Report open-state flips (hover-card suppression rides it). */
  onMenuOpenChange?: ((open: boolean) => void) | undefined
  /** Command channel for right-click opening (see above). */
  contextMenu?: RowContextMenuChannel | undefined
}

/** A plugin menu renderer: returns the trigger + portal list nodes. */
export type WorkspaceRowMenuRenderer = (props: WorkspaceRowMenuRendererProps) => React.ReactNode
export type SessionRowMenuRenderer = (props: SessionRowMenuRendererProps) => React.ReactNode

/**
 * The row data the browser hands a plugin row-menu renderer slot. This is the
 * owner half of {@link WorkspaceRowMenuRendererProps} (no contextMenu — the
 * browser supplies the trigger path only; the plugin adds right-click).
 */
export type WorkspaceRowMenuOwner = Omit<WorkspaceRowMenuRendererProps, 'contextMenu'>
/** See {@link WorkspaceRowMenuOwner}; the session-row equivalent. */
export type SessionRowMenuOwner = Omit<SessionRowMenuRendererProps, 'contextMenu'>

/**
 * Child-seat renderer threaded from the browser root: the row's action lists,
 * its leading and trailing decorations, and its hover-card section. The leading
 * seat is rendered only while the row's primary state is idle, so a status dot and a
 * leading occupant never share the row; the hover seat only while the row's
 * card is open.
 */
type RowRenderSlots = PropsRenderSlots<
  | 'sidebar.workspaces.session.row.action'
  | 'sidebar.session.row.trailing'
  | 'sidebar.session.row.leading'
  | 'sidebar.session.row.hover'
>['renderSlot']

/** Row display title: blank rows show the localized New Session label. */
function displayTitle(node: SessionNode, t: RowTranslate): string {
  return node.blank ? t('session.new') : (node.title || t('session.untitled'))
}

/* Overflow this small hides no meaningful tail; scrolling for it reads as an
   accidental jitter, so the title stays put. */
const MIN_TITLE_REVEAL_PX = 8

/* Marquee travel speed: slow enough to read the text as it passes. */
const TITLE_MARQUEE_PX_PER_MS = 0.03

/**
 * Place the title's scroll position and publish the stylesheet's fade-mask
 * hooks: `data-scrolled` while the title has left its start (left fade) and
 * `data-clipped` while text remains beyond the right edge (right fade).
 * @param title - the row's clipping title element.
 * @param left - scroll offset in CSS pixels.
 * @param range - the title's maximum scroll offset in CSS pixels.
 */
function placeTitle(title: HTMLSpanElement, left: number, range: number): void {
  // jsdom implements no scrollTo; the lane's direct assignment is instant there
  // anyway, so both paths land on the same position.
  if (typeof title.scrollTo === 'function') title.scrollTo({ left, behavior: 'instant' })
  else title.scrollLeft = left
  if (left > 0) title.dataset.scrolled = ''
  else delete title.dataset.scrolled
  if (left < range) title.dataset.clipped = ''
  else delete title.dataset.clipped
}

/**
 * Return the title to its resting state: scrolled to the start with both fade
 * masks off, so the resting ellipsis renders at full strength.
 * @param title - the row's clipping title element.
 */
function restTitle(title: HTMLSpanElement): void {
  if (typeof title.scrollTo === 'function') title.scrollTo({ left: 0, behavior: 'instant' })
  else title.scrollLeft = 0
  delete title.dataset.scrolled
  delete title.dataset.clipped
}

/**
 * Marquee a title wider than its one-line cell while its row is hovered: the
 * title clips its own text, so entering crawls it at a constant speed until the
 * far edge (a fork's incremented title, for example) is in view, then rests
 * there under the pointer. Overflow of at most {@link MIN_TITLE_REVEAL_PX}
 * stays put — a barely-clipped title moving a few pixels reads as jitter, not a
 * reveal. Leaving returns the title to the start in one step, because the
 * resting ellipsis and the narrowed cell would otherwise meet the text while it
 * travelled back. Reduced motion jumps to the far edge instead of crawling.
 * @param title - ref to the row's clipping title element.
 * @returns stable pointer enter/leave handlers for the row.
 */
function useTitleMarquee(title: RefObject<HTMLSpanElement | null>): {
  enter: (event?: PointerEvent) => void
  leave: () => void
} {
  const frame = useRef(0)
  const revealing = useRef(false)
  useEffect(() => () => { cancelAnimationFrame(frame.current) }, [])
  return useMemo(() => ({
    enter: (event?: PointerEvent): void => {
      if (event?.pointerType === 'touch') return
      /* v8 ignore next -- defensive: the title span renders unconditionally. */
      if (title.current === null) return
      if (revealing.current) return
      revealing.current = true
      const element = title.current
      const range = element.scrollWidth - element.clientWidth
      if (range <= MIN_TITLE_REVEAL_PX) return
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        placeTitle(element, range, range)
        return
      }
      cancelAnimationFrame(frame.current)
      let previous: number | undefined
      let position = 0
      const step = (now: DOMHighResTimeStamp): void => {
        position += previous === undefined ? 0 : (now - previous) * TITLE_MARQUEE_PX_PER_MS
        previous = now
        placeTitle(element, Math.min(position, range), range)
        if (position < range) frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    },
    leave: (): void => {
      revealing.current = false
      cancelAnimationFrame(frame.current)
      /* v8 ignore next -- defensive: the title span renders unconditionally. */
      if (title.current === null) return
      restTitle(title.current)
    },
  }), [title])
}

/** Localized compact relative time ("刚刚"/"5分钟" in zh, "now"/"5min" in en). */
function timeLabel(updatedAt: number, now: number, t: RowTranslate): string {
  const { unit, n } = relativeTime(updatedAt, now)
  return unit === 'now' ? t('time.now') : t(`time.${unit}`, { n })
}

/** Hover-card variant: distances wrap in the ago template; the now bucket stays bare (no "now ago"). */
function hoverTimeLabel(updatedAt: number, now: number, t: RowTranslate): string {
  const { unit, n } = relativeTime(updatedAt, now)
  return unit === 'now' ? t('time.now') : t('time.ago', { t: t(`time.${unit}`, { n }) })
}

/**
 * Absolute creation time through the dictionary's date template (the message
 * clock pattern): `toLocaleString` would follow the browser language, not the
 * app locale, and produce mixed-language text after a switch.
 */
function createdLabel(createdAt: number, t: RowTranslate): string {
  const d = new Date(createdAt)
  const pad2 = (v: number): string => String(v).padStart(2, '0')
  const date = t('date.ymd', { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() })
  return t('hover.created', { time: `${date} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` })
}

/** Hover-card body: workspace title, display directory path, absolute creation time. */
function WorkspaceHoverContent({ label, cwd, createdAt, t }: {
  label: string
  cwd: string | undefined
  createdAt: number
  t: RowTranslate
}) {
  return (
    <div className={css.hoverContent}>
      <div className={css.hoverTitle}>{label}</div>
      <div className={css.hoverPath}>{cwd}</div>
      <div className={css.hoverTime}>{createdLabel(createdAt, t)}</div>
    </div>
  )
}

/**
 * Row drag wiring supplied by the tree owner. `drop` reports the half of the
 * row where the pointer released so the owner can resolve an insert anchor.
 */
export interface RowDragProps {
  /** Start dragging this row. */
  start: () => void
  /** A compatible row drag is in flight. */
  active: boolean
  /** Current marker on this row: insert line above, below, or none. */
  marker: 'before' | 'after' | null
  /** Report the hovered half while a compatible drag passes over this row. */
  hover: (half: 'before' | 'after') => void
  drop: (half: 'before' | 'after') => void
  /**
   * End the drag.
   * @param claimed - another drop target accepted the Session as a copy; the owner discards the insert marker.
   */
  end: (claimed: boolean) => void
}

/** Drag lifecycle owned by a workspace row; its enclosing group owns hit testing. */
interface WorkspaceRowDragProps {
  start: () => void
  end: () => void
}

/** Pointer-position half of a row (insert line above or below). */
function rowHalf(e: { clientY: number; currentTarget: HTMLElement }): 'before' | 'after' {
  const rect = e.currentTarget.getBoundingClientRect()
  return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/** Owner props of one Workspace header row; the access Hooks are the browser root's own standard seats. */
type ProjectRowItemProps = {
  group: GroupNode
  containsCurrentDescendant?: boolean
  onToggle: () => void
  onCreate: (workspaceId: WorkspaceId) => void
  /** Present only for real Workspace rows in the grouped view. */
  drag?: WorkspaceRowDragProps | undefined
  /** Host account home; POSIX home-rooted hover paths display as `~`. */
  home?: string | undefined
  /**
   * Plugin menu renderer (sdkwork row-menus plugin via the browser's
   * rowMenus hole); absent renders the built-in upstream menu below.
   */
  menu?: WorkspaceRowMenuRenderer | undefined
  newShortcut?: ShortcutCatalogEntry | undefined
  /** Actions handed to the fork rowMenus plugin renderer (rename/delete). */
  actions?: WorkspaceRowMenuRendererProps['actions']
  t: RowTranslate
} & Pick<WorkspaceBrowserProps, 'useWorkspaceAccess' | 'renderFactorySlot' | 'useContextMenuTarget' | 'useContextMenu'>

/**
 * Which of one header row's actions the caller's access snapshot allows.
 * FORK DIVERGENCE: `rename`/`delete` are absent because the row no longer draws
 * a private menu — upstream moved Workspace rename/delete onto the shared
 * context menu (`workspace.rename` / `workspace.delete` contributions), which
 * resolve the same snapshot at open time.
 */
interface ProjectRowAccess {
  /** Bound to this row's Workspace; absent on the ungrouped bucket. */
  readonly create?: (() => void) | undefined
  readonly reorder: boolean
}

/**
 * Project (workspace) header row: folder + title;
 * hover reveals the chevron and, on a real Workspace, the create button;
 * dwelling on a real Workspace shows its hover card. The ungrouped bucket
 * has neither, because it has no backing Workspace to start a Session in.
 * `containsCurrent` arrives on the node (derivation fact, no renderer scan).
 * Create and drag follow the Workspace access snapshot. Menu providers own
 * their access checks; the ungrouped bucket has no Workspace menu.
 * @param props.group - derived group node.
 * @param props.containsCurrentDescendant - highlight an ancestor even when its subtree is collapsed.
 * @param props.onToggle - expand/collapse the group.
 * @param props.onCreate - start a frontend Session inside the given Workspace.
 * @param props.drag - optional workspace-row drag wiring.
 * @param props.home - host account home for POSIX hover-path abbreviation.
 * @param props.t - the browser root's locale seat.
 * @returns the row element.
 */
export function ProjectRowItem(props: ProjectRowItemProps) {
  const workspaceId = props.group.workspaceId
  return workspaceId === undefined
    ? <UngroupedProjectRow {...props} />
    : <WorkspaceProjectRow {...props} workspaceId={workspaceId} />
}

/** The ungrouped bucket's header: no backing Workspace to start a Session in or reorder. */
function UngroupedProjectRow(props: ProjectRowItemProps) {
  return <ProjectRow {...props} access={{ reorder: false }} />
}

/** A real Workspace's header: every action asks that Workspace's resource. */
function WorkspaceProjectRow({ workspaceId, ...props }: ProjectRowItemProps & { workspaceId: WorkspaceId }) {
  const { useWorkspaceAccess } = props
  const create = useWorkspaceAccess(workspaceId, 'session/create')
  const access: ProjectRowAccess = {
    create: create ? () => { props.onCreate(workspaceId) } : undefined,
    reorder: useWorkspaceAccess(workspaceId, 'workspace/insertBefore'),
  }
  return <ProjectRow {...props} access={access} />
}

function ProjectRow({
  group, containsCurrentDescendant = false, onToggle, actions, drag: offeredDrag, home, menu, newShortcut, t, access,
  renderFactorySlot, useContextMenu, useContextMenuTarget,
}: ProjectRowItemProps & { access: ProjectRowAccess }) {
  const drag = access.reorder ? offeredDrag : undefined
  const row = group
  const workspaceId = row.workspaceId
  // The ungrouped bucket has no workspace title: its label is dictionary copy.
  const label = workspaceId === undefined ? t('group.ungrouped') : row.label
  const active = containsCurrentDescendant || (group.expanded && group.containsCurrent)
  const [pluginMenuOpen, setPluginMenuOpen] = useState(false)
  // Upstream owns the row menu: the context-menu container captures the target
  // on right-click or on the ellipsis toggle and reports it back, so the hover
  // card stands down while that menu is up. A plugin renderer (the rowMenus
  // hole) replaces the container wholesale and reports its own open state.
  const menuCaptured = useContextMenuTarget(select => select !== null && select.kind === 'workspace'
    && workspaceId !== undefined && select.value.workspaceId === workspaceId)
  const menuOpen = pluginMenuOpen || menuCaptured
  const reportMenuOpen = (open: boolean): void => { setPluginMenuOpen(open) }
  const dragPreview = useRowDragPreview(css.dragPreview, DRAG_PREVIEW_PROPERTIES)
  // The plugin renderer drives its own context-menu surface through this
  // command channel; the row only forwards the pointer position.
  const [, setContextPoint] = useState<{ x: number; y: number } | null>(null)
  const contextMenuChannel = useMemo(() => ({ open: (x: number, y: number) => { setContextPoint({ x, y }) } }), [])
  const menuNode = actions !== undefined && menu !== undefined
    ? menu({
      label, cwd: row.cwd, actions, iconButtonClassName: css.iconButton, onMenuOpenChange: reportMenuOpen,
      contextMenu: contextMenuChannel,
    })
    : null
  // Plugin path: the mounted renderer overrides the channel's open, so the row
  // forwards the pointer and lets the renderer own the menu. Absent a renderer
  // the trigger opens the shared context menu, which is where upstream declares
  // the Workspace rename/delete entries (and every plugin's own entries).
  const { getTriggerProps } = useContextMenu()
  const trigger = getTriggerProps(
    workspaceId === undefined
      ? undefined
      : { kind: 'workspace', value: { workspaceId, path: row.cwd ?? '', displayTitle: label } },
    menu === undefined
      ? undefined
      : {
        onContextMenu: (e) => {
          e.preventDefault()
          e.stopPropagation()
          contextMenuChannel.open(e.clientX, e.clientY)
        },
      },
  )
  const ownRow = (
    <div
      className={clsx(css.projectRow, menuOpen && css.menuOpen)}
      data-row-key={`workspace:${group.key}`}
      role="treeitem"
      aria-expanded={row.expanded}
      onClick={onToggle}
      {...trigger}
      draggable={drag !== undefined}
      onDragStart={drag === undefined
        ? undefined
        : (e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', row.key)
          drag.start()
          dragPreview.start(e)
        }}
      onDragEnd={() => { if (dragPreview.clear()) drag?.end() }}
    >
      <span className={clsx(css.slot, css.folder, active && css.folderActive)}>
        {row.expanded ? <IconFolderOpenRegular /> : <IconFolderCloseRegular />}
      </span>
      <span className={clsx(css.slot, css.chevron)}>
        <IconTriangleRightFillRegular className={clsx(css.arrow, row.expanded && css.arrowOpen)} />
      </span>
      <span className={css.projectText}>
        <span className={css.title}>{label}</span>
      </span>
      <span className={css.rowActions}>
        {/* One trigger, and only for a real Workspace: the shared context menu
            carries the rename/delete entries (they check the Workspace's own
            access snapshot) plus every file-manager and plugin entry, so the
            button stays available even when this fork's built-in pair is not.
            A plugin renderer draws its own trigger instead. */}
        {menu === undefined && workspaceId !== undefined && renderFactorySlot('contextMenu.button', {
          target: { kind: 'workspace', value: { workspaceId, path: row.cwd ?? '', displayTitle: label } },
          label: t('actions.workspace.aria', { name: label }),
          size: 'row',
        })}
        {menuNode}
        {access.create !== undefined && (
          <Tooltip label={t('actions.newSession')} shortcutKeys={newShortcut?.keys} side="bottom" align="end" delayMs={500} portal>
            <button
              type="button"
              className={css.iconButton}
              aria-keyshortcuts={newShortcut?.aria}
              aria-label={t('actions.newSession.aria', { name: label })}
              onClick={(e) => { e.stopPropagation(); access.create?.() }}
            >
              <IconNewChatOutlineRegular size={14} />
            </button>
          </Tooltip>
        )}
      </span>
    </div>
  )
  // The ungrouped bucket has no backing Workspace: no card to show.
  if (row.createdAt === undefined) return ownRow
  return (
    <HoverCard
      anchor={ownRow}
      content={<WorkspaceHoverContent
        label={row.label}
        cwd={row.cwd === undefined ? undefined : abbreviateHomePath(row.cwd, home)}
        createdAt={row.createdAt}
        t={t}
      />}
      openDelayMs={800}
      grouped
      disabled={menuOpen}
      copyText={row.cwd}
      copyLabel={t('copy')}
      copiedLabel={t('hover.copied')}
    />
  )
}

/* v8 ignore next 3 -- closed-union backstop; only reached if the status is forged */
function assertNever(value: never): never {
  throw new Error(`unknown pending interaction: ${String(value)}`)
}

interface SessionStatus {
  state: StateDotState
  label: string
  /** Compact text that replaces the Session row's update time. */
  trailingLabel?: string
}

/**
 * Session status presentation; pending interaction is primary and live activity
 * outranks completion reminders.
 */
export function sessionStatuses(
  node: Pick<SessionNode, 'pendingInteraction' | 'running' | 'runningSubagentCount' | 'completed' | 'failed'>,
  t: RowTranslate,
): readonly [SessionStatus, ...SessionStatus[]] {
  const subagents: SessionStatus | undefined = node.runningSubagentCount === 0
    ? undefined
    : {
      state: 'ongoing',
      label: t(
        node.runningSubagentCount === 1
          ? 'status.subagentsRunning.one'
          : 'status.subagentsRunning.other',
        { n: node.runningSubagentCount },
      ),
    }
  let pending: SessionStatus | undefined
  switch (node.pendingInteraction) {
    case 'approval':
      pending = {
        state: 'warning',
        label: t('status.waitingApproval'),
        trailingLabel: t('status.compact.approval'),
      }
      break
    case 'plan-review':
      pending = {
        state: 'warning',
        label: t('status.planReview'),
        trailingLabel: t('status.compact.planReview'),
      }
      break
    case 'question':
      pending = {
        state: 'warning',
        label: t('status.waitingAnswer'),
        trailingLabel: t('status.compact.answer'),
      }
      break
    case undefined: break
    /* v8 ignore next -- closed PendingInteractionStatus union */
    default: return assertNever(node.pendingInteraction)
  }
  const completion: SessionStatus = node.failed
    ? { state: 'error', label: t('status.failed') }
    : { state: 'done', label: t('status.unread') }
  const unread: SessionStatus[] = node.completed ? [completion] : []
  if (pending !== undefined) return subagents === undefined ? [pending, ...unread] : [pending, subagents, ...unread]
  if (node.running) {
    const primary: SessionStatus = { state: 'ongoing', label: t('status.running') }
    return subagents === undefined ? [primary, ...unread] : [primary, subagents, ...unread]
  }
  if (subagents !== undefined) return [subagents, ...unread]
  if (node.completed) return [completion]
  return [{ state: 'idle', label: t('status.idle') }]
}

/** Primary status dot plus every status's screen-reader label, shared by the search and session rows. */
export function SessionStatusDots({ statuses }: { statuses: readonly [SessionStatus, ...SessionStatus[]] }) {
  return (
    <>
      <StateDot state={statuses[0].state} />
      {statuses.map(status => (
        <span className={css.visuallyHidden} key={status.label}>{status.label}</span>
      ))}
    </>
  )
}

/** Non-interactive pinned-row marker; the enclosing row remains the only action. */
function PinnedIndicator({ t }: { t: RowTranslate }) {
  const label = t('row.pinned')
  return (
    <span className={css.pinIndicator} role="img" aria-label={label} title={label}>
      <IconPinFillRegular size={14} />
    </span>
  )
}

/**
 * Hover-card body: full title, display working directory, relative time, the Session's own scheduled-task
 * section, and every relevant live status. The task section sits above the
 * status lines so they stay the card's trailing status line.
 */
export function SessionHoverContent({ node, cwd, now, renderSlot, t }: {
  node: SessionNode
  /** Display working directory; absent omits the line. */
  cwd: string | undefined
  now: number
  renderSlot: RowRenderSlots
  t: RowTranslate
}) {
  // Archived rows show live activity but suppress idle and unread reminders.
  const statuses = sessionStatuses(node.archived ? { ...node, completed: false } : node, t)
    .filter(status => !(node.archived && status.state === 'idle'))
  return (
    <div className={css.hoverContent}>
      <div className={css.hoverTitle}>{displayTitle(node, t)}</div>
      {cwd !== undefined && <div className={css.hoverPath}>{cwd}</div>}
      {/* Same placeholder rule as the row's trailing cell: no timestamp
          before the first prompt. */}
      {!node.blank && <div className={css.hoverTime}>{hoverTimeLabel(node.updatedAt, now, t)}</div>}
      {renderSlot('sidebar.session.row.hover', { sessionId: node.id })}
      {statuses.map(status => (
        <div className={css.hoverStatus} key={status.label}>
          <StateDot state={status.state} />
          <span>{status.label}</span>
        </div>
      ))}
      {node.archived && (
        <div className={clsx(css.hoverStatus, css.hoverArchived)}>
          <IconArchiveOutlineRegular size={14} />
          <span>{t('row.archived')}</span>
        </div>
      )}
    </div>
  )
}

/**
 * One Workspace header row of the reusable Session picker: the browser's
 * folder, hover chevron and label, toggling its Session group on click.
 * @param props.group - derived group facts.
 * @param props.containsCurrentDescendant - highlight the owning project of the chosen Session.
 * @param props.onToggle - expand or fold the group.
 * @param props.t - Workspace translate seat.
 * @returns the project row.
 */
export function SessionPickerProjectRow({
  group,
  containsCurrentDescendant = false,
  onToggle,
  t,
}: {
  group: GroupNode
  containsCurrentDescendant?: boolean
  onToggle: () => void
  t: RowTranslate
}) {
  const label = group.workspaceId === undefined ? t('group.ungrouped') : group.label
  const active = containsCurrentDescendant || (group.expanded && group.containsCurrent)
  return (
    <div
      className={css.projectRow}
      data-row-key={`workspace:${group.key}`}
      role="treeitem"
      aria-expanded={group.expanded}
      tabIndex={0}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        onToggle()
      }}
    >
      <span className={clsx(css.slot, css.folder, active && css.folderActive)}>
        {group.expanded ? <IconFolderOpenRegular /> : <IconFolderCloseRegular />}
      </span>
      <span className={clsx(css.slot, css.chevron)}>
        <IconTriangleRightFillRegular className={clsx(css.arrow, group.expanded && css.arrowOpen)} />
      </span>
      <span className={css.projectText}>
        <span className={css.title}>{label}</span>
      </span>
    </div>
  )
}

/**
 * One Session row of the reusable Session picker: the browser's leading
 * status cell, marquee title, and relative time; click selects the row
 * instead of opening it.
 * @param props.node - derived Session node.
 * @param props.selected - whether this Session is the chosen target.
 * @param props.now - epoch milliseconds for the relative time.
 * @param props.onPick - report the clicked Session.
 * @param props.t - Workspace translate seat.
 * @returns the session row.
 */
export function SessionPickerSessionRow({
  node,
  selected,
  now,
  onPick,
  t,
}: {
  node: SessionNode
  selected: boolean
  now: number
  onPick: (id: SessionNode['id']) => void
  t: RowTranslate
}) {
  const row = node
  const title = displayTitle(node, t)
  const statuses = sessionStatuses(node, t)
  const primaryStatus = statuses[0]
  const showStatus = primaryStatus.state !== 'idle'
  const titleRef = useRef<HTMLSpanElement>(null)
  const marquee = useTitleMarquee(titleRef)
  return (
    <div
      data-row-key={`session:${node.id}`}
      className={clsx(css.sessionRow, selected && css.selected)}
      role="treeitem"
      aria-selected={selected}
      tabIndex={0}
      onClick={() => { onPick(node.id) }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        onPick(node.id)
      }}
      onPointerEnter={marquee.enter}
      onPointerLeave={marquee.leave}
    >
      <span className={css.slot}>
        {!row.blank && (showStatus ? <SessionStatusDots statuses={statuses} /> : null)}
      </span>
      <span ref={titleRef} className={css.title}>
        {title}
      </span>
      {!row.blank && (
        <span className={css.pickerResting}>
          <span
            className={clsx(css.time, primaryStatus.trailingLabel === undefined && css.timestamp)}
            aria-hidden={primaryStatus.trailingLabel === undefined ? undefined : true}
          >
            {primaryStatus.trailingLabel ?? timeLabel(row.updatedAt, now, t)}
          </span>
          {row.pinned && !row.archived && <PinnedIndicator t={t} />}
        </span>
      )}
    </div>
  )
}

/**
 * One flat search result: title, Workspace context, and optional content
 * excerpt. Search navigation opens the session only; it does not address an
 * event inside the conversation. Archived rows carry a hover unarchive
 * button, because search is where the filter surfaces them for recovery.
 * @param props.result - merged local/content search row.
 * @param props.currentId - selected session id.
 * @param props.onOpen - open the selected session.
 * @param props.onUnarchive - unarchive an archived result row.
 * @param props.useSessionAccess - the browser root's Session access Hook; the restore control
 * appears only while the snapshot allows `workspace/unarchiveSession` for that Session.
 * @param props.t - Workspace-browser translation seat.
 * @returns the result row.
 */
export function SearchResultItem({
  result, currentId, onOpen, onUnarchive, useSessionAccess, t,
}: {
  result: SearchResultNode
  currentId: string | undefined
  onOpen: (id: SearchResultNode['id']) => void
  onUnarchive: (id: SearchResultNode['id']) => void
  t: RowTranslate
} & Pick<WorkspaceBrowserProps, 'useSessionAccess'>) {
  const selected = result.id === currentId
  const canUnarchive = useSessionAccess(result.id, 'workspace/unarchiveSession')
  const statuses = sessionStatuses(result, t)
  const primaryStatus = statuses[0]
  return (
    <div
      className={clsx(css.searchResultRow, selected && css.selected, result.archived && css.archived)}
      role="treeitem"
      aria-selected={selected}
      aria-description={result.archived ? t('toast.archivedNotOpenable') : undefined}
      onClick={() => { onOpen(result.id) }}
    >
      <span className={css.searchResultHeading}>
        {/* Like session rows, the leading slot owns every row marker; on
            archived rows it stays blank — the grayed row carries the
            archived look. */}
        <span className={css.slot}>
          {!result.archived && primaryStatus.state !== 'idle' && (
            <SessionStatusDots statuses={statuses} />
          )}
        </span>
        <span className={css.searchResultTitle}>{result.title || t('session.untitled')}</span>
        {result.archived && canUnarchive && (
          <span className={css.rowActions}>
            <Tooltip label={t('actions.unarchive')} side="bottom" align="end" delayMs={500} portal>
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('menu.unarchiveSession')}
                onClick={(e) => { e.stopPropagation(); onUnarchive(result.id) }}
              >
                <IconUnarchiveOutlineRegular size={14} />
              </button>
            </Tooltip>
          </span>
        )}
      </span>
      <span className={css.searchResultMeta}>
        <span className={css.searchResultWorkspace}>{result.workspace || t('group.ungrouped')}</span>
        {result.snippet !== undefined && (
          <span className={css.searchResultSnippet}>{result.snippet}</span>
        )}
      </span>
    </div>
  )
}

/**
 * One top-level 32px session row: leading 16px cell (status dot, or the
 * leading seat while the row's primary state is idle), title, relative time or
 * compact pending label, and the row actions menu. A row that owns a state dot
 * keeps that cell and renders no seat, so an ambient automation mark never
 * appears beside the row's own state dot. An archived row keeps the cell blank:
 * neither marker renders there, and its live status stays on the hover card.
 * The row accepts Tab focus and opens with unmodified Enter or Space; descendant controls
 * handle their own activation without opening the row.
 * @param props.node - derived session node.
 * @param props.currentId - selected session id (row highlight).
 * @param props.now - epoch ms for relative-time formatting.
 * @param props.onOpen - open a session by id.
 * @param props.onRenameRequest - open the rename dialog from a title double-click (id + current title);
 * called only after a single press on the title since the window last lost focus.
 * @param props.onFork - fork a session at its last completed turn (plugin rowMenus seam).
 * @param props.onArchive - archive a session by id (plugin rowMenus seam).
 * @param props.renderSlot - child-seat renderer for the row's action lists
 * (`sidebar.workspaces.session.menu.item` / `sidebar.workspaces.session.row.action`),
 * its leading and trailing decorations, and its hover-card section.
 * @param props.onReveal - scroll the given row into view after search navigation, then acknowledge it.
 * @param props.drag - optional row-drag target wiring; blank rows, and rows whose access excludes
 * `workspace/insertSessionBefore`, cannot start a drag.
 * @param props.home - host account home for POSIX hover-path abbreviation.
 * @param props.useSessionAccess - the browser root's Session access Hook; the title double-click
 * renames only while it allows `session/rename`.
 * @param props.t - the browser root's locale seat.
 * @returns the session row.
 */
export function SessionNodeItem({
  node, currentId, now, onOpen, onRenameRequest, onFork, onArchive, onDelete, onPin, onUnpin,
  sessionDeleteCapable = false,
  renderSlot, onReveal, drag, menu, home, useSessionAccess, t, renderFactorySlot, useContextMenu, useContextMenuTarget,
}: {
  useContextMenu: WorkspaceBrowserProps['useContextMenu']
  renderFactorySlot: WorkspaceBrowserProps['renderFactorySlot']
  useContextMenuTarget: WorkspaceBrowserProps['useContextMenuTarget']
  node: SessionNode
  currentId: string | undefined
  now: number
  onOpen: (id: SessionNode['id']) => void
  /** Open the rename dialog from a title double-click (id + current title); see the function JSDoc for the press precondition. */
  onRenameRequest: (id: SessionNode['id'], currentTitle: string) => void
  /**
   * Fork this Session (fork rowMenus seam). Upstream's own Session menu draws
   * Pin, Fork and Archive from the `sidebar.workspaces.session.menu.item`
   * list, so the browser supplies these callbacks only for the plugin seam
   * that replaces that menu wholesale.
   */
  onFork: (id: SessionNode['id']) => void
  /** Archive this Session (fork rowMenus seam; see `onFork`). */
  onArchive: (id: SessionNode['id']) => void
  /** Request permanent deletion of this Session (fork rowMenus seam; see `onFork`). */
  onDelete?: ((id: SessionNode['id']) => void) | undefined
  /** The Host's Session storage supports deletion (fork rowMenus seam; see `onFork`). */
  sessionDeleteCapable?: boolean | undefined
  /** Pin this Session (fork rowMenus seam; see `onFork`). */
  onPin: (id: SessionNode['id']) => void
  /** Unpin this Session (fork rowMenus seam; see `onFork`). */
  onUnpin: (id: SessionNode['id']) => void
  /** Scroll this row into view after search navigation, then acknowledge it; the row passes itself back. */
  onReveal?: ((node: SessionNode) => void) | undefined
  /** Present on reorderable-list rows so every row can remain a drop target. */
  drag?: RowDragProps | undefined
  /** Host account home; POSIX home-rooted hover paths display as `~`. */
  home?: string | undefined
  /** The row is rendered without a parent Workspace header. */
  /**
   * Plugin menu renderer (sdkwork row-menus plugin via the browser's
   * rowMenus hole); absent renders the built-in upstream menu below.
   */
  menu?: SessionRowMenuRenderer | undefined
  t: RowTranslate
} & Pick<WorkspaceBrowserProps, 'useSessionAccess'> & PropsRenderSlots<
  | 'sidebar.workspaces.session.row.action'
  | 'sidebar.session.row.trailing'
  | 'sidebar.session.row.leading'
  | 'sidebar.session.row.hover'
>) {
  const { getTriggerProps } = useContextMenu()
  const row = node
  const title = displayTitle(node, t)
  const selected = node.id === currentId
  const statuses = sessionStatuses(node, t)
  const primaryStatus = statuses[0]
  const showStatus = primaryStatus.state !== 'idle'
  // Archived rows hold their in-place grayed slot, so manual reorder cannot
  // move them. Pinned rows drag within the pinned block: the browser gates
  // their drop targets to fellow pinned rows.
  const renamable = useSessionAccess(node.id, 'session/rename')
  const reorderable = useSessionAccess(node.id, 'workspace/insertSessionBefore')
  const deleteAllowed = useSessionAccess(node.id, 'workspace/deleteSession')
  const canDelete = sessionDeleteCapable && deleteAllowed
  const draggable = !row.blank && !row.archived
  const reorderDraggable = draggable && drag !== undefined && reorderable
  // Two surfaces can own this row's menu: the plugin renderer reports its own
  // open state, and the shared context menu reports the target it captured. A
  // captured target means the menu is up even though the row's own state never
  // flipped, so the marquee and the hover card must read both.
  const [pluginMenuOpen, setPluginMenuOpen] = useState(false)
  const menuCaptured = useContextMenuTarget(select => select !== null && select.kind === 'session'
    && select.value.sessionId === node.id)
  const menuOpen = pluginMenuOpen || menuCaptured
  const [, setContextPoint] = useState<{ x: number; y: number } | null>(null)
  const dragPreview = useRowDragPreview(css.dragPreview, DRAG_PREVIEW_PROPERTIES)
  const rowRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLSpanElement>(null)
  // A browser or desktop shell may withhold the click that activates the window, and the next
  // click then arrives with detail 2 and fires dblclick, so rename requires a
  // detail-1 press on this title since the window last lost focus.
  const renameArmed = useRef(false)
  const disarmRename = useRef(() => { renameArmed.current = false }).current
  const marquee = useTitleMarquee(titleRef)
  useEffect(() => {
    if (menuOpen || rowRef.current?.matches(':hover')) marquee.enter()
    else marquee.leave()
  }, [menuOpen, marquee])
  useEffect(() => {
    if (onReveal === undefined) return
    rowRef.current?.scrollIntoView({ block: 'nearest' })
    onReveal(node)
  }, [node, onReveal])
  const armRename = useCallback((e: MouseEvent<HTMLSpanElement>): void => {
    if (e.detail !== 1) return
    renameArmed.current = true
    // One shared function and options: repeated presses add one listener.
    window.addEventListener('blur', disarmRename, { once: true })
  }, [disarmRename])
  const requestRename = useCallback((e: MouseEvent<HTMLSpanElement>): void => {
    e.stopPropagation()
    if (!renameArmed.current) return
    renameArmed.current = false
    onRenameRequest(node.id, row.title)
  }, [node.id, onRenameRequest, row.title])
  // A plugin renderer owns the whole surface; without one the shipped
  // `session.menu.item` entries open through the context-menu container,
  // which is where upstream now declares that slot.
  const reportMenuOpen = (open: boolean): void => { setPluginMenuOpen(open) }
  // Leaving the row while its menu is up retracts nothing: the pointer moved
  // into the menu, and a title that snapped back to its start would lose the
  // context the menu was opened to act on.
  const leaveRow = (): void => { if (!menuOpen) marquee.leave() }
  // The plugin renderer drives its own context-menu surface through this
  // command channel; the row only forwards the pointer position.
  const contextMenuChannel = useMemo(() => ({ open: (x: number, y: number) => { setContextPoint({ x, y }) } }), [])
  const menuNode = !row.blank && menu !== undefined
    ? menu({
      sessionId: node.id, title: row.title, cwd: node.cwd,
      onRename: onRenameRequest, onFork, onArchive, onDelete, onPin, onUnpin,
      canDelete, pinned: row.pinned, archived: row.archived,
      iconButtonClassName: css.iconButton, onMenuOpenChange: reportMenuOpen,
      contextMenu: contextMenuChannel,
    })
    : null
  // Right-click: a plugin renderer forwards the pointer through the channel and
  // owns the surface. Absent one, `getTriggerProps`'s own `onContextMenu` (spread
  // on the row below) opens the shared context menu at the pointer, which is
  // where upstream declares the shipped `session.menu.item` entries.
  const onRowContextMenu = !row.blank && menu !== undefined
    ? (e: MouseEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      contextMenuChannel.open(e.clientX, e.clientY)
    }
    : undefined
  // Figma session cell: pad 8, status slot 16, then a 4px title gap.
  const ownRow = (
    <div
      ref={rowRef}
      data-row-key={`session:${node.id}`}
      className={clsx(
        css.sessionRow, selected && css.selected, menuOpen && css.menuOpen,
        row.archived && css.archived,
        drag?.marker === 'before' && css.dropBefore, drag?.marker === 'after' && css.dropAfter,
      )}
      role="treeitem"
      aria-selected={selected}
      aria-description={row.archived ? t('toast.archivedNotOpenable') : undefined}
      tabIndex={0}

      onClick={() => { onOpen(node.id) }}
      {...getTriggerProps(row.blank ? undefined : { kind: 'session', value: { sessionId: node.id, displayTitle: row.title } }, { onKeyDown: (event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault()
        onOpen(node.id)
      } })}
      onPointerEnter={marquee.enter}
      onPointerLeave={leaveRow}
      {...(onRowContextMenu === undefined ? {} : { onContextMenu: onRowContextMenu })}
      draggable={draggable}
      onDragStart={!draggable
        ? undefined
        : (e) => {
          e.dataTransfer.effectAllowed = reorderDraggable ? 'copyMove' : 'copy'
          e.dataTransfer.setData(SESSION_DRAG_TYPE, node.id)
          if (reorderDraggable) {
            e.dataTransfer.setData('text/plain', node.id)
            drag.start()
          }
          dragPreview.start(e)
        }}
      onDragEnd={(e) => { if (dragPreview.clear()) drag?.end(e.dataTransfer.dropEffect === 'copy') }}
      onDragOver={drag === undefined
        ? undefined
        : (e) => {
          if (!drag.active) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          drag.hover(rowHalf(e))
        }}
      onDrop={drag === undefined
        ? undefined
        : (e) => {
          if (!drag.active) return
          e.preventDefault()
          drag.drop(rowHalf(e))
        }}
    >
      {/* Pending interaction and own or descendant activity outrank the
          unread reminder, which returns after activity stops
          and clears after the visible content is acknowledged. Archived rows keep the slot
          blank — the grayed row carries the archived look — and their live
          status stays on the hover card only. */}
      <span className={css.slot}>
        {!row.archived && !row.blank && (showStatus
          ? <SessionStatusDots statuses={statuses} />
          : renderSlot('sidebar.session.row.leading', { sessionId: node.id }))}
      </span>
      <span
        ref={titleRef}
        className={css.title}
        onMouseDown={armRename}
        onDoubleClick={row.blank || !renamable ? undefined : requestRename}
      >
        {title}
      </span>
      {/* Blank rows have no first prompt, so neither trailing details nor
          actions for existing content are available. */}
      {!row.blank && (
        <span className={css.rowResting}>
          <span
            className={clsx(css.time, primaryStatus.trailingLabel === undefined && css.timestamp)}
            aria-hidden={primaryStatus.trailingLabel === undefined ? undefined : true}
          >
            {primaryStatus.trailingLabel ?? timeLabel(row.updatedAt, now, t)}
          </span>
          {renderSlot('sidebar.session.row.trailing', { sessionId: node.id })}
          {row.pinned && !row.archived && <PinnedIndicator t={t} />}
        </span>
      )}
      {/* The strip's clicks stay in the strip: the trigger and every
          row.action entry act without also opening the row, so an entry's
          button needs no propagation handling of its own. */}
      {!row.blank && (
        <span className={css.rowActions} onClick={(e) => { e.stopPropagation() }}>
          {menu === undefined && renderFactorySlot('contextMenu.button', {
            target: { kind: 'session', value: { sessionId: node.id, displayTitle: row.title } },
            label: t('actions.session.aria', { name: title }),
            size: 'row',
          })}
          {menuNode}
          <span className={css.rowQuickActions}>
            {renderSlot('sidebar.workspaces.session.row.action', { sessionId: node.id, displayTitle: row.title })}
          </span>
        </span>
      )}
    </div>
  )
  return (
    <HoverCard
      anchor={ownRow}
      content={<SessionHoverContent
        node={node}
        cwd={row.cwd === undefined ? undefined : abbreviateHomePath(row.cwd, home)}
        now={now}
        renderSlot={renderSlot}
        t={t}
      />}
      openDelayMs={800}
      grouped
      disabled={menuOpen || drag?.active === true}
      copyText={row.blank || row.title === '' ? undefined : row.title}
      copyLabel={t('copy')}
      copiedLabel={t('hover.copied')}
    />
  )
}
