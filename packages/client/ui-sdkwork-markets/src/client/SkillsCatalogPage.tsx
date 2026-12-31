/**
 * The Skills tab: the skill market itself.
 *
 * One page owns the whole SkillHub surface — the featured row, the category
 * rail with its counts, the sort capsule, the card grid, the favourites page,
 * the detail drawer (description, versions with their security reports, the
 * open package), and every install action: install from the catalog, reinstall a
 * pinned version, enable/disable, uninstall, and import a package picked from
 * disk. Nothing here draws another plugin's panel; the Host half that makes all
 * of this real is `@deepseek-ai/dsh-sdkwork-skillhub`, reached through the
 * same-origin installer routes.
 *
 * Two data planes meet on this page and stay separate:
 *
 * - The **catalog** is the cloud one (the generated Skills app SDK), paged and
 *   filtered server-side by the search and category the reader picked.
 * - The **installed list** is this machine's (the Host installer's ledger and
 *   roots). A record is "installed" when its package key appears there, which
 *   is why the install action, the enable switch and the uninstall action all
 *   end by refreshing that one list instead of editing the catalog.
 *
 * Local imports join the same machine list: an imported package has no catalog
 * record, so it appears in the installed view with the name its own `SKILL.md`
 * declares.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import clsx from 'clsx'
import { Button, IconNewChatOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  FeaturedShelfRecord,
  PageInfo,
  SdkworkSkillsAppClient,
  SkillCategoryRecord,
  SkillInstallationRecord,
  SkillRecord,
} from '@sdkwork/skills-app-sdk'
import type { MarketsKey } from './locales.ts'
import { isAuthRequiredFailure } from './marketsAuth.ts'
import type {
  SkillhubDetail,
  SkillhubFavorite,
  SkillhubInstalledSkill,
  SkillhubLocalImport,
  SkillhubFilePayload,
} from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import { CheckPlateIcon, PlusIcon, RefreshIcon, SkillsIcon, StarIcon } from './icons.tsx'
import {
  CATALOG_PAGE_SIZE,
  classifyCatalogPage,
  mergeCatalogRows,
  readCatalogPage,
  type SkillCatalogPage,
} from './skillsCatalogPaging.ts'
import { supportsAutoPaging, useScrollSentinel } from './useScrollSentinel.ts'
import {
  orderInstallableArtifacts, skillCatalogKey, type SkillCatalogArtifact,
} from './skillArtifacts.ts'
import { marketErrorMessage } from './marketErrors.ts'
import {
  installedSkillDescription, installedSkillIdentity, type InstalledSkillIdentity, type SkillTryTarget,
} from './skillPrompts.ts'
import { MarketplaceTabs } from './MarketplaceTabs.tsx'
import {
  SkillInstallerError,
  fetchCategoryCounts,
  fetchSkillDetail,
  fetchSkillFile,
  installSkill as installLocalSkill,
  listFavorites,
  listInstalledSkills,
  setFavorite,
  setInstalledSkillEnabled,
  setSkillEnabled,
  uninstallInstalledSkill,
  importSkillFolder,
  importSkillPackage,
} from './skillsInstaller.ts'
import type { FeaturedShelfPayload } from '@sdkwork/featured-contracts'
import { InstalledSkillsView, type InstalledSkillItem } from './InstalledSkillsView.tsx'
import { SkillDetailSheet } from './SkillDetailSheet.tsx'
import { ImportSkillDialog, type SkillImportSelection } from './ImportSkillDialog.tsx'
import { MarketsSearch } from './MarketsSearch.tsx'
import css from './SkillsCatalogPage.module.css'

/** One curated entry on the featured row: a single skill or one member of a collection. */
interface FeaturedEntry {
  skill: SkillRecord
  /** Collection title when the entry came from a curated shelf. */
  shelfTitle?: string
  /** `collection` when the entry belongs to a curated collection. */
  shelfKind?: 'collection' | 'item'
}

/** Tag prefix the catalog mirror uses to carry a record's upstream install coordinate. */
const SOURCE_TAG_PREFIX = 'skillhub:'

/**
 * Read the upstream install coordinate a mirrored record carries.
 * The catalog stores it as a `skillhub:<handle>/<slug>` tag because the Skills
 * API record has no package key; seed records without it are not local-installable.
 */
function skillSource(skill: SkillRecord): string | undefined {
  const tag = skill.tags.find(entry => entry.startsWith(SOURCE_TAG_PREFIX))
  const coordinate = tag?.slice(SOURCE_TAG_PREFIX.length).trim()
  return coordinate === undefined || coordinate === '' ? undefined : `skillhub.${coordinate}`
}

/** Display tags, without the internal install-coordinate tag. */
function displayTags(skill: SkillRecord): readonly string[] {
  return skill.tags.filter(entry => !entry.startsWith(SOURCE_TAG_PREFIX))
}

/** The first stable identity a record has; it is what a favourite is stored by. */
function recordKey(skill: SkillRecord): string {
  return skill.id !== '' ? skill.id : skill.skillKey !== '' ? skill.skillKey : skill.packageId
}

/** The favourite a record saves: only the facts the shelf needs to redraw it. */
function favoriteOf(skill: SkillRecord): SkillhubFavorite {
  const packageKey = skillSource(skill)
  return {
    id: recordKey(skill),
    name: skill.name,
    summary: skill.summary?.trim() ?? '',
    version: skill.version,
    ...(packageKey === undefined ? {} : { packageKey }),
    addedAt: new Date().toISOString(),
  }
}

/**
 * Choose the artifact a catalog skill installs.
 *
 * A skill's `version` is the catalog revision (a monotonic bigint such as
 * `"1"`), while an artifact carries the published semantic label (`"1.0.0"`),
 * so an exact string match installs nothing even when the package is fully
 * published. Prefer the label that does match (a catalog that publishes
 * semantic revisions), otherwise take the newest published artifact; a
 * withdrawn or draft-only package has none and stays uninstallable.
 */
function pickInstallableArtifact(
  artifacts: readonly SkillCatalogArtifact[],
  skillVersion: string,
): SkillCatalogArtifact | undefined {
  return orderInstallableArtifacts(artifacts, skillVersion)[0]
}

type SkillsSort = 'comprehensive' | 'installs' | 'latest'
type SkillsTranslate = (key: MarketsKey, params?: Record<string, unknown>) => string

interface PageData<T> {
  items: T[]
  pageInfo: PageInfo
}

/**
 * How far the paged catalog has been read: the last page on screen, and
 * whether the server reported another one after it.
 */
interface CatalogPageState {
  /** The last page that was merged into the list. */
  page: number
  /** Whether a further page may exist. */
  hasMore: boolean
}

/** A catalog that has read nothing yet. */
const INITIAL_PAGE_STATE: CatalogPageState = { page: 0, hasMore: false }

/** A skills subpage's back control when the owning page supplied none. */
const NOOP = (): void => {}

type SkillsApi = SdkworkSkillsAppClient['skills']
type SkillPackageApi = SkillsApi['skillPackages']

/** Curated-shelf list callback of the Skills App API. */
export type FeaturedShelvesList = (
  params?: { scope?: 'skill' },
  options?: { signal?: AbortSignal },
) => Promise<{ items?: readonly FeaturedShelfRecord[] }>

/** Skills SDK callbacks used by the cloud catalog. */
export interface SkillsCatalogActions {
  listMarketplace: SkillsApi['marketplace']['list']
  listCategories: SkillsApi['skillCategories']['list']
  listInstallations: SkillsApi['skillInstallations']['list']
  listArtifacts: SkillPackageApi['artifacts']['list']
  createInstallation: SkillPackageApi['installations']['create']
  /**
   * Materialize one published artifact into this machine's skill root.
   *
   * The Host adapter resolves the artifact's source (ZIP upload, Drive file,
   * Drive folder, or Git path) and records the install under `catalogKey`.
   * Absent on an older adapter, which keeps the cloud-library-only path.
   */
  installArtifact?: (skill: SkillRecord, artifact: SkillCatalogArtifact) => Promise<SkillhubLocalImport>
  /** Cloud-library installation update (uninstall = `installStatus: 'removed'`). */
  updateInstallation?: SkillsApi['skillInstallations']['update']
  /** Curated shelves of the skills catalog; absent on clients without the route. */
  listFeaturedShelves?: FeaturedShelvesList
}


/**
 * Inputs for the BirdCoder cloud Skills catalog.
 *
 * The page header owns the catalog's search field and its add affordance, so
 * the query arrives as a prop; the installed and favourites pages are this
 * page's own views, because they read the machine's lists the header knows
 * nothing about.
 */
