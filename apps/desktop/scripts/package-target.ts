/** Build one release target with matching Electron and dsh architecture. */

import { spawn } from 'node:child_process'
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { dirname, join, relative, resolve } from 'node:path'
import { pnpmInvocation } from '../../../scripts/pnpm-invocation.ts'
import { packForkPlugins } from '../../../scripts/release/pack-fork-plugins.ts'
import {
  desktopBuildRecordFilename,
  resolveDesktopAutoUpdateConfig,
  type DesktopAutoUpdateTarget,
} from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import { desktopArtifactOutput, desktopTargetBuildPaths, type DesktopBuildTarget } from './desktop-build-paths.mjs'
import { packageMacOSArtifacts, type DesktopPrepackagedArtifact } from './package-macos.ts'
import { loadDesktopPackageEnvironment, localUnsignedPackageEnvironment, validateDesktopPackageEnvironment } from './desktop-package-environment.mjs'
import { createPackagingRun, recordPackagingEvent } from './packaging-run.mjs'
import { withWindowsSigningStage } from './windows-signing-stage.mjs'
import { prepareWindowsSignatureCacheDirectory, resolveWindowsSignatureCacheDirectory } from './windows-signature-cache-directory.mjs'
import { withMacOSSigningKeychain } from './macos-signing-keychain.mjs'
import { macOSDownloadEnvironment, resolveMacOSPackageSettings } from './macos-package-settings.mjs'
import { resolveWindowsPackageSettings } from './windows-package-settings.mjs'
import { packagingErrorDetails, packagingStep } from './packaging-step.mjs'
import { notarizeMacOS } from './notarize-macos.mjs'
import { resolveDesktopAppId, resolveDesktopInsecureTls, resolveMacOSNotarizationEnvironment, INSECURE_TLS_ENV } from './desktop-release-environment.mjs'
import { DESKTOP_BUILD_VERSION_ENV, resolveDesktopBuildVersion, validateDesktopBuildVersion } from './desktop-build-version.mjs'
import { suggestDesktopBuildVersion } from './desktop-build-version-discovery.ts'
import { desktopBuildCommitEnvironment, readDesktopBuildCommit, resolveDesktopBuildCommit } from './desktop-build-commit.mjs'
import { requireDesktopToolchain } from './desktop-toolchain-preflight.ts'
import { nativeBuildEnvironment } from './native-package-builds.mjs'
import { withMacOSNotarizationProxy } from './macos-notarization-proxy.ts'
import { resolveMacOSBundleDirectory } from './desktop-application-identity.mjs'
import { resolveBrand } from './brand-manifest.mjs'
import {
  oemHostingEnabled,
  prepareOemBuildContext,
  resolveOemPackagingSelection,
} from './oem-packaging-context.mjs'

const APP_ROOT = resolve(import.meta.dirname, '..')
const REPOSITORY_ROOT = resolve(APP_ROOT, '..', '..')

const WINDOWS_SIGNING_ENV_PREFIX = 'DSH_DESKTOP_WINDOWS_'
const WINDOWS_SIGNING_ENV_NAMES = [
  'DSH_DESKTOP_WINDOWS_CER_FILE',
  'DSH_DESKTOP_WINDOWS_KEY_CONTAINER',
  'DSH_DESKTOP_WINDOWS_SIGNTOOL',
  'DSH_DESKTOP_WINDOWS_TOKEN_PIN',
  'DSH_DESKTOP_WINDOWS_SIGNATURE_CACHE_DIR',
  'DSH_DESKTOP_WINDOWS_SIGNATURE_CACHE_CONCURRENCY',
] as const
const DESKTOP_UPLOAD_CREDENTIAL_ENV_NAMES = new Set([
  'DOWNLOAD_TEST_COS_SECRET_ID',
  'DOWNLOAD_TEST_COS_SECRET_KEY',
  'DOWNLOAD_PROD_COS_SECRET_ID',
  'DOWNLOAD_PROD_COS_SECRET_KEY',
])

/** `--build-version` value that numbers a build after the ones already taken. */
const AUTOMATIC_BUILD_VERSION = 'auto'

/** Fixed platform and architecture identifiers exposed by package scripts. */
export type DesktopPackageTargetName =
  | 'mac-arm64' | 'mac-x64' | 'win-x64' | 'win-arm64' | 'linux-x64' | 'linux-arm64'

/** One supported release target and its electron-builder selectors. */
export interface DesktopPackageTarget {
  readonly name: DesktopPackageTargetName
  readonly platform: 'darwin' | 'win32' | 'linux'
  readonly arch: 'arm64' | 'x64'
  readonly builderPlatform: '--mac' | '--win' | '--linux'
  readonly builderArch: '--arm64' | '--x64'
}

const TARGETS: Record<DesktopBuildTarget, DesktopPackageTarget> = {
  'mac-arm64': {
    name: 'mac-arm64',
    platform: 'darwin',
    arch: 'arm64',
    builderPlatform: '--mac',
    builderArch: '--arm64',
  },
  'mac-x64': {
    name: 'mac-x64',
    platform: 'darwin',
    arch: 'x64',
    builderPlatform: '--mac',
    builderArch: '--x64',
  },
  'win-arm64': {
    name: 'win-arm64',
    platform: 'win32',
    arch: 'arm64',
    builderPlatform: '--win',
    builderArch: '--arm64',
  },
  'win-x64': {
    name: 'win-x64',
    platform: 'win32',
    arch: 'x64',
    builderPlatform: '--win',
    builderArch: '--x64',
  },
  // FORK DIVERGENCE: both Linux architectures complete the six-target asset
  // set scripts/release/assemble-github-release.ts validates.
  'linux-x64': {
    name: 'linux-x64',
    platform: 'linux',
    arch: 'x64',
    builderPlatform: '--linux',
    builderArch: '--x64',
  },
  'linux-arm64': {
    name: 'linux-arm64',
    platform: 'linux',
    arch: 'arm64',
    builderPlatform: '--linux',
    builderArch: '--arm64',
  },
}

/**
 * Remove Windows signing configuration from package preparation subprocesses.
 * @param environment - Packaging command environment.
 * @returns A copy without Windows signing fields.
 */
