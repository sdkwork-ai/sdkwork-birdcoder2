/** Resolve target-owned Desktop outputs and shared package caches. */

import { isAbsolute, join, resolve } from 'node:path'

const APP_ROOT = resolve(import.meta.dirname, '..')
// FORK DIVERGENCE: upstream hard-codes the build tree inside the checkout. The fork
// lets `DSH_DESKTOP_BUILD_ROOT` move it, because the packaged Windows Office engine
// cannot open its own resources from a deep absolute path: LibreOfficeKit opens
// `program/program/sofficeapp.dll` and `program/share/**` through plain Win32 calls,
// which stop at MAX_PATH, so the engine's absolute path must leave room for its deepest
// shipped resource. The unpacked engine root is
// `<root>/targets/win-<arch>/unsigned-artifacts/win-unpacked/resources/app.asar.unpacked/dsh/node_modules/@deepseek-ai/libreoffice-kit-win32-<arch>`
// — 132 characters of that are spent after the build root, before the root itself is
// counted — so on Windows the choice of build directory decides whether packaging can
// work at all: 132 + `D:/b` = 136 characters converts, while the checkout default
// (195 locally, 202 on a runner) fails. The release workflow therefore points the Windows lanes at their own
// short root and leaves this blank everywhere else; a blank value means "use the
// checkout default", so one workflow step can serve all six targets, and
// `smoke-packaged-runtime.ts` measures the packaged tree on every run, which is what
// keeps this honest.
const BUILD_ROOT = resolve(process.env.DSH_DESKTOP_BUILD_ROOT?.trim() || join(APP_ROOT, '.desktop-build'))
// FORK DIVERGENCE (upstream packages mac-arm64, mac-x64 and win-x64 only): the
// fork publishes a six-target GitHub Release — Windows x64/arm64, macOS x64/arm64
// and Linux x64/arm64 — and scripts/release/assemble-github-release.ts validates
// exactly that asset set, so every one of those target paths must resolve here.
/**
 * Every Desktop packaging target, in the order a release lists them.
 * @type {readonly ('mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64' | 'linux-arm64')[]}
 */
export const DESKTOP_TARGET_NAMES = Object.freeze([
  'mac-arm64',
  'mac-x64',
  'win-x64',
  'win-arm64',
  'linux-x64',
  'linux-arm64',
])
const SUPPORTED_TARGETS = new Set(DESKTOP_TARGET_NAMES)

/**
 * Resolve the fixed build target selected by a packaging environment.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} hostPlatform - Build-host platform used when no target override exists.
 * @param {string} hostArch - Build-host architecture used when no target override exists.
 * @returns {'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64' | 'linux-arm64'} Supported Desktop target name.
 */
export function resolveDesktopBuildTarget(
  env = process.env,
  hostPlatform = process.platform,
  hostArch = process.arch,
) {
  const platform = env.DSH_DESKTOP_TARGET_PLATFORM ?? env.npm_config_platform ?? hostPlatform
  const arch = env.DSH_DESKTOP_TARGET_ARCH ?? env.npm_config_arch ?? hostArch
  const os = platform === 'darwin' ? 'mac' : platform === 'win32' || platform === 'win' ? 'win' : platform
  const target = `${os}-${arch}`
  if (!SUPPORTED_TARGETS.has(target)) {
    throw new Error(`desktop build paths: unsupported target ${target}`)
  }
  return /** @type {'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64' | 'linux-arm64'} */ (target)
}

function assertSupportedTarget(target) {
  if (!Object.hasOwn(TARGETS, target)) {
    throw new Error(`desktop build paths: unsupported target ${String(target)}`)
  }
}

/**
 * Return the mutable preparation and artifact directories owned by one release target.
 * @param {'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64' | 'linux-arm64'} target - Supported Desktop target name.
 * @param {NodeJS.ProcessEnv} environment - Packaging environment with an optional absolute cache directory.
 * @returns {{ root: string, artifacts: string, unsignedArtifacts: string, unnotarizedArtifacts: string, runtime: string, packageSet: string, dsh: string, dshPnpm: string, electron: string, packedDsh: string, packedVendor: string, packedLandlock: string, downloads: string, pnpmStore: string }} Target paths plus shared download and package caches.
 */
export function desktopTargetBuildPaths(target, environment = process.env) {
  assertSupportedTarget(target)
  const cacheRoot = environment.DSH_DESKTOP_PACKAGE_CACHE_DIR ?? BUILD_ROOT
  if (!cacheRoot.trim() || !isAbsolute(cacheRoot) || cacheRoot.includes('\0')) {
    throw new Error('desktop package: DSH_DESKTOP_PACKAGE_CACHE_DIR must be a nonempty absolute directory')
  }
  const root = join(BUILD_ROOT, 'targets', target)
  const packed = join(root, 'packed')
  return {
    root,
    artifacts: join(root, 'artifacts'),
    unsignedArtifacts: join(root, 'unsigned-artifacts'),
    unnotarizedArtifacts: join(root, 'unnotarized-artifacts'),
    runtime: join(root, 'runtime'),
    packageSet: join(root, 'package-set'),
    dsh: join(root, 'dsh'),
    dshPnpm: join(root, 'dsh-pnpm'),
    electron: join(root, 'electron'),
    packedDsh: join(packed, 'dsh'),
    packedVendor: join(packed, 'vendor'),
    packedLandlock: join(packed, 'landlock'),
    downloads: join(cacheRoot, 'downloads'),
    pnpmStore: join(cacheRoot, 'pnpm-store'),
  }
}

