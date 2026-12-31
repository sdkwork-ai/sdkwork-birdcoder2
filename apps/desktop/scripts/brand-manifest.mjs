/**
 * OEM brand manifest: one JSON file per application brand, shared by the
 * packaging scripts and the Electron shell.
 *
 * The manifest owns every value two applications on one machine must not share:
 * the Harness home directory name (so two brands keep separate sessions,
 * credentials, plugins and workspaces), the Electron product name (userData,
 * single-instance lock, logs), the loopback port the Desktop Host serves the Web
 * application on (two installed shells would otherwise lose startup to
 * `EADDRINUSE`), the URL scheme and desktop command, the updater cache
 * directory, and the artifact spelling. `brands/<key>.json` is the
 * build-time source; packaging copies the selected file into the application's
 * resources as `brand.json`, which is the runtime source.
 *
 * Precedence: `DSH_BRAND_CONFIG` (an explicit manifest path) wins, then
 * `DSH_BRAND` (a key under `brands/`), then `birdcoder`.
 *
 * @module brand-manifest
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Environment variable naming one brand key under `brands/`. */
export const BRAND_ENV = 'DSH_BRAND'
/** Environment variable naming an explicit brand manifest path. */
export const BRAND_CONFIG_ENV = 'DSH_BRAND_CONFIG'
/** File name a packaged application carries its brand manifest under, inside `resources/`. */
export const BRAND_FILENAME = 'brand.json'
/** Brand shipped without a selection. */
export const DEFAULT_BRAND_KEY = 'birdcoder'
/** Directory holding the repository's brand manifests. */
export const BRAND_DIRECTORY = fileURLToPath(new URL('../../../brands/', import.meta.url))
/**
 * Loopback ports one brand owns, starting at `desktop.webPort`: the packaged
 * shell serves the first, the two source lanes the next two, and each lane's
 * main, renderer and Host inspectors the remaining six. Two brands stay distinct
 * only when their first ports differ by at least this many ports.
 */
export const BRAND_PORT_BLOCK = 9

/** Values that belong to the upstream application and can never be a fork brand's own. */
const UPSTREAM_IDENTITY = Object.freeze({
  homeDirectory: '.dsh',
  productName: 'DeepSeek Harness',
  protocol: 'dsh',
  commandName: 'dsh',
  appId: 'com.deepseek.harness',
})

const KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/u
const HOME_DIRECTORY_PATTERN = /^\.[a-z0-9][a-z0-9._-]{0,63}$/u
const COMMAND_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u
const PROTOCOL_PATTERN = /^[a-z][a-z0-9+.-]{0,31}$/u
const APP_ID_PATTERN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/u
const REGISTRY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const ARTIFACT_PREFIX_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/u
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u
/** Lowest loopback port a brand may own; the operating system reserves everything below it. */
const WEB_PORT_MINIMUM = 1024
/** Highest brand port, leaving every port of the brand's block usable. */
const WEB_PORT_MAXIMUM = 65_535 - (BRAND_PORT_BLOCK - 1)
/** Product page a brand ships: absolute HTTPS with a path. */
const BRAND_LINK_PATTERN = /^https:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/u
/** Documentation origin: absolute HTTPS with no path, query or fragment. */
const BRAND_ORIGIN_PATTERN = /^https:\/\/[^\s/?#]+$/u
/** GitHub release repository the packaged update feed resolves against. */
const RELEASE_REPOSITORY_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?$/u

/**
 * @typedef {object} DesktopBrandHome
 * @property {string} dirName - Directory name under the operating-system home; always dot-prefixed and lower case so two brands cannot collide on a case-insensitive filesystem.
 */

/**
 * @typedef {object} DesktopBrandDesktop
 * @property {string} appId - Reverse-DNS application identifier packaging falls back to when `DSH_DESKTOP_APP_ID` is unset.
 * @property {string} productName - Electron product name; names userData, the single-instance lock and the logs directory.
 * @property {string} executableName - Installed executable (and macOS `MacOS/<name>`) every launcher names.
 * @property {string} protocol - Custom URL scheme the installed shell registers.
 * @property {string} commandName - Desktop command the installed launchers answer to.
 * @property {string} registryKey - Windows PATH-ownership registry key and mutex stem.
 * @property {string} updaterCacheDirName - electron-updater cache directory the packaged shell owns.
 * @property {string} artifactPrefix - Release artifact stem before `-<version>-<os>-<arch>`.
 * @property {number} webPort - First of the {@link BRAND_PORT_BLOCK} loopback ports this brand owns: the packaged shell serves it, the source lanes and their inspectors take the rest.
 */

/**
 * @typedef {object} DesktopBrand
 * @property {1} schemaVersion
 * @property {string} key
 * @property {string} displayName
 * @property {string} companyName
 * @property {DesktopBrandHome} home
 * @property {DesktopBrandDesktop} desktop
 */

/**
 * Reject one field that would collide with the upstream application.
 * @param {string} value - Resolved field value.
 * @param {string} forbidden - Upstream value.
 * @param {string} where - Manifest field path used in the message.
 * @returns {void}
 */
function rejectUpstream(value, forbidden, where) {
  if (value.toLowerCase() === forbidden.toLowerCase()) {
    throw new Error(`brand: ${where} must not be ${JSON.stringify(forbidden)}; that identity belongs to the upstream application`)
  }
}

/**
 * Read the brand's product links, if it names any.
 *
 * The signed-out landing offers exactly these three destinations and the main
 * process opens nothing else, so they are validated here rather than at the
 * click: an OEM build that ships its own pages cannot end up with a footer link
 * the window would refuse to open.
 * @param {Record<string, unknown>} root - Manifest root.
 * @returns {{ links?: Readonly<{ privacy: string, terms: string, docs: string }> }} the section, or nothing when absent.
 */
function optionalLinks(root) {
  if (root.links === undefined) return {}
  const links = section(root, 'links')
  const privacy = requiredString(links, 'privacy', 'links.privacy')
  matches(privacy, BRAND_LINK_PATTERN, 'links.privacy', 'an absolute HTTPS page URL')
  const terms = requiredString(links, 'terms', 'links.terms')
  matches(terms, BRAND_LINK_PATTERN, 'links.terms', 'an absolute HTTPS page URL')
  const docs = requiredString(links, 'docs', 'links.docs')
  matches(docs, BRAND_ORIGIN_PATTERN, 'links.docs', 'an HTTPS origin without a path or trailing slash')
  return { links: Object.freeze({ privacy, terms, docs }) }
}

/**
 * Read one required non-empty string.
 * @param {Record<string, unknown>} source - Manifest object holding the field.
 * @param {string} key - Field name.
 * @param {string} where - Manifest field path used in the message.
 * @returns {string} Trimmed value.
 */
function requiredString(source, key, where) {
  const value = source[key]
  if (typeof value !== 'string') throw new Error(`brand: ${where} must be a string`)
  const text = value.trim()
  if (text === '') throw new Error(`brand: ${where} must not be empty`)
  if (CONTROL_CHARACTERS.test(text)) throw new Error(`brand: ${where} must not contain control characters`)
  return text
}

/**
 * Read one required TCP port.
 * @param {Record<string, unknown>} source - Manifest object holding the field.
 * @param {string} key - Field name.
 * @param {string} where - Manifest field path used in the message.
 * @param {number} minimum - Lowest accepted port.
 * @param {number} maximum - Highest accepted port.
 * @returns {number} Declared port.
 */
function requiredPort(source, key, where, minimum, maximum) {
  const value = source[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error(`brand: ${where} must be an integer TCP port; found ${JSON.stringify(value ?? null)}`)
  }
  if (value < minimum || value > maximum) {
    throw new Error(`brand: ${where} must be an integer from ${minimum} through ${maximum}; found ${value}`)
  }
  return value
}

/**
 * Read one optional list of non-empty strings.
 *
 * An absent list means "follow no external host", which is the safe default: an
 * empty allowlist would otherwise read as "allow anything" at the client's host
 * check.
 * @param {Record<string, unknown>} source - Manifest section carrying the list.
 * @param {string} key - List name.
 * @param {string} where - Description used in failures.
 * @returns {readonly string[]} The entries, or an empty list when absent.
 */
function optionalStringList(source, key, where) {
  const value = source[key]
  if (value === undefined) return Object.freeze([])
  if (!Array.isArray(value)) throw new Error(`brand: ${where} must be an array of strings`)
  return Object.freeze(value.map((entry, index) => {
    if (typeof entry !== 'string') throw new Error(`brand: ${where}[${index}] must be a string`)
    const text = entry.trim()
    if (text === '' || CONTROL_CHARACTERS.test(text)) {
      throw new Error(`brand: ${where}[${index}] must be a non-empty single line`)
    }
    return text
  }))
}

/**
 * Read one optional trimmed string.
 * @param {Record<string, unknown>} source - Manifest section carrying the value.
 * @param {string} key - Field name.
 * @param {string} where - Description used in failures.
 * @returns {string | undefined} The trimmed value, or undefined when absent.
 */
function optionalString(source, key, where) {
  const value = source[key]
  if (value === undefined) return undefined
  return requiredString(source, key, where)
}

/**
 * Read one required object section.
 * @param {Record<string, unknown>} source - Manifest root.
 * @param {string} key - Section name.
 * @returns {Record<string, unknown>} Section object.
 */
function section(source, key) {
  const value = source[key]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`brand: ${key} must be a JSON object`)
  }
  return /** @type {Record<string, unknown>} */ (value)
}

