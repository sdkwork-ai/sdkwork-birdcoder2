/**
 * Browser client for the Host installer routes
 * (`@deepseek-ai/dsh-sdkwork-skillhub`). The page reads what is installed from
 * the Host ledger, installs a catalog record's real files, and toggles or
 * removes an installation; the Host owns the filesystem and the upstream
 * downloads, so this module only speaks the small JSON contract.
 */
import type {
  SkillhubCategoryCountsPayload,
  SkillhubDetail,
  SkillhubEnabledResult,
  SkillhubFavorite,
  SkillhubFavoritesPayload,
  SkillhubFilePayload,
  SkillhubGitSource,
  SkillhubImportFile,
  SkillhubImportResult,
  SkillhubInstallResult,
  SkillhubInstalledPayload,
  SkillhubInstalledSkill,
  SkillhubUninstallResult,
} from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import {
  SKILLHUB_CATEGORY_COUNTS_ROUTE,
  SKILLHUB_DETAIL_ROUTE,
  SKILLHUB_ENABLED_ROUTE,
  SKILLHUB_FAVORITES_ROUTE,
  SKILLHUB_FILE_ROUTE,
  SKILLHUB_IMPORT_ROUTE,
  SKILLHUB_IMPORT_GIT_ROUTE,
  SKILLHUB_INSTALL_ROUTE,
  SKILLHUB_INSTALLED_ROUTE,
  SKILLHUB_UNINSTALL_ROUTE,
} from '@deepseek-ai/dsh-sdkwork-skillhub/shared'

/** A Host route answered with a coded failure. */
export class SkillInstallerError extends Error {
  constructor(
    /** Stable code from the Host (`unsupported-coordinate`, `checksum`, …). */
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'SkillInstallerError'
  }
}

async function request<T>(route: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(route, {
      ...init,
      headers: { accept: 'application/json', ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }) },
    })
  } catch (error) {
    throw new SkillInstallerError('unreachable', error instanceof Error ? error.message : String(error))
  }
  const body: unknown = await response.json().catch(() => undefined)
  if (!response.ok) {
    const failure = body as { code?: unknown; message?: unknown } | undefined
    throw new SkillInstallerError(
      typeof failure?.code === 'string' ? failure.code : `http-${String(response.status)}`,
      typeof failure?.message === 'string' ? failure.message : `HTTP ${String(response.status)}`,
    )
  }
  return body as T
}

/** Skills the Host currently holds, enabled or disabled. */
export async function listInstalledSkills(): Promise<readonly SkillhubInstalledSkill[]> {
  const payload = await request<SkillhubInstalledPayload>(SKILLHUB_INSTALLED_ROUTE)
  return payload.skills
}

/** Install (or update) one catalog record into the Harness skill root. */
export async function installSkill(packageKey: string, version?: string): Promise<SkillhubInstallResult> {
  return request<SkillhubInstallResult>(SKILLHUB_INSTALL_ROUTE, {
    method: 'POST',
    body: JSON.stringify(version === undefined ? { packageKey } : { packageKey, version }),
  })
}

/**
 * Remove an installed record from both roots.
 * @param packageKey - the catalog package key of a SkillHub install.
 */
export async function uninstallSkill(packageKey: string): Promise<SkillhubUninstallResult> {
  return request<SkillhubUninstallResult>(SKILLHUB_UNINSTALL_ROUTE, {
    method: 'POST',
    body: JSON.stringify({ packageKey }),
  })
}

/**
 * Remove a local install by the directory id the ledger reports.
 * @param id - the install's directory name under the skill root.
 */
export async function uninstallSkillDirectory(id: string): Promise<SkillhubUninstallResult> {
  return request<SkillhubUninstallResult>(SKILLHUB_UNINSTALL_ROUTE, {
    method: 'POST',
    body: JSON.stringify({ id }),
  })
}

/** Move an installed record between the enabled and disabled roots. */
export async function setSkillEnabled(packageKey: string, enabled: boolean): Promise<SkillhubEnabledResult> {
  return request<SkillhubEnabledResult>(SKILLHUB_ENABLED_ROUTE, {
    method: 'POST',
    body: JSON.stringify({ packageKey, enabled }),
  })
}

