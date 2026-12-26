import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppUpdater } from 'electron-updater'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  applyFeed,
  createUpdateConfigSource,
  MAX_UPDATE_CONFIG_BYTES,
  parseUpdateConfigDocument,
  stableBucket,
  UPDATE_CONFIG_SCHEMA_VERSION,
  UPDATE_TARGET_SCHEMA_VERSION,
  type ResolvedUpdateFeed,
} from '../../src/updates/config/index.ts'

const PRODUCT = 'birdcoder-desktop'
const TARGET_VERSION = '1.4.0'
const LOCAL_VERSION = '0.2.2-rc.1'

function targetDocument(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: UPDATE_TARGET_SCHEMA_VERSION,
    productKey: PRODUCT,
    appId: '9f1c2a7e-4b3d-4a1e-9c6f-2b8d5e0a1c33',
    platform: 'windows',
    architecture: 'x64',
    supported: true,
    enabled: true,
    comingSoon: false,
    deliveryKind: 'installer',
    updateStandard: 'electron-updater',
    provider: 'deployments',
    channel: 'stable',
    allowedChannels: ['stable', 'beta'],
    currentVersion: TARGET_VERSION,
    releaseNotes: 'Faster startup and a fixed update prompt.',
    releaseNotesUrl: 'https://birdcoder.com/releases/1.4.0',
    downloadUrl: 'https://cdn.birdcoder.com/app/BirdCoder-1.4.0-win-x64.exe',
    manifestUrl: `https://api.birdcoder.com/app/v3/api/updates/feed/${PRODUCT}/windows/x64/stable.yml`,
    minOsVersion: '10.0',
    sha256: '3f786850e387550fdab836ed7e6dc881de23001b',
    sizeBytes: '104857600',
    minimumSupportedVersion: '1.2.0',
    forceUpdate: false,
    allowPrerelease: false,
    allowDowngrade: false,
    checkIntervalMinutes: 240,
    rolloutPercentage: 20,
    rolloutState: 'active',
    publishedAt: '2026-12-02T08:50:16.272Z',
    revision: 'rev-2026-12-02T08:50:16Z',
    ...overrides,
  }
}

async function workspace(): Promise<{ cachePath: string; installIdPath: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-update-backend-'))
  onTestFinished(async () => {
    const { rm } = await import('node:fs/promises')
    await rm(directory, { recursive: true, force: true })
  })
  return { cachePath: join(directory, 'update-config.json'), installIdPath: join(directory, 'install-id') }
}

interface SourceHarness {
  document?: unknown
  body?: string
  status?: number
  fetchImpl?: typeof fetch
  configUrl?: string | undefined
  allowedHosts?: readonly string[]
  currentVersion?: string
  platform?: 'windows' | 'macos' | 'linux'
  architecture?: 'x64' | 'arm64'
  now?: () => number
  ttlMs?: number
  requestTimeoutMs?: number
  paths?: { cachePath: string; installIdPath: string }
}

async function harness(options: SourceHarness = {}) {
  const paths = options.paths ?? await workspace()
  const body = options.body ?? JSON.stringify(options.document ?? targetDocument())
  const fetchImpl = vi.fn<typeof fetch>(
    options.fetchImpl ?? (async () => new Response(body, { status: options.status ?? 200 })),
  )
  const source = createUpdateConfigSource({
    configUrl: 'configUrl' in options ? options.configUrl : 'https://api.birdcoder.com/app/v3/api/updates/config',
    productKey: PRODUCT,
    platform: options.platform ?? 'windows',
    architecture: options.architecture ?? 'x64',
    allowedHosts: options.allowedHosts ?? ['api.birdcoder.com'],
    cachePath: paths.cachePath,
    installIdPath: paths.installIdPath,
    currentVersion: options.currentVersion ?? LOCAL_VERSION,
    fetchImpl,
    now: options.now ?? (() => 1_000),
    ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
    ...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
  })
  return { source, fetchImpl, paths, body }
}

function resolvedFeed(overrides: Partial<ResolvedUpdateFeed> = {}): ResolvedUpdateFeed {
  return {
    provider: 'generic',
    url: 'https://api.birdcoder.com/app/v3/api/updates/feed/birdcoder-desktop/windows/x64/',
    channel: 'stable',
    allowPrerelease: false,
    allowDowngrade: false,
    checkIntervalMinutes: 240,
    rolloutPercentage: 20,
    revision: 'rev-1',
    ...overrides,
  }
}

