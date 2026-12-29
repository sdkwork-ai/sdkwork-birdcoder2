import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import clsx from 'clsx'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { expertDivisionLabels, type MarketsKey } from './locales.ts'
import { ArrowLeftIcon, ExpertsIcon, SearchIcon, TeamsIcon } from './icons.tsx'
import { isAuthRequiredFailure } from './marketsAuth.ts'
import { marketErrorMessage } from './marketErrors.ts'
import { MarketsDialog } from './MarketsDialog.tsx'
import { expertCatalogTranslations } from './expertCatalogTranslations.ts'
import css from './ExpertsCatalogPage.module.css'

/**
 * The Experts tab's single cloud catalog.
 *
 * One surface answers "which expert do I use": the featured collections the
 * catalog curates, the 专家 / 专家团 switch, the sort control, the division
 * chips and the card grid. Every list comes from the SDKWork Agents expert
 * catalog API, so an empty response is an empty market — the page never falls
 * back to a bundled roster.
 *
 * The page header owns the search field (the same contract as the Skills
 * catalog), so this surface starts at its first section and filters by the
 * `searchQuery` prop. Filtering, sorting and grouping run in memory over the
 * loaded catalog: the roster is a few hundred rows, so a round trip per chip
 * click would only add latency.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/ExpertsCatalogPage
 */

/** The two catalog kinds the market shelves. */
export type ExpertsCatalogView = 'experts' | 'teams'

/** Catalog order, all-time popularity, or newest first. */
export type ExpertsCatalogSort = 'comprehensive' | 'popular' | 'latest'

/** The page's translator seat. */
export type ExpertsTranslate = (key: MarketsKey, params?: Record<string, unknown>) => string

/** Standard offset page envelope of the Agents App API. */
export interface ExpertsPageData<T> {
  items: T[]
  pageInfo?: {
    page?: number
    pageSize?: number
    totalItems?: string
    totalPages?: number
    hasMore?: boolean
  }
}

/** Options the generated App SDK list methods accept beside their params. */
export interface ExpertsRequestOptions {
  signal?: AbortSignal
}

/** One catalog division (the market's category chip). */
export interface ExpertDivisionRecord {
  code: string
  name: string
  nameEn: string
  sortOrder: number
  expertCount: number
}

/**
 * One expert: the managed agent's identity plus the catalog's curated display
 * statistics. `usageCount`, `badgeCode`, `sortOrder` and `publishedAt` are
 * optional in the client because a deployment whose catalog has no profile row
 * yet omits the metric instead of inventing it.
 */
export interface ExpertRecord {
  slug: string
  agentId: string
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  emoji: string
  divisionCode: string
  tags: string[]
  usageCount?: number
  badgeCode?: string | null
  sortOrder?: number
  publishedAt?: string | null
}

/** One ordered team member. */
export interface ExpertTeamMemberRecord {
  expertSlug: string
  expertAgentId: string
  duty: string
  instructions: string
}

/** One expert team: several experts delegated as one unit. */
export interface ExpertTeamRecord {
  teamId: string
  /** The team's catalog division; absent for a cross-division builtin team. */
  divisionCode?: string | null
  /**
   * The team's own avatar locator (a Drive node reference or an `https://`
   * URL); absent or null on an older catalog means no avatar was uploaded
   * and the card keeps the teams glyph.
   */
  avatarUri?: string | null
  name: string
  description: string
  tags: string[]
  goal: string
  /** The team's shared constraints; optional so an older catalog still renders. */
  constraints?: string
  deliveryRequirements: string
  examples: string[]
  coordinatorMode: string
  coordinatorTemplateId: string
  locale: string
  members: ExpertTeamMemberRecord[]
}

/** One curated expert inside a featured collection. */
export interface ExpertCollectionItemRecord {
  expertSlug: string
  expertAgentId: string
  label: string
  labelEn: string
}

/** One featured collection: the market's curated shelf. */
export interface ExpertCollectionRecord {
  collectionCode: string
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  coverKey: string
  sortOrder: number
  experts: ExpertCollectionItemRecord[]
}

/** The catalog reads the page performs through the Agents App SDK. */
export interface ExpertsCatalogActions {
  listDivisions(
    params: { page: number; pageSize: number },
    options?: ExpertsRequestOptions,
  ): Promise<ExpertsPageData<ExpertDivisionRecord>>
  listExperts(
    params: { page: number; pageSize: number },
    options?: ExpertsRequestOptions,
  ): Promise<ExpertsPageData<ExpertRecord>>
  listTeams(
    params: { page: number; pageSize: number; locale: string },
    options?: ExpertsRequestOptions,
  ): Promise<ExpertsPageData<ExpertTeamRecord>>
  listCollections(
    params: { page: number; pageSize: number; locale?: string },
    options?: ExpertsRequestOptions,
  ): Promise<ExpertsPageData<ExpertCollectionRecord>>
}

/** Props for {@link ExpertsCatalogPage}. */
export interface ExpertsCatalogPageProps {
  /** The catalog reads; the surface owns the SDK client. */
  actions: ExpertsCatalogActions
  /** Active UI locale (`zh-CN`, `en-US`). */
  locale: string
  t: ExpertsTranslate
  /** The page header's search text. */
  searchQuery?: string
  /** Hand a cleared query back to the page header. */
  onClearSearch?: () => void
  /**
   * The catalog was rejected for lack of a usable sign-in. The surface answers
   * by swapping this page for its sign-in face, so the reader never sees the
   * gateway's credential message.
   */
  onAuthRequired?: () => void
  /**
   * Start a conversation with one expert. The owning surface enables the expert
   * in the built-in expert plugin first, so the mention resolves.
   */
  onUseExpert?: (expert: ExpertRecord) => void
  /**
   * Summon one expert: the owning surface enables the expert in the built-in
   * expert plugin and pins it to a fresh conversation, where the package shows
   * it as a removable chip and delegates that conversation's tasks to it.
   */
  onSummonExpert?: (expert: ExpertRecord) => void
  /** Assemble one expert team in a new conversation. */
  onUseTeam?: (team: ExpertTeamRecord) => void
  /**
   * Resolve a team's Drive avatar locator to a short-lived image URL. The
   * owning surface supplies it from its Drive client; without it a Drive
   * avatar renders the teams glyph instead of a broken image.
   */
  resolveTeamAvatarUrl?: (driveUri: string) => Promise<string>
}

const PAGE_SIZE = 200
const MAX_PAGES = 10
/** Curated experts listed under one collection card. */
const FEATURED_EXPERTS = 3
/** Approximate pixels per wheel step for `deltaMode` LINE deltas (Firefox notch
 * wheels report lines, not pixels). */
const WHEEL_LINE_PX = 16

/** The loaded catalog. */
interface CatalogSnapshot {
  divisions: ExpertDivisionRecord[]
  experts: ExpertRecord[]
  teams: ExpertTeamRecord[]
  collections: ExpertCollectionRecord[]
}

/** One expert opened from the grid or a curated collection. */
interface SelectedExpert {
  expert: ExpertRecord
  /** The collection's localized member label, when the entry came from a card. */
  label?: { zh: string; en?: string }
}

/**
 * Read every page of one list method.
 * @param loadPage - the generated list method bound to this page.
 * @param signal - aborts the run when the page unmounts or reloads.
 * @returns the concatenated rows.
 */
async function loadAllPages<T>(
  loadPage: (page: number, signal: AbortSignal) => Promise<ExpertsPageData<T>>,
  signal: AbortSignal,
): Promise<T[]> {
  const rows: T[] = []
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await loadPage(page, signal)
    const batch = Array.isArray(response.items) ? response.items : []
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) break
    if (response.pageInfo?.hasMore === false) break
  }
  return rows
}

/**
 * Format a usage statistic in the market's own unit.
 * @param value - the raw count.
 * @param locale - the active UI locale.
 * @param t - the translator, for the locale's magnitude word.
 * @returns `2802.12 万` in Chinese and `28.02M` in English.
 */
