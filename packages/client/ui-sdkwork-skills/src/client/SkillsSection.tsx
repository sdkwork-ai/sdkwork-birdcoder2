/**
 * The Skills settings page: the skill manager.
 *
 * A section, not a dialog, because that is the shape the settings shell
 * already has: contributing one `settings.section` puts a row in the nav rail
 * and a page in the content column, and the shell keeps zero knowledge of what
 * a skill is.
 *
 * Reading order matches the work. The summary answers "how many are on" before
 * anything is scrolled; the group tabs divide the catalog into one readable
 * page at a time — the same code / media / document split the new-session tag
 * strip uses, everything else sorted by root class rather than pretending it
 * belongs to a scene, and installed market skills in a leading group of their
 * own. The row keeps the enable switch at the far right, where a column of
 * switches can be scanned without reading. Disclosure is page-local state:
 * which row is open is a reading gesture, not a fact the Host or the section
 * has any stake in.
 *
 * Two switches per row, and they answer different questions:
 *
 * - **Enabled** is a Host fact. Turning it off is real catalog suppression —
 *   the skill leaves the `/` menu and the model-facing catalog.
 * - **Suggested** is a strip fact. Turning it off only removes the pill from
 *   the new-session tag row; the skill stays fully invocable. Every row carries
 *   this switch, not just the ones a scene table happens to list, because a
 *   reader who wants a project skill one click away should not have to discover
 *   that the affordance is missing.
 *
 * Above the catalog sits the strip's own master switch. It answers "should the
 * suggestion strip exist at all", which is a different question from every row
 * below it: a reader who never wants suggestions should not have to turn the
 * pills off one by one, and a reader who only wants different pills should not
 * have to discover that the strip itself can disappear. The master switch does
 * not rewrite the per-skill lists, so turning it back on restores exactly the
 * row the user had.
 *
 * Every value here is catalog data or a projection of the durable preference —
 * the page never guesses. A write that the Host refuses shows up as the switch
 * returning to its stored position, because the switch renders `disabled` from
 * the scope snapshot rather than from a local copy of the click.
 */

import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconChevronDownOutlineRegular, IconCloseOutlineRegular, IconSearchOutlineRegular, IconSkillOutlineRegular, Input, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  InjectFace, PropsLocale, PropsRuntime, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the settings.section slot declaration this component is mounted from.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { createSkillsSectionStore, SKILL_MARKET_PROVIDER, type SkillCatalogRow } from './skills-store.ts'
import {
  SKILL_GROUP_LABELS, SKILL_GROUP_ORDER, SKILL_SCENES, skillRowSlot, type SkillGroupSlot,
} from './skill-scenes.ts'
import type { SkillsKey } from './locales.ts'
import css from './SkillsSection.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The skill manager's page copy and scene aliases. */
    sdkworkSkills: SkillsKey
  }
}

/** Registration-side business face: the two preference writes and a catalog reload. */
export interface SkillsSectionInjected {
  /**
   * Persist whether one skill is available at all.
   * @param name - the skill's catalog name.
   * @param enabled - whether the skill stays available.
   */
  setEnabled: (name: string, enabled: boolean) => void
  /**
   * Persist whether one skill is suggested in a new session.
   * @param name - the skill's catalog name.
   * @param shown - whether the skill appears in the tag strip.
   * @param sceneDefault - whether the staged scene's own table already places
   *   the name; the two strip fields answer opposite directions, so the writer
   *   needs to know which one it is undoing.
   */
  setSuggested: (name: string, shown: boolean, sceneDefault: boolean) => void
  /**
   * Persist whether the new-session tag strip renders at all.
   * @param show - whether the strip should render.
   */
  setShowSceneTags: (show: boolean) => void
  /** Refetch the catalog for the current session, or the composition-wide inventory when there is none. */
  reload: () => void
}

/** Full component props: section runtime share + store share + injected face + locale seat. */
export type SkillsSectionProps =
  PropsRuntime<'settings.section'>
  & PropsStore<ReturnType<typeof createSkillsSectionStore>>
  & InjectFace<SkillsSectionInjected>
  & PropsLocale<'sdkworkSkills'>

