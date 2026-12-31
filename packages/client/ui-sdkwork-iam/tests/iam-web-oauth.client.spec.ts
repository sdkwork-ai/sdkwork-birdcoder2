// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearIamWebOAuthCallbackUrl,
  createBrowserIamWebOAuthFlowStore,
  createIamWebOAuthAuthorizeRequest,
  createIamWebSessionExchange,
  handleIamWebOAuthCallback,
  isIamWebOAuthCallback,
  stripIamWebOAuthCallbackParams,
} from '../src/client/iam-web-oauth.ts'

const REDIRECT = 'https://app.example.test/'
const SESSION = {
  accessToken: 'access',
  authToken: 'auth',
  refreshToken: 'refresh',
  sessionId: 'session',
}

describe('Web OAuth redirect flow', () => {
  beforeEach(() => {
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('creates and persists a PKCE S256 authorize request with the Web redirect', async () => {
    const result = await createIamWebOAuthAuthorizeRequest({
      authorizeBaseUrl: 'https://platform.example.test',
      clientId: 'birdcoder',
      redirectUri: REDIRECT,
    })
    const url = new URL(result.authorizeUrl)
    expect(url.origin).toBe('https://platform.example.test')
    expect(url.pathname).toBe('/iam/oauth/authorize')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('client_id')).toBe('birdcoder')
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('state')).toBe(result.pending.state)
    expect(result.pending.codeVerifier.length).toBeGreaterThanOrEqual(43)

    const reloaded = createBrowserIamWebOAuthFlowStore().load()
    expect(reloaded).toMatchObject({
      appId: 'birdcoder',
      redirectUri: REDIRECT,
      state: result.pending.state,
      surface: 'web',
    })
  })

  it('redeems a valid callback with surface web, clears the pending flow, and returns the session', async () => {
    const store = createBrowserIamWebOAuthFlowStore()
    const { pending } = await createIamWebOAuthAuthorizeRequest({
      authorizeBaseUrl: 'https://platform.example.test',
      clientId: 'birdcoder',
      flowStore: store,
      redirectUri: REDIRECT,
    })
    const exchange = vi.fn(async () => SESSION)
    const result = await handleIamWebOAuthCallback({
      clientId: 'birdcoder',
      deviceId: 'device-1',
      exchange,
      flowStore: store,
      href: `${REDIRECT}?code=one-time-code&state=${pending.state}`,
      redirectUri: REDIRECT,
    })
    expect(result.session).toMatchObject(SESSION)
    expect(exchange).toHaveBeenCalledWith({
      authorizationCode: 'one-time-code',
      clientId: 'birdcoder',
      codeVerifier: pending.codeVerifier,
      deviceId: 'device-1',
      redirectUri: REDIRECT,
      surface: 'web',
    })
    expect(store.load()).toBeNull()
  })

  it('keeps the pending flow on a state mismatch and reports provider errors', async () => {
    const store = createBrowserIamWebOAuthFlowStore()
    const { pending } = await createIamWebOAuthAuthorizeRequest({
      authorizeBaseUrl: 'https://platform.example.test',
      clientId: 'birdcoder',
      flowStore: store,
      redirectUri: REDIRECT,
    })
    await expect(handleIamWebOAuthCallback({
      clientId: 'birdcoder',
      exchange: vi.fn(),
      flowStore: store,
      href: `${REDIRECT}?code=code&state=wrong`,
      redirectUri: REDIRECT,
    })).rejects.toMatchObject({ code: 'state-mismatch' })
    expect(store.load()?.state).toBe(pending.state)

    await expect(handleIamWebOAuthCallback({
      clientId: 'birdcoder',
      exchange: vi.fn(),
      flowStore: store,
      href: `${REDIRECT}?error=access_denied&error_description=denied&state=${pending.state}`,
      redirectUri: REDIRECT,
    })).rejects.toMatchObject({ code: 'provider-denied', detail: 'access_denied' })
    expect(store.load()).toBeNull()
  })

  it('maps an exchange failure to exchange-failed and clears the spent flow', async () => {
    const store = createBrowserIamWebOAuthFlowStore()
    const { pending } = await createIamWebOAuthAuthorizeRequest({
      authorizeBaseUrl: 'https://platform.example.test',
      clientId: 'birdcoder',
      flowStore: store,
      redirectUri: REDIRECT,
    })
    await expect(handleIamWebOAuthCallback({
      clientId: 'birdcoder',
      exchange: vi.fn(async () => { throw new Error('server rejected') }),
      flowStore: store,
      href: `${REDIRECT}?code=code&state=${pending.state}`,
      redirectUri: REDIRECT,
    })).rejects.toMatchObject({ code: 'exchange-failed', detail: 'server rejected' })
    expect(store.load()).toBeNull()
  })

  it('refuses a generated client without the unified operation and clears the callback flow', async () => {
    const store = createBrowserIamWebOAuthFlowStore()
    const { pending } = await createIamWebOAuthAuthorizeRequest({
      authorizeBaseUrl: 'https://platform.example.test',
      clientId: 'birdcoder',
      flowStore: store,
      redirectUri: REDIRECT,
    })
    const request = vi.fn()
    const exchange = createIamWebSessionExchange({
      http: { request },
      oauth: {},
    } as never)

    await expect(handleIamWebOAuthCallback({
      clientId: 'birdcoder',
      exchange,
      flowStore: store,
      href: `${REDIRECT}?code=code&state=${pending.state}`,
      redirectUri: REDIRECT,
    })).rejects.toMatchObject({
      code: 'exchange-failed',
      detail: 'The generated app SDK client does not expose oauth.sessionExchanges.create; regenerate the SDK from the app-api authority.',
    })
    expect(store.load()).toBeNull()
    expect(request).not.toHaveBeenCalled()
  })

  it('strips OAuth callback parameters while keeping unrelated query and fragment', () => {
    const callback = `${REDIRECT}?theme=dark&code=secret&state=s&error=access_denied#section`
    expect(isIamWebOAuthCallback(callback)).toBe(true)
    expect(isIamWebOAuthCallback(`${REDIRECT}?theme=dark`)).toBe(false)
    expect(stripIamWebOAuthCallbackParams(callback)).toBe(`${REDIRECT}?theme=dark#section`)

    window.history.replaceState(null, '', '/?code=secret&state=s')
    clearIamWebOAuthCallbackUrl()
    expect(window.location.pathname).toBe('/')
    expect(window.location.search).toBe('')
  })
})
