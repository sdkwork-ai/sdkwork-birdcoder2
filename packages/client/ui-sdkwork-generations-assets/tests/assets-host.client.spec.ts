// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import {
  createAssetsHostRuntime,
  normalizeAssetsGatewayBaseUrl,
  toAssetsSession,
  type AssetsHostEnvironment,
  type AssetsHostIam,
  type AssetsHostLocale,
  type AssetsHostTheme,
} from '../src/client/assetsHost.ts'

const sdkSeams = vi.hoisted(() => ({
  initVoice: vi.fn(),
  initDrive: vi.fn(),
}))

vi.mock('@sdkwork/agents-pc-core/sdk/voiceAppSdkClient', () => ({
  initVoiceAppSdkClient: sdkSeams.initVoice,
}))
vi.mock('@sdkwork/agents-pc-core/sdk/driveAppSdkClient', () => ({
  initDriveAppSdkClient: sdkSeams.initDrive,
}))
vi.mock('@sdkwork/agents-pc-core/session', () => ({
  clearAppSdkSessionTokens: vi.fn(),
  createSdkworkChatRequestContextInterceptors: vi.fn(() => ({ request: [] })),
  persistAppSdkSessionTokens: vi.fn(),
}))

function harness(initial: {
  baseUrl?: string
  accessToken?: string
  session?: Parameters<typeof toAssetsSession>[0]
  language?: string
  colorScheme?: 'light' | 'dark'
}) {
  let environmentListener: (() => void) | undefined
  let iamListener: (() => void) | undefined
  let baseUrl = initial.baseUrl ?? 'https://fixture.example'
  const env: AssetsHostEnvironment = {
    apiBaseUrl: () => baseUrl,
    accessToken: () => initial.accessToken ?? '',
    subscribe: (listener) => {
      environmentListener = listener
      return () => { environmentListener = undefined }
    },
  }
  const iam: AssetsHostIam = {
    controller: {
      getState: () => ({ session: initial.session ?? null }),
      subscribe: (listener) => {
        iamListener = listener
        return () => { iamListener = undefined }
      },
    },
  }
  const locale: AssetsHostLocale = {
    getSnapshot: () => ({ active: initial.language ?? 'zh' }),
    subscribe: () => () => {},
  }
  const theme: AssetsHostTheme = {
    getColorScheme: () => initial.colorScheme ?? 'light',
    subscribe: () => () => {},
  }
  const tokenManager = createTokenManager()
  return {
    env,
    iam,
    locale,
    theme,
    tokenManager,
    fireEnvironment: () => { environmentListener?.() },
    fireIam: () => { iamListener?.() },
    setBaseUrl: (next: string) => { baseUrl = next },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('normalizeAssetsGatewayBaseUrl', () => {
  it('strips a duplicated app API suffix', () => {
    expect(normalizeAssetsGatewayBaseUrl('https://fixture.example/app/v3/api'))
      .toBe('https://fixture.example')
  })
})

describe('toAssetsSession', () => {
  it('maps IAM credentials and user fields', () => {
    expect(toAssetsSession({
      accessToken: ' access ',
      authToken: 'auth',
      refreshToken: 'refresh',
      sessionId: 'session',
      user: { id: 'user', displayName: 'Ada', email: 'ada@example.test', avatar: 'avatar' },
    }, '')).toEqual({
      accessToken: 'access',
      authToken: 'auth',
      refreshToken: 'refresh',
      sessionId: 'session',
      user: { id: 'user', displayName: 'Ada', email: 'ada@example.test', avatar: 'avatar' },
    })
  })

  it('prefers the IAM access token over the static bootstrap token', () => {
    expect(toAssetsSession({ accessToken: 'iam-access', authToken: 'auth' }, 'bootstrap')).toEqual({
      accessToken: 'iam-access',
      authToken: 'auth',
    })
  })

  it('forwards the signed-in identity context the Agents PC store scopes by', () => {
    expect(toAssetsSession({
      accessToken: 'access',
      authToken: 'auth',
      user: { id: 'user' },
      context: {
        appId: 'sdkwork-birdcoder',
        tenantId: 'tenant',
        userId: 'user',
        organizationId: 'org',
        sessionId: 'context-session',
      },
    }, '')).toEqual({
      accessToken: 'access',
      authToken: 'auth',
      user: { id: 'user' },
      context: {
        appId: 'sdkwork-birdcoder',
        tenantId: 'tenant',
        userId: 'user',
        organizationId: 'org',
        sessionId: 'context-session',
      },
    })
    // The Agents PC context requires the application id: a partial context is
    // dropped instead of writing a half-applicable account scope.
    expect(toAssetsSession({
      accessToken: 'access',
      authToken: 'auth',
      context: { tenantId: 'tenant', userId: 'user' },
    }, '')).toEqual({ accessToken: 'access', authToken: 'auth' })
  })
})

describe('AssetsHostRuntime', () => {
  it('initializes the voice and Drive SDKs against the active gateway', () => {
    const fixture = harness({ baseUrl: 'https://first.example' })
    const runtime = createAssetsHostRuntime(fixture)
    runtime.start()
    expect(sdkSeams.initVoice).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: 'https://first.example',
      platform: 'pc',
      tokenManager: fixture.tokenManager,
    }))
    // The Drive client speaks the full app API base, not the gateway root.
    expect(sdkSeams.initDrive).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: 'https://first.example/app/v3/api',
      authMode: 'dual-token',
      platform: 'pc',
      tokenManager: fixture.tokenManager,
    }))
    runtime.dispose()
  })

  it('moves both SDK bases with an environment switch', () => {
    const fixture = harness({ baseUrl: 'https://first.example/app/v3/api' })
    const runtime = createAssetsHostRuntime(fixture)
    runtime.start()
    fixture.setBaseUrl('https://second.example')
    fixture.fireEnvironment()
    expect(sdkSeams.initVoice).toHaveBeenLastCalledWith(expect.objectContaining({
      baseUrl: 'https://second.example',
    }))
    expect(sdkSeams.initDrive).toHaveBeenLastCalledWith(expect.objectContaining({
      baseUrl: 'https://second.example/app/v3/api',
    }))
    runtime.dispose()
  })

  it('leaves the SDKs alone when no gateway is configured', () => {
    const runtime = createAssetsHostRuntime(harness({ baseUrl: '' }))
    runtime.start()
    expect(sdkSeams.initVoice).not.toHaveBeenCalled()
    expect(sdkSeams.initDrive).not.toHaveBeenCalled()
    runtime.dispose()
  })

  it('remounts after an environment switch and maps locale tags', () => {
    const fixture = harness({ baseUrl: 'https://first.example', language: 'en' })
    const runtime = createAssetsHostRuntime(fixture)
    runtime.start()
    expect(runtime.getEnvironmentRevision()).toBe(0)
    expect(runtime.resolveHostLanguage()).toBe('en-US')

    fixture.fireEnvironment()
    expect(runtime.getEnvironmentRevision()).toBe(1)
    runtime.dispose()
  })

  it('keys the surface by the signed-in identity so an account switch remounts it', () => {
    const fixture = harness({
      session: { accessToken: 'token-a', context: { appId: 'app', tenantId: 'tenant', userId: 'user-a' } },
    })
    const runtime = createAssetsHostRuntime(fixture)
    runtime.start()
    expect(runtime.getIdentityKey()).toBe('tenant:user-a')

    fixture.iam.controller.getState = () => ({
      session: { accessToken: 'token-b', context: { appId: 'app', tenantId: 'tenant', userId: 'user-b' } },
    })
    fixture.fireIam()
    expect(runtime.getIdentityKey()).toBe('tenant:user-b')
    expect(runtime.getEnvironmentRevision()).toBe(0)
    runtime.dispose()
  })

  it('falls back to the profile id and reads an anonymous session as no identity', () => {
    const signedIn = createAssetsHostRuntime(harness({
      session: { accessToken: 'token', user: { id: 'user-a' }, context: { tenantId: 'tenant' } },
    }))
    expect(signedIn.getIdentityKey()).toBe('tenant:user-a')
    expect(createAssetsHostRuntime(harness({})).getIdentityKey()).toBe('')
  })
})
