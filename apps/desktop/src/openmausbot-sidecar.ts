/**
 * Launch OpenMausBot beside the Desktop shell as a separate application process.
 *
 * OpenMausBot is not a plugin: it is its own Electron application with its own main
 * process, `window.ogb` preload bridge, HTTP server (first free of 8799 / 18799 /
 * 28799) and windows. The shell therefore spawns the packaged payload staged at
 * `resources/runtime/openmausbot` (see `scripts/prepare-openmausbot-sidecar.ts`)
 * instead of loading it, and owns only its lifecycle and isolation.
 *
 * Isolation is what keeps the two applications from interfering: the payload gets
 * its own `OMB_DATA_DIR` and its own Electron `--user-data-dir`, so OpenMausBot's
 * sessions, single-instance lock, update consent and setup never read or write the
 * shell's data. No update consent exists in a fresh directory, so the bundled copy
 * never replaces its own bytes inside the shell's resources.
 */

import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Manifest format the launcher accepts; `scripts/prepare-openmausbot-sidecar.ts` writes it. */
const SIDECAR_FORMAT = 1

/** Payload directory inside the shipped runtime root. */
const SIDECAR_DIRECTORY = 'openmausbot'

/** Manifest filename written beside the payload. */
const SIDECAR_MANIFEST = 'sidecar.json'

/** Environment variable holding a development payload directory. */
const DEVELOPMENT_PAYLOAD_ENV = 'DSH_DESKTOP_OPENMAUSBOT_APP'

/** Environment variable carrying the payload's data directory. */
const PAYLOAD_DATA_ENV = 'OMB_DATA_DIR'

/** One staged payload, as the manifest and its directory describe it. */
export interface OpenMausBotSidecarDescriptor {
  /** Absolute payload directory. */
  readonly root: string
  /** Absolute executable path inside {@link root}. */
  readonly executablePath: string
  /** Arguments the launcher passes before its own. */
  readonly args: readonly string[]
  /** Payload version, for the settings surface and diagnostics. */
  readonly version: string
}

/** What the staging script records about one payload. */
export interface OpenMausBotSidecarManifest {
  readonly formatVersion: number
  readonly version: string
  readonly target: string
  readonly executable: string
  readonly args: readonly string[]
}

/**
 * Read and validate one payload manifest.
 * @param root - absolute payload directory.
 * @returns the parsed manifest, or undefined when it is absent, unreadable, or from another format.
 */
export function readSidecarManifest(root: string): OpenMausBotSidecarManifest | undefined {
  const path = join(root, SIDECAR_MANIFEST)
  if (!existsSync(path)) return undefined
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<OpenMausBotSidecarManifest>
    if (value.formatVersion !== SIDECAR_FORMAT) return undefined
    if (typeof value.version !== 'string' || typeof value.executable !== 'string') return undefined
    return {
      formatVersion: SIDECAR_FORMAT,
      version: value.version,
      target: typeof value.target === 'string' ? value.target : 'unknown',
      executable: value.executable,
      args: Array.isArray(value.args) ? value.args.filter((arg): arg is string => typeof arg === 'string') : [],
    }
  } catch {
    return undefined
  }
}

/**
 * Resolve the payload this installation carries.
 *
 * A packaged shell reads the payload staged beside its runtime; a development
 * launch reads the directory the packaging job would have staged, so the same
 * launch path works before an artifact exists. A build without the payload
 * resolves to undefined rather than throwing: the shell must start regardless.
 * @param options - packaged flag, `process.resourcesPath`, and the environment.
 * @returns the payload descriptor, or undefined when this build carries none.
 */
export function resolveOpenMausBotSidecar(options: {
  readonly packaged: boolean
  readonly resourcesPath: string
  readonly environment?: NodeJS.ProcessEnv
}): OpenMausBotSidecarDescriptor | undefined {
  const environment = options.environment ?? process.env
  const root = options.packaged
    ? join(options.resourcesPath, 'runtime', SIDECAR_DIRECTORY)
    : environment[DEVELOPMENT_PAYLOAD_ENV]?.trim()
  if (root === undefined || root === '') return undefined
  const manifest = readSidecarManifest(root)
  if (manifest === undefined) return undefined
  const executablePath = join(root, manifest.executable)
  if (!existsSync(executablePath)) return undefined
  return { root, executablePath, args: manifest.args, version: manifest.version }
}

