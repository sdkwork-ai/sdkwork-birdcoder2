/**
 * The server child the shell owns, and the capability contract that makes the
 * panel's view the application's own window.
 *
 * OpenMausBot's desktop integration is a server child plus a window that loads
 * that server's origin. The packaged application's server trusts exactly one
 * client — the session carrying the owner capability its main process hands it
 * over IPC — and blocks every other session, which is why a foreign view lands on
 * the pairing page. Starting the server from here makes this shell that owner:
 * the server runs in its self-hosted mode, where a loopback request *is* the
 * owner, so the view shows the application itself.
 *
 * The application ships that server as a plain Node entry, so the child is
 * forked with `ELECTRON_RUN_AS_NODE` — the packaged Electron binary would
 * otherwise start a second application instead of the script.
 */

import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { utilityProcess } from 'electron'
import { OpenMausBotProxy } from './proxy.ts'

/** Header the application's server reads as the desktop owner. */
export const OWNER_HEADER = 'X-OpenMausBot-Desktop-Owner'

/** Message type carrying the owner capability to the server child. */
const OWNER_MESSAGE = 'openmausbot:desktop-mutation-token'

/** How long the first start may take before the panel reports the application as absent. */
const READY_TIMEOUT_MS = 120_000

/** How often the readiness probe asks the server for its configuration. */
const READY_POLL_MS = 400

/**
 * States the person can fix, recognized from the child's own diagnostics.
 *
 * A data directory is leased to one instance at a time, and the start allocates
 * its ports up front: either refusal must be reported as that state, not as a
 * start that never answered.
 */
const REFUSALS: readonly { readonly pattern: RegExp; readonly reason: string }[] = [
  {
    pattern: /lease|already running/i,
    reason: 'another OpenMausBot instance owns this data directory; quit it and open Bot again',
  },
  {
    pattern: /EADDRINUSE|address already in use/i,
    reason: 'the embedded server could not bind its port',
  },
]

/**
 * The child process surface this module uses.
 *
 * `utilityProcess` is the point: the application's server reads its owner
 * capability from Electron's private parent port, which only a utility process
 * supplies. A plain `child_process.fork` runs the same script but has no such
 * port, so the capability is dropped and every request stays unauthorized — the
 * pairing page. The interface stays minimal so tests can stand in for it.
 */
export interface ServerChild {
  readonly pid?: number | undefined
  postMessage(message: unknown): void
  kill(): boolean
  on(event: 'exit', listener: (code: number) => void): void
  readonly stdout: NodeJS.ReadableStream | null
  readonly stderr: NodeJS.ReadableStream | null
}

/** A child-process factory; tests replace it to observe the launch contract. */
export type ForkChild = (entry: string, environment: NodeJS.ProcessEnv) => ServerChild

/** Launch dependencies, all injectable so the module is testable without a child. */
export interface OpenMausBotServerOptions {
  /** Server entry from `locate.ts`. */
  readonly entry: string
  /** Directory the server keeps all of its state in. */
  readonly dataDirectory: string
  /** Built UI directory the server serves; the application's shell passes its own `ui`. */
  readonly staticDirectory: string
  /** Inherited environment. */
  readonly environment: NodeJS.ProcessEnv
  /** Diagnostics sink; defaults to the shell's stderr. */
  readonly report?: ((line: string) => void) | undefined
  /** Fork override; defaults to a real `ELECTRON_RUN_AS_NODE` fork. */
  readonly forkChild?: ForkChild | undefined
  /** Free-port allocator; defaults to asking the operating system. */
  readonly allocatePort?: (() => Promise<number>) | undefined
  /**
   * Loopback port the panel's framed origin should use, so the application's
   * storage under that origin survives a restart. Omitted asks for a free port.
   */
  readonly panelPort?: number | undefined
}

/**
 * The default launch: an Electron utility process.
 *
 * It is the only child kind with `process.parentPort`, which is where the server
 * reads the owner capability; it is also a plain Node process, so the
 * application's server runs unchanged.
 */
const defaultFork: ForkChild = (entry, environment) =>
  utilityProcess.fork(entry, [], { env: environment, stdio: 'pipe', serviceName: 'openmausbot' })

/**
 * Ask the operating system for one free loopback port.
 * @returns the port number, released before the server binds it.
 */
async function operatingSystemPort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const probe = createServer()
    probe.unref()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      probe.close(() => { if (port > 0) resolve(port); else reject(new Error('openmausbot: no free port')) })
    })
  })
}

/** One embedded server process. */
export class OpenMausBotServer {
  private child: ServerChild | undefined
  private starting: Promise<string> | undefined
  private ownerToken: string | undefined
  /** The hop the page frames; started with the child and closed with it. */
  private proxy: OpenMausBotProxy | undefined
  /** First line that explains why the child refused to serve, when it did. */
  private refusal: string | undefined

  /** @param options - server entry, data directory, and the injected process facilities. */
  constructor(private readonly options: OpenMausBotServerOptions) {}

  /** The origin the Bot page frames, once the server and its hop are up. */
  get url(): string | undefined {
    return this.proxy?.url
  }

  /**
   * The owner capability the view must present, once the server is up.
   *
   * The application's server accepts exactly one client without a session: the
   * one carrying this header on a request to its own port. Its desktop shell
   * mints the value and hands it to the child over IPC; so does this module.
   */
  get token(): string | undefined {
    return this.ownerToken
  }

