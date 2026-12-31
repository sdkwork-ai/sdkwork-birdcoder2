// @vitest-environment jsdom
/**
 * Service-level Web OAuth redirect callback: a page reload back from the
 * authorize endpoint validates the persisted PKCE flow, exchanges the code
 * through the unified session endpoint with `surface: "web"`, commits the
 * dual-token session into browser storage, and strips the callback parameters.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_UI_IAM_SETTINGS, type UiIamSettings } from '../src/iam-settings.ts'
import type { SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
import type { ILayout } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'
import { resetSdkworkGlobalTokenManager } from '../src/sdkwork-global-token-manager.ts'
import {
  createBrowserIamWebOAuthFlowStore,
  createIamWebOAuthAuthorizeRequest,
  IAM_WEB_OAUTH_FLOW_STORAGE_KEY,
} from '../src/client/iam-web-oauth.ts'

const SESSION = {
  accessToken: 'access.1',
  authToken: 'auth.1',
  refreshToken: 'refresh.1',
  sessionId: 'session-1',
  context: { tenantId: '100001', organizationId: '0', loginScope: 'TENANT' },
  user: { id: 'user-1', email: 'bird@example.test', displayName: 'Bird User' },
}

const httpRequest = vi.fn(async (path: string, _options?: Record<string, unknown>) => {
  if (path === '/app/v3/api/oauth/session_exchanges') return SESSION
  throw new Error(`unexpected request: ${path}`)
})
const profileRetrieve = vi.fn(async () => ({
  id: 'user-1',
  email: 'bird@example.test',
  displayName: 'Bird User',
  firstName: 'Bird',
  lastName: 'User',
  initials: 'BU',
  username: 'bird',
}))

vi.mock('../src/client/iam-runtime.ts', () => ({
  createIamAuthRuntime: (options: { tokenStore: unknown }) => ({
    client: {
      http: { request: httpRequest },
      oauth: { sessionExchanges: { create: vi.fn() } },
      iam: { users: { current: { retrieve: profileRetrieve } } },
    },
    contextStore: { clear: async () => {} },
    tokenStore: options.tokenStore,
    lastSessionValidationError: undefined,
    service: {
      auth: {
        passwordResetRequests: { create: vi.fn() },
        passwordResets: { create: vi.fn() },
        registrations: { create: vi.fn() },
        sessions: {
          create: vi.fn(),
          refresh: vi.fn(),
          current: {
            delete: vi.fn(),
            retrieve: vi.fn(async () => {
              throw new Error('anonymous')
            }),
            update: vi.fn(),
          },
          loginContextSelection: { create: vi.fn() },
          organizationSelection: { create: vi.fn() },
        },
      },
      iam: { users: { current: { retrieve: profileRetrieve } } },
      oauth: {},
      system: { iam: { verificationPolicy: { retrieve: vi.fn() } } },
    },
  }),
}))

import { IamService } from '../src/client/iam-service.ts'

function scopeOf(): SettingsScope<UiIamSettings> {
  return {
    getSnapshot: () => ({
      status: 'ready' as const,
      value: DEFAULT_UI_IAM_SETTINGS,
      base: undefined,
      user: undefined,
      revision: 1,
      writable: true,
      mode: 'host' as const,
    }),
    subscribe: () => () => {},
    set: vi.fn(async () => {}),
    unset: vi.fn(async () => {}),
  }
}

function envOf(): EnvService {
  return {
    isConfigured: () => true,
    apiBaseUrl: () => 'https://api.example.test',
    appId: () => 'sdkwork-birdcoder',
    appKey: () => 'sdkwork-birdcoder',
    accessToken: () => '',
    subscribe: () => () => {},
  } as unknown as EnvService
}

function layoutOf(): ILayout {
  return {
    toggleSidebar: vi.fn(),
    setSidebarVisible: vi.fn(),
    openDetails: vi.fn(),
    closeDetails: vi.fn(),
    setMode: vi.fn(),
  }
}

const storage = new Map<string, string>()

describe('IamService Web OAuth redirect callback', () => {
  beforeEach(() => {
    resetSdkworkGlobalTokenManager()
    storage.clear()
    httpRequest.mockClear()
    profileRetrieve.mockClear()
    httpRequest.mockImplementation(async (path: string) => {
      if (path === '/app/v3/api/oauth/session_exchanges') return SESSION
      throw new Error(`unexpected request: ${path}`)
    })
    globalThis.localStorage = {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value) },
      removeItem: (key) => { storage.delete(key) },
      clear: () => { storage.clear() },
      get length() { return storage.size },
      key: (index: number) => [...storage.keys()][index] ?? null,
    }
    window.history.replaceState(null, '', '/')
  })

  it('redeems the callback code with surface web, persists the session, and cleans the URL', async () => {
    const redirectUri = `${window.location.origin}/`
    const { pending } = await createIamWebOAuthAuthorizeRequest({
      authorizeBaseUrl: 'https://platform.example.test',
      clientId: 'birdcoder',
      redirectUri,
    })
    window.history.replaceState(null, '', `/?code=one-time-code&state=${pending.state}&theme=dark`)

    const service = new IamService(scopeOf(), envOf(), layoutOf())
    await service.bootstrap()

    expect(service.isSignedIn()).toBe(true)
    expect(service.browserSignInFailed()).toBe(false)
    expect(httpRequest).toHaveBeenCalledTimes(1)
    expect(httpRequest.mock.calls[0]?.[0]).toBe('/app/v3/api/oauth/session_exchanges')
    expect(httpRequest.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      contentType: 'application/json',
      skipAuth: true,
      sdkworkUnwrapKind: 'item',
      retry: { maxRetries: 0 },
      body: {
        authorizationCode: 'one-time-code',
        clientId: 'birdcoder',
        codeVerifier: pending.codeVerifier,
        redirectUri,
        surface: 'web',
      },
    })
    const stored = JSON.parse(storage.get('dsh.iam.session') ?? '{}') as Record<string, unknown>
    expect(stored).toMatchObject({ accessToken: 'access.1', authToken: 'auth.1', refreshToken: 'refresh.1' })
    expect(storage.has(IAM_WEB_OAUTH_FLOW_STORAGE_KEY)).toBe(false)
    expect(window.location.search).toBe('?theme=dark')
  })

  it('reports a rejected exchange on the browser-login card and still cleans the URL', async () => {
    const redirectUri = `${window.location.origin}/`
    const { pending } = await createIamWebOAuthAuthorizeRequest({
      authorizeBaseUrl: 'https://platform.example.test',
      clientId: 'birdcoder',
      redirectUri,
    })
    window.history.replaceState(null, '', `/?code=spent-code&state=${pending.state}`)
    httpRequest.mockRejectedValueOnce(Object.assign(new Error('authorization code is invalid or expired'), {
      httpStatus: 400,
      code: 'VALIDATION_ERROR',
    }))

    const service = new IamService(scopeOf(), envOf(), layoutOf())
    await service.bootstrap()

    expect(service.isSignedIn()).toBe(false)
    expect(service.browserSignInFailed()).toBe(true)
    expect(service.browserSignInFailure()).toMatchObject({
      code: 'exchange-failed',
      detail: 'authorization code is invalid or expired',
    })
    expect(storage.has(IAM_WEB_OAUTH_FLOW_STORAGE_KEY)).toBe(false)
    expect(window.location.search).toBe('')
  })

  it('leaves ordinary code and error query parameters alone when no Web login is pending', async () => {
    window.history.replaceState(null, '', '/?code=feature-preview&error=not-an-oauth-callback&tab=models')
    const service = new IamService(scopeOf(), envOf(), layoutOf())

    await service.bootstrap()

    expect(service.isSignedIn()).toBe(false)
    expect(service.browserSignInFailed()).toBe(false)
    expect(httpRequest).not.toHaveBeenCalled()
    expect(window.location.search).toBe('?code=feature-preview&error=not-an-oauth-callback&tab=models')
  })

  it('does not replay a one-time code twice when bootstrap runs again', async () => {
    const redirectUri = `${window.location.origin}/`
    const { pending } = await createIamWebOAuthAuthorizeRequest({
      authorizeBaseUrl: 'https://platform.example.test',
      clientId: 'birdcoder',
      redirectUri,
    })
    window.history.replaceState(null, '', `/?code=once&state=${pending.state}`)
    const service = new IamService(scopeOf(), envOf(), layoutOf())
    await service.bootstrap()
    await service.bootstrap()
    expect(httpRequest).toHaveBeenCalledTimes(1)
    expect(createBrowserIamWebOAuthFlowStore().load()).toBeNull()
  })
})