/** The locale seat's translate function. */
type SkillsTranslate = PropsLocale<'sdkworkSkills'>['t']

/**
 * The name a row reads as: the scenario alias when the built-in table knows the
 * skill, its own catalog name otherwise. The raw name is always shown too — it
 * is the token the user types, so hiding it would make the row unsearchable by
 * the thing the user actually remembers.
 * @param row - the catalog row.
 * @param t - the bound translate.
 * @returns the alias, or undefined when the table has no entry.
 */
function aliasOf(row: SkillCatalogRow, t: SkillsTranslate): string | undefined {
  // Scene aliases name the packaged skill with that catalog name; a market
  // skill that happens to collide is a different skill, so it reads as its own
  // name rather than borrowing the packaged one's alias.
  if (row.provider === SKILL_MARKET_PROVIDER) return undefined
  const scene = SKILL_SCENES[row.name]
  return scene === undefined ? undefined : t(scene.labelKey)
}

/**
 * Whether a scene table already places this name in the staged scene's strip.
 * The suggestion switch writes the opposite field depending on the answer, and
 * the strip only offers a pill for the staged scene, so the page reports the
 * table's own answer rather than the staged scene's.
 * @param name - the skill's catalog name.
 * @returns whether the name has a strip seat in the built-in table.
 */
function hasStripSeat(name: string): boolean {
  return SKILL_SCENES[name] !== undefined
}

/** One row's rendering inputs, gathered so the row stays a pure projection. */
interface SkillRowViewProps {
  row: SkillCatalogRow
  /** Whether the skill is suppressed. */
  disabled: boolean
  /** Whether the skill is kept out of the new-session tag strip. */
  tagHidden: boolean
  /** Whether the skill is explicitly added to the new-session tag strip. */
  tagPinned: boolean
  /** Whether either of this row's writes is in flight. */
  busy: boolean
  /** Whether the settings document accepts writes. */
  writable: boolean
  /** Whether the row is disclosed. */
  expanded: boolean
  onToggleExpanded: () => void
  onToggleEnabled: (enabled: boolean) => void
  onToggleSuggested: (shown: boolean) => void
  t: SkillsTranslate
}

/**
 * Render one catalog row: the disclosure affordance, the skill's identity, the
 * enable switch, and — while disclosed — the read-only facts and the suggestion
 * switch.
 * @param props - the row's inputs.
 * @returns the row element tree.
 */
function SkillRowView({
  row, disabled, tagHidden, tagPinned, busy, writable, expanded,
  onToggleExpanded, onToggleEnabled, onToggleSuggested, t,
}: SkillRowViewProps): ReactNode {
  const alias = aliasOf(row, t)
  const panelId = `sdkwork-skill-details-${row.name}`
  const seat = hasStripSeat(row.name)
  // Hidden wins over pinned, so a stale contradiction in the stored section
  // still renders as one honest answer instead of two switches disagreeing.
  const suggested = !tagHidden && (seat || tagPinned)
  return (
    <li className={clsx(css.row, disabled && css.rowDisabled)} data-skill={row.name}>
      <div className={css.rowMain}>
        <button
          type="button"
          className={css.rowButton}
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={expanded ? t('row.collapse') : t('row.expand')}
          onClick={onToggleExpanded}
        >
          <span className={css.rowIcon} aria-hidden="true">
            <IconSkillOutlineRegular size={16} />
          </span>
          <span className={css.rowCopy}>
            <span className={css.rowTitle}>
              {alias !== undefined && <span className={css.rowAlias}>{alias}</span>}
              <code className={css.rowName}>/{row.name}</code>
            </span>
            <span className={css.rowDescription}>{row.description}</span>
          </span>
          <IconChevronDownOutlineRegular
            size={14}
            className={clsx(css.chevron, expanded && css.chevronOpen)}
          />
        </button>
        <Switch
          checked={!disabled}
          disabled={!writable || busy}
          label={alias ?? row.name}
          onChange={onToggleEnabled}
        />
      </div>
      {expanded && (
        <div className={css.details} id={panelId}>
          <dl className={css.facts}>
            <dt className={css.factLabel}>{t('row.field.invoke')}</dt>
            <dd className={css.factValue}>
              {row.modelInvocable ? t('row.field.invoke.model') : t('row.field.invoke.user')}
            </dd>
            <dt className={css.factLabel}>{t('row.field.source')}</dt>
            <dd className={css.factValue}>{t(sourceKey(row))}</dd>
            <dt className={css.factLabel}>{t('row.field.provider')}</dt>
            <dd className={css.factValue}><code className={css.factCode}>{row.provider}</code></dd>
            {row.whenToUse !== undefined && (
              <>
                <dt className={css.factLabel}>{t('row.field.whenToUse')}</dt>
                <dd className={css.factValue}>{row.whenToUse}</dd>
              </>
            )}
            <dt className={css.factLabel}>{t('row.field.description')}</dt>
            <dd className={css.factValue}>{row.description}</dd>
          </dl>
          <div className={css.tagRow}>
            <div className={css.tagCopy}>
              <div className={css.tagTitle}>{t('row.tag.on')}</div>
              <p className={css.tagHint}>{seat ? t('row.tagHint') : t('row.tagHint.extra')}</p>
            </div>
            <Switch
              checked={suggested}
              disabled={!writable || busy}
              label={`${alias ?? row.name} · ${t('row.tag.on')}`}
              onChange={onToggleSuggested}
            />
          </div>
        </div>
      )}
    </li>
  )
}