export interface SkillsCatalogPageProps {
  actions: SkillsCatalogActions
  searchQuery?: string
  locale: string
  t: SkillsTranslate
  /** Publish the installed count the header chip shows. */
  onInstalledCountChange: (count: number) => void
  /**
   * Publish how many skills the reader has starred. The favourites entry is a
   * header control beside the installed count, so the page owns only the data
   * and the header states the number beside it.
   */
  onFavoriteCountChange?: (count: number) => void
  /**
   * The favourites page is open. The page's owner keeps this switch because the
   * page replaces the whole column: while it is open the owner hides the
   * category row, so the page's back control is the only exit and the catalog
   * underneath keeps its query and category filter for the return.
   */
  favoritesOpen?: boolean
  /** The favourites page's back control was pressed. */
  onCloseFavorites?: () => void
  onClearSearch?: () => void
  onAdded: (name: string) => void
  onAddFailed: (detail?: string) => void
  /**
   * The catalog was rejected for lack of a usable sign-in. The surface answers
   * by swapping this page for its sign-in face, so the reader never sees the
   * gateway's credential message.
   */
  onAuthRequired?: () => void
  /**
   * A local skill package finished importing. The page reports it so the
   * surface can show the transient toast instead of an inline page notice; the
   * ledger and catalog refresh have already happened here.
   */
  onImported?: (imported: SkillhubLocalImport) => void
  /**
   * The reader chose "try it" on a catalog record: validate the skill against
   * the Host catalog, open a fresh conversation, and start it on this skill.
   *
   * The page does not invoke anything itself. Skill invocation belongs to the
   * conversation — the Host's pre-step boundary resolves the leading `/name`
   * into the skill's body — so this callback carries the record to the surface
   * that owns prompt dispatch, exactly as the market's other authored flows do.
   * Resolving `false` means the skill cannot be selected in the composer; the
   * page explains the failure instead of opening a dead draft.
   */
  onTrySkill?: (
    skill: SkillTryTarget,
    identity?: InstalledSkillIdentity,
  ) => boolean | void | Promise<boolean | void>
  /**
   * The reader chose "编辑" on one installed skill: hand its directory to a
   * fresh conversation, where the agent edits the installed files.
   */
  onEditInstalledSkill?: (item: InstalledSkillItem) => void
  /** The reader chose "打开文件夹" on one installed skill. */
  onOpenInstalledFolder?: (item: InstalledSkillItem) => void
  /**
   * The installed shelf is open. The page's owner keeps this switch because
   * the shelf is a page of its own: while it is open the owner hides the
   * category row, so the shelf's back control is the only exit and the catalog
   * underneath keeps its rows, filters and scroll.
   */
  installedOpen?: boolean
  /** The shelf's back control was pressed: the owner restores its page. */
  onCloseInstalled?: () => void
  /**
   * The header's import affordance was chosen. A counter rather than a boolean,
   * so two picks in a row are two openings: the page mounts the import dialog
   * while it is non-zero and stops on close.
   */
  importRequest?: number
}

const SORT_TABS: readonly { id: SkillsSort; label: MarketsKey }[] = [
  { id: 'comprehensive', label: 'skills.catalog.sort.comprehensive' },
  { id: 'installs', label: 'skills.catalog.sort.installs' },
  { id: 'latest', label: 'skills.catalog.sort.latest' },
]

/** The featured shelf shows one batch of five at a time, like the catalog row. */
const FEATURED_BATCH = 5

/**
 * The curated shelves of the skills catalog.
 *
 * Curation is its own model, and a service may not have adopted it yet: a
 * missing route answers nothing and the catalog falls back to its featured
 * records. Any other failure belongs to the catalog request and surfaces there.
 *
 * @param actions - the skills catalog actions.
 * @param signal - aborts with the catalog request.
 * @returns the shelves, or an empty list when the service has none.
 */
async function loadFeaturedShelves(
  actions: SkillsCatalogActions,
  signal: AbortSignal,
): Promise<FeaturedShelfPayload[]> {
  const list = actions.listFeaturedShelves
  if (list === undefined) return []
  try {
    const page = await list({ scope: 'skill' }, { signal })
    return (page.items ?? []).map(shelf => ({
      shelfCode: shelf.shelfCode,
      scope: 'skill',
      kind: shelf.kind === 'collection' ? 'collection' : 'item',
      title: shelf.title,
      description: shelf.description ?? undefined,
      artworkUrl: shelf.artworkUrl ?? undefined,
      sortOrder: shelf.sortOrder,
      items: shelf.items.map(item => ({
        itemKey: item.itemKey,
        sortOrder: item.sortOrder,
        installWithCollection: item.installWithCollection ?? true,
        displayName: item.displayName ?? undefined,
        displayDescription: item.displayDescription ?? undefined,
      })),
    }))
  } catch {
    return []
  }
}

async function loadAllPages<T>(
  loadPage: (page: number, signal: AbortSignal) => Promise<PageData<T>>,
  signal: AbortSignal,
): Promise<T[]> {
  const items: T[] = []
  for (let page = 1; ; page += 1) {
    const result = await loadPage(page, signal)
    items.push(...result.items)
    const hasMore = result.pageInfo.hasMore
      ?? (result.pageInfo.totalPages !== undefined && page < result.pageInfo.totalPages)
    if (!hasMore || result.items.length === 0) return items
  }
}

function countValue(value: string): number {
  const count = Number.parseInt(value, 10)
  return Number.isFinite(count) ? count : 0
}

function formatCount(value: string, locale: string): string {
  const count = countValue(value)
  try {
    return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(count)
  } catch {
    return String(count)
  }
}

function skillInitials(name: string): string {
  return Array.from(name.trim()).slice(0, 2).join('').toUpperCase()
}

/**
 * Stable tile tone for a skill name. The reference catalog colors each icon
 * tile so a row reads as distinct entries; the tone is a pure hash of the name,
 * so a card keeps its color across reloads and pages.
 */
function iconTone(name: string): string {
  let hash = 0
  for (const character of name) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 997
  return String(hash % 6)
}

function errorDetail(error: unknown): string {
  return marketErrorMessage(error)
}

/**
 * The name one installed record reads as in a report.
 * @param entry - the installed record.
 * @returns its slug, or its directory id when the slug is blank.
 */
function nameOfInstalled(entry: SkillhubInstalledSkill): string {
  return entry.slug.trim() === '' ? entry.id : entry.slug
}

function isActiveInstallation(installation: SkillInstallationRecord): boolean {
  return installation.installStatus !== 'removed'
}

function isInstalled(skill: SkillRecord, installations: readonly SkillInstallationRecord[]): boolean {
  return installations.some(installation =>
    isActiveInstallation(installation)
    && (installation.skillId === skill.id || installation.packageId === skill.packageId),
  )
}

/** The record is installed on this machine through the Host installer. */
function isLocallyInstalled(skill: SkillRecord, installed: readonly SkillhubInstalledSkill[]): boolean {
  return localInstallIn(installed, skill) !== undefined
}

/**
 * One record's install inside a ledger read.
 * @param entries - the ledger to search, which may be fresher than page state.
 * @param skill - the catalog record.
 * @returns its install, or undefined when that ledger does not list it.
 */
function localInstallIn(
  entries: readonly SkillhubInstalledSkill[],
  skill: SkillRecord,
): SkillhubInstalledSkill | undefined {
  const packageKey = skillSource(skill)
  if (packageKey !== undefined) return entries.find(entry => entry.packageKey === packageKey)
  const catalogKey = skillCatalogKey(skill)
  return entries.find(entry => entry.catalogKey === catalogKey)
}

/** Installed either locally (SkillHub) or in the cloud library (seed records). */
function isSkillInstalled(
  skill: SkillRecord,
  installations: readonly SkillInstallationRecord[],
  installed: readonly SkillhubInstalledSkill[],
  localArtifacts = false,
): boolean {
  if (isLocallyInstalled(skill, installed)) return true
  // An artifact-backed market skill is usable only after its files are in the
  // local skill root; a legacy cloud-only installation record is not enough.
  if (localArtifacts && skillSource(skill) === undefined) return false
  return isInstalled(skill, installations)
}

function countInstalled(
  skills: readonly SkillRecord[],
  installations: readonly SkillInstallationRecord[],
  installed: readonly SkillhubInstalledSkill[],
  localArtifacts = false,
): number {
  return skills.filter(skill => isSkillInstalled(skill, installations, installed, localArtifacts)).length
}

/** Where one record's installation lives, if anywhere. */
type InstallState = 'local-enabled' | 'local-disabled' | 'cloud'

/**
 * One catalog card. The featured row and the recommendation grid draw the same
 * anatomy — icon tile, name, two-line summary, actions, usage line — and the
 * featured variant additionally carries the curated shelf it came from.
 *
 * A card states its installation explicitly: an installed skill shows a
 * localized "已安装" (or "已停用") pill and swaps the add action for the press
 * this sheet is used for most — using the skill. Uninstalling is the rare press,
 * so it lives in the detail sheet and the installed page instead of on the card.
 * The star is the favourite toggle and is always present, installed or not:
 * curating a shelf and installing a skill are different intents.
 */
