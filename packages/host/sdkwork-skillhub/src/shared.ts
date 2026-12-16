/**
 * Route paths and wire payloads shared verbatim by the Host installer and the
 * browser skills page (`@deepseek-ai/dsh-client-ui-sdkwork-markets`), published
 * as the `./shared` subpath. Browser-safe: constants and types only.
 *
 * Every route carries the absolute pathname the Host registers beside the
 * document-relative form the browser addresses.
 */

/** Prefix every installer route lives under. */
export const SKILLHUB_API_PREFIX = '/sdkwork-skillhub/api'

/** GET: the local install ledger plus whatever the roots actually hold. */
export const SKILLHUB_INSTALLED_PATH = `${SKILLHUB_API_PREFIX}/installed`

/** Browser-relative form of {@link SKILLHUB_INSTALLED_PATH}. */
export const SKILLHUB_INSTALLED_ROUTE = SKILLHUB_INSTALLED_PATH.slice(1)

/** POST: install one catalog skill (optionally a pinned version) into the skill root. */
export const SKILLHUB_INSTALL_PATH = `${SKILLHUB_API_PREFIX}/install`

/** Browser-relative form of {@link SKILLHUB_INSTALL_PATH}. */
export const SKILLHUB_INSTALL_ROUTE = SKILLHUB_INSTALL_PATH.slice(1)

/** POST: remove an installed skill from both roots. */
export const SKILLHUB_UNINSTALL_PATH = `${SKILLHUB_API_PREFIX}/uninstall`

/** Browser-relative form of {@link SKILLHUB_UNINSTALL_PATH}. */
export const SKILLHUB_UNINSTALL_ROUTE = SKILLHUB_UNINSTALL_PATH.slice(1)

/** POST: move an installed skill between the enabled and disabled roots. */
export const SKILLHUB_ENABLED_PATH = `${SKILLHUB_API_PREFIX}/enabled`

/** Browser-relative form of {@link SKILLHUB_ENABLED_PATH}. */
export const SKILLHUB_ENABLED_ROUTE = SKILLHUB_ENABLED_PATH.slice(1)

/** GET: upstream detail — versions, files and security reports — for one skill. */
export const SKILLHUB_DETAIL_PATH = `${SKILLHUB_API_PREFIX}/detail`

/** Browser-relative form of {@link SKILLHUB_DETAIL_PATH}. */
export const SKILLHUB_DETAIL_ROUTE = SKILLHUB_DETAIL_PATH.slice(1)

/**
 * POST: import a local skill package into the enabled skill root.
 *
 * The body is a JSON object carrying either `archive` — a `.zip` bundle or a
 * single loose `SKILL.md`/`.md` file as base64 — or `files`, the files of one
 * picked folder with their base64 bytes and folder-relative paths. JSON keeps
 * the route inside the same bounded body reader every other route uses; a
 * multipart parser would be a second, unbounded code path for the same trust
 * decision.
 */
export const SKILLHUB_IMPORT_PATH = `${SKILLHUB_API_PREFIX}/import`

/** Browser-relative form of {@link SKILLHUB_IMPORT_PATH}. */
export const SKILLHUB_IMPORT_ROUTE = SKILLHUB_IMPORT_PATH.slice(1)

/**
 * POST: import one published skill artifact from a Git repository path.
 *
 * The browser cannot clone with the Host's filesystem or subprocess access, so
 * the repository descriptor travels here and the Host materializes it into the
 * skill root. The request is owner-gated like the local import route.
 */
export const SKILLHUB_IMPORT_GIT_PATH = `${SKILLHUB_API_PREFIX}/import-git`

/** Browser-relative form of {@link SKILLHUB_IMPORT_GIT_PATH}. */
export const SKILLHUB_IMPORT_GIT_ROUTE = SKILLHUB_IMPORT_GIT_PATH.slice(1)

/**
 * GET/POST: the local favourites list of catalog records.
 *
 * A favourite is catalog metadata only — it never installs anything — so the
 * list is stored on its own and survives catalog reloads and reinstalls.
 */
export const SKILLHUB_FAVORITES_PATH = `${SKILLHUB_API_PREFIX}/favorites`

/** Browser-relative form of {@link SKILLHUB_FAVORITES_PATH}. */
export const SKILLHUB_FAVORITES_ROUTE = SKILLHUB_FAVORITES_PATH.slice(1)

/**
 * GET: how many catalog records each category holds.
 *
 * The upstream category table carries no counts, so this is one
 * `pageSize=1` probe per category on the Host, cached briefly.
 */