export function formatExpertUsage(
  value: number,
  locale: string,
  t: ExpertsTranslate,
): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (locale.toLowerCase().startsWith('en')) {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}${t('experts.catalog.unit.million')}`
    if (value >= 1_000) return `${(value / 1_000).toFixed(1)}${t('experts.catalog.unit.thousand')}`
    return String(Math.round(value))
  }
  if (value >= 10_000) return `${(value / 10_000).toFixed(2)} ${t('experts.catalog.unit.tenThousand')}`
  return String(Math.round(value))
}

/** Case-insensitive substring match over a row's user-facing text. */
function matchesQuery(query: string, ...fields: readonly (string | undefined)[]): boolean {
  if (query === '') return true
  return fields.some(field => (field ?? '').toLowerCase().includes(query))
}

/** Whether the active UI locale reads English first. */
function readsEnglish(locale: string): boolean {
  return locale.toLowerCase().startsWith('en')
}

/**
 * Pick the display text for one catalog field.
 *
 * The catalog serves both locales on the same row, so a client renders the
 * reader's language without a second request. An empty translation falls back
 * to the other locale instead of rendering a blank card.
 * @param locale - active UI locale.
 * @param zh - default-locale text.
 * @param en - English text.
 * @returns the text to render.
 */
function localizedText(locale: string, zh: string, en: string | undefined): string {
  const english = en?.trim() ?? ''
  const chinese = zh.trim()
  if (readsEnglish(locale)) return english === '' ? chinese : english
  return chinese === '' ? english : chinese
}

/**
 * Return a curated collection label only when it names the expert rather than
 * echoing a machine identifier.
 *
 * A shelf written without an explicit member display name can carry the
 * member's managed-agent id (`agent.expert.<slug>`) in both label fields. It
 * is an identifier, not display copy, so callers treat it as absent and
 * resolve the expert's own catalog name instead.
 */
function curatedCollectionLabel(
  label: string | undefined,
  item: Pick<ExpertCollectionItemRecord, 'expertSlug' | 'expertAgentId'>,
): string {
  const text = label?.trim() ?? ''
  if (text === '') return ''
  const agentId = item.expertAgentId.trim()
  const slug = item.expertSlug.trim()
  if (
    text === agentId
    || (slug !== '' && (text === slug || text === `agent.expert.${slug}`))
    || text.startsWith('agent.expert.')
  ) {
    return ''
  }
  return text
}

/** A collection member's curated label pair with raw identifiers treated as absent. */
function curatedCollectionLabelPair(
  item: ExpertCollectionItemRecord,
): { zh: string; en?: string } | undefined {
  const zh = curatedCollectionLabel(item.label, item)
  const en = curatedCollectionLabel(item.labelEn, item)
  if (zh === '' && en === '') return undefined
  return en === '' ? { zh } : { zh, en }
}

const EXPERT_AGENT_ID_PREFIX = 'agent.expert.'

/** Recover an expert slug from its managed-agent id when the catalog leaves it blank. */
function derivedExpertSlug(agentId: string): string {
  const trimmed = agentId.trim()
  return trimmed.startsWith(EXPERT_AGENT_ID_PREFIX)
    ? trimmed.slice(EXPERT_AGENT_ID_PREFIX.length).trim()
    : ''
}

/**
 * Fill in one roster row's slug from its managed-agent id when the manifest
 * carried no `expert.slug`. The detail dialog and summon hand-off identify the
 * expert by slug, so an empty value would otherwise break both.
 */
function withResolvedExpertSlug(expert: ExpertRecord): ExpertRecord {
  if (expert.slug.trim() !== '') return expert
  const slug = derivedExpertSlug(expert.agentId)
  return slug === '' ? expert : { ...expert, slug }
}

/**
 * Resolve one catalog member row to its loaded expert record.
 *
 * The collection item's slug is derived from the same manifest field as the
 * roster slug, but an older or incomplete manifest can leave it empty. The
 * managed-agent id is the stable key both payloads carry, so it backs up the
 * slug lookup and can also recover `<slug>` from `agent.expert.<slug>`.
 */
function findCatalogExpert(
  item: Pick<ExpertCollectionItemRecord, 'expertSlug' | 'expertAgentId'>,
  expertBySlug: ReadonlyMap<string, ExpertRecord>,
  expertByAgentId: ReadonlyMap<string, ExpertRecord>,
): ExpertRecord | undefined {
  const slug = item.expertSlug.trim()
  if (slug !== '') {
    const bySlug = expertBySlug.get(slug)
    if (bySlug !== undefined) return bySlug
  }
  const agentId = item.expertAgentId.trim()
  if (agentId === '') return undefined
  const byAgentId = expertByAgentId.get(agentId)
  if (byAgentId !== undefined) return byAgentId
  const derivedSlug = derivedExpertSlug(agentId)
  return derivedSlug === '' ? undefined : expertBySlug.get(derivedSlug)
}

/**
 * Resolve the display name for one curated collection member.
 *
 * A meaningful curated label wins because it may override the roster name on
 * a shelf. When the catalog only echoes the member's id, the expert's own
 * catalog name supplies the display text instead.
 */
function collectionMemberName(
  locale: string,
  item: ExpertCollectionItemRecord,
  expert: ExpertRecord | undefined,
): string {
  const curated = curatedCollectionLabelPair(item)
  if (curated !== undefined) {
    const label = localizedText(locale, curated.zh, curated.en)
    if (label !== '') return label
  }
  if (expert !== undefined) {
    const name = localizedExpertName(locale, expert)
    if (name.trim() !== '') return name
  }
  return localizedText(locale, item.label, item.labelEn).trim()
}

/**
 * Normalize one division code to the bare catalog vocabulary.
 *
 * The API serves bare codes; a deployment whose Agents build predates that
 * contract served `expert-<division>`, so the filter accepts both spellings.
 */
function bareDivisionCode(code: string): string {
  return code.startsWith('expert-') ? code.slice('expert-'.length) : code
}

/**
 * Pick the localized label for one catalog division.
 *
 * A deployed division row can carry the same English text in `name` and
 * `nameEn` even when the reader's locale is Chinese. Use the canonical catalog
 * taxonomy in that case; a row with two distinct texts already carries its own
 * localization and wins over the fallback.
 */
function divisionDisplayName(
  locale: string,
  code: string,
  name: string,
  nameEn: string | undefined,
): string {
  const chinese = name.trim()
  const english = nameEn?.trim() ?? ''
  const canonical = expertDivisionLabels[bareDivisionCode(code)]
  if (canonical !== undefined && (chinese === '' || english === '' || chinese === english)) {
    return localizedText(locale, canonical.zh, canonical.en)
  }
  return localizedText(locale, name, nameEn)
}

/** One bilingual text pair after the built-in translation fallback. */
interface BilingualExpertText {
  zh: string
  en: string
}

/**
 * Resolve one expert field's Chinese and English text.
 *
 * The Agents catalog can serve the same English text in both `name` and
 * `nameEn` (likewise for descriptions) when a deployment's translations are
 * incomplete. A field pair with two distinct texts is already localized and
 * wins over the built-in roster; otherwise use the roster translation.
 */
function expertFieldPair(
  slug: string,
  zh: string,
  en: string | undefined,
  field: 'name' | 'description',
): BilingualExpertText {
  const chinese = zh.trim()
  const english = en?.trim() ?? ''
  if (chinese !== '' && english !== '' && chinese !== english) {
    return { zh: chinese, en: english }
  }
  const fallback = expertCatalogTranslations[slug]
  if (fallback === undefined) return { zh: chinese, en: english }
  const canonicalZh = (field === 'name' ? fallback[0] : fallback[2]).trim()
  const canonicalEn = (field === 'name' ? fallback[1] : fallback[3]).trim()
  // Only replace text that is the built-in catalog's own English source. A
  // tenant-authored or fixture row with unrelated text is already what the
  // deployment wants to show, even when both language fields happen to match.
  const matchesBuiltIn = english === ''
    ? chinese === '' || chinese === canonicalZh
    : english === canonicalEn
  if (!matchesBuiltIn) return { zh: chinese, en: english }
  return {
    zh: canonicalZh === '' ? chinese : canonicalZh,
    en: canonicalEn === '' ? english : canonicalEn,
  }
}

/** Pick one localized expert field with a built-in bilingual fallback. */
function localizedExpertField(
  locale: string,
  slug: string,
  zh: string,
  en: string | undefined,
  field: 'name' | 'description',
): string {
  const pair = expertFieldPair(slug, zh, en, field)
  return localizedText(locale, pair.zh, pair.en)
}

/** The localized name of one catalog expert. */
function localizedExpertName(
  locale: string,
  expert: Pick<ExpertRecord, 'slug' | 'name' | 'nameEn'>,
): string {
  return localizedExpertField(locale, expert.slug, expert.name, expert.nameEn, 'name')
}

/** The localized description of one catalog expert. */
function localizedExpertDescription(
  locale: string,
  expert: Pick<ExpertRecord, 'slug' | 'description' | 'descriptionEn'>,
): string {
  return localizedExpertField(locale, expert.slug, expert.description, expert.descriptionEn, 'description')
}

/**
 * Return the expert record with both languages filled in.
 *
 * Callbacks, detail state and search consume this record so the name and
 * description the reader sees are the same ones handed to the conversation or
 * matched by the query.
 */
function localizedExpertRecord(expert: ExpertRecord): ExpertRecord {
  const name = expertFieldPair(expert.slug, expert.name, expert.nameEn, 'name')
  const description = expertFieldPair(
    expert.slug,
    expert.description,
    expert.descriptionEn,
    'description',
  )
  return {
    ...expert,
    name: name.zh === '' ? name.en : name.zh,
    nameEn: name.en === '' ? name.zh : name.en,
    description: description.zh === '' ? description.en : description.zh,
    descriptionEn: description.en === '' ? description.zh : description.en,
  }
}

/** The catalog's own rank for a row, with unranked rows last. */
function orderOf(row: { sortOrder?: number }): number {
  return typeof row.sortOrder === 'number' ? row.sortOrder : Number.MAX_SAFE_INTEGER
}

/** Smooth scrolling unless the user asked for reduced motion. */
function scrollBehavior(): ScrollBehavior {
  // jsdom (the unit lane) implements no matchMedia despite lib.dom's
  // non-optional typing; the optional call keeps that lane on the default.
  const matchMedia = (window as { matchMedia?: Window['matchMedia'] }).matchMedia
  return matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}

/**
 * Why a wheel event must pan the shelf: its dominant axis is horizontal, as a
 * trackpad two-finger swipe reports. A vertical-dominant tick keeps the page's
 * own meaning, and the row still takes a mouse wheel natively whenever the
 * browser turns that wheel's vertical travel into horizontal scrolling.
 * @param event - the wheel event the shelf received.
 * @returns whether the event scrolls the shelf rather than the page.
 */
function pansHorizontally(event: WheelEvent): boolean {
  if (event.deltaX === 0) return false
  if (event.deltaY === 0) return true
  return Math.abs(event.deltaX) > Math.abs(event.deltaY)
}

/** The catalog order: the catalog's own sort, then the name. */
function compareCatalog(
  left: { sortOrder?: number; name: string },
  right: { sortOrder?: number; name: string },
): number {
  const delta = orderOf(left) - orderOf(right)
  return delta === 0 ? left.name.localeCompare(right.name) : delta
}

/** Newest first; rows without a publish timestamp sort last. */
function compareLatest(left: { publishedAt?: string | null }, right: { publishedAt?: string | null }): number {
  const leftTime = left.publishedAt === null || left.publishedAt === undefined ? 0 : Date.parse(left.publishedAt)
  const rightTime = right.publishedAt === null || right.publishedAt === undefined ? 0 : Date.parse(right.publishedAt)
  return (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0)
}

/** The badge chip copy for one badge code, or undefined for an unknown code. */
function badgeKey(code: string | null | undefined): MarketsKey | undefined {
  switch (code) {
    case 'official': return 'experts.catalog.badge.official'
    case 'leader': return 'experts.catalog.badge.leader'
    case 'enterprise': return 'experts.catalog.badge.enterprise'
    default: return undefined
  }
}

/**
 * Catalog tags that name what a record is rather than what it covers.
 *
 * The Agents catalog seeds every expert with the same kind tags — `expert`,
 * `conversation`, and its division code — and stores them untranslated. They are
 * taxonomy, not copy: rendered as chips they would put the catalog's English
 * vocabulary on a Chinese card and restate the division the card already shows.
 */
const CATALOG_KIND_TAGS: ReadonlySet<string> = new Set(['expert', 'conversation', 'agent', 'official', 'commercial'])

/** The most tag chips a card or the detail dialog shows. */
const MAX_TAG_CHIPS = 3

/**
 * Build one row's visible chips in the reader's language.
 *
 * A subject tag the catalog authored is shown as served. A kind tag, a tag that
 * repeats the row's own division, and a tag naming another division all resolve
 * to that division's localized name, so no untranslated code reaches the card;
 * when nothing survives, the division label states the same fact.
 * @param tags - the row's catalog tags, in catalog order.
 * @param divisionCode - the row's own division code.
 * @param divisionName - the localized name of one division code, or ''.
 * @param divisionLabel - the row's own localized division name, or ''.
 * @returns up to {@link MAX_TAG_CHIPS} chip labels.
 */
export function catalogChips(
  tags: readonly string[],
  divisionCode: string,
  divisionName: (code: string) => string,
  divisionLabel: string,
): string[] {
  const own = bareDivisionCode(divisionCode)
  const chips: string[] = []
  for (const tag of tags) {
    const text = tag.trim()
    if (text === '') continue
    const code = bareDivisionCode(text.toLowerCase())
    if (CATALOG_KIND_TAGS.has(code) || code === own) continue
    const label = divisionName(code) || text
    if (chips.includes(label)) continue
    chips.push(label)
    if (chips.length === MAX_TAG_CHIPS) break
  }
  return chips.length === 0 && divisionLabel !== '' ? [divisionLabel] : chips
}

/**
 * A stable decorative tone for one division. The reference design gives every
 * expert tile its own tint; a hash of the division keeps it stable across
 * renders and sorts without storing colours in the catalog.
 * @param divisionCode - the expert's division.
 * @returns a tone id from `0` to `5`.
 */
function avatarTone(divisionCode: string): number {
  let hash = 0
  for (const char of divisionCode) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 6
  return hash
}

/** One expert card. */
function ExpertCard({
  expert, divisionName, locale, t, onOpen, onSummon,
}: {
  expert: ExpertRecord
  /** Resolves one division code to its display name in the reader's language. */
  divisionName: (code: string) => string
  locale: string
  t: ExpertsTranslate
  onOpen: () => void
  onSummon: () => void
}): ReactElement {
  const badge = badgeKey(expert.badgeCode)
  const name = localizedExpertName(locale, expert)
  const description = localizedExpertDescription(locale, expert)
  const divisionLabel = divisionName(expert.divisionCode)
  // The catalog's `tags` mix subject tags with its own kind vocabulary. Until a
  // deployment seeds subject tags, the card shows the division it belongs to —
  // the same fact the category facet filters by — rather than an empty rail or
  // the catalog's English codes.
  const chips = catalogChips(expert.tags, expert.divisionCode, divisionName, divisionLabel)
  return (
    <article className={css.card} data-expert-card={expert.slug}>
      <button
        type="button"
        className={css.cardOpen}
        onClick={onOpen}
        aria-label={t('experts.catalog.openExpert', { name })}
      >
        <span className={css.cardHeader}>
          <span className={css.avatar} data-tone={avatarTone(expert.divisionCode)} aria-hidden="true">
            {expert.emoji.trim() === '' ? <ExpertsIcon size={20} /> : expert.emoji}
          </span>
          <span className={css.cardTitle}>
            <span className={css.cardName}>{name}</span>
            {badge === undefined ? null : <span className={css.badge}>{t(badge)}</span>}
          </span>
        </span>
        <span className={css.cardDescription}>{description}</span>
        {chips.length === 0 ? null : (
          <span className={css.tags}>
            {chips.map(chip => <span key={chip} className={css.tag}>{chip}</span>)}
          </span>
        )}
      </button>
      <span className={css.cardFooter}>
        <span className={css.usage}>
          {typeof expert.usageCount === 'number' && expert.usageCount > 0
            ? t('experts.catalog.usage', { count: formatExpertUsage(expert.usageCount, locale, t) })
            : t('experts.catalog.usageUnknown')}
        </span>
        <button
          type="button"
          className={css.summonButton}
          aria-label={t('experts.catalog.summonExpert', { name })}
          onClick={onSummon}
        >
          {t('experts.catalog.summon')}
        </button>
      </span>
    </article>
  )
}

/**
 * One team's avatar: the served image when the team carries one (an
 * `https://` locator renders directly; a Drive reference resolves through
 * the surface-supplied resolver), otherwise the teams glyph. A failed
 * resolution keeps the glyph instead of a broken image box.
 */