/**
 * Assert one field against its grammar.
 * @param {string} value - Field value.
 * @param {RegExp} pattern - Accepted shape.
 * @param {string} where - Manifest field path used in the message.
 * @param {string} expectation - Human-readable requirement appended to the message.
 * @returns {void}
 */
function matches(value, pattern, where, expectation) {
  if (!pattern.test(value)) throw new Error(`brand: ${where} must be ${expectation}; found ${JSON.stringify(value)}`)
}

/**
 * Validate one parsed brand manifest and detach it from the caller's object.
 *
 * Validation is strict on purpose: a typo in a home directory or scheme would
 * otherwise split one application's data across two homes, or make two brands
 * fight over one userData directory.
 * @param {unknown} raw - Parsed JSON value.
 * @param {string} source - File or label named in validation errors.
 * @returns {DesktopBrand} Frozen, normalized manifest.
 * @throws {Error} when a field is missing or malformed.
 */
export function parseBrandManifest(raw, source = 'brand manifest') {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`brand: ${source} must be a JSON object`)
  }
  const root = /** @type {Record<string, unknown>} */ (raw)
  if (root.schemaVersion !== 1) throw new Error(`brand: ${source}: schemaVersion must be 1`)
  const home = section(root, 'home')
  const desktop = section(root, 'desktop')

  const key = requiredString(root, 'key', 'key')
  matches(key, KEY_PATTERN, 'key', 'a lower-case key of letters, digits and dashes')

  const dirName = requiredString(home, 'dirName', 'home.dirName')
  matches(dirName, HOME_DIRECTORY_PATTERN, 'home.dirName', 'a lower-case dot-prefixed directory name')
  rejectUpstream(dirName, UPSTREAM_IDENTITY.homeDirectory, 'home.dirName')

  const productName = requiredString(desktop, 'productName', 'desktop.productName')
  matches(productName, /^[^\\/:*?"<>|]{1,64}$/u, 'desktop.productName', 'a name usable as a directory on every platform')
  rejectUpstream(productName, UPSTREAM_IDENTITY.productName, 'desktop.productName')

  const protocol = requiredString(desktop, 'protocol', 'desktop.protocol')
  matches(protocol, PROTOCOL_PATTERN, 'desktop.protocol', 'a lower-case URL scheme')
  rejectUpstream(protocol, UPSTREAM_IDENTITY.protocol, 'desktop.protocol')

  const commandName = requiredString(desktop, 'commandName', 'desktop.commandName')
  matches(commandName, COMMAND_PATTERN, 'desktop.commandName', 'a lower-case command name')
  rejectUpstream(commandName, UPSTREAM_IDENTITY.commandName, 'desktop.commandName')

  const appId = requiredString(desktop, 'appId', 'desktop.appId')
  matches(appId, APP_ID_PATTERN, 'desktop.appId', 'a reverse-DNS identifier')
  rejectUpstream(appId, UPSTREAM_IDENTITY.appId, 'desktop.appId')

  const executableName = requiredString(desktop, 'executableName', 'desktop.executableName')
  matches(executableName, COMMAND_PATTERN, 'desktop.executableName', 'a lower-case executable name')

  const registryKey = requiredString(desktop, 'registryKey', 'desktop.registryKey')
  matches(registryKey, REGISTRY_KEY_PATTERN, 'desktop.registryKey', 'a registry key name')

  const updaterCacheDirName = requiredString(desktop, 'updaterCacheDirName', 'desktop.updaterCacheDirName')
  matches(updaterCacheDirName, REGISTRY_KEY_PATTERN, 'desktop.updaterCacheDirName', 'a directory name')

  const artifactPrefix = requiredString(desktop, 'artifactPrefix', 'desktop.artifactPrefix')
  matches(artifactPrefix, ARTIFACT_PREFIX_PATTERN, 'desktop.artifactPrefix', 'an artifact-name prefix')

  const webPort = requiredPort(desktop, 'webPort', 'desktop.webPort', WEB_PORT_MINIMUM, WEB_PORT_MAXIMUM)

  // Deployments distribution. A brand that ships through a Deploy deployment
  // declares where the client resolves its update facts, so an installed client
  // is corrected by publishing rather than by shipping another release. Both
  // fields are optional: a brand with no Deploy distribution keeps the packaged
  // `app-update.yml` as its only update source.
  //
  // `updateProductKey` is the catalog `product_key` the Deploy side publishes
  // under; it must match that row exactly or the target resolves to no platform.
  const updateProductKey = optionalString(desktop, 'updateProductKey', 'desktop.updateProductKey')
  if (updateProductKey !== undefined) {
    matches(updateProductKey, /^[a-z0-9][a-z0-9.-]{0,63}$/u, 'desktop.updateProductKey', 'a lower-case product key')
  }

  const updateConfigUrl = optionalString(desktop, 'updateConfigUrl', 'desktop.updateConfigUrl')
  if (updateConfigUrl !== undefined && (!updateConfigUrl.startsWith('https://') || /\s/u.test(updateConfigUrl))) {
    throw new Error('brand: desktop.updateConfigUrl must be an absolute https URL')
  }
  if ((updateProductKey === undefined) !== (updateConfigUrl === undefined)) {
    throw new Error(
      'brand: desktop.updateProductKey and desktop.updateConfigUrl must be declared together, '
      + 'or neither: a product key without an endpoint cannot resolve a target, and an endpoint '
      + 'without a product key cannot name one',
    )
  }

  const updateAllowedHosts = optionalStringList(desktop, 'updateAllowedHosts', 'desktop.updateAllowedHosts')
  const releaseRepository = optionalString(root, 'releaseRepository', 'releaseRepository')
  if (releaseRepository !== undefined) {
    matches(releaseRepository, RELEASE_REPOSITORY_PATTERN, 'releaseRepository', 'an "<owner>/<repository>" GitHub repository')
  }

  return Object.freeze({
    schemaVersion: /** @type {1} */ (1),
    key,
    displayName: requiredString(root, 'displayName', 'displayName'),
    companyName: requiredString(root, 'companyName', 'companyName'),
    ...(releaseRepository === undefined ? {} : { releaseRepository }),
    ...optionalLinks(root),
    home: Object.freeze({ dirName }),
    desktop: Object.freeze({
      appId, productName, executableName, protocol, commandName, registryKey, updaterCacheDirName, artifactPrefix, webPort,
      updateProductKey, updateConfigUrl, updateAllowedHosts,
    }),
  })
}

/**
 * Read and validate one brand manifest file.
 * @param {string} filename - Absolute manifest path.
 * @returns {DesktopBrand} Frozen manifest.
 * @throws {Error} when the file cannot be read, parsed or validated.
 */
export function readBrandManifest(filename) {
  let text
  try {
    text = readFileSync(filename, 'utf8')
  } catch (error) {
    throw new Error(`brand: cannot read ${filename}: ${String(error)}`, { cause: error })
  }
  let raw
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/u, ''))
  } catch (error) {
    throw new Error(`brand: ${filename} is not valid JSON`, { cause: error })
  }
  return parseBrandManifest(raw, filename)
}

