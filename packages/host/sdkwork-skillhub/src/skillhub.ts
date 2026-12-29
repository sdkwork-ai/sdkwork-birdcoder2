/**
 * SkillHub catalog client: the upstream reads the installer needs, trimmed to
 * the surface this package actually uses.
 *
 * Every request is pinned to a version where the upstream supports it: a file
 * download without `version` silently returns the latest file, which mixes
 * versions inside one installed directory and fails the manifest checksum.
 * @module @deepseek-ai/dsh-sdkwork-skillhub/skillhub
 */
import { createHash } from 'node:crypto'
import type { SkillhubErrorCode, SkillhubFileInfo, SkillhubSecurityReport, SkillhubVersionInfo } from './shared.ts'

/** Coded failure the routes map to a status and a stable code. */
export class SkillhubError extends Error {
  constructor(
    /** Stable code the browser maps to localized copy. */
    readonly code: SkillhubErrorCode,
    message: string,
    /** HTTP status the route answers with. */
    readonly status: number,
  ) {
    super(message)
    this.name = 'SkillhubError'
  }
}

/** Upstream identity of one skill. */
export interface SkillhubCoordinate {
  readonly namespace: string
  readonly slug: string
}

const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const DEFAULT_TIMEOUT_MS = 30_000
const DOWNLOAD_TIMEOUT_MS = 60_000
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_VERSION_BYTES = 64 * 1024 * 1024
const MAX_FILES = 2_000

/**
 * Read the upstream coordinate out of a catalog package key.
 *
 * The catalog stores `skillhub.<handle>/<slug>`; `/` cannot appear in either
 * upstream segment, so the split is unambiguous.
 * @param packageKey - catalog package key.
 * @returns the coordinate, or undefined when the key is not an installable SkillHub record.
 */
export function parseSkillhubPackageKey(packageKey: string): SkillhubCoordinate | undefined {
  const trimmed = packageKey.trim()
  if (!trimmed.startsWith('skillhub.')) return undefined
  const parts = trimmed.slice('skillhub.'.length).split('/')
  if (parts.length !== 2) return undefined
  const [namespace, slug] = parts
  if (namespace === undefined || slug === undefined) return undefined
  if (!SEGMENT_PATTERN.test(namespace) || !SEGMENT_PATTERN.test(slug)) return undefined
  return { namespace, slug }
}

/** Reject a relative skill file path that could escape the installed directory. */
export function isSafeSkillFilePath(path: string): boolean {
  if (path === '' || path.length > 512) return false
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false
  const segments = path.split('/')
  if (segments.length === 0) return false
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') return false
    if (segment.length > 128) return false
  }
  return true
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object') return undefined
  return value as Record<string, unknown>
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function securityReports(value: unknown): SkillhubSecurityReport[] {
  const record = asRecord(value)
  if (record === undefined) return []
  const reports: SkillhubSecurityReport[] = []
  for (const [vendor, entry] of Object.entries(record)) {
    const detail = asRecord(entry)
    if (detail === undefined) continue
    const status = asString(detail.status) ?? 'unknown'
    const statusText = asString(detail.statusText) ?? ''
    const reportUrl = asString(detail.reportUrl)
    reports.push({ vendor, status, statusText, ...(reportUrl === undefined ? {} : { reportUrl }) })
  }
  return reports.sort((left, right) => left.vendor.localeCompare(right.vendor))
}

/** Upstream catalog client with the installer's bounds applied. */
export class SkillhubClient {
  readonly #baseUrl: string
  readonly #fetch: typeof fetch
  readonly #timeoutMs: number