export const SKILLHUB_CATEGORY_COUNTS_PATH = `${SKILLHUB_API_PREFIX}/category-counts`

/** Browser-relative form of {@link SKILLHUB_CATEGORY_COUNTS_PATH}. */
export const SKILLHUB_CATEGORY_COUNTS_ROUTE = SKILLHUB_CATEGORY_COUNTS_PATH.slice(1)

/**
 * GET: one file's text from a package version, or from an installed directory.
 *
 * The drawer's overview is the skill's own `SKILL.md` — the file the Harness
 * loads — and its file previews are the bytes the install would put on disk, so
 * both read through this one route instead of a second upstream surface.
 * `?packageKey=&version=&path=` reads the publisher's package;
 * `?id=&path=` reads what this machine installed.
 */
export const SKILLHUB_FILE_PATH = `${SKILLHUB_API_PREFIX}/file`

/** Browser-relative form of {@link SKILLHUB_FILE_PATH}. */
export const SKILLHUB_FILE_ROUTE = SKILLHUB_FILE_PATH.slice(1)

/** Stable error codes the browser maps to localized copy. */
export type SkillhubErrorCode =
  | 'invalid-request'
  | 'not-found'
  | 'unsupported-coordinate'
  | 'unavailable'
  | 'checksum'
  | 'invalid-package'
  | 'install-failed'
  | 'forbidden'

/** One security report a SkillHub vendor published for a version. */
export interface SkillhubSecurityReport {
  /** Vendor key (`keen`, `sanbu`, …). */
  readonly vendor: string
  /** Upstream status token (`benign`, …). */
  readonly status: string
  /** Localized status sentence from the vendor. */
  readonly statusText: string
  /** Report page, when the vendor published one. */
  readonly reportUrl?: string
}

/** One published version of a skill. */
export interface SkillhubVersionInfo {
  readonly version: string
  readonly changelog: string
  readonly createdAt: string
  readonly security: readonly SkillhubSecurityReport[]
}

