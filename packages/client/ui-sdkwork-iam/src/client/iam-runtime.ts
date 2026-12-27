/**
 * The sdkwork-iam runtime adapter: the `SdkworkIamRuntimeAuthRuntimeLike`
 * the auth-pc-react controller and surfaces consume, backed directly by the
 * generated `@sdkwork/iam-app-sdk` client. The client unwraps the V3
 * envelope and throws on business-error codes, so the adapter only maps
 * method shapes and keeps the shared token manager in step with the durable
 * token store so the SDK transport always finds current credentials.
 */

import { createClient, type SdkworkAppClient } from '@sdkwork/iam-app-sdk'
import { createClient as createMembershipClient, type SdkworkAppClient as MembershipAppClient } from '@sdkwork/membership-app-sdk'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
import type {
  SdkworkIamRuntimeAuthRuntimeLike,
  SdkworkIamRuntimeAuthSessionLike,
} from '@sdkwork/auth-pc-react'
import type { AppbaseSessionCreateCommand } from '@sdkwork/iam-app-sdk'
import type { IamStoredSession, IamTokenStore } from './iam-token-store.ts'

export interface CreateIamAuthRuntimeOptions {
  /** The IAM app-api origin (non-empty by the time the runtime is created). */
  baseUrl: string
  /** Gateway app-api origin used for enterprise seat reads; absent when seat reads are unavailable. */
  membershipBaseUrl?: string
  /** The browser-local token store persisting the session across reloads. */
  tokenStore: IamTokenStore
  /** Shared token manager keeping the SDK client's transport credentials current. */
  tokenManager: AuthTokenManager
}

/**
 * The IAM auth runtime plus the generated client behind it.
 *
 * The client is exposed for account-scoped surfaces that live outside the auth
 * controller (the persona profile today) so they reuse one transport, one base
 * URL, and one token manager instead of building a second IAM client.
 */
export interface IamAuthRuntime extends SdkworkIamRuntimeAuthRuntimeLike {
  /** Generated IAM app client carrying the shared transport credentials. */
  readonly client: SdkworkAppClient
  /** Generated membership app client sharing the gateway credentials, when a gateway origin is configured. */
  readonly membershipClient?: MembershipAppClient
  /**
   * The error the last `sessions.current.retrieve` failed with, or undefined
   * when it last succeeded (or has not run yet).
   *
   * The auth stack swallows a failed validation into an anonymous controller
   * after clearing the durable copy, so bootstrap cannot otherwise tell a
   * refused session (401/403) from a read that only failed in transit. Only the
   * former must keep the backup out of storage.
   */
  readonly lastSessionValidationError: unknown
}

/**
 * Bind the generated client's refresh-token revocation operation.
 *
 * The auth service prefers it over the dual-token delete: it accepts a refresh
 * token without an access token, so a sign-out still revokes the server session
 * after the access token expired. A generated client from before that operation
 * existed — or a test double carrying only the operations under test — has no
 * such method; reporting none keeps the service on its delete fallback instead
 * of calling an undefined function during sign-out.
 * @param client - generated IAM app client.
 * @returns the operation bound to the client, or an empty record when absent.
 */
function logoutOperation(
  client: SdkworkAppClient,
): { logout?(body: { refreshToken: string }): Promise<void> } {
  const current = (client as unknown as {
    auth?: { sessions?: { current?: { logout?(body: { refreshToken: string }): Promise<void> } } }
  }).auth?.sessions?.current
  const logout = current?.logout
  if (typeof current !== 'object' || typeof logout !== 'function') return {}
  return { logout: body => logout.call(current, body) }
}

/**
 * Build the auth runtime over the generated app client.
 * @param options - base URL, durable token store, and the shared token manager.
 * @returns the runtime shape the sdkwork auth stack consumes.
 */
