/**
 * The redeem leg against the real generated transport.
 *
 * `oauth.sessionExchanges.create` retries every request four times; an
 * authorization code is single-use, so a retried redeem can only report a
 * failure after the first attempt consumed the code. These cases drive the real
 * SDK client and assert the redeem is sent once and surfaced as one failure.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SdkworkDesktopBridgeShape } from '@sdkwork/iam-desktop-auth'

import { createIamDesktopLogin } from '../src/client/iam-desktop.ts'

const REDIRECT = 'birdcoder://auth/callback'

let handlers: Array<(url: string) => void> = []
const opened: string[] = []

function installBridge(): SdkworkDesktopBridgeShape {
  handlers = []
  const bridge: SdkworkDesktopBridgeShape = {
    deepLinks: {
      getInitialUrl: async () => null,
      onOpenUrl: (handler) => {
        handlers.push(handler)
        return () => { handlers = handlers.filter(candidate => candidate !== handler) }
      },
    },
    shellOpen: { open: async (url) => { opened.push(url) } },
  }
  return bridge
}

function emitDeepLink(url: string): void {
  for (const handler of [...handlers]) handler(url)
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function sessionBody(): string {
  // The V3 create envelope the current IAM app-api returns for
  // `oauth.sessionExchanges.create`: the session is nested under `data.item`.
  return JSON.stringify({
    code: 0,
    traceId: 'trace',
    data: {
      item: {
        accessToken: 'access',
        authToken: 'auth',
        refreshToken: 'refresh',
        sessionId: 'session',
        user: { id: 'user-1' },
      },
    },
  })
}

beforeEach(() => {
  opened.length = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('desktop redeem transport', () => {
  it('sends a gateway failure once instead of retrying the single-use code', async () => {
    const onError = vi.fn()
    const onSession = vi.fn()
    const login = createIamDesktopLogin({
      clientId: 'birdcoder',
      redirectUri: REDIRECT,
      authorizeBaseUrl: 'https://platform.example.test',
      baseUrl: 'https://api.example.test',
      tokenManager: {} as never,
      bridge: installBridge(),
      onSession,
      onError,
    })

    const fetchStub = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      type: 'https://docs.example/problems/50200',
      title: 'Bad gateway',
      status: 502,
      code: 50200,
      traceId: 'trace-502',
    }), { status: 502, headers: { 'content-type': 'application/problem+json' } }))
    vi.stubGlobal('fetch', fetchStub)

    await login.begin()
    const state = new URL(opened[0]).searchParams.get('state')
    emitDeepLink(`${REDIRECT}?code=sdkwork-oauth_code-once&state=${state}`)
    await settle()

    // One POST: a retry would present a code the server may already have
    // consumed, turning a completed login into a reported failure.
    expect(fetchStub).toHaveBeenCalledTimes(1)
    const [sentUrl, requestInit] = fetchStub.mock.calls[0]!
    expect(requestUrl(sentUrl)).toBe('https://api.example.test/app/v3/api/oauth/session_exchanges')
    const body = requestInit?.body
    if (typeof body !== 'string') throw new Error('expected the session exchange request to carry a JSON string body')
    const parsedBody: unknown = JSON.parse(body)
    expect(parsedBody).toMatchObject({
      authorizationCode: 'sdkwork-oauth_code-once',
      surface: 'desktop',
    })
    expect(onSession).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toMatchObject({ code: 'exchange-failed' })
    login.dispose()
  })

  it('redeems a delivered code once and hands the session to the commit', async () => {
    const onSession = vi.fn()
    const login = createIamDesktopLogin({
      clientId: 'birdcoder',
      redirectUri: REDIRECT,
      authorizeBaseUrl: 'https://platform.example.test',
      baseUrl: 'https://api.example.test',
      tokenManager: {} as never,
      bridge: installBridge(),
      onSession,
    })

    const fetchStub = vi.fn(async () => new Response(sessionBody(), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchStub)

    await login.begin()
    const state = new URL(opened[0]).searchParams.get('state')
    emitDeepLink(`${REDIRECT}?code=sdkwork-oauth_code-ok&state=${state}`)
    await settle()

    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(onSession).toHaveBeenCalledTimes(1)
    expect(onSession.mock.calls[0][0]).toMatchObject({ accessToken: 'access', authToken: 'auth' })
    login.dispose()
  })

  it('commits once when a live event and the shell fallback deliver the same code concurrently', async () => {
    vi.useFakeTimers()
    try {
      let pendingUrl: string | null = null
      let resolveFetch!: (response: Response) => void
      const response = new Promise<Response>((resolve) => { resolveFetch = resolve })
      const fetchStub = vi.fn(async () => await response)
      vi.stubGlobal('fetch', fetchStub)
      const onSession = vi.fn()
      const bridge: SdkworkDesktopBridgeShape = {
        deepLinks: {
          getInitialUrl: async () => {
            const value = pendingUrl
            pendingUrl = null
            return value
          },
          onOpenUrl: (handler) => {
            handlers.push(handler)
            return () => { handlers = handlers.filter(candidate => candidate !== handler) }
          },
        },
        shellOpen: { open: async (url) => { opened.push(url) } },
      }
      const login = createIamDesktopLogin({
        clientId: 'birdcoder',
        redirectUri: REDIRECT,
        authorizeBaseUrl: 'https://platform.example.test',
        baseUrl: 'https://api.example.test',
        tokenManager: {} as never,
        bridge,
        onSession,
      })

      await login.begin()
      const state = new URL(opened[0]).searchParams.get('state')
      const callback = `${REDIRECT}?code=sdkwork-oauth_code-concurrent&state=${state}`
      pendingUrl = callback
      emitDeepLink(callback)
      await vi.advanceTimersByTimeAsync(2_000)

      resolveFetch(new Response(sessionBody(), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
      await vi.advanceTimersByTimeAsync(0)

      expect(fetchStub).toHaveBeenCalledTimes(1)
      expect(onSession).toHaveBeenCalledTimes(1)
      login.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the pending flow in memory when browser storage denies writes', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('storage denied') },
      setItem: () => { throw new Error('storage denied') },
      removeItem: () => { throw new Error('storage denied') },
      clear: () => { throw new Error('storage denied') },
      key: () => null,
      length: 0,
    })
    const onSession = vi.fn()
    const login = createIamDesktopLogin({
      clientId: 'birdcoder',
      redirectUri: REDIRECT,
      authorizeBaseUrl: 'https://platform.example.test',
      baseUrl: 'https://api.example.test',
      tokenManager: {} as never,
      bridge: installBridge(),
      onSession,
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sessionBody(), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })))

    await login.begin()
    const state = new URL(opened[0]).searchParams.get('state')
    emitDeepLink(`${REDIRECT}?code=sdkwork-oauth_code-memory&state=${state}`)
    await settle()

    expect(onSession).toHaveBeenCalledTimes(1)
    expect(onSession.mock.calls[0][0]).toMatchObject({ accessToken: 'access', authToken: 'auth' })
    login.dispose()
  })

  it('keeps the server rejection reason on a failed exchange', async () => {
    const onError = vi.fn()
    const onSession = vi.fn()
    const login = createIamDesktopLogin({
      clientId: 'birdcoder',
      redirectUri: REDIRECT,
      authorizeBaseUrl: 'https://platform.example.test',
      baseUrl: 'https://api.example.test',
      tokenManager: {} as never,
      bridge: installBridge(),
      onSession,
      onError,
    })

    // The IAM server's fail-closed answer when the OAuth client's installation
    // has no deploy-application anchor: every redeem is refused before the
    // single-use code is read.
    const serverReason = 'installation is not bound to a deploy application '
      + '(安装未绑定部署应用): the OAuth client\'s installation has no deployApplicationId'
    const fetchStub = vi.fn(async () => new Response(JSON.stringify({
      type: 'https://docs.sdkwork.com/problems/40001',
      title: 'Validation failed',
      status: 400,
      detail: serverReason,
      code: 40001,
      traceId: 'trace-400',
    }), { status: 400, headers: { 'content-type': 'application/problem+json' } }))
    vi.stubGlobal('fetch', fetchStub)

    await login.begin()
    const state = new URL(opened[0]).searchParams.get('state')
    emitDeepLink(`${REDIRECT}?code=sdkwork-oauth_code-rejected&state=${state}`)
    await settle()

    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(onSession).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toMatchObject({
      code: 'exchange-failed',
      detail: serverReason,
    })
    login.dispose()
  })
})
