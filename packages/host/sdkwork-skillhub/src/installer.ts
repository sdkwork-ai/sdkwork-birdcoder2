/**
 * Local SkillHub installer: fetches a skill's exact files, verifies them against
 * the upstream manifest, and publishes them into the Harness skill root — the
 * same place a hand-written skill lives, so the skill provider discovers it
 * without any further registration.
 *
 * Enable/disable is a location, not a flag: the directory moves between the
 * enabled skill root and this package's disabled root, exactly as the SkillHub
 * market does, so the disk always states the fact.
 * @module @deepseek-ai/dsh-sdkwork-skillhub/installer
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  SkillhubError,
  isSafeSkillFilePath,
  parseSkillhubPackageKey,
  sha256Hex,
  type SkillhubClient,
  type SkillhubCoordinate,
} from './skillhub.ts'
import { SKILL_INSTRUCTION_FILE, parseSkillFrontmatter } from './registry.ts'
import type { SkillhubDetail, SkillhubFileInfo, SkillhubInstalledSkill } from './shared.ts'

/** One managed install, as the ledger records it. */
interface LedgerEntry {
  readonly packageKey: string
  readonly namespace: string
  readonly slug: string
  readonly version: string
  readonly files: number
  readonly bytes: number
  readonly installedAt: string
  /** SDKWork Skills catalogue identity for an artifact-backed local install. */
  readonly catalogKey?: string
}

interface LedgerFile {
  readonly version: 1
  readonly skills: Record<string, LedgerEntry>
}

/** Installer inputs: both roots, the ledger, and the upstream client. */
export interface SkillhubInstallerOptions {
  /** The Harness skill root (`$DSH_HOME/skills`); files here are live skills. */
  skillsRoot: string
  /** Where a disabled skill's directory is parked (outside the skill roots). */
  disabledRoot: string
  /** Durable ledger of managed installs. */
  ledgerPath: string
  client: SkillhubClient
  /** Parallel file downloads. */
  concurrency?: number
}

const STAGING_PREFIX = '.staging-'
const PREVIOUS_PREFIX = '.previous-'
const DEFAULT_CONCURRENCY = 6

/**
 * The directory-name grammar an install may address by id.
 *
 * `directoryId` builds names from the same alphabet, and local packages add
 * the `local--` prefix; anything else (a path separator, a dot-only name, a
 * traversal) is refused before it can reach the filesystem.
 */
const SAFE_DIRECTORY_ID = /^(?!\.)[A-Za-z0-9._-]{1,160}$/

/**
 * Validate the installed instruction file before the swap.
 *
 * The Harness registry only accepts a kebab-case name and a non-empty
 * description; failing here keeps a broken package out of the skill root instead
 * of leaving a directory that never shows up in a session.
 * @param staging - the fully downloaded directory.
 * @throws {SkillhubError} when `SKILL.md` is missing or unusable.
 */
async function assertInstallableManifest(staging: string): Promise<void> {
  let content: string
  try {
    content = await readFile(join(staging, SKILL_INSTRUCTION_FILE), 'utf8')
  } catch {
    throw new SkillhubError('install-failed', 'the package has no SKILL.md at its root', 422)
  }
  const manifest = parseSkillFrontmatter(content)
  if (manifest === undefined) {
    throw new SkillhubError(
      'install-failed',
      'SKILL.md needs a kebab-case name (lowercase letters, digits and single hyphens) and a description; the Harness would not load this skill',
      422,
    )
  }
}

/**
 * The directory one upstream coordinate occupies under the skill root.
 * @param namespace - the SkillHub handle.
 * @param slug - the skill slug.
 * @returns the stable directory name (`<handle>--<slug>`).
 */
export function directoryId(namespace: string, slug: string): string {
  const safe = (value: string): string => value.replaceAll(/[^A-Za-z0-9._-]+/g, '_').slice(0, 96)
  return `${safe(namespace)}--${safe(slug)}`
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function directories(root: string): Promise<string[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true })
    return entries
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => entry.name)
  } catch {
    return []
  }
}

