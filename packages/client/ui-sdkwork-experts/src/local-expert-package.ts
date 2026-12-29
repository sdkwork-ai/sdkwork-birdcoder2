/**
 * Local-expert package store owned by the DSH Host.
 *
 * A local-execution expert from `sdkwork-agents` is distributed as a ZIP
 * archive (`manifest.distribution`). The market resolves its Drive archive URL
 * and hands the descriptor to this service through the `sdkworkExperts`
 * Remote. The Host downloads, verifies and extracts the archive under the
 * profile home, keeps every installed version for rollback, and records which
 * version is active.
 *
 * Nothing here trusts the archive: the download is bounded by time and size,
 * the optional SHA-256 is verified, entry paths are confined to the staging
 * directory, and the entrypoint manifest must exist before a version becomes
 * active.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-experts/local-expert-package
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, type Dirent } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'

/** Service key the Host registers the local package store under. */
export const LOCAL_EXPERT_PACKAGES_SERVICE = 'sdkworkLocalExpertPackages'

/** Largest archive downloaded for one local expert package. */
export const LOCAL_EXPERT_ARCHIVE_MAX_BYTES = 512 * 1024 * 1024
/** Largest total inflated bytes accepted from one archive. */
export const LOCAL_EXPERT_ARCHIVE_MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024
/** Largest single inflated file accepted from one archive. */
export const LOCAL_EXPERT_ARCHIVE_MAX_FILE_BYTES = 8 * 1024 * 1024
/** Largest number of files accepted from one archive. */
export const LOCAL_EXPERT_ARCHIVE_MAX_FILES = 2_000
/** Largest instruction body returned from one package. */
const LOCAL_EXPERT_MAX_INSTRUCTIONS_CHARS = 200_000
const DEFAULT_TIMEOUT_MS = 120_000
const STATE_FILE = 'state.json'
const PACKAGE_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,95}$/u
// Managed-agent slugs may reach the 128-character expert slug bound.
const PACKAGE_SLUG_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,127}$/u
const PACKAGE_VERSION_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u
const CHECKSUM_PATTERN = /^[a-f0-9]{64}$/iu
const INSTRUCTION_FILES = [
  'INSTRUCTIONS.md', 'instructions.md', 'SYSTEM_PROMPT.md', 'system-prompt.md',
  'system_prompt.md', 'PROMPT.md', 'prompt.md', 'AGENTS.md', 'agent.md',
  'PERSONA.md', 'persona.md',
] as const

/** Install request resolved by the client from one managed local agent. */
export interface LocalExpertPackageDescriptor {
  readonly agentId: string
  readonly slug: string
  readonly engine: string
  readonly version: string
  readonly entrypoint: string
  readonly fileName: string
  readonly archiveUrl: string
  readonly checksum?: string
  readonly sizeBytes?: number
}

/** One extracted local package version kept on disk. */
export interface LocalExpertInstalledVersion {
  readonly version: string
  readonly engine: string
  readonly entrypoint: string
  readonly installedAt: string
  readonly checksum?: string
  readonly files: number
  readonly bytes: number
}

/** Request to switch the active version of one installed local expert. */
export interface LocalExpertPackageActivation {
  readonly agentId: string
  readonly slug: string
  readonly version: string
}

/** Installed versions and active pointer of one local expert. */
export interface LocalExpertPackageState {
  readonly agentId: string
  readonly slug: string
  readonly engine: string
  readonly activeVersion: string | null
  /**
   * Published version last installed or accepted from catalog sync. A user's
   * explicit activation of an older version keeps this pointer at the newer
   * version so auto-sync does not undo the pin until another new version lands.
   */
  readonly lastSyncedVersion: string | null
  readonly versions: readonly LocalExpertInstalledVersion[]
}

/** Result of one install/activate request. */
export interface LocalExpertPackageInstallResult {
  readonly package: LocalExpertPackageState
  readonly installedVersion: string
  readonly reused: boolean
}

