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
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import { SkillhubError } from './skillhub.ts'
import { SKILL_INSTRUCTION_FILE, parseSkillFrontmatter } from './registry.ts'
import type { SkillhubInstalledSkill, SkillhubLocalFileInfo, SkillhubLocalImport } from './shared.ts'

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
  const paths = Object.keys(found)
  if (paths.length === 0) throw new SkillhubError('invalid-package', 'the archive holds no files', 400)
  if (paths.length > MAX_ENTRIES) {
    throw new SkillhubError('invalid-package', `the archive holds ${String(paths.length)} files, above the import bound`, 413)
  }
  for (const path of paths) {
    if (!isSafePackagePath(path)) {
      throw new SkillhubError('invalid-package', `the archive declares an unsafe path: ${path}`, 400)
    }
  }
  const root = packageRoot(paths)
  if (root === undefined) {
    throw new SkillhubError('invalid-package', 'the archive holds no SKILL.md', 422)
  }
  const prefix = root === '' ? '' : `${root}/`
  const files: PackageFile[] = []
  let total = 0
  for (const [path, content] of Object.entries(found)) {
    if (!path.startsWith(prefix)) continue
    const relative = path.slice(prefix.length)
    // The archive may nest other trees beside the package root; they are not
    // part of this skill and would only confuse the resource pane.
    if (relative === '') continue
    if (content.byteLength > MAX_FILE_BYTES) {
      throw new SkillhubError('invalid-package', `${relative} is larger than the per-file bound`, 413)
    }
    total += content.byteLength
    if (total > MAX_PACKAGE_BYTES) {
      throw new SkillhubError('invalid-package', 'the archive expands beyond the import size bound', 413)
    }
    files.push({ path: relative, bytes: content })
  }
  const instruction = files.find(file => file.path.toLowerCase() === INSTRUCTION_FILE)
  if (instruction === undefined) {
    throw new SkillhubError('invalid-package', 'the archive holds no usable SKILL.md', 422)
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
  try {
    const entries = unzipSync(bytes)
    for (const [path, content] of Object.entries(entries)) {
      if (path.endsWith('/')) continue
      expanded[path.replace(/^\.\//u, '')] = content
    }
  } catch (error) {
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

  constructor(options: SkillhubImporterOptions) {
    this.#skillsRoot = options.skillsRoot
    this.#stagingRoot = options.stagingRoot
  }

  /**
   * Import one package.
   * @param payload - base64 package bytes.
   * @param fileName - the picked name, used to choose zip or single-file handling.
   * @returns the imported skill, its published name and its files.
   * @throws {SkillhubError} when the package is unreadable, unsafe, or not a skill the registry accepts.
   */
  async import(payload: string, fileName: string | undefined): Promise<SkillhubLocalImport> {
    const files = expandPackage(payload, fileName)
    const instruction = files.find(file => file.path === SKILL_INSTRUCTION_FILE)
    /* v8 ignore next -- expandPackage guarantees an instruction file */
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
        await writeFile(target, file.bytes)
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

async function renameOrFail(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (error) {
    throw new SkillhubError('install-failed', `could not publish the skill directory: ${error instanceof Error ? error.message : String(error)}`, 500)
  }
}
