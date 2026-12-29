/**
 * Local skill packages: unpack a picked `.zip` (or a single loose `.md`) into a
 * skill directory the registry accepts.
 *
 * The browser can pick a file and read bytes, but it cannot write the Harness
 * skill root, so the unpacking and the validation belong here — beside the
 * catalog installer, with the same rules. A package is rejected rather than
 * repaired: an archive entry that is absolute, carries `..`, is a symlink, or
 * declares a size the decompressed bytes do not match never reaches the disk,
 * and a `SKILL.md` the registry would refuse is refused here where the
 * importer can still discard the staged directory.
 *
 * Zip handling goes through `fflate`'s synchronous unzip, which decompresses
 * the whole archive in memory: the route's body bound is therefore also the
 * memory bound, and a declared entry count or total size above the same bounds
 * is refused before any entry is expanded.
 * @module @deepseek-ai/dsh-sdkwork-skillhub/import
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import { cloneGitSource, validateGitSource, type SkillhubGitRunner } from './git.ts'
import { SkillhubError, sha256Hex } from './skillhub.ts'
import { SKILL_INSTRUCTION_FILE, parseSkillFrontmatter } from './registry.ts'
import type {
  SkillhubGitSource, SkillhubImportFile, SkillhubInstalledSkill, SkillhubLocalFileInfo, SkillhubLocalImport,
} from './shared.ts'

/** Package-relative paths never exceed this, the same bound the catalog installer applies. */
const MAX_PATH_LENGTH = 512
/** One file a package may contribute. */
const MAX_FILE_BYTES = 8 * 1024 * 1024
/** The whole unpacked package. */
const MAX_PACKAGE_BYTES = 64 * 1024 * 1024
/** Entries in one package, directories included. */
const MAX_ENTRIES = 2_000
/** Directory depth, matched to the catalog installer's path rules. */
const MAX_SEGMENT_LENGTH = 128
/** A signed archive download is bounded like the Git clone. */
const ARCHIVE_DOWNLOAD_TIMEOUT_MS = 60_000
/** Failure responses are read with a small bound so error detail cannot exhaust memory. */
const MAX_ERROR_BODY_BYTES = 64 * 1024

/** The instruction file names an archive may carry in place of `SKILL.md`. */
const INSTRUCTION_FILE = SKILL_INSTRUCTION_FILE.toLowerCase()

/**
 * Whether a package-relative path is safe to write under the staged directory.
 *
 * Mirrors the catalog installer's rule: no absolute path, no backslash, no NUL,
 * no empty, `.` or `..` segment. A zip that names any of those is refused
 * outright instead of having the offending entry skipped, because a package is
 * published whole or not at all.
 * @param path - the archive entry's declared path.
 * @returns whether the path may be written.
 */
export function isSafePackagePath(path: string): boolean {
  if (path === '' || path.length > MAX_PATH_LENGTH) return false
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return false
    if (segment.length > MAX_SEGMENT_LENGTH) return false
  }
  return true
}

/**
 * Find the package root inside an archive's file list.
 *
 * A published skill bundle is usually a directory inside the zip
 * (`my-skill/SKILL.md`), but a zip of its contents (`SKILL.md` at the top) is
 * just as common. The root is the shortest directory holding an instruction
 * file, so an archive with several nested skills still imports the outermost
 * one deterministically; the rest of the tree is kept as that skill's
 * resources.
 * @param paths - every file path in the archive, `/`-separated.
 * @returns the package-relative directory prefix (`''` for the archive root), or undefined when no instruction file exists.
 */
export function packageRoot(paths: readonly string[]): string | undefined {
  let best: string | undefined
  for (const path of paths) {
    const segments = path.split('/')
    const file = segments.at(-1)
    /* v8 ignore next -- split always yields a segment and isSafePackagePath rejected empty names */
    if (file === undefined || file.toLowerCase() !== INSTRUCTION_FILE) continue
    const directory = segments.slice(0, -1).join('/')
    if (best === undefined || directory.length < best.length) best = directory
  }
  return best
}