function SkillCard({
  skill, locale, t, installState, pending, canTry, favourite, featured,
  shelfTitle, shelfKind, onOpen, onInstall, onTry, onToggleFavourite,
}: {
  skill: SkillRecord
  locale: string
  t: SkillsTranslate
  installState?: InstallState
  pending: boolean
  /** Whether the install on this machine is live, which is what "try it" needs. */
  canTry: boolean
  favourite: boolean
  featured: boolean
  shelfTitle?: string
  shelfKind?: 'collection' | 'item'
  onOpen: () => void
  onInstall: () => void
  onTry: () => void
  onToggleFavourite: () => void
}) {
  const installed = installState !== undefined
  const disabled = installState === 'local-disabled'
  const installLabel = pending
    ? t('skills.catalog.adding')
    : t('skills.catalog.addAria', { name: skill.name })
  // The card is one target: a reader who clicks anywhere on it opened the
  // skill, not only one who hit the name. The name stays a real button so the
  // card is reachable from the keyboard, and every control inside the card
  // stops the click from bubbling — otherwise starring a card would also open
  // it, which is never what the press meant.
  const openFromCard = (event: MouseEvent): void => {
    if (event.defaultPrevented) return
    onOpen()
  }
  const inside = (action: () => void) => (event: MouseEvent) => {
    event.stopPropagation()
    action()
  }

  return (
    <article
      className={clsx(css.card, featured && css.featuredCard)}
      onClick={openFromCard}
      data-open-card=""
      data-skill-card={skill.id}
      data-skill-featured={featured ? '' : undefined}
      data-skill-installed={installState ?? undefined}
    >
      <div className={css.cardTop}>
        <span className={css.skillIcon} data-tone={iconTone(skill.name)} aria-hidden="true">
          {skillInitials(skill.name) || <SkillsIcon size={featured ? 22 : 18} />}
        </span>
        <div className={css.cardBody}>
          <button
            type="button"
            className={css.cardName}
            onClick={inside(onOpen)}
          >
            {skill.name}
          </button>
          {featured && shelfTitle !== undefined ? (
            <span className={css.cardShelf} data-shelf-kind={shelfKind ?? 'item'}>
              {shelfKind === 'collection'
                ? t('skills.catalog.collectionBadge', { title: shelfTitle })
                : shelfTitle}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className={clsx(css.favoriteButton, favourite && css.favoriteButtonOn)}
          aria-pressed={favourite}
          aria-label={t(favourite ? 'skills.favorites.remove' : 'skills.favorites.add', { name: skill.name })}
          data-favorite={favourite ? 'on' : 'off'}
          onClick={inside(onToggleFavourite)}
        >
          <StarIcon size={15} filled={favourite} />
        </button>
        {installed ? (
          canTry ? (
            <button
              type="button"
              className={css.cardTryAction}
              aria-label={t('skills.catalog.tryAria', { name: skill.name })}
              title={t('skills.catalog.tryHint')}
              data-skill-try=""
              onClick={inside(onTry)}
            >
              <IconNewChatOutlineRegular size={15} />
            </button>
          ) : null
        ) : (
          <button
            type="button"
            className={css.cardAction}
            aria-label={installLabel}
            title={installLabel}
            disabled={pending}
            onClick={inside(onInstall)}
          >
            {pending ? <span className={css.spinner} /> : <PlusIcon size={16} />}
          </button>
        )}
      </div>
      <p className={css.cardDescription}>{skill.summary?.trim() || t('skills.catalog.noDescription')}</p>
      <div className={css.cardMeta}>
        {installed ? (
          <span className={css.cardInstalledBadge} data-state={disabled ? 'disabled' : 'enabled'}>
            <CheckPlateIcon size={12} aria-hidden="true" />
            {disabled ? t('skills.catalog.disabledState') : t('skills.catalog.installed')}
          </span>
        ) : null}
        <span className={css.cardStat}>
          {t('skills.catalog.usageCount', { count: formatCount(skill.installCount, locale) })}
        </span>
        {skill.version.trim() === '' ? null : (
          <span className={clsx(css.cardStat, css.cardVersion)}>{t('skills.catalog.versionValue', { version: skill.version })}</span>
        )}
      </div>
    </article>
  )
}

/**
 * A category's record count, or nothing when the Host could not read it.
 *
 * The count is decoration on a chip that works without it, so an absent figure
 * draws nothing rather than a placeholder that would read as zero.
 * @param props - the count, when known, and the locale seat.
 * @returns the figure element, or null.
 */
function CategoryCount({ count, t }: { count: number | undefined; t: SkillsTranslate }) {
  if (count === undefined) return null
  return (
    <span className={css.categoryCount}>
      {t('skills.category.count', { count: String(count) })}
    </span>
  )
}

function CatalogSkeleton({ label }: { label: string }) {
  return (
    <div className={css.grid} role="status" aria-label={label}>
      {Array.from({ length: 10 }, (_, index) => (
        <div key={index} className={css.skeletonCard} aria-hidden="true">
          <span className={css.skeletonIcon} />
          <span className={css.skeletonLine} />
          <span className={clsx(css.skeletonLine, css.skeletonShort)} />
          <span className={css.skeletonLine} />
        </div>
      ))}
    </div>
  )
}

/** Cloud Skills catalog with featured, category, sort, detail, and add views. */
export function SkillsCatalogPage({
  actions,
  searchQuery = '',
  locale,
  t,
  onInstalledCountChange,
  onFavoriteCountChange,
  favoritesOpen = false,
  onCloseFavorites,
  onClearSearch,
  onAdded,
  onAddFailed,
  onImported,
  onTrySkill,
  onEditInstalledSkill,
  onOpenInstalledFolder,
  installedOpen = false,
  onCloseInstalled,
  importRequest = 0,
  onAuthRequired,
}: SkillsCatalogPageProps) {
  const [debouncedQuery, setDebouncedQuery] = useState(searchQuery.trim())
  const [categoryCode, setCategoryCode] = useState('')
  const [sort, setSort] = useState<SkillsSort>('comprehensive')
  // The rows already on screen, in catalog order, and the page that produced
  // them. A new filter starts a new list; the reader's scroll extends it.
  const [skills, setSkills] = useState<readonly SkillRecord[]>([])
  const [pageState, setPageState] = useState<CatalogPageState>(INITIAL_PAGE_STATE)
  // The catalog's taxonomy and the cloud-library installations. They are one
  // read each and are not paged, so they load beside the first page.
  const [categories, setCategories] = useState<readonly SkillCategoryRecord[]>([])
  const [installations, setInstallations] = useState<readonly SkillInstallationRecord[]>([])
  const [featuredShelves, setFeaturedShelves] = useState<readonly FeaturedShelfPayload[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A failure while appending: the rows on screen stay, and the footer offers
  // the retry that reads the same page again.
  const [moreError, setMoreError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [featuredOffset, setFeaturedOffset] = useState(0)
  const [selectedSkill, setSelectedSkill] = useState<SkillRecord | null>(null)
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<string | null>(null)
  // Local (SkillHub) installs: the Host holds the files and reports what it
  // holds, so this list is the page's only statement of "installed on this
  // machine". Cloud-library records from the seed catalog keep their own flow.
  const [installed, setInstalled] = useState<readonly SkillhubInstalledSkill[]>([])
  // A user-defined install has no catalog row to describe it, so its card
  // reads the description from the installed SKILL.md while the shelf is open.
  const [installedSummaries, setInstalledSummaries] = useState<Readonly<Record<string, string>>>({})
  // A batch write is one request per row; this blocks a second batch while the
  // current one settles.
  const [batchBusy, setBatchBusy] = useState(false)
  const [installingKeys, setInstallingKeys] = useState<ReadonlySet<string>>(new Set())
  // The drawer reads on demand. Its overview is the body it opens on, so a
  // card click reads the package's own SKILL.md; the upstream detail behind the
  // version and file tabs is read when the reader opens one of those tabs.
  // Each body owns its loading and failure state, so one slow or failed read
  // never blanks the other.
  const [overview, setOverview] = useState<SkillhubFilePayload | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(false)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [detail, setDetail] = useState<SkillhubDetail | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  // A file preview is a second read of whatever row the reader picked, so it
  // keeps its own state and survives the overview's failure.
  const [preview, setPreview] = useState<{
    readonly from: string
    readonly path: string
    readonly text: string
    readonly truncated: boolean
    readonly loading: boolean
  } | null>(null)
  // Which opening of the sheet a read belongs to. A read can settle after the
  // reader closed the sheet or opened another card, and only the newest
  // subject may write its answer into the sheet's state.
  const sheetSubject = useRef(0)
  // The upstream detail is one request; this keeps a second tab press from
  // asking for it again while the first answer is still in flight.
  const detailPending = useRef(false)
  const [installNotice, setInstallNotice] = useState<string | null>(null)
  // Favourites and category counts are machine-side facts read from the Host
  // installer routes; both are optional (an older Host answers nothing) and
  // both degrade to "not curated" / "no count" rather than blocking the page.
  const [favorites, setFavorites] = useState<readonly SkillhubFavorite[]>([])
  const [favoriteQuery, setFavoriteQuery] = useState('')
  const [categoryCounts, setCategoryCounts] = useState<Readonly<Record<string, number>>>({})
  const [localBusyId, setLocalBusyId] = useState<string | undefined>(undefined)
  // The import dialog is page state: the header trigger is the page's own
  // affordance, and a package that lands is this page's shelf row.
  const [importOpen, setImportOpen] = useState(false)
  const installedRef = useRef<readonly SkillhubInstalledSkill[]>([])
  const localArtifacts = actions.installArtifact !== undefined
  // The focus refresh runs from a mount-only effect, so it reads the current
  // catalog through refs instead of the first render's closure.
  const catalogRef = useRef<readonly SkillRecord[]>([])
  const installationsRef = useRef<readonly SkillInstallationRecord[]>([])
  const pendingIdsRef = useRef(new Set<string>())
  const favoriteIdsRef = useRef(new Set<string>())
  const actionControllers = useRef(new Set<AbortController>())
  // Append requests in flight, and the guard that keeps one sighting of the
  // scroll sentinel from reading the same page twice. A ref rather than state:
  // the decision is made inside `loadMore` before any render sees it.
  const moreControllers = useRef(new Set<AbortController>())
  const inFlight = useRef(false)
  /** The rows currently on screen, for callbacks that commit derived counts. */
  const skillsRef = useRef<readonly SkillRecord[]>([])
  /** How far the list has been read, readable without waiting for a render. */
  const pageRef = useRef<CatalogPageState>(INITIAL_PAGE_STATE)
  // The header chip's reporter: a latest-callback ref keeps the load effect off
  // a dependency that an inline callback would re-create on every render.
  const reportInstalledCount = useRef(onInstalledCountChange)
  useEffect(() => { reportInstalledCount.current = onInstalledCountChange })
  // The header chip states a fact derived from two independently loaded lists,
  // so it is published only once both have landed. Reporting from either
  // promise alone made the chip read zero while the other list was in flight.
  const firstPageLandedRef = useRef(false)
  const installationsLandedRef = useRef(false)
  const publishInstalledCount = useCallback((): void => {
    if (!firstPageLandedRef.current || !installationsLandedRef.current) return
    reportInstalledCount.current?.(countInstalled(
      catalogRef.current, installationsRef.current, installedRef.current, localArtifacts,
    ))
  }, [localArtifacts])
  const favoriteIds = useMemo(() => new Set(favorites.map(entry => entry.id)), [favorites])
  // The header's favourites chip states this count, so the page publishes it
  // whenever a star changes — the same latest-callback shape as the installed
  // count above, keeping the load effect off an inline callback.
  const reportFavoriteCount = useRef(onFavoriteCountChange)
  useEffect(() => { reportFavoriteCount.current = onFavoriteCountChange })
  useEffect(() => { reportFavoriteCount.current?.(favorites.length) }, [favorites.length])
  useEffect(() => {
    if (!favoritesOpen) setFavoriteQuery('')
  }, [favoritesOpen])

  useEffect(() => {
    let active = true
    const load = () => {
      void listInstalledSkills().then((skills) => {
        if (!active) return
        installedRef.current = skills
        setInstalled(skills)
        publishInstalledCount()
      }).catch(() => {
        // A composition without the installer host keeps the cloud-library flow.
      })
      void listFavorites().then((entries) => {
        if (!active) return
        favoriteIdsRef.current = new Set(entries.map(entry => entry.id))
        setFavorites(entries)
      }).catch(() => {
        // Favourites are a convenience; a Host without the route keeps none.
      })
      void fetchCategoryCounts().then((counts) => {
        if (!active) return
        setCategoryCounts(counts)
      }).catch(() => {
        // A count is decoration: the category chips stay usable without it.
      })
    }
    load()
    // Another tab, a CLI install, or the detail dialog can change the ledger
    // while this page stays mounted; re-read it when the page regains focus so
    // the cards do not keep advertising an installation that no longer exists.
    const onVisibility = () => { if (document.visibilityState === 'visible') load() }
    window.addEventListener('focus', load)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      window.removeEventListener('focus', load)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => {
    if (!installedOpen) return
    const missing = installed.filter(entry =>
      entry.packageKey === '' && installedSummaries[entry.id] === undefined)
    if (missing.length === 0) return
    let active = true
    void Promise.all(missing.map(async (entry) => {
      try {
        const file = await fetchSkillFile({ id: entry.id })
        const summary = installedSkillDescription(file.text)
        return summary === undefined ? undefined : { id: entry.id, summary }
      } catch {
        return undefined
      }
    })).then((results) => {
      if (!active) return
      setInstalledSummaries((current) => {
        const next = { ...current }
        let changed = false
        for (const result of results) {
          if (result === undefined || next[result.id] === result.summary) continue
          next[result.id] = result.summary
          changed = true
        }
        return changed ? next : current
      })
    })
    return () => { active = false }
  }, [installed, installedOpen, installedSummaries])

  useEffect(() => {
    const timeout = window.setTimeout(() => { setDebouncedQuery(searchQuery.trim()) }, 250)
    return () => { window.clearTimeout(timeout) }
  }, [searchQuery])

  useEffect(() => () => {
    for (const controller of actionControllers.current) controller.abort()
    actionControllers.current.clear()
    // An append still in flight is aborted with the page: a request nobody can
    // render must not keep the reader's scroll alive after they left.
    for (const controller of moreControllers.current) controller.abort()
    moreControllers.current.clear()
  }, [])

  // A new request (a counter tick) opens the dialog; the initial render's `0`
  // is not a request, so the dialog starts closed.
  const seenImportRequest = useRef(importRequest)
  useEffect(() => {
    if (importRequest === seenImportRequest.current) return
    seenImportRequest.current = importRequest
    setImportOpen(true)
  }, [importRequest])

  // The filter is the identity of the list. A filter change restarts paging at
  // page 1 *during render*, so the fetch effect below never fires a page number
  // left over from the previous filter — an effect would let that stale request
  // out and merge another filter's rows into the new list. The favourites page
  // reads the whole catalog, so it ignores the market's query and category
  // while keeping both for the return trip.
  const effectiveQuery = favoritesOpen ? '' : debouncedQuery
  const effectiveCategoryCode = favoritesOpen ? '' : categoryCode
  const requestKey = `${effectiveQuery}\u0000${effectiveCategoryCode}`
  const [renderedRequestKey, setRenderedRequestKey] = useState(requestKey)
  if (renderedRequestKey !== requestKey) {
    setRenderedRequestKey(requestKey)
    pageRef.current = INITIAL_PAGE_STATE
    setPageState(INITIAL_PAGE_STATE)
  }

  /** Read one page of the current filter. */
  const readPage = useCallback(async (pageNumber: number, signal: AbortSignal): Promise<SkillCatalogPage> => {
    return readCatalogPage((page, inner) => actions.listMarketplace({
      page,
      pageSize: CATALOG_PAGE_SIZE,
      ...(effectiveQuery === '' ? {} : { q: effectiveQuery }),
      ...(effectiveCategoryCode === '' ? {} : { categoryCode: effectiveCategoryCode }),
    }, { signal: inner }), pageNumber, signal)
  }, [actions, effectiveQuery, effectiveCategoryCode])

  /**
   * Read page 1 and the catalog's unpaged companions.
   *
   * The rows replace the list, so a search, a category press, a retry and a
   * reload all land on the same entry point. The taxonomy and the cloud-library
   * installations are read beside it: the category strip and the installed
   * badges must not wait for the reader to scroll any further.
   */
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setError(null)
    setMoreError(null)
    // A new filter starts a new page: neither list is authoritative until the
    // first page and the cloud ledger land again.
    firstPageLandedRef.current = false
    installationsLandedRef.current = false

    // The catalog's first page decides when the grid can render; the category
    // strip, the installed ledger and the featured shelves fill in beside it.
    // Waiting on all four used to hold the whole page behind the slowest one.
    readPage(1, controller.signal).then((firstPage) => {
      if (!active) return
      const rows = mergeCatalogRows([], firstPage.items, 1)
      const settled: CatalogPageState = { page: 1, hasMore: classifyCatalogPage(firstPage, 1) === 'has-more' }
      skillsRef.current = rows
      catalogRef.current = rows
      pageRef.current = settled
      setSkills(rows)
      setPageState(settled)
      setLoading(false)
      firstPageLandedRef.current = true
      publishInstalledCount()
    }).catch((cause: unknown) => {
      if (!active) return
      // A rejected credential is a sign-in prompt, not a catalog failure.
      if (onAuthRequired !== undefined && isAuthRequiredFailure(cause)) {
        onAuthRequired()
        setLoading(false)
        return
      }
      const detail = errorDetail(cause)
      setError(detail === '' ? null : detail)
      setLoading(false)
    })

    void loadAllPages((page, signal) => actions.listCategories({ page, pageSize: 200, categoryType: 'skill_market' }, { signal }), controller.signal)
      .then((categoryRows) => {
        if (!active) return
        setCategories(categoryRows
          .filter(category => category.visible && category.status === 1 && category.categoryType === 'skill_market')
          .slice()
          .sort((left, right) => left.sortWeight - right.sortWeight))
      })
      .catch(() => {
        // An unreadable taxonomy narrows the filter chips, never the catalog.
      })

    void loadAllPages((page, signal) => actions.listInstallations({ page, pageSize: 200 }, { signal }), controller.signal)
      .then((installationRows) => {
        if (!active) return
        const current = installationRows.filter(isActiveInstallation)
        installationsRef.current = current
        installationsLandedRef.current = true
        setInstallations(current)
        // Commit the header fact together with the data it is derived from.
        publishInstalledCount()
      })
      .catch(() => {
        // The cloud library's own ledger is optional; the local ledger still marks rows.
      })

    void loadFeaturedShelves(actions, controller.signal)
      .then((shelves) => {
        if (!active) return
        setFeaturedShelves(shelves)
      })
      .catch(() => {
        // No curated shelf is a supported deployment, not a failure.
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [actions, readPage, reloadNonce])

  /**
   * Append the page after the one on screen.
   *
   * Wired to the scroll sentinel as well as the fallback control, so paging is
   * one continuous scroll. The guard is what keeps it to one request: the
   * sentinel can fire repeatedly while a page is in flight.
   */
  const loadMore = useCallback((): void => {
    const current = pageRef.current
    if (!current.hasMore || inFlight.current) return
    const next = current.page + 1
    inFlight.current = true
    const controller = new AbortController()
    moreControllers.current.add(controller)
    setLoadingMore(true)
    setMoreError(null)
    void readPage(next, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      setSkills(currentRows => mergeCatalogRows(currentRows, page.items, next))
      const advanced: CatalogPageState = { page: next, hasMore: classifyCatalogPage(page, next) === 'has-more' }
      pageRef.current = advanced
      setPageState(advanced)
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return
      if (onAuthRequired !== undefined && isAuthRequiredFailure(cause)) {
        onAuthRequired()
        return
      }
      const detail = errorDetail(cause)
      setMoreError(detail === '' ? null : detail)
    }).finally(() => {
      moreControllers.current.delete(controller)
      inFlight.current = false
      if (!controller.signal.aborted) setLoadingMore(false)
    })
  }, [readPage, onAuthRequired])

  /** Read the page that failed to append again. */
  const retryMore = useCallback((): void => {
    setMoreError(null)
    loadMore()
  }, [loadMore])

  // The scroll sentinel hangs below the grid; `useScrollSentinel` owns the only
  // imperative part (watching that node), so this component stays a projection
  // of its state.
  const catalogRoot = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  // The favourites page only pages on request when saved favourites are still
  // missing from the catalog rows, so a short list never loops through the
  // rest of the catalog behind the reader's back.
  const autoPaging = useMemo(() => supportsAutoPaging() && !favoritesOpen, [favoritesOpen])
  useScrollSentinel({
    sentinel,
    root: catalogRoot,
    hasMore: pageState.hasMore && !favoritesOpen,
    loading: loadingMore || loading,
    failed: moreError !== null,
    onReach: loadMore,
  })

  const hasMore = pageState.hasMore
  catalogRef.current = skills
  skillsRef.current = skills
  installationsRef.current = installations
  const installedByKey = useMemo(() => {
    const byKey = new Map<string, SkillhubInstalledSkill>()
    for (const entry of installed) {
      if (entry.packageKey !== '') byKey.set(entry.packageKey, entry)
      if (entry.catalogKey !== undefined && entry.catalogKey !== '') byKey.set(entry.catalogKey, entry)
    }
    return byKey
  }, [installed])
  /**
   * The ledger rows with the catalog's reading of them: the display name, the
   * one-line description, and whether the files came from a market package.
   *
   * A record the loaded catalog page no longer lists keeps its ledger slug and
   * no description — the install is still real, so nothing is hidden for lack of
   * a catalog row.
   */
  const installedItems = useMemo<readonly InstalledSkillItem[]>(() => {
    const byPackageKey = new Map<string, SkillRecord>()
    for (const skill of skills) {
      const packageKey = skillSource(skill)
      if (packageKey !== undefined) byPackageKey.set(packageKey, skill)
      byPackageKey.set(skillCatalogKey(skill), skill)
    }
    return installed.map((entry) => {
      const key = entry.packageKey !== '' ? entry.packageKey : entry.catalogKey
      const record = key === undefined || key === '' ? undefined : byPackageKey.get(key)
      const catalogName = record?.name.trim() ?? ''
      const catalogSummary = record?.summary?.trim() ?? ''
      const localSummary = record === undefined ? installedSummaries[entry.id] ?? '' : ''
      return {
        entry,
        name: catalogName === '' ? nameOfInstalled(entry) : catalogName,
        summary: catalogSummary === '' ? (localSummary === '' ? undefined : localSummary) : catalogSummary,
        fromMarket: entry.packageKey !== '' || (entry.catalogKey !== undefined && entry.catalogKey !== ''),
      }
    })
  }, [installed, installedSummaries, skills])

  /** Local installation state for one record, when it is locally installed. */
  const localInstallOf = (skill: SkillRecord): SkillhubInstalledSkill | undefined => {
    const packageKey = skillSource(skill)
    return installedByKey.get(packageKey ?? skillCatalogKey(skill))
  }

  /** SkillHub package key of the open detail, when the record installs from SkillHub. */
  const selectedSource = selectedSkill === null ? undefined : skillSource(selectedSkill)

  /** Cloud-library installation record for one catalog record, when it has one. */
  const installationOf = (skill: SkillRecord): SkillInstallationRecord | undefined =>
    installations.find(installation =>
      isActiveInstallation(installation)
      && (installation.skillId === skill.id || installation.packageId === skill.packageId),
    )

  /** What the card states about this record, if anything. */
  const installStateOf = (skill: SkillRecord): InstallState | undefined => {
    const local = localInstallOf(skill)
    if (local !== undefined) return local.enabled ? 'local-enabled' : 'local-disabled'
    if (localArtifacts && skillSource(skill) === undefined) return undefined
    return installationOf(skill) === undefined ? undefined : 'cloud'
  }

  const visibleSkills = useMemo(() => {
    return skills.slice().sort((left, right) => {
      if (sort === 'installs') return countValue(right.installCount) - countValue(left.installCount)
      if (sort === 'latest') return Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
      return Number(right.featured) - Number(left.featured)
    })
  }, [skills, sort])

  const favoriteSkills = useMemo(
    () => visibleSkills.filter(skill => favoriteIds.has(recordKey(skill))),
    [favoriteIds, visibleSkills],
  )
  const favoriteNeedle = favoriteQuery.trim().toLowerCase()
  const displayedSkills = useMemo(() => {
    if (!favoritesOpen) return visibleSkills
    if (favoriteNeedle === '') return favoriteSkills
    return favoriteSkills.filter(skill =>
      skill.name.toLowerCase().includes(favoriteNeedle)
      || (skill.summary ?? '').toLowerCase().includes(favoriteNeedle)
      || skill.tags.some(tag => tag.toLowerCase().includes(favoriteNeedle)))
  }, [favoriteNeedle, favoriteSkills, favoritesOpen, visibleSkills])

  // A query answers "where is this skill", so the page shows what matched and
  // nothing else: the curated shelf would repeat rows the result grid already
  // holds, so it steps aside while the reader is looking for one record.
  const searching = !favoritesOpen && debouncedQuery !== ''

  // 精选技能 draws one batch of five cards and "换一批" advances the window. The
  // row mixes both curated kinds: collections contribute their member skills
  // (each card carries its collection badge), while uncurated catalogs fall back
  // to the records' own `featured` flag.
  const featuredEntries = useMemo<readonly FeaturedEntry[]>(() => {
    const records: readonly SkillRecord[] = skills
    const byKey = new Map<string, SkillRecord>()
    for (const skill of records) {
      byKey.set(skill.id, skill)
      byKey.set(skill.packageKey, skill)
      byKey.set(skill.packageId, skill)
      byKey.set(skill.skillKey, skill)
      const coordinate = skillSource(skill)
      if (coordinate !== undefined) byKey.set(coordinate, skill)
    }
    const entries: FeaturedEntry[] = []
    const seen = new Set<string>()
    const curated = [...featuredShelves].sort((left, right) => left.sortOrder - right.sortOrder)
    for (const shelf of curated) {
      for (const item of [...shelf.items].sort((left, right) => left.sortOrder - right.sortOrder)) {
        const skill = byKey.get(item.itemKey)
        if (skill === undefined || seen.has(skill.id)) continue
        seen.add(skill.id)
        entries.push({
          skill,
          shelfTitle: shelf.title,
          shelfKind: shelf.kind === 'collection' ? 'collection' : 'item',
        })
      }
    }
    if (entries.length > 0) return entries
    for (const skill of records.filter(record => record.featured)) {
      if (seen.has(skill.id)) continue
      seen.add(skill.id)
      entries.push({ skill })
    }
    return entries
  }, [featuredShelves, skills])

  const featuredItems = useMemo(() => {
    if (featuredEntries.length <= FEATURED_BATCH) return featuredEntries
    const start = featuredOffset % featuredEntries.length
    return Array.from(
      { length: Math.min(FEATURED_BATCH, featuredEntries.length) },
      (_, index) => featuredEntries[(start + index) % featuredEntries.length],
    )
  }, [featuredEntries, featuredOffset])

  const showAnotherBatch = () => {
    setFeaturedOffset(current => (current + FEATURED_BATCH) % Math.max(featuredEntries.length, 1))
  }

  /**
   * Install one marketplace artifact into the local skill root.
   *
   * Every published candidate is tried in policy order: a ZIP-backed source
   * first, then Git, then a Drive folder. A source that cannot be downloaded or
   * fails validation does not hide the next configured method.
   * @returns the successful artifact and import, or undefined when no published artifact exists.
   */
  const installLocalArtifactSkill = async (
    skill: SkillRecord,
    signal: AbortSignal,
  ): Promise<{ artifact: SkillCatalogArtifact; imported: SkillhubLocalImport } | undefined> => {
    const installArtifact = actions.installArtifact
    /* v8 ignore next -- callers only take this path when the adapter supplies the capability */
    if (installArtifact === undefined) return undefined
    const artifacts = await loadAllPages(
      (page, pageSignal) => actions.listArtifacts(skill.packageId, { page, pageSize: 20 }, { signal: pageSignal }),
      signal,
    )
    const candidates = orderInstallableArtifacts(artifacts, skill.version)
    if (candidates.length === 0) {
      setNotice(t('skills.catalog.missingArtifact', { version: skill.version }))
      return undefined
    }
    let lastError: unknown
    for (const artifact of candidates) {
      if (signal.aborted) throw new Error('aborted')
      try {
        const imported = await installArtifact(skill, artifact)
        return { artifact, imported }
      } catch (error) {
        lastError = error
      }
    }
    throw lastError ?? new Error('no skill artifact could be installed')
  }

  const addSkill = async (skill: SkillRecord) => {
    if (
      pendingIdsRef.current.has(skill.id)
      || (!localArtifacts && isSkillInstalled(skill, installations, installedRef.current))
    ) return
    pendingIdsRef.current.add(skill.id)
    setPendingIds(new Set(pendingIdsRef.current))
    setNotice(null)
    const controller = new AbortController()
    actionControllers.current.add(controller)

    try {
      if (actions.installArtifact !== undefined) {
        const installed = await installLocalArtifactSkill(skill, controller.signal)
        if (installed === undefined) return
        await refreshInstalled()
        let nextInstallations = installations
        const existingInstallation = installationOf(skill)
        if (existingInstallation === undefined) {
          const installation = await actions.createInstallation(
            skill.packageId,
            { artifactId: installed.artifact.id },
            { signal: controller.signal },
          )
          nextInstallations = [...installations, installation]
          setInstallations(nextInstallations)
        } else if (
          existingInstallation.artifactId !== installed.artifact.id
          && actions.updateInstallation !== undefined
        ) {
          const installation = await actions.updateInstallation(
            existingInstallation.id,
            {
              expectedVersion: existingInstallation.version,
              installStatus: 'installed',
              artifactId: installed.artifact.id,
            },
            { signal: controller.signal },
          )
          nextInstallations = installations.map(entry =>
            entry.id === installation.id ? installation : entry)
          setInstallations(nextInstallations)
        }
        reportInstalledCount.current(countInstalled(
          skills, nextInstallations, installedRef.current, localArtifacts,
        ))
        setInstallNotice(t('skills.catalog.installDone', { name: skill.name }))
        onAdded(skill.name)
        return
      }
      const artifacts = await loadAllPages(
        (page, signal) => actions.listArtifacts(skill.packageId, { page, pageSize: 20 }, { signal }),
        controller.signal,
      )
      const artifact = pickInstallableArtifact(artifacts, skill.version)
      if (artifact === undefined) {
        setNotice(t('skills.catalog.missingArtifact', { version: skill.version }))
        return
      }
      const installation = await actions.createInstallation(
        skill.packageId,
        { artifactId: artifact.id },
        { signal: controller.signal },
      )
      // The add is a commit point for the cloud-library list too: a card reads
      // its installed pill from the same records this page holds.
      setInstallations(current => [...current, installation])
      // The add is a commit point for the header fact too: the new installation
      // is counted before the toast reports success.
      reportInstalledCount.current(countInstalled(
        skills, [...installations, installation], installedRef.current, localArtifacts,
      ))
      onAdded(skill.name)
    } catch (error) {
      if (!controller.signal.aborted) {
        const detail = marketErrorMessage(error)
        if (detail === '') onAddFailed()
        else onAddFailed(detail)
      }
    } finally {
      actionControllers.current.delete(controller)
      pendingIdsRef.current.delete(skill.id)
      setPendingIds(new Set(pendingIdsRef.current))
    }
  }

  const clearFilters = useCallback(() => {
    setCategoryCode('')
    onClearSearch?.()
  }, [onClearSearch])
  const clearFavoriteSearch = useCallback((): void => {
    setFavoriteQuery('')
  }, [])

  /** Re-read the Host ledger and publish the header count it implies. */
  const refreshInstalled = async (skillsForCount: readonly SkillRecord[] = skills): Promise<void> => {
    const next = await listInstalledSkills()
    installedRef.current = next
    setInstalled(next)
    reportInstalledCount.current(countInstalled(skillsForCount, installations, next, localArtifacts))
  }

  const installFailure = (error: unknown): void => {
    const failure = error instanceof SkillInstallerError ? error : undefined
    if (failure?.code === 'unsupported-coordinate') {
      setNotice(t('skills.catalog.installUnsupported'))
      return
    }
    const detail = marketErrorMessage(error)
    setNotice(detail === '' ? t('skills.catalog.installFailed') : t('install.failed', { detail }))
  }

  /** Install a SkillHub record into the Harness skill root through the Host. */
  const installFromSkillHub = async (skill: SkillRecord, version?: string): Promise<void> => {
    const packageKey = skillSource(skill)
    if (packageKey === undefined || installingKeys.has(packageKey)) return
    setInstallingKeys(current => new Set(current).add(packageKey))
    setInstallNotice(null)
    setNotice(null)
    try {
      await installLocalSkill(packageKey, version)
      setInstallNotice(t('skills.catalog.installDone', { name: skill.name }))
      await refreshInstalled()
    } catch (error) {
      installFailure(error)
    } finally {
      setInstallingKeys((current) => {
        const next = new Set(current)
        next.delete(packageKey)
        return next
      })
    }
  }

  /** Enable or disable an installed skill by moving its directory. */
  const toggleInstalled = async (skill: SkillRecord, enabled: boolean): Promise<void> => {
    const local = localInstallOf(skill)
    const packageKey = skillSource(skill)
    if (local === undefined && packageKey === undefined) return
    setNotice(null)
    try {
      if (local === undefined) {
        /* v8 ignore next -- the package key check above makes this unreachable */
        if (packageKey === undefined) return
        await setSkillEnabled(packageKey, enabled)
      } else {
        await setInstalledSkillEnabled(local, enabled)
      }
      setInstallNotice(enabled ? t('skills.catalog.skillEnabled') : t('skills.catalog.skillDisabled'))
      await refreshInstalled()
    } catch (error) {
      installFailure(error)
    }
  }

  /** Toggle one local (non-catalog) install by moving its directory. */
  const toggleLocalEntry = async (entry: SkillhubInstalledSkill, enabled: boolean): Promise<void> => {
    setNotice(null)
    setLocalBusyId(entry.id)
    try {
      // The row may be a local package with no catalog coordinate; the address
      // follows whatever the ledger holds.
      await setInstalledSkillEnabled(entry, enabled)
      setInstallNotice(enabled ? t('skills.catalog.skillEnabled') : t('skills.catalog.skillDisabled'))
      await refreshInstalled()
    } catch (error) {
      installFailure(error)
    } finally {
      setLocalBusyId(undefined)
    }
  }

  /** Remove one local install by its package key or its directory id. */
  const removeLocalEntry = async (entry: SkillhubInstalledSkill): Promise<void> => {
    setNotice(null)
    setLocalBusyId(entry.id)
    try {
      // A package managed by the ledger is addressed by its catalog key; every
      // other install — an imported bundle, a directory someone copied in — is
      // addressed by the directory id the ledger reports.
      await uninstallInstalledSkill(entry)
      setInstallNotice(null)
      await refreshInstalled()
    } catch (error) {
      installFailure(error)
    } finally {
      setLocalBusyId(undefined)
    }
  }

  /**
   * Apply one state to a batch of installs.
   *
   * One request per row: the Host route addresses a single install, and the
   * rows are independent filesystem moves. A failure is reported per row, so a
   * batch that half-succeeded reads honestly — the rows that moved stay moved,
   * and the names that did not are named.
   * @param entries - the installs to write.
   * @param enabled - the state to apply.
   */
  const setEnabledForMany = async (
    entries: readonly SkillhubInstalledSkill[],
    enabled: boolean,
  ): Promise<void> => {
    if (entries.length === 0) return
    setNotice(null)
    setInstallNotice(null)
    setBatchBusy(true)
    const failures: string[] = []
    try {
      for (const entry of entries) {
        try {
          await setInstalledSkillEnabled(entry, enabled)
        } catch {
          failures.push(nameOfInstalled(entry))
        }
      }
    } finally {
      setBatchBusy(false)
      await refreshInstalled().catch(() => {})
    }
    if (failures.length === 0) {
      setInstallNotice(enabled ? t('skills.catalog.skillEnabled') : t('skills.catalog.skillDisabled'))
      return
    }
    setNotice(t('skills.installed.partialFailure', { count: String(failures.length), names: failures.join('、') }))
  }

  /**
   * Remove a batch of installs.
   * @param entries - the installs to remove.
   */
  const uninstallMany = async (entries: readonly SkillhubInstalledSkill[]): Promise<void> => {
    if (entries.length === 0) return
    setNotice(null)
    setInstallNotice(null)
    setBatchBusy(true)
    const failures: string[] = []
    try {
      for (const entry of entries) {
        try {
          await uninstallInstalledSkill(entry)
        } catch {
          failures.push(nameOfInstalled(entry))
        }
      }
    } finally {
      setBatchBusy(false)
      await refreshInstalled().catch(() => {})
    }
    if (failures.length === 0) return
    setNotice(t('skills.installed.partialFailure', { count: String(failures.length), names: failures.join('、') }))
  }

  /** Add or remove one favourite; the star renders the Host's answer. */
  const toggleFavorite = async (skill: SkillRecord): Promise<void> => {
    const key = recordKey(skill)
    const on = !favoriteIdsRef.current.has(key)
    setNotice(null)
    try {
      const next = await setFavorite(favoriteOf(skill), on)
      favoriteIdsRef.current = new Set(next.map(entry => entry.id))
      setFavorites(next)
    } catch (error) {
      const failure = marketErrorMessage(error)
      setNotice(failure === '' ? t('skills.catalog.addFailed') : failure)
    }
  }

  /**
   * Remove the installation behind one card.
   *
   * A Host install is deleted from disk and its ledger row; a cloud-library
   * record is updated to `removed`, which is the app API's uninstall. Both paths
   * end by refreshing what the card reads, so the add action comes back.
   */
  const uninstallFromCard = async (skill: SkillRecord): Promise<void> => {
    const local = localInstallOf(skill)
    const cloud = installationOf(skill)
    setNotice(null)
    let localRemoved = false
    try {
      if (local !== undefined) {
        await uninstallInstalledSkill(local)
        localRemoved = true
        if (cloud !== undefined) {
          const update = actions.updateInstallation
          if (update !== undefined) {
            await update(cloud.id, { expectedVersion: cloud.version, installStatus: 'removed' })
          }
        }
        setInstallNotice(null)
        if (cloud !== undefined) setReloadNonce(value => value + 1)
      } else if (cloud !== undefined) {
        const update = actions.updateInstallation
        if (update === undefined) {
          setNotice(t('skills.catalog.uninstallUnavailable'))
          return
        }
        await update(cloud.id, { expectedVersion: cloud.version, installStatus: 'removed' })
        setInstallNotice(null)
        setReloadNonce(value => value + 1)
      }
    } catch (error) {
      installFailure(error)
    } finally {
      if (localRemoved) await refreshInstalled().catch(() => {})
    }
  }

  /**
   * Open the drawer on the body it leads with: the package's own `SKILL.md`.
   *
   * Nothing behind the version and file tabs is read here — a reader who came
   * to read the instructions never waits for the market to resolve versions.
   */
  const openSkill = (skill: SkillRecord): void => {
    setSelectedSkill(skill)
    sheetSubject.current += 1
    const subject = sheetSubject.current
    detailPending.current = false
    setOverview(null)
    setOverviewLoading(false)
    setOverviewError(null)
    setDetail(null)
    setDetailError(null)
    setDetailLoading(false)
    setPreview(null)
    // An install pins the overview to the version this machine runs; a local
    // artifact install has no package key, so its directory id is the read
    // address and the Host serves the installed SKILL.md.
    const target = previewTarget(skill)
    if (target === undefined) return
    setOverviewLoading(true)
    void fetchSkillFile(target).then((file) => {
      if (sheetSubject.current !== subject) return
      setOverview(file)
    }).catch((cause: unknown) => {
      if (sheetSubject.current !== subject) return
      setOverviewError(marketErrorMessage(cause, t('skills.catalog.detailUnavailable')))
    }).finally(() => {
      if (sheetSubject.current !== subject) return
      setOverviewLoading(false)
    })
  }

  /**
   * Read what the sheet's version and file tabs render: the published labels
   * with their security reports, and the file list of the current version.
   *
   * One read serves both tabs, so it runs once per opened record however often
   * the reader moves between them; a failed read leaves the tabs able to ask
   * again.
   */
  const requestDetail = useCallback((): void => {
    if (selectedSkill === null || detail !== null || detailPending.current) return
    const packageKey = skillSource(selectedSkill)
    if (packageKey === undefined) return
    const subject = sheetSubject.current
    detailPending.current = true
    setDetailLoading(true)
    setDetailError(null)
    void fetchSkillDetail(packageKey).then((next) => {
      if (sheetSubject.current !== subject) return
      setDetail(next)
    }).catch((cause: unknown) => {
      if (sheetSubject.current !== subject) return
      setDetailError(marketErrorMessage(cause, t('skills.catalog.detailUnavailable')))
    }).finally(() => {
      if (sheetSubject.current !== subject) return
      detailPending.current = false
      setDetailLoading(false)
    })
  }, [selectedSkill, detail, t])

  /** Show one file of the package beside the overview, or hide it again. */
  const togglePreview = useCallback((previewPath: string): void => {
    if (preview !== null && preview.from === previewPath) {
      setPreview(null)
      return
    }
    if (selectedSkill === null) return
    const from = selectedSkill
    const next = { from: previewPath, path: previewPath, text: '', truncated: false, loading: true }
    setPreview(next)
    const target = previewTarget(from)
    if (target === undefined) return
    void fetchSkillFile(target, previewPath).then((file) => {
      setPreview({ from: previewPath, path: file.path, text: file.text, truncated: file.truncated, loading: false })
    }).catch((cause: unknown) => {
      setPreview({
        from: previewPath,
        path: previewPath,
        text: marketErrorMessage(cause, t('skills.catalog.detailUnavailable')),
        truncated: false,
        loading: false,
      })
    })
  }, [preview, selectedSkill, t])

  /**
   * Where one record's files are read from: the catalog package at the version
   * on this machine, or the installed directory when there is no package key.
   */
  const previewTarget = (
    skill: SkillRecord,
  ): { packageKey: string; version?: string } | { id: string } | undefined => {
    const local = localInstallOf(skill)
    if (local !== undefined && local.packageKey === '') return { id: local.id }
    const packageKey = skillSource(skill)
    if (packageKey === undefined) return undefined
    if (local !== undefined && local.version !== '') return { packageKey, version: local.version }
    return { packageKey }
  }

  const renderCard = (skill: SkillRecord, featured: boolean, shelf?: FeaturedEntry) => {
    const packageKey = skillSource(skill)
    const installState = installStateOf(skill)
    const local = localInstallOf(skill)
    const key = recordKey(skill)
    return (
      <SkillCard
        key={`${featured ? 'featured' : 'grid'}-${skill.id}`}
        skill={skill}
        locale={locale}
        t={t}
        installState={installState}
        pending={packageKey !== undefined ? installingKeys.has(packageKey) : pendingIds.has(skill.id)}
        canTry={local !== undefined && local.enabled}
        favourite={favoriteIds.has(key)}
        featured={featured}
        shelfTitle={shelf?.shelfTitle}
        shelfKind={shelf?.shelfKind}
        // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
        onOpen={() => { openSkill(skill) }}
        // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
        onInstall={() => {
          if (packageKey !== undefined) void installFromSkillHub(skill)
          else void addSkill(skill)
        }}
        // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
        onTry={() => { trySkill(skill) }}
        // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- row identity inside a map.
        onToggleFavourite={() => { void toggleFavorite(skill) }}
      />
    )
  }

  const setInstalledEnabled = useCallback((
    entries: readonly SkillhubInstalledSkill[],
    enabled: boolean,
  ): void => {
    if (entries.length === 1 && entries[0] !== undefined) {
      void toggleLocalEntry(entries[0], enabled)
      return
    }
    void setEnabledForMany(entries, enabled)
  }, [setEnabledForMany, toggleLocalEntry])

  const uninstallInstalled = useCallback((entries: readonly SkillhubInstalledSkill[]): void => {
    if (entries.length === 1 && entries[0] !== undefined) {
      void removeLocalEntry(entries[0])
      return
    }
    void uninstallMany(entries)
  }, [removeLocalEntry, uninstallMany])

  /**
   * Hand one installed row to the conversation without looking it up in the
   * market first: the ledger row already names the skill, and its installed
   * `SKILL.md` supplies the invocation identity the Host registers.
   */
  const tryInstalledSkill = useCallback((item: InstalledSkillItem): void => {
    if (onTrySkill === undefined) return
    const entry = item.entry
    const target = entry.packageKey === ''
      ? { id: entry.id }
      : {
        packageKey: entry.packageKey,
        ...(entry.version === '' ? {} : { version: entry.version }),
      }
    void (async () => {
      const identity = await fetchSkillFile(target)
        .then(file => installedSkillIdentity(file.text))
        .catch(() => undefined)
      let opened: boolean | void
      try {
        opened = await onTrySkill({ name: item.name, skillKey: entry.slug }, identity)
      } catch {
        opened = false
      }
      if (opened === false) setNotice(t('skills.catalog.tryUnavailable'))
    })()
  }, [onTrySkill, t])

  const retryFirstPage = useCallback((): void => {
    setReloadNonce(value => value + 1)
  }, [])

  const closeDetail = useCallback((): void => {
    // Abandon any read that is still in flight for this sheet: its answer
    // belongs to a subject the reader has left.
    sheetSubject.current += 1
    setSelectedSkill(null)
  }, [])

  const setSheetEnabled = useCallback((next: boolean): void => {
    if (selectedSkill === null) return
    void toggleInstalled(selectedSkill, next)
  }, [selectedSkill, toggleInstalled])

  const installFromSheet = useCallback((): void => {
    if (selectedSkill === null) return
    if (selectedSource !== undefined) void installFromSkillHub(selectedSkill)
    else void addSkill(selectedSkill)
  }, [addSkill, installFromSkillHub, selectedSkill, selectedSource])

  /**
   * Hand one skill to a fresh conversation, installing it first when it is not
   * on this machine.
   *
   * A conversation can only use a skill the Host holds, and the load gesture only
   * resolves the name the installed `SKILL.md` registers. So the press re-reads
   * the ledger (another window may have removed the install since this card
   * rendered), installs the record when it is gone, and reads the installed file
   * for the name and invocation flag the prompt is composed from. The install
   * route registers the skill with the runtime immediately, so the prompt that
   * follows names a skill this session can load.
   * @param skill - the catalog record the reader pressed "try it" on.
   */
  const trySkill = (skill: SkillRecord): void => {
    if (onTrySkill === undefined) return
    void (async () => {
      const ledger = await listInstalledSkills().catch(() => installed)
      let local = localInstallIn(ledger, skill)
      if (local === undefined) {
        const packageKey = skillSource(skill)
        try {
          if (packageKey !== undefined) {
            local = (await installLocalSkill(packageKey)).skill
            await refreshInstalled()
          } else if (actions.installArtifact !== undefined) {
            const installedArtifact = await installLocalArtifactSkill(skill, new AbortController().signal)
            if (installedArtifact === undefined) return
            local = installedArtifact.imported.skill
            await refreshInstalled()
          } else {
            return
          }
        } catch (error) {
          installFailure(error)
          const detail = marketErrorMessage(error)
          setInstallNotice(detail === '' ? t('skills.catalog.installFailed') : t('install.failed', { detail }))
          return
        }
      }
      const target = local === undefined
        ? previewTarget(skill)
        : local.packageKey === ''
          ? { id: local.id }
          : {
            packageKey: local.packageKey,
            ...(local.version === '' ? {} : { version: local.version }),
          }
      const identity = target === undefined
        ? undefined
        : await fetchSkillFile(target)
          .then(file => installedSkillIdentity(file.text))
          .catch(() => undefined)
      let opened: boolean | void
      try {
        opened = await onTrySkill(skill, identity)
      } catch {
        opened = false
      }
      if (opened === false) setNotice(t('skills.catalog.tryUnavailable'))
      // The sheet is the only surface that opens a conversation from its own
      // press; closing it here is a no-op for a card's press.
      setSelectedSkill(null)
    })()
  }

  const tryFromSheet = (): void => {
    if (selectedSkill === null) return
    trySkill(selectedSkill)
  }

  const uninstallFromSheet = useCallback((): void => {
    if (selectedSkill === null) return
    void uninstallFromCard(selectedSkill)
  }, [selectedSkill, uninstallFromCard])

  const closeImport = useCallback((): void => {
    setImportOpen(false)
  }, [])

  /** The installed view's import press opens the same dialog the header offers. */
  const openImport = useCallback((): void => {
    setImportOpen(true)
  }, [])

  const importLocalSkill = useCallback(async (choice: SkillImportSelection): Promise<SkillhubLocalImport> => {
    if (choice.kind === 'zip') return (await importSkillPackage(choice.file)).imported
    return (await importSkillFolder(choice.files)).imported
  }, [])

  const handleImported = useCallback((result: SkillhubLocalImport): void => {
    setImportOpen(false)
    // The new directory joins this machine's ledger; the installed list and
    // the catalog observers are re-read together.
    void refreshInstalled().catch(() => {})
    setReloadNonce(value => value + 1)
    onImported?.(result)
  }, [onImported, refreshInstalled, t])

  // Importing is reachable from both readings of the tab — the market's add
  // menu and the installed page's import control — so the one dialog is built
  // once and mounted by whichever body is on screen.
  const importDialog = importOpen
    ? (
      <ImportSkillDialog
        t={t}
        onImport={importLocalSkill}
        onImported={handleImported}
        onClose={closeImport}
      />
    )
    : null

  // The installed shelf replaces the catalog rather than sitting under it: the
  // two answer different questions, and one page holds one answer at a time.
  // The owner opens it and its back control asks the owner to restore the
  // category row, which is why the page renders it from a prop.
  if (installedOpen) {
    return (
      <div className={css.catalog} ref={catalogRoot}>
        {notice !== null && (
          <div className={clsx(css.notice, css.noticeError)} role="alert">
            {notice}
          </div>
        )}
        {installNotice !== null && (
          <div className={css.notice} role="status" data-install-notice="">
            <span>{installNotice}</span>
            <span className={css.noticeNote}>{t('skills.catalog.restartNotice')}</span>
          </div>
        )}
        <InstalledSkillsView
          items={installedItems}
          t={t}
          busy={batchBusy}
          pendingIds={localBusyId === undefined ? [] : [localBusyId]}
          onSetEnabled={setInstalledEnabled}
          onUninstall={uninstallInstalled}
          onTrySkill={onTrySkill === undefined ? undefined : tryInstalledSkill}
          onEditSkill={onEditInstalledSkill}
          onOpenFolder={onOpenInstalledFolder}
          onBack={onCloseInstalled ?? NOOP}
          onPublish={openImport}
        />
        {importDialog}
      </div>
    )
  }

  return (
    <div className={css.catalog} ref={catalogRoot}>
      {notice !== null && (
        <div className={clsx(css.notice, css.noticeError)} role="alert">
          {notice}
        </div>
      )}

      {installNotice !== null && (
        <div className={css.notice} role="status" data-install-notice="">
          <span>{installNotice}</span>
          <span className={css.noticeNote}>{t('skills.catalog.restartNotice')}</span>
        </div>
      )}

      {favoritesOpen && (
        <div className={css.favoritesHeader} data-favorites-view="">
          <button
            type="button"
            className={css.favoritesBack}
            aria-label={t('skills.favorites.back')}
            title={t('skills.favorites.back')}
            data-favorites-back=""
            onClick={onCloseFavorites ?? NOOP}
          >
            <span aria-hidden="true" className={css.favoritesBackIcon}>{'\u2190'}</span>
          </button>
          <h2 id="skills-favorites-title" className={css.favoritesTitle}>
            {t('skills.favorites.titleCount', { count: String(favorites.length) })}
          </h2>
          <div className={css.favoritesTools}>
            <MarketsSearch
              name="favorites"
              value={favoriteQuery}
              label={t('skills.favorites.search')}
              clearLabel={t('search.clear')}
              onChange={setFavoriteQuery}
            />
          </div>
        </div>
      )}

      {!favoritesOpen && !searching && featuredItems.length > 0 && (
        <section className={css.section} aria-labelledby="skills-featured-title">
          <div className={css.sectionHeading}>
            <h2 id="skills-featured-title" className={css.sectionTitle}>{t('skills.catalog.featured')}</h2>
            {featuredEntries.length > FEATURED_BATCH && (
              <button
                type="button"
                className={css.refresh}
                data-skills-refresh=""
                onClick={showAnotherBatch}
              >
                <RefreshIcon size={14} className={css.refreshIcon} />
                {t('skills.catalog.refreshFeatured')}
              </button>
            )}
          </div>
          {/* Curated shelves and single featured skills share one card row, so
              the section reads the same whether the service curates collections
              or the catalog only marks individual records. */}
          <div className={css.featuredGrid} data-featured-grid="">
            {featuredItems.map(entry => renderCard(entry.skill, true, entry))}
          </div>
        </section>
      )}

      <section
        className={css.section}
        aria-labelledby={favoritesOpen ? 'skills-favorites-title' : 'skills-recommended-title'}
      >
        {!favoritesOpen && (
          <div className={css.sectionHeading}>
            <h2 id="skills-recommended-title" className={css.sectionTitle}>{t('skills.catalog.recommended')}</h2>
            <div className={css.sort}>
              <MarketplaceTabs
                tabs={SORT_TABS.map(tab => ({ ...tab, label: t(tab.label) }))}
                selected={sort}
                ariaLabel={t('skills.catalog.sortLabel')}
                onSelect={setSort}
              />
            </div>
          </div>
        )}

        {!favoritesOpen && categories.length > 0 && (
          <div className={css.categories} aria-label={t('skills.catalog.categoriesLabel')}>
            <button
              type="button"
              className={clsx(css.category, categoryCode === '' && css.categoryActive)}
              aria-pressed={categoryCode === ''}
              onClick={() => { setCategoryCode('') }}
            >
              {t('skills.catalog.allCategories')}
            </button>
            {categories.map(category => (
              <button
                key={category.id}
                type="button"
                className={clsx(css.category, categoryCode === category.code && css.categoryActive)}
                aria-pressed={categoryCode === category.code}
                onClick={() => { setCategoryCode(category.code) }}
              >
                {category.name}
                <CategoryCount count={categoryCounts[category.code]} t={t} />
              </button>
            ))}
          </div>
        )}

        {/* The first page gates the view. Once rows exist, later pages append
            to them, so the reader never loses the catalog to a spinner: the
            scroll is the paging control and the list simply grows. */}
        {loading && skills.length === 0 ? (
          <CatalogSkeleton label={t('skills.catalog.loading')} />
        ) : error !== null && skills.length === 0 ? (
          <div className={css.statePanel} role="alert">
            <h3 className={css.stateTitle}>{t('skills.catalog.errorTitle')}</h3>
            <p className={css.stateDescription}>{error}</p>
            <Button variant="toolbar" onClick={retryFirstPage}>{t('skills.catalog.retry')}</Button>
          </div>
        ) : (
          <>
            {error !== null && (
              <div className={clsx(css.notice, css.noticeError)} role="alert">
                <span>{error}</span>
                <Button size="sm" variant="ghost" onClick={retryFirstPage}>{t('skills.catalog.retry')}</Button>
              </div>
            )}
            {displayedSkills.length === 0 ? (
              <div className={css.statePanel}>
                <span className={css.emptyIcon} aria-hidden="true"><SkillsIcon size={30} /></span>
                <h3 className={css.stateTitle}>
                  {favoritesOpen
                    ? favoriteNeedle === ''
                      ? t('skills.favorites.empty')
                      : t('skills.favorites.noMatch', { query: favoriteQuery.trim() })
                    : t('skills.catalog.emptyTitle')}
                </h3>
                <p className={css.stateDescription}>
                  {favoritesOpen && favoriteNeedle === ''
                    ? t('skills.favorites.emptyDescription')
                    : t('skills.catalog.emptyDescription')}
                </p>
                {favoritesOpen
                  ? favoriteNeedle === ''
                    ? (
                      <Button variant="toolbar" onClick={onCloseFavorites ?? NOOP}>
                        {t('skills.favorites.browse')}
                      </Button>
                    )
                    : (
                      <Button variant="toolbar" onClick={clearFavoriteSearch}>
                        {t('search.clear')}
                      </Button>
                    )
                  : (
                    <Button variant="toolbar" onClick={clearFilters}>{t('skills.catalog.clearFilters')}</Button>
                  )}
              </div>
            ) : (
              <div className={css.grid} data-skills-grid="">{displayedSkills.map(skill => renderCard(skill, false))}</div>
            )}
            {/* The paging footer: the node the scroll sentinel watches, and
                the control a browser without IntersectionObserver presses by
                hand. A failed append keeps the rows on screen and offers the
                retry that reads that same page again. */}
            {moreError !== null && (
              <div className={clsx(css.notice, css.noticeError)} role="alert">
                <span>{moreError === '' ? t('skills.catalog.loadFailed') : moreError}</span>
                <Button size="sm" variant="ghost" onClick={retryMore}>{t('skills.catalog.retry')}</Button>
              </div>
            )}
            {hasMore && moreError === null && (!favoritesOpen || favoriteSkills.length < favorites.length) && (
              <div
                className={css.loadMore}
                ref={favoritesOpen ? undefined : sentinel}
                data-skills-sentinel=""
              >
                {autoPaging ? (
                  <>
                    <span className={css.spinner} aria-hidden="true" />
                    {loadingMore ? t('skills.catalog.loadingMore') : t('skills.catalog.loadMoreHint')}
                  </>
                ) : (
                  <Button variant="toolbar" disabled={loadingMore} onClick={loadMore}>
                    {loadingMore ? t('skills.catalog.loadingMore') : t('skills.catalog.loadMore')}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {selectedSkill !== null && (
        <SkillDetailSheet
          skill={selectedSkill}
          t={t}
          locale={locale}
          detail={detail}
          detailLoading={detailLoading}
          detailError={detailError}
          overview={overview}
          overviewLoading={overviewLoading}
          overviewError={overviewError}
          local={localInstallOf(selectedSkill)}
          installed={localArtifacts && skillSource(selectedSkill) === undefined
            ? false
            : isInstalled(selectedSkill, installations)}
          localArtifact={localArtifacts}
          installing={selectedSource !== undefined && installingKeys.has(selectedSource)}
          adding={pendingIds.has(selectedSkill.id)}
          source={selectedSource}
          installNotice={installNotice}
          versions={detail?.versions ?? []}
          files={detail?.files ?? []}
          installedVersion={localInstallOf(selectedSkill)?.version}
          onRequestDetail={requestDetail}
          onPreviewFile={togglePreview}
          preview={preview === null
            ? null
            : { from: preview.from, text: preview.text, truncated: preview.truncated, loading: preview.loading }}
          tags={displayTags(selectedSkill)}
          onClose={closeDetail}
          {...(onTrySkill === undefined ? {} : { onTry: tryFromSheet })}
          onSetEnabled={setSheetEnabled}
          onInstall={installFromSheet}
          canUninstall={
            localInstallOf(selectedSkill) !== undefined
            || (installationOf(selectedSkill) !== undefined && actions.updateInstallation !== undefined)
          }
          onUninstall={uninstallFromSheet}
        />
      )}

      {importDialog}
    </div>
  )
}
