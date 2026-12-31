// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SdkworkDesktopBridgeShape } from '@sdkwork/iam-desktop-auth'
import { SdkworkDesktopAuthError } from '@sdkwork/iam-desktop-auth'

const desktop = {
  begin: vi.fn(async () => {}),
  cancel: vi.fn(async () => {}),
  isWaiting: vi.fn(() => false),
  authorizeUrl: vi.fn((): string | undefined => 'https://platform.example/iam/oauth/authorize?state=s'),
  resumePendingLoopback: vi.fn(async () => false),
  subscribe: vi.fn(() => () => {}),
  completePendingCallbackFromLaunch: vi.fn(async () => false),
  callbackDiagnostics: vi.fn((): IamDesktopCallbackDiagnostics | undefined => undefined),
  dispose: vi.fn(),
}

vi.mock('../src/client/iam-desktop.ts', () => ({
  createIamDesktopLogin: vi.fn(() => desktop),
  readSdkworkDesktopBridge: vi.fn(() => {
    const value = (globalThis as { sdkworkDesktop?: unknown }).sdkworkDesktop
    return value === undefined ? undefined : value
  }),
  readSdkworkDesktopIamSessionBridge: vi.fn(() => {
    const value = (globalThis as { sdkworkDesktop?: { iamSession?: unknown } }).sdkworkDesktop?.iamSession
    return value === undefined ? undefined : value
  }),
}))

/** The committing path reads the account profile; keep that read off the network. */
vi.mock('@sdkwork/iam-app-sdk', () => ({
  appApiPath: (path: string) => `/app/v3/api${path}`,
  createClient: vi.fn(() => ({
    iam: {
      users: {
        current: {
          retrieve: vi.fn(async () => ({
            id: 'u1',
            email: 'a@example.com',
            username: 'a-user',
            displayName: 'A User',
            firstName: 'A',
            lastName: 'User',
            initials: 'AU',
          })),
        },
      },
    },
    setTokenManager: vi.fn(),
  })),
}))

import { IamService } from '../src/client/iam-service.ts'
import { createIamDesktopLogin } from '../src/client/iam-desktop.ts'
import type { IamDesktopCallbackDiagnostics } from '../src/client/iam-desktop.ts'
import { createClient } from '@sdkwork/iam-app-sdk'
import { DEFAULT_UI_IAM_SETTINGS, type UiIamSettings } from '../src/iam-settings.ts'
import type { SettingsScope } from '@deepseek-ai/dsh-client-runtime/client'
import type { ILayout } from '@deepseek-ai/dsh-client-ui-layout/client'
import { EnvService } from '@deepseek-ai/dsh-client-ui-sdkwork-env/client'

const BRIDGE: SdkworkDesktopBridgeShape = {
  deepLinks: { getInitialUrl: async () => null, onOpenUrl: () => () => {} },
  shellOpen: { open: async () => {} },
}

function scopeOf(initial: Partial<UiIamSettings> = {}): SettingsScope<UiIamSettings> {
  const value: UiIamSettings = { ...DEFAULT_UI_IAM_SETTINGS, ...initial }
  return {
    getSnapshot: () => ({ status: 'ready' as const, value, base: undefined, user: undefined, revision: 1, writable: true, mode: 'host' as const }),
    subscribe: () => () => {},
    set: vi.fn(async () => {}),
    unset: vi.fn(async () => {}),
  }
}

/**
 * A settings scope that starts `loading`, as it does when the welcome hand-off
 * runs at apply time, and resolves when the Host document arrives.
 * @returns the scope and the resolver that publishes the first section.
 */
function deferredScope(): {
  scope: SettingsScope<UiIamSettings>
  resolve(initial: Partial<UiIamSettings>): void
} {
  let snapshot: ReturnType<SettingsScope<UiIamSettings>['getSnapshot']> = {
    status: 'loading' as const,
    value: undefined,
    base: undefined,
    user: undefined,
    revision: undefined,
    writable: true,
    mode: 'host' as const,
  }
  const listeners = new Set<() => void>()
  return {
    scope: {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      set: vi.fn(async () => {}),
      unset: vi.fn(async () => {}),
    },
    resolve: (initial) => {
      snapshot = {
        ...snapshot,
        status: 'ready' as const,
        value: { ...DEFAULT_UI_IAM_SETTINGS, ...initial },
        revision: 1,
      }
      for (const listener of [...listeners]) listener()
    },
  }
}

