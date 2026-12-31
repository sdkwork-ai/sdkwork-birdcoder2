/**
 * Verify the ds-harness-remote plugin pinned as `plugins/ds-harness-remote`.
 *
 * The web composition mounts `ds-harness-remote` by name, and the loader
 * resolves that name from the web-app bundle's dependencies into the submodule.
 * Unlike `dsh-better-sidebar`, whose artifacts are gitignored upstream, this
 * plugin COMMITS the two artifacts the runtime loads: `.gitignore` excludes
 * `dist/` and then re-includes `packages/plugin/dist/index.js` and
 * `packages/plugin/dist/client.github.js`. A pin bump therefore ships the Host
 * entry and the browser bundle the plugin itself built and committed, and this
 * repository runs those instead of rebuilding them (rebuilding is
 * `pnpm --dir plugins/ds-harness-remote/packages/plugin run build`, available
 * for developing a change inside the submodule).
 *
 * What can still break without anyone noticing is the CONTRACT between this
 * repository and the plugin: the manifest that names the two entries, the
 * artifact paths those entries resolve to, the bundle patch row this repository
 * mounts, and the peer ranges that decide whether the plugin is loadable by
 * this checkout's harness version. This script asserts all of that, so an
 * upgrade that renames an entry, drops an artifact, renames the row, or widens
 * its peer surface past this fork fails here — with the reason — instead of at
 * boot.
 *
 * Freshness is content-addressed rather than mtime-based, mirroring
 * `scripts/build-better-sidebar.mjs`. The stamp records the pinned commit, the
 * plugin version and the digests of the two artifacts.
 *
 * The stamp only selects the SUCCESS message: every assertion above runs on
 * every invocation. Caching the checks themselves would hide the one thing a
 * contract gate exists to catch — this repository's own side of the contract
 * (a renamed row, a dropped dependency) changing without the submodule moving.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN = join(ROOT, 'plugins', 'ds-harness-remote')
const STAMP = join(ROOT, '.dsh-build', 'ds-harness-remote-verify.json')
const STAMP_FORMAT = 1

/** The loader row this repository mounts, and the package name it resolves. */
const ROW_ID = 'ds-harness-remote'
const PACKAGE_NAME = 'ds-harness-remote'

/** The two artifacts the runtime imports, relative to the package root. */
const HOST_ARTIFACT = 'packages/plugin/dist/index.js'
const CLIENT_ARTIFACT = 'packages/plugin/dist/client.github.js'

/**
 * Read and parse one JSON file, failing with its path when it is unusable.
 * @param path - absolute path.
 * @returns the parsed document.
 */
function readJson(path) {
  if (!existsSync(path)) throw new Error(`verify-ds-harness-remote: missing ${relative(ROOT, path)}`)
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`verify-ds-harness-remote: ${relative(ROOT, path)} is not valid JSON: ${error.message}`)
  }
}

/**
 * Read one file's SHA-256.
 * @param path - absolute file path.
 * @returns lowercase hex digest.
 */
function fileDigest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/**
 * Repository-relative POSIX path, which keeps the stamp platform-independent.
 * @param path - absolute path.
 * @returns path relative to the repository root with `/` separators.
 */
function relativePath(path) {
  return relative(ROOT, path).split(sep).join('/')
}

/**
 * Fail unless `condition` holds.
 * @param condition - the assertion.
 * @param message - the failure to report.
 */
function assert(condition, message) {
  if (!condition) throw new Error(`verify-ds-harness-remote: ${message}`)
}

/**
 * The `version` field of a package document, or a placeholder when absent.
 * @param document - a parsed package.json.
 * @returns the declared version.
 */
function versionOf(document) {
  return typeof document?.version === 'string' ? document.version : '<missing>'
}

if (!existsSync(join(PLUGIN, 'package.json'))) {
  // `postinstall` runs in checkouts and CI jobs that never initialized this
  // submodule (lint-only and policy lanes do not load the plugin). Skipping is
  // safe there; an explicit verification still fails loudly.
  const optional = process.argv.includes('--optional')
  const message = 'the plugins/ds-harness-remote submodule is not populated; '
    + 'run `git submodule update --init plugins/ds-harness-remote` and `pnpm install`'
  if (optional) {
    console.log(`verify-ds-harness-remote: skipped — ${message}`)
    process.exit(0)
  }
  throw new Error(`verify-ds-harness-remote: ${message}`)
}

const rootManifest = readJson(join(PLUGIN, 'package.json'))
const pluginManifest = readJson(join(PLUGIN, 'packages', 'plugin', 'package.json'))
const hostPath = join(PLUGIN, HOST_ARTIFACT)
const clientPath = join(PLUGIN, CLIENT_ARTIFACT)