  /**
   * Start the server if it is not running, and wait for it to answer.
   *
   * Concurrent callers share one start: the panel mounts once per visit, and a
   * second launch while the first settles would race the same data directory.
   * @returns the origin the panel should load.
   * @throws If the server never answers before the deadline.
   */
  async ensureStarted(): Promise<string> {
    const running = this.url
    if (running !== undefined) return running
    this.starting ??= this.start()
    try {
      return await this.starting
    } catch (error) {
      this.starting = undefined
      throw error
    }
  }

  /** Stop the server; a later `ensureStarted` starts a fresh one. */
  stop(): void {
    const child = this.child
    this.child = undefined
    this.starting = undefined
    this.proxy?.stop()
    this.proxy = undefined
    if (child === undefined) return
    try {
      // The server supervises bots and helper processes; a Windows kill must
      // reach the whole tree, so it goes through `taskkill` there.
      if (process.platform === 'win32' && child.pid !== undefined) {
        process.kill(child.pid, 'SIGKILL')
        return
      }
      // A utility process takes no signal argument; its `kill` terminates it.
      child.kill()
    } catch {
      // Already gone; nothing is left to stop.
    }
  }

  /** Release the server from the shell's quit path. */
  dispose(): void {
    this.stop()
  }

  /** Fork the server, wait for it, and keep its lifetime tied to the shell's. */
  private async start(): Promise<string> {
    const allocate = this.options.allocatePort ?? operatingSystemPort
    const port = await allocate()
    const webhookPort = await allocate()
    const forkChild = this.options.forkChild ?? defaultFork
    const environment: NodeJS.ProcessEnv = {
      ...this.options.environment,
      OMB_DATA_DIR: this.options.dataDirectory,
      // Without a UI directory the server has no page to serve and answers with
      // `no route: GET /`.
      OMB_STATIC_DIR: this.options.staticDirectory,
      // Ports are allocated per start so the embedded instance never competes
      // with an installed application for its fixed 8799 default.
      OMB_PORT: String(port),
      OMB_WEBHOOK_PORT: String(webhookPort),
    }
    const child = forkChild(this.options.entry, environment)
    this.child = child
    // The capability reaches the child over Electron's parent port, before it
    // answers anything: the shell's view is only the owner while the server holds
    // this exact token.
    this.ownerToken = randomBytes(32).toString('base64url')
    child.postMessage({ type: OWNER_MESSAGE, token: this.ownerToken, companionToken: null })
    child.stdout?.on('data', (chunk: Buffer) => { this.report(`openmausbot: ${chunk.toString().trimEnd()}`) })
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trimEnd()
      this.report(`openmausbot: ${text}`)
      // A data directory is leased to one instance at a time, and the port list
      // is fixed per start: either refusal is a state the person can fix, so it
      // is reported as that state instead of as a start that timed out.
      if (this.refusal === undefined) this.refusal = REFUSALS.find(entry => entry.pattern.test(text))?.reason
    })
    let exited = false
    child.on('exit', (code) => {
      exited = true
      this.child = undefined
      this.ownerToken = undefined
      this.starting = undefined
      this.proxy?.stop()
      this.proxy = undefined
      this.report(`openmausbot: server exited (code ${String(code)})`)
    })
    const served = await this.waitUntilServing(port, () => exited || this.refusal !== undefined)
    if (!served) {
      this.stop()
      if (this.refusal !== undefined) {
        const refusal = this.refusal
        this.refusal = undefined
        throw new Error(`openmausbot: ${refusal}`)
      }
      throw new Error('openmausbot: the server did not answer in time')
    }
    // The page cannot frame the server's own origin: that server refuses framing
    // and reads a framed browser as a foreign client. The hop owns the origin the
    // page frames, so every request arrives as the desktop owner's.
    const proxy = new OpenMausBotProxy({
      upstream: new URL(`http://127.0.0.1:${String(port)}`),
      ownerHeader: OWNER_HEADER,
      ownerToken: this.ownerToken ?? '',
      ...(this.options.panelPort === undefined ? {} : { port: this.options.panelPort }),
      ...(this.options.report === undefined ? {} : { report: this.options.report }),
    })
    this.proxy = proxy
    return await proxy.start()
  }

  /**
   * Wait until the server answers its configuration route.
   * @param port - loopback port the server binds.
   * @param child - the server child, whose exit ends the wait immediately.
   * @returns true once the server answers, false when it never did.
   */
  private async waitUntilServing(port: number, exited: () => boolean): Promise<boolean> {
    const deadline = Date.now() + READY_TIMEOUT_MS
    while (Date.now() < deadline) {
      if (exited()) return false
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/config`, {
          redirect: 'error',
          credentials: 'omit',
          signal: AbortSignal.timeout(3_000),
        })
        if (response.ok) return true
      } catch {
        // Not listening yet, or still running its first-start checks.
      }
      await new Promise<void>((resolve) => { setTimeout(resolve, READY_POLL_MS) })
    }
    return false
  }

  /** Forward one diagnostic line to the shell's sink. */
  private report(line: string): void {
    const sink = this.options.report ?? ((text: string) => { process.stderr.write(`${text}\n`) })
    sink(line)
  }
}