/** Host service face the Remote and persona resolver consume. */
export interface LocalExpertPackageService {
  list(): Promise<LocalExpertPackageState[]>
  install(descriptor: LocalExpertPackageDescriptor): Promise<LocalExpertPackageInstallResult>
  /** Switch the active version to one already extracted under the package root. */
  activate(activation: LocalExpertPackageActivation): Promise<LocalExpertPackageState>
  /**
   * Read the active package's instructions by slug, falling back to matching
   * the stable managed-agent id when the Host catalog had to disambiguate the
   * expert's slug. A blank result means no active package matched.
   */
  readActiveInstructions(slug: string, agentId?: string): Promise<string | undefined>
}

interface StoredState {
  readonly agentId: string
  readonly slug: string
  readonly engine: string
  readonly activeVersion: string | null
  readonly lastSyncedVersion?: string | null
  readonly versions: LocalExpertInstalledVersion[]
}

interface ZipEntry {
  readonly path: string
  readonly method: number
  readonly compressedSize: number
  readonly uncompressedSize: number
  readonly localHeaderOffset: number
}

function invalid(message: string): Error {
  return new Error(`local-expert-package: ${message}`)
}

function safeSegment(value: unknown, field: string, preserveCase = false): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  const segment = preserveCase ? raw : raw.toLowerCase()
  const pattern = preserveCase
    ? PACKAGE_VERSION_SEGMENT
    : field === 'slug' ? PACKAGE_SLUG_SEGMENT : PACKAGE_SEGMENT
  if (!pattern.test(segment)) {
    throw invalid(`${field} is not a safe identifier`)
  }
  return segment
}

function normalizeEntrypoint(value: unknown): string {
  if (typeof value !== 'string') throw invalid('entrypoint must be a relative archive path')
  const candidate = value.trim().replaceAll('\\', '/').replace(/^\.\//u, '')
  if (candidate === '' || candidate.startsWith('/') || candidate.includes('\0')) {
    throw invalid('entrypoint must be a relative archive path')
  }
  if (candidate.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw invalid('entrypoint must be a normalized relative archive path')
  }
  return candidate
}

function normalizeEntryPath(raw: string): string {
  const candidate = raw.replaceAll('\\', '/').replace(/^\.\//u, '')
  if (candidate === '' || candidate.startsWith('/') || candidate.includes('\0')) {
    throw invalid(`archive entry path is invalid: ${raw}`)
  }
  if (/^[a-z]:\//iu.test(candidate)) throw invalid(`archive entry path is absolute: ${raw}`)
  if (candidate.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw invalid(`archive entry path is not normalized: ${raw}`)
  }
  return candidate
}

function readZipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  if (bytes.byteLength < 22) throw invalid('archive is not a valid ZIP file')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const minOffset = Math.max(0, bytes.byteLength - 65_557)
  let eocd = -1
  for (let offset = bytes.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset
      break
    }
  }
  if (eocd < 0) throw invalid('archive is not a valid ZIP file')
  const disk = view.getUint16(eocd + 4, true)
  const centralDisk = view.getUint16(eocd + 6, true)
  const diskEntries = view.getUint16(eocd + 8, true)
  const totalEntries = view.getUint16(eocd + 10, true)
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) {
    throw invalid('multi-disk ZIP archives are not supported')
  }
  if (totalEntries === 0xffff) throw invalid('ZIP64 archives are not supported')
  if (totalEntries > LOCAL_EXPERT_ARCHIVE_MAX_FILES) throw invalid('archive has too many files')
  const centralSize = view.getUint32(eocd + 12, true)
  const centralOffset = view.getUint32(eocd + 16, true)
  if (centralOffset + centralSize > bytes.byteLength) throw invalid('ZIP central directory extends past the archive')
  const decoder = new TextDecoder('utf-8', { fatal: false })
  const entries = new Map<string, ZipEntry>()
  let offset = centralOffset
  let totalUncompressed = 0
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > bytes.byteLength) throw invalid('ZIP central directory is truncated')
    if (view.getUint32(offset, true) !== 0x02014b50) throw invalid('ZIP central directory is corrupted')
    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const uncompressedSize = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const nameStart = offset + 46
    const nameEnd = nameStart + nameLength
    if (nameEnd + extraLength + commentLength > bytes.byteLength) throw invalid('ZIP central directory entry is truncated')
    if ((flags & 0x0001) !== 0) throw invalid('encrypted ZIP entries are not supported')
    const rawName = decoder.decode(bytes.subarray(nameStart, nameEnd))
    offset = nameEnd + extraLength + commentLength
    if (rawName.endsWith('/')) continue
    const path = normalizeEntryPath(rawName)
    if (method !== 0 && method !== 8) throw invalid(`unsupported ZIP method ${String(method)} for ${path}`)
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw invalid('ZIP64 entries are not supported')
    }
    if (uncompressedSize > LOCAL_EXPERT_ARCHIVE_MAX_FILE_BYTES) throw invalid(`archive entry is too large: ${path}`)
    totalUncompressed += uncompressedSize
    if (totalUncompressed > LOCAL_EXPERT_ARCHIVE_MAX_UNCOMPRESSED_BYTES) throw invalid('archive expands past the size limit')
    if (entries.has(path)) throw invalid(`archive carries a duplicate entry: ${path}`)
    entries.set(path, { path, method, compressedSize, uncompressedSize, localHeaderOffset: localOffset })
  }
  return entries
}

