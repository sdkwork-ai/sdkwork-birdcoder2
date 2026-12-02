/**
 * OpenMausBot, embedded as one self-contained module.
 *
 * The module owns everything the application needs to appear inside this shell:
 * where its payload lives (`locate.ts`), its server child and the owner
 * capability that makes the shell its owner (`server.ts`), the loopback hop that
 * makes the application framable (`proxy.ts`), and the IPC the Bot mode page
 * drives (`bridge.ts`). The shell only constructs this class, hands it one
 * sender assertion, and disposes it on quit — no other file knows how
 * OpenMausBot starts.
 *
 * Why an iframe rather than a native view: a native view always paints above the
 * page, so every rail tooltip, popover and dialog opened over that column was
 * drawn behind the application and could not be read or clicked. An iframe is
 * page content, so the shell's chrome stacks over it exactly as it does over any
 * other mode page. Making that possible is the hop's whole job: the application
 * refuses framing and reads a framed browser as a foreign client, and the hop
 * answers both without changing the application.
 *
 * Why the shell starts the server: the packaged application's server trusts
 * exactly one client — the one carrying the owner capability its own main process
 * hands it over IPC — and blocks every other session. Running the server from
 * here makes this shell that owner.
 * @module @deepseek-ai/dsh-desktop/openmausbot
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { BOT_PANEL_IPC, type BotPanelOpened } from './bridge.ts'
import { resolveDataDirectory, resolveResources, resolveStaticDirectory, serverEntryFor } from './locate.ts'
import { OpenMausBotServer } from './server.ts'
import { seedBirdCoderProvider } from './seed.ts'
import { syncComposedProviders } from './provider-sync.ts'
import { useOwnBrowserForLocalBots } from './bot-settings.ts'
import { settleFramedInterfaceMode } from './interface-mode.ts'
import { resolveBotBrandProfile, type BotBrandProfile, type ShellBrandFacts } from './profile.ts'

/** File under Desktop user data remembering the panel's loopback port. */
const PANEL_PORT_FILE = 'openmausbot-panel-port'

/**
 * Read the remembered panel port.
 * @param file - the port file.
 * @returns the port, or `undefined` when none was written yet.
 */
function readPanelPort(file: string): number | undefined {
  try {
    const port = Number.parseInt(readFileSync(file, 'utf8').trim(), 10)
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined
  } catch {
    return undefined
  }
}

/**
 * Remember the port the panel actually listened on.
 * @param file - the port file.
 * @param origin - the framed origin.
 */
function writePanelPort(file: string, origin: string): void {
  try {
    const port = Number.parseInt(new URL(origin).port, 10)
    if (Number.isInteger(port) && port > 0) writeFileSync(file, `${String(port)}\n`, 'utf8')
  } catch {
    // A shell that cannot remember the port still serves this session's panel.
  }
}

export { BOT_PANEL_IPC } from './bridge.ts'
export type { BotPanelBridge, BotPanelOpened } from './bridge.ts'
export { OpenMausBotProxy, downstreamResponseHeaders, upstreamRequestHeaders } from './proxy.ts'
export type { PanelProxyOptions } from './proxy.ts'
export { OpenMausBotServer } from './server.ts'
export type { ForkChild, OpenMausBotServerOptions, ServerChild } from './server.ts'
export type { BotBrandProfile, ShellBrandFacts } from './profile.ts'
export { resolveBotBrandProfile } from './profile.ts'
export {
  OPENMAUSBOT_DATA_ENV,
  OPENMAUSBOT_RESOURCES_ENV,
  resolveDataDirectory,
  resolveResources,
  serverEntryFor,
  resolveStaticDirectory,
  staticDirectoryFor,
} from './locate.ts'

/** Construction inputs the shell supplies once. */
export interface OpenMausBotRuntimeOptions {
  /** Whether this process is a packaged build. */
  readonly packaged: boolean
  /** `process.resourcesPath`, where a staged payload lives. */
  readonly resourcesPath: string
  /** Desktop user-data directory; the default data directory lives inside it. */
  readonly userData: string
  /** Launch environment. */
  readonly environment: NodeJS.ProcessEnv
  /**
   * Brand facts from the shell's own manifest: product name, home directory, and
   * the gateway. Everything the embedded provider presents derives from them, so
   * a second OEM is configuration rather than code.
   */
  readonly brand?: ShellBrandFacts | undefined
  /**
   * Composition layers declaring this product's model routes, most specific last
   * (the shipped bundle, then the active profile's patch).
   */
  readonly routeFiles?: readonly string[] | undefined
  /** Diagnostics sink; defaults to the shell's stderr. */
  readonly report?: ((line: string) => void) | undefined
}

/**
 * The embedded application: one server, one view, one set of IPC channels.
 *
 * The module starts the server on first use rather than at launch: a session
 * that never opens the Bot mode pays nothing, and the application's first start
 * runs its own checks, which should not delay the shell's window.
 */
