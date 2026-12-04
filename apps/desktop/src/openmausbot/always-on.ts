/**
 * "Use this computer as an always-on home", as the application's own shell does it.
 *
 * One switch for a spare computer that keeps the person's bots running: it turns
 * on what the shell already has (open at login, the updater's quiet install) and
 * adds the one thing of its own — the machine stays awake while it has power.
 * Turning it off undoes only what turning it on changed: a login item the person
 * had set up before stays.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { powerSaveBlocker } from 'electron'

/** Electron's blocker type: keep the system from idle sleep, let the display go dark. */
const BLOCKER = 'prevent-app-suspension'

/** What the page reads. */
export interface AlwaysOnState {
  readonly on: boolean
  /** How updates install while it is on. */
  readonly updates: string
}

/** The saved switch. */
interface AlwaysOnRecord {
  readonly v: 1
  readonly on: boolean
  /** Turning it on added the login item. */
  readonly addedLogin: boolean
}

/** What the shell offers the switch. */
export interface AlwaysOnHost {
  /** Whether the app is registered to open at login right now. */
  readonly loginItem: () => boolean
  /** Add or remove that registration. */
  readonly setLoginItem: (on: boolean) => void
  /** Whether updates install themselves; the switch turns this on too. */
  readonly automaticUpdates: () => boolean
  readonly setAutomaticUpdates: (on: boolean) => Promise<void> | void
}

/** One blocker at a time, across restarts of the record. */
let blockerId: number | undefined

/**
 * Read the saved switch; anything unrecognised reads as off.
 * @param file - the record's path.
 * @returns the saved state.
 */
export function readAlwaysOn(file: string): AlwaysOnRecord {
  if (!existsSync(file)) return { v: 1, on: false, addedLogin: false }
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return { v: 1, on: false, addedLogin: false }
    const record = parsed as Record<string, unknown>
    if (record.v !== 1) return { v: 1, on: false, addedLogin: false }
    const on = record.on === true
    return { v: 1, on, addedLogin: on && record.addedLogin === true }
  } catch {
    return { v: 1, on: false, addedLogin: false }
  }
}

/**
 * Apply the saved switch to the machine, at launch.
 * @param file - the record's path.
 */
export function resumeAlwaysOn(file: string): void {
  if (readAlwaysOn(file).on) blockSleep()
}

/**
 * Turn the switch on or off.
 * @param file - the record's path.
 * @param on - the switch's new position.
 * @param host - what the shell can change.
 * @returns the state after the change.
 */
export async function setAlwaysOn(file: string, on: boolean, host: AlwaysOnHost): Promise<AlwaysOnState> {
  const before = readAlwaysOn(file)
  if (on) {
    const addedLogin = !host.loginItem()
    if (addedLogin) host.setLoginItem(true)
    if (!host.automaticUpdates()) await host.setAutomaticUpdates(true)
    blockSleep()
    save(file, { v: 1, on: true, addedLogin })
    return state(host)
  }
  // Undo only what turning it on changed.
  if (before.addedLogin) host.setLoginItem(false)
  releaseSleep()
  save(file, { v: 1, on: false, addedLogin: false })
  return state(host)
}

/**
 * The switch's current reading.
 * @param host - what the shell can read.
 * @returns the state the page shows.
 */
export function state(host: Pick<AlwaysOnHost, 'automaticUpdates'>): AlwaysOnState {
  return {
    on: blockerId !== undefined,
    updates: host.automaticUpdates() ? 'by-itself' : 'none',
  }
}

/** Keep the machine from idle sleep until the switch goes off. */
function blockSleep(): void {
  if (blockerId !== undefined) return
  blockerId = powerSaveBlocker.start(BLOCKER)
}

/** Let the machine sleep again. */
function releaseSleep(): void {
  if (blockerId === undefined) return
  try {
    powerSaveBlocker.stop(blockerId)
  } catch {
    // A blocker the system already ended needs no stopping.
  }
  blockerId = undefined
}

/** Save the record. */
function save(file: string, record: AlwaysOnRecord): void {
  writeFileSync(file, `${JSON.stringify(record)}\n`, 'utf8')
}