/** One file of a package, ready to write. */
interface PackageFile {
  /** Path relative to the package root. */
  path: string
  readonly bytes: Uint8Array
}

/**
 * Expand a base64 payload into the files of one package.
 *
 * The archive's own directory entries are dropped (the writer recreates
 * directories), every remaining entry is checked with
 * {@link isSafePackagePath}, and the tree is re-rooted at
 * {@link packageRoot} so a zip of a folder and a zip of a folder's contents
 * import identically.
 * @param payload - base64 package bytes.
 * @param fileName - the picked name; a `.md` file is imported as one instruction file.
 * @returns the package files, `SKILL.md` first.
 * @throws {SkillhubError} when the payload is not decodable, not a zip, or declares an unsafe or oversized entry.
 */
export function expandPackage(payload: string, fileName: string | undefined): PackageFile[] {
  let bytes: Buffer
  try {
    bytes = Buffer.from(payload, 'base64')
  } catch {
    throw new SkillhubError('invalid-package', 'the package payload is not valid base64', 400)
  }
  if (bytes.byteLength === 0) throw new SkillhubError('invalid-package', 'the package is empty', 400)

  // A single loose markdown file: the package is that file, published as SKILL.md.
  const named = fileName === undefined ? '' : basename(fileName).toLowerCase()
  const zipNamed = named.endsWith('.zip')
  if (!zipNamed && !named.endsWith('.md') && named !== '') {
    throw new SkillhubError('invalid-package', 'the package must be a .zip bundle or a SKILL.md file', 400)
  }
  if (!zipNamed && !looksLikeZip(bytes)) {
    if (bytes.byteLength > MAX_FILE_BYTES) {
      throw new SkillhubError('invalid-package', 'the package file is too large', 413)
    }
    return [{ path: SKILL_INSTRUCTION_FILE, bytes }]
  }

  const found: Record<string, Uint8Array> = unzipOrThrow(bytes)
  return packageFiles(Object.entries(found).map(([path, content]) => ({ path, bytes: content })))
}

/** One source file before the package root is resolved. */
interface SourceFile {
  /** Path as the archive or picked folder supplied it, `/`-separated. */
  readonly path: string
  readonly bytes: Uint8Array
}

/**
 * Validate and re-root the files of one package.
 *
 * Archives and picked folders use the same rules: bounded entry count, safe
 * relative paths, the shallowest directory carrying `SKILL.md` as the package
 * root, bounded file and package sizes, and a `SKILL.md` at that root. The
 * result is ordered with `SKILL.md` first and every other path sorted.
 * @param source - the files as read from the archive or picked folder.
 * @returns the package files, `SKILL.md` first.
 * @throws {SkillhubError} when the package is empty, unsafe, oversized, or has no usable `SKILL.md`.
 */
