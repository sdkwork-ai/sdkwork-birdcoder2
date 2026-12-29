/**
 * Host half of the SDKWork skills page: the SkillHub catalog proxy and the
 * local installer behind same-origin routes.
 *
 * The browser cannot call SkillHub directly (no CORS), and it cannot write the
 * Harness skill root either, so both live here. Installs follow the SkillHub
 * market's contract: version-pinned files, a per-file size and SHA-256 check, a
 * staged directory swapped in only after every file passes, and enable/disable
 * as a location under the Harness home. A published skill lands in
 * `$DSH_HOME/skills`, which is the root the bundled skill provider already
 * scans, so nothing else has to register it; `skills/change` tells the catalog
 * observers to re-read.
 *
 * Beside the catalog install flows the same row serves the two things a person
 * curates locally — favourites (catalog metadata only) and packages picked from
 * disk — because both are writes the browser cannot make for itself.
 * @module @deepseek-ai/dsh-sdkwork-skillhub
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-skill'
import { dshPath, resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import z from '@deepseek-ai/schemastery'
import { SkillhubFavorites, parseFavorite } from './favorites.ts'
import { SkillhubImporter } from './import.ts'
import { SkillhubInstaller } from './installer.ts'
import { SKILL_INSTRUCTION_FILE, SkillhubSkillRegistry } from './registry.ts'
import { SkillhubClient, SkillhubError } from './skillhub.ts'
import {
  SKILLHUB_CATEGORY_COUNTS_PATH,
  SKILLHUB_DETAIL_PATH,
  SKILLHUB_ENABLED_PATH,
  SKILLHUB_FAVORITES_PATH,
  SKILLHUB_FILE_PATH,
  SKILLHUB_IMPORT_GIT_PATH,
  SKILLHUB_IMPORT_PATH,
  SKILLHUB_INSTALL_PATH,
  SKILLHUB_INSTALLED_PATH,
  SKILLHUB_UNINSTALL_PATH,
  type SkillhubCategoryCountsPayload,
  type SkillhubDetail,
  type SkillhubDetailPayload,
  type SkillhubEnabledPayload,
  type SkillhubEnabledResult,
  type SkillhubErrorPayload,
  type SkillhubFavoritesPayload,
  type SkillhubFilePayload,
  type SkillhubImportResult,
  type SkillhubImportFile,
  type SkillhubInstallPayload,
  type SkillhubInstallResult,
  type SkillhubInstalledPayload,
  type SkillhubLocalImport,
  type SkillhubUninstallPayload,
  type SkillhubUninstallResult,
} from './shared.ts'

/** Plugin name. */
export const name = 'sdkwork-skillhub'

/** The routes need the web server; the skill catalog is invalidated through its event. */
export const inject = ['webServer']

const DIRECTORY_NAME = 'sdkwork-skillhub'
/** The bound for the JSON control routes. */
const MAX_BODY_BYTES = 64 * 1024
/**
 * The bound for a local package upload.
 *
 * A package is a skill bundle, not a disk image: the installer's own limits are
 * 64 MiB of files behind a compressed archive, so a base64 body of twice that
 * covers the worst case of incompressible content with the encoding overhead.
 */
const MAX_IMPORT_BODY_BYTES = 96 * 1024 * 1024
/** Category counts are cacheable: the catalog changes slowly and this is 13 upstream reads. */
const CATEGORY_COUNTS_TTL_MS = 10 * 60 * 1000

/** SkillHub install host configuration. */
export interface Config {
  /** Upstream origin serving the catalog, versions and files. */
  apiBaseUrl?: string
  /** Install root; defaults to the Harness skill root `$DSH_HOME/skills`. */
  skillsRoot?: string
  /** Where a disabled skill's directory is parked. */
  disabledRoot?: string
  /** Durable ledger of managed installs. */
  ledgerPath?: string
  /** The durable favourites document. */
  favoritesPath?: string
  /** Where a local package is written before it is published into `skillsRoot`. */
  stagingRoot?: string
  /** Parallel file downloads per install. */
  concurrency?: number
  /** Per-request upstream timeout. */
  requestTimeoutMs?: number
}

