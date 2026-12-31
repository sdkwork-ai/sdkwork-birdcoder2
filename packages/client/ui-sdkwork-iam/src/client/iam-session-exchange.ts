/**
 * Shared redemption path for SDKWork IAM browser OAuth.
 *
 * app-api exposes one anonymous operation for every redirect surface:
 * `oauth.sessionExchanges.create` (`POST /oauth/session_exchanges`). The caller
 * identifies where the authorization code was issued with `surface`; Web and
 * Desktop must not use separate endpoints or operation names.
 *
 * The generated operation retries transport failures and 5xx responses. An
 * authorization code is single-use, so a retry after an ambiguous failure can
 * only turn a completed login into `code invalid or expired`. This module keeps
 * the generated operation as the capability contract, then sends its exact
 * request through the generated transport with retries disabled and collapses
 * duplicate delivery of the same code onto one promise.
 */

import { appApiPath, type SdkworkAppClient } from '@sdkwork/iam-app-sdk'
import { readServerFailureResponse, type IamServerFailureResponse } from './iam-server-failure.ts'

/** Path of the unified browser/native session exchange operation. */
const SESSION_EXCHANGE_PATH = appApiPath('/oauth/session_exchanges')

/** Redirect surfaces this client can redeem. */
export type IamSessionExchangeSurface = 'desktop' | 'web'

/** Options shared by the Desktop and Web redemption adapters. */
export interface CreateIamSessionExchangeOptions {
  /** Surface that issued the one-time authorization code. */
  surface: IamSessionExchangeSurface
  /** Receives server-reported diagnostics omitted by the desktop runtime. */
  onServerFailure?: (response: IamServerFailureResponse) => void
}

/** One at-most-once session-exchange callback. */
export type IamSessionExchange = (command: Record<string, unknown>) => Promise<unknown>

/** Refuse a generated client that predates the unified session-exchange operation. */
export function assertIamSessionExchangeOperation(client: SdkworkAppClient): void {
  if (typeof client.oauth?.sessionExchanges?.create !== 'function') {
    throw new Error(
      'The generated app SDK client does not expose oauth.sessionExchanges.create; regenerate the SDK from the app-api authority.',
    )
  }
}

function readAuthorizationCode(command: Record<string, unknown>): string {
  const code = command.authorizationCode
  if (typeof code !== 'string' || code.trim() === '') {
    throw new TypeError('IAM session exchange requires a non-empty authorizationCode')
  }
  return code
}

function commandForSurface(
  command: Record<string, unknown>,
  surface: IamSessionExchangeSurface,
): Record<string, unknown> {
  const declared = command.surface
  if (declared !== undefined && declared !== surface) {
    throw new TypeError(
      `IAM session exchange expected surface "${surface}", received "${String(declared)}"`,
    )
  }
  return { ...command, surface }
}

/**
 * Bind one surface-specific redemption port to the unified app-api operation.
 *
 * A missing generated operation is refused before an authorization code is
 * touched. The returned function validates the surface before sending, injects
 * the expected surface when an older auth runtime omits it, disables transport
 * retries, and reuses the first promise for duplicate delivery of one code.
 * @param client - generated app client carrying the shared transport.
 * @param options - expected redirect surface and optional diagnostics sink.
 * @returns the at-most-once session-exchange callback.
 */
export function createIamSessionExchange(
  client: SdkworkAppClient,
  options: CreateIamSessionExchangeOptions,
): IamSessionExchange {
  let attempted: { code: string; result: Promise<unknown> } | undefined
  return (command) => {
    let body: Record<string, unknown>
    let code: string
    try {
      assertIamSessionExchangeOperation(client)
      code = readAuthorizationCode(command)
      body = commandForSurface(command, options.surface)
    } catch (error) {
      return Promise.reject(error)
    }
    if (attempted !== undefined && attempted.code === code) return attempted.result

    let requested: Promise<unknown>
    try {
      requested = client.http.request<unknown>(SESSION_EXCHANGE_PATH, {
        method: 'POST',
        contentType: 'application/json',
        skipAuth: true,
        // The V3 create envelope nests the session under `data.item`. Keep this
        // identical to `oauth.sessionExchanges.create` (which unwraps `item`)
        // and disable the generated transport's retries for the single-use code.
        sdkworkUnwrapKind: 'item',
        retry: { maxRetries: 0 },
        body,
      })
    } catch (error) {
      requested = Promise.reject(error)
    }
    const result = requested.catch((error: unknown) => {
      // Preserve the server's problem document before the desktop runtime
      // reduces the rejection to the localized `exchange-failed` step.
      const response = readServerFailureResponse(error)
      if (response !== undefined) options.onServerFailure?.(response)
      throw error
    })
    attempted = { code, result }
    return result
  }
}
