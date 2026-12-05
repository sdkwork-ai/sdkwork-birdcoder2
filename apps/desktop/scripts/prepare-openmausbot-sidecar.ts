/**
 * Stage the OpenMausBot payload the Desktop shell runs in Bot mode.
 *
 * OpenMausBot is an independent application, not a plugin, and the shell embeds it
 * through one self-contained module (`apps/desktop/src/openmausbot/`) that runs the
 * application's *server* as a child and shows its built UI in a native view. The
 * shell never launches the application's Electron binary: the server is a plain Node
 * entry (`server/desktop-entry.mjs`) started by Electron's `utilityProcess`, and the
 * UI is a directory its server serves (`ui/`). The staged payload therefore has to
 * provide those two things and nothing else — that is the whole contract
 * `locate.ts` reads.
 *
 * Two payload shapes are accepted, because the payload can come from two places:
 *
 * - `application`: an electron-builder `--dir` output supplied through
 *   {@link OPENMAUSBOT_APP_ENV}. Its server and UI sit under its `resources/`
 *   subtree, beside everything else the standalone application ships.
 * - `payload`: a resources-shaped build produced by
 *   `build-openmausbot-payload.ts` from the pinned `plugins/sdkwork-OpenMausBot`
 *   checkout. It holds `server/` and `ui/` at its root and carries no Electron
 *   binary at all.
 *
 * Both land in `resources/runtime/openmausbot`, beside the other runtime directories
 * `electron-builder-config.mjs` ships through the `runtime` extraResource, and record
 * themselves in `sidecar.json` so a build's own diagnostics name what it carries.
 */

import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'

/** Manifest format the payload records; a bump marks a shape older tooling cannot read. */
const SIDECAR_FORMAT = 2

/** Directory inside the staged runtime root that holds the payload. */
const SIDECAR_DIRECTORY = 'openmausbot'

/** Server entry every staged payload must carry, relative to its root or `resources/`. */
const SERVER_ENTRY = 'server/desktop-entry.mjs'

/** Built UI the embedded server serves; without it the server answers `no route: GET /`. */
const UI_ENTRY = 'ui/index.html'

/** Environment variable carrying the payload: an application directory or a built payload. */
export const OPENMAUSBOT_APP_ENV = 'DSH_DESKTOP_OPENMAUSBOT_APP'

/**
 * Environment variable naming a built UI to ship instead of the payload's own.
 *
 * A build that carries this fork's UI changes (the mailbox provider picker, for
 * one) supplies the fork's `dist` here; the payload's `ui/` is replaced by it, so
 * the shipped application serves the shell's build rather than an older copy.
 */
export const OPENMAUSBOT_UI_ENV = 'DSH_DESKTOP_OPENMAUSBOT_UI_SOURCE'

/** What `sidecar.json` records about one staged payload. */
export interface OpenMausBotSidecarManifest {
  readonly formatVersion: number
  /** OpenMausBot's application version, read from the payload when it declares one. */
  readonly version: string
  /** Desktop target the payload was built for, so a Mac payload cannot ship in a Windows build. */
  readonly target: string
  /** How the payload arrived: a packaged application directory, or a resources-shaped build. */
  readonly kind: 'application' | 'payload'
  /** Executable path relative to the payload root; `null` for a payload that carries none. */
  readonly executable: string | null
  /** Arguments an application payload's own launcher would pass; informational only. */
  readonly args: readonly string[]
}

/**
 * One payload directory's shape, read from where its server entry sits.
 * @param root - payload root supplied through {@link OPENMAUSBOT_APP_ENV}.
 * @returns the shape and the subdirectory the application's `resources` tree maps to.
 */
function payloadLayout(root: string): { kind: 'application' | 'payload'; prefix: string } | undefined {
  if (existsSync(join(root, SERVER_ENTRY))) return { kind: 'payload', prefix: '' }
  if (existsSync(join(root, 'resources', SERVER_ENTRY))) return { kind: 'application', prefix: 'resources' }
  return undefined
}

