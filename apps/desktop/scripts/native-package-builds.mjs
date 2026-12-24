/**
 * Build and verify native addons that runtime packages compile from shipped sources. A DeepSeek Harness package
 * (`@deepseek-ai/dsh-*`) opts in with `package.json` `dsh.native`; packaging ignores the declaration in any other
 * package, so no third-party build script runs. `build` names a Node script, relative to the package root, that the
 * packager runs on the target operating system as `node <build> --arch <arch>`, on Windows inside the MSVC developer
 * environment `vcvarsall.bat` sets up for the target, with `DSH_NODE_API_HEADERS` naming the root of Desktop's
 * `node-api-headers` package (`include/` headers, `def/` Windows symbol lists); `addons` lists the produced files relative to the package root,
 * with `{platform}` and `{arch}` expanded to the target. The build writes a record beside each addon, the addon path
 * with `.node` replaced by `.json`, holding at least `{ platform, sha256 }`. Packaging owns presence, record, hash, and
 * architecture checks; each package owns any further compatibility check its loader performs.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/** Only packages with this name prefix may declare `dsh.native`. */
const NATIVE_PACKAGE_PREFIX = '@deepseek-ai/dsh-'
/** Separates `vcvarsall.bat` output from the environment it leaves. */
const ENVIRONMENT_MARKER = '--- dsh native build environment ---'

/**
 * FORK DIVERGENCE: environment variable that names an explicit Visual Studio
 * installation root. `vswhere.exe` answers from the Visual Studio Installer's
 * registered instances, so a Build Tools layout that was copied into place, or
 * whose registration the Installer no longer carries, leaves the probe empty
 * while `vcvarsall.bat` and `cl.exe` sit in the standard installation directory.
 * The desktop preflight and the Windows installer preparation script honor the
 * same name, so all three steps compile with one toolchain.
 */
const VS_INSTALLATION_PATH_ENV = 'DSH_DESKTOP_VS_INSTALLATION_PATH'

/**
 * Release directories searched under `<Program Files>\Microsoft Visual Studio`
 * when `vswhere.exe` reports no installation, newest first.
 */
const VISUAL_STUDIO_RELEASES = ['2026', '2022', '2019', '2017']

/** Edition directories searched under one release, the edition a packaging host most likely installed first. */
const VISUAL_STUDIO_EDITIONS = ['Enterprise', 'Professional', 'Community', 'BuildTools', 'Preview']

/**
 * Read one environment variable without relying on the platform's case folding.
 * @param {NodeJS.ProcessEnv} environment - Environment to read.
 * @param {string} name - Variable name, matched case-insensitively.
 * @returns {string | undefined} The value, or undefined when unset or whitespace-only.
 */
function environmentValue(environment, name) {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(environment)) {
    if (key.toLowerCase() === wanted && typeof value === 'string' && value.trim() !== '') return value
  }
  return undefined
}

/**
 * Resolve the Visual Studio installation native builds compile with.
 *
 * The `vswhere.exe` answer is authoritative while it has one. When it reports no
 * installation, the standard roots are searched for a usable `vcvarsall.bat`
 * instead: a machine can carry the C++ tools without an Installer registration
 * `vswhere.exe` can read, and reporting "no build tools" there hides a toolchain
 * that compiles. Callers that named {@link VS_INSTALLATION_PATH_ENV} skip this
 * search entirely; see {@link toolchainEnvironment}.
 * @param {string} component - Visual Studio component the tools belong to, as `vswhere.exe` names it.
 * @param {NodeJS.ProcessEnv} environment - Environment that names the program-files roots.
 * @returns {string} Installation root of a usable toolchain, or an empty string when the machine has none.
 */
