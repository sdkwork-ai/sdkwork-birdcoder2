/**
 * Build the platform animator into `native/bin/<platform>-<arch>/`, with the build record Desktop packaging checks
 * beside it. macOS builds the Swift package and ships the border shader source, which the
 * animator reads from its own directory. Windows publishes `native/windows` with the .NET SDK. Intermediate files go
 * to a scratch directory under the git-ignored `.tmp` of this checkout, so a build inside an installed package writes
 * only to `native/bin`; set `DSH_CUA_SCRATCH_ROOT` to move that scratch elsewhere.
 *
 * `--check-toolchain` builds nothing: it exits 0 when the toolchain of this platform is installed, and exits 2 after
 * naming the missing toolchain on standard error when it is not.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

if (!['darwin', 'win32'].includes(process.platform)) {
  console.log('cua-animations: skipping the animator build (macOS and Windows only)')
  process.exit(0)
}
const { values } = parseArgs({ options: {
  arch: { type: 'string' }, 'output-directory': { type: 'string' }, 'check-toolchain': { type: 'boolean', default: false },
} })
const arch = values.arch ?? process.arch
if (arch !== 'arm64' && arch !== 'x64') throw new Error('cua-animations: --arch must be arm64 or x64')
const root = dirname(fileURLToPath(import.meta.url))

/**
 * `windows/Directory.Build.props` compiles the animator as C# 14, which only the .NET 10 SDK and later ship. An
 * older SDK on `PATH` restores the packages happily and then fails inside MSBuild with `CS1617` on the language
 * version, so resolve a capable host up front and report a missing toolchain instead.
 */
const REQUIRED_DOTNET_MAJOR = 10

/** The SDK major `command` reports, or `undefined` when it is absent or cannot answer. */
function dotnetMajor(command) {
  const result = spawnSync(command, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  if (result.status !== 0 || typeof result.stdout !== 'string') return undefined
  const major = Number.parseInt(result.stdout.trim().split('.')[0], 10)
  return Number.isNaN(major) ? undefined : major
}

/**
 * The newest host able to compile the animator. A checkout may stage an SDK under the git-ignored `.tmp/dotnet10`
 * (see `*.tmp`), which is what a machine without a system-wide .NET 10 SDK uses.
 */
function resolveDotnet() {
  const executable = process.platform === 'win32' ? 'dotnet.exe' : 'dotnet'
  const staged = resolve(root, '..', '..', '..', '..', '.tmp', 'dotnet10', executable)
  let best
  for (const candidate of [staged, executable]) {
    if (candidate !== executable && !existsSync(candidate)) continue
    const major = dotnetMajor(candidate)
    if (major === undefined || major < REQUIRED_DOTNET_MAJOR) continue
    if (best === undefined || major > best.major) best = { command: candidate, major }
  }
  return best?.command
}

/**
 * Run a build command, preserving compiler diagnostics; `probe` returns whether it succeeded instead of throwing,
 * and `environment` layers extra variables over the inherited ones.
 */
function run(command, commandArgs, probe = false, environment) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: probe ? 'ignore' : 'inherit',
    env: environment === undefined ? process.env : { ...process.env, ...environment },
  })
  if (probe) return result.status === 0
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('cua-animations: ' + command + ' failed (' + (result.signal ?? result.status) + ')')
  return true
}

if (values['check-toolchain']) {
  // `dotnet --version` fails without an SDK. `xcode-select` reports a missing developer directory without the
  // installation dialog that `xcrun` opens on such a machine.
  const installed = process.platform === 'win32'
    ? resolveDotnet() !== undefined
    : run('/usr/bin/xcode-select', ['--print-path'], true) && run('/usr/bin/xcrun', ['--find', 'swift'], true)
  if (!installed) console.error('cua-animations: ' + (process.platform === 'win32'
    ? `the .NET ${REQUIRED_DOTNET_MAJOR} SDK (the animator compiles as C# 14)`
    : 'the Swift toolchain') + ' is not installed')
  process.exit(installed ? 0 : 2)
}

const target = process.platform + '-' + arch
const bin = values['output-directory'] ?? resolve(root, 'bin', target)
mkdirSync(bin, { recursive: true })