/**
 * Move one install between the enabled and disabled roots by directory id.
 *
 * A local package — imported from an archive, or copied into the skill root —
 * has no catalog coordinate, so it is addressed by the directory the Host owns.
 * This is what lets a batch "disable these" cover every row the installed view
 * lists, not only the ones that came from the market.
 * @param id - the install's directory id from the ledger.
 * @param enabled - target state.
 */
export async function setSkillEnabledById(id: string, enabled: boolean): Promise<SkillhubEnabledResult> {
  return request<SkillhubEnabledResult>(SKILLHUB_ENABLED_ROUTE, {
    method: 'POST',
    body: JSON.stringify({ id, enabled }),
  })
}

/**
 * Set one installed record's state through whichever address it has.
 * @param entry - the installed record.
 * @param enabled - target state.
 */
export async function setInstalledSkillEnabled(
  entry: SkillhubInstalledSkill,
  enabled: boolean,
): Promise<SkillhubEnabledResult> {
  return entry.packageKey === ''
    ? setSkillEnabledById(entry.id, enabled)
    : setSkillEnabled(entry.packageKey, enabled)
}

/**
 * Remove one installed record through whichever address it has.
 * @param entry - the installed record.
 */
export async function uninstallInstalledSkill(entry: SkillhubInstalledSkill): Promise<SkillhubUninstallResult> {
  return entry.packageKey === ''
    ? uninstallSkillDirectory(entry.id)
    : uninstallSkill(entry.packageKey)
}

/** Upstream versions, security reports and file list for one record. */
export async function fetchSkillDetail(packageKey: string, version?: string): Promise<SkillhubDetail> {
  const query = new URLSearchParams({ packageKey })
  if (version !== undefined) query.set('version', version)
  return request<SkillhubDetail>(`${SKILLHUB_DETAIL_ROUTE}?${query.toString()}`)
}

/**
 * Import a skill package picked from disk into this machine's skill root.
 *
 * The package travels as base64 inside the JSON body: the Host has one bounded,
 * owner-gated body reader, and a multipart upload would be a second path for
 * the same trust decision.
 * @param file - the picked `.zip` or `SKILL.md` file.
 * @returns the imported skill, its published name and its files.
 */
export async function importSkillPackage(
  file: File,
  options?: SkillImportOptions,
): Promise<SkillhubImportResult> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return importSkillArchive(bytes, file.name, options)
}

/** Optional market metadata carried with a local import. */
export interface SkillImportOptions {
  /** Stable catalogue identity recorded on the ledger row. */
  readonly catalogKey?: string
  /** Installed artifact label recorded on the ledger row. */
  readonly version?: string
  /** Expected archive SHA-256, hex, when the source publishes one. */
  readonly checksumSha256?: string
}

/** Add the optional market metadata fields to an import body. */
function withImportOptions(body: Record<string, unknown>, options?: SkillImportOptions): Record<string, unknown> {
  return {
    ...body,
    ...(options?.checksumSha256 === undefined ? {} : { checksumSha256: options.checksumSha256 }),
    ...(options?.catalogKey === undefined ? {} : { catalogKey: options.catalogKey }),
    ...(options?.version === undefined ? {} : { version: options.version }),
  }
}

/**
 * Import archive bytes as a skill package through the local Host importer.
 * @param bytes - archive bytes (`.zip`) or one loose instruction file.
 * @param fileName - picked or derived name.
 * @param options - optional market metadata and checksum.
 */
export async function importSkillArchive(
  bytes: Uint8Array,
  fileName: string,
  options?: SkillImportOptions,
): Promise<SkillhubImportResult> {
  return request<SkillhubImportResult>(SKILLHUB_IMPORT_ROUTE, {
    method: 'POST',
    body: JSON.stringify(withImportOptions({ archive: base64Of(bytes), fileName }, options)),
  })
}

/**
 * Ask the Host to download an archive URL and import it. The URL is a
 * short-lived signed source URL, never a credential-bearing browser request.
 */
