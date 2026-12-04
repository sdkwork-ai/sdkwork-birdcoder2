/**
 * The shell's update coordinator, presented as the page's update host.
 *
 * The coordinator owns checking, downloading and installing one release
 * (`DesktopUpdateCoordinator`); the page's five update paths are its friends, so
 * both surfaces report one state. The two preferences the coordinator does not
 * own — automatic updates and the version whose notice was seen — are kept beside
 * the shell's own data, because they describe what the person turned on, not what
 * the release is doing.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { DesktopUpdateState } from '../ipc.ts'
import type { UpdaterHost, UpdaterState } from './updater-bridge.ts'

/** The coordinator surface this host drives. */
export interface UpdateCoordinatorLike {
  readonly state: DesktopUpdateState
  readonly revision: number
  check(manual?: boolean): Promise<DesktopUpdateState>
  download(version: string, revision?: number): Promise<DesktopUpdateState>
  install(version: string, revision?: number): Promise<DesktopUpdateState>
}

/** Preferences the page keeps, outside the release state. */
export interface UpdatePreferences {
  readonly automatic: boolean
  /** Version whose notice the person has seen. */
  readonly seen: string
}

/** The default preferences: automatic updates on, nothing seen yet. */
const DEFAULT_PREFERENCES: UpdatePreferences = { automatic: true, seen: '' }

/** Phases the page understands, mapped from the coordinator's own. */
const PHASE: Record<DesktopUpdateState['phase'], UpdaterState['status']> = {
  idle: 'idle',
  checking: 'checking',
  available: 'ready',
  downloading: 'downloading',
  verifying: 'downloading',
  installing: 'downloading',
  ready: 'ready',
  error: 'error',
}

/**
 * Present the coordinator's state in the page's words.
 * @param state - the coordinator's report.
 * @returns the page's view of it.
 */
export function toUpdaterState(state: DesktopUpdateState): UpdaterState {
  return {
    status: PHASE[state.phase],
    ...(state.version === undefined ? {} : { version: state.version }),
    ...(state.percent === undefined ? {} : { percent: state.percent }),
    ...(state.phase === 'error' && state.message !== undefined ? { reason: state.message } : {}),
  }
}

/**
 * Build the update host the panel drives.
 * @param coordinator - the shell's update coordinator.
 * @param preferencesFile - where the page's two preferences are kept.
 * @returns the host, and a notifier the shell calls when the state changes.
 */
export function createUpdaterHost(
  coordinator: UpdateCoordinatorLike,
  preferencesFile: string,
): { host: UpdaterHost; preferences: () => UpdatePreferences } {
  let preferences = readPreferences(preferencesFile)
  const host: UpdaterHost = {
    state: () => toUpdaterState(coordinator.state),
    check: async () => toUpdaterState(await coordinator.check(true)),
    install: async () => {
      const version = coordinator.state.version
      if (version === undefined) throw new Error('no downloaded release to install')
      await coordinator.install(version, coordinator.revision)
    },
    setAutomatic: (on) => {
      preferences = { ...preferences, automatic: on }
      writePreferences(preferencesFile, preferences)
      return Promise.resolve()
    },
    seen: (version) => {
      preferences = { ...preferences, seen: version }
      writePreferences(preferencesFile, preferences)
      return Promise.resolve()
    },
  }
  return { host, preferences: () => preferences }
}

/**
 * Read the saved preferences, or the defaults.
 * @param file - the preferences file.
 * @returns the preferences in effect.
 */
export function readUpdatePreferences(file: string): UpdatePreferences {
  return readPreferences(file)
}

/** Read the saved preferences, or the defaults. */
function readPreferences(file: string): UpdatePreferences {
  if (!existsSync(file)) return DEFAULT_PREFERENCES
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return DEFAULT_PREFERENCES
    const record = parsed as Record<string, unknown>
    return {
      automatic: record.automatic !== false,
      seen: typeof record.seen === 'string' ? record.seen : '',
    }
  } catch {
    return DEFAULT_PREFERENCES
  }
}

/**
 * Save the preferences.
 * @param file - the preferences file.
 * @param preferences - the values to keep.
 */
function writePreferences(file: string, preferences: UpdatePreferences): void {
  writeFileSync(file, `${JSON.stringify(preferences, undefined, 2)}\n`, 'utf8')
}
