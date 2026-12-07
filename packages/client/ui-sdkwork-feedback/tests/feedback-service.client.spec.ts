import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTokenManager, type AuthTokenManager } from '@sdkwork/sdk-common'
import { createAppStoreClient } from '@sdkwork/appstore-app-sdk'
import type { AppStoreClient, FeedbackCreateRequest } from '@sdkwork/appstore-app-sdk'
import { FeedbackService } from '../src/client/feedback-service.ts'
import type { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'

// The appstore SDK faces this spec mocks at the module boundary; vitest
// hoists the mock above the imports.
vi.mock('@sdkwork/appstore-app-sdk', () => ({
  createAppStoreClient: vi.fn(),
}))

/** The catalog submit face every client fake shares. */
const submitFeedbackMock = vi.fn(async () => ({}))

/** A client fake with the catalog facade the service composes. */
function clientOf(): AppStoreClient {
  return { catalog: { submitFeedback: submitFeedbackMock } } as unknown as AppStoreClient
}

/**
 * The credential transport the plugin injects.
 *
 * `IamService.publishTokens()` keeps it current in the app; a spec only has to prove
 * the service forwards the manager it was handed.
 * @returns a fresh manager.
 */
function managerOf(): AuthTokenManager {
  return createTokenManager()
}

/** A scriptable environment service carrying the shared sdkwork profile. */
function envOf(profile: Partial<{ apiBaseUrl: string; appKey: string; accessToken: string }> = {}): {
  env: EnvService
  setProfile(next: Partial<{ apiBaseUrl: string; appKey: string; accessToken: string }>): void
} {
  let current = { apiBaseUrl: 'https://api.birdcoder.com', appKey: 'sdkwork-birdcoder', accessToken: '', ...profile }
  const listeners = new Set<() => void>()
  return {
    env: {
      isConfigured: () => current.apiBaseUrl.trim() !== '',
      apiBaseUrl: () => current.apiBaseUrl,
      appId: () => 'sdkwork-birdcoder',
      appKey: () => current.appKey,
      accessToken: () => current.accessToken,
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    } as unknown as EnvService,
    setProfile(next) {
      current = { ...current, ...next }
      for (const listener of listeners) listener()
    },
  }
}

describe('FeedbackService', () => {
  beforeEach(() => {
    submitFeedbackMock.mockClear()
    vi.mocked(createAppStoreClient).mockReset()
    vi.mocked(createAppStoreClient).mockReturnValue(clientOf())
  })

  afterEach(() => {
    resetSdkworkGlobalTokenManager()
  })

  it('is configured from the environment profile and unconfigured with an empty base URL', () => {
    const defaults = envOf()
    expect(new FeedbackService(defaults.env, managerOf()).isConfigured()).toBe(true)

    const blank = envOf({ apiBaseUrl: '' })
    expect(new FeedbackService(blank.env, managerOf()).isConfigured()).toBe(false)
  })

  it('reflects environment moves into isConfigured', () => {
    const env = envOf()
    const service = new FeedbackService(env.env, managerOf())
    env.setProfile({ apiBaseUrl: '' })
    expect(service.isConfigured()).toBe(false)
    env.setProfile({ apiBaseUrl: 'https://api.birdcoder.com' })
    expect(service.isConfigured()).toBe(true)
  })

  it('rejects blank content before touching the client', async () => {
    const env = envOf()
    const service = new FeedbackService(env.env, managerOf())
    await expect(service.submit({ type: 'bug', content: '   ' })).rejects.toThrow('Feedback content is required')
    expect(vi.mocked(createAppStoreClient)).not.toHaveBeenCalled()
  })

  it('submits through the lazily built appstore client with the environment app key', async () => {
    const env = envOf({ appKey: 'sdkwork-birdcoder-test' })
    const service = new FeedbackService(env.env, managerOf())
    await service.submit({ type: 'suggestion', content: 'Add dark mode', contact: 'me@example.com' })
    expect(vi.mocked(createAppStoreClient)).toHaveBeenCalledTimes(1)
    expect(submitFeedbackMock).toHaveBeenCalledWith({
      type: 'suggestion',
      content: 'Add dark mode',
      contact: 'me@example.com',
      appKey: 'sdkwork-birdcoder-test',
    })
  })

  it('omits the contact field for a blank contact and trims the content', async () => {
    const env = envOf()
    const service = new FeedbackService(env.env, managerOf())
    await service.submit({ type: 'other', content: '  hello  ', contact: '  ' })
    expect(submitFeedbackMock).toHaveBeenCalledWith({
      type: 'other',
      content: 'hello',
      appKey: 'sdkwork-birdcoder',
    } satisfies FeedbackCreateRequest)
  })

  it('rebuilds the client when the environment base URL changes', async () => {
    const env = envOf()
    const service = new FeedbackService(env.env, managerOf())
    await service.submit({ type: 'bug', content: 'first' })
    env.setProfile({ apiBaseUrl: 'https://api.staging.sdkwork.com' })
    await service.submit({ type: 'bug', content: 'second' })
    expect(vi.mocked(createAppStoreClient)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(createAppStoreClient).mock.calls[0][0].baseUrl).toBe('https://api.birdcoder.com')
    expect(vi.mocked(createAppStoreClient).mock.calls[1][0].baseUrl).toBe('https://api.staging.sdkwork.com')
  })

  it('fails loud while unconfigured', async () => {
    const env = envOf({ apiBaseUrl: '' })
    const service = new FeedbackService(env.env, managerOf())
    await expect(service.submit({ type: 'bug', content: 'x' })).rejects.toThrow('baseUrl is not configured')
    expect(vi.mocked(createAppStoreClient)).not.toHaveBeenCalled()
  })

  it('opens through the attached modal actions', () => {
    const env = envOf()
    const service = new FeedbackService(env.env, managerOf())
    const open = vi.fn()
    const close = vi.fn()
    service.attachModal({ open, close })
    service.open()
    expect(open).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
  })

  it('hands the injected transport to the client unchanged', async () => {
    const env = envOf({ accessToken: 'env-access' })
    const manager = managerOf()
    const service = new FeedbackService(env.env, manager)
    await service.submit({ type: 'bug', content: 'merged tokens' })
    // The merge of session and env credentials belongs to `IamService.publishTokens()`,
    // so this surface only has to forward the instance every SDKWork client shares.
    expect(vi.mocked(createAppStoreClient).mock.calls[0][0].tokenManager).toBe(manager)
  })

  it('observes a credential move through the shared transport without a client rebuild', async () => {
    const env = envOf()
    const manager = managerOf()
    const service = new FeedbackService(env.env, manager)
    manager.setTokens({ authToken: 'at-1', accessToken: 'ac-1' })
    await service.submit({ type: 'bug', content: 'with tokens' })
    const tokenManager = vi.mocked(createAppStoreClient).mock.calls[0][0].tokenManager
    expect(tokenManager?.getAuthToken()).toBe('at-1')
    expect(tokenManager?.getAccessToken()).toBe('ac-1')

    // IAM keeps the one manager current; the client reads the new value in place.
    manager.setTokens({ authToken: 'at-2', accessToken: 'ac-2' })
    await service.submit({ type: 'bug', content: 'again' })
    expect(tokenManager?.getAuthToken()).toBe('at-2')
    expect(vi.mocked(createAppStoreClient)).toHaveBeenCalledTimes(1)
  })

  it('keeps the client tokenless while nothing published credentials', async () => {
    const env = envOf()
    const service = new FeedbackService(env.env, managerOf())
    await service.submit({ type: 'bug', content: 'anonymous' })
    const tokenManager = vi.mocked(createAppStoreClient).mock.calls[0][0].tokenManager
    expect(tokenManager?.getAuthToken()).toBeUndefined()
  })
})
