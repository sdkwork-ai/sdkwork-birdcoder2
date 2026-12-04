/**
 * The local favourites list of catalog records.
 *
 * A favourite is catalog metadata, not an installation: it starts nothing and
 * writes no skill files, so it lives in its own JSON document under the Harness
 * home rather than in the install ledger. The page addresses a record by the
 * first stable identity it has (`id`, then `skillKey`, then `packageId`), and
 * that key is what the document stores — a record whose catalog fields change
 * keeps its favourite state.
 * @module @deepseek-ai/dsh-sdkwork-skillhub/favorites
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { SkillhubError } from './skillhub.ts'
import type { SkillhubFavorite } from './shared.ts'

/** The durable document. */
interface FavoritesFile {
  readonly version: 1
  readonly favorites: readonly SkillhubFavorite[]
}

/** Favourite bounds: a person curates a shelf, not a mirror of the catalog. */
const MAX_FAVORITES = 500
const MAX_NAME = 200
const MAX_SUMMARY = 2_000
const MAX_KEY = 256

function text(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined
  if (value.length > limit) return undefined
  return value
}

/**
 * Validate one incoming favourite.
 *
 * The body crosses the wire from the browser, so every field is re-checked
 * here: a malformed entry is refused rather than written, because the document
 * is read back on every open.
 * @param value - the parsed request object.
 * @returns the normalized favourite.
 * @throws {SkillhubError} when a required field is missing or over its bound.
 */
export function parseFavorite(value: unknown): SkillhubFavorite {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new SkillhubError('invalid-request', 'favorite must be an object', 400)
  }
  const body = value as Record<string, unknown>
  const id = text(body.id, MAX_KEY)?.trim()
  if (id === undefined || id === '') throw new SkillhubError('invalid-request', 'favorite.id is required', 400)
  const name = text(body.name, MAX_NAME)?.trim()
  if (name === undefined || name === '') throw new SkillhubError('invalid-request', 'favorite.name is required', 400)
  const summary = text(body.summary, MAX_SUMMARY) ?? ''
  const version = text(body.version, MAX_NAME) ?? ''
  const packageKey = text(body.packageKey, MAX_KEY)
  const addedAt = text(body.addedAt, MAX_NAME)
  return {
    id,
    name,
    summary,
    version,
    ...(packageKey === undefined || packageKey === '' ? {} : { packageKey }),
    addedAt: addedAt ?? new Date().toISOString(),
  }
}

/** The favourites document, read and written whole. */
export class SkillhubFavorites {
  readonly #path: string

  constructor(path: string) {
    this.#path = path
  }

  /**
   * Read the stored favourites, newest first.
   * @returns the list; a missing or unreadable document reads as empty.
   */
  async list(): Promise<SkillhubFavorite[]> {
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(this.#path, 'utf8')) as unknown
    } catch {
      return []
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return []
    const rows = (parsed as { favorites?: unknown }).favorites
    if (!Array.isArray(rows)) return []
    const favorites: SkillhubFavorite[] = []
    for (const row of rows) {
      try {
        favorites.push(parseFavorite(row))
      } catch {
        // A hand-edited document must not make the shelf unreadable; the bad
        // row is dropped and the rest of the list still answers.
      }
    }
    return favorites.sort((left, right) => right.addedAt.localeCompare(left.addedAt))
  }

  /**
   * Add or remove one favourite.
   * @param favorite - the record, already validated.
   * @param on - whether to keep it.
   * @returns the list after the write.
   * @throws {SkillhubError} when the shelf is full.
   */
  async set(favorite: SkillhubFavorite, on: boolean): Promise<SkillhubFavorite[]> {
    const current = await this.list()
    const without = current.filter(entry => entry.id !== favorite.id)
    if (!on) {
      await this.#write(without)
      return without
    }
    if (without.length >= MAX_FAVORITES) {
      throw new SkillhubError('invalid-request', `the favourites list holds ${String(MAX_FAVORITES)} records already`, 409)
    }
    const next = [favorite, ...without]
    await this.#write(next)
    return next
  }

  async #write(favorites: readonly SkillhubFavorite[]): Promise<void> {
    const document: FavoritesFile = { version: 1, favorites }
    await mkdir(dirname(this.#path), { recursive: true })
    const temporary = `${this.#path}.${randomUUID()}.tmp`
    await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
    await rename(temporary, this.#path)
  }
}
