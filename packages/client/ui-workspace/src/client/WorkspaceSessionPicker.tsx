/**
 * Reusable Workspace-and-Session picker: the sidebar browser's Workspace
 * groups, folder rows, Session rows, watermark and selected-row treatment in
 * a single panel a caller can mount outside the sidebar.
 *
 * The caller chooses what a clicked Session means and which Session is
 * highlighted; Workspace rows keep the browser's expand/fold gesture.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconChevronsUpDownOutlineRegular,
  IconClockOutlineRegular,
  IconCloseFillRegular,
  IconProjectAddOutlineRegular,
  IconQueueOutlineRegular,
  IconSearchOutlineRegular,
  IconSlidersTwoOutlineRegular,
  Menu,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

import type { WorkspaceSessionPickerProps } from './contract/slots.ts'
import {
  deriveGroups,
  orderByRecency,
  UNGROUPED_KEY,
  type GroupNode,
  type SessionNode,
  type SessionOrderBy,
  type SessionRowState,
} from './tree.ts'
import { SessionPickerProjectRow, SessionPickerSessionRow } from './rows/Rows.tsx'
import css from './rows/WorkspaceBrowser.module.css'

/** Visible non-blank Session rows per expanded Workspace before the overflow control. */
const SESSION_WATERMARK_BASE = 5
/** Highest watermark that attention-bearing Sessions raise automatically. */
const SESSION_WATERMARK_AUTO_MAX = 50

/**
 * Trim one group to its visible rows.
 * @param sessions - complete group rows.
 * @param watermark - maximum ordinary rows to show.
 * @returns visible rows and how many stay hidden.
 */
function watermarkRows(
  sessions: readonly SessionNode[],
  watermark: number,
): { rows: readonly SessionNode[]; hiddenCount: number } {
  let count = 0
  const rows = sessions.filter((session) => {
    if (session.blank) return true
    count += 1
    return count <= watermark
  })
  return { rows, hiddenCount: sessions.length - rows.length }
}

/**
 * Smallest watermark that keeps attention-bearing Sessions and the chosen
 * Session visible, matching the sidebar browser's default watermark rules.
 * @param sessions - complete group rows.
 * @param selectedSessionId - highlighted Session, when it belongs to the group.
 * @returns the base watermark.
 */
function baseWatermark(
  sessions: readonly SessionNode[],
  selectedSessionId: SessionId | undefined,
): number {
  let index = 0
  let required = SESSION_WATERMARK_BASE
  for (const session of sessions) {
    if (session.blank) continue
    index += 1
    const attention = index <= SESSION_WATERMARK_AUTO_MAX && (
      session.running || session.runningSubagentCount > 0 || session.pendingInteraction !== undefined
      || session.completed
    )
    if (attention || session.id === selectedSessionId) required = Math.max(required, index)
  }
  return required
}

/**
 * Localized label of one group row.
 * @param group - derived group.
 * @param t - Workspace locale seat.
 * @returns the displayed Workspace name.
 */
function groupLabel(group: GroupNode, t: WorkspaceSessionPickerProps['t']): string {
  return group.workspaceId === undefined ? t('group.ungrouped') : group.label
}

/**
 * Localized title of one Session row.
 * @param node - derived Session node.
 * @param t - Workspace locale seat.
 * @returns the displayed Session title.
 */
function sessionTitle(node: SessionNode, t: WorkspaceSessionPickerProps['t']): string {
  return node.blank ? t('session.new') : node.title || t('session.untitled')
}

/**
 * Sort menu of the picker header: the browser's column icon with the two
 * Session order choices the picker honors.
 * @param props - current order, change callback and locale seat.
 * @returns the menu and its sliders trigger.
 */