export function withoutWindowsSigningEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment)
    .filter(([name]) => !name.startsWith(WINDOWS_SIGNING_ENV_PREFIX)))
}

/**
 * Select signing mode and strip unsigned-build credentials for packaging subprocesses.
 * @param environment - Target packaging environment.
 * @param unsigned - Whether to create a local artifact without release signing or notarization.
 * @returns Packaging environment without certificate inputs for unsigned builds.
 */
function compactWindowsPathEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (process.platform !== 'win32') return environment
  const pathEntries = Object.entries(environment)
    .filter(([name]) => name.toUpperCase() === 'PATH')
    .flatMap(([, value]) => (value ?? '').split(';'))
    .filter(entry => entry !== '' && existsSync(entry))
  const seen = new Set<string>()
  const compacted: string[] = []
  for (const entry of [dirname(process.execPath), ...pathEntries]) {
    const key = entry.replaceAll('/', '\\').replace(/\\+$/u, '').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    compacted.push(entry)
  }
  return {
    ...Object.fromEntries(Object.entries(environment).filter(([name]) => name.toUpperCase() !== 'PATH')),
    Path: compacted.join(';'),
  }
}

export function desktopElectronBuilderEnvironment(environment: NodeJS.ProcessEnv, unsigned: boolean): NodeJS.ProcessEnv {
  const selected: NodeJS.ProcessEnv = { ...environment, DSH_DESKTOP_UNSIGNED: unsigned ? '1' : '0' }
  // The bundled NSIS decoder cannot extract 7-Zip's automatic ARM64-filtered entries.
  if (environment.DSH_DESKTOP_TARGET_PLATFORM === 'win32') selected.ELECTRON_BUILDER_7Z_FILTER = 'BCJ'
  if (!unsigned) return selected
  return {
    ...Object.fromEntries(Object.entries(withoutWindowsSigningEnvironment(selected))
      .filter(([name]) => !/^(?:(?:WIN_)?CSC_|APPLE_|DSH_DESKTOP_MACOS_(?:SIGNING_|TEAM_ID$))/iu.test(name))),
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    DSH_DESKTOP_UNSIGNED: '1',
  }
}

/**
 * Remove upload-only COS credentials from every packaging subprocess.
 * @param environment - Packaging command environment.
 * @returns A copy without Desktop upload credentials.
 */
export function withoutDesktopUploadCredentials(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment)
    .filter(([name]) => !DESKTOP_UPLOAD_CREDENTIAL_ENV_NAMES.has(name)))
}

function isTargetName(value: string): value is DesktopBuildTarget {
  return Object.hasOwn(TARGETS, value)
}

function packageVersion(path: string, label: string): string {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown }
  if (typeof manifest.version !== 'string' || manifest.version === '') {
    throw new Error(`desktop package: ${label} has no version`)
  }
  return manifest.version
}

/**
 * The target name the COS update deployment defines a directory for.
 *
 * FORK DIVERGENCE: the fork packages six targets, but only the three
 * `desktop-auto-update-environment` names have an update deployment. The GitHub
 * Release lane runs `--unsigned` and never writes a release record, so narrowing
 * here — where the record is actually used — is what keeps the other three from
 * needing COS coordinates they do not have.
 * @param target - Supported release target.
 * @returns The matching auto-update target.
 */
function desktopAutoUpdateTargetName(target: DesktopPackageTarget): DesktopAutoUpdateTarget {
  if (target.name !== 'mac-arm64' && target.name !== 'mac-x64' && target.name !== 'win-x64') {
    throw new Error(`desktop package: ${target.name} has no auto-update deployment`)
  }
  return target.name
}

function writeReleaseRecord(
  target: DesktopPackageTarget,
  environment: NodeJS.ProcessEnv,
  artifactsRoot: string,
): void {
  const desktopVersion = packageVersion(join(APP_ROOT, 'package.json'), 'desktop package')
  const dshVersion = packageVersion(join(REPOSITORY_ROOT, 'package.json'), 'dsh package')
  if (desktopVersion !== dshVersion) {
    throw new Error(`desktop package: desktop version ${desktopVersion} does not match dsh version ${dshVersion}`)
  }
  const buildVersion = resolveDesktopBuildVersion(environment, dshVersion)
  const packaged = resolveDesktopBuildCommit(environment)
  const update = resolveDesktopAutoUpdateConfig(environment, target.platform, target.arch)
  const recordPath = join(artifactsRoot, desktopBuildRecordFilename(desktopAutoUpdateTargetName(target)))
  const temporaryPath = `${recordPath}.tmp`
  writeFileSync(temporaryPath, `${JSON.stringify({
    schemaVersion: 1,
    target: target.name,
    version: buildVersion,
    environment: update.environment,
    channel: update.channel,
    publicUrl: update.publicUrl,
    // Production publication verifies that the package came from a clean commit.
    ...packaged === undefined ? {} : { commit: packaged.commit, dirty: packaged.dirty },
  }, null, 2)}\n`)
  renameSync(temporaryPath, recordPath)
}

/**
 * Resolve a named release target and reject hosts that cannot execute its packaged runtime.
 * @param name - One of the fixed Desktop release target names.
 * @param hostPlatform - Build-host Node.js platform.
 * @param hostArch - Build-host Node.js architecture.
 * @returns The target selectors shared by runtime preparation and electron-builder.
 */