export function createIamAuthRuntime(options: CreateIamAuthRuntimeOptions): IamAuthRuntime {
  const { tokenManager, tokenStore } = options
  const client: SdkworkAppClient = createClient({
    authMode: 'dual-token',
    baseUrl: options.baseUrl,
    platform: 'pc',
    tokenManager,
  })
  const membershipBaseUrl = options.membershipBaseUrl?.trim() ?? ''
  const membershipClient: MembershipAppClient | undefined = membershipBaseUrl === ''
    ? undefined
    : createMembershipClient({
      authMode: 'dual-token',
      baseUrl: membershipBaseUrl,
      platform: 'pc',
      tokenManager,
    })

  // Latest failed session validation; the getter below reports it to the
  // bootstrap path, which needs the reason the auth stack swallowed.
  let lastSessionValidationError: unknown

  /** Sync the shared token manager from a durable session snapshot. */
  const syncTokenManager = (session: IamStoredSession): void => {
    if (session.accessToken || session.authToken || session.refreshToken) {
      tokenManager.setTokens({
        accessToken: session.accessToken,
        authToken: session.authToken,
        refreshToken: session.refreshToken,
      })
    }
  }

  // `sessions.create` and the OAuth session exchange carry generated
  // credential types; the runtime passes loose records built by
  // auth-pc-react for these exact endpoints, so the cast is the adapter
  // seam, not a shape invention.
  const asSessionCommand = (body: Record<string, unknown>): AppbaseSessionCreateCommand =>
    body

  // The generated refresh response types as a narrow command record, but
  // the endpoint returns the refreshed session (the iam-service reads the
  // same fields); the runtime shape needs the session view.
  const asSession = (value: unknown): Promise<SdkworkIamRuntimeAuthSessionLike> =>
    Promise.resolve(value as SdkworkIamRuntimeAuthSessionLike)

  return {
    client,
    ...(membershipClient === undefined ? {} : { membershipClient }),
    get lastSessionValidationError() {
      return lastSessionValidationError
    },
    contextStore: {
      clear: async () => {},
    },
    service: {
      auth: {
        passwordResetRequests: {
          create: body => client.auth.passwordResetRequests.create(body),
        },
        passwordResets: {
          create: body => client.auth.passwordResets.create(body),
        },
        registrations: {
          create: body => client.auth.registrations.create(body),
        },
        sessions: {
          create: body => client.auth.sessions.create(asSessionCommand(body)),
          refresh: body => asSession(client.auth.sessions.refresh(body)),
          current: {
            delete: () => client.auth.sessions.current.delete(),
            // Refresh-token revocation: the auth service prefers it so a
            // sign-out still ends the server session after the access token
            // expired, instead of leaving it alive for the refresh lifetime.
            // An older generated client has no such operation, and exposing a
            // wrapper for a missing method would fail the sign-out instead of
            // falling back to the dual-token delete.
            ...logoutOperation(client),
            retrieve: async () => {
              try {
                const session = await client.auth.sessions.current.retrieve()
                lastSessionValidationError = undefined
                return session
              } catch (error) {
                lastSessionValidationError = error
                throw error
              }
            },
            update: body => client.auth.sessions.current.update(body),
          },
          loginContextSelection: {
            create: body => client.auth.sessions.loginContextSelection.create(body),
          },
          organizationSelection: {
            create: body => client.auth.sessions.organizationSelection.create(body),
          },
        },
      },
      iam: {
        users: {
          current: {
            retrieve: () => client.iam.users.current.retrieve(),
          },
        },
      },
      oauth: {
        authorizationUrls: {
          create: (params = {}) => client.oauth.authorizationUrls.create(params),
        },
        authorizations: {
          completions: {
            create: (authorizationStateId, payload = {}) =>
              client.oauth.authorizations.completions.create(authorizationStateId, payload),
          },
        },
        deviceAuthorizations: {
          create: (payload = {}) => client.oauth.deviceAuthorizations.create(payload),
          passwordCompletions: {
            create: (deviceAuthorizationId, payload) =>
              client.oauth.deviceAuthorizations.passwordCompletions.create(deviceAuthorizationId, payload),
          },
          retrieve: deviceAuthorizationId =>
            client.oauth.deviceAuthorizations.retrieve(deviceAuthorizationId),
          scans: {
            create: (deviceAuthorizationId, payload = {}) =>
              client.oauth.deviceAuthorizations.scans.create(deviceAuthorizationId, payload),
          },
          sessionExchanges: {
            create: (deviceAuthorizationId, payload) =>
              client.oauth.deviceAuthorizations.sessionExchanges.create(deviceAuthorizationId, payload),
          },
        },
        providers: {
          list: () => client.oauth.providers.list(),
        },
        scanLoginModes: {
          list: () => client.oauth.scanLoginModes.list(),
        },
        sessions: {
          create: body => client.oauth.sessions.create(asSessionCommand(body)),
        },
      },
      system: {
        iam: {
          // The shared auth page reads the deployment's account-scope policy
          // from the IAM runtime metadata. Without this read it cannot tell
          // personal from enterprise availability and defaults an explicit
          // enterprise login back to a personal session.
          ...(client.system?.iam?.runtime
            ? {
              runtime: {
                retrieve: () => client.system.iam.runtime.retrieve(),
              },
            }
            : {}),
          verificationPolicy: {
            retrieve: () => client.system.iam.verificationPolicy.retrieve(),
          },
        },
      },
    },
    tokenStore: {
      clear: async () => {
        await tokenStore.clear()
        tokenManager.clearTokens()
      },
      get: async () => {
        const session = await tokenStore.get()
        syncTokenManager(session)
        return session
      },
      set: async (session) => {
        await tokenStore.set(session)
        syncTokenManager(session)
      },
    },
  }
}