function packageFiles(source: readonly SourceFile[]): PackageFile[] {
  if (source.length === 0) throw new SkillhubError('invalid-package', 'the package holds no files', 400)
  if (source.length > MAX_ENTRIES) {
    throw new SkillhubError('invalid-package', `the package holds ${String(source.length)} files, above the import bound`, 413)
  }
  const seen = new Set<string>()
  for (const file of source) {
    if (!isSafePackagePath(file.path)) {
      throw new SkillhubError('invalid-package', `the package declares an unsafe path: ${file.path}`, 400)
    }
    if (seen.has(file.path)) {
      throw new SkillhubError('invalid-package', `the package repeats a path: ${file.path}`, 400)
    }
    seen.add(file.path)
  }
  const root = packageRoot(source.map(file => file.path))
  if (root === undefined) {
    throw new SkillhubError('invalid-package', 'the package holds no SKILL.md', 422)
  }
  const prefix = root === '' ? '' : `${root}/`
  const files: PackageFile[] = []
  let total = 0
  for (const entry of source) {
    if (!entry.path.startsWith(prefix)) continue
    const relative = entry.path.slice(prefix.length)
    // The archive may nest other trees beside the package root; they are not
    // part of this skill and would only confuse the resource pane.
    if (relative === '') continue
    if (entry.bytes.byteLength > MAX_FILE_BYTES) {
      throw new SkillhubError('invalid-package', `${relative} is larger than the per-file bound`, 413)
    }
    total += entry.bytes.byteLength
    if (total > MAX_PACKAGE_BYTES) {
      throw new SkillhubError('invalid-package', 'the package expands beyond the import size bound', 413)
    }
    files.push({ path: relative, bytes: entry.bytes })
  }
  const instruction = files.find(file => file.path.toLowerCase() === INSTRUCTION_FILE)
  if (instruction === undefined) {
    throw new SkillhubError('invalid-package', 'the package holds no usable SKILL.md', 422)
  }
  // The registry loads exactly `SKILL.md`; a package that ships `skill.md`
  // would otherwise import "successfully" and never appear.
  if (instruction.path !== SKILL_INSTRUCTION_FILE) instruction.path = SKILL_INSTRUCTION_FILE
  files.sort((left, right) => {
    if (left.path === SKILL_INSTRUCTION_FILE) return -1
    if (right.path === SKILL_INSTRUCTION_FILE) return 1
    return left.path.localeCompare(right.path)
  })
  return files
}

/**
 * Expand the files of one picked folder into the files of one package.
 *
 * The browser reads a picked folder into file bytes, so the same validation as
 * an archive runs here: every path is relative and traversal-free, the package
 * root is the shallowest directory holding `SKILL.md`, and the same file,
 * package and entry bounds apply before anything reaches the skill root.
 * @param files - the folder's files with base64 bytes and folder-relative paths.
 * @returns the package files, `SKILL.md` first.
 * @throws {SkillhubError} when the folder is empty, unsafe, oversized, or has no usable `SKILL.md`.
 */
export function expandFolder(files: readonly SkillhubImportFile[]): PackageFile[] {
  if (!Array.isArray(files) || files.length === 0) {
    throw new SkillhubError('invalid-package', 'the folder holds no files', 400)
  }
  if (files.length > MAX_ENTRIES) {
    throw new SkillhubError('invalid-package', `the folder holds ${String(files.length)} files, above the import bound`, 413)
  }
  const source: SourceFile[] = []
  const entries: readonly unknown[] = files
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) {
      throw new SkillhubError('invalid-package', 'the folder contains an unreadable file entry', 400)
    }
    const file = entry as Record<string, unknown>
    const path = file.path
    const content = file.content
    if (typeof path !== 'string' || typeof content !== 'string') {
      throw new SkillhubError('invalid-package', 'the folder contains an unreadable file entry', 400)
    }
    let bytes: Buffer
    try {
      bytes = Buffer.from(content, 'base64')
    } catch {
      throw new SkillhubError('invalid-package', 'a folder file is not valid base64', 400)
    }
    source.push({ path, bytes })
  }
  return packageFiles(source)
}

/** Verify an archive's declared SHA-256 before it is unpacked. */
function assertPackageChecksum(bytes: Uint8Array, checksumSha256: string): void {
  if (!/^[a-f0-9]{64}$/iu.test(checksumSha256)) {
    throw new SkillhubError('invalid-request', 'checksumSha256 must be a 64-character hex digest', 400)
  }
  if (sha256Hex(bytes) !== checksumSha256.toLowerCase()) {
    throw new SkillhubError('checksum', 'the downloaded archive does not match its SHA-256 checksum', 502)
  }
}

/** Read a response body with a hard byte bound, so a URL cannot exhaust memory. */
async function readResponseBytes(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader()
  if (reader === undefined) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value === undefined) continue
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      throw new SkillhubError('invalid-package', 'the downloaded archive is too large', 413)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk)))
}