export function resolveDesktopPackageTarget(
  name: string,
  hostPlatform: NodeJS.Platform = process.platform,
  hostArch: string = process.arch,
): DesktopPackageTarget {
  if (!isTargetName(name)) {
    throw new Error(`desktop package: unsupported target ${JSON.stringify(name)}; expected ${Object.keys(TARGETS).join(', ')}`)
  }
  const target = TARGETS[name]
  if (target.platform === 'win32' && hostPlatform !== 'win32') {
    throw new Error(`desktop package: ${name} requires a Windows build host`)
  }
  if (target.platform === 'linux' && hostPlatform !== 'linux') {
    throw new Error(`desktop package: ${name} requires a Linux build host`)
  }
  if (target.platform === 'win32' && hostPlatform !== 'win32') {
    throw new Error(`desktop package: ${name} requires a Windows build host`)
  }
  if (target.platform === 'darwin' && hostPlatform !== 'darwin') {
    throw new Error(`desktop package: ${name} requires a macOS build host`)
  }
  if (name === 'mac-arm64' && hostArch !== 'arm64') {
    throw new Error('desktop package: mac-arm64 requires an Apple Silicon build host')
  }
  if (name === 'mac-x64' && hostArch !== 'arm64' && hostArch !== 'x64') {
    throw new Error('desktop package: mac-x64 requires an Intel Mac or Apple Silicon with Rosetta')
  }
  // The packaged runtime carries native modules installed for the build host —
  // Electron, pnpm and the Node-API addons — so a Windows or Linux target needs
  // a host of its own architecture. Only the Intel macOS target may pair an x64
  // payload with an Apple Silicon host, through Rosetta.
  if (target.platform !== 'darwin' && target.arch !== hostArch) {
    throw new Error(`desktop package: ${name} requires an ${target.arch} build host, found ${hostPlatform}-${hostArch}`)
  }
  return target
}

interface DesktopPackageInvocation {
  readonly target: DesktopPackageTarget
  readonly directory: boolean
  readonly prepareOnly: boolean
  readonly unsigned: boolean
  readonly skipNotarization: boolean
  readonly check: boolean
  /** Explicit OEM domain selection for an OEM-hosting repository. */
  readonly oemDomain: string | undefined
  /** Build identifier to publish under, when this build does not publish the product version. */
  readonly requestedBuildVersion: string | undefined
}

function hostTargetName(platform: NodeJS.Platform, arch: string): DesktopBuildTarget {
  const name = `${platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : platform}-${arch}`
  if (!isTargetName(name)) throw new Error(`desktop package: unsupported build host ${platform}-${arch}`)
  return name
}

/**
 * Parse the fixed-target packaging command line.
 * @param argv - Arguments after the script entry point.
 * @param hostPlatform - Build-host Node.js platform.
 * @param hostArch - Build-host Node.js architecture.
 * @returns The validated target and whether to emit an unpacked directory.
 */
export function parseDesktopPackageInvocation(
  argv: readonly string[],
  hostPlatform: NodeJS.Platform = process.platform,
  hostArch: string = process.arch,
): DesktopPackageInvocation {
  const { values, positionals } = parseArgs({
    // `pnpm run <script> -- --build-version x` forwards the separator itself, and the script's own
    // preset arguments come first, so it can land anywhere; parseArgs would read the rest as targets.
    args: argv.filter(argument => argument !== '--'),
    allowPositionals: true,
    options: {
      dir: { type: 'boolean', default: false },
      'prepare-only': { type: 'boolean', default: false },
      unsigned: { type: 'boolean', default: false },
      'skip-notarization': { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      'oem-domain': { type: 'string' },
      'build-version': { type: 'string' },
    },
  })
  if (positionals.length > 1) throw new Error('desktop package: expected at most one target')
  const name = positionals[0] ?? hostTargetName(hostPlatform, hostArch)
  // FORK DIVERGENCE: the fork's GitHub-release packaging runs without signing or
  // COS credentials on any target, so `--unsigned` is a per-target packaging mode
  // rather than a Windows-only escape hatch.
  if (values.unsigned && values['prepare-only']) throw new Error('desktop package: --unsigned cannot use --prepare-only')
  if (values['skip-notarization'] && (!name.startsWith('mac-') || values.unsigned || values['prepare-only'])) {
    throw new Error('desktop package: --skip-notarization requires a signed macOS build, without --prepare-only')
  }
  const requestedBuildVersion = values['build-version']?.trim()
  if (values['build-version'] !== undefined && (requestedBuildVersion === undefined || requestedBuildVersion === '')) {
    throw new Error('desktop package: --build-version requires a value')
  }
  const oemDomain = values['oem-domain']?.trim()
  if (values['oem-domain'] !== undefined && (oemDomain === undefined || oemDomain === '')) {
    throw new Error('desktop package: --oem-domain requires a value')
  }
  return {
    target: resolveDesktopPackageTarget(name, hostPlatform, hostArch),
    directory: values.dir,
    prepareOnly: values['prepare-only'],
    unsigned: values.unsigned,
    skipNotarization: values['skip-notarization'],
    check: values.check,
    oemDomain,
    requestedBuildVersion,
  }
}

/**
 * Build the electron-builder command arguments for one validated target.
 * @param target - Supported release target.
 * @param directory - Whether to stop at an unpacked application directory.
 * @param artifact - Optional single artifact built from an existing signed application.
 * @returns Arguments that keep publishing under the separate validated upload command.
 */
export function desktopElectronBuilderArguments(
  target: DesktopPackageTarget,
  directory: boolean,
  artifact?: DesktopPrepackagedArtifact,
): readonly string[] {
  return [
    'exec',
    'electron-builder',
    '--config',
    'electron-builder.config.mjs',
    target.builderPlatform,
    ...(artifact === undefined ? [] : [artifact.format]),
    target.builderArch,
    '--publish',
    'never',
    ...(directory ? ['--dir'] : []),
    ...(artifact === undefined ? [] : [
      ...(target.platform === 'darwin' ? ['--config.mac.notarize=false'] : []),
      '--prepackaged', artifact.appPath,
      '--config.directories.output', artifact.output,
    ]),
  ]
}

function runPnpm(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = APP_ROOT,
  run?: ReturnType<typeof createPackagingRun>,
): Promise<void> {
  if (env.npm_execpath === undefined || env.npm_execpath === '') {
    throw new Error('desktop package: invoke this script through a pnpm package command')
  }
  // FORK DIVERGENCE (upstream always runs `npm_execpath` through Node): the standalone
  // pnpm distribution reports `npm_execpath` as its native binary, which Node rejects with
  // ERR_UNKNOWN_FILE_EXTENSION, so resolve the invocation the shared way instead — for the
  // supervised Windows lane just as for the direct spawn below.
  const invocation = pnpmInvocation(args, env)
  if (run !== undefined) return run.run(args.join(' '), invocation.command, invocation.args, { cwd, env })
  return new Promise((resolvePromise, reject) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd,
      env,
      stdio: 'inherit',
    })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`desktop package: pnpm ${args.join(' ')} exited with ${String(code ?? signal)}`))
    })
  })
}