function readEntryBytes(bytes: Uint8Array, entry: ZipEntry): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const offset = entry.localHeaderOffset
  if (offset + 30 > bytes.byteLength) throw invalid(`ZIP entry ${entry.path} is truncated`)
  if (view.getUint32(offset, true) !== 0x04034b50) throw invalid(`ZIP local header for ${entry.path} is corrupted`)
  const nameLength = view.getUint16(offset + 26, true)
  const extraLength = view.getUint16(offset + 28, true)
  const dataStart = offset + 30 + nameLength + extraLength
  const dataEnd = dataStart + entry.compressedSize
  if (dataEnd > bytes.byteLength) throw invalid(`ZIP entry ${entry.path} extends past the archive`)
  const raw = bytes.subarray(dataStart, dataEnd)
  if (entry.method === 0) return raw
  try {
    const limit = Math.max(1, Math.min(LOCAL_EXPERT_ARCHIVE_MAX_FILE_BYTES, entry.uncompressedSize))
    const output = inflateRawSync(raw, { maxOutputLength: limit })
    if (output.byteLength > entry.uncompressedSize) throw invalid(`archive entry expands beyond its declared size: ${entry.path}`)
    return new Uint8Array(output.buffer, output.byteOffset, output.byteLength)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('local-expert-package:')) throw error
    throw invalid(`ZIP entry ${entry.path} could not be inflated`)
  }
}

function resolveInside(root: string, relative: string): string {
  const target = resolve(root, relative)
  const prefix = resolve(root) + sep
  if (target !== resolve(root) && !target.startsWith(prefix)) throw invalid(`archive entry escapes the target directory: ${relative}`)
  return target
}

function resolveWithin(root: string, target: string): string | undefined {
  const resolvedRoot = resolve(root)
  const resolvedTarget = resolve(target)
  if (resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + sep)) return resolvedTarget
  return undefined
}

async function readOptionalText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8')
  } catch (error: unknown) {
    // A missing optional file is an expected state while resolving candidates.
    void error
    return undefined
  }
}

async function readJson<T>(file: string): Promise<T | undefined> {
  const text = await readOptionalText(file)
  if (text === undefined) return undefined
  try {
    return JSON.parse(text) as T
  } catch (error: unknown) {
    // A malformed optional JSON file is ignored by the caller's fallback.
    void error
    return undefined
  }
}