/** Build the Swift package and copy its Metal source, and return the executable's path. */
function buildMacOS(scratch) {
  run('/usr/bin/xcrun', ['swift', 'build', '--package-path', root, '--scratch-path', scratch, '--configuration', 'release',
    '--product', 'dsh-cua-animator', '--arch', arch === 'x64' ? 'x86_64' : 'arm64'])
  const output = resolve(bin, 'dsh-cua-animator')
  // Rewriting a previously launched Mach-O in place can leave macOS using its old code signature.
  const staging = mkdtempSync(resolve(bin, '.animator-'))
  try {
    const next = resolve(staging, 'dsh-cua-animator')
    copyFileSync(resolve(scratch, 'release/dsh-cua-animator'), next)
    renameSync(next, output)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  const shader = resolve(root, 'window-border')
  const kernel = readFileSync(resolve(shader, 'Border.metal'), 'utf8')
  const color = readFileSync(resolve(shader, 'BorderColor.h'), 'utf8')
  writeFileSync(resolve(bin, 'WindowBorder.metal'), kernel.replace('#include "BorderColor.h"', () => color))
  rmSync(resolve(bin, 'WindowBorder.metallib'), { force: true })
  return output
}

/** Publish the .NET project with the packages its lock file names, and return the executable's path. */
function buildWindows(scratch) {
  // Select the PE architecture while restoring the same net48 packages as the solution build.
  const dotnet = resolveDotnet()
  if (dotnet === undefined) {
    throw new Error(`cua-animations: the .NET ${REQUIRED_DOTNET_MAJOR} SDK is required to compile C# 14; `
      + 'install it, or stage one under .tmp/dotnet10')
  }
  // The CLI writes its first-run sentinels under `DOTNET_CLI_HOME`, and MSBuild creates its own temporary directory
  // under `TEMP`. Point both at the scratch directory: a read-only user profile, and an agent whose child processes
  // may only write inside the workspace, would otherwise fail the publish before a single target runs.
  const cli = {
    DOTNET_CLI_HOME: resolve(scratch, 'cli-home'),
    DOTNET_NOLOGO: '1',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1',
    TMP: scratch,
    TEMP: scratch,
    TMPDIR: scratch,
    // Restore keeps its HTTP cache and scratch files outside the workspace by default, which a locked-down profile
    // refuses. The global package folder stays shared, so this only relocates what restore writes.
    NUGET_HTTP_CACHE_PATH: resolve(scratchRoot, 'nuget', 'http-cache'),
    NUGET_SCRATCH: resolve(scratchRoot, 'nuget', 'scratch'),
  }
  // Publish into the scratch directory and copy the result beside the shader sources afterwards: `dotnet publish`
  // writes the whole output itself, and on a locked-down host the toolchain may only write inside the scratch area.
  const published = resolve(scratch, 'publish')
  run(dotnet, ['publish', resolve(root, 'windows/animator/CuaAnimator.csproj'), '--configuration', 'Release',
    '-p:PlatformTarget=' + arch, '-p:RuntimeIdentifier=', '--output', published, '-p:EnableWindowsTargeting=true', '-p:RestoreLockedMode=true',
    '-p:RestoreNoHttpCache=true',
    '-p:AnimatorBuildRoot=' + scratch + '\\'], false, cli)
  for (const entry of readdirSync(published)) copyFileSync(resolve(published, entry), resolve(bin, entry))
  return resolve(bin, 'dsh-cua-animator.exe')
}

/** Scratch root for intermediates; `DSH_CUA_SCRATCH_ROOT` moves it, and the default keeps writes inside the checkout. */
const scratchRoot = process.env.DSH_CUA_SCRATCH_ROOT ?? resolve(root, '..', '..', '..', '..', '.tmp')
mkdirSync(scratchRoot, { recursive: true })
const scratch = mkdtempSync(resolve(scratchRoot, 'cua-animator-'))
let output
try {
  output = process.platform === 'win32' ? buildWindows(scratch) : buildMacOS(scratch)
} finally {
  // Intermediates are disposable and live in the git-ignored scratch root, so a host that refuses to delete them must
  // not turn a finished build into a failed one.
  try {
    rmSync(scratch, { recursive: true, force: true })
  } catch (error) {
    console.warn('cua-animations: left the scratch directory ' + scratch + ' behind (' + error.message + ')')
  }
}
// Desktop packaging compares this record with the executable before it signs it.
const sha256 = createHash('sha256').update(readFileSync(output)).digest('hex')
writeFileSync(resolve(bin, 'dsh-cua-animator.json'), JSON.stringify({ platform: target, sha256 }) + '\n')
console.log('cua-animations: built ' + output)