/**
 * Resolve the version one run publishes from what its command line asked for.
 * @param invocation - Validated packaging request.
 * @param productVersion - Version the manifests declare.
 * @param environment - Release settings, which name the bucket automatic numbering reads.
 * @returns The product version, the requested version, or the next free index for today.
 */
async function resolveRequestedBuildVersion(
  invocation: DesktopPackageInvocation,
  productVersion: string,
  environment: NodeJS.ProcessEnv,
): Promise<string> {
  const requested = invocation.requestedBuildVersion
  if (requested === undefined) return productVersion
  if (requested !== AUTOMATIC_BUILD_VERSION) return validateDesktopBuildVersion(requested, productVersion)
  if (invocation.target.name === 'linux-x64') throw new Error('desktop package: Linux local builds require an explicit build version for version overrides')
  const paths = desktopTargetBuildPaths(invocation.target.name, environment)
  return suggestDesktopBuildVersion({
    productVersion, target: invocation.target.name,
    // Machine presets own packaging, not upload credentials; local auto numbering uses existing artifacts.
    environment: environment.DSH_PACKAGING_PRESET === undefined ? environment : {},
    // Unsigned builds land beside the signed output, so numbering has to read the directory this run writes.
    artifactsRoot: desktopArtifactOutput(paths, invocation).directory,
  })
}

/**
 * Select the environment a packaging target runs with: the platform dotenv for
 * the configured lanes, upstream's credential-free local defaults for an
 * unsigned macOS run, and the ambient environment for the fork's extra targets.
 *
 * FORK DIVERGENCE: the fork packages win-arm64 and both Linux targets, which
 * the mac/win desktop-package-environment preflight does not cover; those
 * targets run the packaging lane without the environment preflight. An
 * unsigned macOS run keeps upstream's credential-free local defaults, with the
 * fork's own application identity re-applied (AGENTS.md, "Desktop application
 * identity"): upstream's `localUnsignedPackageEnvironment` (named
 * `localMacOSPackageEnvironment` before 0.3.0-alpha.1) drops the ambient
 * identifier and injects its own, which would package this shell under the
 * installed upstream application's name. Only that one lane re-applies the
 * ambient identifier — the dotenv lanes own theirs
 * (`loadDesktopPackageEnvironment` excludes stale ambient release settings by
 * contract), so re-applying there discards the file's value and makes a local
 * Windows run require an exported identifier it never reads.
 * @param target - Packaging target whose platform selects the configuration lane.
 * @param invocation - Parsed invocation carrying the unsigned and prepare-only modes.
 * @param environment - Ambient environment; retained for build tools and networking.
 * @param appRoot - Desktop application directory the platform dotenv resolves against.
 * @returns The selected packaging environment, or undefined when the target runs on the ambient environment.
 */
export function selectDesktopPackagingEnvironment(
  target: { readonly platform: DesktopPackageTarget['platform'] },
  invocation: { readonly unsigned: boolean; readonly prepareOnly: boolean },
  environment: NodeJS.ProcessEnv,
  appRoot: string = APP_ROOT,
): NodeJS.ProcessEnv | undefined {
  if (target.platform !== 'darwin' && target.platform !== 'win32') return undefined
  const configurationFreeMacOS = target.platform === 'darwin' && invocation.unsigned
  return {
    ...(configurationFreeMacOS
      ? localUnsignedPackageEnvironment(environment)
      : loadDesktopPackageEnvironment(target.platform, environment, appRoot, {
        unsigned: invocation.unsigned, prepareOnly: invocation.prepareOnly,
      })),
    ...(configurationFreeMacOS ? { DSH_DESKTOP_APP_ID: resolveDesktopAppId(environment) } : {}),
  }
}