/**
 * Resolve the manifest path a launch or packaging run selects.
 * @param {Record<string, string | undefined>} env - Launch or packaging environment.
 * @param {string} [directory] - Directory holding `<key>.json` manifests; defaults to the repository's `brands/`.
 * @returns {string} Absolute manifest path.
 */
export function brandManifestPath(env = process.env, directory = BRAND_DIRECTORY) {
  const configured = env[BRAND_CONFIG_ENV]?.trim()
  if (configured !== undefined && configured !== '') return isAbsolute(configured) ? configured : resolve(configured)
  const key = env[BRAND_ENV]?.trim() ?? ''
  return join(directory, `${key === '' ? DEFAULT_BRAND_KEY : key}.json`)
}

/**
 * Resolve the brand one launch or packaging run selects.
 * @param {Record<string, string | undefined>} env - Launch or packaging environment.
 * @param {string} [directory] - Directory holding `<key>.json` manifests; defaults to the repository's `brands/`.
 * @returns {DesktopBrand} Frozen manifest.
 */
export function resolveBrand(env = process.env, directory = BRAND_DIRECTORY) {
  return readBrandManifest(brandManifestPath(env, directory))
}

/**
 * Shipped BirdCoder manifest embedded in the bundle.
 *
 * The packaged shell inlines this module into `app.asar/lib/main.js`, where the
 * checkout path `../../../brands/` does not exist. When neither the packaged
 * `resources/brand.json` nor a shipped `brands/<key>.json` can be read, the
 * launch still resolves this manifest instead of failing to start.
 * `tests/brand-manifest.spec.ts` asserts it stays identical to
 * `brands/birdcoder.json`.
 */