/**
 * Environment service stand-in: the base class resolves the profile from a
 * settings scope, so the spec overrides only the active-profile reads it
 * exercises. A structural stub would need a cast past EnvService's private
 * state, which the repository forbids for new code.
 */
class StubEnvService extends EnvService {
  private readonly envListeners = new Set<() => void>()

  constructor(private configuredBaseUrl: string) {
    super({
      getSnapshot: () => ({
        status: 'unavailable' as const,
        value: undefined,
        base: undefined,
        user: undefined,
        revision: undefined,
        writable: false,
      }),
      subscribe: () => () => {},
      mutate: async () => false,
      set: async () => false,
      unset: async () => false,
    })
  }

  /**
   * Point the active profile at another IAM app-api origin, mid-session.
   *
   * The base class only emits on its own scope, which this stub keeps empty, so
   * the profile move is announced here for the watchers that wait for it.
   */
  useBaseUrl(apiBaseUrl: string): void {
    this.configuredBaseUrl = apiBaseUrl
    for (const listener of [...this.envListeners]) listener()
  }

  override subscribe(listener: () => void): () => void {
    this.envListeners.add(listener)
    return () => { this.envListeners.delete(listener) }
  }

  override isConfigured(): boolean {
    return this.configuredBaseUrl.trim() !== ''
  }

  override apiBaseUrl(): string {
    return this.configuredBaseUrl
  }

  override appId(): string {
    return 'sdkwork-birdcoder'
  }

  override appKey(): string {
    return 'sdkwork-birdcoder'
  }

  override accessToken(): string {
    return ''
  }
}

function envOf(apiBaseUrl: string): EnvService {
  return new StubEnvService(apiBaseUrl)
}

function layoutOf(): ILayout {
  return { toggleSidebar: vi.fn(), setSidebarVisible: vi.fn(), openDetails: vi.fn(), closeDetails: vi.fn(), setMode: vi.fn() }
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'sdkworkDesktop')
  Reflect.deleteProperty(globalThis, '__DSH_OEM__')
  Reflect.deleteProperty(globalThis, '__DSH_IAM_SIGN_IN__')
  vi.clearAllMocks()
  // Restore the stub login the shared factory returns, so a test that flips
  // `isWaiting` cannot change the next test's start.
  desktop.isWaiting.mockReturnValue(false)
  desktop.resumePendingLoopback.mockResolvedValue(false)
  desktop.authorizeUrl.mockReturnValue('https://platform.example/iam/oauth/authorize?state=s')
})