/**
 * Return the platform and architecture of the payload one release target prepares.
 * FORK DIVERGENCE (upstream describes its three auto-update targets here and prepares Windows
 * as x64 only): the fork prepares Linux and Windows arm64 too, so both fields are read off the
 * target itself. The upstream form reported every target other than `mac-arm64` / `win-x64` as
 * macOS x64, which mislabels a Linux or Windows arm64 development payload.
 * @param {'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64' | 'linux-arm64'} target - Supported Desktop target name.
 * @returns {{ platform: 'darwin' | 'win32' | 'linux', arch: 'arm64' | 'x64' }} Platform and architecture of the prepared payload.
 */
export function desktopTargetPlatform(target) {
  assertSupportedTarget(target)
  return {
    platform: /** @type {'darwin' | 'win32' | 'linux'} */ (
      target.startsWith('mac-') ? 'darwin' : target.startsWith('win-') ? 'win32' : 'linux'),
    arch: /** @type {'arm64' | 'x64'} */ (target.endsWith('-arm64') ? 'arm64' : 'x64'),
  }
}

/**
 * Locate Electron in the extracted distribution used by preparation and runtime smoke tests.
 * @param {string} directory Extracted Electron directory.
 * @param {'darwin' | 'linux' | 'win32'} platform Target operating system.
 * @returns {string} Electron executable path.
 */
export function preparedElectronExecutable(directory, platform) {
  return join(directory, {
    darwin: 'Electron.app/Contents/MacOS/Electron',
    linux: 'electron',
    win32: 'electron.exe',
  }[platform])
}

/**
 * Locate the executable and resources installed by electron-builder's directory target.
 * @param {string} artifacts Target artifact output directory.
 * @param {import('./desktop-build-paths.mjs').DesktopBuildTarget} target Desktop build target.
 * @returns {{ executable: string, resources: string }} Paths used to smoke the assembled application.
 */
export function unpackedDesktopPaths(artifacts, target) {
  assertSupportedTarget(target)
  const directories = {
    'win-x64': 'win-unpacked', 'win-arm64': 'win-arm64-unpacked', 'linux-x64': 'linux-unpacked',
    'linux-arm64': 'linux-arm64-unpacked',
    'mac-x64': 'mac', 'mac-arm64': 'mac-arm64',
  }
  const directory = join(artifacts, directories[target])
  if (!target.startsWith('mac-')) {
    const windows = target.startsWith('win-')
    return { executable: join(directory, windows ? 'DeepSeek Harness.exe' : 'deepseek-harness'), resources: join(directory, 'resources') }
  }
  const root = join(directory, 'DeepSeek Harness.app', 'Contents')
  return { executable: join(root, 'MacOS', 'DeepSeek Harness'), resources: join(root, 'Resources') }
}

/**
 * Resolve the paths owned by the target selected in a packaging environment.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} hostPlatform - Build-host platform used when no target override exists.
 * @param {string} hostArch - Build-host architecture used when no target override exists.
 * @returns {ReturnType<typeof desktopTargetBuildPaths>} Selected target paths.
 */
export function resolveDesktopTargetBuildPaths(
  env = process.env,
  hostPlatform = process.platform,
  hostArch = process.arch,
) {
  return desktopTargetBuildPaths(resolveDesktopBuildTarget(env, hostPlatform, hostArch), env)
}

/**
 * Resolve the primary-runtime directory an unpackaged development launch uses.
 * FORK DIVERGENCE (upstream prepares Windows as x64 only, so its launcher cannot derive this
 * directory from the architecture of the process that launched it): the fork packages Windows
 * arm64 as well, so the directory follows the selected build target, and only the
 * DSH_DESKTOP_TARGET_PLATFORM / DSH_DESKTOP_TARGET_ARCH overrides move it away from the host.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} hostPlatform - Build-host platform used when no target override exists.
 * @param {string} hostArch - Build-host architecture used when no target override exists.
 * @returns {string} Primary-runtime directory prepared for the selected target.
 */
export function developmentRuntimeDirectory(
  env = process.env,
  hostPlatform = process.platform,
  hostArch = process.arch,
) {
  return join(resolveDesktopTargetBuildPaths(env, hostPlatform, hostArch).runtime, 'primary-runtime')
}

/**
 * Select the output directory and filename suffix for one packaging mode.
 * @param {{ artifacts: string, unsignedArtifacts: string, unnotarizedArtifacts: string }} paths Target artifact directories.
 * @param {{ unsigned: boolean, skipNotarization: boolean }} mode Validated packaging mode.
 * @returns {{ directory: string, suffix: string }} Matching artifact destination and filename marker.
 */
export function desktopArtifactOutput(paths, mode) {
  if (mode.unsigned) return { directory: paths.unsignedArtifacts, suffix: '-unsigned' }
  if (mode.skipNotarization) return { directory: paths.unnotarizedArtifacts, suffix: '-unnotarized' }
  return { directory: paths.artifacts, suffix: '' }
}
