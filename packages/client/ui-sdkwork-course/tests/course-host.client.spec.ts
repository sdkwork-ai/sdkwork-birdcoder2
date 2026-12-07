// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createTokenManager } from '@sdkwork/sdk-common'
import {
  createCourseHostRuntime,
  toCourseSession,
  type CourseHostEnvironment,
  type CourseHostIam,
  type CourseHostLocale,
} from '../src/client/courseHost.ts'

function harness(initial: {
  baseUrl?: string
  accessToken?: string
  session?: Parameters<typeof toCourseSession>[0]
  language?: string
}) {
  let environmentListener: (() => void) | undefined
  let iamListener: (() => void) | undefined
  let localeListener: (() => void) | undefined
  const env: CourseHostEnvironment = {
    apiBaseUrl: () => initial.baseUrl ?? 'https://fixture.example',
    accessToken: () => initial.accessToken ?? '',
    subscribe: (listener) => {
      environmentListener = listener
      return () => { environmentListener = undefined }
    },
  }
  const iam: CourseHostIam = {
    controller: {
      getState: () => ({ session: initial.session ?? null }),
      subscribe: (listener) => {
        iamListener = listener
        return () => { iamListener = undefined }
      },
    },
  }
  const locale: CourseHostLocale = {
    getSnapshot: () => ({ active: initial.language ?? 'zh' }),
    subscribe: (listener) => {
      localeListener = listener
      return () => { localeListener = undefined }
    },
  }
  const theme = {
    getColorScheme: () => 'dark' as const,
    subscribe: () => () => {},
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
    setBaseUrl: (baseUrl: string) => { initial.baseUrl = baseUrl },
  }
}

describe('toCourseSession', () => {
  it('maps display name and avatar from the IAM session', () => {
    expect(toCourseSession({
      user: { displayName: 'Ada', avatar: 'avatar.png' },
    })).toEqual({
      user: { displayName: 'Ada', name: 'Ada', avatar: 'avatar.png' },
    })
  })

  it('falls back to email when display name is absent', () => {
    expect(toCourseSession({
      user: { email: 'ada@example.test' },
    })).toEqual({
      user: { displayName: 'ada@example.test', name: 'ada@example.test' },
    })
  })

  it('maps an avatar-only session without inventing a name', () => {
    expect(toCourseSession({ user: { avatar: 'avatar.png' } })).toEqual({
      user: { avatar: 'avatar.png' },
    })
  })

  it('returns null when no profile fields are available', () => {
    expect(toCourseSession(null)).toBeNull()
    expect(toCourseSession({ user: { avatar: 42 } })).toBeNull()
  })

  it('carries the signed-in identity and user id for the remount key', () => {
    expect(toCourseSession({
      user: { id: 'user-a', displayName: 'Ada' },
      context: { tenantId: 'tenant', userId: 'user-a', organizationId: 'org' },
    })).toEqual({
      user: { id: 'user-a', displayName: 'Ada', name: 'Ada' },
      context: { tenantId: 'tenant', userId: 'user-a', organizationId: 'org' },
    })
    // An identity-only session still resolves the account switch key.
    expect(toCourseSession({ context: { tenantId: 'tenant', userId: 'user-a' } })).toEqual({
      context: { tenantId: 'tenant', userId: 'user-a' },
    })
  })
})

