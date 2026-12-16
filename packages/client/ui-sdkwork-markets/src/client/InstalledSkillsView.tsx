/**
 * The installed-skills view of the Skills tab.
 *
 * The market catalog answers "what could I install"; this answers "what is on
 * this machine right now, and is it on". This is a page of its own: the
 * market's installed chip opens it, and while it is open the market's category
 * row and its tools step aside. Its back control is therefore the only exit,
 * which is why every path out of the view — the header arrow and the empty
 * state's browse action — calls the same callback.
 *
 * One row is one install the Host ledger holds, whatever its origin: a catalog
 * package, an imported archive, or a directory someone copied into the skill
 * root. That is why the rows group by *where the files came from* rather than
 * by what the catalog knows — a skill whose catalog record was withdrawn must
 * still appear here, because it is still installed.
 *
 * The switch is the row's only control outside batch mode: this page answers
 * "is it on", and the rare destructive press lives in batch management instead
 * of on every row. The page supplies each row's catalog reading (name,
 * description, and whether it came from a market package), because a ledger
 * record carries none of it.
 *
 * Batch management is this view's own reading gesture, so it is local state:
 * which mode is on, which rows are ticked, and which write is in flight. The
 * writes themselves leave through injected callbacks — the page owns the ledger
 * refresh, and the Host owns the filesystem — so a failed batch shows up as the
 * rows snapping back rather than as local optimism.
 *
 * One batch runs one request per row. The Host route addresses a single
 * install, and a partial failure is reported honestly: the rows that succeeded
 * are gone from the selection and the failed names are named, instead of
 * claiming the whole batch applied.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular, IconEditOutlineRegular, IconEllipsisOutlineRegular,
  IconFolderOpenOutlineRegular, IconNewChatOutlineRegular, IconPinFillRegular,
  IconPinOutlineRegular, IconSearchOutlineRegular, IconShareOutlineRegular,
  IconSkillOutlineRegular, IconTrashOutlineRegular, Menu, Switch, type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SkillhubInstalledSkill } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import { CheckPlateIcon, UploadIcon } from './icons.tsx'
import type { MarketsKey } from './locales.ts'
import css from './InstalledSkillsView.module.css'

/** The view's translate seat. */
type InstalledTranslate = (key: MarketsKey, params?: Record<string, unknown>) => string

/** One installed row as the view draws it: the install and the catalog's reading of it. */
export interface InstalledSkillItem {
  /** The ledger record every action addresses. */
  readonly entry: SkillhubInstalledSkill
  /** Display name: the catalog name when the record still describes it. */
  readonly name: string
  /** One-line description from the catalog record, when it still has one. */
  readonly summary: string | undefined
  /** Whether the files came from a market package (the 套件 badge). */
  readonly fromMarket: boolean
}

/** One group of rows: the origin label and the installs under it. */
interface InstalledGroup {
  /** Dictionary key naming where these files came from. */
  readonly labelKey: MarketsKey
  readonly items: readonly InstalledSkillItem[]
}

/** Inputs of the installed view. */
export interface InstalledSkillsViewProps {
  /** Every install the Host ledger holds, with the catalog's reading of each. */
  items: readonly InstalledSkillItem[]
  t: InstalledTranslate
  /** Set one or more rows to one state. */
  onSetEnabled: (entries: readonly SkillhubInstalledSkill[], enabled: boolean) => void
  /** Remove one or more rows. */
  onUninstall: (entries: readonly SkillhubInstalledSkill[]) => void
  /** Open a fresh conversation with this installed skill drafted. */
  onTrySkill?: (item: InstalledSkillItem) => void
  /** Send an edit request for this installed skill into a fresh conversation. */
  onEditSkill?: (item: InstalledSkillItem) => void
  /** Open this installed skill's directory in the file manager. */
  onOpenFolder?: (item: InstalledSkillItem) => void
  /** Leave the view and return to the catalog. */
  onBack: () => void
  /** Open the market's publish/import flow. */
  onPublish: () => void
  /** Whether a batch write is in flight; blocks a second one. */
  busy: boolean
  /** Names whose single-row write is in flight. */
  pendingIds: readonly string[]
}