function PickerOrderMenu({
  orderBy,
  onOrderPick,
  t,
}: {
  orderBy: SessionOrderBy
  onOrderPick: (mode: SessionOrderBy) => void
  t: WorkspaceSessionPickerProps['t']
}): ReactNode {
  const [open, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const select = useCallback((id: string): void => {
    if (id === 'manual' || id === 'updated') onOrderPick(id)
    setOpen(false)
  }, [onOrderPick])
  return (
    <Menu
      open={open}
      onClose={close}
      items={[
        { type: 'label', id: 'order-by', text: t('orderBy.label') },
        { id: 'manual', label: t('orderBy.manual'), icon: <IconChevronsUpDownOutlineRegular /> },
        { id: 'updated', label: t('orderBy.updated'), icon: <IconClockOutlineRegular /> },
      ]}
      selectedIds={[orderBy]}
      onSelect={select}
      align="end"
      dense
      portal
      anchor={(
        <Tooltip label={t('viewOptions.label')} side="bottom" delayMs={500} portal>
          <button
            type="button"
            className={css.iconButton}
            aria-label={t('viewOptions.label')}
            onClick={() => { setOpen(value => !value) }}
          >
            <IconSlidersTwoOutlineRegular />
          </button>
        </Tooltip>
      )}
    />
  )
}

/**
 * Render the reusable Workspace-and-Session picker.
 * @param props - occurrence input, injected add action, global hooks and locale.
 * @returns the picker panel.
 */
export function WorkspaceSessionPicker({
  selectedSessionId,
  onPickSession,
  addWorkspace,
  useSessions,
  useWorkspaces,
  useSessionStatus,
  t,
}: WorkspaceSessionPickerProps): ReactNode {
  const list = useSessions(state => state)
  const workspaceSnapshot = useWorkspaces(state => state)
  const statuses = useSessionStatus(state => state)
  const [searchExpanded, setSearchExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [orderBy, setOrderBy] = useState<SessionOrderBy>('updated')
  const [expansion, setExpansion] = useState<Readonly<Record<string, boolean>>>({})
  const [watermarks, setWatermarks] = useState<Readonly<Partial<Record<string, number>>>>({})
  const searchInput = useRef<HTMLInputElement>(null)

  const defaultWorkspaceName = t('workspace.defaultName')
  const workspaces = useMemo(
    () => workspaceSnapshot.items.map(workspace => ({
      ...workspace,
      title: workspaceDisplayTitle(workspace.title, defaultWorkspaceName),
    })),
    [workspaceSnapshot.items, defaultWorkspaceName],
  )
  const orderedWorkspaces = useMemo(() => workspaces.map(workspace => ({
    ...workspace,
    sessionIds: orderBy === 'updated'
      ? orderByRecency(workspace.sessionIds, list.byId)
      : [...workspace.sessionIds],
  })), [orderBy, workspaces, list.byId])
  const allGroupKeys = useMemo(
    () => [...orderedWorkspaces.map(workspace => workspace.workspaceId as string), UNGROUPED_KEY],
    [orderedWorkspaces],
  )
  const normalizedQuery = query.trim().toLowerCase()
  const expandedGroups = useMemo(
    () => normalizedQuery !== ''
      ? allGroupKeys
      : allGroupKeys.filter(key => expansion[key] ?? true),
    [allGroupKeys, expansion, normalizedQuery],
  )
  const rowState = useMemo<SessionRowState>(() => ({
    pinnedSessionIds: workspaceSnapshot.pinnedSessionIds,
    archivedSessionIds: workspaceSnapshot.archivedSessionIds,
    deletingSessionIds: workspaceSnapshot.deletingSessionIds,
    archivedFilter: 'default',
  }), [workspaceSnapshot.archivedSessionIds, workspaceSnapshot.deletingSessionIds, workspaceSnapshot.pinnedSessionIds])
  const groups = deriveGroups(
    list,
    orderedWorkspaces,
    rowState,
    statuses,
    {
      expandedGroups,
      ungroupedOrder: orderBy === 'updated' ? undefined : list.ids,
    },
    selectedSessionId ?? null,
  )
  const shownGroups = useMemo(() => {
    if (normalizedQuery === '') return groups
    return groups.flatMap((group) => {
      const projectMatch = groupLabel(group, t).toLowerCase().includes(normalizedQuery)
        || (group.cwd ?? '').toLowerCase().includes(normalizedQuery)
      const sessions = projectMatch
        ? group.sessions
        : group.sessions.filter(session => sessionTitle(session, t).toLowerCase().includes(normalizedQuery))
      return projectMatch || sessions.length > 0
        ? [{ ...group, expanded: true, sessions }]
        : []
    })
  }, [groups, normalizedQuery, t])

  useEffect(() => {
    if (searchExpanded) searchInput.current?.focus({ preventScroll: true })
  }, [searchExpanded])

  /** Fold or unfold one project's Session rows. */
  const toggleGroup = useCallback((group: GroupNode): void => {
    setExpansion(current => ({ ...current, [group.key]: !group.expanded }))
  }, [])

  /** Turn the overflow control between one more watermark step and showing all. */
  const toggleOverflow = useCallback((
    key: string,
    baseline: number,
    hiddenCount: number,
    expanded: boolean,
  ): void => {
    setWatermarks((current) => {
      if (expanded) {
        return Object.fromEntries(Object.entries(current).filter(([entry]) => entry !== key))
      }
      const watermark = Math.max(baseline, current[key] ?? baseline)
      return {
        ...current,
        [key]: hiddenCount <= SESSION_WATERMARK_BASE ? Number.POSITIVE_INFINITY : watermark + SESSION_WATERMARK_BASE,
      }
    })
  }, [])

  const now = Date.now()
  return (
    <div className={clsx(css.root, css.picker)}>
      <div className={css.sectionHeader} data-sidebar-workspace-header="">
        <span className={clsx(css.sectionLabel, css.wide, searchExpanded && css.sectionLabelHidden)}>
          {t('section.workspaces')}
        </span>
        <div className={clsx(css.searchSlot, searchExpanded && css.searchSlotExpanded)}>
          <div
            className={clsx(css.search, searchExpanded && css.searchExpanded)}
            onClick={() => { setSearchExpanded(true) }}
          >
            <Tooltip label={t('search')} side="bottom" delayMs={500} disabled={searchExpanded} portal>
              <button
                type="button"
                className={css.searchButton}
                aria-label={t('search.sessions.aria')}
                aria-expanded={searchExpanded}
                onClick={() => { setSearchExpanded(true) }}
              >
                <IconSearchOutlineRegular size={searchExpanded ? 11 : 14} />
              </button>
            </Tooltip>
            <input
              ref={searchInput}
              className={css.searchInput}
              type="text"
              placeholder={t('search.placeholder')}
              value={query}
              tabIndex={searchExpanded ? 0 : -1}
              onChange={(event) => { setQuery(event.currentTarget.value) }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                setQuery('')
                setSearchExpanded(false)
              }}
            />
            {searchExpanded && (
              <button
                type="button"
                className={css.clearButton}
                aria-label={t('search.clear')}
                onClick={(event) => {
                  event.stopPropagation()
                  setQuery('')
                  setSearchExpanded(false)
                }}
              >
                <IconCloseFillRegular />
              </button>
            )}
          </div>
        </div>
        <div className={clsx(css.headerActions, searchExpanded && css.headerActionsHidden)}>
          <PickerOrderMenu orderBy={orderBy} onOrderPick={setOrderBy} t={t} />
          {addWorkspace !== undefined && (
            <Tooltip label={t('workspace.add')} side="bottom" delayMs={500} portal>
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('workspace.add')}
                onClick={() => { void addWorkspace() }}
              >
                <IconProjectAddOutlineRegular size={16} />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      <div className={css.listArea} data-sidebar-list-area="">
        <div className={clsx(css.treeBody, css.wide)}>
          <div className={css.list} role="tree" aria-label={t('section.sessions')}>
            {shownGroups.length === 0 && (
              <div className={css.emptyState} data-row-key="empty">
                <IconQueueOutlineRegular size={24} />
                <div>{normalizedQuery === '' ? t('empty.none') : t('search.noMatches')}</div>
              </div>
            )}
            {shownGroups.map((group) => {
              const baseline = baseWatermark(group.sessions, selectedSessionId)
              const stored = watermarks[group.key]
              const watermark = Math.max(baseline, stored ?? baseline)
              const collapsed = watermarkRows(group.sessions, baseline)
              const visible = watermarkRows(group.sessions, watermark)
              const sessionsExpanded = visible.hiddenCount === 0
              const sessions = normalizedQuery === '' ? visible.rows : group.sessions
              return (
                <div
                  key={group.key}
                  style={{ '--dsh-workspace-indent': '0px' } as CSSProperties}
                  className={css.groupSection}
                >
                  <SessionPickerProjectRow
                    group={group}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- each row toggles its own group.
                    onToggle={() => { toggleGroup(group) }}
                    t={t}
                  />
                  {group.expanded && sessions.map(session => (
                    <SessionPickerSessionRow
                      key={session.id}
                      node={session}
                      selected={session.id === selectedSessionId}
                      now={now}
                      onPick={onPickSession}
                      t={t}
                    />
                  ))}
                  {normalizedQuery === '' && group.expanded && collapsed.hiddenCount > 0 && (
                    <button
                      type="button"
                      className={css.sessionOverflowButton}
                      data-row-key={`overflow:${group.key}`}
                      aria-expanded={sessionsExpanded}
                      onClick={() => {
                        toggleOverflow(group.key, baseline, visible.hiddenCount, sessionsExpanded)
                      }}
                    >
                      {sessionsExpanded
                        ? t('sessions.collapse')
                        : t('sessions.expand', { n: visible.hiddenCount })}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