/**
 * The locale key naming a row's root class.
 *
 * The market is named by provider rather than by the wire source: the SDKWork
 * SkillHub installer declares `source: 'skillhub'`, which the Host's closed wire
 * vocabulary honestly reports as `unknown`, so the provider is the one fact
 * that says where the skill came from.
 * @param row - the catalog row.
 * @returns the dictionary key.
 */
function sourceKey(row: SkillCatalogRow): SkillsKey {
  if (row.provider === SKILL_MARKET_PROVIDER) return 'row.source.market'
  switch (row.source) {
    case 'bundled':
      return 'row.source.bundled'
    case 'custom':
      return 'row.source.custom'
    case 'project':
      return 'row.source.project'
    case 'user':
      return 'row.source.user'
    case 'runtime':
      return 'row.source.runtime'
    default:
      return 'row.source.unknown'
  }
}

/** One rendered group: the slot and the rows under it. */
interface SkillGroupView {
  slot: SkillGroupSlot
  items: readonly SkillCatalogRow[]
}

/** Inputs of the group tab strip. */
interface GroupTabsProps {
  groups: readonly SkillGroupView[]
  active: SkillGroupSlot
  /** Id prefix shared with the panel the tabs control. */
  idBase: string
  onSelect: (slot: SkillGroupSlot) => void
  t: SkillsTranslate
}

/**
 * Render the group tabs above the catalog.
 *
 * One tab per non-empty group, so an empty bucket takes no seat and a catalog
 * that truly has a single group reads as a plain list instead of a one-item tab
 * strip. A search still narrows the strip to the groups it matches — including
 * down to a single tab — because the catalog itself has several groups and the
 * tab names the category the hit landed in. The tab strip is a WAI-ARIA
 * tablist: only the selected tab is a tab stop and Left/Right/Home/End move
 * both the selection and focus, matching the settings shell's own Plugins
 * pages.
 * @param props - the groups, the selected slot, and the selection callback.
 * @returns the tab list, without its panel.
 */