async function main(): Promise<void> {
  const invocation = parseDesktopPackageInvocation(process.argv.slice(2))
  const { target } = invocation
  const requestedOemDomain = invocation.oemDomain ?? process.env.SDKWORK_OEM_DOMAIN?.trim()
  let oemSelection: ReturnType<typeof resolveOemPackagingSelection> | undefined
  if (oemHostingEnabled(REPOSITORY_ROOT)) {
    oemSelection = resolveOemPackagingSelection({
      root: REPOSITORY_ROOT,
      env: process.env,
      domain: requestedOemDomain ?? '',
    })
  } else if (requestedOemDomain !== undefined && requestedOemDomain !== '') {
    throw new Error('desktop package: --oem-domain requires etc/oem/oem.catalog.json; this repository hosts no OEM bindings')
  }
  if (invocation.skipNotarization) {
    process.stdout.write('desktop package: skipping notarization and stapling; internal debugging only, not qualified for distribution or update publishing\n')
  }
  const configured = selectDesktopPackagingEnvironment(target, invocation, process.env)
  const environment: Record<string, string | undefined> = configured ?? { ...process.env }
  if (oemSelection !== undefined) {
    environment.SDKWORK_OEM_DOMAIN = oemSelection.domain
    environment.DSH_BRAND = oemSelection.brandKey
    const desktopSurfaceAnchor = oemSelection.anchors.SDKWORK_DEPLOY_APPLICATION_ID_SDKWORK_BIRDCODER2_DESKTOP
    for (const [name, value] of Object.entries(oemSelection.anchors)) environment[name] = value
    if (desktopSurfaceAnchor !== undefined) environment.SDKWORK_DEPLOY_APPLICATION_ID = desktopSurfaceAnchor
    process.stdout.write(
      `desktop package: OEM domain ${oemSelection.domain} selects binding ${oemSelection.key} and brand ${oemSelection.brandKey} `
      + `(${oemSelection.brandManifest})\n`,
    )
  }
  // FORK DIVERGENCE: a deployment whose HTTPS hosts serve self-signed
  // certificates opts into the same trust the installed application uses.
  // Child processes receive the variable through their own environment below;
  // this process-level value covers the version discovery and bucket requests
  // the packaging script makes itself.
  if (resolveDesktopInsecureTls(environment)) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
    process.stdout.write('desktop package: accepting unverifiable HTTPS certificates for packaging downloads '
      + `(${INSECURE_TLS_ENV}=1); the packaged application will accept them too\n`)
  }
  const productVersion = packageVersion(join(APP_ROOT, 'package.json'), 'desktop package')
  // Release settings come from the selected configuration files, so the version this run publishes is an
  // argument; the environment variable below only carries it to the child processes that build.
  const buildVersion = await resolveRequestedBuildVersion(invocation, productVersion, environment)
  environment[DESKTOP_BUILD_VERSION_ENV] = buildVersion
  const toolchainEnv = { ...environment, DSH_DESKTOP_TARGET_ARCH: target.arch }
  if (invocation.check) {
    if (configured !== undefined) {
      validateDesktopPackageEnvironment(configured, target as { platform: 'darwin' | 'win32'; arch: string }, invocation)
      await requireDesktopToolchain(target.platform as 'darwin' | 'win32', toolchainEnv, { installerToolchain: invocation.directory !== true })
    }
    process.stdout.write(`desktop package: ${target.name} would publish ${buildVersion}; local configuration and toolchain valid, signing and notarization were not attempted\n`)
    return
  }
  process.stdout.write(`desktop package: ${target.name} builds ${buildVersion}${buildVersion === productVersion ? '' : ` for product version ${productVersion}`}\n`)
  const packaged = readDesktopBuildCommit(REPOSITORY_ROOT)
  Object.assign(environment, desktopBuildCommitEnvironment(packaged))
  const secrets = Object.entries(environment).filter(([name]) => /KEY|SECRET|TOKEN|PASSWORD|APPLE_ID/iu.test(name)).map(([, value]) => value ?? '')
  const run = createPackagingRun(join(APP_ROOT, '.desktop-build', 'packaging-runs'), {
    target: target.name, unsigned: invocation.unsigned, skipNotarization: invocation.skipNotarization,
    directory: invocation.directory, prepareOnly: invocation.prepareOnly,
    version: buildVersion, productVersion, node: process.version,
    commit: packaged.commit,
    dirty: packaged.dirty,
    insecureTls: resolveDesktopInsecureTls(environment),
  }, { parallel: true, secrets })
  console.log(`DESKTOP_PACKAGING_RECORD ${run.directory}`)
  const previousDirectory = process.env.DSH_DESKTOP_PACKAGING_RUN_DIR
  process.env.DSH_DESKTOP_PACKAGING_RUN_DIR = run.directory
  let success = false
  try {
    if (oemSelection !== undefined) {
      await packagingStep(run.directory, 'oem-build-context', async () => {
        prepareOemBuildContext({ root: REPOSITORY_ROOT, domain: oemSelection.domain })
      }, secrets)
    }
    if (configured !== undefined) {
      await packagingStep(run.directory, 'configuration', async () => { validateDesktopPackageEnvironment(configured, target as { platform: 'darwin' | 'win32'; arch: string }, invocation) }, secrets)
      await packagingStep(run.directory, 'toolchain', () => requireDesktopToolchain(target.platform as 'darwin' | 'win32', toolchainEnv, { installerToolchain: invocation.directory !== true }), secrets)
    }
    if (target.platform === 'darwin') {
      const settings = resolveMacOSPackageSettings(environment)
      recordPackagingEvent(run.directory, { type: 'macos-settings', packConcurrency: settings.packConcurrency, zipCompressionLevel: settings.zipCompressionLevel,
        downloadProxyConfigured: settings.downloadProxy !== undefined,
        notarizationProxyConfigured: settings.notarizationProxy !== undefined })
      // FORK DIVERGENCE: an unsigned macOS run materializes no signing identity,
      // so the CSC-credentialed keychain lane only wraps signed runs.
      await packagingStep(run.directory, 'macos-package', () => invocation.unsigned
        ? packageTarget(invocation, environment, run)
        : withMacOSSigningKeychain(environment, signingEnvironment => packageTarget(invocation, signingEnvironment, run)), secrets)
    } else {
      await packagingStep(run.directory, target.platform === 'linux' ? 'linux-package' : 'windows-package', () => packageTarget(invocation, environment, run), secrets)
    }
    success = true
  } catch (error) {
    process.stderr.write(`${packagingErrorDetails(error, secrets)}\n`)
    process.stderr.write(`desktop package: failed; see ${run.directory}/events.jsonl\n`)
    process.exitCode = 1
  } finally {
    if (previousDirectory === undefined) delete process.env.DSH_DESKTOP_PACKAGING_RUN_DIR
    else process.env.DSH_DESKTOP_PACKAGING_RUN_DIR = previousDirectory
    run.finish(success)
  }
  if (success && target.platform === 'darwin' && !invocation.directory && !invocation.prepareOnly) {
    const paths = desktopTargetBuildPaths(target.name, environment)
    // FORK DIVERGENCE: the artifact spelling is the fork's `BirdCoder-<version>-<os>-<arch>`
    // contract (`scripts/release/assemble-github-release.ts` asserts it), and the
    // fork appends no `-unsigned` marker — unsigned and signed runs stay apart by
    // their output directory alone. The directory follows the selected mode, so
    // `--skip-notarization` reads its own.
    const output = desktopArtifactOutput(paths, invocation)
    const brand = resolveBrand(environment)
    console.log(`DMG: ${join(output.directory, `${brand.desktop.artifactPrefix}-${buildVersion}-mac-${target.arch}.dmg`)}`)
  }
}

/**
 * FORK DIVERGENCE: normalize a git-linked plugin's executable shebangs to LF
 * before packing.
 *
 * A Windows checkout of a submodule inherits the machine's `core.autocrlf`,
 * because the submodule carries no `.gitattributes` of its own and the parent's
 * rules do not reach inside it. The shebang then arrives as CRLF and `pnpm pack`
 * refuses the plugin with `ERR_PNPM_BIN_CRLF`. The packed artifact is what a Unix
 * install executes, so the shebang is normalized to the form that runs there.
 *
 * The executable set is the plugin's `bin/*` files plus every path the
 * manifest's `bin` field names (string or map form): a plugin that declares its
 * entry outside `bin/` (a `scripts/*.mjs` probe, say) otherwise keeps a CRLF
 * shebang through packing, and the Windows lanes failed on exactly that file.
 * @param directory - absolute plugin directory about to be packed.
 */