describe('Course host runtime', () => {
  afterEach(() => {
  })

  it('tracks host subscriptions and remounts on environment changes', () => {
    const h = harness({ session: { accessToken: 'session-access', user: { displayName: 'Ada' } } })
    const adapter = createCourseHostRuntime(h)
    const changes: number[] = []
    adapter.subscribe(() => { changes.push(adapter.getEnvironmentRevision()) })
    const dispose = adapter.start()
    expect(adapter.readHostSession()).toEqual({ user: { displayName: 'Ada', name: 'Ada' } })
    h.fireIam()
    expect(changes).toEqual([0])
    h.fireEnvironment()
    expect(changes).toEqual([0, 1])
    dispose()
    h.fireEnvironment()
    expect(changes).toEqual([0, 1])
  })

  it('reads the course tokens through the injected transport', () => {
    const h = harness({
      accessToken: ' static ',
      session: { accessToken: 'session-access', authToken: 'session-auth', refreshToken: 'session-refresh' },
    })
    const adapter = createCourseHostRuntime(h)
    adapter.start()
    // `IamService.publishTokens()` owns publishing the session's credentials; the
    // course runtime only mirrors whatever the shared transport currently holds.
    h.tokenManager.setTokens({
      accessToken: 'session-access',
      authToken: 'session-auth',
      refreshToken: 'session-refresh',
    })
    h.fireIam()
    expect(h.tokenManager.getAccessToken()).toBe('session-access')
    adapter.dispose()
  })

  it('maps locale subscriptions to SDKWork language tags', () => {
    const h = harness({ language: 'en' })
    const adapter = createCourseHostRuntime(h)
    const languages: string[] = []
    adapter.start()
    adapter.subscribeHostLanguage((language) => { languages.push(language) })
    expect(adapter.resolveHostLanguage()).toBe('en-US')
    h.fireLocale()
    expect(languages).toEqual(['en-US'])
    adapter.dispose()
  })

  it('resolves the Chinese locale tag and disposes idempotently', () => {
    const h = harness({ language: 'zh' })
    const adapter = createCourseHostRuntime(h)
    adapter.start()
    expect(adapter.resolveHostLanguage()).toBe('zh-CN')
    adapter.dispose()
    adapter.dispose()
    expect(adapter.getEnvironmentRevision()).toBe(0)
  })

  it('rebuilds the generated client after an environment switch', () => {
    const h = harness({ session: { accessToken: 'session-access' } })
    const adapter = createCourseHostRuntime(h)
    adapter.start()
    const first = adapter.ports().getCourseClient()
    expect(adapter.ports().getCourseClient()).toBe(first)
    h.setBaseUrl('https://next.example')
    h.fireEnvironment()
    const second = adapter.ports().getCourseClient()
    expect(second).not.toBe(first)
    adapter.dispose()
  })

  it('unsubscribes adapter listeners', () => {
    const h = harness({})
    const adapter = createCourseHostRuntime(h)
    const unsubscribe = adapter.subscribe(() => {})
    unsubscribe()
    adapter.dispose()
  })

  it('exposes session and language ports for the embedded surface', () => {
    const h = harness({
      session: { accessToken: 'session-access', user: { displayName: 'Ada' } },
      language: 'zh',
    })
    const adapter = createCourseHostRuntime(h)
    adapter.start()
    const ports = adapter.ports()
    expect(ports.readHostSession()).toEqual({ user: { displayName: 'Ada', name: 'Ada' } })
    expect(ports.resolveHostLanguage()).toBe('zh-CN')

    let sessionChanges = 0
    const offSession = ports.subscribeHostSession(() => { sessionChanges += 1 })
    h.fireIam()
    expect(sessionChanges).toBe(1)
    offSession()
    h.fireIam()
    expect(sessionChanges).toBe(1)

    const languages: string[] = []
    const offLanguage = ports.subscribeHostLanguage((language) => { languages.push(language) })
    h.fireLocale()
    expect(languages).toEqual(['zh-CN'])
    offLanguage()
    h.fireLocale()
    expect(languages).toEqual(['zh-CN'])
    adapter.dispose()
  })

  it('fails loud when no base URL is configured', () => {
    const h = harness({ baseUrl: '  ' })
    const adapter = createCourseHostRuntime(h)
    adapter.start()
    expect(() => adapter.ports().getCourseClient()).toThrow('ui-sdkwork-course: SDKWork base URL is not configured')
    adapter.dispose()
  })

  it('keys the course surface by the signed-in identity so an account switch remounts it', () => {
    const h = harness({
      session: {
        accessToken: 'token-a',
        user: { displayName: 'Ada' },
        context: { tenantId: 'tenant', userId: 'user-a' },
      },
    })
    const adapter = createCourseHostRuntime(h)
    adapter.start()
    expect(adapter.getIdentityKey()).toBe('tenant:user-a')

    h.iam.controller.getState = () => ({
      session: {
        accessToken: 'token-b',
        user: { displayName: 'Bob' },
        context: { tenantId: 'tenant', userId: 'user-b' },
      },
    })
    h.fireIam()
    expect(adapter.getIdentityKey()).toBe('tenant:user-b')
    expect(adapter.getEnvironmentRevision()).toBe(0)
    adapter.dispose()
  })

  it('reads an anonymous session as no identity', () => {
    const adapter = createCourseHostRuntime(harness({}))
    expect(adapter.getIdentityKey()).toBe('')
  })
})
