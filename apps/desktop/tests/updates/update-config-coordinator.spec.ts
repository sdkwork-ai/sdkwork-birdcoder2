import { EventEmitter } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppUpdater } from 'electron-updater'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  createUpdateConfigSource,
  UPDATE_TARGET_SCHEMA_VERSION,
} from '../../src/updates/config/index.ts'
import type { DesktopUpdateState } from '../../src/ipc.ts'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('electron-updater', () => ({
  default: { autoUpdater: { autoDownload: true, autoInstallOnAppQuit: true } },
}))

const { DesktopUpdateCoordinator } = await import('../../src/update-coordinator.ts')

const PRODUCT = 'birdcoder-desktop'

function targetDocument(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: UPDATE_TARGET_SCHEMA_VERSION,
    productKey: PRODUCT,
    appId: 'app-uuid',
    platform: 'windows',
    architecture: 'x64',
    supported: true,
    enabled: true,
    comingSoon: false,
    deliveryKind: 'installer',
    updateStandard: 'electron-updater',
    provider: 'deployments',
    channel: 'beta',
    allowedChannels: ['stable', 'beta'],
    currentVersion: '1.4.0',
    manifestUrl: `https://api.birdcoder.com/app/v3/api/updates/feed/${PRODUCT}/windows/x64/beta.yml`,
    minimumSupportedVersion: '1.2.0',
    forceUpdate: false,
    allowPrerelease: true,
    allowDowngrade: false,
    checkIntervalMinutes: 240,
    rolloutPercentage: 100,
    rolloutState: 'active',
    revision: 'rev-1',
    ...overrides,
  }
}

async function fixture(document: Record<string, unknown>) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-update-coordinator-backend-'))
  onTestFinished(async () => {
    const { rm } = await import('node:fs/promises')
    await rm(directory, { recursive: true, force: true })
  })
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(document), { status: 200 }))
  const source = createUpdateConfigSource({
    configUrl: 'https://api.birdcoder.com/app/v3/api/updates/config',
    productKey: PRODUCT,
    platform: 'windows',
    architecture: 'x64',
    allowedHosts: ['api.birdcoder.com'],
    cachePath: join(directory, 'update-config.json'),
    installIdPath: join(directory, 'install-id'),
    currentVersion: '1.0.0',
    fetchImpl,
  })
  const states: DesktopUpdateState[] = []
  const updater = Object.assign(new EventEmitter(), {
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(async () => ({ isUpdateAvailable: true, updateInfo: { version: '1.4.0' } })),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    autoDownload: true,
    autoInstallOnAppQuit: true,
    channel: 'stable',
    allowDowngrade: true,
    allowPrerelease: true,
  })
  const coordinator = new DesktopUpdateCoordinator(
    (state) => { states.push(state); return state },
    async () => true,
    updater as object as AppUpdater,
    () => true,
    () => '1.0.0',
    undefined,
    'stable',
    undefined,
    source,
  )
  onTestFinished(() => { coordinator.dispose() })
  return { coordinator, updater, source, fetchImpl, states }
}

describe('desktop coordinator with the Deploy update backend', () => {
  it('applies the backend feed, channel, flags and interval before checking the manifest', async () => {
    const f = await fixture(targetDocument())
    expect(await f.coordinator.check()).toEqual({ phase: 'available', version: '1.4.0' })
    expect(f.updater.setFeedURL).toHaveBeenCalledExactlyOnceWith({
      provider: 'generic',
      url: `https://api.birdcoder.com/app/v3/api/updates/feed/${PRODUCT}/windows/x64/`,
    })
    expect(f.updater).toMatchObject({
      channel: 'beta',
      allowPrerelease: true,
      allowDowngrade: false,
    })
    expect(f.coordinator.checkIntervalMs).toBe(240 * 60_000)
    expect(f.coordinator.feedSource).toBe('deployments')
    expect(f.updater.checkForUpdates).toHaveBeenCalledOnce()
  })

  it('reports idle without consulting the updater when the backend disables the target', async () => {
    const f = await fixture(targetDocument({ comingSoon: true, provider: 'none', enabled: false, manifestUrl: '' }))
    expect(await f.coordinator.check()).toEqual({ phase: 'idle' })
    expect(f.coordinator.checkIntervalMs).toBeUndefined()
    expect(f.updater.setFeedURL).not.toHaveBeenCalled()
    expect(f.updater.checkForUpdates).not.toHaveBeenCalled()
    expect(f.coordinator.feedSource).toBe('deployments')
  })

  it('does not check automatically while the backend rollout is paused but checks on manual request', async () => {
    const f = await fixture(targetDocument({ rolloutState: 'paused' }))
    expect(await f.coordinator.check()).toEqual({ phase: 'idle' })
    expect(f.updater.checkForUpdates).not.toHaveBeenCalled()
    expect(await f.coordinator.check(true)).toEqual({ phase: 'available', version: '1.4.0' })
    expect(f.updater.checkForUpdates).toHaveBeenCalledOnce()
  })
})
