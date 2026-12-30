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
import {
  RemoteModelProviderRegistrar,
  remoteProviderCredentialRef,
  remoteProviderProfile,
  remoteProviderRouteKey,
} from '../src/model-provider-registration.ts'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!()
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-birdcoder-provider-config-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const ORG_SCOPE: {
  loginScope: string
  tenantId: string
  organizationId: string
  userId: string
  sessionId: string
} = {
  loginScope: 'ORGANIZATION',
  tenantId: '100001',
  organizationId: '42',
  userId: '7',
  sessionId: 'session-1',
}

function orgSession(overrides: {
  scope?: Partial<typeof ORG_SCOPE>
  sessionId?: string
} = {}): Record<string, unknown> {
  const scope = { ...ORG_SCOPE, ...overrides.scope }
  return {
    authToken: 'auth',
    accessToken: 'access',
    sessionId: overrides.sessionId ?? scope.sessionId,
    user: { id: scope.userId },
    context: {
      loginScope: scope.loginScope,
      tenantId: scope.tenantId,
      organizationId: scope.organizationId,
      userId: scope.userId,
    },
  }
}

function tenantSession(overrides: { userId?: string; sessionId?: string } = {}): Record<string, unknown> {
  return {
    authToken: 'auth',
    accessToken: 'access',
    sessionId: overrides.sessionId ?? 'tenant-session',
    user: { id: overrides.userId ?? '7' },
    context: {
      loginScope: 'TENANT',
      tenantId: '100001',
      organizationId: '0',
      userId: overrides.userId ?? '7',
    },
  }
}

