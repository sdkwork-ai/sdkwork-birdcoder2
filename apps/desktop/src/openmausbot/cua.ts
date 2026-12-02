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
 * Start this computer for the given application payload.
 * @param resources - the application's resources directory (its `cua-sdk` lives here).
 * @param identifier - bundle identifier the host reports itself under.
 * @returns the connection to hand the server, or why there is none.
 */
export async function startLocalComputer(resources: string, identifier: string): Promise<LocalComputerGrant> {
  const directory = join(resources, 'cua-sdk')
  const driver = join(directory, process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver')
  const module = join(directory, 'cua-sdk.mjs')
  if (!existsSync(module)) return { reason: 'the application carries no cua-sdk' }
  if (!existsSync(driver)) return { reason: 'the application carries no cua-driver' }
  try {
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
      inheritStderr: false,
      noOverlay: false,
      captureStderr: false,
    })
    const connection = await started.start({ signal: AbortSignal.timeout(HOST_START_TIMEOUT_MS) })
    host = started
    return { connection }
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
