import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  modelProviderConfigEndpoint,
  parseRemoteModelProviderConfig,
  RemoteModelProviderConfigLoader,
  type RemoteModelProviderConfigLoaderOptions,
} from '../src/model-provider-config.ts'
import { remoteProviderProfile } from '../src/model-provider-registration.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!()
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-birdcoder-provider-config-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function document(overrides: {
  version?: string
  updatedAt?: string
  providers?: Array<Record<string, unknown>>
} = {}): Record<string, unknown> {
  return {
    schemaVersion: '1.0.0',
    version: overrides.version ?? 'v1',
    updatedAt: overrides.updatedAt ?? '2026-12-28T00:00:00.000Z',
    providers: overrides.providers ?? [
      {
        provider: 'upstream-sdkwork',
        providerCode: 'sdkwork',
        displayName: 'SDKWork',
        supplierType: 'relay',
        protocol: 'openai_chat_completions',
        api: 'openai-completions',
        sortOrder: 10,
        models: [
          { id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash', vendorCode: 'deepseek', modelId: 'deepseek-flash' },
        ],
      },
    ],
  }
}

function loaderOptions(
  dir: string,
  overrides: Partial<RemoteModelProviderConfigLoaderOptions> = {},
) {
  const applied: Array<readonly { provider: string }[]> = []
  return Object.assign({
    endpoint: 'https://api.example.com/app/v3/api/ai/model_provider_config',
    documentFile: '',
    sessionFile: join(dir, 'session.json'),
    cacheFile: join(dir, 'cache.json'),
    pollIntervalMs: 0,
    timeoutMs: 2000,
    applyProviders: (providers: readonly { provider: string }[]) => { applied.push(providers) },
  }, overrides, { applied })
}

describe('remote model provider configuration document', () => {
  it('parses providers and orders them by sort order', () => {
    const parsed = parseRemoteModelProviderConfig(document({
      providers: [
        {
          provider: 'upstream-z',
          providerCode: 'z',
          displayName: 'Z',
          supplierType: 'official',
          protocol: 'anthropic_messages',
          api: 'anthropic-messages',
          sortOrder: 20,
          models: [],
        },
        {
          provider: 'upstream-a',
          providerCode: 'a',
          displayName: 'A',
          supplierType: 'relay',
          protocol: 'openai_chat_completions',
          api: 'openai-completions',
          sortOrder: 10,
          models: [{ id: 'openai/gpt-4o', name: 'GPT-4o', vendorCode: 'openai', modelId: 'gpt-4o' }],
        },
      ],
    }))
    expect(parsed.version).toBe('v1')
    expect(parsed.providers.map(provider => provider.provider)).toEqual(['upstream-a', 'upstream-z'])
    expect(parsed.providers[0]?.models[0]?.id).toBe('openai/gpt-4o')
  })

  it('rejects missing or duplicate provider data and unsupported schema majors', () => {
    expect(() => parseRemoteModelProviderConfig({ ...document(), providers: undefined })).toThrow(/providers/u)
    expect(() => parseRemoteModelProviderConfig({ ...document(), schemaVersion: '2.0.0' })).toThrow(/schema version/u)
    expect(() => parseRemoteModelProviderConfig(document({
      providers: [
        { provider: 'same', providerCode: 'a', displayName: 'A', supplierType: 'relay', protocol: 'x', api: 'openai-completions', sortOrder: 0, models: [] },
        { provider: 'same', providerCode: 'b', displayName: 'B', supplierType: 'relay', protocol: 'x', api: 'openai-completions', sortOrder: 0, models: [] },
      ],
    }))).toThrow(/repeats provider/u)
  })

  it('derives the app-api endpoint from an origin', () => {
    expect(modelProviderConfigEndpoint('https://api.birdcoder.com/'))
      .toBe('https://api.birdcoder.com/app/v3/api/ai/model_provider_config')
  })

  it('maps a remote provider to a gateway-backed local profile', () => {
    const provider = parseRemoteModelProviderConfig(document()).providers[0]!
    expect(remoteProviderProfile(provider, 'https://api.birdcoder.com/', 'BIRDCODER_API_KEY')).toEqual({
      displayName: 'SDKWork',
      api: 'openai-completions',
      baseURL: 'https://api.birdcoder.com/v1',
      apiKeyEnv: 'BIRDCODER_API_KEY',
      models: [{ id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash' }],
    })
    const anthropic = { ...provider, api: 'anthropic-messages' }
    expect(remoteProviderProfile(anthropic, 'https://api.birdcoder.com', 'BIRDCODER_API_KEY')?.baseURL)
      .toBe('https://api.birdcoder.com/anthropic')
    expect(remoteProviderProfile({ ...provider, models: [] }, 'https://api.birdcoder.com', 'K')).toBeUndefined()
  })
})

describe('remote model provider configuration loader', () => {
  it('applies, caches, and skips an unchanged version', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify({ authToken: 'auth', accessToken: 'access', context: { loginScope: 'ORGANIZATION', organizationId: '42' } }), 'utf8')
    const retrieve = vi.fn(async () => document())
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    const first = await loader.refresh()
    expect(first).toEqual({ status: 'applied', version: 'v1', providerCount: 1, modelCount: 1 })
    expect(options.applied).toHaveLength(1)
    const cached = JSON.parse(await readFile(options.cacheFile, 'utf8')) as {
      version: number
      organizationId: string
      document: { version: string }
    }
    expect(cached.version).toBe(1)
    expect(cached.organizationId).toBe('42')
    expect(cached.document.version).toBe('v1')

    const second = await loader.refresh()
    expect(second).toEqual({ status: 'not-modified', version: 'v1' })
    expect(options.applied).toHaveLength(1)
  })

  it('rejects an older document and keeps the current providers', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify({ authToken: 'auth', accessToken: 'access', context: { loginScope: 'ORGANIZATION', organizationId: '42' } }), 'utf8')
    const retrieve = vi.fn()
      .mockResolvedValueOnce(document({ version: 'v2', updatedAt: '2026-12-28T02:00:00.000Z' }))
      .mockResolvedValueOnce(document({ version: 'v1', updatedAt: '2026-12-28T01:00:00.000Z' }))
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    await loader.refresh()
    expect(await loader.refresh()).toEqual({ status: 'not-modified', version: 'v2' })
    expect(options.applied).toHaveLength(1)
    expect(loader.status().version).toBe('v2')
  })

  it('does not request, cache, or load the server document for a tenant login', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify({
      authToken: 'auth',
      accessToken: 'access',
      context: { loginScope: 'TENANT', organizationId: '0' },
    }), 'utf8')
    await writeFile(join(dir, 'cache.json'), JSON.stringify({
      version: 1,
      organizationId: '42',
      savedAt: '2026-12-28T00:00:00.000Z',
      document: document(),
    }), 'utf8')
    const retrieve = vi.fn(async () => document())
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toEqual({ status: 'skipped', reason: 'organization-required' })
    expect(retrieve).not.toHaveBeenCalled()
    expect(options.applied).toEqual([])
    expect(loader.status().state).toBe('organization-required')
  })

  it('hydrates the matching organization cache before a failing remote read', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify({
      authToken: 'auth',
      accessToken: 'access',
      context: { loginScope: 'ORGANIZATION', organizationId: '42' },
    }), 'utf8')
    await writeFile(join(dir, 'cache.json'), JSON.stringify({
      version: 1,
      organizationId: '42',
      savedAt: '2026-12-28T00:00:00.000Z',
      document: document(),
    }), 'utf8')
    const retrieve = vi.fn(async () => { throw new Error('network down') })
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toMatchObject({ status: 'failed', code: 'model_provider_config.transport_failed' })
    expect(options.applied[0]).toHaveLength(1)
    expect(loader.status().providerCount).toBe(1)
  })

  it('ignores a cache written for a different organization', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify({
      authToken: 'auth',
      accessToken: 'access',
      context: { loginScope: 'ORGANIZATION', organizationId: '42' },
    }), 'utf8')
    await writeFile(join(dir, 'cache.json'), JSON.stringify({
      version: 1,
      organizationId: '7',
      savedAt: '2026-12-28T00:00:00.000Z',
      document: document({ version: 'other-org' }),
    }), 'utf8')
    const retrieve = vi.fn(async () => document({ version: 'fresh' }))
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toEqual({ status: 'applied', version: 'fresh', providerCount: 1, modelCount: 1 })
    expect(options.applied).toHaveLength(1)
  })

  it('reads a projected document only for a confirmed organization session', async () => {
    const dir = await tempDir()
    const documentFile = join(dir, 'model-provider-config.json')
    await writeFile(join(dir, 'session.json'), JSON.stringify({ encrypted: true, payload: 'ciphertext' }), 'utf8')
    await writeFile(documentFile, JSON.stringify({
      version: 1,
      organizationId: '42',
      savedAt: '2026-12-28T00:00:00.000Z',
      source: 'desktop',
      document: document({ version: 'projected' }),
    }), 'utf8')
    const retrieve = vi.fn(async () => { throw new Error('network down') })
    const options = loaderOptions(dir, { documentFile, retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toEqual({ status: 'applied', version: 'projected', providerCount: 1, modelCount: 1 })
    expect(retrieve).not.toHaveBeenCalled()
    expect(options.applied[0]).toHaveLength(1)
  })

  it('keeps the last known providers when the remote read fails', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify({ authToken: 'auth', accessToken: 'access', context: { loginScope: 'ORGANIZATION', organizationId: '42' } }), 'utf8')
    const retrieve = vi.fn(async () => { throw new Error('upstream down') })
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    const result = await loader.refresh()
    expect(result).toMatchObject({ status: 'failed', code: 'model_provider_config.transport_failed' })
    expect(options.applied).toEqual([])
    expect(loader.status().state).toBe('unavailable')
  })
})
