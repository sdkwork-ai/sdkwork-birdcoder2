/**
 * The page's update controls, answered by the shell's own updater.
 *
 * The application drives updates through five paths (`update:check`,
 * `update:install`, `update:set-automatic`, `update:seen`, `update:state`). This
 * bridge delegates each one to the updater the shell already runs, so both
 * surfaces read and change one state — never a copy. A build whose shell has no
 * updater registers nothing, which the page reads as "no updates on this host".
 */
import type { IpcMain } from 'electron'

/** One update state as the page shows it. */
export interface UpdaterState {
  readonly status: 'idle' | 'checking' | 'downloading' | 'ready' | 'up-to-date' | 'error'
  /** Version the update would install, when one is known. */
  readonly version?: string | undefined
  /** Progress of a download in flight, 0–100. */
  readonly percent?: number | undefined
  /** Why the last attempt failed, when it did. */
  readonly reason?: string | undefined
}

/** What the bridge needs from the shell's updater. */
export interface UpdaterHost {
  /** Ask the feed whether a newer release exists. */
  check(): Promise<UpdaterState>
  /** Install the downloaded release and restart. */
  install(): Promise<void>
  /** Remember whether updates install themselves. */
  setAutomatic(on: boolean): Promise<void>
  /** Record that the person has seen this version's notice. */
  seen(version: string): Promise<void>
  /** The state right now. */
  state(): UpdaterState
}

/** Channels the page calls; each one is registered only with a host. */
const CHANNELS = {
  check: 'update:check',
  install: 'update:install',
  automatic: 'update:set-automatic',
  seen: 'update:seen',
  state: 'update:state',
} as const

/**
 * Register the update channels.
 * @param options - the shell's updater, and the registrar the caller supplies.
 * @returns a disposer that removes every channel.
 */
export function registerUpdaterBridge(options: {
  readonly host: UpdaterHost
  readonly handle: Pick<IpcMain, 'handle' | 'removeHandler'>['handle'] | ((channel: string, listener: (...args: unknown[]) => unknown) => void)
  readonly remove?: (channel: string) => void
}): () => void {
  const handle = options.handle as (channel: string, listener: (...args: unknown[]) => unknown) => void
  const host = options.host
  const handlers: Array<[string, (...args: unknown[]) => unknown]> = [
    [CHANNELS.check, () => host.check()],
    [CHANNELS.install, async () => { await host.install() }],
    [CHANNELS.automatic, async (_event, on) => { await host.setAutomatic(on === true) }],
    [CHANNELS.seen, async (_event, version) => { if (typeof version === 'string') await host.seen(version) }],
    [CHANNELS.state, () => host.state()],
  ]
  for (const [channel, listener] of handlers) handle(channel, listener)
  return () => {
    for (const [channel] of handlers) options.remove?.(channel)
  }
}