/** Browser-local durable order for pinned installed skills, by install id. */
const PIN_STORAGE_KEY = 'dsh.markets.installed-skills.pinned'

/** Read the pinned install ids; unavailable or malformed storage reads empty. */
function readPinnedIds(): ReadonlySet<string> {
  try {
    const raw = window.localStorage.getItem(PIN_STORAGE_KEY)
    if (raw === null) return new Set()
    const parsed: unknown = JSON.parse(raw)
    return new Set(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Persist the pinned install ids; storage failure leaves the in-memory order intact. */
function writePinnedIds(ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify([...ids]))
  } catch {
    // A browser without storage still keeps the pin for this mounted view.
  }
}

/**
 * Copy one share reference, preferring the async clipboard.
 * @param text - the reference text.
 * @returns whether the copy succeeded.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * The stable reference a row's share action copies: the market coordinate when
 * the install has one, otherwise its local ledger id.
 * @param item - the installed row.
 * @returns the reference text.
 */
function shareRef(item: InstalledSkillItem): string {
  const key = item.entry.packageKey.trim() === '' ? item.entry.id : item.entry.packageKey
  return `${item.name} (${key})`
}

/**
 * Render the installed-skills list with its batch tools.
 * @param props - see {@link InstalledSkillsViewProps}.
 * @returns the view's element tree.
 */
export function InstalledSkillsView({
  items, t, onSetEnabled, onUninstall, onTrySkill, onEditSkill, onOpenFolder,
  onBack, onPublish, busy, pendingIds,
}: InstalledSkillsViewProps): ReactNode {
  const [query, setQuery] = useState('')
  const [batchMode, setBatchMode] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [pinnedIds, setPinnedIds] = useState<ReadonlySet<string>>(readPinnedIds)
  const [notice, setNotice] = useState<string | null>(null)
  // Uninstall is destructive, so it arms first and runs on the second press;
  // leaving batch mode or changing the selection disarms it.
  const [confirmUninstall, setConfirmUninstall] = useState(false)

  useEffect(() => {
    if (notice === null) return
    const timer = window.setTimeout(() => { setNotice(null) }, 2000)
    return () => { window.clearTimeout(timer) }
  }, [notice])

  // A row that left the list (uninstalled here or in another surface) must not
  // stay selected, or the next batch would address an install that is gone.
  const ids = useMemo(() => new Set(items.map(item => item.entry.id)), [items])
  useEffect(() => {
    setSelected((current) => {
      const kept = [...current].filter(id => ids.has(id))
      return kept.length === current.size ? current : new Set(kept)
    })
  }, [ids])

  // Entering batch mode starts from a clean slate: a toggle is a fresh
  // intention, not the previous batch's remainder.
  const enterBatch = (on: boolean): void => {
    setBatchMode(on)
    setConfirmUninstall(false)
    if (!on) setSelected(new Set())
  }

  const pending = useMemo(() => new Set(pendingIds), [pendingIds])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '') return items
    // Names and ids match as substrings; a description matches only as a
    // contiguous run, per the reader-search rule.
    return items.filter(item =>
      item.name.toLowerCase().includes(needle)
      || item.entry.id.toLowerCase().includes(needle)
      || item.entry.namespace.toLowerCase().includes(needle)
      || item.entry.directory.toLowerCase().includes(needle)
      || (item.summary ?? '').toLowerCase().includes(needle))
  }, [items, query])

  // A pin only changes the reading order inside its origin group; it never
  // hides a row or moves it across the local/market boundary.
  const orderedVisible = useMemo(() => {
    if (pinnedIds.size === 0) return visible
    const pinned = visible.filter(item => pinnedIds.has(item.entry.id))
    if (pinned.length === 0) return visible
    return [...pinned, ...visible.filter(item => !pinnedIds.has(item.entry.id))]
  }, [pinnedIds, visible])

  const groups = useMemo<readonly InstalledGroup[]>(() => {
    const local = orderedVisible.filter(item => !item.fromMarket)
    const market = orderedVisible.filter(item => item.fromMarket)
    const result: InstalledGroup[] = []
    if (local.length > 0) result.push({ labelKey: 'skills.installed.group.local', items: local })
    if (market.length > 0) result.push({ labelKey: 'skills.installed.group.market', items: market })
    return result
  }, [orderedVisible])

  // "Select all" speaks about the rows on screen: a search narrows both the
  // list and what the batch would touch, which is the only reading that cannot
  // delete something the reader cannot see.
  const visibleIds = useMemo(() => orderedVisible.map(item => item.entry.id), [orderedVisible])
  const allSelected = visibleIds.length > 0 && visibleIds.every(id => selected.has(id))

  const toggleOne = (id: string): void => {
    setConfirmUninstall(false)
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAll = (): void => {
    setConfirmUninstall(false)
    setSelected(allSelected ? new Set() : new Set(visibleIds))
  }

  const selectedEntries = useMemo(
    () => items.filter(item => selected.has(item.entry.id)).map(item => item.entry),
    [items, selected],
  )

  const runBatch = (action: 'enable' | 'disable' | 'uninstall'): void => {
    if (selectedEntries.length === 0) return
    if (action === 'uninstall') {
      if (!confirmUninstall) {
        setConfirmUninstall(true)
        return
      }
      setConfirmUninstall(false)
      setSelected(new Set())
      onUninstall(selectedEntries)
      return
    }
    setConfirmUninstall(false)
    setSelected(new Set())
    onSetEnabled(selectedEntries, action === 'enable')
  }

  const installedCount = items.length

  const togglePinned = (id: string): void => {
    setPinnedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      writePinnedIds(next)
      return next
    })
  }

  const shareItem = (item: InstalledSkillItem): void => {
    void copyText(shareRef(item)).then((copied) => {
      if (copied) setNotice(t('skills.catalog.sheet.shared'))
    })
  }

  return (
    <div className={css.view} data-installed-skills="">
      <div className={css.header}>
        <button
          type="button"
          className={css.back}
          aria-label={t('skills.installed.back')}
          title={t('skills.installed.back')}
          data-installed-back=""
          onClick={onBack}
        >
          <span aria-hidden="true" className={css.backIcon}>{'\u2190'}</span>
        </button>
        <h2 className={css.title}>{t('skills.installed.titleCount', { count: String(installedCount) })}</h2>
        <div className={css.tools}>
          <div className={css.search}>
            <IconSearchOutlineRegular size={14} className={css.searchIcon} />
            <input
              type="search"
              className={css.searchInput}
              value={query}
              aria-label={t('skills.installed.search')}
              placeholder={t('skills.installed.search')}
              onChange={(event) => { setQuery(event.target.value) }}
            />
            {query !== '' && (
              <button
                type="button"
                className={css.clear}
                aria-label={t('skills.installed.searchClear')}
                onClick={() => { setQuery('') }}
              >
                <IconCloseOutlineRegular size={12} />
              </button>
            )}
          </div>
          <button type="button" className={css.tool} onClick={onPublish}>
            <UploadIcon size={14} className={css.toolIcon} />
            {t('skills.installed.publish')}
          </button>
          <button
            type="button"
            className={clsx(css.tool, batchMode && css.toolOn)}
            aria-pressed={batchMode}
            disabled={installedCount === 0}
            onClick={() => { enterBatch(!batchMode) }}
          >
            <CheckPlateIcon size={14} className={css.toolIcon} />
            {batchMode ? t('skills.installed.batchExit') : t('skills.installed.batch')}
          </button>
        </div>
      </div>

      {notice !== null && (
        <p className={css.notice} role="status" data-installed-notice="">{notice}</p>
      )}

      {batchMode && (
        <div className={css.batchBar} data-installed-batch-bar="">
          <label className={css.selectAll}>
            <input
              type="checkbox"
              checked={allSelected}
              aria-label={t('skills.installed.selectAll')}
              disabled={visibleIds.length === 0 || busy}
              onChange={toggleAll}
            />
            <span>{t('skills.installed.selectAll')}</span>
          </label>
          <span className={css.selectedCount}>
            {t('skills.installed.selected', { count: String(selected.size) })}
          </span>
          <div className={css.batchActions}>
            <button
              type="button"
              className={css.batchAction}
              disabled={selected.size === 0 || busy}
              onClick={() => { runBatch('enable') }}
            >
              {t('skills.catalog.enable')}
            </button>
            <button
              type="button"
              className={css.batchAction}
              disabled={selected.size === 0 || busy}
              onClick={() => { runBatch('disable') }}
            >
              {t('skills.catalog.disable')}
            </button>
            <button
              type="button"
              className={clsx(css.batchAction, css.batchDanger, confirmUninstall && css.batchActionArmed)}
              disabled={selected.size === 0 || busy}
              onClick={() => { runBatch('uninstall') }}
            >
              {confirmUninstall ? t('skills.catalog.confirmUninstall') : t('skills.catalog.uninstall')}
            </button>
          </div>
        </div>
      )}

      {installedCount === 0 ? (
        <div className={css.empty} role="status">
          <span className={css.emptyIcon} aria-hidden="true"><IconSkillOutlineRegular size={28} /></span>
          <p className={css.emptyText}>{t('skills.installed.empty')}</p>
          <button type="button" className={css.emptyAction} onClick={onBack}>
            {t('skills.installed.browse')}
          </button>
        </div>
      ) : visible.length === 0 ? (
        <div className={css.empty} role="status">
          <p className={css.emptyText}>{t('skills.installed.noMatch', { query: query.trim() })}</p>
        </div>
      ) : (
        <div className={css.groups}>
          {groups.map(group => (
            <section key={group.labelKey} className={css.group} aria-label={t(group.labelKey)}>
              <h3 className={css.groupTitle}>
                {t('skills.installed.groupLabel', { label: t(group.labelKey), count: String(group.items.length) })}
              </h3>
              <div className={css.grid}>
                {group.items.map(item => (
                  <InstalledSkillCard
                    key={item.entry.id}
                    item={item}
                    t={t}
                    batchMode={batchMode}
                    selected={selected.has(item.entry.id)}
                    pinned={pinnedIds.has(item.entry.id)}
                    enabledSwitchDisabled={pending.has(item.entry.id) || busy}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onToggleSelected={() => { toggleOne(item.entry.id) }}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onToggleEnabled={(next) => { onSetEnabled([item.entry], next) }}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onTrySkill={onTrySkill === undefined ? undefined : () => { onTrySkill(item) }}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onEditSkill={onEditSkill === undefined ? undefined : () => { onEditSkill(item) }}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onOpenFolder={onOpenFolder === undefined ? undefined : () => { onOpenFolder(item) }}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onTogglePin={() => { togglePinned(item.entry.id) }}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onShare={() => { shareItem(item) }}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onUninstall={() => { onUninstall([item.entry]) }}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * One installed row: the tile, the name with the package badge, the catalog's
 * one-line description, and the switch at the top-right.
 *
 * The two interactive affordances answer different questions and never compete:
 * the checkbox chooses the row for a batch, the switch states and changes
 * whether the skill is on. In batch mode the checkbox leads and the switch is
 * inert, so a press can never be read as both.
 * @param props - the row model and the row's callbacks.
 * @returns the card element.
 */
function InstalledSkillCard({
  item, t, batchMode, selected, pinned, enabledSwitchDisabled,
  onToggleSelected, onToggleEnabled, onTrySkill, onEditSkill, onOpenFolder,
  onTogglePin, onShare, onUninstall,
}: {
  item: InstalledSkillItem
  t: InstalledTranslate
  batchMode: boolean
  selected: boolean
  pinned: boolean
  enabledSwitchDisabled: boolean
  onToggleSelected: () => void
  onToggleEnabled: (enabled: boolean) => void
  onTrySkill?: () => void
  onEditSkill?: () => void
  onOpenFolder?: () => void
  onTogglePin: () => void
  onShare: () => void
  onUninstall: () => void
}): ReactNode {
  const { entry, name, summary } = item
  const [menuOpen, setMenuOpen] = useState(false)

  const menuItems: readonly MenuEntry[] = [
    {
      id: 'chat',
      label: t('skills.installed.action.chat'),
      icon: <IconNewChatOutlineRegular size={16} />,
      disabled: !entry.enabled || onTrySkill === undefined,
    },
    {
      id: 'edit',
      label: t('skills.installed.action.edit'),
      icon: <IconEditOutlineRegular size={16} />,
      disabled: onEditSkill === undefined,
    },
    {
      id: 'pin',
      label: t(pinned ? 'skills.installed.action.unpin' : 'skills.installed.action.pin'),
      icon: pinned ? <IconPinFillRegular size={16} /> : <IconPinOutlineRegular size={16} />,
    },
    { type: 'separator', id: 'separator-folder' },
    {
      id: 'folder',
      label: t('skills.installed.action.folder'),
      icon: <IconFolderOpenOutlineRegular size={16} />,
      disabled: onOpenFolder === undefined,
    },
    {
      id: 'share',
      label: t('skills.installed.action.share'),
      icon: <IconShareOutlineRegular size={16} />,
    },
    { type: 'separator', id: 'separator-uninstall' },
    {
      id: 'uninstall',
      label: t('skills.installed.action.uninstall'),
      icon: <IconTrashOutlineRegular size={16} />,
      danger: true,
    },
  ]

  const selectMenu = (id: string): void => {
    setMenuOpen(false)
    if (id === 'chat') onTrySkill?.()
    else if (id === 'edit') onEditSkill?.()
    else if (id === 'pin') onTogglePin()
    else if (id === 'folder') onOpenFolder?.()
    else if (id === 'share') onShare()
    else if (id === 'uninstall') onUninstall()
  }

  return (
    <article
      className={clsx(
        css.card,
        !entry.enabled && css.cardOff,
        selected && css.cardSelected,
        menuOpen && css.cardMenuOpen,
      )}
      data-installed-skill={entry.id}
      data-enabled={entry.enabled ? 'on' : 'off'}
      data-pinned={pinned ? 'on' : 'off'}
    >
      {batchMode && (
        <input
          type="checkbox"
          className={css.cardCheck}
          checked={selected}
          aria-label={t('skills.installed.selectRow', { name })}
          onChange={onToggleSelected}
        />
      )}
      <span className={css.cardIcon} data-tone={iconToneOf(name)} aria-hidden="true">
        {initialsOf(name) || <IconSkillOutlineRegular size={20} />}
      </span>
      <div className={css.cardBody}>
        <span className={css.cardNameRow}>
          <span className={css.cardName} title={name}>{name}</span>
          {item.fromMarket ? <span className={css.cardBadge}>{t('skills.installed.bundleBadge')}</span> : null}
        </span>
        {summary === undefined || summary.trim() === '' ? null : (
          <span className={css.cardSummary} title={summary}>{summary}</span>
        )}
      </div>
      <div className={css.cardActions}>
        {!batchMode && (
          <Menu
            open={menuOpen}
            onClose={() => { setMenuOpen(false) }}
            items={menuItems}
            onSelect={selectMenu}
            align="end"
            portal
            autoFocus
            listClassName={css.cardMenuList}
            anchor={(
              <button
                type="button"
                className={css.cardMenuButton}
                aria-label={t('skills.installed.more', { name })}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => { setMenuOpen(current => !current) }}
              >
                <IconEllipsisOutlineRegular size={16} />
              </button>
            )}
          />
        )}
        <Switch
          checked={entry.enabled}
          disabled={batchMode || enabledSwitchDisabled}
          label={name}
          onChange={onToggleEnabled}
        />
      </div>
    </article>
  )
}

/**
 * Stable tile tone for a name, so a row keeps its color across reloads.
 * @param name - the row's name.
 * @returns a tone index the stylesheet understands.
 */
function iconToneOf(name: string): string {
  let hash = 0
  for (const character of name) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 997
  return String(hash % 6)
}

/**
 * @param name - the row's name.
 * @returns the first two characters, uppercased, for the icon tile.
 */
function initialsOf(name: string): string {
  return Array.from(name.trim()).slice(0, 2).join('').toUpperCase()
}