/** Extract readable server error text from one bounded failure response body. */
function failureDetailFromBody(text: string): string {
  const trimmed = text.trim()
  if (trimmed === '') return ''
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      const nested = record.problem !== null && typeof record.problem === 'object' && !Array.isArray(record.problem)
        ? record.problem as Record<string, unknown>
        : undefined
      let detail = ''
      for (const candidate of [nested?.detail, nested?.title, nested?.message, record.detail, record.title, record.message, record.reason, record.diagnostic, typeof record.error === 'string' ? record.error : undefined]) {
        if (typeof candidate === 'string' && candidate.trim() !== '') { detail = candidate.trim(); break }
      }
      const items = Array.isArray(nested?.errors) ? nested.errors : record.errors
      const messages: string[] = []
      if (Array.isArray(items)) {
        for (const entry of items) {
          if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
          const field = entry as Record<string, unknown>
          const message = typeof field.message === 'string' ? field.message.trim() : ''
          if (message === '') continue
          const name = typeof field.field === 'string' ? field.field.trim() : ''
          const line = name === '' ? message : `${name}: ${message}`
          if (!detail.includes(line)) messages.push(line)
        }
      }
      if (messages.length > 0) return detail === '' ? messages.join('; ') : `${detail} (${messages.join('; ')})`
      if (detail !== '') return detail
    }
  } catch (cause) {
    void cause
  }
  return trimmed.startsWith('<') ? '' : trimmed.slice(0, 300)
}

async function archiveDownloadErrorMessage(response: Response): Promise<string> {
  const base = `the skill archive download answered ${String(response.status)}`
  let body = ''
  try {
    body = (await readResponseBytes(response, MAX_ERROR_BODY_BYTES)).toString('utf8')
  } catch (cause) {
    void cause
  }
  const detail = failureDetailFromBody(body)
  return detail === '' ? base : `${base}: ${detail}`
}

/** Read every regular file under a cloned repository path, bounding before read. */
async function readDirectorySource(directory: string): Promise<SourceFile[]> {
  const files: SourceFile[] = []
  let total = 0
  const walk = async (relative: string): Promise<void> => {
    const entries = await readdir(relative === '' ? directory : join(directory, ...relative.split('/')), {
      withFileTypes: true,
    })
    for (const entry of entries) {
      // Git metadata is never part of a skill package; a repository-root
      // package would otherwise copy .git into the skill directory.
      if (entry.name === '.git') continue
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (!isSafePackagePath(path)) {
        throw new SkillhubError('invalid-package', `the Git package declares an unsafe path: ${path}`, 400)
      }
      if (entry.isSymbolicLink()) {
        throw new SkillhubError('invalid-package', `the Git package declares a symbolic link: ${path}`, 400)
      }
      if (entry.isDirectory()) {
        await walk(path)
        continue
      }
      if (!entry.isFile()) {
        throw new SkillhubError('invalid-package', `the Git package declares an unsupported entry: ${path}`, 400)
      }
      if (files.length >= MAX_ENTRIES) {
        throw new SkillhubError('invalid-package', `the Git package holds more than ${String(MAX_ENTRIES)} files`, 413)
      }
      const fullPath = join(directory, ...path.split('/'))
      const info = await stat(fullPath)
      if (info.size > MAX_FILE_BYTES) {
        throw new SkillhubError('invalid-package', `${path} is larger than the per-file bound`, 413)
      }
      total += info.size
      if (total > MAX_PACKAGE_BYTES) {
        throw new SkillhubError('invalid-package', 'the Git package expands beyond the import size bound', 413)
      }
      files.push({ path, bytes: await readFile(fullPath) })
    }
  }
  await walk('')
  if (files.length === 0) {
    throw new SkillhubError('invalid-package', 'the Git package holds no files', 400)
  }
  return files
}

/** Whether the bytes start with a zip local-file header. */
function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)
}

/**
 * Unzip in memory, mapping any decoder failure onto the route's error code.
 *
 * fflate reports malformed archives, unsupported compression and failed
 * checksums as an error string; none of them are recoverable, and all of them
 * mean the package is not what it claims.
 * @param bytes - the archive bytes.
 * @returns the archive's files by path; directory entries are dropped.
 * @throws {SkillhubError} when the archive cannot be decoded.
 */