/**
 * Whether one path is a regular file this payload could execute.
 * @param path - absolute path to test.
 * @param win32 - whether the payload's platform only launches `.exe` files.
 * @returns true for an executable payload file.
 */
function isExecutableFile(path: string, win32: boolean): boolean {
  try {
    if (!statSync(path).isFile()) return false
  } catch {
    return false
  }
  return win32 ? path.toLowerCase().endsWith('.exe') : true
}

/**
 * Every candidate executable in one payload directory, best first.
 *
 * An application payload is electron-builder's `--dir` output, whose executable name
 * follows the product name rather than a fixed constant, so the search prefers a name
 * carrying the product identity and falls back to the remaining executables.
 * @param directory - absolute directory to search.
 * @param platform - target platform of the build.
 * @returns absolute candidate paths, or an empty list when none exists.
 */
function executableCandidates(directory: string, platform: string): string[] {
  const win32 = platform === 'win32'
  let names: string[]
  try {
    names = readdirSync(directory)
  } catch {
    return []
  }
  const files = names
    .map(name => join(directory, name))
    .filter(path => isExecutableFile(path, win32))
  const named = files.filter(path => /openmausbot|mausbot/iu.test(path.slice(directory.length)))
  return [...named, ...files.filter(path => !named.includes(path))]
}

/**
 * Resolve the executable of one packaged OpenMausBot application.
 *
 * A macOS payload is the `.app` bundle (the executable lives under
 * `Contents/MacOS`); Windows and Linux payloads are the unpacked directory
 * electron-builder writes, with the executable at its root.
 * @param appDirectory - absolute path passed through {@link OPENMAUSBOT_APP_ENV}.
 * @param platform - target platform of the build.
 * @returns the executable path relative to `appDirectory` and the leading arguments.
 * @throws If the directory is missing or carries no launchable executable.
 */
export function resolvePayloadExecutable(
  appDirectory: string,
  platform: string,
): { executable: string; args: readonly string[] } {
  if (!existsSync(appDirectory) || !statSync(appDirectory).isDirectory()) {
    throw new Error(`prepare-openmausbot-sidecar: ${OPENMAUSBOT_APP_ENV} is not a directory: ${appDirectory}`)
  }
  if (platform === 'darwin') {
    const entries = readdirSync(appDirectory).map(name => join(appDirectory, name))
    const bundle = appDirectory.toLowerCase().endsWith('.app')
      ? appDirectory
      : entries.find(path => path.toLowerCase().endsWith('.app') && statSync(path).isDirectory())
    if (bundle === undefined) {
      throw new Error(`prepare-openmausbot-sidecar: no .app bundle under ${appDirectory}`)
    }
    const [executable] = executableCandidates(join(bundle, 'Contents', 'MacOS'), platform)
    if (executable === undefined) {
      throw new Error(`prepare-openmausbot-sidecar: no executable under ${bundle}${sep}Contents${sep}MacOS`)
    }
    return { executable: relativeTo(appDirectory, executable), args: [] }
  }
  const [executable] = executableCandidates(appDirectory, platform)
  if (executable === undefined) {
    throw new Error(`prepare-openmausbot-sidecar: no executable under ${appDirectory}`)
  }
  return { executable: relativeTo(appDirectory, executable), args: [] }
}

/**
 * Path of one file relative to a directory, using `/` so the manifest is portable.
 * @param directory - absolute base directory.
 * @param path - absolute file path inside it.
 * @returns the relative path with forward slashes.
 */
function relativeTo(directory: string, path: string): string {
  return path.slice(resolve(directory).length).replace(/^[\\/]/u, '').split(sep).join('/')
}

/**
 * Read the payload's own version, when it declares one.
 * @param root - absolute payload root.
 * @returns the declared version, or `unknown` for a payload that carries no manifest.
 */
function payloadVersion(root: string): string {
  const candidates = [
    // Written by `build-openmausbot-payload.ts` beside the staged server and UI.
    join(root, 'payload.json'),
    join(root, 'resources', 'app', 'package.json'),
    join(root, 'Contents', 'Resources', 'app', 'package.json'),
  ]
  for (const manifest of candidates) {
    if (!existsSync(manifest)) continue
    try {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string') return parsed.version
    } catch {
      // A payload whose inner manifest is unreadable still ships; its version is
      // only diagnostic, so the launch contract does not depend on it.
    }
  }
  return 'unknown'
}