  constructor(options: {
    /** Upstream origin, e.g. `https://api.skillhub.cn`. */
    baseUrl: string
    /** Fetch implementation; tests inject a fixture. */
    fetch?: typeof fetch
    /** Per-request timeout. */
    timeoutMs?: number
  }) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis)
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  async #json(url: string): Promise<unknown> {
    let response: Response
    try {
      response = await this.#fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'dsh-sdkwork-skillhub/1.0' },
        signal: AbortSignal.timeout(this.#timeoutMs),
      })
    } catch (error) {
      throw new SkillhubError('unavailable', `SkillHub request failed: ${error instanceof Error ? error.message : String(error)}`, 502)
    }
    if (response.status === 404) throw new SkillhubError('not-found', `SkillHub does not list ${url}`, 404)
    if (!response.ok) throw new SkillhubError('unavailable', `SkillHub answered ${response.status} for ${url}`, 502)
    try {
      return await response.json()
    } catch {
      throw new SkillhubError('unavailable', `SkillHub returned malformed JSON for ${url}`, 502)
    }
  }

  #skillUrl(coord: SkillhubCoordinate, suffix: string, query: Record<string, string>): string {
    const params = new URLSearchParams({ namespace: coord.namespace, ...query })
    return `${this.#baseUrl}/api/v1/skills/${encodeURIComponent(coord.slug)}${suffix}?${params.toString()}`
  }

  /**
   * The upstream category table.
   *
   * `pay-skill` is a commercial tier rather than a subject, so it is dropped:
   * the catalogue page filters nothing else, and a tier chip beside subject
   * chips would read as one more topic.
   * @returns the categories in upstream sort order.
   */
  async categories(): Promise<{ key: string; name: string; nameEn: string; sortOrder: number }[]> {
    const payload = asRecord(await this.#json(`${this.#baseUrl}/api/v1/categories`))
    const rows = Array.isArray(payload?.items) ? payload.items : []
    const categories: { key: string; name: string; nameEn: string; sortOrder: number }[] = []
    for (const row of rows) {
      const entry = asRecord(row)
      const key = asString(entry?.key)
      if (entry === undefined || key === undefined || key === '' || key === 'pay-skill') continue
      if (entry.active === false) continue
      categories.push({
        key,
        name: asString(entry.name) ?? key,
        nameEn: asString(entry.nameEn) ?? key,
        sortOrder: asNumber(entry.sortOrder) ?? 0,
      })
    }
    return categories.sort((left, right) => left.sortOrder - right.sortOrder)
  }

  /**
   * How many records one category holds.
   *
   * The catalogue answers `{ code, message, data: { skills, total } }` and has
   * no count endpoint, so one minimal page is the only way to read a total.
   * @param category - the upstream category key.
   * @returns the record count, `0` when the page answered no `total`.
   */
  async categoryCount(category: string): Promise<number> {
    const params = new URLSearchParams({ page: '1', pageSize: '1', category })
    const payload = asRecord(await this.#json(`${this.#baseUrl}/api/skills?${params.toString()}`))
    const data = asRecord(payload?.data)
    return asNumber(data?.total) ?? 0
  }

  /** Published versions, newest first, plus the latest label and display copy. */
  async versions(coord: SkillhubCoordinate): Promise<{ latest: string; name: string; summary: string; versions: SkillhubVersionInfo[] }> {
    const payload = asRecord(await this.#json(this.#skillUrl(coord, '/versions', {})))
    const detail = asRecord(await this.#json(this.#skillUrl(coord, '', {})))
    const skill = asRecord(detail?.skill)
    const latest = asString(detail?.latestVersion) ?? asString(asRecord(detail?.latestVersion)?.version)
      ?? asString(asRecord(detail?.skill)?.version) ?? ''
    const rows = Array.isArray(payload?.versions) ? payload.versions : []
    const versions: SkillhubVersionInfo[] = []
    for (const row of rows) {
      const entry = asRecord(row)
      const version = asString(entry?.version)
      if (entry === undefined || version === undefined) continue
      const createdAt = asNumber(entry.createdAt)
      versions.push({
        version,
        changelog: asString(entry.changelog) ?? '',
        createdAt: createdAt === undefined ? '' : new Date(createdAt).toISOString(),
        security: securityReports(entry.securityReports),
      })
    }
    const name = asString(skill?.displayName) ?? coord.slug
    const summary = asString(skill?.summary_zh) ?? asString(skill?.summary) ?? ''
    const resolvedLatest = latest === '' && versions.length > 0 ? (versions[0]?.version ?? '') : latest
    return { latest: resolvedLatest, name, summary, versions }
  }

  /** File manifest for one version (or the latest when omitted). */
  async files(coord: SkillhubCoordinate, version?: string): Promise<{ version: string; files: SkillhubFileInfo[] }> {
    const payload = asRecord(await this.#json(this.#skillUrl(coord, '/files', version === undefined ? {} : { version })))
    const resolvedVersion = asString(payload?.version) ?? version ?? ''
    const rows = Array.isArray(payload?.files) ? payload.files : []
    const files: SkillhubFileInfo[] = []
    let total = 0
    for (const row of rows) {
      const entry = asRecord(row)
      const path = asString(entry?.path)
      const sha256 = asString(entry?.sha256)
      const size = asNumber(entry?.size)
      if (entry === undefined || path === undefined || sha256 === undefined || size === undefined) {
        throw new SkillhubError('unavailable', 'SkillHub returned a file entry without path, size or checksum', 502)
      }
      if (!isSafeSkillFilePath(path)) {
        throw new SkillhubError('unavailable', `SkillHub returned an unsafe file path: ${path}`, 502)
      }
      if (!Number.isInteger(size) || size < 0 || size > MAX_FILE_BYTES) {
        throw new SkillhubError('unavailable', `SkillHub returned a file size outside the install bound for ${path}`, 502)
      }
      total += size
      files.push({ path, size, sha256: sha256.toLowerCase() })
    }
    if (files.length > MAX_FILES) throw new SkillhubError('unavailable', `SkillHub returned ${files.length} files, above the install bound`, 502)
    if (total > MAX_VERSION_BYTES) throw new SkillhubError('unavailable', `SkillHub version exceeds the install size bound (${total} bytes)`, 502)
    if (files.length === 0) throw new SkillhubError('not-found', 'SkillHub returned an empty file list for this version', 404)
    return { version: resolvedVersion, files }
  }

  /** One file's bytes for an exact version. */
  async file(coord: SkillhubCoordinate, path: string, version: string): Promise<Buffer> {
    if (!isSafeSkillFilePath(path)) throw new SkillhubError('invalid-request', `unsafe skill file path: ${path}`, 400)
    const url = `${this.#baseUrl}/api/v1/skills/${encodeURIComponent(coord.slug)}/file?${new URLSearchParams({
      path,
      namespace: coord.namespace,
      version,
    }).toString()}`
    let response: Response
    try {
      response = await this.#fetch(url, {
        headers: { 'user-agent': 'dsh-sdkwork-skillhub/1.0' },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      })
    } catch (error) {
      throw new SkillhubError('unavailable', `SkillHub file download failed: ${error instanceof Error ? error.message : String(error)}`, 502)
    }
    if (response.status === 404) throw new SkillhubError('not-found', `SkillHub does not list ${path} at ${version}`, 404)
    if (!response.ok) throw new SkillhubError('unavailable', `SkillHub answered ${response.status} for ${path}`, 502)
    const declared = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > MAX_FILE_BYTES) {
      await response.body?.cancel().catch((cause: unknown) => { void cause })
      throw new SkillhubError('unavailable', `skill file ${path} exceeds the per-file bound`, 502)
    }
    const reader = response.body?.getReader()
    if (reader === undefined) return Buffer.alloc(0)
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > MAX_FILE_BYTES) {
        await reader.cancel().catch((cause: unknown) => { void cause })
        throw new SkillhubError('unavailable', `skill file ${path} exceeds the per-file bound`, 502)
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks.map(chunk => Buffer.from(chunk)))
  }

  /**
   * One file's bytes as an upstream path may reference them.
   *
   * Same request as {@link file}, except that a missing file answers undefined
   * instead of throwing: a preview asks for whatever the manifest listed, and a
   * file the publisher withdrew should leave the previewer empty rather than
   * fail the whole drawer.
   * @param coord - the upstream identity.
   * @param path - package-relative path, already checked by the caller.
   * @param version - the exact version the file must come from.
   * @returns the bytes, or undefined when the upstream no longer lists the path.
   */
  async readFile(coord: SkillhubCoordinate, path: string, version: string): Promise<Buffer | undefined> {
    try {
      return await this.file(coord, path, version)
    } catch (error) {
      if (error instanceof SkillhubError && error.code === 'not-found') return undefined
      throw error
    }
  }
}

/** Hex SHA-256 of one downloaded file. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}