/** Config schema: every deployment-varying choice is settable from cordis.yml. */
export const Config: z<Config> = z.object({
  apiBaseUrl: z.string().default('https://api.skillhub.cn'),
  skillsRoot: z.string(),
  disabledRoot: z.string(),
  ledgerPath: z.string(),
  favoritesPath: z.string(),
  stagingRoot: z.string(),
  concurrency: z.number().default(4),
  requestTimeoutMs: z.number().default(30_000),
})

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(payload)
}

function fail(res: ServerResponse, error: unknown): void {
  if (error instanceof SkillhubError) {
    const body: SkillhubErrorPayload = { code: error.code, message: error.message }
    sendJson(res, error.status, body)
    return
  }
  const message = error instanceof Error ? error.message : String(error)
  sendJson(res, 500, { code: 'install-failed', message } satisfies SkillhubErrorPayload)
}

function allowOwner(res: ServerResponse, peer: { principal: { kind: string } } | undefined): boolean {
  if (peer?.principal.kind === 'owner') return true
  sendJson(res, 403, { code: 'forbidden', message: 'owner access required' } satisfies SkillhubErrorPayload)
  return false
}

async function readJson(req: IncomingMessage, limit: number = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.byteLength
    if (size > limit) throw new SkillhubError('invalid-request', 'request body is too large', 413)
    chunks.push(buffer)
  }
  if (size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new SkillhubError('invalid-request', 'request body must be a JSON object', 400)
    }
    return parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof SkillhubError) throw error
    throw new SkillhubError('invalid-request', 'request body is not valid JSON', 400)
  }
}

function requireString(body: Record<string, unknown>, field: string): string {
  const value = body[field]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new SkillhubError('invalid-request', `${field} is required`, 400)
  }
  return value.trim()
}

/**
 * Read an optional non-empty string field.
 * @param body - the parsed request body.
 * @param field - the field name.
 * @returns the trimmed value, or undefined when the field is absent or blank.
 */
