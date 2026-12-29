/**
 * Build the OpenMausBot payload a Desktop package carries, from the pinned checkout.
 *
 * `plugins/sdkwork-OpenMausBot` is a pinned git submodule: a whole Electron
 * application, not a plugin row. The Desktop shell does not embed that application
 * whole — `prepare-openmausbot-sidecar.ts` stages it and `src/openmausbot/` runs only
 * its *server* (a plain Node entry) and serves only its built *UI*. Those two outputs
 * are what the application's own build already produces (`pnpm run build` → `dist/`,
 * `pnpm run build:server` → `dist-server/`), so this script runs that build in the
 * checkout and assembles the result into one resources-shaped payload:
 *
 * ```
 * openmausbot-payload/
 *   server/desktop-entry.mjs   ← dist-server (bundle-server.mjs copies the entry)
 *   ui/index.html              ← dist (vite build)
 *   skills/                    ← skills (the application ships them beside the server)
 *   payload.json               ← version + checkout commit, read by the staging step
 * ```
 *
 * It is invoked by `prepare:runtime` (unless a packaged application directory is
 * supplied through `DSH_DESKTOP_OPENMAUSBOT_APP`), and can be run by hand to stage a
 * payload for a local build:
 *
 * ```
 * pnpm --dir apps/desktop exec tsx scripts/build-openmausbot-payload.ts
 * ```
 *
 * A checkout whose dependencies were never installed is installed here first with its
 * own `pnpm-lock.yaml`; a payload is never produced from a half-installed tree.
 * `DSH_DESKTOP_OPENMAUSBOT_BUILD=0` skips the whole step for a build that deliberately
 * carries no Bot application.
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'

/** Environment variable that turns the payload build off (`0`, `false`, `off`). */
export const OPENMAUSBOT_BUILD_ENV = 'DSH_DESKTOP_OPENMAUSBOT_BUILD'

/** Environment variable naming the application checkout, for a lane that places it elsewhere. */
export const OPENMAUSBOT_CHECKOUT_ENV = 'DSH_DESKTOP_OPENMAUSBOT_CHECKOUT'

/** Environment variable naming where the assembled payload is written. */
export const OPENMAUSBOT_PAYLOAD_ENV = 'DSH_DESKTOP_OPENMAUSBOT_PAYLOAD'

/** Directory inside the target's build tree that holds the assembled payload. */
const PAYLOAD_DIRECTORY = 'openmausbot-payload'

/** Server entry `bundle-server.mjs` emits; the shell forks exactly this file. */
const SERVER_ENTRY = 'server/desktop-entry.mjs'

/** Built UI the server serves; without it the server answers `no route: GET /`. */
const UI_ENTRY = 'ui/index.html'

/** Checkout two directories up from this script: `<repository>/plugins/sdkwork-OpenMausBot`. */
const DEFAULT_CHECKOUT = resolve(import.meta.dirname, '..', '..', '..', 'plugins', 'sdkwork-OpenMausBot')

/** What one build produced. */
export interface OpenMausBotPayloadBuild {
  /** Absolute payload directory holding `server/`, `ui/`, `skills/` and `payload.json`. */
  readonly directory: string
  /** The application version the payload was built from. */
  readonly version: string
}

/** Inputs the assembly half needs, injectable so a spec can run it without a build. */
export interface AssembleOpenMausBotPayloadOptions {
  /** Application checkout whose build output is copied. */
  readonly checkout: string
  /** Where the payload is written; created fresh. */
  readonly destination: string
  /** Application version recorded in `payload.json`. */
  readonly version: string
  /** Checkout commit recorded in `payload.json`. */
  readonly commit: string
}

/** The commands the build half runs, injectable so a spec can assert the contract. */
export interface OpenMausBotBuildTools {
  /** Run one command line inside the checkout; throws on a non-zero exit. */
  readonly run: (command: readonly string[], checkout: string) => void
  /** The checkout's commit, recorded in `payload.json`. */
  readonly commit: (checkout: string) => string
  /** Whether the checkout's dependencies are installed. */
  readonly installed: (checkout: string) => boolean
}

/**
 * The default command runner.
 *
 * The application's `package.json` pins its own `pnpm`; the invocation stays `pnpm` so
 * that pin applies, and Windows spells it `.cmd`, which needs a command shell.
 * @param command - executable plus arguments, always started in the checkout.
 * @param checkout - the application checkout to run inside.
 */
