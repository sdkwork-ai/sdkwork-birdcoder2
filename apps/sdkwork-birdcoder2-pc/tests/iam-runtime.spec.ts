/**
 * Appbase IAM runtime: the single global TokenManager and its dual tokens.
 *
 * These tests pin the two rules that make "one login in the host" true:
 *   * the runtime authenticates ONLY when both `authToken` and `accessToken`
 *     are present — a half pair is never treated as a session;
 *   * `signOut()` clears everything, so no downstream client can keep using a
 *     dead pair.
 */
import { buildAuthHeaders } from '@sdkwork/sdk-common'
import { describe, expect, it, vi } from 'vitest'

/** Minimal `import.meta.env` shim installed before the module is imported. */
describe('appbase IAM runtime', () => {
  async function loadRuntime(iamBaseUrl: string) {
    vi.stubEnv('VITE_SDKWORK_IAM_BASE_URL', iamBaseUrl)
    vi.resetModules()
    const { createIamRuntime } = await import('../src/bootstrap/iamRuntime')
    return createIamRuntime({
      environment: 'development',
      deploymentProfile: 'standalone',
      runtimeTarget: 'browser',
    })
  }

  it('is unauthenticated before any session is committed', async () => {
    const runtime = await loadRuntime('https://iam.test')
    expect(runtime.isAuthenticated()).toBe(false)
    expect(runtime.subject()).toBeUndefined()
  })

  it('becomes authenticated only when BOTH tokens are present', async () => {
    const runtime = await loadRuntime('https://iam.test')
    // Half a pair is not a session: sdkwork-iam marks sessions.current as
    // dualToken, so an accessToken alone must never flip the gate.
    runtime.commitSession({ authToken: 'auth-only', accessToken: '' })
    expect(runtime.isAuthenticated()).toBe(false)

    runtime.commitSession({ authToken: 'auth-token-jwt', accessToken: 'access-token-jwt' })
    expect(runtime.isAuthenticated()).toBe(true)
  })

  it('stores the session in the single global token manager', async () => {
    const runtime = await loadRuntime('https://iam.test')
    runtime.commitSession({ authToken: 'auth-token-jwt', accessToken: 'access-token-jwt', refreshToken: 'refresh-jwt' })
    expect(runtime.tokenManager.getAuthToken()).toBe('auth-token-jwt')
    expect(runtime.tokenManager.getAccessToken()).toBe('access-token-jwt')
    expect(runtime.tokenManager.getRefreshToken()).toBe('refresh-jwt')
  })

  it('produces the SDKWork dual-token headers from that manager', async () => {
    const runtime = await loadRuntime('https://iam.test')
    runtime.commitSession({ authToken: 'auth-token-jwt', accessToken: 'access-token-jwt' })
    // The decisive integration point: the Remote server verifies exactly these
    // two headers against `sessions.current.retrieve`.
    expect(buildAuthHeaders('dual-token', undefined, runtime.tokenManager)).toEqual({
      Authorization: 'Bearer auth-token-jwt',
      'Access-Token': 'access-token-jwt',
    })
  })

  it('clears every token on sign out', async () => {
    const runtime = await loadRuntime('https://iam.test')
    runtime.commitSession({ authToken: 'auth-token-jwt', accessToken: 'access-token-jwt', subject: 'owner@example.com' })
    expect(runtime.isAuthenticated()).toBe(true)
    runtime.signOut()
    expect(runtime.isAuthenticated()).toBe(false)
    expect(runtime.tokenManager.getAuthToken()).toBeUndefined()
    expect(runtime.tokenManager.getAccessToken()).toBeUndefined()
    expect(runtime.subject()).toBeUndefined()
    expect(buildAuthHeaders('dual-token', undefined, runtime.tokenManager)).toEqual({})
  })

  it('exposes the IAM endpoint used for server-side session verification', async () => {
    const runtime = await loadRuntime('https://iam.test')
    expect(runtime.endpoint).toEqual({ baseUrl: 'https://iam.test', appApiPrefix: '/app/v3/api' })
  })

  it('fails closed when no IAM origin is configured', async () => {
    const runtime = await loadRuntime('')
    // A misconfigured build must not pretend somebody is signed in.
    expect(runtime.isAuthenticated()).toBe(false)
    expect(runtime.endpoint.baseUrl).toBe('')
  })
})