export function locateVisualStudioInstallation(component, environment) {
  const programFilesX86 = environmentValue(environment, 'ProgramFiles(x86)')
  const vswhere = programFilesX86 === undefined
    ? undefined
    : join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  const located = vswhere === undefined
    ? undefined
    : spawnSync(vswhere, ['-latest', '-products', '*', '-requires', component, '-property', 'installationPath'],
      { encoding: 'utf8', env: environment, windowsHide: true })
  const registered = located?.status === 0 ? located.stdout.trim() : ''
  if (registered !== '') return registered
  // Windows names these roots by architecture; either one can hold an installation.
  for (const root of [programFilesX86, environmentValue(environment, 'ProgramFiles')]) {
    if (root === undefined) continue
    for (const release of VISUAL_STUDIO_RELEASES) {
      for (const edition of VISUAL_STUDIO_EDITIONS) {
        const installation = join(root, 'Microsoft Visual Studio', release, edition)
        if (existsSync(join(installation, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat'))) return installation
      }
    }
  }
  return ''
}

/**
 * Whether an addon's object header matches the packaged operating system and CPU.
 * @param {Buffer} bytes - Addon file contents.
 * @param {{ platform: string, arch: string }} target - Electron execution target.
 * @returns {boolean} True for a Mach-O 64 binary on macOS, a PE image on Windows, or an ELF64 binary on Linux, of the
 *   target CPU.
 */
export function matchingArchitecture(bytes, target) {
  if (target.platform === 'linux') {
    // ELF64 little-endian headers carry e_machine at byte 18 (EM_X86_64 or EM_AARCH64).
    if (bytes.length < 64 || bytes.readUInt32BE(0) !== 0x7f454c46 || bytes[4] !== 2 || bytes[5] !== 1) return false
    const machine = bytes.readUInt16LE(18)
    return (target.arch === 'x64' && machine === 62) || (target.arch === 'arm64' && machine === 183)
  }
  if (target.platform === 'darwin') {
    if (bytes.length < 8 || bytes.readUInt32LE(0) !== 0xfeedfacf) return false
    const cpu = bytes.readUInt32LE(4)
    return (target.arch === 'x64' && cpu === 0x1000007) || (target.arch === 'arm64' && cpu === 0x100000c)
  }
  if (target.platform === 'win32' && bytes.length >= 64 && bytes.readUInt16LE(0) === 0x5a4d) {
    const offset = bytes.readUInt32LE(0x3c)
    if (offset > bytes.length - 6 || bytes.readUInt32LE(offset) !== 0x4550) return false
    const machine = bytes.readUInt16LE(offset + 4)
    return (target.arch === 'x64' && machine === 0x8664) || (target.arch === 'arm64' && machine === 0xaa64)
  }
  return false
}

/**
 * Validate one package's `dsh.native` declaration.
 * @param {string} name - Package name for diagnostics.
 * @param {unknown} value - Raw `dsh.native` value.
 * @returns {{ build: string, addons: string[] }} The declaration.
 */
function nativeDeclaration(name, value) {
  const declaration = /** @type {{ build?: unknown, addons?: unknown }} */ (value)
  const relativePath = path => typeof path === 'string' && path !== '' && !path.startsWith('/') && !path.split('/').includes('..')
  if (typeof value !== 'object' || value === null || !relativePath(declaration.build)
    || !Array.isArray(declaration.addons) || declaration.addons.length === 0
    || !declaration.addons.every(addon => relativePath(addon) && addon.endsWith('.node'))) {
    throw new Error(`desktop runtime: ${name} declares an invalid dsh.native; expected { build, addons: ["<relative>.node", ...] }`)
  }
  return { build: /** @type {string} */ (declaration.build), addons: /** @type {string[]} */ (declaration.addons) }
}

/**
 * Read the `dsh.native` declaration of one package directory.
 * @param {string} root - Package directory containing `package.json`.
 * @returns {{ name: string, root: string, build: string, addons: string[] } | undefined} The declaration, or undefined when
 *   the package declares none or is not a DeepSeek Harness package.
 */
export function nativePackageBuildAt(root) {
  const manifestPath = join(root, 'package.json')
  if (!existsSync(manifestPath)) return undefined
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.dsh?.native === undefined || typeof manifest.name !== 'string' || !manifest.name.startsWith(NATIVE_PACKAGE_PREFIX)) return undefined
  return { name: manifest.name, root, ...nativeDeclaration(manifest.name, manifest.dsh.native) }
}

/**
 * Installed packages under a runtime root that declare `dsh.native`, including nested `node_modules`.
 * @param {string} runtimeRoot - Desktop runtime root containing `node_modules`.
 * @returns {{ name: string, root: string, build: string, addons: string[] }[]} Declarations in directory order.
 */
export function nativePackageBuilds(runtimeRoot) {
  const found = []
  /** @param {string} modules */
  const visit = (modules) => {
    if (!existsSync(modules)) return
    for (const entry of readdirSync(modules, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const directories = entry.name.startsWith('@')
        ? readdirSync(join(modules, entry.name), { withFileTypes: true }).filter(child => child.isDirectory())
          .map(child => join(modules, entry.name, child.name))
        : [join(modules, entry.name)]
      for (const root of directories) {
        const declaration = nativePackageBuildAt(root)
        if (declaration !== undefined) found.push(declaration)
        visit(join(root, 'node_modules'))
      }
    }
  }
  visit(join(runtimeRoot, 'node_modules'))
  return found
}

/**
 * The `vcvarsall.bat` argument that targets `arch` from this build host.
 * @param {string} host - Build host architecture.
 * @param {string} arch - Target architecture.
 * @returns {string} The target itself on a matching host, otherwise `<host>_<target>`.
 */
export function vcvarsallTarget(host, arch) {
  return host === arch ? arch : `${host}_${arch}`
}

/**
 * Read the environment `set` printed after {@link ENVIRONMENT_MARKER}.
 * @param {string} output - Output of `vcvarsall.bat`, the marker, and `set`.
 * @returns {Record<string, string>} The environment variables after the marker; throws when the marker is missing.
 */
export function parseDeveloperEnvironment(output) {
  const lines = output.split(/\r?\n/u)
  // `echo` keeps the space before `&&`.
  const marker = lines.findIndex(line => line.trim() === ENVIRONMENT_MARKER)
  if (marker < 0) throw new Error('desktop native build: vcvarsall.bat printed no environment')
  /** @type {Record<string, string>} */
  const environment = {}
  for (const line of lines.slice(marker + 1)) {
    const separator = line.indexOf('=', 1)
    if (separator > 0) environment[line.slice(0, separator)] = line.slice(separator + 1)
  }
  return environment
}

/**
 * The environment native builds for a target run in: the packaging environment, or on Windows the MSVC developer
 * environment that `vcvarsall.bat` of the newest Visual Studio installation with the target's C++ tools sets up, with
 * `DSH_NODE_API_HEADERS` added.
 * @param {string} arch - Target architecture.
 * @param {NodeJS.ProcessEnv} environment - Packaging environment.
 * @returns {NodeJS.ProcessEnv} The build environment; throws when Windows lacks the target's C++ tools.
 */
export function nativeBuildEnvironment(arch, environment = process.env) {
  const headers = dirname(createRequire(import.meta.url).resolve('node-api-headers/package.json'))
  const prepared = toolchainEnvironment(arch, environment)
  if (process.platform !== 'win32') return { ...prepared, DSH_NODE_API_HEADERS: headers }
  // The MSVC developer environment arrives with a `Path` key while lifecycle
  // environments may carry `PATH`; collapse case variants, drop missing
  // directories, and put the running Node first so package scripts can invoke
  // `node` without exceeding cmd.exe's 8191-character environment limit.
  const nodeDirectory = dirname(process.execPath)
  const pathEntries = Object.entries(prepared)
    .filter(([name]) => name.toUpperCase() === 'PATH')
    .flatMap(([, value]) => (value ?? '').split(';'))
    .filter(entry => entry !== '' && existsSync(entry))
  const seen = new Set()
  const mergedPath = []
  for (const entry of [nodeDirectory, ...pathEntries]) {
    const key = entry.replaceAll('/', '\\').replace(/\\+$/u, '').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    mergedPath.push(entry)
  }
  const rest = Object.fromEntries(Object.entries(prepared).filter(([name]) => name.toUpperCase() !== 'PATH'))
  return {
    ...rest,
    Path: mergedPath.join(';'),
    DSH_NODE_API_HEADERS: headers,
  }
}

/**
 * @param {string} arch - Target architecture.
 * @param {NodeJS.ProcessEnv} environment - Packaging environment.
 * @returns {NodeJS.ProcessEnv} The packaging environment, or on Windows the target's MSVC developer environment.
 */
function toolchainEnvironment(arch, environment) {
  if (process.platform !== 'win32') return environment
  const component = new Map([
    ['x64', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'],
    ['arm64', 'Microsoft.VisualStudio.Component.VC.Tools.ARM64'],
  ]).get(arch)
  if (!component) throw new Error(`desktop native build: unsupported Windows architecture ${arch}`)
  if (environment.VSCMD_ARG_TGT_ARCH === arch) return environment
  // FORK DIVERGENCE: a Build Tools copy installed without the VS Installer
  // registration leaves `vswhere` empty, so the desktop preflight and the
  // installer preparation script already accept an explicitly named
  // installation root (`DSH_DESKTOP_VS_INSTALLATION_PATH`). The native build
  // honors that variable, then searches the same standard roots for a
  // toolchain the probe cannot see, so the dev lane compiles with the toolchain
  // the machine has instead of failing on the empty probe.
  const configured = environment[VS_INSTALLATION_PATH_ENV]?.trim()
  const installation = configured !== undefined && configured !== ''
    ? configured
    : locateVisualStudioInstallation(component, environment)
  if (installation === '') {
    throw new Error(`desktop native build: win32-${arch} needs Visual Studio C++ build tools (${component}); `
      + `install them, or name an installation root ${VS_INSTALLATION_PATH_ENV} that vswhere.exe does not report`)
  }
  const vcvarsall = join(installation, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat')
  const target = vcvarsallTarget(process.arch, arch)
  const result = spawnSync('cmd.exe', ['/d', '/s', '/c', `"call "${vcvarsall}" ${target} && echo ${ENVIRONMENT_MARKER} && set"`], {
    encoding: 'utf8', env: environment, windowsHide: true, windowsVerbatimArguments: true, maxBuffer: 16 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`desktop native build: vcvarsall.bat ${target} failed (${String(result.status)}): ${result.stdout}`)
  return parseDeveloperEnvironment(result.stdout)
}

/**
 * Run one package's declared build for a target architecture on the host toolchain.
 * @param {{ name: string, root: string, build: string }} declaration - Package declaration.
 * @param {string} arch - Target architecture.
 * @param {NodeJS.ProcessEnv} environment - Build environment from {@link nativeBuildEnvironment}.
 * @returns {void}
 */
export function buildNativePackage(declaration, arch, environment = process.env) {
  const result = spawnSync(process.execPath, [join(declaration.root, declaration.build), '--arch', arch], { cwd: declaration.root, env: environment, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`desktop runtime: ${declaration.name} native build failed (${String(result.status)})`)
}

/**
 * Expand one declared addon path for a target.
 * @param {string} addon - Declared path with `{platform}` and `{arch}` placeholders.
 * @param {{ platform: string, arch: string }} target - Electron execution target.
 * @returns {string} Target-specific relative path.
 */
function targetPath(addon, target) {
  return addon.replaceAll('{platform}', target.platform).replaceAll('{arch}', target.arch)
}

/**
 * Compile every declared native addon in the runtime for the packaged target with the host toolchain.
 * @param {string} runtimeRoot - Desktop runtime root containing `node_modules`.
 * @param {string} arch - Target architecture.
 * @returns {string[]} Names of the packages whose builds ran.
 */
export function buildNativePackages(runtimeRoot, arch) {
  const declarations = nativePackageBuilds(runtimeRoot)
  if (declarations.length === 0) return []
  const environment = nativeBuildEnvironment(arch)
  for (const declaration of declarations) buildNativePackage(declaration, arch, environment)
  return declarations.map(declaration => declaration.name)
}

/**
 * Require every declared addon of the target, its build record, its hash, and its architecture.
 * @param {string} runtimeRoot - Desktop runtime root containing `node_modules`.
 * @param {{ platform: string, arch: string }} target - Electron execution target.
 * @returns {void}
 */
export function verifyNativePackages(runtimeRoot, target) {
  const name = `${target.platform}-${target.arch}`
  for (const declaration of nativePackageBuilds(runtimeRoot)) {
    for (const declared of declaration.addons) {
      const addon = join(declaration.root, targetPath(declared, target))
      if (!existsSync(addon)) throw new Error(`desktop runtime: ${addon} is missing; prepare:dsh builds ${declaration.name} for the target`)
      const bytes = readFileSync(addon)
      const recordPath = addon.replace(/\.node$/u, '.json')
      const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : undefined
      if (record?.platform !== name || record.sha256 !== createHash('sha256').update(bytes).digest('hex')) {
        throw new Error(`desktop runtime: ${addon} differs from its build record`)
      }
      if (!['x64', 'arm64'].includes(target.arch) || !matchingArchitecture(bytes, target)) throw new Error(`desktop runtime: ${addon} is not ${name}`)
    }
  }
}