async function writeState(slugDir: string, state: StoredState): Promise<void> {
  const target = join(slugDir, STATE_FILE)
  const staging = `${target}.${randomUUID()}.tmp`
  await writeFile(staging, JSON.stringify(state, null, 2), 'utf8')
  await rename(staging, target)
}

function copyState(state: StoredState): LocalExpertPackageState {
  return {
    agentId: state.agentId,
    slug: state.slug,
    engine: state.engine,
    activeVersion: state.activeVersion,
    lastSyncedVersion: state.lastSyncedVersion ?? null,
    versions: [...state.versions].sort((left, right) => right.version.localeCompare(left.version, undefined, { numeric: true })),
  }
}

function validateActivation(value: LocalExpertPackageActivation): LocalExpertPackageActivation {
  const agentId = value.agentId.trim()
  if (agentId === '' || agentId.length > 192) throw invalid('agentId is required')
  return {
    agentId,
    slug: safeSegment(value.slug, 'slug'),
    version: safeSegment(value.version, 'version', true),
  }
}

function archiveMatchesInstalled(
  descriptor: ReturnType<typeof validateDescriptor>,
  installed: LocalExpertInstalledVersion,
): boolean {
  // With no declared checksum an already extracted same-version package is
  // reused; a declared checksum must match the stored extract so a republished
  // archive under the same version is verified and replaced.
  return descriptor.checksum === undefined || installed.checksum === descriptor.checksum
}

function validateDescriptor(value: LocalExpertPackageDescriptor): {
  agentId: string
  slug: string
  engine: string
  version: string
  entrypoint: string
  archiveUrl: string
  checksum?: string
  sizeBytes?: number
} {
  const agentId = value.agentId.trim()
  if (agentId === '' || agentId.length > 192) throw invalid('agentId is required')
  const slug = safeSegment(value.slug, 'slug')
  const engine = safeSegment(value.engine, 'engine')
  const version = safeSegment(value.version, 'version', true)
  const entrypoint = normalizeEntrypoint(value.entrypoint)
  let url: URL
  try {
    url = new URL(value.archiveUrl)
  } catch {
    throw invalid('archiveUrl must be an absolute URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw invalid('archiveUrl must be an http(s) URL')
  if (url.username !== '' || url.password !== '') throw invalid('archiveUrl must not carry credentials')
  const rawChecksum = typeof value.checksum === 'string' ? value.checksum.trim() : ''
  const checksum = rawChecksum === '' ? undefined : rawChecksum.toLowerCase()
  if (checksum !== undefined && !CHECKSUM_PATTERN.test(checksum)) {
    throw invalid('checksum must be 64 hex characters')
  }
  const sizeBytes = typeof value.sizeBytes === 'number' && Number.isFinite(value.sizeBytes) && value.sizeBytes > 0
    ? Math.trunc(value.sizeBytes)
    : undefined
  if (sizeBytes !== undefined && sizeBytes > LOCAL_EXPERT_ARCHIVE_MAX_BYTES) {
    throw invalid('declared archive size exceeds the limit')
  }
  return {
    agentId,
    slug,
    engine,
    version,
    entrypoint,
    archiveUrl: url.href,
    ...(checksum === undefined ? {} : { checksum }),
    ...(sizeBytes === undefined ? {} : { sizeBytes }),
  }
}

async function readFailureText(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) return ''
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value === undefined) continue
    if (total + value.byteLength > 65_536) {
      chunks.push(value.subarray(0, 65_536 - total))
      await reader.cancel().catch((cause: unknown) => { void cause })
      break
    }
    chunks.push(value)
    total += value.byteLength
  }
  const text = Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString('utf8').trim()
  if (text === '') return ''
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      const problem = record.problem !== null && typeof record.problem === 'object' && !Array.isArray(record.problem)
        ? record.problem as Record<string, unknown>
        : undefined
      let detail = ''
      for (const value of [problem?.detail, problem?.title, problem?.message, record.detail, record.title, record.message, record.reason, record.diagnostic, record.error]) {
        if (typeof value === 'string' && value.trim() !== '') { detail = value.trim(); break }
      }
      const errors = problem?.errors ?? record.errors
      const lines = Array.isArray(errors)
        ? errors.map((entry) => {
          if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return ''
          const item = entry as Record<string, unknown>
          const field = typeof item.field === 'string' ? item.field.trim() : ''
          const message = typeof item.message === 'string' ? item.message.trim() : ''
          if (message === '') return ''
          return field === '' ? message : `${field}: ${message}`
        }).filter(line => line !== '' && !detail.includes(line))
        : []
      if (lines.length > 0) return detail === '' ? lines.join('; ') : `${detail} (${lines.join('; ')})`
      if (detail !== '') return detail
    }
  } catch (cause) {
    void cause
  }
  return text.startsWith('<') ? '' : text.slice(0, 300)
}

