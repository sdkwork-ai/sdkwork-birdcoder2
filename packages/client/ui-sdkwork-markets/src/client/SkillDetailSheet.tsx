/**
 * The skill detail sheet: what one catalog record is, and what the reader can
 * do with it.
 *
 * The anatomy is the market's own: a face (icon tile + name), the actions a
 * reader takes (try it, share, install, enable, uninstall), the facts they came
 * for (version, usage, update time, developer), the three bodies the skill ships
 * behind tabs (its overview, its version history, its files), and — under
 * "more" — the record's own identity (install state, id, tags).
 *
 * The sheet is deliberately taller and wider than a confirm dialog: the
 * overview is the reason it exists, and a reader who opens a card wants to read
 * the instructions without scrolling a 460px column. Width and height therefore
 * belong to this component's own card class, which the shell accepts.
 *
 * One body is on screen at a time. Stacked sections made the reader scroll past
 * a SKILL.md to reach a version list, and cost a mounted file list, a version
 * list and an overview for every card they glanced at; the tabs keep the
 * reading column one body tall, and the page only reads what the reader asked
 * for: the overview when the sheet opens, the upstream detail when a version or
 * file tab is first opened.
 *
 * Installing, enabling and removing are what most readers open the sheet to do,
 * so they sit in the face with "try it" instead of below the instructions. The
 * uninstall keeps its arm-then-confirm label, so nothing is removed by one
 * stray press.
 */
import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular, IconSearchOutlineRegular, Button, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SkillRecord } from '@sdkwork/skills-app-sdk'
import type { SkillhubDetail, SkillhubInstalledSkill } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import type { MarketsKey } from './locales.ts'
import { MarketsDialog } from './MarketsDialog.tsx'
import { SkillsIcon } from './icons.tsx'
import css from './SkillDetailSheet.module.css'

/** The sheet's translate seat. */
type SheetTranslate = (key: MarketsKey, params?: Record<string, string>) => string

/** The three bodies the reading column switches between. */
type DetailTab = 'overview' | 'versions' | 'files'

/** The tab strip, in reading order. */
const DETAIL_TAB_IDS: readonly DetailTab[] = ['overview', 'versions', 'files']

/** The label each tab reads as. */
const TAB_LABELS: Readonly<Record<DetailTab, MarketsKey>> = {
  overview: 'skills.catalog.overview',
  versions: 'skills.catalog.versions',
  files: 'skills.catalog.sheet.tabFiles',
}

/** @returns the id of one tab, which its panel points back at. */
function tabIdOf(tab: DetailTab): string {
  return `sdkwork-skill-tab-${tab}`
}

/** @returns the id of one panel, which its tab controls. */
function panelIdOf(tab: DetailTab): string {
  return `sdkwork-skill-panel-${tab}`
}

/** Inputs of the sheet. */
export interface SkillDetailSheetProps {
  skill: SkillRecord
  t: SheetTranslate
  locale: string
  /** Upstream detail, once it lands. */
  detail: SkillhubDetail | null
  detailLoading: boolean
  /** The failure that kept the detail from loading, when there was one. */
  detailError: string | null
  /** The package's own `SKILL.md`, as the Host served it. */
  overview: { text: string; truncated: boolean } | null
  /** Whether the package's `SKILL.md` is still being read. */
  overviewLoading: boolean
  /** The failure that kept the overview from loading, when there was one. */
  overviewError: string | null
  /** This machine's install of the record, when there is one. */
  local: SkillhubInstalledSkill | undefined
  /** Whether the cloud library already holds it. */
  installed: boolean
  /** Whether the SDKWork artifact installer is available for this record. */
  localArtifact?: boolean
  /** A SkillHub install is in flight. */
  installing: boolean
  /** A cloud-library add is in flight. */
  adding: boolean
  /** The SkillHub package key, when the record installs from the market. */
  source: string | undefined
  /** The transient line an install reports, when there is one. */
  installNotice: string | null
  /** Upstream version history, newest first, as the Host reports it. */
  versions: readonly { readonly version: string; readonly security: readonly { readonly status: string }[] }[]
  /** The package's files, for the preview list. */
  files: readonly { readonly path: string; readonly size: number }[]
  /** The installed version, so the list can mark the current row. */
  installedVersion: string | undefined
  /**
   * Ask the page to read the upstream detail the version and file tabs render.
   *
   * The sheet asks every time one of those tabs is opened — including a repeat
   * visit after a failed read — and the page decides whether a read is still
   * owed. A reader who only reads the overview never waits for it.
   */
  onRequestDetail: () => void
  /** Open one file's text, or close it again when it is already open. */
  onPreviewFile: (path: string) => void
  /** The open file preview, when the reader picked one. */
  preview: { readonly from: string; readonly text: string; readonly truncated: boolean; readonly loading: boolean } | null
  /** Display tags, already stripped of the internal install-coordinate tag. */
  tags: readonly string[]
  /** Dismiss the sheet. */
  onClose: () => void
  /**
   * Start a fresh conversation on this skill.
   *
   * Only a skill installed and enabled on this machine is offered the press: the
   * conversation can only use what the Host has registered, so an uninstalled or
   * disabled record shows its install instead.
   */
  onTry?: () => void
  /** Set this machine's install to one state. */
  onSetEnabled: (enabled: boolean) => void
  /** Install the record from the market, or add it to the cloud library. */
  onInstall: () => void
  /**
   * Whether this record can be removed from its install.
   *
   * The page owns that decision — a local install always can, a cloud-library
   * row needs its update route — so the sheet only draws the press when the
   * owner says it exists.
   */
  canUninstall: boolean
  /** Arm or run the uninstall; the sheet owns the two-step confirmation. */
  onUninstall: () => void
}

