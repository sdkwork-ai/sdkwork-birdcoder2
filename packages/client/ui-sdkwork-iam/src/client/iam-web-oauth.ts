/**
 * Web OAuth redirect-flow helpers for the IAM service.
 *
 * A plain browser page completes SDKWork OAuth login as a full-page redirect:
 * `begin` creates a PKCE S256 pair and state, stores the pending flow in
 * durable browser storage, and the authorize endpoint redirects back to the
 * page origin. `handleCallback` validates the callback state, redeems the code
 * through the unified anonymous `oauth.sessionExchanges.create` operation with
 * `surface: "web"`, and clears the pending flow. The service commits the
 * returned standard dual-token session into the shared token store.
 */

import {
  buildSdkworkDesktopAuthorizeUrl,
  createSdkworkDesktopPkcePair,
  createSdkworkDesktopStateToken,
  DEFAULT_DESKTOP_FLOW_TTL_MS,
  isFlowExpired,
  normalizeSdkworkDesktopAuthSession,
  parseSdkworkDesktopAuthCallbackUri,
  SdkworkDesktopAuthError,
  statesMatch,
  type SdkworkDesktopAuthSession,
  type SdkworkDesktopPendingFlow,
} from '@sdkwork/iam-desktop-auth'
import { appApiPath, type SdkworkAppClient } from '@sdkwork/iam-app-sdk'
import { readServerFailureResponse, type IamServerFailureResponse } from './iam-server-failure.ts'

/** Durable browser key for the pending web OAuth redirect flow. */
export const IAM_WEB_OAUTH_FLOW_STORAGE_KEY = 'sdkwork.iam.webAuthFlow.v1'

/** Path of the unified browser/native session exchange operation. */
const SESSION_EXCHANGE_PATH = appApiPath('/oauth/session_exchanges')

/** Query parameters the OAuth callback adds and the page removes after processing. */
const OAUTH_CALLBACK_QUERY_PARAMS = [
  'code',
  'state',
  'error',
  'error_description',
  'trace_id',
  'error_code',
] as const

/** Pending web redirect flow stored between the authorize redirect and callback. */
export interface IamWebOAuthPendingFlow extends SdkworkDesktopPendingFlow {
  surface: 'web'
}

/** Minimal Web Storage face accepted by the web flow store. */
export interface IamWebOAuthFlowStorage {
  getItem(key: string): string | null
  removeItem(key: string): void
  setItem(key: string, value: string): void
}

