/**
 * "This computer" for the embedded application, as its own desktop process does it.
 *
 * The application's server accepts this computer only from the message its own
 * Electron main posts over the child's private port (`electron/cua.mjs`,
 * `electron/local-computer-grant.mjs`): the main starts the CUA host from the
 * packaged `cua-sdk` against the packaged driver, then hands the resulting
 * connection to the server. This module performs that part inside the shell, so a
 * bot may work on this computer exactly as it does in the application.
 *
 * The payload is the application's own: the SDK and the driver ship beside its
 * server, so a build carrying an application carries the capability with it.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Message type the server reads this computer from. */
export const LOCAL_COMPUTER_GRANT = 'openmausbot:local-computer'

/** How long the host may take to answer before the panel is told why it has none. */
const HOST_START_TIMEOUT_MS = 20_000

/**
 * Environment variable the CUA SDK reads before any other library resolution.
 *
 * The packaged SDK resolves its native library through the npm platform package
 * (`@trycua/cua-driver-<triple>`), which a payload staged from a checkout does not
 * carry: it ships the same library under `cua-sdk/native/`. The SDK checks this
 * variable first and accepts any absolute path, so pointing it at the staged file is
 * the seam the application's own packaging relies on.
 */
const CUA_SDK_LIBRARY_ENV = 'OPENMAUSBOT_CUA_SDK_LIBRARY'

/**
 * File name the CUA SDK loads on this platform.
 * @returns `cua_driver_sdk.dll`, `libcua_driver_sdk.dylib`, or `libcua_driver_sdk.so`.
 */
function cuaSdkLibraryName(): string {
  if (process.platform === 'win32') return 'cua_driver_sdk.dll'
  return `libcua_driver_sdk.${process.platform === 'darwin' ? 'dylib' : 'so'}`
}

/** The connection a granted host reports, as the application's own SDK shapes it. */
export interface LocalComputerConnection {
  readonly mode: string
  readonly [field: string]: unknown
}

/** What starting this computer produced. */
export type LocalComputerGrant =
  | { readonly connection: LocalComputerConnection }
  | { readonly reason: string }

/** The slice of the application's SDK host this module drives. */
interface EmbeddedHost {
  start(options: { signal: AbortSignal }): Promise<LocalComputerConnection>
  stop?(): Promise<void> | void
  uniffiDestroy?(): void
}

/** The slice of the application's SDK module this module loads. */
interface CuaSdk {
  EmbeddedCuaDriverHost: {
    withOptions(options: Record<string, unknown>): EmbeddedHost
  }
  requestMacOSPermissions?(): unknown
  hasRequiredMacOSPermissions?(status: unknown): boolean
}

/** The host this shell started, stopped on quit. */
let host: EmbeddedHost | undefined

/**
 * The start in flight, shared by concurrent callers.
 *
 * The panel asks for this computer more than once per open (the bridge's status probe
 * runs beside the panel's own grant), and every start binds the same pipe. Two hosts on
 * one path answer `EndpointConflict`, so the second caller joins the first attempt
 * instead of racing it.
 */
let pending: Promise<LocalComputerGrant> | undefined

/**
 * Start this computer for the given application payload.
 * @param resources - the application's resources directory (its `cua-sdk` lives here).
 * @param identifier - bundle identifier the host reports itself under.
 * @returns the connection to hand the server, or why there is none.
 */
export async function startLocalComputer(resources: string, identifier: string): Promise<LocalComputerGrant> {
  if (pending !== undefined) return await pending
  const attempt = startOnce(resources, identifier)
  pending = attempt
  try {
    return await attempt
  } finally {
    // A failed attempt leaves nothing running, so the next caller may try again.
    pending = undefined
  }
}

/**
 * The driver the embedded host must launch on this platform.
 *
 * Windows ships two executables and only one serves the embedded lifetime-pipe
 * protocol: `cua-driver-background.exe`. The application's own main process makes the
 * same substitution (`electron/cua.mjs` → `resolveEmbeddedDriverBinary`), and launching
 * `cua-driver.exe` instead starts a driver that answers every service connection with
 * `named-pipe connection rejected before request parsing` and then shuts down.
 * @param resources - the application's resources directory.
 * @returns the absolute driver path, or undefined when the payload carries none.
 */
function embeddedDriverFor(resources: string): string | undefined {
  const windows = ['cua-driver-background.exe', 'cua-driver.exe']
  const others = ['cua-driver']
  for (const name of process.platform === 'win32' ? windows : others) {
    const candidate = join(resources, name)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/**
 * Start this computer once, for {@link startLocalComputer}.
 * @param resources - the application's resources directory.
 * @param identifier - bundle identifier the host reports itself under.
 * @returns the connection to hand the server, or why there is none.
 */
async function startOnce(resources: string, identifier: string): Promise<LocalComputerGrant> {
  const directory = join(resources, 'cua-sdk')
  const module = join(directory, 'cua-sdk.mjs')
  const driver = embeddedDriverFor(resources)
  if (!existsSync(module)) return { reason: 'the application carries no cua-sdk' }
  if (driver === undefined) return { reason: 'the application carries no cua-driver' }
  try {
    // A payload staged from a checkout ships the native library beside the module
    // instead of as an npm platform package, so name it before the SDK resolves one.
    const library = join(directory, 'native', cuaSdkLibraryName())
    if (existsSync(library)) process.env[CUA_SDK_LIBRARY_ENV] = library
    const sdk = await import(pathToFileURL(module).href) as CuaSdk
    if (sdk.requestMacOSPermissions !== undefined && sdk.hasRequiredMacOSPermissions !== undefined) {
      const status = sdk.requestMacOSPermissions()
      if (!sdk.hasRequiredMacOSPermissions(status)) {
        return { reason: 'Accessibility and Screen Recording are required; grant them and restart' }
      }
    }
    const started = sdk.EmbeddedCuaDriverHost.withOptions({
      binaryPath: driver,
      hostBundleId: identifier,
      socketPath: socketPath(),
      approveCapabilityManifest: false,
      approveSessionPolicy: false,
      dangerouslyBypassApprovals: false,
      environment: [],
      // The application's own main process inherits the driver's stderr, and this shell
      // does too: with the stream piped but never drained, a chatty start fills the pipe
      // buffer and the driver blocks before it answers, which surfaced as a startup
      // timeout with a perfectly healthy driver.
      inheritStderr: true,
      noOverlay: false,
      captureStderr: false,
    })
    try {
      const connection = await started.start({ signal: AbortSignal.timeout(HOST_START_TIMEOUT_MS) })
      host = started
      return { connection }
    } catch (error) {
      // A start that never answered still spawned a driver holding this shell's pipe.
      // Left running it rejects the next attempt's connections before parsing them, so
      // every later start times out against a healthy binary.
      try {
        await started.stop?.()
      } catch {
        // A host that never answered has nothing left to release.
      }
      return { reason: error instanceof Error ? error.message : String(error) }
    }
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Release this computer's host. Safe to call twice.
 * @returns once the host has stopped.
 */
export async function stopLocalComputer(): Promise<void> {
  const started = host
  host = undefined
  pending = undefined
  try {
    await started?.stop?.()
  } catch {
    // A host that already ended needs no stopping.
  }
}

/**
 * The host's own socket, one per shell process.
 * @returns a Windows named pipe or a short temporary path.
 */
function socketPath(): string {
  if (process.platform === 'win32') return `\\\\.\\pipe\\cua-omb-${String(process.pid)}`
  return `/tmp/cua-omb-${String(process.pid)}.sock`
}