/** Local install engine shared by the installer routes and their tests. */
export class SkillhubInstaller {
  readonly #skillsRoot: string
  readonly #disabledRoot: string
  readonly #ledgerPath: string
  readonly #client: SkillhubClient
  readonly #concurrency: number

  constructor(options: SkillhubInstallerOptions) {
    this.#skillsRoot = options.skillsRoot
    this.#disabledRoot = options.disabledRoot
    this.#ledgerPath = options.ledgerPath
    this.#client = options.client
    this.#concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY)
  }

  /** The enabled skill root, for callers that must describe it. */
  get skillsRoot(): string {
    return this.#skillsRoot
  }

  async #readLedger(): Promise<LedgerFile> {
    try {
      const text = await readFile(this.#ledgerPath, 'utf8')
      const parsed = JSON.parse(text) as Partial<LedgerFile>
      if (parsed === null || typeof parsed !== 'object' || typeof parsed.skills !== 'object' || parsed.skills === null) {
        return { version: 1, skills: {} }
      }
      return { version: 1, skills: parsed.skills as Record<string, LedgerEntry> }
    } catch {
      return { version: 1, skills: {} }
    }
  }

  async #writeLedger(ledger: LedgerFile): Promise<void> {
    await mkdir(dirname(this.#ledgerPath), { recursive: true })
    const temporary = `${this.#ledgerPath}.${randomUUID()}.tmp`
    await writeFile(temporary, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8')
    await rename(temporary, this.#ledgerPath)
  }

  #record(id: string, directory: string, enabled: boolean, entry: LedgerEntry | undefined): SkillhubInstalledSkill {
    return {
      id,
      namespace: entry?.namespace ?? id.split('--')[0] ?? '',
      slug: entry?.slug ?? id.split('--').slice(1).join('--'),
      packageKey: entry?.packageKey ?? '',
      ...(entry?.catalogKey === undefined ? {} : { catalogKey: entry.catalogKey }),
      version: entry?.version ?? '',
      enabled,
      directory,
      files: entry?.files ?? 0,
      bytes: entry?.bytes ?? 0,
      installedAt: entry?.installedAt ?? '',
    }
  }

  /** Everything the roots hold, with ledger metadata where this package installed it. */
  async list(): Promise<SkillhubInstalledSkill[]> {
    const ledger = await this.#readLedger()
    const active = new Set(await directories(this.#skillsRoot))
    const disabled = new Set(await directories(this.#disabledRoot))
    const ids = new Set([...Object.keys(ledger.skills), ...active, ...disabled])
    const skills: SkillhubInstalledSkill[] = []
    for (const id of [...ids].sort()) {
      const enabled = active.has(id)
      if (!enabled && !disabled.has(id)) continue
      const directory = join(enabled ? this.#skillsRoot : this.#disabledRoot, id)
      skills.push(this.#record(id, directory, enabled, ledger.skills[id]))
    }
    return skills
  }

  /**
   * Record a marketplace artifact installed through the local importer.
   *
   * The files live directly under the skill root with no SkillHub coordinate,
   * so the ledger keeps the SDKWork catalogue identity separately and an
   * uninstall can still address the install by its directory id.
   * @param skill - the importer's installed record.
   * @param catalogKey - stable identity of the marketplace record.
   * @param version - installed artifact label, when known.
   * @returns the ledger-backed installed record.
   */
  async recordImported(
    skill: SkillhubInstalledSkill,
    catalogKey: string,
    version: string,
  ): Promise<SkillhubInstalledSkill> {
    const key = catalogKey.trim()
    if (key === '' || key.length > 512) {
      throw new SkillhubError('invalid-request', 'catalogKey is invalid', 400)
    }
    if (!SAFE_DIRECTORY_ID.test(skill.id)) {
      throw new SkillhubError('invalid-request', `${skill.id} is not a skill directory this installer owns`, 400)
    }
    const ledger = await this.#readLedger()
    const entry: LedgerEntry = {
      packageKey: '',
      namespace: skill.namespace,
      slug: skill.slug,
      version: version.trim(),
      files: skill.files,
      bytes: skill.bytes,
      installedAt: skill.installedAt === '' ? new Date().toISOString() : skill.installedAt,
      catalogKey: key,
    }
    ledger.skills[skill.id] = entry
    await this.#writeLedger(ledger)
    return this.#record(skill.id, skill.directory, skill.enabled, entry)
  }

  async #download(coord: SkillhubCoordinate, version: string, files: readonly SkillhubFileInfo[], staging: string): Promise<number> {
    let next = 0
    let bytes = 0
    let failed = false
    const worker = async (): Promise<void> => {
      for (;;) {
        if (failed) return
        const index = next
        next += 1
        const file = files[index]
        if (file === undefined) return
        try {
          const content = await this.#client.file(coord, file.path, version)
          if (content.byteLength !== file.size) {
            throw new SkillhubError('checksum', `${file.path} is ${content.byteLength} bytes, the manifest declares ${file.size}`, 502)
          }
          const digest = sha256Hex(content)
          if (digest !== file.sha256) {
            throw new SkillhubError('checksum', `${file.path} does not match the manifest checksum`, 502)
          }
          const target = join(staging, ...file.path.split('/'))
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, content)
          bytes += content.byteLength
        } catch (error) {
          failed = true
          throw error
        }
      }
    }
    const results = await Promise.allSettled(
      Array.from({ length: Math.min(this.#concurrency, files.length) }, worker),
    )
    const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failure !== undefined) throw failure.reason
    return bytes
  }

  /**
   * Install one catalog skill (or a pinned version) into the skill root.
   * A failed download or checksum leaves the previous installation untouched:
   * files are staged beside it and swapped in only after every check passes.
   * @param packageKey - catalog package key carrying the upstream coordinate.
   * @param version - exact upstream version; omitted installs the current latest.
   * @returns the installed record.
   */
  async install(packageKey: string, version?: string): Promise<SkillhubInstalledSkill> {
    const coord = parseSkillhubPackageKey(packageKey)
    if (coord === undefined) {
      throw new SkillhubError('unsupported-coordinate', `${packageKey} does not carry a SkillHub namespace and slug`, 400)
    }
    const manifest = await this.#client.files(coord, version)
    if (version !== undefined && manifest.version !== version) {
      throw new SkillhubError('not-found', `SkillHub does not publish ${version} for ${packageKey}`, 404)
    }
    const id = directoryId(coord.namespace, coord.slug)
    const activePath = join(this.#skillsRoot, id)
    const disabledPath = join(this.#disabledRoot, id)
    const wasDisabled = !await exists(activePath) && await exists(disabledPath)
    const staging = join(this.#skillsRoot, `${STAGING_PREFIX}${randomUUID()}`)
    const previous = join(this.#skillsRoot, `${PREVIOUS_PREFIX}${randomUUID()}`)

    await mkdir(staging, { recursive: true })
    let bytes: number
    try {
      bytes = await this.#download(coord, manifest.version, manifest.files, staging)
      // The registry validates a skill's name and description when it loads it,
      // so a package whose SKILL.md is unusable would install "successfully" and
      // then never appear. Reject it here, where the publisher's mistake is
      // visible and the staged directory can be discarded.
      await assertInstallableManifest(staging)
    } catch (error) {
      await rm(staging, { recursive: true, force: true })
      throw error
    }

    const destination = wasDisabled ? disabledPath : activePath
    await mkdir(dirname(destination), { recursive: true })
    const hadPrevious = await exists(destination)
    if (hadPrevious) await rename(destination, previous)
    try {
      await rename(staging, destination)
    } catch (error) {
      if (hadPrevious) await rename(previous, destination).catch(() => {})
      await rm(staging, { recursive: true, force: true })
      throw new SkillhubError('install-failed', `could not publish the skill directory: ${error instanceof Error ? error.message : String(error)}`, 500)
    }
    if (hadPrevious) await rm(previous, { recursive: true, force: true })

    const entry: LedgerEntry = {
      packageKey,
      namespace: coord.namespace,
      slug: coord.slug,
      version: manifest.version,
      files: manifest.files.length,
      bytes,
      installedAt: new Date().toISOString(),
    }
    const ledger = await this.#readLedger()
    ledger.skills[id] = entry
    await this.#writeLedger(ledger)
    return this.#record(id, destination, !wasDisabled, entry)
  }

  /**
   * Remove an installed skill from both roots.
   * @param packageKey - catalog package key carrying the upstream coordinate.
   * @returns whether anything was removed.
   */
  async uninstall(packageKey: string): Promise<boolean> {
    const coord = parseSkillhubPackageKey(packageKey)
    if (coord === undefined) {
      throw new SkillhubError('unsupported-coordinate', `${packageKey} does not carry a SkillHub namespace and slug`, 400)
    }
    const id = directoryId(coord.namespace, coord.slug)
    return this.#remove(id)
  }

  /**
   * Remove one install by its directory id.
   *
   * A local package has no upstream coordinate, so it is addressed the way the
   * ledger and the roots already address everything: by the directory the
   * installer owns and the ledger row that names it.
   * @param id - the directory name under the skill root.
   * @returns whether anything was removed.
   * @throws {SkillhubError} when the id could not name a directory of this root.
   */
  async uninstallDirectory(id: string): Promise<boolean> {
    if (!SAFE_DIRECTORY_ID.test(id)) {
      throw new SkillhubError('invalid-request', `${id} is not a skill directory this installer owns`, 400)
    }
    return this.#remove(id)
  }

  async #remove(id: string): Promise<boolean> {
    let removed = false
    for (const root of [this.#skillsRoot, this.#disabledRoot]) {
      const path = join(root, id)
      if (await exists(path)) {
        await rm(path, { recursive: true, force: true })
        removed = true
      }
    }
    const ledger = await this.#readLedger()
    if (ledger.skills[id] !== undefined) {
      Reflect.deleteProperty(ledger.skills, id)
      await this.#writeLedger(ledger)
      removed = true
    }
    return removed
  }

  /**
   * Move an installed skill between the enabled and disabled roots.
   * @param packageKey - catalog package key carrying the upstream coordinate.
   * @param enabled - target state.
   * @returns the installed record at its new location.
   */
  async setEnabled(packageKey: string, enabled: boolean): Promise<SkillhubInstalledSkill> {
    const coord = parseSkillhubPackageKey(packageKey)
    if (coord === undefined) {
      throw new SkillhubError('unsupported-coordinate', `${packageKey} does not carry a SkillHub namespace and slug`, 400)
    }
    return this.setEnabledDirectory(directoryId(coord.namespace, coord.slug), enabled)
  }

  /**
   * Move one install between the enabled and disabled roots by its directory id.
   *
   * A local package — an archive someone imported, a directory they copied into
   * the skill root — has no upstream coordinate, so it is addressed the way the
   * ledger and the roots already address everything: by the directory the
   * installer owns. Without this, those rows could be listed and removed but
   * never switched, which makes a batch "disable these" impossible to honor.
   * @param id - the directory name under either skill root.
   * @param enabled - target state.
   * @returns the installed record at its new location.
   * @throws {SkillhubError} when the id is not a directory this installer owns.
   */
  async setEnabledDirectory(id: string, enabled: boolean): Promise<SkillhubInstalledSkill> {
    if (!SAFE_DIRECTORY_ID.test(id)) {
      throw new SkillhubError('invalid-request', `${id} is not a skill directory this installer owns`, 400)
    }
    const ledger = await this.#readLedger()
    const entry = ledger.skills[id]
    const source = join(enabled ? this.#disabledRoot : this.#skillsRoot, id)
    const destination = join(enabled ? this.#skillsRoot : this.#disabledRoot, id)
    const alreadyThere = await exists(destination)
    if (!await exists(source)) {
      if (!alreadyThere) throw new SkillhubError('not-found', `${id} is not installed`, 404)
      return this.#record(id, destination, enabled, entry)
    }
    await mkdir(dirname(destination), { recursive: true })
    if (alreadyThere) await rm(destination, { recursive: true, force: true })
    await rename(source, destination)
    return this.#record(id, destination, enabled, entry)
  }

  /**
   * One file's text from a directory this installer holds.
   *
   * A local package, or an install whose catalog record left the catalog, has
   * no upstream coordinate left to read from, so its overview and previews come
   * from the published directory. The roots are the boundary: a path that does
   * not exist under the addressed directory answers `not-found`.
   * @param id - the install's directory id.
   * @param path - package-relative path; `SKILL.md` when omitted.
   * @returns the file text and whether it was cut short.
   */
  async localFileText(id: string, path: string): Promise<{ path: string; bytes: Buffer }> {
    if (!SAFE_DIRECTORY_ID.test(id)) {
      throw new SkillhubError('invalid-request', `${id} is not a skill directory this installer owns`, 400)
    }
    if (!isSafeSkillFilePath(path)) throw new SkillhubError('invalid-request', `unsafe skill file path: ${path}`, 400)
    for (const root of [this.#skillsRoot, this.#disabledRoot]) {
      const directory = join(root, id)
      if (!await exists(directory)) continue
      try {
        const bytes = await readFile(join(directory, ...path.split('/')))
        return { path, bytes }
      } catch {
        throw new SkillhubError('not-found', `${id} does not carry ${path}`, 404)
      }
    }
    throw new SkillhubError('not-found', `${id} is not installed`, 404)
  }

  /**
   * Upstream detail for one skill: versions (with security reports) and the
   * file list of the requested or latest version.
   * @param packageKey - catalog package key carrying the upstream coordinate.
   * @param version - version whose file list is reported; omitted reports latest.
   * @returns the detail payload the browser drawer renders.
   */
  async detail(packageKey: string, version?: string): Promise<SkillhubDetail> {
    const coord = parseSkillhubPackageKey(packageKey)
    if (coord === undefined) {
      throw new SkillhubError('unsupported-coordinate', `${packageKey} does not carry a SkillHub namespace and slug`, 400)
    }
    const [detail, manifest] = await Promise.all([
      this.#client.versions(coord),
      this.#client.files(coord, version),
    ])
    return {
      namespace: coord.namespace,
      slug: coord.slug,
      name: detail.name,
      summary: detail.summary,
      version: manifest.version,
      files: manifest.files,
      versions: detail.versions,
    }
  }

  /**
   * One file's text from a version's package.
   *
   * The drawer's overview is the package's own `SKILL.md` — the file the
   * Harness loads — so it is read exactly like the installer would read it:
   * the path is checked against the same traversal rule and the request is
   * pinned to the version whose manifest listed it.
   * @param packageKey - catalog package key carrying the upstream coordinate.
   * @param path - package-relative path; `SKILL.md` when omitted.
   * @param version - exact version; omitted reads the current latest.
   * @returns the file text and whether it was cut short.
   */
  async fileText(packageKey: string, path: string, version?: string): Promise<{ path: string; bytes: Buffer }> {
    const coord = parseSkillhubPackageKey(packageKey)
    if (coord === undefined) {
      throw new SkillhubError('unsupported-coordinate', `${packageKey} does not carry a SkillHub namespace and slug`, 400)
    }
    if (!isSafeSkillFilePath(path)) throw new SkillhubError('invalid-request', `unsafe skill file path: ${path}`, 400)
    const pinned = version ?? (await this.#client.files(coord)).version
    const bytes = await this.#client.readFile(coord, path, pinned)
    if (bytes === undefined) {
      throw new SkillhubError('not-found', `SkillHub does not list ${path} at ${pinned}`, 404)
    }
    return { path, bytes }
  }
}