function unzipOrThrow(bytes: Uint8Array): Record<string, Uint8Array> {
  const expanded: Record<string, Uint8Array> = {}
  let declaredEntries = 0
  let declaredBytes = 0
  try {
    const entries = unzipSync(bytes, {
      filter: (file) => {
        if (file.name.endsWith('/')) return false
        declaredEntries += 1
        if (declaredEntries > MAX_ENTRIES) {
          throw new SkillhubError('invalid-package', `the package holds more than ${String(MAX_ENTRIES)} files`, 413)
        }
        if (file.originalSize > MAX_FILE_BYTES) {
          throw new SkillhubError('invalid-package', `${file.name} is larger than the per-file bound`, 413)
        }
        declaredBytes += file.originalSize
        if (declaredBytes > MAX_PACKAGE_BYTES) {
          throw new SkillhubError('invalid-package', 'the package expands beyond the import size bound', 413)
        }
        return true
      },
    })
    for (const [path, content] of Object.entries(entries)) {
      if (path.endsWith('/')) continue
      expanded[path.replace(/^\.\//u, '')] = content
    }
  } catch (error) {
    if (error instanceof SkillhubError) throw error
    throw new SkillhubError(
      'invalid-package',
      `the archive could not be read: ${error instanceof Error ? error.message : String(error)}`,
      400,
    )
  }
  return expanded
}

/** Directory id for a local import, derived from the skill's own name. */
function importDirectoryId(name: string): string {
  return `local--${name.replaceAll(/[^a-z0-9-]+/gu, '-').slice(0, 96)}`
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/** Files written for one import, `SKILL.md` included. */
async function listFiles(directory: string): Promise<SkillhubLocalFileInfo[]> {
  const files: SkillhubLocalFileInfo[] = []
  const walk = async (relative: string): Promise<void> => {
    const entries = await readdir(join(directory, relative), { withFileTypes: true })
    for (const entry of entries) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(path)
        continue
      }
      if (!entry.isFile()) continue
      const info = await stat(join(directory, path))
      files.push({ path, size: info.size })
    }
  }
  await walk('')
  return files.sort((left, right) => {
    if (left.path === SKILL_INSTRUCTION_FILE) return -1
    if (right.path === SKILL_INSTRUCTION_FILE) return 1
    return left.path.localeCompare(right.path)
  })
}

/** Local package importer options. */
export interface SkillhubImporterOptions {
  /** The enabled skill root (`$DSH_HOME/skills`); imported files are live skills here. */
  skillsRoot: string
  /**
   * Where the package is written and validated before it is published. It must
   * be on the same filesystem as `skillsRoot`, which is what makes the swap a
   * single rename.
   */
  stagingRoot: string
  /** Fetch seam for downloaded archives; defaults to the Host's global fetch. */
  fetchImpl?: typeof fetch
  /** Clone seam for Git sources; defaults to the Host git runner. */
  gitRunner?: SkillhubGitRunner
  /** Clone seam for tests; overrides the Git source materializer. */
  gitClone?: (source: SkillhubGitSource, directory: string) => Promise<void>
}

const STAGING_PREFIX = '.import-'
const PREVIOUS_PREFIX = '.import-previous-'

/**
 * Writes a picked package into the enabled skill root.
 *
 * An import is addressed by the package's own skill name, so re-importing the
 * same package replaces the previous install instead of accumulating numbered
 * copies; files the package no longer ships disappear with it. A package whose
 * `SKILL.md` the registry would reject is refused before anything is published.
 */
export class SkillhubImporter {
  readonly #skillsRoot: string
  readonly #stagingRoot: string
  readonly #fetchImpl: typeof fetch | undefined
  readonly #gitRunner: SkillhubGitRunner | undefined
  readonly #gitClone: ((source: SkillhubGitSource, directory: string) => Promise<void>) | undefined

  constructor(options: SkillhubImporterOptions) {
    this.#skillsRoot = options.skillsRoot
    this.#stagingRoot = options.stagingRoot
    this.#fetchImpl = options.fetchImpl
    this.#gitRunner = options.gitRunner
    this.#gitClone = options.gitClone
  }

  /**
   * Import one package.
   * @param payload - base64 package bytes.
   * @param fileName - the picked name, used to choose zip or single-file handling.
   * @returns the imported skill, its published name and its files.
   * @throws {SkillhubError} when the package is unreadable, unsafe, or not a skill the registry accepts.
   */
  async import(payload: string, fileName: string | undefined, checksumSha256?: string): Promise<SkillhubLocalImport> {
    if (checksumSha256 !== undefined) {
      assertPackageChecksum(Buffer.from(payload, 'base64'), checksumSha256)
    }
    return this.#install(expandPackage(payload, fileName))
  }

  /**
   * Import one archive fetched from a short-lived https URL.
   *
   * The Host downloads the bytes instead of the browser so the signed Drive URL
   * never needs CORS access and the archive stays subject to the Host's own
   * size and checksum bounds.
   * @param url - archive https URL.
   * @param fileName - picked or derived archive name, `.zip` or `.md`.
   * @param checksumSha256 - expected SHA-256 when the source publishes one.
   * @returns the imported skill.
   */
  async importUrl(url: string, fileName: string | undefined, checksumSha256?: string): Promise<SkillhubLocalImport> {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new SkillhubError('invalid-request', 'archiveUrl must be an absolute https URL', 400)
    }
    if (parsed.protocol !== 'https:') {
      throw new SkillhubError('invalid-request', 'archiveUrl must be an absolute https URL', 400)
    }
    const fetchImpl = this.#fetchImpl ?? fetch
    let response: Response
    try {
      response = await fetchImpl(url, {
        headers: { accept: 'application/zip, application/octet-stream' },
        redirect: 'follow',
        signal: AbortSignal.timeout(ARCHIVE_DOWNLOAD_TIMEOUT_MS),
      })
    } catch (error) {
      throw new SkillhubError(
        'unavailable',
        `could not download the skill archive: ${error instanceof Error ? error.message : String(error)}`,
        502,
      )
    }
    if (!response.ok) {
      throw new SkillhubError('unavailable', await archiveDownloadErrorMessage(response), 502)
    }
    const declaredLength = response.headers.get('content-length')
    if (declaredLength !== null) {
      const length = Number(declaredLength)
      if (Number.isFinite(length) && length > MAX_PACKAGE_BYTES) {
        await response.body?.cancel().catch(() => {})
        throw new SkillhubError('invalid-package', 'the downloaded archive is too large', 413)
      }
    }
    let bytes: Buffer
    try {
      bytes = await readResponseBytes(response, MAX_PACKAGE_BYTES)
    } catch (error) {
      if (error instanceof SkillhubError) throw error
      throw new SkillhubError(
        'unavailable',
        `could not read the skill archive: ${error instanceof Error ? error.message : String(error)}`,
        502,
      )
    }
    if (checksumSha256 !== undefined) assertPackageChecksum(bytes, checksumSha256)
    return this.#install(expandPackage(bytes.toString('base64'), fileName))
  }

  /**
   * Clone one Git repository path and import it as a skill package.
   *
   * The checkout is staged beside the other imports and removed after the
   * package has been validated or refused, so no repository working copy is
   * left behind.
   * @param source - repository URL, in-repository path, and optional ref.
   * @returns the imported skill.
   */
  async importGit(source: SkillhubGitSource): Promise<SkillhubLocalImport> {
    const normalized = validateGitSource(source)
    const cloneDirectory = join(this.#stagingRoot, `.git-${randomUUID()}`)
    await mkdir(this.#stagingRoot, { recursive: true })
    try {
      if (this.#gitClone !== undefined) {
        await this.#gitClone(normalized, cloneDirectory)
      } else {
        await cloneGitSource(normalized, cloneDirectory, this.#gitRunner)
      }
      const packageDirectory = normalized.repositoryPath === '.'
        ? cloneDirectory
        : join(cloneDirectory, ...normalized.repositoryPath.split('/'))
      const files = await readDirectorySource(packageDirectory)
      return await this.#install(packageFiles(files))
    } catch (error) {
      if (error instanceof SkillhubError) throw error
      throw new SkillhubError(
        'install-failed',
        `could not read the Git skill source: ${error instanceof Error ? error.message : String(error)}`,
        422,
      )
    } finally {
      await rm(cloneDirectory, { recursive: true, force: true })
    }
  }

  /**
   * Import one picked folder's files.
   * @param picked - the folder's files with base64 bytes and folder-relative paths.
   * @returns the imported skill, its published name and its files.
   * @throws {SkillhubError} when the folder is unreadable, unsafe, or not a skill the registry accepts.
   */
  async importFolder(picked: readonly SkillhubImportFile[]): Promise<SkillhubLocalImport> {
    return this.#install(expandFolder(picked))
  }

  async #install(files: readonly PackageFile[]): Promise<SkillhubLocalImport> {
    const instruction = files.find(file => file.path === SKILL_INSTRUCTION_FILE)
    /* v8 ignore next -- expandPackage and expandFolder guarantee an instruction file */
    if (instruction === undefined) throw new SkillhubError('invalid-package', 'the package holds no SKILL.md', 422)
    const manifest = parseSkillFrontmatter(new TextDecoder().decode(instruction.bytes))
    if (manifest === undefined) {
      throw new SkillhubError(
        'invalid-package',
        'SKILL.md needs a kebab-case name (lowercase letters, digits and single hyphens) and a description; the Harness would not load this skill',
        422,
      )
    }

    const id = importDirectoryId(manifest.name)
    const destination = join(this.#skillsRoot, id)
    await mkdir(this.#stagingRoot, { recursive: true })
    const staging = join(this.#stagingRoot, `${STAGING_PREFIX}${randomUUID()}`)
    const previous = join(this.#skillsRoot, `${PREVIOUS_PREFIX}${randomUUID()}`)
    await mkdir(staging, { recursive: true })
    try {
      for (const file of files) {
        const target = join(staging, ...file.path.split('/'))
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, normalizedInstructionBytes(file.path, file.bytes))
      }
    } catch (error) {
      await rm(staging, { recursive: true, force: true })
      throw new SkillhubError('install-failed', `could not write the package: ${error instanceof Error ? error.message : String(error)}`, 500)
    }

    const hadPrevious = await exists(destination)
    // The skill root may not exist yet on a fresh Harness home.
    await mkdir(this.#skillsRoot, { recursive: true })
    if (hadPrevious) await renameOrFail(destination, previous)
    try {
      await renameOrFail(staging, destination)
    } catch (error) {
      if (hadPrevious) await renameOrFail(previous, destination).catch(() => {})
      await rm(staging, { recursive: true, force: true })
      throw error
    }
    if (hadPrevious) await rm(previous, { recursive: true, force: true })

    const written = await listFiles(destination)
    const skill: SkillhubInstalledSkill = {
      id,
      namespace: 'local',
      slug: manifest.name,
      packageKey: '',
      version: '',
      enabled: true,
      directory: destination,
      files: written.length,
      bytes: written.reduce((total, file) => total + file.size, 0),
      installedAt: new Date().toISOString(),
    }
    return { skill, files: written, name: manifest.name, description: manifest.description }
  }
}

/** Strip a leading UTF-8 BOM from the instruction file so every skill loader parses it. */
function normalizedInstructionBytes(path: string, bytes: Uint8Array): Uint8Array {
  if (path !== SKILL_INSTRUCTION_FILE || bytes.byteLength < 3) return bytes
  if (bytes[0] !== 0xef || bytes[1] !== 0xbb || bytes[2] !== 0xbf) return bytes
  return bytes.subarray(3)
}

async function renameOrFail(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (error) {
    throw new SkillhubError('install-failed', `could not publish the skill directory: ${error instanceof Error ? error.message : String(error)}`, 500)
  }
}