function normalizePackedPluginShebangs(directory: string): void {
  const executables = new Set(globSync('bin/*', { cwd: directory }))
  const manifestPath = join(directory, 'package.json')
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { bin?: string | Record<string, string> }
    const declared = typeof manifest.bin === 'string' ? [manifest.bin] : Object.values(manifest.bin ?? {})
    for (const relative of declared) executables.add(relative)
  }
  for (const entry of executables) {
    const path = join(directory, entry)
    if (!existsSync(path)) continue
    const source = readFileSync(path, 'utf8')
    const normalized = source.replace(/\r\n/g, '\n')
    if (normalized !== source) writeFileSync(path, normalized)
  }
}

/**
 * Prepare one release only after its signing preflight, without publishing from the builder.
 * @param invocation Validated host, target and packaging mode.
 * @param environment File-owned release configuration.
 * @param run Persistent stage supervisor; required for signed Windows packaging and enabled for all release commands.
 * @returns Resolves after preparation or complete packaging; any failed stage prevents a release record.
 */
export async function packageTarget(
  invocation: DesktopPackageInvocation,
  environment: NodeJS.ProcessEnv,
  run: ReturnType<typeof createPackagingRun> | undefined,
): Promise<void> {
  const { target } = invocation
  const execute = (args: readonly string[], env: NodeJS.ProcessEnv, cwd: string = APP_ROOT) => runPnpm(args, env, cwd, run)
  const journal = target.platform === 'darwin' ? process.env.DSH_DESKTOP_PACKAGING_RUN_DIR : undefined
  const proxyEvent = (status: string) => { if (journal) recordPackagingEvent(journal, { type: 'notarization-proxy', status }) }
  const mac = target.platform === 'darwin' ? resolveMacOSPackageSettings(environment) : undefined
  const packConcurrency = target.platform === 'win32' ? resolveWindowsPackageSettings(environment).packConcurrency : mac?.packConcurrency
  const packArguments = packConcurrency === undefined ? [] : ['--concurrency', String(packConcurrency)]
  const buildPaths = desktopTargetBuildPaths(target.name, environment)
  // The release record belongs to the signed COS lane, so only that lane names
  // one: a fork `--unsigned` target has no record to clear and no coordinates.
  if (!invocation.prepareOnly && !invocation.unsigned && !invocation.skipNotarization) {
    const releaseRecordPath = join(buildPaths.artifacts,
      desktopBuildRecordFilename(desktopAutoUpdateTargetName(target)))
    rmSync(releaseRecordPath, { force: true })
    rmSync(`${releaseRecordPath}.tmp`, { force: true })
  }
  const artifactsRoot = desktopArtifactOutput(buildPaths, invocation).directory
  const packagingEnvironment = compactWindowsPathEnvironment(environment)
  const buildEnv = {
    ...withoutWindowsSigningEnvironment(withoutDesktopUploadCredentials(
      desktopElectronBuilderEnvironment(packagingEnvironment, invocation.unsigned))),
    // FORK DIVERGENCE: the packaging subprocesses — pnpm for the runtime install,
    // electron-builder for the Electron distribution and its assets — inherit the
    // same trust decision as the application the run ships.
    ...(resolveDesktopInsecureTls(environment) ? { NODE_TLS_REJECT_UNAUTHORIZED: '0' } : {}),
  }
  const targetEnv: NodeJS.ProcessEnv = {
    ...buildEnv,
    // FORK DIVERGENCE: the lane reaches every preparation subprocess, not just
    // electron-builder. An unsigned macOS run materializes its runtime without a
    // release identity, so `prepare:dsh` must see the mode to skip runtime signing.
    DSH_DESKTOP_UNSIGNED: invocation.unsigned ? '1' : '0',
    DSH_DESKTOP_MACOS_SKIP_NOTARIZATION: invocation.skipNotarization ? '1' : '0',
    DSH_DESKTOP_TARGET_PLATFORM: target.platform,
    DSH_DESKTOP_TARGET_ARCH: target.arch,
  }
  const downloadEnv = macOSDownloadEnvironment(targetEnv, mac?.downloadProxy)
  const electronBuilderEnv = desktopElectronBuilderEnvironment(downloadEnv, invocation.unsigned)
  if (target.platform === 'win32') {
    electronBuilderEnv.ELECTRON_BUILDER_COMPRESSION_LEVEL = String(resolveWindowsPackageSettings(environment).compressionLevel)
  }
  for (const name of WINDOWS_SIGNING_ENV_NAMES) {
    if (!invocation.unsigned && environment[name] !== undefined) electronBuilderEnv[name] = environment[name]
  }
  const signPrimaryRuntime = target.platform === 'win32' && !invocation.unsigned && !invocation.prepareOnly
  const signedStage = async (stage: string, operation: () => Promise<void>): Promise<void> => {
    if (!signPrimaryRuntime) return operation()
    if (run === undefined) throw new Error('desktop package: signed Windows packaging requires a supervised run')
    const controller = new AbortController()
    const interrupted = (): void => controller.abort()
    const detach = (): void => {
      process.removeListener('SIGINT', interrupted)
      process.removeListener('SIGTERM', interrupted)
    }
    process.once('SIGINT', interrupted)
    process.once('SIGTERM', interrupted)
    try {
      const options = { stage, signal: controller.signal, record: (event: object): void => recordPackagingEvent(run.directory, event) }
      await withWindowsSigningStage(options, async () => {
        detach()
        await operation()
      })
    } finally { detach() }
  }
  if (signPrimaryRuntime) {
    if (run === undefined) throw new Error('desktop package: signed Windows packaging requires a supervised run')
    await signedStage('preflight', async () => {
      await prepareWindowsSignatureCacheDirectory(resolveWindowsSignatureCacheDirectory(environment))
      await run.run('preflight:windows-signing', process.execPath,
        ['--import', 'tsx/esm', join(APP_ROOT, 'scripts/windows-signing-preflight.ts')],
        { cwd: APP_ROOT, env: electronBuilderEnv, timeoutMs: 60_000 })
    })
  }
  // Desktop consumes target-specific helpers, not the build host's source helper.
  await execute(invocation.unsigned ? ['run', 'build', '--profile', 'local'] : ['run', 'build:official'],
    { ...buildEnv, DSH_SKIP_CUA_HELPER_BUILD: '1' }, REPOSITORY_ROOT)
  // A failed preparation records itself so the sibling lane stops before its
  // next stage instead of racing the one that already refused.
  if (target.platform === 'darwin' || target.platform === 'win32') await execute(['run', 'build:native', '--arch', target.arch], buildEnv)
  let preparationFailure: { error: unknown } | undefined
  const executePreparation = async (args: readonly string[], env: NodeJS.ProcessEnv, cwd?: string): Promise<void> => {
    if (preparationFailure !== undefined) throw preparationFailure.error
    try { await execute(args, env, cwd) }
    catch (error) { preparationFailure ??= { error }; throw error }
  }
  if (target.platform === 'win32') {
    const clearHelperOutput = (output: string, executable: string): void => {
      try {
        rmSync(output, { recursive: true, force: true })
      } catch (cause) {
        throw new Error(`desktop package: cannot clear ${output}; stop any running ${executable} and retry`, { cause })
      }
    }
    await packagingStep(run?.directory, 'windows:cua-helper', async () => {
      const provider = 'packages/computer-use/cua-windows'
      // The package ships every helper under this directory, so a helper left for another CPU goes too.
      clearHelperOutput(join(REPOSITORY_ROOT, provider, 'native/bin'), 'dsh-cua-windows.exe')
      const script = `build:native:${target.arch}`
      await executePreparation(['--dir', provider, 'run', script], buildEnv, REPOSITORY_ROOT)
    })
    await packagingStep(run?.directory, 'windows:app-cast-helper', async () => {
      const provider = 'packages/computer-use/app-cast'
      clearHelperOutput(join(REPOSITORY_ROOT, provider, 'native/bin'), 'dsh-app-cast-helper.exe')
      await executePreparation(['--dir', provider, 'run', 'build:native', '--arch', target.arch,
        '--output-directory', `../cua-windows/native/bin/win-${target.arch}`],
      nativeBuildEnvironment(target.arch, buildEnv), REPOSITORY_ROOT)
    })
  }
  const pack = async (): Promise<void> => {
    await executePreparation([
      ...(invocation.unsigned
        ? ['exec', 'tsx', 'apps/desktop/scripts/pack-local-packages.ts']
        : ['run', 'release:pack', '--family', 'dsh']),
      '--out', buildPaths.packedDsh, ...packArguments,
    ], buildEnv, REPOSITORY_ROOT)
    await executePreparation([
      '--dir',
      'apps/desktop-host',
      'pack',
      '--pack-destination',
      buildPaths.packedDsh,
    ], buildEnv, REPOSITORY_ROOT)
    // FORK DIVERGENCE: git-linked plugins (`plugins/*`) are workspace members and
    // the runtime bundles declare them as dependencies, but a release family can
    // only carry `@deepseek-ai` packages, so no `release:pack` call packs them.
    // They are packed beside the Desktop host into the same input set the package
    // closure reads; upstream has no `plugins/` directory, where this packs nothing.
    // `plugins/sdkwork-OpenMausBot` is a whole application repository, not a
    // mounted plugin row: it carries no bundle dependency and is skipped, since
    // packing it would ship an unrelated Electron app inside the Desktop
    // package set. The plugins the bundles actually mount are packed through
    // `packForkPlugins` below, which owns their `workspace:*`-pinned tarballs.
    const unmountedApplication = join('plugins', 'sdkwork-OpenMausBot')
    for (const manifest of globSync('plugins/*/package.json', { cwd: REPOSITORY_ROOT }).sort()) {
      const directory = join(REPOSITORY_ROOT, dirname(manifest))
      if (relative(REPOSITORY_ROOT, directory) === unmountedApplication) continue
      normalizePackedPluginShebangs(directory)
      await executePreparation(
        // The plugin checkout pins its own pnpm version; that version has no
        // @pnpm/exe binary for darwin-x64, so pack with the running pnpm
        // instead of switching (same bypass as pack-fork-plugins).
        ['--pm-on-fail=ignore', '--dir', dirname(manifest), 'pack', '--pack-destination', buildPaths.packedDsh],
        buildEnv,
        REPOSITORY_ROOT,
      )
    }
    packForkPlugins(REPOSITORY_ROOT, buildPaths.packedDsh)
    await executePreparation(['run', 'release:pack', '--family', 'vendor', '--out', buildPaths.packedVendor, ...packArguments], buildEnv, REPOSITORY_ROOT)
    rmSync(buildPaths.packedLandlock, { recursive: true, force: true })
    mkdirSync(buildPaths.packedLandlock, { recursive: true })
    await executePreparation(['--dir', 'native/system', 'run', 'build:ts'], buildEnv, REPOSITORY_ROOT)
    // The Landlock launcher and the flock addon live in the platform package the
    // entry declares as an optional dependency, and the Desktop runtime cannot
    // resolve that package from a registry: its version line is published
    // separately and not at every version this checkout pins, and pnpm skips an
    // optional dependency it cannot resolve. The packaged app then starts without
    // a session lock and dies on `Cannot find module
    // '@deepseek-ai/node-addon-system-<platform>-<arch>/package.json'`. Build the
    // host payload and pack the platform package beside the entry, exactly as the
    // container image and the release rehearsal do; the packer runs each
    // package's prepack gate, so an empty payload refuses here.
    if (target.platform === 'win32') {
      // Windows carries no platform package — `./flock` keeps its koffi semaphore
      // and Landlock is Linux-only — and `pack-release.mjs` resolves `pnpm`
      // through PATH, which a Windows runner spells `pnpm.cmd`; packing the entry
      // through `execute` keeps the `npm_execpath` invocation.
      await executePreparation([
        '--dir',
        'native/system/packages/entry',
        'pack',
        '--pack-destination',
        buildPaths.packedLandlock,
      ], buildEnv, REPOSITORY_ROOT)
    } else {
      await executePreparation(['--dir', 'native/system', 'run', 'build:native'], buildEnv, REPOSITORY_ROOT)
      await executePreparation([
        'exec', 'node', 'native/system/scripts/pack-release.mjs', buildPaths.packedLandlock, '--current-platform-only',
      ], buildEnv, REPOSITORY_ROOT)
    }
  }
  const prepareRuntime = () => executePreparation(
    ['run', 'prepare:runtime', ...(signPrimaryRuntime ? ['--defer-primary-runtime-smoke'] : [])], downloadEnv)
  // Windows prepares the pack set and the runtime side by side: both only read
  // the target tree, and the signed lane needs the pair finished before it signs.
  // Every other platform keeps them sequential, because their pack lane builds
  // the native artifacts the runtime preparation then copies.
  if (target.platform === 'win32') {
    const results = await Promise.allSettled([pack(), prepareRuntime()])
    for (const result of results) if (result.status === 'rejected') throw result.reason
  } else {
    await pack()
    await prepareRuntime()
  }
  if (signPrimaryRuntime) await execute(['run', 'sign:primary-runtime'], electronBuilderEnv)
  await execute(['run', 'prepare:packages'], targetEnv)
  await execute(['run', 'prepare:dsh', ...(signPrimaryRuntime ? ['--defer-runtime-smoke'] : [])], downloadEnv)
  if (signPrimaryRuntime) await execute(['run', 'sign:primary-runtime', '--dsh'], electronBuilderEnv)
  if (invocation.prepareOnly) return
  const buildMacArtifact = (artifact: DesktopPrepackagedArtifact) => execute(
    desktopElectronBuilderArguments(target, false, artifact), artifact.format === 'zip'
      ? { ...electronBuilderEnv, ELECTRON_BUILDER_COMPRESSION_LEVEL: String(mac?.zipCompressionLevel) }
      : electronBuilderEnv)
  // FORK DIVERGENCE: only a signed macOS run takes the lane below. An unsigned
  // macOS run has no signed directory build to split into a stapled DMG and ZIP and
  // no notary credentials to verify with, so it falls through to the shared lane —
  // one electron-builder pass that emits the DMG and ZIP beside the bundle it just
  // assembled, exactly like every other target. Both conditions guard, because the
  // `--dir` lane below would otherwise swallow it: that lane stops at `--dir` (so
  // the run publishes none of the assets the release contract validates), smokes
  // the signed artifact directory the run never wrote, and then notarizes a bundle
  // no available credential can sign. `--skip-notarization` takes the same shared
  // lane, because it omits the Apple notarization this one performs.
  if (target.platform === 'darwin' && !invocation.directory && !invocation.unsigned && !invocation.skipNotarization) {
    await execute([
      ...desktopElectronBuilderArguments(target, true),
      '--config.mac.notarize=false',
    ], electronBuilderEnv)
    await execute(['exec', 'tsx', 'scripts/smoke-packaged-runtime.ts'], targetEnv)
    await withMacOSNotarizationProxy(mac?.notarizationProxy, () => packageMacOSArtifacts({
      arch: target.arch,
      // electron-builder named these artifacts after the published version, so locating them uses the same identifier.
      version: resolveDesktopBuildVersion(environment, packageVersion(join(APP_ROOT, 'package.json'), 'desktop package')),
      artifactsRoot: buildPaths.artifacts,
      environment: electronBuilderEnv,
    }, buildMacArtifact), undefined, undefined, proxyEvent)
  } else if (target.platform === 'darwin' && !invocation.unsigned && !invocation.skipNotarization) {
    // A signed macOS `--dir` run stops before the DMG/ZIP split, so it smoke-tests the
    // bundle the directory build assembled and then notarizes that same directory.
    await execute([...desktopElectronBuilderArguments(target, true), '--config.mac.notarize=false'], electronBuilderEnv)
    await execute(['exec', 'tsx', 'scripts/smoke-packaged-runtime.ts'], targetEnv)
    const bundle = join(buildPaths.artifacts, target.arch === 'arm64' ? 'mac-arm64' : 'mac')
    const appPath = join(bundle, resolveMacOSBundleDirectory(bundle))
    await withMacOSNotarizationProxy(mac?.notarizationProxy,
      () => notarizeMacOS({ appPath, ...resolveMacOSNotarizationEnvironment(environment) }), undefined, undefined, proxyEvent)
  } else {
    if (target.platform === 'darwin' && invocation.skipNotarization && !invocation.directory) {
      await execute(desktopElectronBuilderArguments(target, true), electronBuilderEnv)
      // FORK DIVERGENCE: upstream names the bundle after its own product, but this
      // fork's `productFilename` is `birdcoder`, so read the single bundle the
      // directory build wrote instead of trusting a name upstream assumes.
      const bundle = join(artifactsRoot, target.arch === 'arm64' ? 'mac-arm64' : 'mac')
      const appPath = join(bundle, resolveMacOSBundleDirectory(bundle))
      for (const format of ['dmg', 'zip'] as const) {
        await buildMacArtifact({ format, appPath, output: artifactsRoot })
      }
    } else {
      await signedStage('artifacts', () => execute(desktopElectronBuilderArguments(target, invocation.directory), electronBuilderEnv))
    }
    await execute(['exec', 'tsx', 'scripts/smoke-packaged-runtime.ts',
      ...(invocation.unsigned ? ['--unsigned'] : []), ...(invocation.skipNotarization ? ['--skip-notarization'] : [])], targetEnv)
  }
  if (!invocation.directory && !invocation.unsigned && !invocation.skipNotarization) {
    writeReleaseRecord(target, electronBuilderEnv, buildPaths.artifacts)
  }
  if (journal) recordPackagingEvent(journal, { type: 'artifacts', directory: artifactsRoot })
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) await main()