function GroupTabs({ groups, active, idBase, onSelect, t }: GroupTabsProps): ReactNode {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next: number
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % groups.length; break
      case 'ArrowLeft': next = (index - 1 + groups.length) % groups.length; break
      case 'Home': next = 0; break
      case 'End': next = groups.length - 1; break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    const nextGroup = groups.at(next)
    const nextTab = tabRefs.current.at(next)
    /* v8 ignore next -- the event comes from a mounted direct child and next is bounded by non-empty groups. */
    if (nextGroup === undefined || nextTab == null) return
    onSelect(nextGroup.slot)
    nextTab.focus()
  }

  return (
    <div className={css.tabs} role="tablist" aria-label={t('tabs.label')}>
      {groups.map((group, index) => {
        const selected = group.slot === active
        return (
          <button
            key={group.slot}
            ref={(element) => { tabRefs.current[index] = element }}
            id={`${idBase}-tab-${group.slot}`}
            type="button"
            role="tab"
            className={css.tab}
            aria-selected={selected}
            aria-controls={selected ? `${idBase}-panel-${group.slot}` : undefined}
            data-active={selected ? 'true' : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => { onSelect(group.slot) }}
            onKeyDown={(event) => { onKeyDown(event, index) }}
          >
            {t(SKILL_GROUP_LABELS[group.slot])}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Render the Skills section content column.
 * @param props - composed slot props (contract/slots.ts).
 * @returns the section element tree.
 */
export function SkillsSection({
  useStore, setEnabled, setSuggested, setShowSceneTags, reload, t,
}: SkillsSectionProps): ReactNode {
  const status = useStore(s => s.status)
  const rows = useStore(s => s.rows)
  const disabled = useStore(s => s.disabled)
  const hiddenTags = useStore(s => s.hiddenTags)
  const pinnedTags = useStore(s => s.pinnedTags)
  const showSceneTags = useStore(s => s.showSceneTags)
  const writable = useStore(s => s.writable)
  const pending = useStore(s => s.pending)
  const showSceneTagsPending = useStore(s => s.showSceneTagsPending)

  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  // Which group tab the reader picked. Rendering falls back to the first
  // non-empty group, so a catalog reload or a narrower search never leaves the
  // page pointing at a group that is not on screen.
  const [activeSlot, setActiveSlot] = useState<SkillGroupSlot | null>(null)

  const disabledNames = useMemo(() => new Set(disabled), [disabled])
  const hiddenNames = useMemo(() => new Set(hiddenTags), [hiddenTags])
  const pinnedNames = useMemo(() => new Set(pinnedTags), [pinnedTags])
  const busyNames = useMemo(() => new Set(pending), [pending])

  const matched = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '') return rows
    return rows.filter((row) => {
      const alias = aliasOf(row, t)
      return row.name.toLowerCase().includes(needle)
        || row.description.toLowerCase().includes(needle)
        || row.provider.toLowerCase().includes(needle)
        || (alias !== undefined && alias.toLowerCase().includes(needle))
    })
  }, [rows, query, t])

  const groups = useMemo<readonly SkillGroupView[]>(() => SKILL_GROUP_ORDER
    .map(entry => ({
      slot: entry.slot,
      items: matched.filter(row => skillRowSlot(row) === entry.slot),
    }))
    .filter(entry => entry.items.length > 0), [matched])

  const enabledCount = useMemo(
    () => rows.reduce((total, row) => (disabledNames.has(row.name) ? total : total + 1), 0),
    [rows, disabledNames],
  )

  const toggleExpanded = (name: string): void => {
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const setGroup = (items: readonly SkillCatalogRow[], enabled: boolean): void => {
    for (const row of items) {
      if (writable && !busyNames.has(row.name)) setEnabled(row.name, enabled)
    }
  }

  const tabsId = useId()
  // Whether the catalog itself spans several groups, independent of the search
  // filter: that is what decides between a tabbed page and a plain list. The
  // filtered groups still decide which tabs are on screen, so no empty tab is
  // ever painted.
  const catalogGroupCount = useMemo(
    () => new Set(rows.map(row => skillRowSlot(row))).size,
    [rows],
  )
  const tabbed = catalogGroupCount > 1 && groups.length > 0
  const activeGroup = groups.find(group => group.slot === activeSlot) ?? groups.at(0)
  const activeIsTabbed = tabbed && activeGroup !== undefined

  return (
    <div className={css.section}>
      <h2 className={css.heading}>{t('title')}</h2>
      <p className={css.intro}>{t('intro')}</p>

      <div className={css.stripCard}>
        <div className={css.stripCopy}>
          <div className={css.stripTitle}>{t('strip.title')}</div>
          <p className={css.stripHint}>{t('strip.hint')}</p>
        </div>
        <Switch
          checked={showSceneTags}
          disabled={!writable || showSceneTagsPending}
          label={t('strip.switch')}
          onChange={(next) => { setShowSceneTags(next) }}
        />
      </div>

      <div className={css.toolbar}>
        <Input
          className={css.search}
          type="search"
          value={query}
          icon={<IconSearchOutlineRegular size={14} />}
          aria-label={t('search.label')}
          placeholder={t('search.placeholder')}
          onChange={(event) => { setQuery(event.target.value) }}
        />
        {query !== '' && (
          <button
            type="button"
            className={css.clear}
            aria-label={t('search.clear')}
            onClick={() => { setQuery('') }}
          >
            <IconCloseOutlineRegular size={12} />
          </button>
        )}
        <button
          type="button"
          className={css.reload}
          disabled={status === 'loading'}
          onClick={reload}
        >
          {t('reload')}
        </button>
        <div className={css.summary}>
          <span className={css.summaryLabel}>{t('summary.label')}</span>
          <strong className={css.summaryValue}>{enabledCount}</strong>
          <span className={css.summaryTotal}>{t('summary.total')} {rows.length} {t('summary.unit')}</span>
        </div>
      </div>

      {status === 'global' && <p className={css.notice}>{t('state.global')}</p>}
      {status === 'ready' && !writable && <p className={css.notice}>{t('state.readOnly')}</p>}

      {status === 'idle' && <p className={css.state}>{t('state.idle')}</p>}
      {status === 'loading' && rows.length === 0 && <p className={css.state}>{t('state.loading')}</p>}
      {status === 'error' && (
        <div className={css.state} role="alert">
          <p className={css.stateText}>{t('state.error')}</p>
          <button type="button" className={css.retry} onClick={reload}>{t('state.retry')}</button>
        </div>
      )}
      {status === 'global' && rows.length === 0 && <p className={css.state}>{t('state.empty')}</p>}
      {status === 'ready' && rows.length === 0 && <p className={css.state}>{t('state.empty')}</p>}
      {status !== 'loading' && rows.length > 0 && matched.length === 0 && (
        <p className={css.state}>{t('state.noMatch')}</p>
      )}

      {tabbed && activeGroup !== undefined && (
        <GroupTabs
          groups={groups}
          active={activeGroup.slot}
          idBase={tabsId}
          onSelect={setActiveSlot}
          t={t}
        />
      )}

      {activeGroup !== undefined && (
        <div
          className={css.panel}
          role={activeIsTabbed ? 'tabpanel' : undefined}
          id={activeIsTabbed ? `${tabsId}-panel-${activeGroup.slot}` : undefined}
          aria-labelledby={activeIsTabbed ? `${tabsId}-tab-${activeGroup.slot}` : undefined}
        >
          <div className={css.panelHeader}>
            <span className={css.panelCount}>{activeGroup.items.length} {t('group.count')}</span>
            <div className={css.groupActions}>
              <button
                type="button"
                className={css.groupAction}
                disabled={!writable}
                onClick={() => { setGroup(activeGroup.items, true) }}
              >
                {t('group.enableAll')}
              </button>
              <button
                type="button"
                className={css.groupAction}
                disabled={!writable}
                onClick={() => { setGroup(activeGroup.items, false) }}
              >
                {t('group.disableAll')}
              </button>
            </div>
          </div>
          <ul className={css.list}>
            {activeGroup.items.map(row => (
              <SkillRowView
                key={row.name}
                row={row}
                disabled={disabledNames.has(row.name)}
                tagHidden={hiddenNames.has(row.name)}
                tagPinned={pinnedNames.has(row.name)}
                busy={busyNames.has(row.name)}
                writable={writable}
                expanded={expanded.has(row.name)}
                onToggleExpanded={() => { toggleExpanded(row.name) }}
                onToggleEnabled={(next) => { setEnabled(row.name, next) }}
                onToggleSuggested={(next) => { setSuggested(row.name, next, hasStripSeat(row.name)) }}
                t={t}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