/**
 * Stage the OpenMausBot payload into the target's runtime tree.
 * @param environment - packaging environment carrying {@link OPENMAUSBOT_APP_ENV}.
 * @returns the staged payload directory, or `undefined` when the build carries no OpenMausBot.
 * @throws If a supplied payload cannot be resolved for the selected target.
 */
export function prepareOpenMausBotSidecar(environment: NodeJS.ProcessEnv = process.env): string | undefined {
  const buildPaths = resolveDesktopTargetBuildPaths(environment)
  const target = resolveDesktopBuildTarget(environment)
  const destination = join(buildPaths.runtime, SIDECAR_DIRECTORY)
  // A rebuild must never leave the previous run's payload behind: the shell would
  // open whatever a stale directory still holds.
  rmSync(destination, { recursive: true, force: true })
  const source = environment[OPENMAUSBOT_APP_ENV]?.trim()
  if (source === undefined || source === '') {
    console.log('prepare-openmausbot-sidecar: skipped — no OpenMausBot payload supplied')
    return undefined
  }
  const appDirectory = resolve(source)
  if (!existsSync(appDirectory) || !statSync(appDirectory).isDirectory()) {
    throw new Error(`prepare-openmausbot-sidecar: ${OPENMAUSBOT_APP_ENV} is not a directory: ${appDirectory}`)
  }
  // The server entry is the one thing the shell cannot work around: without it the
  // module has no application to run and Bot mode reports that the build carries none.
  const layout = payloadLayout(appDirectory)
  if (layout === undefined) {
    throw new Error(`prepare-openmausbot-sidecar: ${appDirectory} carries no ${SERVER_ENTRY}; `
      + 'supply an electron-builder --dir application directory, or a payload built by '
      + 'build-openmausbot-payload.ts')
  }
  const platform = target.startsWith('mac-') ? 'darwin' : target.startsWith('win-') ? 'win32' : 'linux'
  // Only an application payload carries a launcher, and the shell never starts it;
  // a resources-shaped payload legitimately has none.
  const launch = layout.kind === 'application'
    ? resolvePayloadExecutable(appDirectory, platform)
    : { executable: null, args: [] as readonly string[] }
  cpSync(appDirectory, destination, { recursive: true, dereference: true })
  const stagedUi = join(destination, layout.prefix, 'ui')
  if (!existsSync(join(stagedUi, 'index.html'))) {
    // Staging a payload without its UI ships an application whose server answers
    // `no route: GET /` — a blank panel that looks like a broken start.
    throw new Error(`prepare-openmausbot-sidecar: ${appDirectory} carries no built ${UI_ENTRY}`)
  }
  const ui = environment[OPENMAUSBOT_UI_ENV]?.trim()
  if (ui !== undefined && ui !== '') {
    const uiSource = resolve(ui)
    if (!existsSync(uiSource) || !statSync(uiSource).isDirectory()) {
      throw new Error(`prepare-openmausbot-sidecar: ${OPENMAUSBOT_UI_ENV} is not a directory: ${uiSource}`)
    }
    rmSync(stagedUi, { recursive: true, force: true })
    cpSync(uiSource, stagedUi, { recursive: true, dereference: true })
    console.log(`prepare-openmausbot-sidecar: shipped the supplied UI from ${uiSource}`)
  }
  const manifest: OpenMausBotSidecarManifest = {
    formatVersion: SIDECAR_FORMAT,
    version: payloadVersion(appDirectory),
    target,
    kind: layout.kind,
    executable: launch.executable,
    args: launch.args,
  }
  writeFileSync(join(destination, 'sidecar.json'), `${JSON.stringify(manifest, undefined, 2)}\n`)
  console.log(`prepare-openmausbot-sidecar: staged OpenMausBot ${manifest.version} (${manifest.kind}) for ${target}`)
  return destination
}