function readOptionalString(body: Record<string, unknown>, field: string): string | undefined {
  const value = body[field]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** How much of one file the drawer receives; a document preview, not a download. */
const MAX_PREVIEW_BYTES = 256 * 1024

/**
 * Read one file as the drawer receives it.
 *
 * A preview is text only: a file with a NUL byte in its head is binary and
 * answers an empty body, and anything above the preview bound is cut rather
 * than truncated mid-character. Both cases are stated by `truncated` so the
 * drawer can say what it is showing instead of implying a complete file.
 * @param path - the file's package-relative path.
 * @param bytes - the file's bytes.
 * @returns the wire payload.
 */
function readTextFile(path: string, bytes: Buffer): SkillhubFilePayload {
  const head = bytes.subarray(0, Math.min(bytes.byteLength, MAX_PREVIEW_BYTES))
  if (head.includes(0)) return { path, text: '', truncated: true }
  const text = new TextDecoder('utf-8').decode(head)
  return { path, text, truncated: bytes.byteLength > MAX_PREVIEW_BYTES }
}

/**
 * Register the SkillHub catalog and installer routes.
 * @param ctx - the plugin context (needs `webServer`).
 * @param config - deployment choices; every omitted root resolves under the Harness home.
 */
export function apply(ctx: Context, config: Config): void {
  const skillsRoot = config.skillsRoot ?? join(resolveDshHome(), 'skills')
  const disabledRoot = config.disabledRoot ?? dshPath('data', DIRECTORY_NAME, 'disabled')
  const client = new SkillhubClient({
    baseUrl: config.apiBaseUrl ?? 'https://api.skillhub.cn',
    ...(config.requestTimeoutMs === undefined ? {} : { timeoutMs: config.requestTimeoutMs }),
  })
  const installer = new SkillhubInstaller({
    skillsRoot,
    disabledRoot,
    ledgerPath: config.ledgerPath ?? dshPath('data', DIRECTORY_NAME, 'installed.json'),
    client,
    ...(config.concurrency === undefined ? {} : { concurrency: config.concurrency }),
  })
  const importer = new SkillhubImporter({
    skillsRoot,
    stagingRoot: config.stagingRoot ?? dshPath('data', DIRECTORY_NAME, 'staging'),
  })
  const favorites = new SkillhubFavorites(
    config.favoritesPath ?? dshPath('data', DIRECTORY_NAME, 'favorites.json'),
  )
  // Category counts cost one upstream read per category, so the answer is
  // cached for the life of the process and expired on read.
  let categoryCounts: { at: number; counts: Record<string, number> } | undefined
  const readCategoryCounts = async (): Promise<Record<string, number>> => {
    if (categoryCounts !== undefined && Date.now() - categoryCounts.at < CATEGORY_COUNTS_TTL_MS) {
      return categoryCounts.counts
    }
    const categories = await client.categories()
    const readings = await Promise.allSettled(categories.map(async category => ({
      key: category.key,
      total: await client.categoryCount(category.key),
    })))
    const counts: Record<string, number> = {}
    for (const reading of readings) {
      if (reading.status === 'fulfilled') counts[reading.value.key] = reading.value.total
    }
    // Partial success is still worth publishing: a category the upstream
    // refused answers no count and the page draws its chip without one.
    if (Object.keys(counts).length > 0) categoryCounts = { at: Date.now(), counts }
    return counts
  }

  // Installed skills are published as live runtime registrations: in a profile
  // without a file-watching provider nothing re-reads the skill root, so the
  // registration (and its disposer on disable) is what makes a toggle effective
  // in the running session. skills is optional so a profile without the
  // registry still serves the catalog and the file operations.
  const skills = ctx.get('skills') as unknown as import('./registry.ts').SkillRegistrar | undefined
  const registry = new SkillhubSkillRegistry(skills)
  let syncTail: Promise<void> = Promise.resolve()
  const syncSkills = (): Promise<void> => {
    const next = syncTail.then(async () => {
      try {
        const before = registry.count
        const summary = await registry.sync(await installer.list())
        if (registry.count !== before) {
          ctx.logger?.debug?.(`sdkwork-skillhub: live skills now ${summary.registered.length} (${summary.registered.join(', ')})`)
        }
      } catch (error) {
        ctx.logger?.warn?.(`sdkwork-skillhub: skill registry sync failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    syncTail = next
    return next
  }
  ctx.effect(() => {
    void syncSkills()
    return () => { registry.dispose() }
  }, 'sdkwork-skillhub: runtime skill registrations')

  // A skill directory that appeared or moved changes what the providers list;
  // the registry ignores listener failures, so a stale observer cannot veto.
  const changed = (): void => { ctx.emit('skills/change') }

  // Local packages: the files are written here because a browser cannot, and
  // the result is published exactly like a catalog install so both paths leave
  // the same state behind.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_IMPORT_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'POST') {
        sendJson(res, 405, { code: 'invalid-request', message: 'POST required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        const body = await readJson(req, MAX_IMPORT_BODY_BYTES)
        const archive = typeof body.archive === 'string' ? body.archive : ''
        const archiveUrl = readOptionalString(body, 'archiveUrl')
        const fileName = typeof body.fileName === 'string' && body.fileName !== '' ? body.fileName : undefined
        const checksumSha256 = readOptionalString(body, 'checksumSha256')
        const catalogKey = readOptionalString(body, 'catalogKey')
        const version = readOptionalString(body, 'version') ?? ''
        const files = Array.isArray(body.files) ? body.files as readonly SkillhubImportFile[] : undefined
        const modes = (archive === '' ? 0 : 1) + (archiveUrl === undefined ? 0 : 1) + (files === undefined ? 0 : 1)
        if (modes === 0) {
          throw new SkillhubError('invalid-request', 'archive, archiveUrl or files is required', 400)
        }
        if (modes > 1) {
          throw new SkillhubError('invalid-request', 'archive, archiveUrl and files are mutually exclusive', 400)
        }
        let imported: SkillhubLocalImport
        if (archiveUrl !== undefined) {
          imported = await importer.importUrl(archiveUrl, fileName ?? 'skill.zip', checksumSha256)
        } else if (archive !== '') {
          imported = await importer.import(archive, fileName, checksumSha256)
        } else {
          imported = await importer.importFolder(files as readonly SkillhubImportFile[])
        }
        if (catalogKey !== undefined) {
          imported = {
            ...imported,
            skill: await installer.recordImported(imported.skill, catalogKey, version),
          }
        }
        await syncSkills()
        changed()
        sendJson(res, 200, { imported, restartRequired: false } satisfies SkillhubImportResult)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: POST ${SKILLHUB_IMPORT_PATH}`)

  // Git-backed market artifacts: the repository descriptor travels here
  // because cloning needs the Host's filesystem and subprocess access. The
  // importer validates the checked-out package with the same rules as a local
  // folder before it reaches the skill root.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_IMPORT_GIT_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'POST') {
        sendJson(res, 405, { code: 'invalid-request', message: 'POST required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        const body = await readJson(req)
        const repositoryUrl = requireString(body, 'repositoryUrl')
        const repositoryPath = requireString(body, 'repositoryPath')
        const gitRef = readOptionalString(body, 'gitRef')
        const catalogKey = readOptionalString(body, 'catalogKey')
        const version = readOptionalString(body, 'version') ?? ''
        let imported = await importer.importGit({
          repositoryUrl,
          repositoryPath,
          ...(gitRef === undefined ? {} : { gitRef }),
        })
        if (catalogKey !== undefined) {
          imported = {
            ...imported,
            skill: await installer.recordImported(imported.skill, catalogKey, version),
          }
        }
        await syncSkills()
        changed()
        sendJson(res, 200, { imported, restartRequired: false } satisfies SkillhubImportResult)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: POST ${SKILLHUB_IMPORT_GIT_PATH}`)

  // One file's text: the drawer's overview is the package's own SKILL.md and
  // its previews are the files the install would put on disk. The body is a
  // prefix for anything binary or too long, so a huge file never stalls the
  // drawer and a binary one never paints garbage.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_FILE_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'GET') {
        sendJson(res, 405, { code: 'invalid-request', message: 'GET required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        const url = new URL(String(req.url), 'http://localhost')
        const path = url.searchParams.get('path') ?? SKILL_INSTRUCTION_FILE
        const packageKey = url.searchParams.get('packageKey') ?? ''
        const id = url.searchParams.get('id') ?? ''
        const version = url.searchParams.get('version') ?? undefined
        if (packageKey === '' && id === '') {
          throw new SkillhubError('invalid-request', 'packageKey or id is required', 400)
        }
        const file = packageKey !== ''
          ? await installer.fileText(packageKey, path, version)
          : await installer.localFileText(id, path)
        sendJson(res, 200, { ...readTextFile(file.path, file.bytes) } satisfies SkillhubFilePayload)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: GET ${SKILLHUB_FILE_PATH}`)

  // Favourites are catalog metadata, so the route pair never touches the skill
  // roots and never emits `skills/change`.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_FAVORITES_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      try {
        if (req.method === 'GET') {
          sendJson(res, 200, { favorites: await favorites.list() } satisfies SkillhubFavoritesPayload)
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { code: 'invalid-request', message: 'GET or POST required' } satisfies SkillhubErrorPayload)
          return
        }
        const body = await readJson(req)
        if (typeof body.on !== 'boolean') throw new SkillhubError('invalid-request', 'on must be a boolean', 400)
        const favorite = parseFavorite(body.favorite)
        const next = await favorites.set(favorite, body.on)
        sendJson(res, 200, { favorites: next } satisfies SkillhubFavoritesPayload)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: ${SKILLHUB_FAVORITES_PATH}`)

  // Category counts: the upstream table carries none, so the Host probes each
  // category once and caches the totals.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_CATEGORY_COUNTS_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'GET') {
        sendJson(res, 405, { code: 'invalid-request', message: 'GET required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        sendJson(res, 200, { counts: await readCategoryCounts() } satisfies SkillhubCategoryCountsPayload)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: GET ${SKILLHUB_CATEGORY_COUNTS_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_INSTALLED_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'GET') {
        sendJson(res, 405, { code: 'invalid-request', message: 'GET required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        const body: SkillhubInstalledPayload = { skills: await installer.list(), live: registry.count }
        sendJson(res, 200, body)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: GET ${SKILLHUB_INSTALLED_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_DETAIL_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'GET') {
        sendJson(res, 405, { code: 'invalid-request', message: 'GET required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        const url = new URL(String(req.url), 'http://localhost')
        const version = url.searchParams.get('version')
        const request: SkillhubDetailPayload = {
          packageKey: url.searchParams.get('packageKey') ?? '',
          ...(version === null ? {} : { version }),
        }
        if (request.packageKey === '') throw new SkillhubError('invalid-request', 'packageKey is required', 400)
        const body: SkillhubDetail = await installer.detail(request.packageKey, request.version)
        sendJson(res, 200, body)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: GET ${SKILLHUB_DETAIL_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_INSTALL_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'POST') {
        sendJson(res, 405, { code: 'invalid-request', message: 'POST required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        const body = await readJson(req)
        const request: SkillhubInstallPayload = {
          packageKey: requireString(body, 'packageKey'),
          ...(typeof body.version === 'string' && body.version.trim() !== '' ? { version: body.version.trim() } : {}),
        }
        const skill = await installer.install(request.packageKey, request.version)
        await syncSkills()
        changed()
        const result: SkillhubInstallResult = { skill, restartRequired: false }
        sendJson(res, 200, result)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: POST ${SKILLHUB_INSTALL_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_UNINSTALL_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'POST') {
        sendJson(res, 405, { code: 'invalid-request', message: 'POST required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        const body = await readJson(req)
        // Two addresses reach one removal: a catalog package key, or the
        // directory id a local / ledger-only install is known by.
        const request: SkillhubUninstallPayload = typeof body.id === 'string' && body.id.trim() !== ''
          ? { id: body.id.trim() }
          : { packageKey: requireString(body, 'packageKey') }
        const removed = request.id === undefined
          ? await installer.uninstall(request.packageKey ?? '')
          : await installer.uninstallDirectory(request.id)
        if (removed) {
          await syncSkills()
          changed()
        }
        const result: SkillhubUninstallResult = { removed }
        sendJson(res, 200, result)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: POST ${SKILLHUB_UNINSTALL_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    auth: 'required',
    path: SKILLHUB_ENABLED_PATH,
    handler: async (req, res, peer) => {
      if (!allowOwner(res, peer)) return
      if (req.method !== 'POST') {
        sendJson(res, 405, { code: 'invalid-request', message: 'POST required' } satisfies SkillhubErrorPayload)
        return
      }
      try {
        const body = await readJson(req)
        if (typeof body.enabled !== 'boolean') throw new SkillhubError('invalid-request', 'enabled must be a boolean', 400)
        // One of the two addresses names the record: a catalog install carries
        // the upstream coordinate, a local package only the directory id.
        const packageKey = readOptionalString(body, 'packageKey')
        const id = readOptionalString(body, 'id')
        if (packageKey === undefined && id === undefined) {
          throw new SkillhubError('invalid-request', 'packageKey or id is required', 400)
        }
        if (packageKey !== undefined && id !== undefined) {
          throw new SkillhubError('invalid-request', 'packageKey and id are mutually exclusive', 400)
        }
        const request: SkillhubEnabledPayload = {
          ...(packageKey === undefined ? {} : { packageKey }),
          ...(id === undefined ? {} : { id }),
          enabled: body.enabled,
        }
        const skill = packageKey === undefined
          ? await installer.setEnabledDirectory(id as string, request.enabled)
          : await installer.setEnabled(packageKey, request.enabled)
        await syncSkills()
        changed()
        const result: SkillhubEnabledResult = { skill }
        sendJson(res, 200, result)
      } catch (error) {
        fail(res, error)
      }
    },
  }), `sdkwork-skillhub: POST ${SKILLHUB_ENABLED_PATH}`)
}
