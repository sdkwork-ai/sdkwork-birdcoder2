// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@sdkwork/iam-app-sdk'
import { createIamSessionExchange } from '../src/client/iam-session-exchange.ts'

const COMMAND = {
  authorizationCode: 'one-time-code',
  clientId: 'birdcoder',
  codeVerifier: 'pkce-verifier',
  redirectUri: 'birdcoder://auth/callback',
}

function exchangeClient(request = vi.fn(async () => ({ accessToken: 'access', authToken: 'auth' }))) {
  return {
    request,
    client: {
      http: { request },
      oauth: { sessionExchanges: { create: vi.fn() } },
    } as never,
  }
}

describe('unified IAM session exchange', () => {
  it('targets the generated app-api operation and no retired desktop-only operation', () => {
    const client = createClient({
      baseUrl: 'https://api.example.test',
      platform: 'pc',
    })

    expect(Reflect.get(client.oauth.sessionExchanges, 'create')).toBeTypeOf('function')
    expect(Reflect.get(client.oauth, 'desktopSessions')).toBeUndefined()
  })

  it('injects the surface, disables retry, and redeems one delivery of a code once', async () => {
    const { client, request } = exchangeClient()
    const exchange = createIamSessionExchange(client, { surface: 'desktop' })

    const first = exchange(COMMAND)
    const second = exchange(COMMAND)

    await expect(first).resolves.toMatchObject({ accessToken: 'access', authToken: 'auth' })
    expect(second).toBe(first)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('/app/v3/api/oauth/session_exchanges', {
      method: 'POST',
      contentType: 'application/json',
      skipAuth: true,
      sdkworkUnwrapKind: 'item',
      retry: { maxRetries: 0 },
      body: { ...COMMAND, surface: 'desktop' },
    })
  })

  it('refuses a mismatched surface before spending an authorization code', async () => {
    const { client, request } = exchangeClient()
    const exchange = createIamSessionExchange(client, { surface: 'desktop' })

    await expect(exchange({ ...COMMAND, surface: 'web' }))
      .rejects.toThrow(/expected surface "desktop"/u)
    expect(request).not.toHaveBeenCalled()
  })

  it('refuses a generated client that lacks the unified session-exchange operation', async () => {
    const request = vi.fn()
    const client = {
      http: { request },
      oauth: {},
    } as never
    const exchange = createIamSessionExchange(client, { surface: 'web' })

    await expect(exchange(COMMAND))
      .rejects.toThrow('The generated app SDK client does not expose oauth.sessionExchanges.create; regenerate the SDK from the app-api authority.')
    expect(request).not.toHaveBeenCalled()
  })
})