/** Launch options shared by the shell and its tests. */
export interface OpenMausBotLaunchOptions {
  readonly descriptor: OpenMausBotSidecarDescriptor
  /** Directory the payload keeps all of its state in. */
  readonly dataDirectory: string
  /**
   * Environment the payload inherits; `undefined` means this process's own.
   * Optional members accept an explicit `undefined` because the shell builds the
   * options object with keys whose values depend on the platform.
   */
  readonly environment?: NodeJS.ProcessEnv | undefined
  /** Child-process factory; tests replace it to observe the spawn contract. */
  readonly spawnProcess?: typeof nodeSpawn | undefined
  /** Tree-terminating kill for platforms whose child outlives its parent's signal. */
  readonly killTree?: ((pid: number) => void) | undefined
  /** Diagnostic sink; defaults to the shell's stderr. */
  readonly report?: ((message: string) => void) | undefined
}

/**
 * One running OpenMausBot payload.
 *
 * The class never imports `electron`, so the launch contract is unit-testable
 * without a browser process; the shell decides when to start and stop it.
 */
export class OpenMausBotSidecar {
  private child: ChildProcess | undefined
  private starting = false

  /** @param options - payload, data directory, and the injected process facilities. */
  constructor(private readonly options: OpenMausBotLaunchOptions) {}

  /** Whether a payload process is currently running. */
  get running(): boolean {
    return this.child !== undefined
  }

  /**
   * Start the payload unless it is already running.
   * @returns true when this call started the process, false when it was already running.
   */
  start(): boolean {
    if (this.starting || this.child !== undefined) return false
    const { descriptor, dataDirectory } = this.options
    const spawnProcess = this.options.spawnProcess ?? nodeSpawn
    const environment = {
      ...(this.options.environment ?? process.env),
      // OpenMausBot resolves its own state root from this variable; pointing it at
      // the shell-owned directory keeps the two applications' sessions apart.
      [PAYLOAD_DATA_ENV]: dataDirectory,
    }
    this.starting = true
    try {
      const child = spawnProcess(
        descriptor.executablePath,
        [
          ...descriptor.args,
          // Electron's own switch: the payload's Chromium profile, caches and
          // single-instance lock live under the shell's data directory too.
          `--user-data-dir=${join(dataDirectory, 'chromium')}`,
        ],
        { env: environment, stdio: ['ignore', 'pipe', 'pipe'] },
      )
      this.child = child
      this.report(`openmausbot: started pid ${String(child.pid)} (version ${descriptor.version})`)
      // Both pipes are requested above, so the streams exist for every child this
      // class spawns; the payload's output is forwarded to the shell's diagnostics.
      child.stdout.on('data', (chunk: Buffer) => { this.report(`openmausbot: ${chunk.toString().trimEnd()}`) })
      child.stderr.on('data', (chunk: Buffer) => { this.report(`openmausbot: ${chunk.toString().trimEnd()}`) })
      child.on('error', (error: Error) => {
        this.report(`openmausbot: launch failed: ${error.message}`)
        this.child = undefined
      })
      child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
        this.child = undefined
        this.report(`openmausbot: exited (code ${String(code)}, signal ${String(signal)})`)
      })
      return true
    } finally {
      this.starting = false
    }
  }

  /**
   * Stop the payload. Safe to call when it was never started.
   *
   * Termination is requested synchronously so the `will-quit` handler can call it
   * while the shell is already tearing down; waiting on the payload's exit there
   * would hold the quit open on a process that may never acknowledge the signal.
   */
  stop(): void {
    const child = this.child
    if (child === undefined) return
    this.child = undefined
    const pid = child.pid
    if (this.options.killTree !== undefined && pid !== undefined) {
      this.options.killTree(pid)
      return
    }
    child.kill()
  }

  /** Forward one diagnostic line to the shell's sink. */
  private report(message: string): void {
    const sink = this.options.report ?? ((line: string) => { process.stderr.write(`${line}\n`) })
    sink(message)
  }
}