function cachePayload(
  scope: Record<string, unknown> = ORG_SCOPE,
  doc: Record<string, unknown> = document(),
  modality = 'text',
): Record<string, unknown> {
  return {
    version: 1,
    scope,
    modality,
    savedAt: '2026-12-28T00:00:00.000Z',
    document: doc,
  }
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

  it('parses each provider organization ok- key and upstream id binding', () => {
    const apiKey = `ok-42-${'a'.repeat(64)}`
    const parsed = parseRemoteModelProviderConfig(document({
      providers: [{
        provider: 'upstream-sdkwork',
        providerCode: 'sdkwork',
        displayName: 'SDKWork',
        supplierType: 'relay',
        protocol: 'openai_chat_completions',
        api: 'openai-completions',
        sortOrder: 10,
        upstreamId: '42',
        apiKey,
        models: [{ id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash', vendorCode: 'deepseek', modelId: 'deepseek-flash' }],
      }],
    }))
    expect(parsed.providers[0]?.apiKey).toBe(apiKey)
    expect(parsed.providers[0]?.upstreamId).toBe('42')

    expect(() => parseRemoteModelProviderConfig(document({
      providers: [{
        provider: 'upstream-sdkwork',
        providerCode: 'sdkwork',
        displayName: 'SDKWork',
        supplierType: 'relay',
        protocol: 'openai_chat_completions',
        api: 'openai-completions',
        sortOrder: 10,
        upstreamId: '43',
        apiKey,
        models: [{ id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash', vendorCode: 'deepseek', modelId: 'deepseek-flash' }],
      }],
    }))).toThrow(/upstream id/u)
    expect(() => parseRemoteModelProviderConfig(document({
      providers: [{
        provider: 'upstream-sdkwork',
        providerCode: 'sdkwork',
        displayName: 'SDKWork',
        supplierType: 'relay',
        protocol: 'openai_chat_completions',
        api: 'openai-completions',
        sortOrder: 10,
        apiKey: 'sk-not-an-organization-key',
        models: [{ id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash', vendorCode: 'deepseek', modelId: 'deepseek-flash' }],
      }],
    }))).toThrow(/apiKey/u)
  })
})

describe('remote model provider ok- key registration', () => {
  it('stores each provider key under its own credential reference and withdraws it', async () => {
    const registered = new Map<string, unknown>()
    const replace = vi.fn()
    const unregister = vi.fn()
    const set = vi.fn(async () => undefined)
    const unset = vi.fn(async () => undefined)
    const ctx = {
      piAiProviders: {
        register: vi.fn((provider: string, profile: unknown) => {
          registered.set(provider, profile)
          return Object.assign(unregister, { replace })
        }),
      },
    }
    const registrar = new RemoteModelProviderRegistrar(ctx as never, {
      gatewayOrigin: 'https://api.birdcoder.com',
      credentialRef: 'BIRDCODER_API_KEY',
      credentials: { set, unset },
    })
    const apiKey = `ok-42-${'b'.repeat(64)}`
    const provider = {
      provider: 'sdkwork',
      providerCode: 'sdkwork',
      displayName: 'SDKWork',
      supplierType: 'relay',
      protocol: 'openai_chat_completions',
      api: 'openai-completions',
      sortOrder: 10,
      upstreamId: '42',
      apiKey,
      models: [{ id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash', vendorCode: 'deepseek', modelId: 'deepseek-flash' }],
    }
    await registrar.apply([provider])
    const ref = remoteProviderCredentialRef('sdkwork')
    const routeKey = remoteProviderRouteKey('sdkwork')
    expect(set).toHaveBeenCalledWith(ref, apiKey)
    expect(registered.get(routeKey)).toMatchObject({
      apiKeyEnv: ref,
      baseURL: 'https://api.birdcoder.com/v1',
    })
    expect(registered.has('sdkwork')).toBe(false)

    await registrar.apply([])
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(unset).toHaveBeenCalledWith(ref)
  })

  it('keeps an organization provider named birdcoder on an independent route', async () => {
    const registered = new Map<string, unknown>()
    const localBirdCoder = { displayName: 'BirdCoder', apiKeyEnv: 'BIRDCODER_API_KEY' }
    registered.set('birdcoder', localBirdCoder)
    const unregister = vi.fn()
    const set = vi.fn(async () => undefined)
    const unset = vi.fn(async () => undefined)
    const ctx = {
      piAiProviders: {
        register: vi.fn((provider: string, profile: unknown) => {
          registered.set(provider, profile)
          return Object.assign(unregister, { replace: vi.fn() })
        }),
      },
    }
    const registrar = new RemoteModelProviderRegistrar(ctx as never, {
      gatewayOrigin: 'https://api.birdcoder.com',
      credentialRef: 'BIRDCODER_API_KEY',
      credentials: { set, unset },
    })
    const apiKey = `ok-7-${'c'.repeat(64)}`
    const provider = {
      provider: 'birdcoder',
      providerCode: 'birdcoder',
      displayName: 'Organization BirdCoder',
      supplierType: 'relay',
      protocol: 'openai_chat_completions',
      api: 'openai-completions',
      sortOrder: 10,
      upstreamId: '7',
      apiKey,
      models: [{ id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash', vendorCode: 'deepseek', modelId: 'deepseek-flash' }],
    }
    await registrar.apply([provider])
    expect(remoteProviderRouteKey('birdcoder')).toBe('sdkwork-org-birdcoder')
    expect(ctx.piAiProviders.register).toHaveBeenCalledTimes(1)
    expect(ctx.piAiProviders.register.mock.calls[0]?.[0]).toBe('sdkwork-org-birdcoder')
    expect(registered.get('birdcoder')).toBe(localBirdCoder)
    expect(registered.get('sdkwork-org-birdcoder')).toMatchObject({
      displayName: 'Organization BirdCoder',
      apiKeyEnv: remoteProviderCredentialRef('birdcoder'),
      baseURL: 'https://api.birdcoder.com/v1',
    })
    await registrar.apply([])
    expect(unregister).toHaveBeenCalledTimes(1)
    expect(unset).toHaveBeenCalledWith(remoteProviderCredentialRef('birdcoder'))
    expect(registered.get('birdcoder')).toBe(localBirdCoder)
  })
})

describe('remote model provider configuration loader', () => {
  it('applies, caches, and skips an unchanged version', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    const retrieve = vi.fn(async () => document())
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    const first = await loader.refresh()
    expect(first).toEqual({ status: 'applied', version: 'v1', providerCount: 1, modelCount: 1 })
    expect(options.applied).toHaveLength(1)
    const cached = JSON.parse(await readFile(options.cacheFile, 'utf8')) as {
      version: number
      scope: Record<string, string>
      document: { version: string }
    }
    expect(cached.version).toBe(1)
    expect(cached.scope).toEqual(ORG_SCOPE)
    expect(cached.document.version).toBe('v1')

    const second = await loader.refresh()
    expect(second).toEqual({ status: 'not-modified', version: 'v1' })
    expect(options.applied).toHaveLength(1)
  })

  it('rejects an older document and keeps the current providers', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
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
    await writeFile(join(dir, 'session.json'), JSON.stringify(tenantSession()), 'utf8')
    await writeFile(join(dir, 'cache.json'), JSON.stringify(cachePayload()), 'utf8')
    const retrieve = vi.fn(async () => document())
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toEqual({ status: 'skipped', reason: 'organization-required' })
    expect(retrieve).not.toHaveBeenCalled()
    expect(options.applied).toEqual([])
    expect(loader.status().state).toBe('organization-required')
    await expect(readFile(options.cacheFile, 'utf8')).rejects.toThrow()
  })

  it('invalidates applied providers and cache when switching from organization to tenant', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    const retrieve = vi.fn(async () => document())
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toMatchObject({ status: 'applied' })
    expect(options.applied.at(-1)).toHaveLength(1)

    await writeFile(join(dir, 'session.json'), JSON.stringify(tenantSession({ userId: '7' })), 'utf8')
    expect(await loader.refresh()).toEqual({ status: 'skipped', reason: 'organization-required' })
    expect(retrieve).toHaveBeenCalledTimes(1)
    expect(options.applied.at(-1)).toEqual([])
    expect(loader.status().providerCount).toBe(0)
    await expect(readFile(options.cacheFile, 'utf8')).rejects.toThrow()
  })

  it('invalidates and refreshes when the user, session, or organization changes', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    const retrieve = vi.fn()
      .mockResolvedValueOnce(document({ version: 'user-1' }))
      .mockResolvedValueOnce(document({ version: 'user-2' }))
      .mockResolvedValueOnce(document({ version: 'org-43' }))
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toMatchObject({ status: 'applied', version: 'user-1' })

    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession({
      scope: { userId: '8' },
      sessionId: 'session-2',
    })), 'utf8')
    expect(await loader.refresh()).toMatchObject({ status: 'applied', version: 'user-2' })
    expect(retrieve).toHaveBeenCalledTimes(2)
    expect(options.applied).toContainEqual(expect.arrayContaining([
      expect.objectContaining({ provider: 'upstream-sdkwork' }),
    ]))

    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession({
      scope: { organizationId: '43', userId: '9' },
      sessionId: 'session-3',
    })), 'utf8')
    expect(await loader.refresh()).toMatchObject({ status: 'applied', version: 'org-43' })
    expect(retrieve).toHaveBeenCalledTimes(3)
    const cached = JSON.parse(await readFile(options.cacheFile, 'utf8')) as { scope: Record<string, string> }
    expect(cached.scope.organizationId).toBe('43')
    expect(cached.scope.userId).toBe('9')
  })

  it('hydrates the matching organization cache before a failing remote read', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    await writeFile(join(dir, 'cache.json'), JSON.stringify(cachePayload()), 'utf8')
    const retrieve = vi.fn(async () => { throw new Error('network down') })
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toMatchObject({ status: 'failed', code: 'model_provider_config.transport_failed' })
    expect(options.applied[0]).toHaveLength(1)
    expect(loader.status().providerCount).toBe(1)
  })

  it('ignores a cache written for a different organization or user', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    await writeFile(join(dir, 'cache.json'), JSON.stringify(cachePayload({
      ...ORG_SCOPE,
      organizationId: '7',
    }, document({ version: 'other-org' }))), 'utf8')
    const retrieve = vi.fn(async () => document({ version: 'fresh' }))
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toEqual({ status: 'applied', version: 'fresh', providerCount: 1, modelCount: 1 })
    expect(options.applied).toHaveLength(1)

    const secondDir = await tempDir()
    await writeFile(join(secondDir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    await writeFile(join(secondDir, 'cache.json'), JSON.stringify(cachePayload({
      ...ORG_SCOPE,
      userId: '99',
    }, document({ version: 'other-user' }))), 'utf8')
    const secondRetrieve = vi.fn(async () => document({ version: 'fresh-user' }))
    const secondOptions = loaderOptions(secondDir, { retrieve: secondRetrieve })
    const secondLoader = new RemoteModelProviderConfigLoader(secondOptions)
    expect(await secondLoader.refresh()).toMatchObject({ status: 'applied', version: 'fresh-user' })
    expect(secondOptions.applied).toHaveLength(1)
  })

  it('reads a projected document only for a confirmed organization session', async () => {
    const dir = await tempDir()
    const documentFile = join(dir, 'model-provider-config.json')
    await writeFile(join(dir, 'session.json'), JSON.stringify({ encrypted: true, payload: 'ciphertext' }), 'utf8')
    await writeFile(join(dir, 'relay-session.json'), JSON.stringify({
      version: 1,
      authToken: 'auth',
      savedAt: '2026-12-28T00:00:00.000Z',
      scope: ORG_SCOPE,
    }), 'utf8')
    await writeFile(documentFile, JSON.stringify({
      version: 1,
      scope: ORG_SCOPE,
      modality: 'text',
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

  it('invalidates the desktop relay scope and cache when the login becomes tenant', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify({ encrypted: true, payload: 'ciphertext' }), 'utf8')
    await writeFile(join(dir, 'relay-session.json'), JSON.stringify({
      version: 1,
      authToken: 'auth',
      savedAt: '2026-12-28T00:00:00.000Z',
      scope: ORG_SCOPE,
    }), 'utf8')
    await writeFile(join(dir, 'cache.json'), JSON.stringify(cachePayload()), 'utf8')
    const retrieve = vi.fn(async () => { throw new Error('network unavailable') })
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toEqual({ status: 'skipped', reason: 'no-token' })
    expect(loader.status().providerCount).toBe(1)

    await writeFile(join(dir, 'relay-session.json'), JSON.stringify({
      version: 1,
      authToken: 'auth-2',
      savedAt: '2026-12-28T01:00:00.000Z',
      scope: {
        loginScope: 'TENANT',
        tenantId: '100001',
        organizationId: '0',
        userId: '7',
        sessionId: 'tenant-session',
      },
    }), 'utf8')
    expect(await loader.refresh()).toEqual({ status: 'skipped', reason: 'organization-required' })
    expect(retrieve).not.toHaveBeenCalled()
    expect(options.applied.at(-1)).toEqual([])
    await expect(readFile(options.cacheFile, 'utf8')).rejects.toThrow()
  })

  it('ignores a projected document from another login scope', async () => {
    const dir = await tempDir()
    const documentFile = join(dir, 'model-provider-config.json')
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession({
      scope: { organizationId: '43', userId: '9' },
      sessionId: 'session-3',
    })), 'utf8')
    await writeFile(documentFile, JSON.stringify({
      version: 1,
      scope: ORG_SCOPE,
      modality: 'text',
      savedAt: '2026-12-28T00:00:00.000Z',
      source: 'desktop',
      document: document({ version: 'stale-projection' }),
    }), 'utf8')
    const retrieve = vi.fn(async () => document({ version: 'fresh' }))
    const options = loaderOptions(dir, { documentFile, retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toMatchObject({ status: 'applied', version: 'fresh' })
    expect(retrieve).toHaveBeenCalledTimes(1)
  })

  it('does not apply an in-flight response after the login identity changed', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    let resolveFirst!: (value: Record<string, unknown>) => void
    const first = new Promise<Record<string, unknown>>((resolve) => { resolveFirst = resolve })
    const retrieve = vi.fn()
      .mockImplementationOnce(async () => await first)
      .mockResolvedValueOnce(document({ version: 'new-scope' }))
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    const initial = loader.refresh()
    await vi.waitFor(() => { expect(retrieve).toHaveBeenCalledTimes(1) })
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession({
      scope: { userId: '8' },
      sessionId: 'session-2',
    })), 'utf8')
    resolveFirst(document({ version: 'stale-scope' }))
    expect(await initial).toMatchObject({ status: 'skipped' })
    await vi.waitFor(() => { expect(retrieve).toHaveBeenCalledTimes(2) })
    await vi.waitFor(() => { expect(loader.status().version).toBe('new-scope') })
    expect(options.applied.some(batch => batch.some(provider => provider.provider === 'upstream-sdkwork'))).toBe(true)
  })

  it('watches login identity and invalidates without waiting for the poll interval', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    const retrieve = vi.fn(async () => document())
    const options = loaderOptions(dir, {
      retrieve,
      pollIntervalMs: 0,
      identityPollIntervalMs: 20,
    })
    const loader = new RemoteModelProviderConfigLoader(options)
    loader.start()
    try {
      await vi.waitFor(() => { expect(loader.status().providerCount).toBe(1) })
      await writeFile(join(dir, 'session.json'), JSON.stringify(tenantSession()), 'utf8')
      await vi.waitFor(() => { expect(loader.status().state).toBe('organization-required') })
      expect(options.applied.at(-1)).toEqual([])
      await expect(readFile(options.cacheFile, 'utf8')).rejects.toThrow()
      expect(retrieve).toHaveBeenCalledTimes(1)
    } finally {
      loader.dispose()
    }
  })

  it('invalidates immediately on a tenant switch while a refresh is still in flight', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    let resolveSecond!: (value: Record<string, unknown>) => void
    const second = new Promise<Record<string, unknown>>((resolve) => { resolveSecond = resolve })
    const retrieve = vi.fn()
      .mockResolvedValueOnce(document({ version: 'first' }))
      .mockImplementationOnce(async () => await second)
    const options = loaderOptions(dir, {
      retrieve,
      pollIntervalMs: 0,
      identityPollIntervalMs: 20,
    })
    const loader = new RemoteModelProviderConfigLoader(options)
    loader.start()
    try {
      await vi.waitFor(() => { expect(loader.status().version).toBe('first') })
      const inflight = loader.refresh()
      await vi.waitFor(() => { expect(retrieve).toHaveBeenCalledTimes(2) })
      await writeFile(join(dir, 'session.json'), JSON.stringify(tenantSession()), 'utf8')
      await vi.waitFor(() => { expect(loader.status().state).toBe('organization-required') })
      expect(options.applied.at(-1)).toEqual([])
      expect(loader.status().providerCount).toBe(0)
      await expect(readFile(options.cacheFile, 'utf8')).rejects.toThrow()
      resolveSecond(document({ version: 'stale-inflight' }))
      await inflight
      await vi.waitFor(() => { expect(loader.status().state).toBe('organization-required') })
      expect(loader.status().providerCount).toBe(0)
    } finally {
      loader.dispose()
    }
  })

  it('requests the LLM chat modality by default and allows another modality', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    const retrieve = vi.fn(async (_tokens: unknown, _request?: { readonly modality?: string }) => document())
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    await loader.refresh()
    expect(retrieve.mock.calls[0]?.[1]).toEqual({ modality: 'text' })

    const imageOptions = loaderOptions(dir, { retrieve, modality: 'image' })
    const imageLoader = new RemoteModelProviderConfigLoader(imageOptions)
    await imageLoader.refresh()
    expect(retrieve.mock.calls[1]?.[1]).toEqual({ modality: 'image' })

    const allOptions = loaderOptions(dir, { retrieve, modality: 'all' })
    const allLoader = new RemoteModelProviderConfigLoader(allOptions)
    await allLoader.refresh()
    expect(retrieve.mock.calls[2]?.[1]).toBeUndefined()
  })

  it('ignores a projected document for another modality and a cache from another modality', async () => {
    const dir = await tempDir()
    const documentFile = join(dir, 'model-provider-config.json')
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    await writeFile(documentFile, JSON.stringify({
      version: 1,
      scope: ORG_SCOPE,
      modality: 'image',
      savedAt: '2026-12-28T00:00:00.000Z',
      source: 'desktop',
      document: document({ version: 'image-projection' }),
    }), 'utf8')
    await writeFile(join(dir, 'cache.json'), JSON.stringify(cachePayload(ORG_SCOPE, document({ version: 'image-cache' }), 'image')), 'utf8')
    const retrieve = vi.fn(async () => document({ version: 'fresh-text' }))
    const options = loaderOptions(dir, { documentFile, retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    expect(await loader.refresh()).toMatchObject({ status: 'applied', version: 'fresh-text' })
    expect(retrieve).toHaveBeenCalledTimes(1)
    const cached = JSON.parse(await readFile(options.cacheFile, 'utf8')) as { modality: string }
    expect(cached.modality).toBe('text')
  })

  it('rejects an unsupported configured modality', () => {
    expect(() => new RemoteModelProviderConfigLoader(
      loaderOptions('', { modality: 'hologram' }),
    )).toThrow(/unsupported model provider modality/u)
  })

  it('keeps the last known providers when the remote read fails', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'session.json'), JSON.stringify(orgSession()), 'utf8')
    const retrieve = vi.fn(async () => { throw new Error('upstream down') })
    const options = loaderOptions(dir, { retrieve })
    const loader = new RemoteModelProviderConfigLoader(options)
    const result = await loader.refresh()
    expect(result).toMatchObject({ status: 'failed', code: 'model_provider_config.transport_failed' })
    expect(options.applied).toEqual([])
    expect(loader.status().state).toBe('unavailable')
  })
})
