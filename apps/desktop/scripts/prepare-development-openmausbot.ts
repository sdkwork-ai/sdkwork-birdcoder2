/**
 * Stage the OpenMausBot payload a development shell runs in Bot mode.
 *
 * A packaged build gets its payload from `prepare-runtime.ts`, which runs the
 * application's own build and stages the result under `resources/runtime/openmausbot`.
 * A development launch never runs packaging, so without this step Bot mode opens
 * on a shell that carries no application and reports
 *
 *   openmausbot: no OpenMausBot application found; install the application, or set
 *   DSH_DESKTOP_OPENMAUSBOT_RESOURCES to a built payload
 *
 * Staging the same tree under the target's `runtime` directory before every launch
 * closes that gap: the shell's own `resolveResources` finds it exactly where a
 * packaged build puts it, so the two lanes read one location and neither needs an
 * environment variable.
 *
 * The payload is assembled from what the pinned checkout already built. Building
 * the application here would put a multi-minute Vite/tsc run in front of every
 * `pnpm dev`, so a checkout that was never built is reported with the command that
 * fixes it instead of being built silently.
 */

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { assembleOpenMausBotPayload } from './build-openmausbot-payload.ts'
import { resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'

/** Environment variable that points the development lane at another application checkout. */
export const OPENMAUSBOT_DEVELOPMENT_CHECKOUT_ENV = 'DSH_DESKTOP_OPENMAUSBOT_CHECKOUT'

/** Environment variable that turns Bot mode off for a development launch (`0`, `false`, `off`). */
export const OPENMAUSBOT_DEVELOPMENT_ENV = 'DSH_DESKTOP_OPENMAUSBOT_BUILD'

/** Checkout two directories up from this script: `<repository>/plugins/sdkwork-OpenMausBot`. */
const DEFAULT_CHECKOUT = resolve(import.meta.dirname, '..', '..', '..', 'plugins', 'sdkwork-OpenMausBot')

/** Directory inside the target's runtime tree that holds the payload, matching packaging. */
const STAGED_DIRECTORY = 'openmausbot'

/** Server entry the shell forks; staging is pointless without it. */
const SERVER_ENTRY = join('server', 'desktop-entry.mjs')

/** Built UI the server serves; without it the panel loads `no route: GET /`. */
const UI_ENTRY = join('ui', 'index.html')

/** What one development staging pass produced. */
export interface DevelopmentOpenMausBotPayload {
  /** Directory the shell resolves, or `undefined` when this launch deliberately carries none. */
  readonly directory: string | undefined
  /**
   * A line to print when the payload is absent for a reason the person can fix, so
   * a launch that skips Bot mode says why instead of failing later in the panel.
   */
  readonly notice: string | undefined
}

/**
 * Whether the development launch asked to run without Bot mode.
 * @param environment - launch environment.
 * @returns true when Bot mode is switched off.
 */
function disabled(environment: NodeJS.ProcessEnv): boolean {
  const value = (environment[OPENMAUSBOT_DEVELOPMENT_ENV] ?? '').trim().toLowerCase()
  return value === '0' || value === 'false' || value === 'off'
}

/**
 * Stage the OpenMausBot payload a development shell runs.
 *
 * The previous launch's payload is removed first, so a checkout that stopped being
 * built cannot leave a stale application behind for the panel to open.
 * @param options - launch environment, and the build root whose target is staged.
 * @returns the staged directory, or the reason this launch has none.
 * @throws Never: a lane that cannot stage a payload still launches the shell, which
 *   reports the absent application in Bot mode and keeps every other mode working.
 */
export function prepareDevelopmentOpenMausBot(
  options: { readonly environment?: NodeJS.ProcessEnv } = {},
): DevelopmentOpenMausBotPayload {
  const environment = options.environment ?? process.env
  const buildPaths = resolveDesktopTargetBuildPaths(environment)
  const destination = join(buildPaths.runtime, STAGED_DIRECTORY)
  // A rebuild must never keep the previous run's payload: the shell would open
  // whatever a stale directory still holds.
  rmSync(destination, { recursive: true, force: true })
  if (disabled(environment)) {
    return { directory: undefined, notice: `openmausbot: Bot mode off for this launch (${OPENMAUSBOT_DEVELOPMENT_ENV})` }
  }
  const explicit = (environment.DSH_DESKTOP_OPENMAUSBOT_RESOURCES ?? '').trim()
  if (explicit !== '') {
    // The shell reads an explicit override ahead of the staged location, so this
    // lane must not stage a second copy it would then never load.
    return { directory: undefined, notice: `openmausbot: using ${explicit} from DSH_DESKTOP_OPENMAUSBOT_RESOURCES` }
  }
  const checkout = resolve((environment[OPENMAUSBOT_DEVELOPMENT_CHECKOUT_ENV] ?? '').trim() || DEFAULT_CHECKOUT)
  if (!existsSync(join(checkout, 'package.json'))) {
    return {
      directory: undefined,
      notice: 'openmausbot: no application checkout at ' + checkout
        + '; run `git submodule update --init plugins/sdkwork-OpenMausBot` to enable Bot mode',
    }
  }
  if (!existsSync(join(checkout, 'dist-server', 'desktop-entry.mjs')) || !existsSync(join(checkout, 'dist', 'index.html'))) {
    return {
      directory: undefined,
      notice: `openmausbot: ${checkout} carries no built server or UI; `
        + 'run `pnpm --dir plugins/sdkwork-OpenMausBot run build` and `... run build:server` to enable Bot mode',
    }
  }
  const version = checkoutVersion(checkout)
  assembleOpenMausBotPayload({ checkout, destination, version, commit: version })
  // Verify the assembled tree rather than trusting the copy: these two files are the
  // whole contract the shell reads, and staging is cheap enough to check them.
  if (!existsSync(join(destination, SERVER_ENTRY)) || !existsSync(join(destination, UI_ENTRY))) {
    rmSync(destination, { recursive: true, force: true })
    return { directory: undefined, notice: `openmausbot: staging ${checkout} produced no ${SERVER_ENTRY} or ${UI_ENTRY}` }
  }
  return { directory: destination, notice: undefined }
}

/**
 * Read the application version one checkout declares.
 * @param checkout - the application checkout.
 * @returns the declared version, or `local` for a manifest that carries none.
 */
function checkoutVersion(checkout: string): string {
  try {
    const manifest = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8')) as { version?: unknown }
    return typeof manifest.version === 'string' ? manifest.version : 'local'
  } catch {
    return 'local'
  }
}