function runInCheckout(command: readonly string[], checkout: string): void {
  const [executable, ...args] = command
  if (executable === undefined) {
    throw new Error('runInCheckout requires a command with an executable')
  }
  execFileSync(process.platform === 'win32' ? `${executable}.cmd` : executable, args, {
    cwd: checkout,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
}

/** Whether one checkout carries its own pnpm-managed dependencies. */
function dependenciesInstalled(checkout: string): boolean {
  return existsSync(join(checkout, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.CMD' : 'vite'))
}

/**
 * Read the commit one checkout sits at.
 * @param checkout - the application checkout.
 * @returns the commit, or `unknown` when the checkout carries no readable git metadata.
 */
function checkoutCommit(checkout: string): string {
  try {
    return execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

/** The production command runner. */
export const defaultBuildTools: OpenMausBotBuildTools = {
  run: runInCheckout,
  commit: checkoutCommit,
  installed: dependenciesInstalled,
}

/**
 * Assemble one payload from a checkout that has already been built.
 *
 * This half only reads the checkout and writes the payload, so the staging contract can
 * be tested without an application build.
 * @param options - checkout, destination, and the version and commit to record.
 * @returns the assembled payload.
 * @throws If the checkout carries no built server or UI.
 */
export function assembleOpenMausBotPayload(options: AssembleOpenMausBotPayloadOptions): OpenMausBotPayloadBuild {
  const { checkout, destination } = options
  const builtUi = join(checkout, 'dist')
  const builtServer = join(checkout, 'dist-server')
  if (!existsSync(join(builtServer, 'desktop-entry.mjs'))) {
    throw new Error(`build-openmausbot-payload: ${checkout} carries no ${SERVER_ENTRY}; `
      + 'run `pnpm run build:server` in that checkout first')
  }
  if (!existsSync(join(builtUi, 'index.html'))) {
    throw new Error(`build-openmausbot-payload: ${checkout} carries no built ${UI_ENTRY}; `
      + 'run `pnpm run build` in that checkout first')
  }
  rmSync(destination, { recursive: true, force: true })
  cpSync(builtServer, join(destination, 'server'), { recursive: true, dereference: true })
  cpSync(builtUi, join(destination, 'ui'), { recursive: true, dereference: true })
  // The application ships its skill library beside the server; a payload without it
  // opens with an empty skill list rather than the application's own.
  const skills = join(checkout, 'skills')
  if (existsSync(skills) && statSync(skills).isDirectory()) {
    cpSync(skills, join(destination, 'skills'), { recursive: true, dereference: true })
  }
  stageCuaRuntime(checkout, destination)
  writeFileSync(join(destination, 'payload.json'), `${JSON.stringify({
    formatVersion: 1,
    version: options.version,
    commit: options.commit,
  }, undefined, 2)}\n`)
  return { directory: destination, version: options.version }
}

/**
 * Copy the application's CUA runtime beside the payload's server and UI.
 *
 * `apps/desktop/src/openmausbot/cua.ts` starts this computer from the payload's own
 * `cua-sdk/cua-sdk.mjs` and the `cua-driver` staged beside it, which is the layout the
 * application's own packaging produces (`electron-builder.yml` maps
 * `dist-native/cua-win32-x64/cua-sdk` to `cua-sdk` and the driver to the resources
 * root). A payload without it opens Bot mode with every control inert and the panel
 * reporting `the application carries no cua-sdk`.
 *
 * The runtime is optional: `pnpm run build:cua` is a per-platform native download, so a
 * checkout that never built it yields a payload without the capability rather than a
 * failed build. The caller reports which state it got.
 * @param checkout - application checkout holding `dist-native`.
 * @param destination - payload root being assembled.
 * @returns whether a CUA runtime was staged.
 */
export function stageCuaRuntime(checkout: string, destination: string): boolean {
  const staged = cuaRuntimeFor(checkout)
  if (staged === undefined) return false
  const sdk = join(staged, 'cua-sdk')
  if (!existsSync(join(sdk, 'cua-sdk.mjs'))) return false
  cpSync(sdk, join(destination, 'cua-sdk'), { recursive: true, dereference: true })
  const driverName = process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver'
  const driver = join(staged, driverName)
  if (!existsSync(driver)) return false
  cpSync(driver, join(destination, driverName), { dereference: true })
  // Windows ships a second helper beside the driver for background capture.
  const background = join(staged, 'cua-driver-background.exe')
  if (process.platform === 'win32' && existsSync(background)) {
    cpSync(background, join(destination, 'cua-driver-background.exe'), { dereference: true })
  }
  return true
}

/**
 * The CUA runtime a checkout built for this host platform.
 * @param checkout - application checkout holding `dist-native`.
 * @returns the directory holding `cua-sdk/` and the driver, or undefined.
 */
function cuaRuntimeFor(checkout: string): string | undefined {
  const root = join(checkout, 'dist-native')
  const candidates = process.platform === 'win32'
    ? [join(root, `cua-win32-${process.arch === 'arm64' ? 'arm64' : 'x64'}`)]
    : process.platform === 'darwin'
      ? [join(root, process.arch === 'arm64' ? 'arm64' : 'x64')]
      : [join(root, `cua-linux-${process.arch === 'arm64' ? 'arm64' : 'x64'}`)]
  return candidates.find(candidate => existsSync(candidate))
}

/**
 * Build and assemble the payload from the pinned checkout.
 * @param environment - packaging environment carrying the overrides above.
 * @param tools - command runner, injectable for tests.
 * @returns the assembled payload, or `undefined` when this build deliberately carries none.
 * @throws If the checkout is missing, cannot be installed or built, or produced nothing.
 */
export function buildOpenMausBotPayload(
  environment: NodeJS.ProcessEnv = process.env,
  tools: OpenMausBotBuildTools = defaultBuildTools,
): OpenMausBotPayloadBuild | undefined {
  const disabled = (environment[OPENMAUSBOT_BUILD_ENV] ?? '').trim().toLowerCase()
  if (disabled === '0' || disabled === 'false' || disabled === 'off') {
    console.log(`build-openmausbot-payload: skipped — ${OPENMAUSBOT_BUILD_ENV}=${disabled}`)
    return undefined
  }
  const checkout = resolve((environment[OPENMAUSBOT_CHECKOUT_ENV] ?? '').trim() || DEFAULT_CHECKOUT)
  const manifest = join(checkout, 'package.json')
  if (!existsSync(manifest)) {
    throw new Error(`build-openmausbot-payload: no application checkout at ${checkout}; `
      + 'run `git submodule update --init plugins/sdkwork-OpenMausBot`, or set '
      + `${OPENMAUSBOT_CHECKOUT_ENV}, or set ${OPENMAUSBOT_BUILD_ENV}=0 to ship a build without Bot mode`)
  }
  if (!tools.installed(checkout)) {
    console.log(`build-openmausbot-payload: installing ${checkout} dependencies`)
    // pnpm 12 fails the install when a dependency with a build script is not in
    // the checkout's allowBuilds list; approve the two toolchain-neutral ones
    // here instead of editing the upstream submodule's workspace settings.
    tools.run(['pnpm', 'install', '--frozen-lockfile', '--allow-build', 'core-js', '--allow-build', 'workerd'], checkout)
  }
  console.log(`build-openmausbot-payload: building ${checkout}`)
  // The pinned OpenMausBot main's `build` script starts with two `noEmit` tsc
  // passes that typecheck its server test/evals tree; those fixtures hit a
  // TypeScript 7 / @types/node `Buffer` vs `BodyInit` incompatibility in the
  // submodule and emit no runtime files. Build the shipped UI with Vite and
  // the production server with `build:server`, which uses its own checked
  // `tsconfig.server.build.json` and produces the payload's `dist-server`.
  tools.run(['pnpm', 'exec', 'vite', 'build'], checkout)
  tools.run(['pnpm', 'run', 'build:server'], checkout)
  const version = (JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }).version
  const destination = resolve((environment[OPENMAUSBOT_PAYLOAD_ENV] ?? '').trim()
    || join(resolveDesktopTargetBuildPaths(environment).root, PAYLOAD_DIRECTORY))
  const built = assembleOpenMausBotPayload({
    checkout,
    destination,
    version: typeof version === 'string' ? version : 'unknown',
    commit: tools.commit(checkout),
  })
  console.log(`build-openmausbot-payload: assembled OpenMausBot ${built.version} at ${built.directory}`)
  return built
}

// Only a direct invocation builds; `prepare-runtime` imports the function above.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const built = buildOpenMausBotPayload()
  if (built !== undefined) console.log(`PAYLOAD=${built.directory}`)
}