async function downloadArchive(
  descriptor: ReturnType<typeof validateDescriptor>,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<Uint8Array> {
  const response = await fetchImpl(descriptor.archiveUrl, {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'application/zip, application/octet-stream;q=0.9, */*;q=0.1' },
  })
  if (!response.ok) {
    const failure = await readFailureText(response)
    throw invalid(failure === ''
      ? `archive download failed with HTTP ${String(response.status)}`
      : `archive download failed with HTTP ${String(response.status)}: ${failure}`)
  }
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > LOCAL_EXPERT_ARCHIVE_MAX_BYTES) {
    await response.body?.cancel().catch((cause: unknown) => { void cause })
    throw invalid(`archive is ${String(declared)} bytes, over the ${String(LOCAL_EXPERT_ARCHIVE_MAX_BYTES)} byte limit`)
  }
  const body = response.body
  if (body === null) throw invalid('archive response carried no body')
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > LOCAL_EXPERT_ARCHIVE_MAX_BYTES) {
      await reader.cancel().catch((cause: unknown) => { void cause })
      throw invalid('archive exceeds the download size limit')
    }
    chunks.push(value)
  }
  const output = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.byteLength
  }
  return output
}

async function readOptionalDirectory(rootDir: string): Promise<Dirent[]> {
  try {
    return await readdir(rootDir, { withFileTypes: true })
  } catch (error: unknown) {
    // The package root is created on first install; absent means none installed.
    void error
    return []
  }
}

async function listStates(rootDir: string): Promise<StoredState[]> {
  const entries = await readOptionalDirectory(rootDir)
  const states: StoredState[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const state = await readJson<StoredState>(join(rootDir, entry.name, STATE_FILE))
    if (state === undefined || state.slug !== entry.name || !Array.isArray(state.versions)) continue
    states.push(state)
  }
  return states
}

async function readPackageInstructions(slugDir: string, state: StoredState): Promise<string | undefined> {
  const version = state.activeVersion
  if (version === null) return undefined
  const versionDir = join(slugDir, version)
  const entrypoint = state.versions.find(item => item.version === version)?.entrypoint ?? 'manifest.json'
  const manifest = await readJson<Record<string, unknown>>(join(versionDir, entrypoint))
  if (manifest !== undefined) {
    for (const key of ['systemPrompt', 'system_prompt', 'instructions', 'prompt', 'persona']) {
      const value = manifest[key]
      if (typeof value === 'string' && value.trim() !== '') {
        return value.trim().slice(0, LOCAL_EXPERT_MAX_INSTRUCTIONS_CHARS)
      }
    }
    const declared = manifest.instructionsFile ?? manifest.instructions_file
    if (typeof declared === 'string' && declared.trim() !== '') {
      const target = resolveWithin(
        versionDir,
        join(versionDir, dirname(entrypoint), declared.trim()),
      )
      if (target !== undefined) {
        const text = await readOptionalText(target)
        if (text !== undefined && text.trim() !== '') {
          return text.trim().slice(0, LOCAL_EXPERT_MAX_INSTRUCTIONS_CHARS)
        }
      }
    }
  }
  const entryDirectory = join(versionDir, dirname(entrypoint))
  for (const candidate of INSTRUCTION_FILES) {
    for (const directory of [entryDirectory, versionDir]) {
      const text = await readOptionalText(join(directory, candidate))
      if (text !== undefined && text.trim() !== '') {
        return text.trim().slice(0, LOCAL_EXPERT_MAX_INSTRUCTIONS_CHARS)
      }
    }
  }
  return undefined
}