export const EMBEDDED_SHIPPED_MANIFEST = Object.freeze({
  schemaVersion: 1,
  key: DEFAULT_BRAND_KEY,
  displayName: 'BirdCoder',
  companyName: 'SDKWork',
  releaseRepository: 'sdkwork-ai/sdkwork-birdcoder2',
  links: Object.freeze({
    privacy: 'https://sdkwork.com/privacy',
    terms: 'https://sdkwork.com/terms',
    docs: 'https://docs.sdkwork.com',
  }),
  home: Object.freeze({ dirName: '.birdcoder' }),
  desktop: Object.freeze({
    appId: 'com.sdkwork.birdcoder',
    productName: 'BirdCoder',
    executableName: 'birdcoder',
    protocol: 'birdcoder',
    commandName: 'birdcoder',
    registryKey: 'BirdCoder',
    updaterCacheDirName: 'birdcoder-updater',
    artifactPrefix: 'BirdCoder',
    webPort: 19387,
    updateProductKey: 'birdcoder-desktop',
    updateConfigUrl: 'https://api.birdcoder.com/app/v3/api/updates/config',
    updateAllowedHosts: Object.freeze(['api.birdcoder.com', 'download.deepseek.com']),
  }),
})

/** @type {DesktopBrand | undefined} */
let shipped

/**
 * The repository's shipped brand, read once.
 *
 * A source checkout reads `brands/birdcoder.json`; an installed application has
 * no checkout, so a missing file falls back to the embedded manifest.
 * @returns {DesktopBrand} Frozen manifest of `brands/birdcoder.json`.
 */
export function shippedBrand() {
  if (shipped !== undefined) return shipped
  const filename = join(BRAND_DIRECTORY, `${DEFAULT_BRAND_KEY}.json`)
  shipped = existsSync(filename)
    ? readBrandManifest(filename)
    : parseBrandManifest(EMBEDDED_SHIPPED_MANIFEST, 'embedded shipped brand')
  return shipped
}

/**
 * Resolve the GitHub owner/repository the packaged update feed points at.
 * @param {DesktopBrand} brand - Selected brand manifest.
 * @param {string} source - Manifest file or label used in the error.
 * @returns {{ owner: string, repo: string }} GitHub repository coordinates.
 * @throws {Error} when the manifest omits `releaseRepository`.
 */