describe('IamService desktop browser login', () => {
  it('uses the Web redirect in a plain page and the preload bridge on desktop', () => {
    expect(new IamService(scopeOf(), envOf('https://api.example'), layoutOf()).browserSignInAvailable()).toBe(true)
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    expect(new IamService(scopeOf(), envOf('https://api.example'), layoutOf()).browserSignInAvailable()).toBe(true)
  })

  it('keeps the built-in in-app login on a plain Web page under the default auto method', async () => {
    const navigateTo = vi.fn()
    const service = new IamService(
      scopeOf(),
      envOf('https://api.example'),
      layoutOf(),
      { navigateTo },
    )
    const openBrowser = vi.fn()
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser, close: vi.fn() })

    service.startSignIn()
    expect(openLogin).toHaveBeenCalledTimes(1)
    expect(openBrowser).not.toHaveBeenCalled()
    expect(navigateTo).not.toHaveBeenCalled()
    expect(desktop.begin).not.toHaveBeenCalled()
  })

  it('opens the built-in in-app login for the welcome request on plain Web by default', async () => {
    Reflect.set(globalThis, '__DSH_IAM_SIGN_IN__', true)
    const navigateTo = vi.fn()
    const service = new IamService(
      scopeOf(),
      envOf('https://api.example'),
      layoutOf(),
      { navigateTo },
    )
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser: vi.fn(), close: vi.fn() })
    await service.startPendingSignIn()
    expect(openLogin).toHaveBeenCalledTimes(1)
    expect(navigateTo).not.toHaveBeenCalled()
    expect(desktop.begin).not.toHaveBeenCalled()
    expect(Reflect.get(globalThis, '__DSH_IAM_SIGN_IN__')).toBeUndefined()
  })

  it('consumes the welcome sign-in request through the Web OAuth redirect when browser is selected', async () => {
    Reflect.set(globalThis, '__DSH_IAM_SIGN_IN__', true)
    const navigateTo = vi.fn()
    const service = new IamService(
      scopeOf({ signInMethod: 'browser' }),
      envOf('https://api.example'),
      layoutOf(),
      { navigateTo },
    )
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser: vi.fn(), close: vi.fn() })
    await service.startPendingSignIn()
    await vi.waitFor(() => { expect(navigateTo).toHaveBeenCalledTimes(1) })
    const authorizeUrl = new URL(navigateTo.mock.calls[0][0] as string)
    expect(authorizeUrl.pathname).toBe('/iam/oauth/authorize')
    expect(authorizeUrl.searchParams.get('client_id')).toBe('birdcoder')
    expect(authorizeUrl.searchParams.get('redirect_uri')).toBe(`${globalThis.location.origin}/`)
    expect(authorizeUrl.searchParams.get('code_challenge_method')).toBe('S256')
    expect(openLogin).not.toHaveBeenCalled()
    expect(desktop.begin).not.toHaveBeenCalled()
    expect(Reflect.get(globalThis, '__DSH_IAM_SIGN_IN__')).toBeUndefined()
  })

  it('starts the welcome browser hand-off before the sign-in host mounts, then presents the card', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    Reflect.set(globalThis, '__DSH_IAM_SIGN_IN__', true)
    const service = new IamService(scopeOf({ signInMethod: 'browser' }), envOf('https://api.example'), layoutOf())
    await service.startPendingSignIn()
    // The hosted page is the login surface; the in-app card only reports it.
    // A surface that mounts late must not be able to block the gesture.
    expect(Reflect.get(globalThis, '__DSH_IAM_SIGN_IN__')).toBeUndefined()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })
    expect(desktop.begin).toHaveBeenCalledTimes(1)
    // The waiting attempt's authorize URL is what the card offers for manual
    // opening when the browser window never appeared.
    expect(service.browserSignInUrl()).toBe('https://platform.example/iam/oauth/authorize?state=s')

    // The mount catches up with the attempt already in flight: it raises the
    // waiting card instead of leaving the login invisible.
    const openBrowser = vi.fn()
    desktop.isWaiting.mockReturnValue(true)
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser, close: vi.fn() })
    expect(openBrowser).toHaveBeenCalledTimes(1)
    desktop.isWaiting.mockReturnValue(false)
  })

  it('holds the welcome request for the in-app form until its host mounts', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    Reflect.set(globalThis, '__DSH_IAM_SIGN_IN__', true)
    const service = new IamService(scopeOf({ signInMethod: 'modal' }), envOf('https://api.example'), layoutOf())
    await service.startPendingSignIn()
    // The account form only exists inside the host: consuming the one-shot
    // request without a surface would silently drop the login it carries.
    expect(Reflect.get(globalThis, '__DSH_IAM_SIGN_IN__')).toBe(true)
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser: vi.fn(), close: vi.fn() })
    await service.startPendingSignIn()
    expect(openLogin).toHaveBeenCalledTimes(1)
    expect(Reflect.get(globalThis, '__DSH_IAM_SIGN_IN__')).toBeUndefined()
    expect(desktop.begin).not.toHaveBeenCalled()
  })

  it('abandons a pending browser attempt when the login identity changes', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const env = new StubEnvService('https://api.example')
    const service = new IamService(scopeOf(), env, layoutOf())
    await service.beginBrowserSignIn()
    desktop.cancel.mockClear()
    desktop.dispose.mockClear()

    // Switching the deployment origin replaces the desktop login runtime. The
    // old attempt's code was issued by another authorization server, so its
    // durable flow must not stay redeemable against the new one (RFC 8252
    // section 8.10 binds a code to the redirect of its authorization server,
    // and this application registers one callback for every tier).
    env.useBaseUrl('https://api-2.example')
    await service.beginBrowserSignIn()
    expect(desktop.cancel).toHaveBeenCalledTimes(1)
    expect(desktop.dispose).toHaveBeenCalledTimes(1)
    expect(desktop.begin).toHaveBeenCalledTimes(2)
  })

  it('waits for the IAM settings before choosing the welcome gesture', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    Reflect.set(globalThis, '__DSH_IAM_SIGN_IN__', true)
    const deferred = deferredScope()
    const service = new IamService(deferred.scope, envOf('https://api.example'), layoutOf())
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser: vi.fn(), close: vi.fn() })
    const started = service.startPendingSignIn()
    await Promise.resolve()
    // The defaults would start the browser hand-off; the request waits for the
    // section that decides the gesture instead.
    expect(desktop.begin).not.toHaveBeenCalled()
    expect(openLogin).not.toHaveBeenCalled()

    deferred.resolve({ signInMethod: 'modal' })
    await started
    expect(openLogin).toHaveBeenCalledTimes(1)
    expect(desktop.begin).not.toHaveBeenCalled()
    expect(Reflect.get(globalThis, '__DSH_IAM_SIGN_IN__')).toBeUndefined()
  })

  it('starts the welcome gesture with the defaults when the IAM settings never resolve', async () => {
    vi.useFakeTimers()
    try {
      Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
      Reflect.set(globalThis, '__DSH_IAM_SIGN_IN__', true)
      const deferred = deferredScope()
      const service = new IamService(deferred.scope, envOf('https://api.example'), layoutOf())
      const openBrowser = vi.fn()
      service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser, close: vi.fn() })
      const started = service.startPendingSignIn()
      // A settings document that never arrives must not hold the login: the
      // bounded wait falls back to the shipped gesture.
      await vi.advanceTimersByTimeAsync(2_000)
      await started
      expect(openBrowser).toHaveBeenCalledTimes(1)
      expect(desktop.begin).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('survives a throwing credential listener', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    const off = service.onAuthToken(() => { throw new Error('listener failed') })
    await service.beginBrowserSignIn()
    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    await options?.onSession({ accessToken: 'a', authToken: 'b', refreshToken: 'r' })
    // One broken observer must not stop the credential publication every SDK
    // client depends on.
    expect(reported).toHaveBeenCalledWith('ui-sdkwork-iam: auth-token listener failed', expect.any(Error))
    off()
    reported.mockRestore()
  })

  it('reports a committed session whose IAM origin disappeared', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const env = new StubEnvService('https://api.example')
    const service = new IamService(scopeOf(), env, layoutOf())
    await service.beginBrowserSignIn()
    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    // The profile moved to no IAM origin while the browser login was out.
    env.useBaseUrl('')
    await expect(options?.onSession({ accessToken: 'a', authToken: 'b' }))
      .rejects.toThrow('IAM baseUrl is not configured')
    expect(service.isSignedIn()).toBe(false)
  })

  it('waits for the environment origin the welcome hand-off needs', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    Reflect.set(globalThis, '__DSH_IAM_SIGN_IN__', true)
    const env = new StubEnvService('')
    const service = new IamService(scopeOf(), env, layoutOf())
    const openBrowser = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser, close: vi.fn() })
    const started = service.startPendingSignIn()
    await Promise.resolve()
    expect(openBrowser).not.toHaveBeenCalled()

    env.useBaseUrl('https://api.example')
    await started
    expect(openBrowser).toHaveBeenCalledTimes(1)
    expect(desktop.begin).toHaveBeenCalledTimes(1)
  })

  it('skips the sign-in surface when a session is already restored', async () => {
    Reflect.set(globalThis, '__DSH_IAM_SIGN_IN__', true)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    service.controller.applySession({ accessToken: 'access', authToken: 'auth', user: { id: 'u1' } })
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser: vi.fn(), close: vi.fn() })
    await service.startPendingSignIn()
    expect(openLogin).not.toHaveBeenCalled()
    expect(service.isSignedIn()).toBe(true)
  })

  it('starts the hosted authorize flow with the OEM origins and commits the redeemed session', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    Reflect.set(globalThis, '__DSH_OEM__', {
      sdkwork: { iamBaseUrl: 'https://api.oem.test', iamAuthorizeBaseUrl: 'https://platform.oem.test' },
    })
    const service = new IamService(scopeOf(), envOf('https://env.example'), layoutOf())
    await service.beginBrowserSignIn()
    expect(createIamDesktopLogin).toHaveBeenCalledWith(expect.objectContaining({
      clientId: 'birdcoder',
      redirectUri: 'birdcoder://auth/callback',
      authorizeBaseUrl: 'https://platform.oem.test',
      baseUrl: 'https://api.oem.test',
    }))
    expect(desktop.begin).toHaveBeenCalledTimes(1)

    const options = vi.mocked(createIamDesktopLogin).mock.calls[0][0]
    await options.onSession({
      accessToken: 'access',
      authToken: 'auth',
      refreshToken: 'refresh',
      user: { id: 'u1', email: 'a@example.com', displayName: 'A User' },
    })
    expect(service.isSignedIn()).toBe(true)
    expect(JSON.parse(localStorage.getItem('dsh.iam.session') ?? '{}')).toMatchObject({
      accessToken: 'access', authToken: 'auth', refreshToken: 'refresh',
    })
  })

  it('presents the OEM OAuth client and deep-link callback instead of the shipped ones', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    Reflect.set(globalThis, '__DSH_OEM__', {
      sdkwork: {
        iamBaseUrl: 'https://api.oem.test',
        iamAuthorizeBaseUrl: 'https://platform.oem.test',
        iamClientId: 'acme-coder',
        iamRedirectUri: 'acme://auth/callback',
      },
    })
    const service = new IamService(scopeOf(), envOf('https://env.example'), layoutOf())
    await service.beginBrowserSignIn()
    expect(createIamDesktopLogin).toHaveBeenCalledWith(expect.objectContaining({
      clientId: 'acme-coder',
      redirectUri: 'acme://auth/callback',
    }))
  })

  it('hands the login panel gesture to the browser by default', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    const openBrowser = vi.fn()
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser, close: vi.fn() })

    // The hand-off card appears first, then the hosted page opens in the
    // system browser; the in-app methods stay untouched.
    service.startSignIn()
    expect(openBrowser).toHaveBeenCalledTimes(1)
    expect(openLogin).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })
  })

  it('hands the login panel gesture to the browser when configured', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf({ signInMethod: 'browser' }), envOf('https://api.example'), layoutOf())
    const openBrowser = vi.fn()
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser, close: vi.fn() })

    service.startSignIn()
    // The hand-off card appears first, then the hosted page opens in the
    // system browser; the in-app methods stay untouched.
    expect(openBrowser).toHaveBeenCalledTimes(1)
    expect(openLogin).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })
  })

  it('raises the in-app account methods when the login gesture is configured as the popup', () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf({ signInMethod: 'modal' }), envOf('https://api.example'), layoutOf())
    const openBrowser = vi.fn()
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser, close: vi.fn() })

    service.startSignIn()
    expect(openLogin).toHaveBeenCalledTimes(1)
    expect(openBrowser).not.toHaveBeenCalled()
    expect(desktop.begin).not.toHaveBeenCalled()
  })

  it('redirects a plain Web page through OAuth when the browser method is selected explicitly', async () => {
    const navigateTo = vi.fn()
    const service = new IamService(
      scopeOf({ signInMethod: 'browser' }),
      envOf('https://api.example'),
      layoutOf(),
      { navigateTo },
    )
    const openBrowser = vi.fn()
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser, close: vi.fn() })

    service.startSignIn()
    await vi.waitFor(() => { expect(navigateTo).toHaveBeenCalledTimes(1) })
    expect(openLogin).not.toHaveBeenCalled()
    expect(openBrowser).not.toHaveBeenCalled()
  })

  it('reports the hand-off decision the entry link keys off', () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    // auto and explicit browser both use the desktop deep-link hand-off.
    expect(new IamService(scopeOf(), envOf('https://api.example'), layoutOf()).usesBrowserHandoff()).toBe(true)
    expect(new IamService(scopeOf({ signInMethod: 'browser' }), envOf('https://api.example'), layoutOf())
      .usesBrowserHandoff()).toBe(true)
    expect(new IamService(scopeOf({ signInMethod: 'modal' }), envOf('https://api.example'), layoutOf())
      .usesBrowserHandoff()).toBe(false)
    Reflect.deleteProperty(globalThis, 'sdkworkDesktop')
    // A plain Web page keeps the built-in in-app form under auto, and selects
    // the full-page OAuth redirect only when browser is configured explicitly.
    expect(new IamService(scopeOf(), envOf('https://api.example'), layoutOf()).usesBrowserHandoff()).toBe(false)
    expect(new IamService(scopeOf({ signInMethod: 'browser' }), envOf('https://api.example'), layoutOf())
      .usesBrowserHandoff()).toBe(true)
    expect(new IamService(scopeOf({ signInMethod: 'modal' }), envOf('https://api.example'), layoutOf())
      .usesBrowserHandoff()).toBe(false)
  })

  it('raises the in-app account form directly for the entry link', () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser: vi.fn(), close: vi.fn() })

    service.openSignInMethods()
    expect(openLogin).toHaveBeenCalledTimes(1)
    expect(desktop.begin).not.toHaveBeenCalled()
  })

  it('flags a failed hand-off so the card can offer recovery', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    desktop.begin.mockRejectedValueOnce(new Error('no browser'))
    const service = new IamService(scopeOf({ signInMethod: 'browser' }), envOf('https://api.example'), layoutOf())
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser: vi.fn(), close: vi.fn() })

    service.startSignIn()
    await vi.waitFor(() => { expect(service.browserSignInFailed()).toBe(true) })
    // The card names the step that broke, not just that the login failed.
    expect(service.browserSignInFailure()).toEqual({ code: 'unexpected', message: 'no browser' })
    // Retrying clears the failure and opens the browser again.
    desktop.begin.mockResolvedValueOnce(undefined)
    service.startBrowserSignIn()
    await vi.waitFor(() => { expect(service.browserSignInFailed()).toBe(false) })
    expect(service.browserSignInFailure()).toBeUndefined()
    expect(desktop.begin).toHaveBeenCalledTimes(2)
  })

  it('reports a desktop adapter construction failure instead of leaving the card waiting', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    vi.mocked(createIamDesktopLogin).mockImplementationOnce(() => {
      throw new Error('The generated app SDK client does not expose oauth.sessionExchanges.create')
    })
    const service = new IamService(scopeOf({ signInMethod: 'browser' }), envOf('https://api.example'), layoutOf())
    const openBrowser = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser, close: vi.fn() })

    service.startBrowserSignIn()
    await vi.waitFor(() => { expect(service.browserSignInFailed()).toBe(true) })
    expect(service.browserSignInFailure()).toEqual({
      code: 'unexpected',
      message: 'The generated app SDK client does not expose oauth.sessionExchanges.create',
    })
    expect(desktop.begin).not.toHaveBeenCalled()

    // The retry builds the adapter again and reaches the browser hand-off once
    // the construction succeeds.
    service.startBrowserSignIn()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })
    await vi.waitFor(() => { expect(service.browserSignInFailed()).toBe(false) })
    expect(openBrowser).toHaveBeenCalledTimes(2)
  })

  it('carries the failure parameters the login callback reported', async () => {
    // The hosted authorization page answers a failed completion through the
    // deep link, and only that callback can name the server trace id: the card's
    // details view is useless without it.
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    desktop.callbackDiagnostics.mockReturnValueOnce({
      error: 'server_error',
      errorDescription: 'load oauth authorizing session failed',
      traceId: '222031c4-7c9b-4e00-a822-9dcbe5799ff8',
      errorCode: '40001',
    })
    const service = new IamService(scopeOf({ signInMethod: 'browser' }), envOf('https://api.example'), layoutOf())
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser: vi.fn(), close: vi.fn() })
    service.startSignIn()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })

    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    options?.onError?.(new SdkworkDesktopAuthError(
      'provider-denied',
      'The desktop authorization could not be completed. Start the login again.',
      'server_error',
    ))

    await vi.waitFor(() => { expect(service.browserSignInFailed()).toBe(true) })
    expect(service.browserSignInFailure()).toEqual({
      code: 'provider-denied',
      message: 'The desktop authorization could not be completed. Start the login again.',
      detail: 'server_error',
      callback: {
        error: 'server_error',
        errorDescription: 'load oauth authorizing session failed',
        traceId: '222031c4-7c9b-4e00-a822-9dcbe5799ff8',
        errorCode: '40001',
      },
    })
  })

  it('hydrates the account identity the in-app form also reads', async () => {    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    await service.beginBrowserSignIn()

    const options = vi.mocked(createIamDesktopLogin).mock.calls[0][0]
    await options.onSession({
      accessToken: 'access',
      authToken: 'auth',
      user: { id: 'u1', email: 'exchange@example.com', displayName: 'Exchange Name' },
    })

    // The account endpoint wins over the exchange payload, so the same name,
    // e-mail, and split name the in-app login stores are available here.
    const stored = JSON.parse(localStorage.getItem('dsh.iam.session') ?? '{}') as { user?: Record<string, unknown> }
    expect(stored.user).toMatchObject({
      id: 'u1',
      email: 'a@example.com',
      username: 'a-user',
      displayName: 'A User',
      firstName: 'A',
      lastName: 'User',
      initials: 'AU',
    })
    expect(service.controller.getState().user).toMatchObject({
      displayName: 'A User',
      email: 'a@example.com',
      initials: 'AU',
    })
  })

  it('closes the hand-off card once the redeemed session lands', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    const close = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser: vi.fn(), close })
    await service.beginBrowserSignIn()

    const options = vi.mocked(createIamDesktopLogin).mock.calls[0][0]
    await options.onSession({ accessToken: 'access', authToken: 'auth' })
    expect(service.isSignedIn()).toBe(true)
    expect(close).toHaveBeenCalledTimes(1)
    // The committed session is announced, so a login finished while the dialog
    // was closed still shows a result.
    expect(service.signInNotice()).toMatchObject({ kind: 'signed-in', accountName: 'A User' })
    const noticeId = service.signInNotice()?.id
    service.dismissSignInNotice(-1)
    expect(service.signInNotice()?.id).toBe(noticeId)
    service.dismissSignInNotice(noticeId ?? -1)
    expect(service.signInNotice()).toBeUndefined()
  })

  it('keeps the browser hand-off waiting when the user closes the card', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    const close = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser: vi.fn(), close })
    service.startBrowserSignIn()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })
    vi.spyOn(service, 'browserSignInWaiting').mockReturnValue(true)

    service.dismissSignIn()
    // Hiding the card is not abandoning the login: the system browser can still
    // finish, and that outcome must reach the user.
    expect(desktop.cancel).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('raises the failure card for a hand-off that fails after the card was closed', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    const openBrowser = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser, close: vi.fn() })
    service.startBrowserSignIn()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })
    service.dismissSignIn()
    openBrowser.mockClear()

    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    options?.onError?.(new SdkworkDesktopAuthError(
      'exchange-failed',
      'The desktop session exchange failed. Start the browser login again.',
      'authorization code is invalid or expired',
    ))

    expect(service.browserSignInFailed()).toBe(true)
    expect(service.browserSignInFailure()).toMatchObject({ code: 'exchange-failed' })
    // The user closed the card earlier; a real failure from the browser must not
    // pass silently, so the recovery surface comes back.
    expect(openBrowser).toHaveBeenCalledTimes(1)
  })

  it('does not raise the card for a hand-off that simply expired while closed', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    const openBrowser = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin: vi.fn(), openBrowser, close: vi.fn() })
    service.startBrowserSignIn()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })
    service.dismissSignIn()
    openBrowser.mockClear()

    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    options?.onError?.(new SdkworkDesktopAuthError(
      'flow-expired',
      'The browser login window expired; start the login again.',
    ))

    // A timeout after the user walked away is not an outcome to interrupt them
    // with minutes later.
    expect(openBrowser).not.toHaveBeenCalled()
    expect(service.browserSignInFailure()).toMatchObject({ code: 'flow-expired' })
  })

  it('abandons a waiting hand-off when the user picks the in-app form', async () => {
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    const openLogin = vi.fn()
    service.attachModal({ openEntry: vi.fn(), openLogin, openBrowser: vi.fn(), close: vi.fn() })
    service.startBrowserSignIn()
    await vi.waitFor(() => { expect(desktop.begin).toHaveBeenCalledTimes(1) })
    vi.spyOn(service, 'browserSignInWaiting').mockReturnValue(true)

    service.openSignInMethods()
    // The browser page that completes later must not reopen the surface.
    expect(desktop.cancel).toHaveBeenCalledTimes(1)
    expect(openLogin).toHaveBeenCalledTimes(1)
  })
})

