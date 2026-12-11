/** Validate the assembled application, including native Office conversion outside ASAR. */

import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

import { parseArgs } from 'node:util'

import { desktopArtifactOutput, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { resolveMacOSBundleDirectory } from './desktop-application-identity.mjs'

import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import {
  WINDOWS_INSTALL_ROOT_LENGTH, WINDOWS_PAYLOAD_DEPTH_LIMIT, WINDOWS_STAGING_SUFFIX, windowsPayloadOverflow,
} from './windows-payload-depth.ts'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'

/**
 * Directory electron-builder assembles the unpacked application into, per release target.
 * FORK DIVERGENCE: upstream packages mac-x64, mac-arm64 and win-x64, so it needs three
 * of these; the fork's six-target release needs all six.
 *
 * electron-builder appends the target architecture only when it differs from the
 * platform default (x64 everywhere), and macOS names the output directory after the
 * architecture itself, with the bundle nested inside.
 */
const UNPACKED_DIRECTORIES: Record<string, string | undefined> = {
  'win-x64': 'win-unpacked',
  'win-arm64': 'win-arm64-unpacked',
  'linux-x64': 'linux-unpacked',
  'linux-arm64': 'linux-arm64-unpacked',
  'mac-x64': 'mac',
  'mac-arm64': 'mac-arm64',
}

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()


/**
 * Longest Windows absolute path a packaged Office engine is allowed to reach.
 *
 * LibreOfficeKit opens `program/program/sofficeapp.dll` and `program/share/**` through
 * plain Win32 calls, which stop at `MAX_PATH`: an over-long root reports `Unknown
 * LibreOfficeKit exception`, `'stat'ed file does not exist` for a file that does exist, or
 * `文件名或扩展名太长` instead of a usable diagnostic. `MAX_PATH` leaves 259 usable
 * characters for the path itself.
 *
 * Measured against the shipped payload (`libreoffice-kit-win32-x64@0.1.0`, whose deepest
 * resource is
 * `program/share/config/soffice.cfg/modules/simpress/popupmenu/pagepanecanvasmaster.xml`
 * at 84 characters): the release lane's `DSH_DESKTOP_BUILD_ROOT` puts the engine root at
 * 136 characters and that resource at 221, and the conversion passes; 195 characters (this
 * checkout's own `.desktop-build`) and 202 (a CI workspace without the override) fail. The
 * check measures the packaged tree rather than trusting a constant, so a new engine payload
 * cannot quietly invalidate it, and it keeps `WINDOWS_PATH_HEADROOM` characters clear for
 * the names LibreOffice derives on its own (lock files, temporary conversions).
 */
const WINDOWS_PATH_LIMIT = 259
const WINDOWS_PATH_HEADROOM = 24

/**
 * Find the longest absolute path at or below a directory.
 * @param directory - Directory to measure.
 * @returns The longest absolute path found, or the directory itself when it is empty.
 */
function longestPath(directory: string): string {
  let longest = directory
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (path.length > longest.length) longest = path
    if (entry.isDirectory()) {
      const nested = longestPath(path)
      if (nested.length > longest.length) longest = nested
    }
  }
  return longest
}

/**
 * Fail early when the packaged tree sits deeper than the Office engine can load from. The
 * engine root is measured whether or not it was unpacked, so a directory that is too deep
 * always reports depth rather than the opaque conversion failure it causes.
 * @param resources - Packaged application resources directory.
 * @param target - Selected release target.
 */
function assertWindowsEnginePath(resources: string, target: string): void {
  if (!target.startsWith('win-')) return
  const engine = join(resources, 'app.asar.unpacked', 'dsh', 'node_modules', '@deepseek-ai',
    `libreoffice-kit-win32-${target.endsWith('-arm64') ? 'arm64' : 'x64'}`)
  const longest = existsSync(engine) ? longestPath(engine) : engine
  const ceiling = WINDOWS_PATH_LIMIT - WINDOWS_PATH_HEADROOM
  if (longest.length > ceiling) {
    throw new Error(`desktop smoke: the packaged Office engine reaches a ${longest.length}-character Windows path `
      + `(${longest}), past the ${ceiling}-character ceiling LibreOfficeKit can open; `
      + 'point DSH_DESKTOP_BUILD_ROOT at a shorter directory before packaging')
  }
}

/**
 * Fail when the packaged payload cannot be unpacked on Windows at all.
 *
 * `assertWindowsEnginePath` only measures the engine directory on this build machine, which
 * is what the smoke run needs to load LibreOfficeKit from here. The install itself happens at
 * a different, unknown root, so the payload is also measured relative to the application
 * directory: whatever the root, every entry has to fit below `MAX_PATH` once the install root
 * and the staging suffix are prepended. A payload that is merely too deep to install never
 * fails anywhere else — `installer-directories.nsh` reports it as a decompression error on
 * the user's machine.
 * @param application - Unpacked application directory the installer promotes into place.
 */
function assertWindowsPayloadDepth(application: string): void {
  const entries: string[] = []
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      entries.push(relative(application, path))
      if (entry.isDirectory()) visit(path)
    }
  }
  visit(application)
  const { paths, total } = windowsPayloadOverflow(entries)
  const deepest = paths[0]
  if (deepest === undefined) return
  throw new Error(`desktop smoke: ${total} packaged path(s) would not fit below MAX_PATH on the installing machine; the `
    + `deepest is ${deepest.length} characters and ${WINDOWS_PAYLOAD_DEPTH_LIMIT} is the budget below the application `
    + `directory (${WINDOWS_PATH_LIMIT} characters, less a ${WINDOWS_INSTALL_ROOT_LENGTH}-character install root, the `
    + `'${WINDOWS_STAGING_SUFFIX}' staging directory and a separator). The installer reports this as a decompression `
    + 'failure, so it is refused here; a duplicate package, such as a second Office engine nested under a dependent\'s '
    + `node_modules, is the usual cause. Longest: ${paths.join(', ')}`)
}

// FORK DIVERGENCE: upstream reserves `--unsigned` for Windows, so it rejects the flag on
// every other target. The fork's release lane packages all six targets unsigned, and the
// flag only selects the artifact directory electron-builder wrote to. The directory itself
// comes from upstream's `desktopArtifactOutput`, so `--skip-notarization` selects the
// notarization-free lane too.
const windows = target.startsWith('win-')
const artifacts = desktopArtifactOutput(paths, {
  unsigned: values.unsigned,
  skipNotarization: values['skip-notarization'],
}).directory
const directory = UNPACKED_DIRECTORIES[target]
if (directory === undefined) throw new Error(`desktop smoke: no packaged application directory for ${target}`)
const macOS = target === 'mac-x64' || target === 'mac-arm64'
const output = join(artifacts, directory)
const application = macOS ? join(output, resolveMacOSBundleDirectory(output)) : output
const resources = macOS ? join(application, 'Contents', 'Resources') : join(application, 'resources')
assertWindowsEnginePath(resources, target)
if (windows) assertWindowsPayloadDepth(application)
// electron-builder names the executable from `executableName` ('birdcoder') and the mac
// bundle from the same name; see the builder config.
const executable = macOS ? join(application, 'Contents', 'MacOS', 'birdcoder')
  : join(application, windows ? 'birdcoder.exe' : 'birdcoder')
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version,
  resolveDesktopPackageTarget(target))
if (windows && !values.unsigned) await verifyWindowsCode(dirname(executable))
await smokePreparedRuntime(join(resources, 'app.asar', 'dsh'), executable, join(resources, 'runtime'), descriptor)