// ── the package this repository depends on and mounts by name ──────────────
assert(
  rootManifest.name === PACKAGE_NAME,
  `the submodule's root package is '${rootManifest.name}', but the web-app row mounts '${PACKAGE_NAME}'`,
)
assert(
  pluginManifest.name === PACKAGE_NAME,
  `the npm package is '${pluginManifest.name}', but the web-app row mounts '${PACKAGE_NAME}'`,
)
assert(
  versionOf(rootManifest) === versionOf(pluginManifest),
  `root version '${versionOf(rootManifest)}' and plugin version '${versionOf(pluginManifest)}' disagree; `
    + 'an upgrade that forks them ships two manifests for one plugin',
)

// ── the committed artifacts the loader and the browser roster import ───────
for (const [label, path] of [['Host entry', hostPath], ['browser bundle', clientPath]]) {
  assert(
    existsSync(path),
    `the ${label} ${relative(ROOT, path)} is missing; the pin must be a commit carrying both `
      + 'committed artifacts (upstream re-includes exactly these two under its `dist/` ignore rule)',
  )
}

const exportsMap = rootManifest.exports ?? {}
const rootEntry = exportsMap['.'] ?? {}
// The root package's `.` export is a one-line re-export shim (`index.js`) that
// forwards to the committed Host bundle; the Component manifest points at that
// shim too. Resolve the chain rather than pinning one hop, so a pin that moves
// either link is reported instead of silently following a stale path.
const rootEntryTarget = typeof rootEntry === 'string'
  ? rootEntry
  : rootEntry.import ?? rootEntry.default
assert(
  typeof rootEntryTarget === 'string',
  "the root package's '.' export names no importable file",
)
const reexportPattern = /^export\s+\*\s+from\s+'(\.[^']+)'$/
let hostEntryTarget = rootEntryTarget
for (let hop = 0; hop < 4; hop += 1) {
  const shimPath = join(PLUGIN, hostEntryTarget.replace(/^\.\//, ''))
  const shim = readFileSync(shimPath, 'utf8').trim()
  const forwarded = reexportPattern.exec(shim)
  if (forwarded === null) break
  hostEntryTarget = forwarded[1]
}
assert(
  hostEntryTarget === './packages/plugin/dist/index.js',
  `the root package's '.' export resolves to '${hostEntryTarget}', not './packages/plugin/dist/index.js'; `
    + "update this repository's artifact expectations with the pin",
)
assert(
  exportsMap['./client'] === './packages/plugin/dist/client.github.js',
  "the root package's './client' export no longer points at packages/plugin/dist/client.github.js; "
    + 'the browser roster loads that exact key',
)
assert(
  rootManifest.dsh?.bundle?.patch === './cordis.patch.yml',
  "the package no longer declares dsh.bundle.patch './cordis.patch.yml'",
)
assert(
  rootManifest.dsh?.client?.platform === 'web',
  `the package's dsh.client.platform is '${rootManifest.dsh?.client?.platform}', but this repository mounts it `
    + 'in the web bundle',
)

// The browser half is headless. It must consume the page's shared SDKWork token
// manager and forward the dual tokens to the Host instead of rendering a login
// form, a settings card or any other plugin-owned surface.
const clientBundle = readFileSync(clientPath, 'utf8')
assert(
  clientBundle.includes('sdkworkTokenManager'),
  'the browser bundle does not inject sdkworkTokenManager; the Remote plugin has no host-owned identity source',
)
assert(
  clientBundle.includes('account.tokens.set'),
  'the browser bundle does not forward the SDKWork IAM session over account.tokens.set',
)
for (const retired of ['plugins.row.config', 'plugins.bundle.config', 'plugins.detail.actions', 'settings.plugin.item']) {
  assert(
    !clientBundle.includes(retired),
    `the browser bundle still registers the retired '${retired}' UI surface`,
  )
}

// ── the bundle row this repository mounts, and the plugin's own row ────────
// Rows live at any indentation (`- insert:` nests them), and the id must be
// followed by nothing but whitespace or the rest of the row's keys: `\b` alone
// would also accept a longer id such as `ds-harness-remote-renamed`, which
// mounts nothing.
const ROW_PATTERN = new RegExp(`^\\s*-?\\s*id:\\s*${ROW_ID}\\s*$`, 'm')
const pluginPatch = readFileSync(join(PLUGIN, 'cordis.patch.yml'), 'utf8')
assert(
  ROW_PATTERN.test(pluginPatch),
  "the plugin's own cordis.patch.yml no longer inserts a row with id 'ds-harness-remote'; "
    + "the web-app row id must match it so a profile never mounts two instances",
)
const webPatch = readFileSync(join(ROOT, 'packages', 'bundle', 'web-app', 'cordis.patch.yml'), 'utf8')
assert(
  ROW_PATTERN.test(webPatch),
  `the web-app bundle no longer mounts the '${ROW_ID}' row`,
)
const remoteRowStart = webPatch.indexOf(`    - id: ${ROW_ID}`)
assert(remoteRowStart !== -1, `the web-app bundle must insert '${ROW_ID}' at row indentation`)
const nextRowStart = webPatch.indexOf('\n    - id:', remoteRowStart + 1)
const remoteRow = webPatch
  .slice(remoteRowStart, nextRowStart === -1 ? undefined : nextRowStart)
  .replaceAll('\r\n', '\n')
assert(
  remoteRow.includes('\n        - oem\n'),
  `the web-app '${ROW_ID}' row must inject oem so its server origin resolves after the deployment profile`,
)
assert(
  remoteRow.includes('\n        serverUrl: !!js ctx.oem.sdkwork.iamBaseUrl\n'),
  `the web-app '${ROW_ID}' row must resolve serverUrl from the selected OEM profile`,
)
assert(
  remoteRow.includes('\n        platformUrl: !!js ctx.oem.sdkwork.iamAuthorizeBaseUrl\n'),
  `the web-app '${ROW_ID}' row must resolve platformUrl from the selected OEM profile`,
)

// ── the peer surface that decides whether this harness can load the plugin ─
const harnessVersion = readJson(join(ROOT, 'package.json')).version
const peers = pluginManifest.peerDependencies ?? {}
assert(
  Object.keys(peers).length > 0,
  'the plugin declares no peer dependencies; its harness compatibility can no longer be checked',
)

// These ranges are prerelease expressions (`>=0.2.3-0 <0.2.4-0`), whose
// semantics a hand-rolled comparison gets wrong in exactly the direction that
// matters here: it would admit a harness this plugin cannot load. Use the
// repository's own `semver`, which implements the prerelease ordering.
const semver = createRequire(import.meta.url)('semver')

const dshPeers = Object.entries(peers)
  .filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))
  .map(([name, range]) => ({ name, range }))