function TeamAvatar({
  team, resolveTeamAvatarUrl,
}: {
  team: ExpertTeamRecord
  resolveTeamAvatarUrl?: (driveUri: string) => Promise<string>
}): ReactElement {
  const uri = team.avatarUri ?? ''
  const [resolved, setResolved] = useState('')
  useEffect(() => {
    setResolved('')
    if (!uri.startsWith('drive://') || resolveTeamAvatarUrl === undefined) return
    let cancelled = false
    void resolveTeamAvatarUrl(uri).then((url) => {
      if (!cancelled) setResolved(url)
    }).catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [resolveTeamAvatarUrl, uri])
  const src = uri.startsWith('https://') ? uri : resolved
  return (
    <span className={css.avatar} aria-hidden="true">
      {src === '' ? <TeamsIcon size={20} /> : <img src={src} alt="" />}
    </span>
  )
}

/** One expert-team card: the team, its size and its tagged scope. */
function TeamCard({
  team, categoryLabel, t, resolveTeamAvatarUrl, onOpen, onUse,
}: {
  team: ExpertTeamRecord
  /** The team's localized catalog division, or the cross-division label. */
  categoryLabel: string
  t: ExpertsTranslate
  resolveTeamAvatarUrl?: (driveUri: string) => Promise<string>
  onOpen: () => void
  onUse: () => void
}): ReactElement {
  // A team's tags are the catalog's own localized labels, so they render as
  // served; only the blanks and the cap are the client's business.
  const tags = team.tags.map(tag => tag.trim()).filter(tag => tag !== '').slice(0, MAX_TAG_CHIPS)
  return (
    <article className={css.card} data-team-card={team.teamId}>
      <button
        type="button"
        className={css.cardOpen}
        onClick={onOpen}
        aria-label={t('experts.catalog.openTeam', { name: team.name })}
      >
        <span className={css.cardHeader}>
          <TeamAvatar team={team} {...(resolveTeamAvatarUrl === undefined ? {} : { resolveTeamAvatarUrl })} />
          <span className={css.cardTitle}>
            <span className={css.cardName}>{team.name}</span>
          </span>
        </span>
        <span className={css.cardDescription}>{team.description}</span>
        <span className={css.tags}>
          <span className={css.tag}>{categoryLabel}</span>
          {tags.map(tag => <span key={tag} className={css.tag}>{tag}</span>)}
        </span>
      </button>
      <span className={css.cardFooter}>
        <span className={css.usage}>{t('experts.catalog.memberCount', { count: team.members.length })}</span>
        <button type="button" className={css.summonButton} onClick={onUse}>{t('experts.catalog.useTeam')}</button>
      </span>
    </article>
  )
}

/** Loading placeholders shaped like the card grid. */
function CatalogSkeleton({ label }: { label: string }): ReactElement {
  return (
    <div className={css.grid} role="status" aria-label={label}>
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(index => (
        <div key={index} className={css.skeletonCard} aria-hidden="true">
          <span className={css.skeletonAvatar} />
          <span className={css.skeletonLine} />
          <span className={clsx(css.skeletonLine, css.skeletonShort)} />
        </div>
      ))}
    </div>
  )
}

