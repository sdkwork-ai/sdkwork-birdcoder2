/**
 * OpenMausBot, embedded as one self-contained module.
 *
 * The module owns everything the application needs to appear inside this shell:
 * where its payload lives (`locate.ts`), its server child and the owner
 * capability that makes the shell its owner (`server.ts`), the native view that
 * shows its UI over the frame's centre column (`view.ts`), and the IPC the Bot
 * mode page drives (`bridge.ts`). The shell only constructs this class, hands it
 * one sender assertion, and disposes it on quit — no other file knows how
 * OpenMausBot starts.
 *
 * Why a native view: the application refuses framing, so an `<iframe>` can only
 * ever show its pairing page or nothing. Why the shell starts the server: the
 * packaged application's server trusts exactly one client (the one carrying the
 * owner capability from its own main process) and blocks every other session, so
 * a view attached to somebody else's server stays unauthenticated. Running the
 * server from here makes this shell the owner, and a self-hosted server trusts
 * its loopback caller — the panel shows the application itself.
 * @module @deepseek-ai/dsh-desktop/openmausbot
 */

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, type BrowserWindow, type IpcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { BOT_PANEL_IPC, readSessionToken, viewBounds, type BotPanelOpened } from './bridge.ts'
import { OPENMAUSBOT_RESOURCES_ENV, resolveDataDirectory, resolveResources, resolveStaticDirectory, serverEntryFor } from './locate.ts'
import { OpenMausBotServer } from './server.ts'
import { seedBirdCoderProvider } from './seed.ts'
import { syncComposedProviders } from './provider-sync.ts'
import { useOwnBrowserForLocalBots } from './bot-settings.ts'
import { LOCAL_COMPUTER_GRANT, startLocalComputer, stopLocalComputer } from './cua.ts'
import { clearProviderKeys, instanceForSlot, saveProviderKey } from './credentials.ts'
import { registerDesktopBridge } from './obg-bridge.ts'
import { markNoticeSeen, markNoticeShown, readNoticeState } from './notices.ts'
import { resumeAlwaysOn, setAlwaysOn, state } from './always-on.ts'
import { readUpdatePreferences } from './updater-host.ts'
import { registerUpdaterBridge, type UpdaterHost, type UpdaterState } from './updater-bridge.ts'
export { createUpdaterHost, toUpdaterState } from './updater-host.ts'
export type { UpdateCoordinatorLike } from './updater-host.ts'
import { BIRDCODER_BRAND, resolveBotBrandProfile, type BotBrandProfile, type ShellBrandFacts } from './profile.ts'
import { OpenMausBotView } from './view.ts'

/**
 * Today as `YYYY-MM-DD`, in the machine's own calendar.
 * @returns the day the notice record refers to.
 */