export async function importSkillFromUrl(
  url: string,
  fileName: string,
  options?: SkillImportOptions,
): Promise<SkillhubImportResult> {
  return request<SkillhubImportResult>(SKILLHUB_IMPORT_ROUTE, {
    method: 'POST',
    body: JSON.stringify(withImportOptions({ archiveUrl: url, fileName }, options)),
  })
}

/**
 * Import one Git repository path through the Host's Git materializer.
 * @param source - repository URL, in-repository directory, and optional ref.
 * @param options - optional catalog identity and version.
 */
export async function importSkillGit(
  source: SkillhubGitSource,
  options?: SkillImportOptions,
): Promise<SkillhubImportResult> {
  return request<SkillhubImportResult>(SKILLHUB_IMPORT_GIT_ROUTE, {
    method: 'POST',
    body: JSON.stringify(withImportOptions({ ...source }, options)),
  })
}

/** One file read from a picked skill folder, before its bytes are encoded. */
export interface PickedSkillFile {
  /** File path relative to the picked folder, `/`-separated. */
  readonly path: string
  /** The picked file. */
  readonly file: File
}

/**
 * Import a picked skill folder into this machine's skill root.
 *
 * The folder's files travel as base64 inside the same local Host route an
 * archive uses; the Host validates the Agent Skills layout and publishes the
 * skill into this application's skill root. Nothing is sent to the cloud.
 * @param files - the picked folder's files with folder-relative paths.
 * @returns the imported skill, its published name and its files.
 */
export async function importSkillFolder(
  files: readonly PickedSkillFile[],
  options?: SkillImportOptions,
): Promise<SkillhubImportResult> {
  const entries: SkillhubImportFile[] = []
  for (const { path, file } of files) {
    entries.push({ path, content: base64Of(new Uint8Array(await file.arrayBuffer())) })
  }
  return request<SkillhubImportResult>(SKILLHUB_IMPORT_ROUTE, {
    method: 'POST',
    body: JSON.stringify(withImportOptions({ files: entries }, options)),
  })
}

/**
 * Base64-encode bytes without a per-character string concatenation, which
 * would blow the call stack on a multi-megabyte package.
 * @param bytes - the package bytes.
 * @returns the base64 text.
 */
function base64Of(bytes: Uint8Array): string {
  const chunk = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

/** The local favourites list of catalog records. */
export async function listFavorites(): Promise<readonly SkillhubFavorite[]> {
  const payload = await request<SkillhubFavoritesPayload>(SKILLHUB_FAVORITES_ROUTE)
  return payload.favorites
}

/**
 * Add or remove one favourite.
 * @param favorite - the catalog record to keep or drop.
 * @param on - whether to keep it.
 * @returns the list after the write.
 */
export async function setFavorite(favorite: SkillhubFavorite, on: boolean): Promise<readonly SkillhubFavorite[]> {
  const payload = await request<SkillhubFavoritesPayload>(SKILLHUB_FAVORITES_ROUTE, {
    method: 'POST',
    body: JSON.stringify({ favorite, on }),
  })
  return payload.favorites
}

/**
 * How many records each catalog category holds.
 * @returns the counts by category key; an unavailable Host answers an empty map.
 */
export async function fetchCategoryCounts(): Promise<Readonly<Record<string, number>>> {
  const payload = await request<SkillhubCategoryCountsPayload>(SKILLHUB_CATEGORY_COUNTS_ROUTE)
  return payload.counts
}

/**
 * Read one file of a package: the drawer's overview and its file previews.
 *
 * Exactly one address is used: `packageKey` (with its version) for a catalog
 * record, `id` for an install that only exists on this machine.
 * @param target - the package key plus version, or the install's directory id.
 * @param path - package-relative path; `SKILL.md` when omitted.
 * @returns the text and whether the Host cut it short.
 */
export async function fetchSkillFile(
  target: { packageKey: string; version?: string } | { id: string },
  path?: string,
): Promise<SkillhubFilePayload> {
  const query = new URLSearchParams('packageKey' in target ? { packageKey: target.packageKey } : { id: target.id })
  if ('version' in target && target.version !== undefined) query.set('version', target.version)
  if (path !== undefined) query.set('path', path)
  return request<SkillhubFilePayload>(`${SKILLHUB_FILE_ROUTE}?${query.toString()}`)
}