export function releaseRepositoryFields(brand, source = 'brand manifest') {
  const repository = brand.releaseRepository
  if (repository === undefined) {
    throw new Error(`brand: ${source} must declare releaseRepository ("<owner>/<repository>") so the update feed names this brand's repository`)
  }
  const [owner, repo] = repository.split('/')
  return { owner, repo }
}

/**
 * Path of the optional deployment profile that ships beside a brand manifest.
 * @param {string} manifestPath - Absolute path of `brands/<key>.json`.
 * @returns {string} Absolute path of `brands/<key>.oem.json`.
 */
export function brandOemProfilePath(manifestPath) {
  return manifestPath.replace(/\.json$/u, '.oem.json')
}

/**
 * Resolve and validate the deployment profile a non-shipped brand must ship.
 *
 * Every brand other than the shipped one carries `brands/<key>.oem.json` as
 * `resources/oem.json`; the profile must name the brand's own display name and
 * an IAM client/callback on one of the brand's own schemes.
 * @param {DesktopBrand} brand - Selected brand manifest.
 * @param {string} manifestPath - Absolute path of the brand manifest file.
 * @returns {string | undefined} Absolute profile path, or undefined for the shipped brand without one.
 * @throws {Error} when a non-shipped brand lacks the profile or the profile names another brand.
 */
export function validateBrandOemProfile(brand, manifestPath) {
  const profilePath = brandOemProfilePath(manifestPath)
  if (!existsSync(profilePath)) {
    if (brand.key === DEFAULT_BRAND_KEY) return undefined
    throw new Error(`brand: ${brand.key} must ship its deployment profile ${profilePath} (brand.name "${brand.displayName}", IAM callback on scheme "${brand.desktop.protocol}")`)
  }
  let profile
  try {
    profile = JSON.parse(readFileSync(profilePath, 'utf8').replace(/^\uFEFF/u, ''))
  } catch (error) {
    throw new Error(`brand: ${profilePath} is not valid JSON`, { cause: error })
  }
  const root = typeof profile === 'object' && profile !== null && !Array.isArray(profile) ? profile : {}
  const brandSection = typeof root.brand === 'object' && root.brand !== null && !Array.isArray(root.brand) ? root.brand : {}
  const name = typeof brandSection.name === 'string' ? brandSection.name.trim() : ''
  if (name !== brand.displayName) {
    throw new Error(`brand: ${profilePath} brand.name must equal the manifest displayName ${JSON.stringify(brand.displayName)}; found ${JSON.stringify(name)}`)
  }
  const sdkwork = typeof root.sdkwork === 'object' && root.sdkwork !== null && !Array.isArray(root.sdkwork) ? root.sdkwork : {}
  const clientId = typeof sdkwork.iamClientId === 'string' ? sdkwork.iamClientId.trim() : undefined
  if (clientId !== undefined && clientId !== brand.desktop.protocol) {
    throw new Error(`brand: ${profilePath} sdkwork.iamClientId must equal the brand protocol ${JSON.stringify(brand.desktop.protocol)}; found ${JSON.stringify(clientId)}`)
  }
  const redirect = typeof sdkwork.iamRedirectUri === 'string' ? sdkwork.iamRedirectUri.trim() : undefined
  if (redirect !== undefined) {
    const scheme = redirect.split(':')[0]
    if (scheme !== brand.desktop.protocol && scheme !== brand.desktop.appId) {
      throw new Error(`brand: ${profilePath} sdkwork.iamRedirectUri must use the brand protocol ${JSON.stringify(brand.desktop.protocol)} or appId ${JSON.stringify(brand.desktop.appId)}; found ${JSON.stringify(redirect)}`)
    }
  }
  return profilePath
}

/**
 * Read every brand manifest in one directory.
 * @param {string} [directory] - Directory holding `<key>.json` manifests; defaults to the repository's `brands/`.
 * @returns {DesktopBrand[]} Manifests sorted by file name; `<key>.oem.json` is a deployment profile, not a manifest, and is skipped.
 * @throws {Error} when a manifest cannot be read, parsed or validated.
 */
export function readBrands(directory = BRAND_DIRECTORY) {
  return readdirSync(directory)
    .filter(name => name.endsWith('.json') && !name.endsWith('.oem.json'))
    .sort()
    .map(name => readBrandManifest(join(directory, name)))
}