describe('update-target document validation', () => {
  it('normalizes the real Deploy target document into the resolver document', () => {
    expect(parseUpdateConfigDocument(targetDocument())).toEqual({
      schemaVersion: UPDATE_CONFIG_SCHEMA_VERSION,
      catalogKey: '',
      itemKey: '',
      productKey: PRODUCT,
      platform: 'windows',
      architecture: 'x64',
      version: TARGET_VERSION,
      revision: 'rev-2026-12-02T08:50:16Z',
      update: {
        enabled: true,
        provider: 'generic',
        feedUrl: `https://api.birdcoder.com/app/v3/api/updates/feed/${PRODUCT}/windows/x64/`,
        githubOwner: '',
        githubRepo: '',
        channel: 'stable',
        channelFile: '',
        allowedChannels: ['stable', 'beta'],
        allowPrerelease: false,
        allowDowngrade: false,
        minimumSupportedVersion: '1.2.0',
        checkIntervalMinutes: 240,
        rolloutPercentage: 20,
        rolloutState: 'active',
        releaseNotesUrl: 'https://birdcoder.com/releases/1.4.0',
      },
    })
  })

  it('accepts an external provider manifest and the catalog-era document with active rollout default', () => {
    expect(parseUpdateConfigDocument(targetDocument({
      provider: 'external',
      manifestUrl: 'https://cdn.example.com/desktop/channel/stable.yml',
      allowedChannels: ['stable'],
      allowPrerelease: true,
      allowDowngrade: true,
      rolloutState: 'paused',
    }))?.update).toMatchObject({
      enabled: true,
      provider: 'generic',
      feedUrl: 'https://cdn.example.com/desktop/channel/',
      allowPrerelease: true,
      allowDowngrade: true,
      rolloutState: 'paused',
    })
    expect(parseUpdateConfigDocument({
      schemaVersion: UPDATE_CONFIG_SCHEMA_VERSION,
      productKey: PRODUCT,
      platform: 'windows',
      architecture: 'x64',
      revision: 'sha256:old',
      update: {
        enabled: true,
        provider: 'deployments',
        feedUrl: 'https://deploy.example.com/feed/windows/x64/',
        channel: 'stable',
      },
    })?.update.rolloutState).toBe('active')
  })

  const disabledCases: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['enabled false', { enabled: false }],
    ['artificial support false', { supported: false }],
    ['coming soon', { comingSoon: true }],
    ['provider none', { provider: 'none', manifestUrl: '' }],
    ['provider store', { provider: 'store', manifestUrl: '' }],
    ['halted rollout', { rolloutState: 'halted' }],
  ]
  it.each(disabledCases)('maps %s to a disabled provider without advertising a feed', (_name, overrides) => {
    const document = parseUpdateConfigDocument(targetDocument(overrides))
    expect(document?.update).toMatchObject({ enabled: false, provider: 'none', feedUrl: '' })
  })

  const invalidCases: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['unknown schema', targetDocument({ schemaVersion: '2026-12-03.sdkwork-app-update-target.v2' })],
    ['missing product', targetDocument({ productKey: '' })],
    ['missing platform', targetDocument({ platform: '   ' })],
    ['missing architecture', targetDocument({ architecture: '' })],
    ['missing revision', targetDocument({ revision: '' })],
    ['missing channel', targetDocument({ channel: undefined })],
    ['unknown channel', targetDocument({ channel: 'develop' })],
    ['missing provider', targetDocument({ provider: undefined })],
    ['unknown provider', targetDocument({ provider: 'github' })],
    ['invalid rollout state', targetDocument({ rolloutState: 'rolling' })],
    ['non-boolean supported', targetDocument({ supported: 'yes' })],
    ['non-boolean enabled', targetDocument({ enabled: 1 })],
    ['non-boolean comingSoon', targetDocument({ comingSoon: 'no' })],
    ['non-array channels', targetDocument({ allowedChannels: 'stable' })],
    ['unknown allowed channel', targetDocument({ allowedChannels: ['stable', 'develop'] })],
    ['missing manifest', targetDocument({ manifestUrl: '' })],
    ['http manifest', targetDocument({ manifestUrl: 'http://api.birdcoder.com/app/stable.yml' })],
    ['credentialed manifest', targetDocument({ manifestUrl: 'https://user:pass@api.birdcoder.com/app/stable.yml' })],
    ['manifest query', targetDocument({ manifestUrl: 'https://api.birdcoder.com/app/stable.yml?token=1' })],
    ['manifest fragment', targetDocument({ manifestUrl: 'https://api.birdcoder.com/app/stable.yml#v1' })],
    ['non-yaml manifest', targetDocument({ manifestUrl: 'https://api.birdcoder.com/app/stable.json' })],
    ['malformed manifest', targetDocument({ manifestUrl: 'not a url' })],
    ['non-boolean allowPrerelease', targetDocument({ allowPrerelease: 'true' })],
    ['non-boolean allowDowngrade', targetDocument({ allowDowngrade: 1 })],
  ]
  it.each(invalidCases)('refuses %s instead of falling back to an empty success', (_name, value) => {
    expect(parseUpdateConfigDocument(value)).toBeUndefined()
  })

  it('clamps published interval and rollout values and supplies defaults', () => {
    expect(parseUpdateConfigDocument(targetDocument({
      allowedChannels: [],
      currentVersion: '',
      allowPrerelease: undefined,
      allowDowngrade: undefined,
      rolloutState: undefined,
      checkIntervalMinutes: 1,
      rolloutPercentage: -10,
    }))?.update).toMatchObject({
      allowedChannels: ['stable'],
      channel: 'stable',
      checkIntervalMinutes: 15,
      rolloutPercentage: 0,
      allowPrerelease: false,
      allowDowngrade: false,
      rolloutState: 'active',
    })
    expect(parseUpdateConfigDocument(targetDocument({
      checkIntervalMinutes: 10_000,
      rolloutPercentage: 150,
    }))?.update).toMatchObject({ checkIntervalMinutes: 1440, rolloutPercentage: 100 })
    const document = parseUpdateConfigDocument(targetDocument({ currentVersion: '', allowedChannels: undefined }))
    expect(document).not.toHaveProperty('version')
    expect(document?.update.allowedChannels).toEqual(['stable'])
    expect(parseUpdateConfigDocument(targetDocument({
      checkIntervalMinutes: null,
      rolloutPercentage: null,
    }))?.update).toMatchObject({ checkIntervalMinutes: 240, rolloutPercentage: 100 })
  })
})

