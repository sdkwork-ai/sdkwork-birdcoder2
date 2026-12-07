/**
 * How the Skills catalog turns offset pages into one list as the reader
 * scrolls.
 *
 * The cloud catalog cannot be read in one call: the Skills App API page size
 * caps at 200 rows, and the market holds far more than that. The page
 * therefore loads one page at a time and appends it, which makes two decisions
 * matter and both live here rather than in the component.
 *
 * **When the list ends.** The server's `pageInfo.hasMore` is the contract's own
 * answer, but it is computed from `page * page_size < total_items`
 * (`sdkwork-utils-rust`'s `offset_list_page_info`). A request past the last
 * page keeps answering `hasMore: true` as long as that product is still below
 * the catalog total, so trusting the flag alone walks the page number up
 * without ever stopping — the symptom that produced page 743. The short page is
 * the fact the server cannot get wrong: an offset list that returns fewer rows
 * than were asked for has nothing behind it. The flag and `totalPages` are
 * therefore only advisory stops, and `MAX_CATALOG_PAGES` bounds the walk even
 * when the caller ignores every other rule.
 *
 * **Which rows exist after the merge.** An offset catalog shifts rows between
 * pages while a reader is scrolling, so the same skill can arrive twice and a
 * later page can repeat rows already on screen. Merging by the record's stable
 * identity keeps one card per skill and keeps the first appearance's position,
 * so a card never jumps while the reader is looking at it.
 */
import type { SkillRecord } from '@sdkwork/skills-app-sdk'

/** Rows requested per catalog page. */
export const CATALOG_PAGE_SIZE = 48

/**
 * Hard ceiling on catalog pages in one run: 400 pages is 19,200 rows, far
 * more than the market holds, and a guard against a server whose paging
 * metadata never terminates rather than an expected limit.
 */
export const MAX_CATALOG_PAGES = 400

/** One catalog page as the page itself needs it: the rows and its paging facts. */
export interface SkillCatalogPage {
  items: readonly SkillRecord[]
  pageInfo: {
    hasMore?: boolean | undefined
    totalPages?: number | undefined
    page?: number | undefined
  }
}

/** Why the last page read stopped the list. */
export type CatalogStopReason =
  /** The server answered a page shorter than requested: the end of the list. */
  | 'short-page'
  /** The server said another page exists, so the reader can continue. */
  | 'has-more'
  /** The page was exactly full but the server's metadata says this was the last. */
  | 'last-page'
  /** The page arrived empty, so there is nothing left to append. */
  | 'empty-page'
  /** `MAX_CATALOG_PAGES` was reached. */
  | 'page-cap'

/**
 * Decide whether another page follows the one just read.
 * @param page - the page that was just fetched.
 * @param pageNumber - the 1-based number of that page.
 * @param requestedSize - how many rows were asked for.
 * @returns why the list stops or continues.
 */
export function classifyCatalogPage(
  page: SkillCatalogPage,
  pageNumber: number,
  requestedSize: number = CATALOG_PAGE_SIZE,
): CatalogStopReason {
  if (page.items.length === 0) return 'empty-page'
  if (page.items.length < requestedSize) return 'short-page'
  // A full page is only the end when the server says so. An absent
  // `totalPages` states nothing, so the list continues rather than stopping
  // early; absent `hasMore` is the same.
  const totalPages = page.pageInfo.totalPages
  const currentPage = typeof page.pageInfo.page === 'number' ? page.pageInfo.page : pageNumber
  if (typeof totalPages === 'number' && currentPage >= totalPages) return 'last-page'
  if (page.pageInfo.hasMore === false) return 'last-page'
  if (pageNumber >= MAX_CATALOG_PAGES) return 'page-cap'
  return 'has-more'
}

/**
 * Read one page of the catalog.
 * @param loadPage - the generated `marketplace.list` bound to this page.
 * @param pageNumber - the 1-based page to read.
 * @param signal - aborts the read when the page unmounts or the filter moves.
 * @returns the page's rows and paging facts.
 */
export async function readCatalogPage(
  loadPage: (page: number, signal: AbortSignal) => Promise<SkillCatalogPage>,
  pageNumber: number,
  signal: AbortSignal,
): Promise<SkillCatalogPage> {
  return loadPage(pageNumber, signal)
}

/**
 * The stable identity of a catalog record: what a card is keyed by and what a
 * favourite is stored under. Mirrors the page's own `recordKey`.
 * @param skill - the catalog record.
 * @returns a non-empty identity string.
 */
export function catalogRecordKey(skill: SkillRecord): string {
  if (skill.id !== '') return skill.id
  if (skill.skillKey !== '') return skill.skillKey
  return skill.packageId
}

/**
 * Append one page's rows to the list already on screen.
 *
 * Page 1 replaces the list (it is a new filter); later pages extend it with the
 * rows not already present, keeping first-seen order.
 * @param current - the rows currently rendered.
 * @param incoming - the rows the new page returned.
 * @param pageNumber - the 1-based page that returned them.
 * @returns the merged rows.
 */
export function mergeCatalogRows(
  current: readonly SkillRecord[],
  incoming: readonly SkillRecord[],
  pageNumber: number,
): readonly SkillRecord[] {
  if (pageNumber <= 1) return dedupeByIdentity(incoming)
  const seen = new Set(current.map(catalogRecordKey))
  const appended: SkillRecord[] = []
  for (const skill of incoming) {
    const key = catalogRecordKey(skill)
    if (seen.has(key)) continue
    seen.add(key)
    appended.push(skill)
  }
  return appended.length === 0 ? current : [...current, ...appended]
}

/**
 * Drop repeated identities from one page, keeping the first occurrence.
 * @param rows - one server page's rows.
 * @returns the page's rows with repeated identities removed.
 */
function dedupeByIdentity(rows: readonly SkillRecord[]): readonly SkillRecord[] {
  const seen = new Set<string>()
  const kept: SkillRecord[] = []
  for (const skill of rows) {
    const key = catalogRecordKey(skill)
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(skill)
  }
  return kept
}
