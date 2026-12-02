/**
 * Stage the OpenMausBot application payload the Desktop shell launches as a child process.
 *
 * OpenMausBot is an independent Electron application, not a plugin: it owns its own
 * main process, preload bridge (`window.ogb`), HTTP server and windows. The shell
 * embeds it through a self-contained module (`apps/desktop/src/openmausbot/`) that
 * runs the application's server and shows its UI in a native view, so the payload
 * staged here is what that module discovers — its `server/` entry and the built
 * `ui/` the server serves. Nothing here builds OpenMausBot — the packaging job for
 * the target platform produces its application directory (electron-builder `--dir`)
 * and passes the path in `DSH_DESKTOP_OPENMAUSBOT_APP`.
 *
 * The payload lands in `resources/runtime/openmausbot`, beside the other runtime
 * directories `electron-builder-config.mjs` already ships through the `runtime`
 * extraResource, and describes itself through `sidecar.json` so the launcher never
 * guesses an executable name from the platform.
 */

import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'

/** Manifest format the launcher reads; a bump makes an older payload refuse to start. */
const SIDECAR_FORMAT = 1

/** Directory inside the staged runtime root that holds the payload. */
const SIDECAR_DIRECTORY = 'openmausbot'

/** Environment variable carrying the packaged OpenMausBot application directory. */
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
  /** Executable path relative to the payload root. */
  readonly executable: string
  /** Arguments every launch passes before the shell's own. */
  readonly args: readonly string[]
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
 * The payload is electron-builder's `--dir` output, whose executable name follows
 * the product name rather than a fixed constant, so the search prefers a name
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
 * @param appDirectory - absolute packaged application directory.
 * @returns the declared version, or `unknown` for a payload that carries no manifest.
 */
function payloadVersion(appDirectory: string): string {
  const candidates = [
    join(appDirectory, 'resources', 'app', 'package.json'),
    join(appDirectory, 'Contents', 'Resources', 'app', 'package.json'),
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
 * Stage OpenMausBot's packaged application into the target's runtime payload.
 * @param environment - packaging environment carrying {@link OPENMAUSBOT_APP_ENV}.
 * @returns the staged payload directory, or `undefined` when the build carries no OpenMausBot.
 * @throws If a supplied payload cannot be resolved for the selected target.
 */
export function prepareOpenMausBotSidecar(environment: NodeJS.ProcessEnv = process.env): string | undefined {
  const buildPaths = resolveDesktopTargetBuildPaths(environment)
  const target = resolveDesktopBuildTarget(environment)
  const destination = join(buildPaths.runtime, SIDECAR_DIRECTORY)
  // A rebuild must never leave the previous run's payload behind: the shell would
  // launch whatever a stale directory still holds.
  rmSync(destination, { recursive: true, force: true })
  const source = environment[OPENMAUSBOT_APP_ENV]?.trim()
  if (source === undefined || source === '') {
    console.log('prepare-openmausbot-sidecar: skipped — no OpenMausBot payload supplied')
    return undefined
  }
  const appDirectory = resolve(source)
  const platform = target.startsWith('mac-') ? 'darwin' : target.startsWith('win-') ? 'win32' : 'linux'
  const { executable, args } = resolvePayloadExecutable(appDirectory, platform)
  cpSync(appDirectory, destination, { recursive: true, dereference: true })
  const ui = environment[OPENMAUSBOT_UI_ENV]?.trim()
  if (ui !== undefined && ui !== '') {
    const uiSource = resolve(ui)
    if (!existsSync(uiSource) || !statSync(uiSource).isDirectory()) {
      throw new Error(`prepare-openmausbot-sidecar: ${OPENMAUSBOT_UI_ENV} is not a directory: ${uiSource}`)
    }
    const staged = join(destination, 'resources', 'ui')
    rmSync(staged, { recursive: true, force: true })
    cpSync(uiSource, staged, { recursive: true, dereference: true })
    console.log(`prepare-openmausbot-sidecar: shipped the supplied UI from ${uiSource}`)
  }
  const manifest: OpenMausBotSidecarManifest = {
    formatVersion: SIDECAR_FORMAT,
    version: payloadVersion(appDirectory),
    target,
    executable,
    args,
  }
  writeFileSync(join(destination, 'sidecar.json'), `${JSON.stringify(manifest, undefined, 2)}\n`)
  console.log(`prepare-openmausbot-sidecar: staged OpenMausBot ${manifest.version} for ${target}`)
  return destination
}