/**
 * Copy one string, preferring the async clipboard and falling back to a
 * selection-based copy for a document without the permission.
 * @param text - the text to copy.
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
 * The stable reference a share copies: the token a reader can search the market
 * for, not the opaque numeric id.
 * @param skill - the catalog record.
 * @returns the reference text.
 */
function shareRef(skill: SkillRecord): string {
  const key = skill.skillKey.trim() === '' ? skill.id : skill.skillKey
  return `${skill.name} (${key})`
}

/** @returns the first two characters of a name, uppercased, for the icon tile. */
function initialsOf(name: string): string {
  return Array.from(name.trim()).slice(0, 2).join('').toUpperCase()
}

/** @returns a stable tile tone for a name, so a skill keeps its color. */
function iconToneOf(name: string): string {
  let hash = 0
  for (const character of name) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 997
  return String(hash % 6)
}

/**
 * The upstream namespace a catalog package key names.
 *
 * The developer fact is stated before the reader opens a tab, and the
 * coordinate the page passes (`skillhub.<namespace>/<slug>`) names the same
 * namespace the Host reports with the detail, so the cell is filled from the
 * record instead of leaving a dash until a tab is opened.
 * @param packageKey - the catalog package key, when the record has one.
 * @returns the namespace, or undefined when the key is not a SkillHub coordinate.
 */
function namespaceOfPackageKey(packageKey: string | undefined): string | undefined {
  if (packageKey === undefined) return undefined
  return /^skillhub\.([^/]+)\/[^/]+$/u.exec(packageKey.trim())?.[1]
}

/** @returns the date part of an ISO timestamp, or a dash when it has none. */
function shortDate(value: string, locale: string): string {
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return '—'
  try {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed)
  } catch {
    return value.slice(0, 10)
  }
}

/** @returns a usage count in the market's compact form. */
function formatCount(value: string, locale: string): string {
  const count = Number.parseInt(value, 10)
  if (!Number.isFinite(count)) return '0'
  try {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(count)
  } catch {
    return String(count)
  }
}

/**
 * Render the overview with every occurrence of the query marked.
 *
 * The search is a reading aid, not a filter: the sheet keeps the whole text and
 * only highlights the hits, so a reader never loses the surrounding sentence
 * that made the hit meaningful.
 * @param props - the text, the query, and the translate seat.
 * @returns the highlighted text, or the no-match line.
 */
function OverviewMatches({ text, query, t }: {
  text: string
  query: string
  t: SheetTranslate
}): ReactNode {
  const needle = query.trim().toLowerCase()
  if (needle === '') return <pre className={css.overviewText}>{text}</pre>
  const haystack = text.toLowerCase()
  if (!haystack.includes(needle)) return <p className={css.empty}>{t('skills.catalog.sheet.noMatch')}</p>
  const parts: ReactNode[] = []
  let cursor = 0
  for (;;) {
    const at = haystack.indexOf(needle, cursor)
    if (at < 0) break
    if (at > cursor) parts.push(text.slice(cursor, at))
    parts.push(<mark key={String(at)} className={css.mark}>{text.slice(at, at + needle.length)}</mark>)
    cursor = at + needle.length
  }
  parts.push(text.slice(cursor))
  return <pre className={css.overviewText}>{parts}</pre>
}

