/**
 * Appbase IAM runtime — the application's single identity authority.
 *
 * Login, registration, 2FA, OAuth, session refresh and logout belong to
 * `sdkwork-iam` (IAM_LOGIN_INTEGRATION_SPEC.md §1). This module never renders a
 * credential form and never posts a password: it owns ONE global
 * `AuthTokenManager` holding the dual-token pair
 *
 *   authToken    → `Authorization: Bearer <jwt>`
 *   accessToken  → `Access-Token: <jwt>`
 *
 * and exposes it so downstream consumers — including the Remote plugin — can
 * authenticate their own calls without growing a second login.
 *
 * The token manager is the SDKWork container from `@sdkwork/sdk-common/auth`
 * (`createTokenManager`), so `buildAuthHeaders('dual-token', …)` produces the
 * same headers every other SDKWork client sends.
 *
 * Session state is deliberately NOT a login UI: `isAuthenticated()` reports
 * whether a usable pair is present, and `signOut()` clears it. Interactive
 * sign-in is performed by the IAM credential-entry surface, which calls
 * `commitSession()` with the session it obtained.
 */
// Imported from the package root rather than the `/auth` subpath: the installed
// build ships `dist/auth.js` but not `dist/auth/index.js`, so the documented
// subpath does not resolve. The root entry re-exports the same container.
import { createTokenManager, type AuthTokens, type AuthTokenManager } from '@sdkwork/sdk-common'

import type { EnvironmentSelection } from './environment'

/** Where the IAM app API lives; `/app/v3/api` is the contract prefix. */
export interface IamEndpointConfig {
  readonly baseUrl: string
  readonly appApiPrefix: string
}

/** A session as returned by the IAM credential entry (dual-token). */
export interface IamSession {
  readonly authToken: string
  readonly accessToken: string
  readonly refreshToken?: string
  readonly expiresAt?: number
  readonly subject?: string
  readonly tenantId?: string
}

export interface IamRuntime {
  /** True only when BOTH tokens are present — a half pair is not authenticated. */
  isAuthenticated(): boolean
  /** The single global token manager; every SDK client shares this instance. */
  readonly tokenManager: AuthTokenManager
  /** Persist a session obtained by the IAM credential surface. */
  commitSession(session: IamSession): void
  /** Drop every token; callers must also clear their own cached state. */
  signOut(): void
  /** Current subject, when the session supplied one. */
  subject(): string | undefined
  /** IAM origin used for server-side session verification. */
  readonly endpoint: IamEndpointConfig
}

const DEFAULT_APP_API_PREFIX = '/app/v3/api'

/**
 * Build the runtime from environment configuration.
 *
 * `VITE_SDKWORK_IAM_BASE_URL` is required for a real deployment; without it the
 * runtime stays unauthenticated rather than inventing a local account, so a
 * misconfigured build fails closed instead of silently pretending to be signed
 * in.
 */
export function createIamRuntime(environment: EnvironmentSelection): IamRuntime {
  const baseUrl = String(import.meta.env.VITE_SDKWORK_IAM_BASE_URL ?? '').trim()
  const appApiPrefix = String(import.meta.env.VITE_SDKWORK_IAM_APP_API_PREFIX ?? '').trim() || DEFAULT_APP_API_PREFIX
  const endpoint: IamEndpointConfig = { baseUrl, appApiPrefix }

  // ONE manager per authenticated session context (APP_SDK_INTEGRATION_SPEC
  // §282). Nothing else in this app may create a second one.
  const tokenManager = createTokenManager()
  let currentSubject: string | undefined

  const isAuthenticated = (): boolean => {
    const authToken = tokenManager.getAuthToken()
    const accessToken = tokenManager.getAccessToken()
    // A dual-token call needs both; one alone is not a session.
    return Boolean(authToken && accessToken)
  }

  const commitSession = (session: IamSession): void => {
    const tokens: AuthTokens = {
      authToken: session.authToken,
      accessToken: session.accessToken,
      ...(session.refreshToken === undefined ? {} : { refreshToken: session.refreshToken }),
      ...(session.expiresAt === undefined ? {} : { expiresAt: session.expiresAt }),
    }
    tokenManager.setTokens(tokens)
    currentSubject = session.subject?.trim() || undefined
    void environment
  }

  const signOut = (): void => {
    tokenManager.clearTokens()
    currentSubject = undefined
  }

  return {
    isAuthenticated,
    tokenManager,
    commitSession,
    signOut,
    subject: () => currentSubject,
    endpoint,
  }
}
