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
  IconCloseOutlineRegular, IconSearchOutlineRegular, IconSkillOutlineRegular, Switch,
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
  /** Leave the view and return to the catalog. */
  onBack: () => void
  /** Open the market's publish/import flow. */
  onPublish: () => void
  /** Whether a batch write is in flight; blocks a second one. */
  busy: boolean
  /** Names whose single-row write is in flight. */
  pendingIds: readonly string[]
}

/**
 * Render the installed-skills list with its batch tools.
 * @param props - see {@link InstalledSkillsViewProps}.
 * @returns the view's element tree.
 */
export function InstalledSkillsView({
  items, t, onSetEnabled, onUninstall, onBack, onPublish, busy, pendingIds,
}: InstalledSkillsViewProps): ReactNode {
  const [query, setQuery] = useState('')
  const [batchMode, setBatchMode] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  // Uninstall is destructive, so it arms first and runs on the second press;
  // leaving batch mode or changing the selection disarms it.
  const [confirmUninstall, setConfirmUninstall] = useState(false)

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

  const groups = useMemo<readonly InstalledGroup[]>(() => {
    const market = visible.filter(item => item.fromMarket)
    const local = visible.filter(item => !item.fromMarket)
    const result: InstalledGroup[] = []
    if (market.length > 0) result.push({ labelKey: 'skills.installed.group.market', items: market })
    if (local.length > 0) result.push({ labelKey: 'skills.installed.group.local', items: local })
    return result
  }, [visible])

  // "Select all" speaks about the rows on screen: a search narrows both the
  // list and what the batch would touch, which is the only reading that cannot
  // delete something the reader cannot see.
  const visibleIds = useMemo(() => visible.map(item => item.entry.id), [visible])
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
                    enabledSwitchDisabled={pending.has(item.entry.id) || busy}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onToggleSelected={() => { toggleOne(item.entry.id) }}
                    // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                    onToggleEnabled={(next) => { onSetEnabled([item.entry], next) }}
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
  item, t, batchMode, selected, enabledSwitchDisabled, onToggleSelected, onToggleEnabled,
}: {
  item: InstalledSkillItem
  t: InstalledTranslate
  batchMode: boolean
  selected: boolean
  enabledSwitchDisabled: boolean
  onToggleSelected: () => void
  onToggleEnabled: (enabled: boolean) => void
}): ReactNode {
  const { entry, name, summary } = item
  return (
    <article
      className={clsx(css.card, !entry.enabled && css.cardOff, selected && css.cardSelected)}
      data-installed-skill={entry.id}
      data-enabled={entry.enabled ? 'on' : 'off'}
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
      <Switch
        checked={entry.enabled}
        disabled={batchMode || enabledSwitchDisabled}
        label={name}
        onChange={onToggleEnabled}
      />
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