assert(dshPeers.length > 0, 'the plugin declares no @deepseek-ai/dsh-* peer dependencies')
const harnessBaseRelease = harnessVersion.replace(/-.*$/u, '')
for (const { name, range } of dshPeers) {
  assert(
    // No `includePrerelease`: these ranges spell their prerelease boundaries
    // out explicitly, and the flag would additionally admit any prerelease
    // inside the window, including one above the plugin's last tested line.
    //
    // An open-ended range such as `>=0.3.0-alpha.1` admits the stable `0.4.0`
    // release, and only excludes `0.4.0-alpha.1` because semver compares a
    // prerelease against ranges carrying prereleases in that same X.Y.Z tuple.
    // Also test the prerelease's base release point (`0.4.0`) so an open range
    // keeps its intended meaning while bounded windows (`<0.2.4-0`) still gate
    // incompatible lines.
    semver.satisfies(harnessVersion, String(range))
      || semver.satisfies(harnessBaseRelease, String(range)),
    `the plugin's peer '${name}' declares '${range}', which does not admit this repository's harness `
      + `'${harnessVersion}'; that pin is not loadable here`,
  )
}

// ── the web-app bundle really depends on the package it mounts ─────────────
const webAppManifest = readJson(join(ROOT, 'packages', 'bundle', 'web-app', 'package.json'))
assert(
  webAppManifest.dependencies?.[PACKAGE_NAME] === 'workspace:*',
  `@deepseek-ai/dsh-web-app no longer declares '${PACKAGE_NAME}' as a workspace dependency, `
    + "so the loader cannot resolve the row's name into plugins/ds-harness-remote",
)

// ── record what was verified, so an unchanged pin skips the work ───────────
const record = {
  formatVersion: STAMP_FORMAT,
  package: PACKAGE_NAME,
  version: versionOf(rootManifest),
  harnessVersion,
  artifacts: {
    [relativePath(hostPath)]: fileDigest(hostPath),
    [relativePath(clientPath)]: fileDigest(clientPath),
  },
}

const existing = existsSync(STAMP) ? readFileSync(STAMP, 'utf8') : ''
if (existing === `${JSON.stringify(record, undefined, 2)}\n`) {
  console.log('verify-ds-harness-remote: pin, artifacts and compatibility are current')
} else {
  mkdirSync(dirname(STAMP), { recursive: true })
  writeFileSync(STAMP, `${JSON.stringify(record, undefined, 2)}\n`)
  console.log(
    `verify-ds-harness-remote: verified ${PACKAGE_NAME}@${record.version} `
      + `against harness ${harnessVersion}`,
  )
}