/**
 * Create the Host local-expert package store rooted at one directory.
 * @param rootDir - directory holding `<slug>/<version>/` extracts.
 * @param options - download override and timeout for tests and embeddings.
 */
export function createLocalExpertPackageService(
  rootDir: string,
  options: { readonly fetchImpl?: typeof fetch; readonly timeoutMs?: number } = {},
): LocalExpertPackageService {
  const root = resolve(rootDir)
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const locks = new Map<string, Promise<unknown>>()

  const serialize = async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const previous = locks.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(work)
    locks.set(key, next)
    try {
      return await next
    } finally {
      if (locks.get(key) === next) locks.delete(key)
    }
  }

  // Lock by both the stable managed-agent id and the package slug so a slug
  // change cannot race an install or activation for the same agent.
  const serializePackage = <T>(agentId: string, slug: string, work: () => Promise<T>): Promise<T> =>
    serialize(`agent:${agentId}`, () => serialize(`slug:${slug}`, work))

  const readState = async (slug: string): Promise<StoredState | undefined> => {
    const state = await readJson<StoredState>(join(root, slug, STATE_FILE))
    if (state === undefined || state.slug !== slug || !Array.isArray(state.versions)) return undefined
    return state
  }

  return {
    async list() {
      const states = await listStates(root)
      return states.map(copyState).sort((left, right) => left.slug.localeCompare(right.slug))
    },

    async install(rawDescriptor) {
      const descriptor = validateDescriptor(rawDescriptor)
      return serializePackage(descriptor.agentId, descriptor.slug, async () => {
        const slugDir = join(root, descriptor.slug)
        const versionDir = join(slugDir, descriptor.version)
        const entryFile = join(versionDir, descriptor.entrypoint)
        const existing = await readState(descriptor.slug)
        if (existing !== undefined && existsSync(entryFile)) {
          const installed = existing.versions.find(item => item.version === descriptor.version)
          if (installed !== undefined && archiveMatchesInstalled(descriptor, installed)) {
            const next: StoredState = {
              ...existing,
              agentId: descriptor.agentId,
              engine: descriptor.engine,
              activeVersion: descriptor.version,
              lastSyncedVersion: descriptor.version,
            }
            await writeState(slugDir, next)
            return { package: copyState(next), installedVersion: descriptor.version, reused: true }
          }
        }
        const bytes = await downloadArchive(descriptor, fetchImpl, timeoutMs)
        if (descriptor.checksum !== undefined) {
          const digest = createHash('sha256').update(bytes).digest('hex')
          if (digest !== descriptor.checksum) throw invalid(`archive checksum mismatch: expected ${descriptor.checksum}, got ${digest}`)
        }
        const entries = readZipEntries(bytes)
        if (!entries.has(descriptor.entrypoint)) {
          throw invalid(`archive is missing the declared entrypoint ${descriptor.entrypoint}`)
        }
        const staging = join(slugDir, `.staging-${randomUUID()}`)
        let fileCount = 0
        let byteCount = 0
        try {
          for (const entry of entries.values()) {
            const content = readEntryBytes(bytes, entry)
            if (content.byteLength > entry.uncompressedSize) {
              throw invalid(`archive entry expands beyond its declared size: ${entry.path}`)
            }
            if (byteCount + content.byteLength > LOCAL_EXPERT_ARCHIVE_MAX_UNCOMPRESSED_BYTES) {
              throw invalid('archive expands past the size limit')
            }
            const target = resolveInside(staging, entry.path)
            await mkdir(dirname(target), { recursive: true })
            await writeFile(target, content)
            fileCount += 1
            byteCount += content.byteLength
          }
          await mkdir(slugDir, { recursive: true })
          let previousVersionDir: string | undefined
          if (existsSync(versionDir)) {
            previousVersionDir = join(slugDir, `.previous-${randomUUID()}`)
            await rename(versionDir, previousVersionDir)
          }
          try {
            await rename(staging, versionDir)
          } catch (error) {
            if (previousVersionDir !== undefined) {
              await rename(previousVersionDir, versionDir).catch(() => undefined)
            }
            throw error
          }
          if (previousVersionDir !== undefined) {
            await rm(previousVersionDir, { recursive: true, force: true }).catch(() => undefined)
          }
        } catch (error) {
          await rm(staging, { recursive: true, force: true }).catch(() => undefined)
          throw error
        }
        const installed: LocalExpertInstalledVersion = {
          version: descriptor.version,
          engine: descriptor.engine,
          entrypoint: descriptor.entrypoint,
          installedAt: new Date().toISOString(),
          ...(descriptor.checksum === undefined ? {} : { checksum: descriptor.checksum }),
          files: fileCount,
          bytes: byteCount,
        }
        const previousVersions = existing?.versions.filter(item => item.version !== descriptor.version) ?? []
        const next: StoredState = {
          agentId: descriptor.agentId,
          slug: descriptor.slug,
          engine: descriptor.engine,
          activeVersion: descriptor.version,
          lastSyncedVersion: descriptor.version,
          versions: [...previousVersions, installed],
        }
        await writeState(slugDir, next)
        return { package: copyState(next), installedVersion: descriptor.version, reused: false }
      })
    },

    async activate(rawActivation) {
      const activation = validateActivation(rawActivation)
      return serializePackage(activation.agentId, activation.slug, async () => {
        let state = await readState(activation.slug)
        let stateSlug = activation.slug
        if (state !== undefined && state.agentId !== activation.agentId) state = undefined
        if (state === undefined) {
          // A Host-disambiguated catalog slug may differ from the installed
          // package slug; resolve through the stable managed-agent id.
          const matched = (await listStates(root)).find(item => item.agentId === activation.agentId)
          if (matched === undefined) throw invalid(`package ${activation.slug} is not installed`)
          state = matched
          stateSlug = matched.slug
        }
        const installed = state.versions.find(item => item.version === activation.version)
        if (installed === undefined) {
          throw invalid(`version ${activation.version} is not installed for ${stateSlug}`)
        }
        const entryFile = join(root, stateSlug, activation.version, installed.entrypoint)
        if (!existsSync(entryFile)) {
          throw invalid(`installed files for version ${activation.version} are missing`)
        }
        const next: StoredState = {
          ...state,
          // Keep the last published version pointer when the user pins an
          // older extract so automatic sync waits for the next version.
          lastSyncedVersion: state.lastSyncedVersion ?? state.activeVersion,
          activeVersion: activation.version,
          engine: installed.engine,
        }
        await writeState(join(root, stateSlug), next)
        return copyState(next)
      })
    },

    async readActiveInstructions(slug, agentId) {
      let safe: string | undefined
      try {
        safe = safeSegment(slug, 'slug')
      } catch {
        safe = undefined
      }
      const wantedAgentId = agentId?.trim() ?? ''
      let state = safe === undefined ? undefined : await readState(safe)
      let slugDir = safe === undefined ? undefined : join(root, safe)
      if (state !== undefined && wantedAgentId !== '' && state.agentId !== wantedAgentId) {
        state = undefined
        slugDir = undefined
      }
      if (state === undefined && wantedAgentId !== '') {
        const matched = (await listStates(root)).find(item => item.agentId === wantedAgentId)
        if (matched !== undefined) {
          state = matched
          slugDir = join(root, matched.slug)
        }
      }
      if (state === undefined || slugDir === undefined) return undefined
      return readPackageInstructions(slugDir, state)
    },
  }
}