/**
 * Installed identity fields two brands would contend for.
 *
 * A packaged application owns every value in this table in its own right: the
 * home directory, Electron product name and application id, executable, URL
 * scheme, desktop command, Windows registry/mutex name, updater cache,
 * artifact prefix and release repository. Two brands sharing any one of them
 * overwrite each other's data, take over each other's protocol handler, or
 * publish into one update stream.
 * @param {readonly DesktopBrand[]} brands - Manifests that end up installed on one machine.
 * @returns {string[]} One message per colliding pair and field, naming both brands.
 */
export function brandIdentityCollisions(brands) {
  /** @type {Array<[string, (brand: DesktopBrand) => string | undefined]>} */
  const fields = [
    ['key', brand => brand.key],
    ['home.dirName', brand => brand.home.dirName],
    ['desktop.appId', brand => brand.desktop.appId],
    ['desktop.productName', brand => brand.desktop.productName],
    ['desktop.executableName', brand => brand.desktop.executableName],
    ['desktop.protocol', brand => brand.desktop.protocol],
    ['desktop.commandName', brand => brand.desktop.commandName],
    ['desktop.registryKey', brand => brand.desktop.registryKey],
    ['desktop.updaterCacheDirName', brand => brand.desktop.updaterCacheDirName],
    ['desktop.artifactPrefix', brand => brand.desktop.artifactPrefix],
    ['releaseRepository', brand => brand.releaseRepository],
  ]
  const collisions = []
  for (const [index, first] of brands.entries()) {
    for (const second of brands.slice(index + 1)) {
      for (const [field, read] of fields) {
        const left = read(first)
        const right = read(second)
        if (left === undefined || right === undefined) continue
        if (left.toLowerCase() !== right.toLowerCase()) continue
        collisions.push(`${first.key} and ${second.key} share ${field} ${JSON.stringify(left)}; `
          + 'two installed brands must own disjoint installed identities')
      }
    }
  }
  return collisions
}

/**
 * Port blocks two brands would contend for.
 *
 * Each brand claims {@link BRAND_PORT_BLOCK} consecutive loopback ports, so two
 * brands collide unless their first ports differ by at least that many. The
 * repository cannot check this per manifest - only the manifests that will share a
 * machine can - so packaging and the OEM merge gate call this with every manifest
 * the repository ships.
 * @param {readonly DesktopBrand[]} brands - Manifests that end up installed on one machine.
 * @returns {string[]} One message per colliding pair, naming both blocks.
 */
export function brandPortCollisions(brands) {
  const last = (brand) => brand.desktop.webPort + BRAND_PORT_BLOCK - 1
  const collisions = []
  for (const [index, first] of brands.entries()) {
    for (const second of brands.slice(index + 1)) {
      if (Math.abs(first.desktop.webPort - second.desktop.webPort) >= BRAND_PORT_BLOCK) continue
      collisions.push(`${first.key} serves ports ${first.desktop.webPort}-${last(first)} and `
        + `${second.key} serves ${second.desktop.webPort}-${last(second)}; `
        + `two installed brands must claim disjoint blocks of ${BRAND_PORT_BLOCK} ports`)
    }
  }
  return collisions
}

/**
 * Every installed-identity and loopback-port collision in a brand set.
 * @param {readonly DesktopBrand[]} brands - Manifests that end up installed on one machine.
 * @returns {string[]} Identity collisions followed by port-block collisions.
 */
export function brandSetCollisions(brands) {
  return [...brandIdentityCollisions(brands), ...brandPortCollisions(brands)]
}

/**
 * Validate a directory of brand manifests as one installable set.
 *
 * @param {string} [directory] - Directory holding `<key>.json` manifests; defaults to the repository's `brands/`.
 * @returns {DesktopBrand[]} The validated manifests.
 * @throws {Error} when any manifest is invalid or two brands share an installed identity or port block.
 */
export function validateBrandSet(directory = BRAND_DIRECTORY) {
  const brands = readBrands(directory)
  const collisions = brandSetCollisions(brands)
  if (collisions.length > 0) {
    throw new Error(`brand: brand manifests in ${directory} collide: ${collisions.join('; ')}`)
  }
  return brands
}