export class OpenMausBotRuntime {
  private readonly server: OpenMausBotServer | undefined
  /** Where the application keeps its state; resolved once, shared by seeding and the server. */
  private readonly dataDirectory: string | undefined
  /** The launch environment, consulted when a provider command is resolved. */
  private readonly environment: NodeJS.ProcessEnv
  /** `process.resourcesPath`, where a packaged shell keeps its own CLI. */
  private readonly resourcesPath: string
  /** The brand this integration presents; the shell supplies its own facts. */
  private readonly profile: BotBrandProfile
  /** Composition layers this product states its routes in, most specific last. */
  private readonly routeFiles: readonly string[]
  /** Where the panel's loopback port is remembered, so the framed origin is stable. */
  private readonly panelPortFile: string
  /** Diagnostic sink, shared by every part of the module. */
  private readonly report: (message: string) => void
  private shown = false

  /** @param options - payload locations, data directory, owner window, and diagnostics. */
  constructor(options: OpenMausBotRuntimeOptions) {
    this.environment = options.environment
    this.resourcesPath = options.resourcesPath
    this.report = options.report ?? ((line: string) => { console.warn(line) })
    this.routeFiles = options.routeFiles ?? []
    this.panelPortFile = join(options.userData, PANEL_PORT_FILE)
    this.profile = resolveBotBrandProfile({
      environment: options.environment,
      ...(options.brand === undefined ? {} : { shell: options.brand }),
      report: this.report,
    })
    const resources = resolveResources({
      packaged: options.packaged,
      resourcesPath: options.resourcesPath,
      environment: options.environment,
    })
    this.dataDirectory = resources === undefined
      ? undefined
      : resolveDataDirectory({ userData: options.userData, environment: options.environment })
    this.server = resources === undefined || this.dataDirectory === undefined ? undefined : new OpenMausBotServer({
      entry: serverEntryFor(resources),
      staticDirectory: resolveStaticDirectory(resources, options.environment),
      dataDirectory: this.dataDirectory,
      ...(readPanelPort(this.panelPortFile) === undefined ? {} : { panelPort: readPanelPort(this.panelPortFile) }),
      environment: options.environment,
      report: options.report,
    })
  }

  /** Whether this installation carries an application to embed at all. */
  get available(): boolean {
    return this.server !== undefined
  }

  /**
   * Register the module's IPC channels.
   *
   * Every channel is addressed to the shell's own product page; the caller
   * supplies the assertion so this module never re-implements sender policy.
   * @param ipcMain - process-wide IPC bus.
   * @param assertSender - throws for a sender that is not the product page; returns its window.
   */
  registerIpc(ipcMain: IpcMain, assertSender: (event: IpcMainInvokeEvent) => BrowserWindow): void {
    ipcMain.handle(BOT_PANEL_IPC.open, async (event): Promise<BotPanelOpened> => {
      assertSender(event)
      const server = this.server
      if (server === undefined) throw new Error('openmausbot: this build carries no application')
      // Before the child starts: the application reads its providers at boot.
      if (this.dataDirectory !== undefined) {
        // A bot saved on this computer would refuse every turn here: this shell's
        // server is not the application's own, so it never receives that grant.
        useOwnBrowserForLocalBots(this.dataDirectory, this.report)
        // This product's own routes, mirrored beside the brand provider: a route
        // added in SdkWork settings is discovered here on the next open.
        try {
          const mirrored = syncComposedProviders({
            dataDirectory: this.dataDirectory,
            profile: this.profile,
            files: this.routeFiles,
            report: this.report,
          })
          if (mirrored.written.length > 0 || mirrored.dropped.length > 0) {
            this.report(`openmausbot: mirrored routes ${mirrored.written.join(', ') || '-'}; dropped ${mirrored.dropped.join(', ') || '-'}`)
            // The application reads its instances at boot, so a running server
            // would keep the old list until the shell restarted: cycle it now.
            server.stop()
          }
        } catch (error) {
          this.report(`openmausbot: route mirroring failed (${error instanceof Error ? error.message : String(error)})`)
        }
        await seedBirdCoderProvider({
          dataDirectory: this.dataDirectory,
          profile: this.profile,
          environment: {
            ...this.environment,
            // Where the packaged shell keeps its own CLI, so the agent provider
            // resolves without anything installed on the person's PATH.
            DSH_DESKTOP_EXEC_PATH: process.execPath,
            DSH_DESKTOP_RESOURCES_PATH: this.resourcesPath,
          },
          report: this.report,
        })
      }
      const url = await server.ensureStarted()
      // The framed origin must survive a restart: the application keeps its own
      // settings — the interface mode among them — in that origin's storage.
      writePanelPort(this.panelPortFile, url)
      settleFramedInterfaceMode(assertSender(event).webContents, url, this.report)
      this.shown = true
      return { url }
    })
    ipcMain.handle(BOT_PANEL_IPC.close, (event) => {
      assertSender(event)
      this.hide()
    })
  }

  /** Note that the page left the mode; the server keeps running for the next visit. */
  hide(): void {
    if (!this.shown) return
    this.shown = false
  }

  /** Release the server and its hop from the shell's quit path. */
  dispose(): void {
    this.shown = false
    this.server?.dispose()
  }
}