/**
 * The curated shelf: a single row of collection cards, six wide at the first
 * screen and swiped for the rest.
 *
 * A mouse wheel, a trackpad two-finger swipe and a touch drag all move the row
 * horizontally; the row's scrollbar stays hidden. An end that still holds cards
 * shows a soft edge band — the cards fade out beneath a blurred, page-coloured
 * wash — and the band's arrow pages one screen of cards per click. The bands are
 * recomputed from scroll geometry on scroll, collection-count changes, and shelf
 * size changes (a ResizeObserver on the shelf, so a window resize narrow enough
 * to change the card width counts).
 *
 * A wheel tick whose dominant axis is vertical keeps its own meaning — the page
 * scrolls, which is also what puts another part of the catalog on screen.
 *
 * @param props.collections - the curated collections in catalog order.
 * @param props.t - the page's translator, for the collection and edge labels.
 * @param props.onOpenCollection - open one collection's full expert list.
 * @param props.onOpen - open one curated expert's details.
 * @param props.expertBySlug - the loaded catalog indexed by expert slug.
 * @param props.expertByAgentId - the loaded catalog indexed by managed-agent id.
 * @returns the shelf section with its edge bands.
 */
function CollectionShelf({
  collections, locale, t, onOpenCollection, onOpen, expertBySlug, expertByAgentId,
}: {
  collections: readonly ExpertCollectionRecord[]
  locale: string
  t: ExpertsTranslate
  onOpenCollection: (collection: ExpertCollectionRecord) => void
  onOpen: (item: ExpertCollectionItemRecord) => void
  expertBySlug: ReadonlyMap<string, ExpertRecord>
  expertByAgentId: ReadonlyMap<string, ExpertRecord>
}): ReactElement {
  const railRef = useRef<HTMLDivElement | null>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const updateEdges = useCallback(() => {
    const element = railRef.current
    /* v8 ignore next -- defensive: every caller runs while the shelf is mounted. */
    if (element === null) return
    // 1px slack: engines report fractional scroll positions at the edges.
    const left = element.scrollLeft > 1
    // The row ends with a zero-width element the edge bands sit on, which
    // trailing content still puts a gap ahead of; the band retires once the row
    // cannot reveal anything more.
    const reach = element.scrollWidth - element.clientWidth
      - (parseFloat(getComputedStyle(element).columnGap) || 0)
    const right = element.scrollLeft < reach - 1
    setEdges(current => current.left === left && current.right === right ? current : { left, right })
  }, [])
  // The layout effect runs after the browser sized the cards, so an
  // overflowing first screen announces its right arrow without waiting for a
  // scroll, and a collection-count change re-measures because the row grew.
  useEffect(() => { updateEdges() }, [updateEdges, collections.length])
  useEffect(() => {
    const element = railRef.current
    /* v8 ignore next -- defensive: the shelf div renders unconditionally, so this effect always finds it. */
    if (element === null) return
    // jsdom (the unit lane) implements no ResizeObserver; every browser gets
    // the subscription, which is what catches a card width crossing at a
    // container query breakpoint.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateEdges)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [updateEdges])
  useEffect(() => {
    const element = railRef.current
    /* v8 ignore next -- defensive: the shelf div renders unconditionally, so this effect always finds it. */
    if (element === null) return
    // One wheel listener covers the mouse and the trackpad: React's root wheel
    // listener is passive, so consuming a horizontal gesture there would let the
    // page scroll behind it, which is exactly the competing motion the shelf
    // removes. LINE and PAGE deltas (Firefox notch wheels) are normalized to
    // pixels, and a fast swipe is clamped to one card per tick so the row stays
    // followable.
    const onWheel = (event: globalThis.WheelEvent): void => {
      if (!pansHorizontally(event)) return
      const scale = event.deltaMode === globalThis.WheelEvent.DOM_DELTA_LINE
        ? WHEEL_LINE_PX
        : event.deltaMode === globalThis.WheelEvent.DOM_DELTA_PAGE ? element.clientWidth : 1
      const delta = event.deltaX !== 0 ? event.deltaX : event.deltaY
      const card = element.firstElementChild
      const step = card === null ? 0 : card.getBoundingClientRect().width
      event.preventDefault()
      element.scrollBy({
        left: Math.sign(delta) * Math.min(Math.abs(delta) * scale, step > 0 ? step : Infinity),
        behavior: 'auto',
      })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => { element.removeEventListener('wheel', onWheel) }
  }, [updateEdges])
  const page = (direction: -1 | 1): void => {
    const element = railRef.current
    /* v8 ignore next -- defensive: the arrows render only while the shelf is mounted, so a click cannot find a null ref. */
    if (element === null) return
    // One screen of cards, never less than one card: a narrow shelf that shows
    // a single column would otherwise page by a fraction of what it shows.
    const card = element.firstElementChild
    const gap = parseFloat(getComputedStyle(element).columnGap) || 0
    const step = card === null ? element.clientWidth : Math.max(card.getBoundingClientRect().width + gap, 1)
    const count = Math.max(Math.floor((element.clientWidth + gap) / step), 1)
    element.scrollBy({ left: direction * count * step, behavior: scrollBehavior() })
    // Smooth scrolling reports its own events, but an instant page (a reduced
    // motion preference) can land before any arrives: re-measure now so the
    // arrows never offer a direction the row has already reached.
    updateEdges()
  }
  return (
    <section
      className={css.collectionSection}
      aria-label={t('experts.catalog.collections.title')}
      data-experts-collections=""
    >
      <div className={css.collectionShelf} data-scrolling={edges.left || edges.right ? '' : undefined}>
        <div
          ref={railRef}
          className={css.collectionRow}
          role="group"
          aria-label={t('experts.catalog.collections.label')}
          onScroll={updateEdges}
        >
          {collections.map(collection => (
            <article
              key={collection.collectionCode}
              className={css.collectionCard}
              data-cover={collection.coverKey}
              data-collection-card={collection.collectionCode}
            >
              <span className={css.collectionCover} aria-hidden="true">
                {/* The cover states the collection's own name, so a reader
                    sweeping the row learns it from the artwork as well as from
                    the title below; a name too wide for the card truncates. */}
                <span className={css.collectionCoverMark}>
                  {localizedText(locale, collection.name, collection.nameEn)}
                </span>
              </span>
              {/* One transparent control stretches over the card so a click
                  anywhere outside a curated expert opens the collection. The
                  expert links sit above it and keep their own detail action. */}
              <button
                type="button"
                className={css.collectionCardOpen}
                aria-label={t('experts.catalog.collections.open', {
                  name: localizedText(locale, collection.name, collection.nameEn),
                })}
                onClick={() => { onOpenCollection(collection) }}
              />
              <h3 className={css.collectionTitle}>
                {localizedText(locale, collection.name, collection.nameEn)}
              </h3>
              <ul className={css.collectionList}>
                {collection.experts.slice(0, FEATURED_EXPERTS).map((item, index) => {
                  const expert = findCatalogExpert(item, expertBySlug, expertByAgentId)
                  const name = collectionMemberName(locale, item, expert)
                  return (
                    <li key={item.expertAgentId || item.expertSlug || index}>
                      <button
                        type="button"
                        className={css.collectionLink}
                        onClick={() => { onOpen(item) }}
                        disabled={expert === undefined}
                      >
                        {name}
                        <span className={css.collectionArrow} aria-hidden="true">↗</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </article>
          ))}
          {/* Trailing content: the sticky edge bands sit on that side, so a
              shelf that fits its screen puts the matching band back on it. The
              zero width keeps it out of the row's geometry. */}
          <span className={css.collectionRailEnd} aria-hidden="true" />
        </div>
        {/* The edge bands: over the pointer, or after keyboard focus, an end
            that still holds cards fades them out under a soft blur. The button
            inside is the band's own control, so the whole smudge both reads as
            "there is more this way" and pages on a click. Neither band takes a
            tab stop — the shelf pages by wheel, drag and touch, and a focusable
            band would land in the tab order of every card row it covers. */}
        <div className={css.collectionEdge} data-edge="left" aria-hidden={edges.left ? undefined : true}>
          {edges.left && (
            <button
              type="button"
              className={clsx(css.collectionEdgeButton, css.collectionEdgeLeft)}
              tabIndex={-1}
              aria-label={t('experts.catalog.collections.scrollLeft')}
              data-collection-scroll="left"
              onClick={() => { page(-1) }}
            >
              <ArrowLeftIcon size={16} />
            </button>
          )}
        </div>
        <div className={css.collectionEdge} data-edge="right" aria-hidden={edges.right ? undefined : true}>
          {edges.right && (
            <button
              type="button"
              className={clsx(css.collectionEdgeButton, css.collectionEdgeRight)}
              tabIndex={-1}
              aria-label={t('experts.catalog.collections.scrollRight')}
              data-collection-scroll="right"
              onClick={() => { page(1) }}
            >
              <ArrowLeftIcon size={16} className={css.collectionEdgeFlipped} />
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

/**
 * One collection's complete expert list.
 *
 * The shelf repeats the first three curated entries as shortcuts; the card
 * itself opens this dialog so every entry stays reachable. A row opens the
 * expert's detail dialog, while its trailing action summons the expert
 * directly from the list.
 *
 * @param props.collection - the collection the shelf card opened.
 * @param props.expertBySlug - the loaded catalog indexed by expert slug.
 * @param props.expertByAgentId - the loaded catalog indexed by managed-agent id.
 * @param props.onClose - dismiss the collection dialog.
 * @param props.onOpenExpert - replace this dialog with one expert's details.
 * @param props.onSummon - summon one curated entry without leaving the list.
 */
function CollectionExpertsDialog({
  collection, expertBySlug, expertByAgentId, locale, t, onClose, onOpenExpert, onSummon,
}: {
  collection: ExpertCollectionRecord
  expertBySlug: ReadonlyMap<string, ExpertRecord>
  expertByAgentId: ReadonlyMap<string, ExpertRecord>
  locale: string
  t: ExpertsTranslate
  onClose: () => void
  onOpenExpert: (item: ExpertCollectionItemRecord) => void
  onSummon: (item: ExpertCollectionItemRecord) => void
}): ReactElement {
  const description = localizedText(locale, collection.description, collection.descriptionEn).trim()
  return (
    <MarketsDialog
      open
      onClose={onClose}
      title={localizedText(locale, collection.name, collection.nameEn)}
      description={description}
      closeLabel={t('dialog.close')}
    >
      {collection.experts.length === 0 ? (
        <p className={css.collectionEmpty}>{t('experts.catalog.collections.empty')}</p>
      ) : (
        <ul className={css.collectionExpertList}>
          {collection.experts.map((item, index) => {
            const expert = findCatalogExpert(item, expertBySlug, expertByAgentId)
            const name = collectionMemberName(locale, item, expert)
            const emoji = expert === undefined ? '' : expert.emoji.trim()
            return (
              <li
                key={item.expertAgentId || item.expertSlug || index}
                className={css.collectionExpertRow}
                data-collection-expert={item.expertSlug || item.expertAgentId}
              >
                <button
                  type="button"
                  className={css.collectionExpertOpen}
                  aria-label={t('experts.catalog.openExpert', { name })}
                  disabled={expert === undefined}
                  onClick={() => { onOpenExpert(item) }}
                >
                  <span
                    className={css.avatar}
                    data-tone={avatarTone(expert?.divisionCode ?? '')}
                    aria-hidden="true"
                  >
                    {emoji === '' ? <ExpertsIcon size={18} /> : emoji}
                  </span>
                  <span className={css.collectionExpertText}>
                    <span className={css.collectionExpertName}>{name}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className={css.summonButton}
                  aria-label={t('experts.catalog.summonExpert', { name })}
                  onClick={() => { onSummon(item) }}
                >
                  {t('experts.catalog.summon')}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </MarketsDialog>
  )
}

/**
 * Render the cloud expert catalog.
 * @param props - the catalog reads, locale, translator and the use/summon callbacks.
 */
export function ExpertsCatalogPage({
  actions, locale, t, searchQuery, onClearSearch, onAuthRequired, onUseExpert, onSummonExpert, onUseTeam, resolveTeamAvatarUrl,
}: ExpertsCatalogPageProps): ReactElement {
  const [debouncedQuery, setDebouncedQuery] = useState((searchQuery ?? '').trim())
  const [view, setView] = useState<ExpertsCatalogView>('experts')
  const [sort, setSort] = useState<ExpertsCatalogSort>('comprehensive')
  const [division, setDivision] = useState('')
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [selectedExpert, setSelectedExpert] = useState<SelectedExpert | null>(null)
  const [selectedTeam, setSelectedTeam] = useState<ExpertTeamRecord | null>(null)
  const [selectedCollection, setSelectedCollection] = useState<ExpertCollectionRecord | null>(null)

  useEffect(() => {
    const timeout = window.setTimeout(() => { setDebouncedQuery((searchQuery ?? '').trim()) }, 250)
    return () => { window.clearTimeout(timeout) }
  }, [searchQuery])

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setError(null)
    // The four lists fill one snapshot independently: the roster alone decides
    // when the grid can render, and the taxonomy, teams and curated shelf take
    // their own seats in the chrome as they land. Waiting on all four used to
    // hold the whole page behind the slowest one.
    const partial: CatalogSnapshot = { divisions: [], experts: [], teams: [], collections: [] }
    const publish = (): void => {
      if (active) setCatalog({ ...partial })
    }
    const fail = (cause: unknown): void => {
      if (!active) return
      // A rejected credential is a sign-in prompt, not a catalog failure.
      if (onAuthRequired !== undefined && isAuthRequiredFailure(cause)) {
        onAuthRequired()
        setLoading(false)
        return
      }
      setError(marketErrorMessage(cause))
      setLoading(false)
    }

    void loadAllPages(
      page => actions.listExperts({ page, pageSize: PAGE_SIZE }, { signal: controller.signal }),
      controller.signal,
    ).then((experts) => {
      if (!active) return
      partial.experts = experts.map(withResolvedExpertSlug)
      publish()
      setLoading(false)
    }).catch(fail)

    void loadAllPages(
      page => actions.listDivisions({ page, pageSize: PAGE_SIZE }, { signal: controller.signal }),
      controller.signal,
    ).then((divisions) => {
      partial.divisions = divisions
      publish()
      // A taxonomy the credential cannot reach is the same rejection the roster
      // would report, and a broken one leaves the page with nothing to filter:
      // both belong to the page's own failure surface, not to a silent drop.
    }).catch(fail)

    void loadAllPages(
      page => actions.listTeams({ page, pageSize: PAGE_SIZE, locale }, { signal: controller.signal }),
      controller.signal,
    ).then((teams) => {
      partial.teams = teams
      publish()
    }).catch(fail)

    // The curated shelf is the newest catalog surface, so a deployment whose
    // Agents build predates it answers 404. That must cost only the shelf,
    // never the roster: the section renders from whatever collections the
    // catalog serves, and an absent endpoint is simply no collections.
    void loadAllPages(
      // The collection rows are localized server-side and the endpoint names the
      // locale it serves, so the request carries the reader's language: without
      // it a curated row's member labels arrive in the catalog's default.
      page => actions.listCollections({ page, pageSize: PAGE_SIZE, locale }, { signal: controller.signal }),
      controller.signal,
    ).then((collections) => {
      partial.collections = collections
      publish()
    }).catch(() => {
      partial.collections = []
      publish()
    })

    return () => {
      active = false
      controller.abort()
    }
  }, [actions, locale, reloadNonce, onAuthRequired])

  const query = debouncedQuery.toLowerCase()
  const divisions = catalog?.divisions ?? []
  const collections = catalog?.collections ?? []

  const divisionOrder = useMemo(() => {
    const order = new Map<string, number>()
    for (const row of catalog?.divisions ?? []) order.set(bareDivisionCode(row.code), row.sortOrder)
    return order
  }, [catalog])

  const expertBySlug = useMemo(() => {
    const index = new Map<string, ExpertRecord>()
    for (const expert of catalog?.experts ?? []) {
      const slug = expert.slug.trim()
      if (slug !== '') index.set(slug, expert)
    }
    return index
  }, [catalog])

  const expertByAgentId = useMemo(() => {
    const index = new Map<string, ExpertRecord>()
    for (const expert of catalog?.experts ?? []) {
      const agentId = expert.agentId.trim()
      if (agentId !== '') index.set(agentId, expert)
    }
    return index
  }, [catalog])

  const divisionLabel = useMemo(() => {
    const labels = new Map<string, ExpertDivisionRecord>()
    for (const row of catalog?.divisions ?? []) labels.set(bareDivisionCode(row.code), row)
    return labels
  }, [catalog])
  const divisionName = useCallback((code: string): string => {
    const row = divisionLabel.get(bareDivisionCode(code))
    return row === undefined ? '' : divisionDisplayName(locale, row.code, row.name, row.nameEn)
  }, [divisionLabel, locale])
  const crossDivisionLabel = t('experts.catalog.crossDivision')

  const visibleExperts = useMemo(() => {
    const rows = (catalog?.experts ?? []).filter((expert) => {
      const name = expertFieldPair(expert.slug, expert.name, expert.nameEn, 'name')
      const description = expertFieldPair(
        expert.slug,
        expert.description,
        expert.descriptionEn,
        'description',
      )
      return (division === '' || bareDivisionCode(expert.divisionCode) === division)
        && matchesQuery(
          query,
          name.zh,
          name.en,
          description.zh,
          description.en,
          expert.slug,
          ...expert.tags,
        )
    })
    const sorted = rows.slice()
    if (sort === 'popular') {
      sorted.sort((left, right) => (right.usageCount ?? 0) - (left.usageCount ?? 0) || compareCatalog(left, right))
    } else if (sort === 'latest') {
      sorted.sort((left, right) => compareLatest(left, right) || compareCatalog(left, right))
    } else {
      sorted.sort((left, right) => (
        (divisionOrder.get(bareDivisionCode(left.divisionCode)) ?? Number.MAX_SAFE_INTEGER)
        - (divisionOrder.get(bareDivisionCode(right.divisionCode)) ?? Number.MAX_SAFE_INTEGER)
        || compareCatalog(left, right)
      ))
    }
    return sorted
  }, [catalog, division, divisionOrder, query, sort])

  // A team carries no division of its own; the chip narrows a team to the teams
  // that actually staff someone from that division, which is what a reader
  // scanning "which team works on design" expects.
  const visibleTeams = useMemo(() => {
    const rows = (catalog?.teams ?? []).filter((team) => {
      // An authored division classifies the team; a cross-division builtin team
      // is still offered under every division one of its members staffs.
      const inDivision = division === ''
        || (team.divisionCode !== null && team.divisionCode !== undefined
          ? bareDivisionCode(team.divisionCode) === division
          : team.members.some(
            member => bareDivisionCode(
              findCatalogExpert(member, expertBySlug, expertByAgentId)?.divisionCode ?? '',
            ) === division,
          ))
      return inDivision && matchesQuery(query, team.name, team.description, team.teamId, ...team.tags)
    })
    const sorted = rows.slice()
    // A team carries no publish timestamp, so "newest" keeps the catalog's own
    // team order and the name breaks ties; only experts can rank by recency.
    sorted.sort((left, right) => (
      sort === 'latest' ? left.teamId.localeCompare(right.teamId) : left.name.localeCompare(right.name)
    ))
    return sorted
  }, [catalog, division, expertByAgentId, expertBySlug, query, sort])

  const hasFilter = division !== '' || debouncedQuery !== ''
  // The deployment's catalog may hold nothing at all: no divisions and no
  // experts. That is an initialization state, not a failed query.
  const catalogEmpty = divisions.length === 0 && (catalog?.experts.length ?? 0) === 0
  const clearFilters = useCallback((): void => {
    setDivision('')
    onClearSearch?.()
  }, [onClearSearch])
  const openCollectionExpert = useCallback((item: ExpertCollectionItemRecord): void => {
    const expert = findCatalogExpert(item, expertBySlug, expertByAgentId)
    if (expert === undefined) return
    const label = curatedCollectionLabelPair(item)
    setSelectedCollection(null)
    setSelectedExpert({
      expert: localizedExpertRecord(expert),
      ...(label === undefined ? {} : { label }),
    })
  }, [expertByAgentId, expertBySlug])
  const openCollection = useCallback((collection: ExpertCollectionRecord): void => {
    setSelectedCollection(collection)
  }, [])
  const closeCollection = useCallback((): void => {
    setSelectedCollection(null)
  }, [])
  const summonCollectionExpert = useCallback((item: ExpertCollectionItemRecord): void => {
    // The collection row is itself enough to summon: the surface needs only the
    // slug, name and avatar. Falling back to a curated label keeps the list
    // actionable even when the roster has not resolved that slug yet, while a
    // raw-id label never becomes the summoned expert's name.
    const resolved = findCatalogExpert(item, expertBySlug, expertByAgentId)
    const curated = curatedCollectionLabelPair(item)
    const fallbackZh = curated?.zh ?? ''
    const fallbackEn = curated?.en ?? ''
    const agentId = item.expertAgentId.trim()
    const slug = item.expertSlug.trim() || derivedExpertSlug(agentId)
    const expert = resolved === undefined
      ? {
        slug,
        agentId: item.expertAgentId,
        name: fallbackZh || fallbackEn || agentId,
        nameEn: fallbackEn || fallbackZh || agentId,
        description: '',
        descriptionEn: '',
        emoji: '',
        divisionCode: '',
        tags: [],
      }
      : localizedExpertRecord(resolved)
    setSelectedCollection(null)
    onSummonExpert?.(expert)
  }, [expertByAgentId, expertBySlug, onSummonExpert])
  const retryReload = useCallback((): void => {
    setReloadNonce(nonce => nonce + 1)
  }, [])
  const closeExpert = useCallback((): void => {
    setSelectedExpert(null)
  }, [])
  const useSelectedExpert = useCallback((): void => {
    const selected = selectedExpert
    if (selected === null) return
    setSelectedExpert(null)
    onUseExpert?.(selected.expert)
  }, [onUseExpert, selectedExpert])
  const summonSelectedExpert = useCallback((): void => {
    const selected = selectedExpert
    if (selected === null) return
    setSelectedExpert(null)
    onSummonExpert?.(selected.expert)
  }, [onSummonExpert, selectedExpert])
  const closeTeam = useCallback((): void => {
    setSelectedTeam(null)
  }, [])
  const useSelectedTeam = useCallback((): void => {
    const team = selectedTeam
    if (team === null) return
    setSelectedTeam(null)
    onUseTeam?.(team)
  }, [onUseTeam, selectedTeam])
  // The open expert's chips, resolved through the same rule the card uses so the
  // dialog can never show the catalog's untranslated kind tags either.
  const selectedExpertChips = selectedExpert === null
    ? []
    : catalogChips(
      selectedExpert.expert.tags,
      selectedExpert.expert.divisionCode,
      divisionName,
      divisionName(selectedExpert.expert.divisionCode),
    )
  const selectedExpertName = selectedExpert === null
    ? ''
    : selectedExpert.label === undefined
      ? localizedExpertName(locale, selectedExpert.expert)
      : localizedText(
        locale,
        selectedExpert.label.zh.trim() || selectedExpert.expert.name,
        selectedExpert.label.en?.trim() || selectedExpert.expert.nameEn,
      )
  const selectedExpertDescription = selectedExpert === null
    ? ''
    : localizedExpertDescription(locale, selectedExpert.expert).trim()

  const viewTabs: readonly { id: ExpertsCatalogView; label: MarketsKey; count: number }[] = [
    { id: 'experts', label: 'experts.catalog.view.experts', count: visibleExperts.length },
    { id: 'teams', label: 'experts.catalog.view.teams', count: visibleTeams.length },
  ]
  const sortTabs: readonly { id: ExpertsCatalogSort; label: MarketsKey }[] = [
    { id: 'comprehensive', label: 'experts.catalog.sort.comprehensive' },
    { id: 'popular', label: 'experts.catalog.sort.popular' },
    { id: 'latest', label: 'experts.catalog.sort.latest' },
  ]

  return (
    <div className={css.catalog} data-experts-catalog="">
      {collections.length === 0 ? null : (
        <CollectionShelf
          collections={collections}
          locale={locale}
          t={t}
          onOpenCollection={openCollection}
          onOpen={openCollectionExpert}
          expertBySlug={expertBySlug}
          expertByAgentId={expertByAgentId}
        />
      )}

      <section className={css.section} aria-label={t('experts.catalog.title')}>
        {/* One rail: the 专家 / 专家团 switch leads, the sort capsule trails.
            The reference design has no section heading above them, so the
            section keeps its name for assistive technology only. */}
        <div className={css.viewRow}>
          <div className={css.viewTabs} role="tablist" aria-label={t('experts.catalog.view.label')}>
            {viewTabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={view === tab.id}
                className={clsx(css.viewTab, view === tab.id && css.viewTabActive)}
                data-view={tab.id}
                onClick={() => { setView(tab.id) }}
              >
                {tab.id === 'experts' ? <ExpertsIcon size={16} /> : <TeamsIcon size={16} />}
                {t(tab.label)}
              </button>
            ))}
          </div>
          <div className={css.sort} role="tablist" aria-label={t('experts.catalog.sort.label')}>
            {sortTabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={sort === tab.id}
                className={css.sortTab}
                data-sort={tab.id}
                onClick={() => { setSort(tab.id) }}
              >
                {t(tab.label)}
              </button>
            ))}
          </div>
        </div>

        <div className={css.categories} role="group" aria-label={t('experts.catalog.categories.label')}>
          <button
            type="button"
            aria-pressed={division === ''}
            className={clsx(css.category, division === '' && css.categoryActive)}
            onClick={() => { setDivision('') }}
          >
            {t('experts.catalog.category.all')}
          </button>
          {divisions.map(row => (
            <button
              key={row.code}
              type="button"
              aria-pressed={division === bareDivisionCode(row.code)}
              className={clsx(css.category, division === bareDivisionCode(row.code) && css.categoryActive)}
              data-division-filter={bareDivisionCode(row.code)}
              onClick={() => {
                const code = bareDivisionCode(row.code)
                setDivision(division === code ? '' : code)
              }}
            >
              {divisionName(row.code)}
            </button>
          ))}
        </div>

        {error === null ? null : (
          <div className={css.statePanel} role="alert">
            <h3 className={css.stateTitle}>{t('experts.catalog.error.title')}</h3>
            <p className={css.stateDescription}>{error === '' ? t('experts.catalog.error.detail') : error}</p>
            <Button variant="ghost" onClick={retryReload}>
              {t('experts.catalog.retry')}
            </Button>
          </div>
        )}

        {error !== null ? null : loading ? (
          <CatalogSkeleton label={t('experts.catalog.loading')} />
        ) : view === 'experts' ? (
          visibleExperts.length === 0 ? (
            <div className={css.statePanel}>
              <span className={css.stateIcon} aria-hidden="true"><SearchIcon size={28} /></span>
              {/* An empty catalog and an empty filter result are different
                  problems: the first one needs an operator (the deployment has
                  not seeded the catalog), the second only needs another query. */}
              <h3 className={css.stateTitle}>
                {catalogEmpty && !hasFilter
                  ? t('experts.catalog.empty.notInitialized.title')
                  : t('experts.catalog.empty.title')}
              </h3>
              <p className={css.stateDescription}>
                {catalogEmpty && !hasFilter
                  ? t('experts.catalog.empty.notInitialized.detail')
                  : t('experts.catalog.empty.detail')}
              </p>
              {hasFilter ? (
                <Button variant="ghost" onClick={clearFilters}>{t('experts.catalog.clearFilters')}</Button>
              ) : (
                <Button variant="ghost" onClick={retryReload}>
                  {t('experts.catalog.retry')}
                </Button>
              )}
            </div>
          ) : (
            <div className={css.grid} data-experts-grid="">
              {visibleExperts.map(expert => (
                <ExpertCard
                  key={expert.slug}
                  expert={expert}
                  divisionName={divisionName}
                  locale={locale}
                  t={t}
                  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                  onOpen={() => { setSelectedExpert({ expert: localizedExpertRecord(expert) }) }}
                  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                  onSummon={() => { onSummonExpert?.(localizedExpertRecord(expert)) }}
                />
              ))}
            </div>
          )
        ) : visibleTeams.length === 0 ? (
          <div className={css.statePanel}>
            <span className={css.stateIcon} aria-hidden="true"><TeamsIcon size={28} /></span>
            <h3 className={css.stateTitle}>{t('experts.catalog.empty.teams.title')}</h3>
            <p className={css.stateDescription}>{t('experts.catalog.empty.teams.detail')}</p>
            {hasFilter ? <Button variant="ghost" onClick={clearFilters}>{t('experts.catalog.clearFilters')}</Button> : null}
          </div>
        ) : (
          <div className={css.grid} data-teams-grid="">
            {visibleTeams.map(team => (
              <TeamCard
                key={team.teamId}
                team={team}
                categoryLabel={
                  team.divisionCode === null || team.divisionCode === undefined || team.divisionCode === ''
                    ? crossDivisionLabel
                    : (divisionName(team.divisionCode) || t('experts.catalog.detail.divisionUnspecified'))
                }
                t={t}
                {...(resolveTeamAvatarUrl === undefined ? {} : { resolveTeamAvatarUrl })}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                onOpen={() => { setSelectedTeam(team) }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
                onUse={() => { onUseTeam?.(team) }}
              />
            ))}
          </div>
        )}
      </section>

      {selectedCollection === null ? null : (
        <CollectionExpertsDialog
          collection={selectedCollection}
          expertBySlug={expertBySlug}
          expertByAgentId={expertByAgentId}
          locale={locale}
          t={t}
          onClose={closeCollection}
          onOpenExpert={openCollectionExpert}
          onSummon={summonCollectionExpert}
        />
      )}

      {selectedExpert === null ? null : (
        <MarketsDialog
          open
          onClose={closeExpert}
          title={selectedExpertName}
          description={t('experts.catalog.detail.description')}
          closeLabel={t('dialog.close')}
          footer={(
            <div className={css.detailActions}>
              <Button variant="ghost" onClick={closeExpert}>{t('dialog.close')}</Button>
              <Button
                variant="outline"
                onClick={useSelectedExpert}
              >
                {t('experts.catalog.use')}
              </Button>
              <Button
                variant="primary"
                data-modal-autofocus
                onClick={summonSelectedExpert}
              >
                {t('experts.catalog.summon')}
              </Button>
            </div>
          )}
        >
          <div className={css.detailBody}>
            <p className={css.detailDescription}>
              {selectedExpertDescription === ''
                ? t('experts.catalog.detail.noDescription')
                : selectedExpertDescription}
            </p>
            <dl className={css.detailMeta}>
              <div>
                <dt>{t('experts.catalog.detail.division')}</dt>
                <dd>
                  {/* A taxonomy row the catalog does not serve never falls back
                      to its code: that code is the catalog's vocabulary, not copy. */}
                  {divisionName(selectedExpert.expert.divisionCode)
                    || t('experts.catalog.detail.divisionUnspecified')}
                </dd>
              </div>
              {typeof selectedExpert.expert.usageCount === 'number' && selectedExpert.expert.usageCount > 0 ? (
                <div>
                  <dt>{t('experts.catalog.detail.usage')}</dt>
                  <dd>{formatExpertUsage(selectedExpert.expert.usageCount, locale, t)}</dd>
                </div>
              ) : null}
            </dl>
            {selectedExpertChips.length === 0 ? null : (
              <div className={css.tags} aria-label={t('experts.catalog.detail.tags')}>
                {selectedExpertChips.map(tag => <span key={tag} className={css.tag}>{tag}</span>)}
              </div>
            )}
          </div>
        </MarketsDialog>
      )}

      {selectedTeam === null ? null : (
        <MarketsDialog
          open
          onClose={closeTeam}
          title={selectedTeam.name}
          description={t('experts.catalog.detail.teamDescription')}
          closeLabel={t('dialog.close')}
          footer={(
            <div className={css.detailActions}>
              <Button variant="ghost" onClick={closeTeam}>{t('dialog.close')}</Button>
              <Button
                variant="primary"
                data-modal-autofocus
                onClick={useSelectedTeam}
              >
                {t('experts.catalog.useTeam')}
              </Button>
            </div>
          )}
        >
          <div className={css.detailBody}>
            <p className={css.detailDescription}>{selectedTeam.description}</p>
            <dl className={css.detailMeta}>
              <div>
                <dt>{t('experts.catalog.detail.division')}</dt>
                <dd>
                  {selectedTeam.divisionCode === null || selectedTeam.divisionCode === undefined
                    || selectedTeam.divisionCode === ''
                    ? crossDivisionLabel
                    : (divisionName(selectedTeam.divisionCode) || t('experts.catalog.detail.divisionUnspecified'))}
                </dd>
              </div>
              <div>
                <dt>{t('experts.catalog.detail.members')}</dt>
                <dd>{t('experts.catalog.teamMembers', { count: selectedTeam.members.length })}</dd>
              </div>
              <div><dt>{t('experts.catalog.detail.goal')}</dt><dd>{selectedTeam.goal}</dd></div>
              <div>
                <dt>{t('experts.catalog.detail.constraints')}</dt>
                <dd>{selectedTeam.constraints?.trim() === '' || selectedTeam.constraints === undefined
                  ? t('experts.catalog.detail.none')
                  : selectedTeam.constraints}
                </dd>
              </div>
              <div>
                <dt>{t('experts.catalog.detail.delivery')}</dt>
                <dd>{selectedTeam.deliveryRequirements}</dd>
              </div>
            </dl>
            {selectedTeam.members.length === 0 ? null : (
              <ul className={css.memberList}>
                {selectedTeam.members.map((member) => {
                  const row = findCatalogExpert(member, expertBySlug, expertByAgentId)
                  return (
                    <li key={member.expertAgentId} className={css.memberRow}>
                      <span className={css.memberName}>
                        {row === undefined
                          ? (member.expertSlug || member.expertAgentId)
                          : localizedExpertName(locale, row)}
                      </span>
                      <span className={css.memberDuty}>{member.duty}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </MarketsDialog>
      )}

    </div>
  )
}