/** Pending-flow persistence for the web redirect flow. */
export interface IamWebOAuthFlowStore {
  clear(): void
  load(): IamWebOAuthPendingFlow | null
  save(flow: IamWebOAuthPendingFlow): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidPendingFlow(value: unknown): value is IamWebOAuthPendingFlow {
  if (!isRecord(value)) return false
  for (const field of ['appId', 'codeChallenge', 'codeVerifier', 'redirectUri', 'state'] as const) {
    const fieldValue = value[field]
    if (typeof fieldValue !== 'string' || fieldValue.trim() === '') return false
  }
  if (value.surface !== undefined && value.surface !== 'web') return false
  return Number.isFinite(value.createdAt) && Number.isFinite(value.expiresAt)
}

function defaultFlowStorage(): IamWebOAuthFlowStorage | null {
  try {
    const storage = globalThis.localStorage
    return storage
      && typeof storage.getItem === 'function'
      && typeof storage.removeItem === 'function'
      && typeof storage.setItem === 'function'
      ? storage
      : null
  } catch {
    return null
  }
}

/**
 * Create the pending-flow store consumed by the web OAuth redirect flow.
 *
 * The flow contains only the PKCE verifier and state, never tokens. It is
 * cleared once the callback is processed, rejected, or expired.
 * @param storage - storage surface; defaults to `globalThis.localStorage`.
 * @param now - clock used to drop expired flows on read.
 * @returns the pending-flow store.
 */
export function createBrowserIamWebOAuthFlowStore(
  storage: IamWebOAuthFlowStorage | null = defaultFlowStorage(),
  now: () => number = Date.now,
): IamWebOAuthFlowStore {
  let memory: IamWebOAuthPendingFlow | null = null
  if (storage === null) {
    return {
      clear: () => { memory = null },
      load: () => {
        if (memory === null) return null
        if (memory.expiresAt <= now()) {
          memory = null
          return null
        }
        return memory
      },
      save: (flow) => { memory = flow },
    }
  }
  const clear = (): void => {
    try {
      storage.removeItem(IAM_WEB_OAUTH_FLOW_STORAGE_KEY)
    } catch (_error) {
      // Storage may be denied (private mode); the login simply cannot resume.
    }
  }
  return {
    clear,
    load(): IamWebOAuthPendingFlow | null {
      let parsed: unknown
      try {
        const raw = storage.getItem(IAM_WEB_OAUTH_FLOW_STORAGE_KEY)
        if (raw === null || raw.trim() === '') return null
        parsed = JSON.parse(raw)
      } catch {
        clear()
        return null
      }
      if (!isValidPendingFlow(parsed)) {
        clear()
        return null
      }
      if (parsed.expiresAt <= now()) {
        clear()
        return null
      }
      return { ...parsed, surface: 'web' }
    },
    save(flow: IamWebOAuthPendingFlow): void {
      try {
        storage.setItem(IAM_WEB_OAUTH_FLOW_STORAGE_KEY, JSON.stringify(flow))
      } catch (_error) {
        // Storage may be denied (quota, private mode); the flow cannot resume.
      }
    },
  }
}

export interface CreateIamWebOAuthRequestOptions {
  clientId: string
  redirectUri: string
  authorizeBaseUrl?: string
  authorizeUrl?: string
  scopes?: readonly string[]
  flowStore?: IamWebOAuthFlowStore
  flowTtlMs?: number
  now?: () => number
}

/**
 * Create and persist one web OAuth redirect request.
 * @param options - client identity, redirect URI, authorize origin, and flow storage.
 * @returns the full authorize URL that the page navigates to.
 */
export async function createIamWebOAuthAuthorizeRequest(
  options: CreateIamWebOAuthRequestOptions,
): Promise<{ authorizeUrl: string; pending: IamWebOAuthPendingFlow }> {
  const flowStore = options.flowStore ?? createBrowserIamWebOAuthFlowStore()
  const now = options.now ?? Date.now
  const { codeChallenge, codeVerifier } = await createSdkworkDesktopPkcePair()
  const state = createSdkworkDesktopStateToken()
  const startedAt = now()
  const pending: IamWebOAuthPendingFlow = {
    appId: options.clientId.trim(),
    codeChallenge,
    codeVerifier,
    createdAt: startedAt,
    expiresAt: startedAt + (options.flowTtlMs ?? DEFAULT_DESKTOP_FLOW_TTL_MS),
    redirectUri: options.redirectUri.trim(),
    state,
    surface: 'web',
  }
  const authorizeUrl = buildSdkworkDesktopAuthorizeUrl(
    {
      appId: pending.appId,
      redirectUri: pending.redirectUri,
      ...(options.authorizeBaseUrl === undefined ? {} : { authorizeBaseUrl: options.authorizeBaseUrl }),
      ...(options.authorizeUrl === undefined ? {} : { authorizeUrl: options.authorizeUrl }),
      ...(options.scopes === undefined ? {} : { scopes: options.scopes }),
    },
    { codeChallenge, state },
  )
  flowStore.save(pending)
  return { authorizeUrl, pending }
}

/**
 * Whether a page URL carries OAuth callback parameters.
 * @param href - absolute page URL.
 * @returns true when the URL contains `code` or `error`.
 */
export function isIamWebOAuthCallback(href: string): boolean {
  try {
    const url = new URL(href)
    return url.searchParams.has('code') || url.searchParams.has('error')
  } catch {
    return false
  }
}

/**
 * Remove OAuth callback parameters from a URL while keeping unrelated query
 * parameters and the fragment.
 * @param href - absolute page URL.
 * @returns the cleaned URL.
 */
export function stripIamWebOAuthCallbackParams(href: string): string {
  try {
    const url = new URL(href)
    for (const name of OAUTH_CALLBACK_QUERY_PARAMS) url.searchParams.delete(name)
    return url.toString()
  } catch {
    return href
  }
}

/**
 * Replace the current history entry with the cleaned callback URL.
 *
 * The page removes the single-use code from the address bar after processing,
 * so a reload cannot replay the callback URL.
 */
export function clearIamWebOAuthCallbackUrl(): void {
  const location = globalThis.location
  const history = globalThis.history
  if (location === undefined || history === undefined || typeof history.replaceState !== 'function') return
  const current = location.href
  const cleaned = stripIamWebOAuthCallbackParams(current)
  if (cleaned === current) return
  history.replaceState(history.state, '', cleaned)
}

export interface HandleIamWebOAuthCallbackOptions {
  href: string
  clientId: string
  redirectUri: string
  flowStore?: IamWebOAuthFlowStore
  exchange: (command: Record<string, unknown>) => Promise<unknown>
  deviceId?: string
  now?: () => number
}

export interface IamWebOAuthCallbackResult {
  session: SdkworkDesktopAuthSession
  callbackUri: string
}

/**
 * Validate and redeem one web OAuth redirect callback.
 *
 * The pending flow is loaded before parsing so a callback from a previous
 * attempt cannot redeem against another redirect URI. A success consumes the
 * single-use code, clears the pending flow, and returns the normalized
 * dual-token session; every failure also clears the spent flow except a state
 * mismatch, which leaves the pending attempt intact.
 * @param options - callback URL, client identity, flow storage, and exchange port.
 * @returns the normalized session and the callback URI.
 */
export async function handleIamWebOAuthCallback(
  options: HandleIamWebOAuthCallbackOptions,
): Promise<IamWebOAuthCallbackResult> {
  const flowStore = options.flowStore ?? createBrowserIamWebOAuthFlowStore()
  const now = options.now ?? Date.now
  const pending = flowStore.load()
  const redirectUri = pending?.redirectUri ?? options.redirectUri.trim()
  const callback = parseSdkworkDesktopAuthCallbackUri(options.href, { redirectUri })

  if (callback.kind === 'error') {
    if (!pending) {
      throw new SdkworkDesktopAuthError(
        'no-pending-flow',
        'No browser login is in progress.',
      )
    }
    if (callback.state === undefined) {
      throw new SdkworkDesktopAuthError(
        'invalid-callback',
        'The browser login error callback is missing its state.',
      )
    }
    if (!statesMatch(pending.state, callback.state)) {
      throw new SdkworkDesktopAuthError(
        'state-mismatch',
        'The callback state does not match the pending browser login.',
      )
    }
    flowStore.clear()
    throw new SdkworkDesktopAuthError(
      'provider-denied',
      callback.errorDescription || 'The browser login ended with an error.',
      callback.error,
    )
  }

  if (!pending) {
    throw new SdkworkDesktopAuthError(
      'no-pending-flow',
      'No browser login is in progress.',
    )
  }
  if (!statesMatch(pending.state, callback.state)) {
    throw new SdkworkDesktopAuthError(
      'state-mismatch',
      'The callback state does not match the pending browser login.',
    )
  }
  if (isFlowExpired(pending, now())) {
    flowStore.clear()
    throw new SdkworkDesktopAuthError(
      'flow-expired',
      'The browser login expired; start the login again.',
    )
  }

  let rawSession: unknown
  try {
    const deviceId = options.deviceId?.trim()
    rawSession = await options.exchange({
      authorizationCode: callback.code,
      clientId: pending.appId,
      codeVerifier: pending.codeVerifier,
      redirectUri: pending.redirectUri,
      surface: 'web',
      ...(deviceId === undefined || deviceId === '' ? {} : { deviceId }),
    })
  } catch (error) {
    flowStore.clear()
    throw new SdkworkDesktopAuthError(
      'exchange-failed',
      'The browser session exchange failed. Start the login again.',
      error instanceof Error ? error.message : undefined,
    )
  }

  let session: SdkworkDesktopAuthSession
  try {
    session = normalizeSdkworkDesktopAuthSession(rawSession)
  } catch (error) {
    flowStore.clear()
    throw error
  }
  flowStore.clear()
  return { session, callbackUri: callback.callbackUri }
}

/**
 * Bind the unified session exchange to the generated transport with
 * at-most-once delivery: an authorization code is single-use, so a retried or
 * duplicated POST after a lost response can only be rejected.
 * @param client - generated app client carrying the shared transport.
 * @param onServerFailure - receives the server's report for a rejected exchange.
 * @returns the at-most-once exchange port.
 */
export function createIamWebSessionExchange(
  client: SdkworkAppClient,
  onServerFailure?: (response: IamServerFailureResponse) => void,
): (command: Record<string, unknown>) => Promise<unknown> {
  let attempted: { code: unknown; result: Promise<unknown> } | undefined
  return (command) => {
    const code = command.authorizationCode
    if (attempted !== undefined && attempted.code === code) return attempted.result
    const requested = client.http.request<unknown>(SESSION_EXCHANGE_PATH, {
      method: 'POST',
      contentType: 'application/json',
      skipAuth: true,
      sdkworkUnwrapKind: 'item',
      retry: { maxRetries: 0 },
      body: command,
    }).catch((error: unknown) => {
      const response = readServerFailureResponse(error)
      if (response !== undefined) onServerFailure?.(response)
      throw error
    })
    attempted = { code, result: requested }
    return requested
  }
}