describe('IamService desktop account replacement', () => {
  /** A session for one account, as the controller stores it. */
  function sessionOf(tenantId: string, userId: string, token: string) {
    return {
      accessToken: token,
      authToken: `${token}-auth`,
      context: { tenantId, userId },
      user: { id: userId, displayName: userId },
    }
  }

  it('clears the previous account before committing a different one', async () => {
    localStorage.clear()
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    service.controller.applySession(sessionOf('tenant', 'user-a', 'a-access'))
    // Account A left its token copy in the Agents PC store.
    localStorage.setItem('sdkwork-agents-pc:session:v1', '{"accessToken":"a-access"}')
    const reset = vi.spyOn(service.controller, 'handleSessionExpired')
    // The account profile is unreachable, so the redeemed exchange identity is
    // the only identity the commit could persist for B.
    vi.mocked(createClient).mockReturnValueOnce({
      iam: { users: { current: { retrieve: async () => { throw new Error('offline') } } } },
    } as never)

    await service.beginBrowserSignIn()
    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    await options?.onSession({
      accessToken: 'b-access',
      authToken: 'b-auth',
      context: { tenantId: 'tenant', userId: 'user-b' },
    })

    // A's local session was reset before B's record was written, so B's
    // durable copy cannot inherit A's cached identity.
    expect(reset).toHaveBeenCalledTimes(1)
    const stored = JSON.parse(localStorage.getItem('dsh.iam.session') ?? '{}') as {
      accessToken?: string
      context?: { tenantId?: string; userId?: string }
      user?: unknown
    }
    expect(stored).toMatchObject({
      accessToken: 'b-access',
      authToken: 'b-auth',
      context: { tenantId: 'tenant', userId: 'user-b' },
    })
    expect(stored.user).toBeUndefined()
    expect(localStorage.getItem('sdkwork-agents-pc:session:v1')).toBeNull()
    expect(service.controller.getState().session?.accessToken).toBe('b-access')
  })

  it('keeps the current session when the same account re-authenticates', async () => {
    localStorage.clear()
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    service.controller.applySession(sessionOf('tenant', 'user-a', 'a-access'))
    const reset = vi.spyOn(service.controller, 'handleSessionExpired')

    await service.beginBrowserSignIn()
    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    await options?.onSession({
      accessToken: 'a-access-2',
      authToken: 'a-auth-2',
      context: { tenantId: 'tenant', userId: 'user-a' },
      user: { id: 'user-a', displayName: 'A User' },
    })

    // Same identity: a token rotation must not sign the page out first.
    expect(reset).not.toHaveBeenCalled()
    expect(service.isSignedIn()).toBe(true)
    expect(service.controller.getState().session?.accessToken).toBe('a-access-2')
  })

  it('refuses to replace a session it cannot clear locally', async () => {
    localStorage.clear()
    Reflect.set(globalThis, 'sdkworkDesktop', {
      ...BRIDGE,
      iamSession: {
        read: async () => null,
        save: async () => {},
        clear: async () => { throw new Error('locked') },
      },
    })
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    service.controller.applySession(sessionOf('tenant', 'user-a', 'a-access'))
    // The durable copy is unreachable, but the host still records the attempt.
    localStorage.setItem('dsh.iam.session', JSON.stringify(sessionOf('tenant', 'user-a', 'a-access')))

    await service.beginBrowserSignIn()
    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    await options?.onSession({
      accessToken: 'b-access',
      authToken: 'b-auth',
      context: { tenantId: 'tenant', userId: 'user-b' },
    })

    // The page is signed out (A's state was reset) and B was never committed.
    expect(service.isSignedIn()).toBe(false)
    expect(service.controller.getState().session).toBeNull()
    expect(localStorage.getItem('dsh.iam.session')).toBeNull()
    expect(service.browserSignInFailed()).toBe(true)
    expect(service.browserSignInFailure()).toMatchObject({
      code: 'session-switch-failed',
      message: 'locked',
    })
  })

  it('clears a signed-in session whose identity cannot be resolved', async () => {
    localStorage.clear()
    Reflect.set(globalThis, 'sdkworkDesktop', BRIDGE)
    const service = new IamService(scopeOf(), envOf('https://api.example'), layoutOf())
    // No context and no profile id: the guard cannot prove this is the same
    // account, so it replaces the local session instead of gambling on it.
    service.controller.applySession({ accessToken: 'a-access', authToken: 'a-auth' })
    const reset = vi.spyOn(service.controller, 'handleSessionExpired')

    await service.beginBrowserSignIn()
    const options = vi.mocked(createIamDesktopLogin).mock.calls.at(-1)?.[0]
    await options?.onSession({
      accessToken: 'b-access',
      authToken: 'b-auth',
      context: { tenantId: 'tenant', userId: 'user-b' },
    })

    expect(reset).toHaveBeenCalledTimes(1)
    expect(service.controller.getState().session?.accessToken).toBe('b-access')
    expect(JSON.parse(localStorage.getItem('dsh.iam.session') ?? '{}')).toMatchObject({
      accessToken: 'b-access',
    })
  })
})
