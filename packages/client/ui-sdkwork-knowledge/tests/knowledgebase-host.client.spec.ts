// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import { getKnowledgebasePcSdkPorts, knowledgeSelectionService } from '@sdkwork/knowledgebase-pc-knowledge'
import {
  configureKnowledgebaseHost,
  createKnowledgebaseHostRuntime,
  toKnowledgebaseSession,
  type KnowledgebaseHostEnvironment,
  type KnowledgebaseHostIam,
  type KnowledgebaseHostLocale,
  type KnowledgebaseHostTheme,
} from '../src/client/knowledgebaseHost.ts'

function harness(initial: {
  baseUrl?: string
  accessToken?: string
  session?: Parameters<typeof toKnowledgebaseSession>[0]
  language?: string
  colorScheme?: 'light' | 'dark'
}) {
  let environmentListener: (() => void) | undefined
  let iamListener: (() => void) | undefined
  let localeListener: (() => void) | undefined
  let themeListener: (() => void) | undefined
  const env: KnowledgebaseHostEnvironment = {
    apiBaseUrl: () => initial.baseUrl ?? 'https://fixture.example',
    accessToken: () => initial.accessToken ?? '',
    subscribe: (listener) => {
      environmentListener = listener
      return () => { environmentListener = undefined }
    },
  }
  const iam: KnowledgebaseHostIam = {
    controller: {
      getState: () => ({ session: initial.session ?? null }),
      subscribe: (listener) => {
        iamListener = listener
        return () => { iamListener = undefined }
      },
    },
  }
  const locale: KnowledgebaseHostLocale = {
    getSnapshot: () => ({ active: initial.language ?? 'zh' }),
    subscribe: (listener) => {
      localeListener = listener
      return () => { localeListener = undefined }
    },
  }
  const theme: KnowledgebaseHostTheme = {
    getColorScheme: () => initial.colorScheme ?? 'light',
    subscribe: (listener) => {
      themeListener = listener
      return () => { themeListener = undefined }
    },
  }
  return {
    env,
    iam,
    locale,
    theme,
    tokenManager: createTokenManager(),
    fireEnvironment: () => { environmentListener?.() },
    fireIam: () => { iamListener?.() },
    fireLocale: () => { localeListener?.() },
    fireTheme: () => { themeListener?.() },
  }
}

describe('toKnowledgebaseSession', () => {
  it('maps credentials and user profile with the host identity context as fallback', () => {
    expect(toKnowledgebaseSession({
      accessToken: ' access ',
      authToken: 'auth',
      refreshToken: 'refresh',
      sessionId: 'session',
      user: { id: 'user', displayName: 'Ada', email: 'ada@example.test', avatar: 'avatar' },
      context: { tenantId: 'tenant', userId: 'user', organizationId: 'org', deploymentMode: 'cloud' },
    }, '')).toEqual({
      accessToken: 'access',
      authToken: 'auth',
      refreshToken: 'refresh',
      sessionId: 'session',
      user: { id: 'user', displayName: 'Ada', email: 'ada@example.test', avatarUrl: 'avatar' },
      context: { tenantId: 'tenant', userId: 'user', organizationId: 'org', iamDeploymentMode: 'cloud' },
    })
  })

  it('requires usable credentials and keeps auth-only sessions', () => {
    expect(toKnowledgebaseSession(null, '')).toBeNull()
    expect(toKnowledgebaseSession({ accessToken: 'token', user: { displayName: 'No id' } }, '')).toEqual({ accessToken: 'token' })
    expect(toKnowledgebaseSession({ authToken: 'auth', user: { id: 'user' } }, '')).toEqual({
      authToken: 'auth',
      user: { id: 'user' },
    })
  })

  it('fills the context user id from the session user when IAM omits it', () => {
    expect(toKnowledgebaseSession({
      accessToken: 'opaque',
      user: { id: 'user-a' },
      context: { tenantId: 'tenant', organizationId: '0' },
    }, '')).toEqual({
      accessToken: 'opaque',
      user: { id: 'user-a' },
      context: { tenantId: 'tenant', userId: 'user-a', organizationId: '0' },
    })
  })

  it('prefers IAM session tokens over env bootstrap access token', () => {
    const bootstrapToken = 'header.payload.signature'
    expect(toKnowledgebaseSession({
      accessToken: 'session-access', authToken: 'session-auth', refreshToken: 'session-refresh',
    }, bootstrapToken)).toEqual({
      accessToken: 'session-access',
      authToken: 'session-auth',
      refreshToken: 'session-refresh',
    })
  })

  it('falls back to env bootstrap access token when IAM session has no access token', () => {
    const bootstrapToken = 'header.payload.signature'
    expect(toKnowledgebaseSession({ authToken: 'auth' }, bootstrapToken)).toEqual({
      accessToken: bootstrapToken,
      authToken: 'auth',
    })
  })
})