describe('update-config backend resolution', () => {
  it('requests the public target configuration with the client target query and headers', async () => {
    const { source, fetchImpl } = await harness({
      platform: 'macos',
      architecture: 'arm64',
      configUrl: 'https://api.birdcoder.com/app/v3/api/updates/config?locale=zh',
      document: targetDocument({
        platform: 'macos',
        architecture: 'arm64',
        manifestUrl: `https://api.birdcoder.com/app/v3/api/updates/feed/${PRODUCT}/macos/arm64/stable-mac.yml`,
        rolloutPercentage: 100,
      }),
    })
    await expect(source.resolve()).resolves.toMatchObject({ kind: 'remote' })
    const [requested, init] = fetchImpl.mock.calls[0]!
    const parsed = requested instanceof URL
      ? new URL(requested.href)
      : typeof requested === 'string' ? new URL(requested) : new URL(requested.url)
    expect(`${parsed.origin}${parsed.pathname}`).toBe('https://api.birdcoder.com/app/v3/api/updates/config')
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      locale: 'zh',
      product_key: PRODUCT,
      platform: 'macos',
      architecture: 'arm64',
    })
    expect(init?.headers).toEqual({ accept: 'application/json' })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(source.last).toEqual({
      provenance: 'network',
      revision: 'rev-2026-12-02T08:50:16Z',
      host: 'api.birdcoder.com',
    })
  })

  it('returns the packaged feed without a request when no config URL is configured', async () => {
    const { source, fetchImpl } = await harness({ configUrl: undefined })
    await expect(source.resolve()).resolves.toEqual({ kind: 'packaged' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('does not apply the remote rollout, channel or flags to an unsupported, coming-soon or store target', async () => {
    for (const overrides of [
      { enabled: false },
      { supported: false },
      { comingSoon: true },
      { provider: 'store', manifestUrl: '' },
      { provider: 'none', manifestUrl: '' },
      { rolloutState: 'halted' },
    ]) {
      const { source } = await harness({ document: targetDocument(overrides) })
      await expect(source.resolve()).resolves.toEqual({ kind: 'disabled', reason: 'operator-disabled' })
      expect(source.last).toEqual({ provenance: 'network', revision: 'rev-2026-12-02T08:50:16Z' })
      await expect(source.resolve({ manual: true })).resolves.toEqual({ kind: 'disabled', reason: 'operator-disabled' })
    }
  })

  it('withdraws automatic offers while paused but lets a manual check inspect the release', async () => {
    const { source, fetchImpl } = await harness({
      document: targetDocument({ rolloutState: 'paused', rolloutPercentage: 100 }),
    })
    await expect(source.resolve()).resolves.toEqual({ kind: 'disabled', reason: 'operator-disabled' })
    await expect(source.resolve({ manual: true })).resolves.toMatchObject({
      kind: 'remote',
      provenance: 'network',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('refuses a feed host outside the build allowlist and honors an empty allowlist', async () => {
    const restricted = await harness({
      document: targetDocument({ manifestUrl: 'https://evil.example.net/app/stable.yml' }),
      allowedHosts: ['api.birdcoder.com'],
    })
    await expect(restricted.source.resolve()).resolves.toEqual({ kind: 'packaged' })
    const unrestricted = await harness({
      document: targetDocument({ manifestUrl: 'https://cdn.example.com/app/stable.yml', rolloutPercentage: 100 }),
      allowedHosts: [],
    })
    await expect(unrestricted.source.resolve()).resolves.toMatchObject({
      kind: 'remote',
      feed: { provider: 'generic', url: 'https://cdn.example.com/app/' },
    })
  })

  it('buckets staged rollouts with the target currentVersion and bypasses them on manual checks', async () => {
    let id = ''
    for (let attempt = 0; attempt < 10_000; attempt++) {
      const candidate = `install-${attempt}`
      const targetBucket = stableBucket(candidate, PRODUCT, TARGET_VERSION)
      const localBucket = stableBucket(candidate, PRODUCT, LOCAL_VERSION)
      if (targetBucket >= 1 && targetBucket < 99 && targetBucket < localBucket) {
        id = candidate
        break
      }
    }
    expect(id).not.toBe('')
    const targetBucket = stableBucket(id, PRODUCT, TARGET_VERSION)
    const localBucket = stableBucket(id, PRODUCT, LOCAL_VERSION)
    expect(targetBucket).toBeLessThan(localBucket)

    const excludedPaths = await workspace()
    await writeFile(excludedPaths.installIdPath, `${id}\n`)
    const excluded = await harness({
      paths: excludedPaths,
      document: targetDocument({ rolloutPercentage: targetBucket }),
    })
    await expect(excluded.source.resolve()).resolves.toEqual({ kind: 'disabled', reason: 'rollout-excluded' })
    await expect(excluded.source.resolve({ manual: true })).resolves.toMatchObject({
      kind: 'remote',
      provenance: 'network',
    })

    // The local installed version's bucket would exclude this install at the
    // same percentage; only the target release version bucket includes it.
    const includedPaths = await workspace()
    await writeFile(includedPaths.installIdPath, `${id}\n`)
    const included = await harness({
      paths: includedPaths,
      document: targetDocument({ rolloutPercentage: localBucket }),
    })
    await expect(included.source.resolve()).resolves.toMatchObject({ kind: 'remote' })
  })

  it('excludes the installation below the configured rollout and persists the generated install id', async () => {
    const paths = await workspace()
    const { source } = await harness({
      paths,
      document: targetDocument({ rolloutPercentage: 0 }),
    })
    await expect(source.resolve()).resolves.toEqual({ kind: 'disabled', reason: 'rollout-excluded' })
    const installId = (await readFile(paths.installIdPath, 'utf8')).trim()
    expect(installId.length).toBeGreaterThan(0)
    await expect(source.resolve({ manual: true })).resolves.toMatchObject({ kind: 'remote' })
  })

  it('caches network documents for the TTL, bypasses the TTL for manual checks and falls back to stale cache', async () => {
    const paths = await workspace()
    let now = 1_000
    let failing = false
    const fetchImpl = vi.fn<typeof fetch>(async () => failing
      ? new Response('unavailable', { status: 503 })
      : new Response(JSON.stringify(targetDocument({ rolloutPercentage: 100 })), { status: 200 }))
    const { source } = await harness({ paths, fetchImpl, now: () => now, ttlMs: 500 })
    await expect(source.resolve()).resolves.toMatchObject({ kind: 'remote', provenance: 'network' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(JSON.parse(await readFile(paths.cachePath, 'utf8'))).toMatchObject({
      fetchedAt: 1_000,
      document: { revision: 'rev-2026-12-02T08:50:16Z' },
    })

    await expect(source.resolve()).resolves.toMatchObject({ kind: 'remote', provenance: 'cache' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    await expect(source.resolve({ manual: true })).resolves.toMatchObject({ kind: 'remote', provenance: 'network' })
    expect(fetchImpl).toHaveBeenCalledTimes(2)

    now = 5_000
    failing = true
    await expect(source.resolve()).resolves.toMatchObject({ kind: 'remote', provenance: 'cache' })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('falls back to packaged without caching an invalid, failed or oversized response', async () => {
    const invalid = await harness({ document: targetDocument({ provider: 'ftp' }) })
    await expect(invalid.source.resolve()).resolves.toEqual({ kind: 'packaged' })
    await expect(readFile(invalid.paths.cachePath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })

    const unavailable = await harness({ status: 503, body: 'unavailable' })
    await expect(unavailable.source.resolve()).resolves.toEqual({ kind: 'packaged' })

    const malformed = await harness({ body: '{' })
    await expect(malformed.source.resolve()).resolves.toEqual({ kind: 'packaged' })

    const oversized = await harness({ body: 'x'.repeat(MAX_UPDATE_CONFIG_BYTES + 1) })
    await expect(oversized.source.resolve()).resolves.toEqual({ kind: 'packaged' })
  })

  it('aborts a stalled configuration request at its deadline', async () => {
    const fetchImpl = vi.fn<typeof fetch>((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(Object.assign(new Error('aborted'), { name: 'AbortError' })) }, { once: true })
    }))
    const { source } = await harness({ fetchImpl, requestTimeoutMs: 20 })
    await expect(source.resolve()).resolves.toEqual({ kind: 'packaged' })
  })

  it('falls back to a stale cache when a later response is invalid', async () => {
    const paths = await workspace()
    let now = 1_000
    let body = JSON.stringify(targetDocument({ rolloutPercentage: 100 }))
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, { status: 200 }))
    const { source } = await harness({ paths, fetchImpl, now: () => now, ttlMs: 100 })
    await expect(source.resolve()).resolves.toMatchObject({ kind: 'remote', provenance: 'network' })
    now = 2_000
    body = '{'
    await expect(source.resolve()).resolves.toMatchObject({ kind: 'remote', provenance: 'cache' })
  })
})

describe('update feed application', () => {
  function recordingUpdater() {
    const calls: Array<[string, unknown]> = []
    const state = {
      channel: '',
      allowDowngrade: true,
      allowPrerelease: true,
    }
    const updater = {
      calls,
      state,
      setFeedURL(configuration: unknown) {
        calls.push(['setFeedURL', configuration])
      },
      get channel() {
        return state.channel
      },
      set channel(value: string) {
        // electron-updater's channel setter re-enables downgrades.
        state.channel = value
        state.allowDowngrade = true
        calls.push(['channel', value])
      },
      get allowDowngrade() {
        return state.allowDowngrade
      },
      set allowDowngrade(value: boolean) {
        state.allowDowngrade = value
        calls.push(['allowDowngrade', value])
      },
      get allowPrerelease() {
        return state.allowPrerelease
      },
      set allowPrerelease(value: boolean) {
        state.allowPrerelease = value
        calls.push(['allowPrerelease', value])
      },
    }
    return { updater: updater as object as AppUpdater, calls, state }
  }

  it('applies the generic feed directory and reasserts channel flags after the channel setter', () => {
    const { updater, calls, state } = recordingUpdater()
    applyFeed(updater, resolvedFeed({ channel: 'beta', allowPrerelease: true, allowDowngrade: false }))
    expect(calls[0]).toEqual(['setFeedURL', {
      provider: 'generic',
      url: 'https://api.birdcoder.com/app/v3/api/updates/feed/birdcoder-desktop/windows/x64/',
    }])
    expect(calls[1]).toEqual(['channel', 'beta'])
    expect(calls[2]).toEqual(['allowDowngrade', false])
    expect(calls[3]).toEqual(['allowPrerelease', true])
    expect(state).toEqual({ channel: 'beta', allowDowngrade: false, allowPrerelease: true })
  })

  it('applies a github provider feed from the catalog-era document', () => {
    const { updater, calls } = recordingUpdater()
    applyFeed(updater, resolvedFeed({
      provider: 'github',
      owner: 'sdkwork-ai',
      repo: 'sdkwork-birdcoder2',
      channel: 'nightly',
    }))
    expect(calls[0]).toEqual(['setFeedURL', {
      provider: 'github',
      owner: 'sdkwork-ai',
      repo: 'sdkwork-birdcoder2',
    }])
    expect(calls[1]).toEqual(['channel', 'nightly'])
  })

  it('exposes apply through the configuration source', () => {
    const { updater, state } = recordingUpdater()
    const source = createUpdateConfigSource({
      configUrl: undefined,
      productKey: PRODUCT,
      platform: 'windows',
      architecture: 'x64',
      allowedHosts: [],
      cachePath: '/tmp/not-used.json',
      installIdPath: '/tmp/not-used-id',
      currentVersion: LOCAL_VERSION,
    })
    source.apply(updater, resolvedFeed())
    expect(state).toMatchObject({ channel: 'stable', allowDowngrade: false, allowPrerelease: false })
  })
})