/** One file of a version's file list. */
export interface SkillhubFileInfo {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

/** An installed skill, as the ledger and the roots describe it. */
export interface SkillhubInstalledSkill {
  /** Stable directory id: `<namespace>--<slug>`. */
  readonly id: string
  readonly namespace: string
  readonly slug: string
  /** Package key the catalog page sent, when the install ran through a route. */
  readonly packageKey: string
  /**
   * Stable catalogue identity of a market skill installed from an SDKWork
   * Skills artifact. SkillHub installs carry `packageKey` instead.
   */
  readonly catalogKey?: string
  readonly version: string
  /** Whether the directory currently sits in the enabled skill root. */
  readonly enabled: boolean
  /** Absolute directory holding the installed files. */
  readonly directory: string
  readonly files: number
  readonly bytes: number
  readonly installedAt: string
}

/** GET installed response. */
export interface SkillhubInstalledPayload {
  readonly skills: readonly SkillhubInstalledSkill[]
  /** Live runtime registrations the running session holds right now. */
  readonly live?: number
}

/** Install request body. */
export interface SkillhubInstallPayload {
  /** Catalog package key (`skillhub.<handle>.<slug>`). */
  readonly packageKey: string
  /** Exact version to install; omitted installs the current latest. */
  readonly version?: string
}

/** Install response body. */
export interface SkillhubInstallResult {
  readonly skill: SkillhubInstalledSkill
  /** New skills are usable from the next session, matching the SkillHub market. */
  readonly restartRequired: boolean
}

/** Uninstall request body. */
export interface SkillhubUninstallPayload {
  /** The catalog package key (`skillhub.<handle>/<slug>`) of the install. */
  readonly packageKey?: string
  /** The install's directory id, for a local package or a ledger-only row. */
  readonly id?: string
}

/** Uninstall response body. */
export interface SkillhubUninstallResult {
  readonly removed: boolean
}

/** Enable/disable request body. */
export interface SkillhubEnabledPayload {
  /**
   * Catalog package key of a SkillHub install.
   *
   * Exactly one of `packageKey` and `id` addresses the record: a catalog
   * install has the upstream coordinate, and a local package has only the
   * directory the installer owns.
   */
  readonly packageKey?: string
  /** Directory id of the install, for a record with no upstream coordinate. */
  readonly id?: string
  readonly enabled: boolean
}

/** Enable/disable response body. */
export interface SkillhubEnabledResult {
  readonly skill: SkillhubInstalledSkill
}

/** Detail request (GET query parameters). */
export interface SkillhubDetailPayload {
  readonly packageKey: string
  /** Version whose file list is reported; omitted reports the latest. */
  readonly version?: string
}

/** Detail response body. */
export interface SkillhubDetail {
  readonly namespace: string
  readonly slug: string
  readonly name: string
  readonly summary: string
  /** Version whose file list is reported. */
  readonly version: string
  readonly files: readonly SkillhubFileInfo[]
  readonly versions: readonly SkillhubVersionInfo[]
}

/**
 * One loose file a package carries outside its `SKILL.md` — a nested resource
 * the detail drawer previews. Bodies are not part of this payload: a preview is
 * a separate read so the list stays cheap for a package with many files.
 */
export interface SkillhubLocalFileInfo {
  /** Package-relative path with `/` separators. */
  readonly path: string
  readonly size: number
}

/** An installed skill that came from a local package rather than the catalog. */
export interface SkillhubLocalImport {
  readonly skill: SkillhubInstalledSkill
  /** How many files the package contributed, `SKILL.md` included. */
  readonly files: readonly SkillhubLocalFileInfo[]
  /** The `SKILL.md` frontmatter name, which is what the registry publishes. */
  readonly name: string
  readonly description: string
}

/** One file of a picked folder, ready for the Host to validate and install. */
export interface SkillhubImportFile {
  /** File path relative to the picked folder, `/`-separated. */
  readonly path: string
  /** The file bytes, base64-encoded. */
  readonly content: string
}

/** Import request body. */
export interface SkillhubImportPayload {
  /** The package bytes, base64-encoded. */
  readonly archive?: string
  /**
   * A short-lived HTTPS URL serving the package archive. The Host downloads it
   * under the same size and checksum bounds as a local archive.
   */
  readonly archiveUrl?: string
  /** The picked file's name, used to choose zip or single-file handling. */
  readonly fileName?: string
  /** SHA-256 of the archive bytes, hex, when the source publishes one. */
  readonly checksumSha256?: string
  /** Catalogue identity recorded on the install for a market artifact install. */
  readonly catalogKey?: string
  /** Installed artifact label recorded on the ledger row. */
  readonly version?: string
  /** The picked folder's files; mutually exclusive with `archive`. */
  readonly files?: readonly SkillhubImportFile[]
}

/** One Git repository path to clone and materialize as a skill package. */
export interface SkillhubGitSource {
  readonly repositoryUrl: string
  readonly repositoryPath: string
  readonly gitRef?: string | null
}

/** Import request body for one Git artifact source. */
export interface SkillhubGitImportPayload extends SkillhubGitSource {
  /** Catalogue identity recorded on the install, when the source is a market artifact. */
  readonly catalogKey?: string
  /** Installed artifact label recorded on the ledger row. */
  readonly version?: string
}

/** Import response body. */
export interface SkillhubImportResult {
  readonly imported: SkillhubLocalImport
  /** Always false: the runtime registration makes the skill live in this session. */
  readonly restartRequired: boolean
}

/** One favourite record: the catalog facts the page needs without a reload. */
export interface SkillhubFavorite {
  /** Stable record key the page addresses (`skill.id ?? skillKey ?? packageId`). */
  readonly id: string
  readonly name: string
  readonly summary: string
  readonly version: string
  /** Catalog package key (`skillhub.<handle>/<slug>`) when the record is installable. */
  readonly packageKey?: string
  readonly addedAt: string
}

/** GET favourites response. */
export interface SkillhubFavoritesPayload {
  readonly favorites: readonly SkillhubFavorite[]
}

/** POST favourites request: set one record's favourite state. */
export interface SkillhubFavoritesPayloadRequest {
  readonly favorite: SkillhubFavorite
  /** `true` favourites the record; `false` removes it. */
  readonly on: boolean
}

/** GET category counts response. */
export interface SkillhubCategoryCountsPayload {
  /** Category key to record count. */
  readonly counts: Readonly<Record<string, number>>
}

/** Error body every route returns on failure. */
export interface SkillhubErrorPayload {
  readonly code: SkillhubErrorCode
  readonly message: string
}

/** One text file as the route answers it. */
export interface SkillhubFilePayload {
  /** The requested path, normalized to the skill's own package. */
  readonly path: string
  /** The file's text, truncated when it is binary or above the preview bound. */
  readonly text: string
  /** Whether the body is a prefix of the file rather than all of it. */
  readonly truncated: boolean
}