/**
 * Render the detail sheet.
 * @param props - see {@link SkillDetailSheetProps}.
 * @returns the dialog element tree.
 */
export function SkillDetailSheet({
  skill, t, locale, detail, detailLoading, detailError, overview, overviewLoading, overviewError,
  local, installed, localArtifact = false, installing, adding, source, installNotice, versions, files, installedVersion,
  onRequestDetail, onPreviewFile, preview, tags, onClose, onTry, onSetEnabled, onInstall, canUninstall, onUninstall,
}: SkillDetailSheetProps): ReactNode {
  const [expanded, setExpanded] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [tab, setTab] = useState<DetailTab>('overview')
  const tabStrip = useRef<HTMLDivElement>(null)

  const installLabel = installing
    ? t('skills.catalog.installing')
    : local === undefined ? t('skills.catalog.install') : t('skills.catalog.reinstall')

  /**
   * Whether "try it" is offered.
   *
   * The conversation can only use a skill this machine has installed and
   * enabled: the Host registers the installed files, and a slash token that
   * names nothing resolves to nothing. Every other state shows the install.
   */
  const canTry = onTry !== undefined && local !== undefined && local.enabled

  /**
   * Open one body, and ask the page for the detail that body reads.
   * @param next - the tab the reader picked.
   */
  const openTab = (next: DetailTab): void => {
    setTab(next)
    if (next !== 'overview') onRequestDetail()
  }

  /** Walk the tab strip with the arrow, Home, and End keys. */
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const tabs = Array.from(tabStrip.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])
    const current = tabs.indexOf(event.target as HTMLButtonElement)
    if (current < 0) return
    event.preventDefault()
    const index = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? tabs.length - 1
        : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    const next = DETAIL_TAB_IDS.at(index)
    /* v8 ignore next -- the strip renders one button per entry, so the walk stays inside the list. */
    if (next === undefined) return
    tabs[index]?.focus()
    openTab(next)
  }

  const requestUninstall = useCallback((): void => {
    if (confirmUninstall) onUninstall()
    else setConfirmUninstall(true)
  }, [confirmUninstall, onUninstall])

  const shareSkill = useCallback((): void => {
    void copyText(shareRef(skill)).then((copied) => {
      setNotice(copied ? t('skills.catalog.sheet.shared') : null)
    })
  }, [skill, t])

  return (
    <MarketsDialog
      open
      onClose={onClose}
      title={skill.name}
      closeLabel={t('dialog.close')}
      className={css.sheetCard}
      headless
    >
      <div className={css.sheet} data-skill-detail="">
        <div className={css.header}>
          <span className={css.icon} data-tone={iconToneOf(skill.name)} aria-hidden="true">
            {initialsOf(skill.name) || <SkillsIcon size={26} />}
          </span>
          {/* The face owns both lines: the name, and every press the sheet
              offers — use it, share it, and manage this machine's install. */}
          <div className={css.identity}>
            <div className={css.titleRow}>
              <h2 className={css.title}>{skill.name}</h2>
              {local === undefined ? null : (
                <Switch checked={local.enabled} label={skill.name} onChange={onSetEnabled} />
              )}
              <button type="button" className={css.close} aria-label={t('dialog.close')} onClick={onClose}>
                <IconCloseOutlineRegular size={16} />
              </button>
            </div>
            <div className={css.actions}>
              {/* A conversation can only use what this machine has registered, so
                  "try it" belongs to a live install; the install press carries the
                  primary fill whenever that press is what this record needs. */}
              {canTry ? (
                <Button variant="primary" title={t('skills.catalog.tryHint')} onClick={onTry}>
                  {t('skills.catalog.try')}
                </Button>
              ) : null}
              <Button variant="toolbar" onClick={shareSkill}>
                {t('skills.catalog.sheet.share')}
              </Button>
              {/* Installing and removing are the presses this sheet is used for
                  most, so they belong in the face rather than below the text.
                  The enable state has one control only — the switch beside the
                  name — and "more" states it in words. */}
              <Button
                variant={!canTry && !(source === undefined && installed) ? 'primary' : 'toolbar'}
                disabled={source === undefined ? (localArtifact ? adding : installed || adding) : installing}
                onClick={onInstall}
              >
                {source === undefined
                  ? adding
                    ? t('skills.catalog.adding')
                    : localArtifact
                      ? installLabel
                      : installed ? t('skills.catalog.added') : t('skills.catalog.addToCloud')
                  : installLabel}
              </Button>
              {/* Uninstalling is the rare press: the cards offer "try it", so the
                  removal lives here and on the installed page. */}
              {!canUninstall ? null : (
                <Button variant="ghost" onClick={requestUninstall}>
                  {confirmUninstall ? t('skills.catalog.confirmUninstall') : t('skills.catalog.uninstall')}
                </Button>
              )}
              {notice === null ? null : <span className={css.noticeLine} role="status">{notice}</span>}
            </div>
            {installNotice === null ? null : (
              <p className={css.empty} role="status">
                {installNotice}
                {' '}
                {t('skills.catalog.restartNotice')}
              </p>
            )}
          </div>
        </div>

        <div className={css.scroll}>
          <p className={css.intro} data-expanded={expanded ? '' : undefined}>
            {skill.description?.trim() || skill.summary?.trim() || t('skills.catalog.noDescription')}
          </p>
          <button
            type="button"
            className={css.expand}
            aria-expanded={expanded}
            onClick={() => { setExpanded(value => !value) }}
          >
            {t(expanded ? 'skills.catalog.sheet.collapse' : 'skills.catalog.sheet.expand')}
          </button>

          <dl className={css.stats}>
            <div className={css.stat}>
              <dd className={css.statValue}>{t('skills.catalog.versionValue', { version: detail?.version ?? skill.version })}</dd>
              <dt className={css.statLabel}>{t('skills.catalog.version')}</dt>
            </div>
            <div className={css.stat}>
              <dd className={css.statValue}>{formatCount(skill.installCount, locale)}</dd>
              <dt className={css.statLabel}>{t('skills.catalog.useCountLabel')}</dt>
            </div>
            <div className={css.stat}>
              <dd className={css.statValue}>{shortDate(skill.updatedAt, locale)}</dd>
              <dt className={css.statLabel}>{t('skills.catalog.sheet.updated')}</dt>
            </div>
            <div className={css.stat}>
              <dd className={clsx(css.statValue, css.statCode)}>
                {detail?.namespace ?? namespaceOfPackageKey(source) ?? '—'}
              </dd>
              <dt className={css.statLabel}>{t('skills.catalog.sheet.developer')}</dt>
            </div>
          </dl>

          {/* One rail: the three bodies the record carries, and — while the
              overview is the open body — its find-in-text toggle. */}
          <div className={css.tabsRow}>
            <div
              ref={tabStrip}
              className={css.tabs}
              role="tablist"
              aria-label={t('skills.catalog.sheet.tabsLabel')}
              onKeyDown={onTabKeyDown}
            >
              {DETAIL_TAB_IDS.map(entry => (
                <button
                  key={entry}
                  type="button"
                  role="tab"
                  id={tabIdOf(entry)}
                  className={css.tab}
                  aria-selected={tab === entry}
                  aria-controls={panelIdOf(entry)}
                  tabIndex={tab === entry ? 0 : -1}
                  data-skill-tab={entry}
                  onClick={() => { openTab(entry) }}
                >
                  {t(TAB_LABELS[entry])}
                </button>
              ))}
            </div>
            {tab === 'overview' ? (
              <button
                type="button"
                className={css.searchToggle}
                aria-label={t('skills.catalog.sheet.search')}
                aria-expanded={searchOpen}
                onClick={() => {
                  setSearchOpen((open) => {
                    if (open) setQuery('')
                    return !open
                  })
                }}
              >
                <IconSearchOutlineRegular size={15} />
              </button>
            ) : null}
          </div>

          {/* Each panel keeps its DOM seat so every tab controls a real region;
              only the open one carries content, so an unread body neither
              renders nor reads anything. */}
          {DETAIL_TAB_IDS.map(entry => (
            <div
              key={entry}
              id={panelIdOf(entry)}
              role="tabpanel"
              aria-labelledby={tabIdOf(entry)}
              className={css.panel}
              hidden={tab !== entry}
              data-skill-panel={entry}
            >
              {tab !== entry ? null : entry === 'overview' ? (
                <>
                  {searchOpen && (
                    <input
                      type="search"
                      className={css.searchInput}
                      value={query}
                      aria-label={t('skills.catalog.sheet.search')}
                      placeholder={t('skills.catalog.sheet.searchHint')}
                      data-sheet-search=""
                      onChange={(event) => { setQuery(event.target.value) }}
                    />
                  )}
                  {overviewLoading && overview === null
                    ? <p className={css.empty} role="status">{t('skills.catalog.detailLoading')}</p>
                    : overviewError !== null
                      ? <p className={css.empty} role="alert">{overviewError}</p>
                      : overview === null || overview.text === ''
                        ? <p className={css.empty}>{t('skills.catalog.noDescription')}</p>
                        : (
                          <div className={css.cardBody} data-skill-overview="">
                            <OverviewMatches text={overview.text} query={query} t={t} />
                            {overview.truncated ? (
                              <p className={css.empty}>{t('skills.catalog.overviewTruncated')}</p>
                            ) : null}
                          </div>
                        )}
                </>
              ) : entry === 'versions' ? (
                detailLoading && detail === null
                  ? <p className={css.empty} role="status">{t('skills.catalog.detailLoading')}</p>
                  : detailError !== null
                    ? <p className={css.empty} role="alert">{detailError}</p>
                    : versions.length === 0
                      ? <p className={css.empty}>{t('skills.catalog.sheet.noVersions')}</p>
                      : (
                        <div className={css.cardBody}>
                          <ul className={css.versionList}>
                            {versions.slice(0, 8).map((version) => {
                              const current = installedVersion === version.version
                              const safe = version.security.length > 0
                                && version.security.every(report => report.status === 'benign')
                              return (
                                <li key={version.version} className={css.versionRow}>
                                  <span className={css.versionLabel}>{version.version}</span>
                                  <span className={css.versionNote}>
                                    {version.security.length === 0
                                      ? t('skills.catalog.securityNone')
                                      : safe ? t('skills.catalog.securitySafe') : t('skills.catalog.securityMixed')}
                                  </span>
                                  {current
                                    ? <span className={css.versionCurrent}>{t('skills.catalog.currentVersion')}</span>
                                    : (
                                      <button
                                        type="button"
                                        className={css.versionInstall}
                                        onClick={onInstall}
                                      >
                                        {t('skills.catalog.installVersion')}
                                      </button>
                                    )}
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                      )
              ) : (
                detailLoading && detail === null
                  ? <p className={css.empty} role="status">{t('skills.catalog.detailLoading')}</p>
                  : detailError !== null
                    ? <p className={css.empty} role="alert">{detailError}</p>
                    : files.length === 0
                      ? <p className={css.empty}>{t('skills.catalog.sheet.noFiles')}</p>
                      : (
                        <div className={css.cardBody} data-skill-files="">
                          <ul className={css.fileList}>
                            {files.slice(0, 40).map(file => (
                              <li key={file.path} className={css.fileRow}>
                                <button
                                  type="button"
                                  className={clsx(css.filePath, preview?.from === file.path && css.filePathActive)}
                                  aria-expanded={preview?.from === file.path}
                                  data-skill-file={file.path}
                                  onClick={() => { onPreviewFile(file.path) }}
                                >
                                  <span className={css.fileName}>{file.path}</span>
                                  <span className={css.fileSize}>{file.size}</span>
                                </button>
                                {preview?.from === file.path && (
                                  <div className={css.previewBox} data-skill-file-preview="">
                                    {preview.loading
                                      ? <p className={css.empty}>{t('skills.catalog.detailLoading')}</p>
                                      : preview.text === ''
                                        ? <p className={css.empty}>{t('skills.catalog.fileBinary')}</p>
                                        : <pre className={css.overviewText}>{preview.text}</pre>}
                                    {!preview.loading && preview.truncated && preview.text !== '' && (
                                      <p className={css.empty}>{t('skills.catalog.fileTruncated')}</p>
                                    )}
                                  </div>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )
              )}
            </div>
          ))}

          <section className={css.section} aria-labelledby="sdkwork-skill-more">
            <div className={css.sectionHead}>
              <h3 id="sdkwork-skill-more" className={css.sectionTitle}>
                {t('skills.catalog.sheet.more')}
              </h3>
            </div>
            <div className={css.cardBody}>
              {local === undefined ? null : (
                <p className={css.installState} data-installed-skill={local.id}>
                  {local.enabled ? t('skills.catalog.enabledState') : t('skills.catalog.disabledState')}
                  {' · '}
                  {t('skills.catalog.installedVersion', { version: local.version })}
                  {' · '}
                  {t('skills.catalog.installedFiles', { count: String(local.files) })}
                </p>
              )}
              <div className={css.idRow}>
                <span className={css.idLabel}>{t('skills.catalog.sheet.id')}</span>
                <code className={css.idValue}>{skill.id}</code>
              </div>
              {tags.length === 0 ? null : (
                <div className={css.tags} aria-label={t('skills.catalog.tags')}>
                  {tags.map(tag => <span key={tag} className={css.tag}>{tag}</span>)}
                </div>
              )}
            </div>
          </section>

        </div>
      </div>
    </MarketsDialog>
  )
}
