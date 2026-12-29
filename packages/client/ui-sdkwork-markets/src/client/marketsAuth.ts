/**
 * Recognizing a market catalog failure that means "this host has no usable
 * sign-in", so every tab can answer it the same way.
 *
 * The SDKWork gateway rejects an app-api or backend-api call that carries an
 * application Access-Token but no `Authorization: Bearer <auth_token>`; the
 * generated clients surface that rejection as an ordinary error, and a catalog
 * that renders it as a failure line tells the reader nothing they can act on.
 * The market's answer is always the sign-in surface, so this module owns the
 * one test that decides it.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/marketsAuth
 */

import { readMarketError } from './marketErrors.ts'

/** Message fragments the gateway and the generated clients use for it. */
const AUTH_REQUIRED_MARKERS: readonly string[] = [
  'require authorization: bearer',
  'requires authorization: bearer',
  'missing-auth-token',
  'auth_token',
  'unauthorized',
]

/**
 * Whether one catalog failure is the gateway asking for a sign-in.
 * @param error - whatever the catalog's load rejected with.
 * @returns true when the market should offer its sign-in surface instead of a
 *   failure line.
 */
export function isAuthRequiredFailure(error: unknown): boolean {
  const info = readMarketError(error)
  if (info.status === 401 || info.kind === 'auth') return true
  const text = `${info.message} ${info.code ?? ''}`.toLowerCase()
  if (text.trim() === '') return false
  return AUTH_REQUIRED_MARKERS.some(marker => text.includes(marker))
}

/** Whether one IAM session carries a token the gateway accepts as a bearer. */
export function hasUserBearer(session: {
  readonly authToken?: string
  readonly accessToken?: string
} | null | undefined): boolean {
  return Boolean(session?.authToken?.trim() || session?.accessToken?.trim())
}