describe('Knowledgebase host runtime', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('tracks host subscriptions and remounts on environment changes', () => {
    const h = harness({ session: { accessToken: 'session-access', authToken: 'session-auth' } })
    const adapter = createKnowledgebaseHostRuntime(h)
    const changes: number[] = []
    adapter.subscribe(() => { changes.push(adapter.getEnvironmentRevision()) })
    const dispose = adapter.start()
    expect(adapter.readHostSession()).toEqual({ accessToken: 'session-access', authToken: 'session-auth' })
    // Publishing the session's credentials belongs to `IamService.publishTokens()`;
    // this host only reads the transport it was handed.
    expect(h.tokenManager).toBeDefined()
    h.fireEnvironment()
    expect(changes).toEqual([1])
    dispose()
    h.fireEnvironment()
    expect(changes).toEqual([1])
  })

  it('shares the host token manager with the embedded runtime', () => {
    const h = harness({ session: { accessToken: 'session-access', authToken: 'session-auth' } })
    const adapter = configureKnowledgebaseHost({
      env: h.env,
      iam: h.iam,
      locale: h.locale,
      theme: h.theme,
      tokenManager: h.tokenManager,
    })
    try {
      expect(getKnowledgebasePcSdkPorts().getTokenManager?.()).toBe(h.tokenManager)
    } finally {
      adapter.dispose()
    }
  })

  it('initializes the app runtime so the catalog lists bases before the Knowledge page mounts', async () => {
    const h = harness({
      session: { accessToken: 'opaque-access', context: { tenantId: 'tenant-1', userId: 'user-1' } },
    })
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      code: 0,
      data: { item: { id: '501', name: '我的知识库', category: null, icon: null } },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as never)
    const adapter = configureKnowledgebaseHost({
      env: h.env,
      iam: h.iam,
      locale: h.locale,
      theme: h.theme,
      tokenManager: h.tokenManager,
    })
    try {
      adapter.ensureRuntime()
      adapter.ensureRuntime()
      await expect(knowledgeSelectionService.getBases()).resolves.toEqual([
        expect.objectContaining({ id: '501', name: '我的知识库', type: 'personal' }),
      ])
      const urls = fetchMock.mock.calls.map(call => String(call[0]))
      expect(urls).toEqual([
        'https://fixture.example/app/v3/api/knowledge/spaces',
        'https://fixture.example/app/v3/api/knowledge/spaces/501',
      ])
      // A same-identity token refresh mirrors the host session without rebuilding.
      h.fireIam()
      adapter.ensureRuntime()
    } finally {
      adapter.dispose()
      adapter.ensureRuntime()
      fetchSpy.mockRestore()
    }
  })

  it('rebinds the app runtime when the signed-in identity changes', async () => {
    const h = harness({})
    let session: Parameters<typeof toKnowledgebaseSession>[0] = null
    h.iam.controller.getState = () => ({ session })
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      code: 0,
      data: { item: { id: '501', name: '我的知识库', category: null, icon: null } },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as never)
    const adapter = configureKnowledgebaseHost({
      env: h.env,
      iam: h.iam,
      locale: h.locale,
      theme: h.theme,
      tokenManager: h.tokenManager,
    })
    try {
      adapter.ensureRuntime()
      await expect(knowledgeSelectionService.getBases()).rejects.toMatchObject({ code: 'runtime.tenantMissing' })
      session = { accessToken: 'opaque-access', context: { tenantId: 'tenant-2', userId: 'user-2' } }
      h.fireIam()
      adapter.ensureRuntime()
      await expect(knowledgeSelectionService.getBases()).resolves.toEqual([
        expect.objectContaining({ id: '501', name: '我的知识库', type: 'personal' }),
      ])
      const urls = fetchMock.mock.calls.map(call => String(call[0]))
      expect(urls).toHaveLength(2)
      expect(urls.some(url => url.endsWith('/knowledge/spaces'))).toBe(true)
      expect(urls.some(url => url.endsWith('/knowledge/spaces/501'))).toBe(true)
    } finally {
      adapter.dispose()
      fetchSpy.mockRestore()
    }
  })

  it('maps locale subscriptions to SDKWork language tags', () => {
    const h = harness({ language: 'en' })
    const adapter = createKnowledgebaseHostRuntime(h)
    const languages: string[] = []
    adapter.start()
    adapter.subscribeHostLanguage((language) => { languages.push(language) })
    expect(adapter.resolveHostLanguage()).toBe('en-US')
    h.fireLocale()
    expect(languages).toEqual(['en-US'])
    adapter.dispose()
  })

  it('maps theme subscriptions to host color-scheme tags', () => {
    const h = harness({ colorScheme: 'dark' })
    const adapter = createKnowledgebaseHostRuntime(h)
    expect(adapter.resolveHostColorScheme()).toBe('dark')
  })

  it('keys the surface by the signed-in identity so an account switch remounts it', () => {
    const h = harness({
      session: { accessToken: 'token-a', context: { tenantId: 'tenant', userId: 'user-a' } },
    })
    const adapter = createKnowledgebaseHostRuntime(h)
    adapter.start()
    expect(adapter.getIdentityKey()).toBe('tenant:user-a')

    h.iam.controller.getState = () => ({
      session: { accessToken: 'token-b', context: { tenantId: 'tenant', userId: 'user-b' } },
    })
    h.fireIam()
    expect(adapter.getIdentityKey()).toBe('tenant:user-b')
    expect(adapter.getEnvironmentRevision()).toBe(0)
    adapter.dispose()
  })

  it('derives the identity from host context tenant plus session user id, and requires both', () => {
    const tenantAndUser = createKnowledgebaseHostRuntime(harness({
      session: { accessToken: 'token', user: { id: 'user-a' }, context: { tenantId: 'tenant' } },
    }))
    expect(tenantAndUser.getIdentityKey()).toBe('tenant:user-a')
    const tenantOnly = createKnowledgebaseHostRuntime(harness({
      session: { accessToken: 'token', context: { tenantId: 'tenant' } },
    }))
    expect(tenantOnly.getIdentityKey()).toBe('')
    const userOnly = createKnowledgebaseHostRuntime(harness({
      session: { accessToken: 'token', user: { id: 'user-a' } },
    }))
    expect(userOnly.getIdentityKey()).toBe('')
    expect(createKnowledgebaseHostRuntime(harness({})).getIdentityKey()).toBe('')
  })
})