function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export { BOT_PANEL_IPC, readSessionToken, viewBounds } from './bridge.ts'
export type { BotPanelBridge, BotPanelOpened, ViewBounds } from './bridge.ts'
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
  /** The primary application window the view belongs to. */
  readonly owner: () => BrowserWindow | undefined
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
  /** Built desktop-bridge preload (preload-ogb.cjs), when the build carries one. */
  readonly preload?: string | undefined
  /** The shell's updater; the page's update controls exist only when it does. */
  readonly updater?: UpdaterHost | undefined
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
  private readonly view: OpenMausBotView
  /** Where the application keeps its state; resolved once, shared by seeding and the server. */
  private readonly dataDirectory: string | undefined
  /** The launch environment, consulted when a provider command is resolved. */
  private readonly environment: NodeJS.ProcessEnv
  /** Whether this process is a packaged build; it decides how an absent payload is explained. */
  private readonly packaged: boolean
  /** `process.resourcesPath`, where a packaged shell keeps its own CLI. */
  private readonly resourcesPath: string
  /** The brand this integration presents; the shell supplies its own facts. */
  private readonly profile: BotBrandProfile
  /** Composition layers this product states its routes in, most specific last. */
  private readonly routeFiles: readonly string[]
  /** IPC bus, kept so an updater attached later can register its channels. */
  private ipcMain: IpcMain | undefined
  /** Whether the page's update channels are registered. */
  private updaterRegistered = false
  /** The shell's updater, attached once the shell builds one. */
  private updater: UpdaterHost | undefined
  /** The shell's primary window, which the bridge's dialogs belong to. */
  private readonly ownerWindow: () => BrowserWindow | undefined
  /** The application's resources, where its own capability payloads live. */
  private readonly applicationResources: string | undefined
  /** Diagnostic sink, shared by every part of the module. */
  private readonly report: (message: string) => void
  /** The origin the panel currently shows, for pp.ownPage. */
  private panelUrl: string | undefined
  /**
   * The notice record, kept beside the shell's data, or empty when the shell has
   * no user-data directory to keep it in.
   */
  private readonly notices = {
    state: () => {
      const file = this.noticesFile
      return file === undefined ? { seen: [], shownToday: false } : readNoticeState(file, today())
    },
    seen: (id: string) => {
      const file = this.noticesFile
      return file === undefined ? { seen: [], shownToday: false } : markNoticeSeen(file, id, today())
    },
    shown: () => {
      const file = this.noticesFile
      if (file === undefined) return false
      const before = readNoticeState(file, today())
      if (before.shownToday) return false
      markNoticeShown(file, today())
      return true
    },
  }

  /** A chat link received before the page could take it. */
  private pendingChatLink: string | null = null
  /** Where the always-on home record lives. */
  private readonly alwaysOnFile: string | undefined
  /** Where the notice record lives. */
  private readonly noticesFile: string | undefined
  /** Where the update preferences live, so the always-on switch can read them. */
  private readonly updatePreferencesFile: string
  /** Whether the last grant attempt handed this computer to the server. */
  private thisComputerGranted = false
  /**
   * The document that owns the panel right now.
   *
   * A native view outlives the page that opened it, so a reload, a crash or a
   * navigation of that document would leave the view attached above whatever the
   * shell shows next. The first open binds the sender here and closes the view
   * when that document goes away.
   */
  private watchedPage: WebContents | undefined
  /**
   * Bumped by every open and every close.
   *
   * Opening waits on the server, the provider seed and the first navigation; a
   * close that arrives in one of those gaps must win, so each step re-reads this
   * and gives up rather than attaching a view nobody owns.
   */
  private panelGeneration = 0
  private shown = false

  /**
   * The server generation this shell last handed this computer to.
   *
   * The capability belongs to one server child: a restarted server is a new process
   * that has to be told again, while a panel that is merely reopened must not restart
   * the driver. Recording the owner capability that accepted the grant is what tells
   * the two apart.
   */
  private grantedForToken: string | undefined
  /** Whether the grant currently in flight is the only one. */
  private granting: Promise<{ available: boolean; reason?: string }> | undefined

  /** @param options - payload locations, data directory, owner window, and diagnostics. */
  constructor(options: OpenMausBotRuntimeOptions) {
    this.environment = options.environment
    this.packaged = options.packaged
    this.ownerWindow = options.owner

    this.resourcesPath = options.resourcesPath
    this.report = options.report ?? ((line: string) => { console.warn(line) })
    this.routeFiles = options.routeFiles ?? []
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
      // A development lane keeps its own workspace: the application leases a data
      // directory to one process, so a packaged build and a dev lane sharing
      // `~/.openmausbot` would make whichever starts second refuse to open.
      : resolveDataDirectory({
        userData: options.userData,
        environment: options.environment,
        separate: !options.packaged,
        // The shipped brand keeps the workspace shared with an installed
        // OpenMausBot; another brand owns a separate directory inside its own
        // userData so two installed brands never contend for the lease.
        ...(options.packaged && this.profile.key !== BIRDCODER_BRAND.key
          ? { name: `openmausbot-${this.profile.key}` }
          : {}),
      })
    this.applicationResources = resources
    this.server = resources === undefined || this.dataDirectory === undefined ? undefined : new OpenMausBotServer({
      entry: serverEntryFor(resources),
      staticDirectory: resolveStaticDirectory(resources, options.environment),
      dataDirectory: this.dataDirectory,
      environment: options.environment,
      report: options.report,
    })
    this.view = new OpenMausBotView(options.owner, options.environment, options.preload)
    this.noticesFile = join(options.userData, 'openmausbot-notices.json')
    this.alwaysOnFile = join(options.userData, 'always-on-home.json')
    this.updatePreferencesFile = join(options.userData, 'openmausbot-update-prefs.json')
    resumeAlwaysOn(this.alwaysOnFile)
  }

  /** Whether this installation carries an application to embed at all. */
  get available(): boolean {
    return this.server !== undefined
  }

  /**
   * Why this installation has no application to embed.
   *
   * The Bot panel repeats this line verbatim, and each case is fixed by something else:
   * a payload the environment names that does not resolve, a package built without a
   * payload, and a development lane that has neither. Reporting only the last one sends
   * the person looking for the wrong fix.
   * @returns the diagnostic the panel shows for an absent application.
   */
  private absenceReason(): string {
    const named = (this.environment[OPENMAUSBOT_RESOURCES_ENV] ?? '').trim()
    if (named !== '') {
      return `openmausbot: ${OPENMAUSBOT_RESOURCES_ENV} names no application (${named}); `
        + 'expected <dir>/server/desktop-entry.mjs or <dir>/resources/server/desktop-entry.mjs'
    }
    if (this.packaged) {
      return 'openmausbot: this build carries no application payload (resources/runtime/openmausbot); '
        + `rebuild it with the pinned OpenMausBot checkout present, or set ${OPENMAUSBOT_RESOURCES_ENV} to a built payload`
    }
    return 'openmausbot: no OpenMausBot application found; install the application, or set '
      + `${OPENMAUSBOT_RESOURCES_ENV} to a built payload`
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
    this.ipcMain = ipcMain
    // The page's desktop bridge, answered by this shell.

    registerDesktopBridge({
      owner: this.ownerWindow,
      thisComputer: () => this.thisComputerGranted,
      // An explicit enable is the person asking for it: never answer it from the
      // cached grant, which may be the "off" they set earlier.
      enableThisComputer: () => this.grantThisComputer({ force: true }),
      disableThisComputer: () => this.withdrawThisComputer(),
      ownPage: () => this.panelUrl,
      saveKey: (slot, value) => this.saveProviderKey(slot, value),
      resetKeys: () => this.resetProviderKeys(),
      notices: this.notices,
      takeChatLink: () => {
        const link = this.pendingChatLink
        this.pendingChatLink = null
        return link
      },
      alwaysOn: {
        state: () => this.alwaysOnState(),
        set: (on: boolean) => this.setAlwaysOnHome(on),
      },
      notifyOpened: (note) => { this.view.send('desktop-notifications:open', note) },
    })
    ipcMain.handle(BOT_PANEL_IPC.open, async (event, bounds: unknown, session: unknown): Promise<BotPanelOpened> => {
      assertSender(event)
      const generation = ++this.panelGeneration
      this.watchPage(event.sender)
      // The page reports the session it just established; seeding reads it ahead of
      // the mirrored file so the first open after sign-in is already authenticated.
      const sessionToken = readSessionToken(session)
      const server = this.server
      if (server === undefined) throw new Error(this.absenceReason())
      // Before the child starts: the application reads its providers at boot.
      if (this.dataDirectory !== undefined) {
        // The embedded server creates its data directory only after boot, while
        // seeding writes config.json before that child starts. A first run has no
        // directory yet, so create it here rather than failing on config.json.tmp.
        mkdirSync(this.dataDirectory, { recursive: true })
        // Keep every bot where it can actually work in this shell, then mirror
        // this product's own routes beside the brand provider.
        useOwnBrowserForLocalBots(this.dataDirectory, this.report)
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
        this.assertCurrent(generation)
        await seedBirdCoderProvider({
          dataDirectory: this.dataDirectory,
          profile: this.profile,
          environment: {
            ...this.environment,
            ...(sessionToken === undefined ? {} : { [this.profile.tokenEnv]: sessionToken }),
            // Where the packaged shell keeps its own CLI, so the agent provider
            // resolves without anything installed on the person's PATH.
            DSH_DESKTOP_EXEC_PATH: process.execPath,
            DSH_DESKTOP_RESOURCES_PATH: this.resourcesPath,
          },
          report: this.report,
        })
        this.assertCurrent(generation)
      }
      const url = await server.ensureStarted()
      this.assertCurrent(generation)
      const token = server.token
      if (token === undefined) throw new Error('openmausbot: the server holds no owner capability')
      // Deliberately not awaited: this computer is a capability the page reports and
      // can retry, so discovering it must never hold the panel behind a native driver
      // that may take seconds — or the full timeout — to answer. The promise is kept
      // alive so a rejection is reported rather than lost.
      void this.grantThisComputer().catch((error: unknown) => {
        this.report(`openmausbot: this computer failed to start (${error instanceof Error ? error.message : String(error)})`)
      })
      await this.view.open(new URL(url), viewBounds(bounds), token)
      // A close during the load already removed the view and this call returned;
      // it must not leave `shown` claiming a panel the person dismissed.
      this.assertCurrent(generation)
      this.panelUrl = url
      this.shown = true
      return { url }
    })
    ipcMain.handle(BOT_PANEL_IPC.bounds, (event, bounds: unknown) => {
      assertSender(event)
      this.view.setBounds(viewBounds(bounds))
    })
    ipcMain.handle(BOT_PANEL_IPC.visible, (event, visible: unknown) => {
      assertSender(event)
      // A native view paints above the page, so the page conceals it while one
      // of its own overlays is over the column and restores it afterwards.
      this.view.setVisible(visible === true)
    })
    ipcMain.handle(BOT_PANEL_IPC.capture, async (event): Promise<string> => {
      assertSender(event)
      // The page stamps this frame under an overlay that needs the view out of
      // the way, so the column keeps its picture instead of going blank.
      return await this.view.capture()
    })
    ipcMain.handle(BOT_PANEL_IPC.close, (event) => {
      assertSender(event)
      this.hide()
    })
  }

  /** Remove the view; the server keeps running so the next visit is instant. */
  hide(): void {
    // Unconditional: a close can arrive while the first open is still starting
    // the server, before `shown` is set. Dropping it there leaves the view to be
    // attached afterwards with no page left to close it.
    this.panelGeneration += 1
    this.shown = false
    // Conceal, never destroy: leaving Bot mode and coming back must show the same
    // conversation rather than reload the application from its server.
    this.view.hide()
  }

  /**
   * Abandon an open whose panel was closed while it waited.
   * @param generation - the open's generation, captured before its first await.
   * @throws If a close or a newer open superseded this one.
   */
  private assertCurrent(generation: number): void {
    if (generation === this.panelGeneration) return
    throw new Error('openmausbot: the Bot panel closed while it opened')
  }

  /**
   * Close the view when the document that opened it goes away.
   *
   * A native view outlives a renderer reload: nothing in the new document knows
   * it exists, so it would keep painting above the shell at its last rectangle.
   * @param page - the product page's web contents.
   */
  private watchPage(page: WebContents): void {
    if (this.watchedPage === page) return
    this.watchedPage = page
    page.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.hide()
    })
    page.on('render-process-gone', () => { this.hide() })
    page.once('destroyed', () => {
      if (this.watchedPage === page) this.watchedPage = undefined
      this.hide()
    })
  }

  /** Release the view and the server from the shell's quit path. */
  dispose(): void {
    this.panelGeneration += 1
    this.shown = false
    void stopLocalComputer()
    this.view.dispose()
    this.server?.dispose()
  }

  /**
   * Hand this computer to the embedded server, the way the application's own
   * desktop process does, and answer whether it is usable now.
   * @returns the capability the page reports for this computer.
   */
  private async grantThisComputer(
    options: { readonly force?: boolean } = {},
  ): Promise<{ available: boolean; reason?: string }> {
    const force = options.force === true
    const resources = this.applicationResources
    const server = this.server
    if (resources === undefined || server === undefined) return { available: false, reason: 'no application payload' }
    // One grant per server child, and one attempt at a time: reopening the panel must
    // not restart the driver, and two callers (the open handler and the page's own
    // status probe) must not race for the same pipe.
    const token = server.token
    if (!force && token !== undefined && this.grantedForToken === token) return { available: this.thisComputerGranted }
    if (this.granting !== undefined) return await this.granting
    const attempt = this.grantOnce(resources, server, token)
    this.granting = attempt
    try {
      return await attempt
    } finally {
      this.granting = undefined
    }
  }

  /**
   * Start this computer and hand it to one server child.
   * @param resources - the application payload the driver and SDK come from.
   * @param server - the server child that receives the capability.
   * @param token - that child's owner capability, recorded once the grant landed.
   * @returns the capability the page reports for this computer.
   */
  private async grantOnce(
    resources: string,
    server: OpenMausBotServer,
    token: string | undefined,
  ): Promise<{ available: boolean; reason?: string }> {
    const granted = await startLocalComputer(resources, this.profile.key)
    const delivered = server.post('connection' in granted
      ? { type: LOCAL_COMPUTER_GRANT, connection: granted.connection }
      : { type: LOCAL_COMPUTER_GRANT, connection: { mode: 'unavailable', reason: granted.reason } })
    this.thisComputerGranted = delivered && 'connection' in granted
    // Only a delivered grant belongs to this child; a failed start stays retryable.
    this.grantedForToken = delivered ? token : undefined
    if (!delivered) this.report('openmausbot: this computer could not be handed to the server')
    else if ('reason' in granted) this.report(`openmausbot: this computer is unavailable (${granted.reason})`)
    return 'connection' in granted
      ? { available: this.thisComputerGranted }
      : { available: false, reason: granted.reason }
  }

  /**
   * Attach the shell's updater, so the page's update controls reach it.
   * @param host - the coordinator, presented as the page's update host.
   */
  attachUpdater(host: UpdaterHost): void {
    this.updater = host
    const ipcMain = this.ipcMain
    if (ipcMain === undefined || this.updaterRegistered) return
    this.updaterRegistered = true
    registerUpdaterBridge({
      host,
      handle: (channel: string, listener: Parameters<typeof ipcMain.handle>[1]) => { ipcMain.handle(channel, listener) },
      remove: (channel: string) => { ipcMain.removeHandler(channel) },
    })
  }

  /**
   * Show one update state in the panel.
   * @param state - what the shell's updater reports now.
   */
  showUpdateState(state: UpdaterState): void {
    if (this.updater === undefined) return
    this.view.send('update:state', state)
  }

  /** Take this computer back from the embedded server. */
  private async withdrawThisComputer(): Promise<void> {
    await stopLocalComputer()
    this.thisComputerGranted = false
    // The person switched it off. The grant stays recorded against this server so
    // reopening the panel does not quietly start the driver again; only the page's
    // explicit enable gesture asks for it back.
    this.server?.post({ type: LOCAL_COMPUTER_GRANT, connection: { mode: 'unavailable', reason: 'turned off by the person' } })
  }

  /**
   * Save one provider key the page received.
   * @param slot - the instance the page named.
   * @param value - the key as entered.
   * @returns whether the key was stored.
   */
  private saveProviderKey(slot: string, value: string): boolean {
    const dataDirectory = this.dataDirectory
    const instance = instanceForSlot(slot)
    if (dataDirectory === undefined || instance === undefined) return false
    const saved = saveProviderKey(dataDirectory, instance, value)
    // The application reads its instances at boot; the key applies on the next open.
    if (saved) this.server?.stop()
    return saved
  }

  /**
   * Forget every saved provider key.
   * @returns how many instances were cleared.
   */
  private resetProviderKeys(): number {
    const dataDirectory = this.dataDirectory
    if (dataDirectory === undefined) return 0
    const cleared = clearProviderKeys(dataDirectory)
    if (cleared > 0) this.server?.stop()
    return cleared
  }

  /**
   * Hand one chat link to the page, or keep it for the page's first listener.
   * @param link - the deep link the shell received.
   */
  openChatLink(link: string): void {
    if (this.shown) {
      this.view.send('chat-link', link)
      return
    }
    this.pendingChatLink = link
  }

  /**
   * The always-on home switch's reading.
   * @returns the state the page shows.
   */
  private alwaysOnState(): { on: boolean; updates: string } {
    return state({ automaticUpdates: () => true })
  }

  /**
   * Turn the always-on home switch on or off.
   * @param on - the switch's new position.
   * @returns the state after the change.
   */
  private async setAlwaysOnHome(on: boolean): Promise<{ on: boolean; updates: string }> {
    const file = this.alwaysOnFile
    if (file === undefined) return { on: false, updates: 'none' }
    return await setAlwaysOn(file, on, {
      loginItem: () => app.getLoginItemSettings().openAtLogin,
      setLoginItem: (next) => { app.setLoginItemSettings({ openAtLogin: next }) },
      automaticUpdates: () => readUpdatePreferences(this.updatePreferencesFile).automatic,
      setAutomaticUpdates: async (next) => { await this.updater?.setAutomatic(next) },
    })
  }
}
