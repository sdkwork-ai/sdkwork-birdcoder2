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

/** Message fragments the gateway and the generated clients use for it. */
const AUTH_REQUIRED_MARKERS: readonly string[] = [
  'require authorization: bearer',
  'requires authorization: bearer',
  'missing-auth-token',
  'auth_token',
  'unauthorized',
]

/** The status one error object carries, at any of the shapes clients use. */
function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const record = error as Record<string, unknown>
  const response = record.response
  const candidates = [
    record.status,
    record.statusCode,
    typeof response === 'object' && response !== null ? (response as Record<string, unknown>).status : undefined,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate
  }
  return undefined
}

/** The text one error carries: its message plus any machine code. */
function textOf(error: unknown): string {
  if (typeof error === 'string') return error
  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code
    return typeof code === 'string' ? `${error.message} ${code}` : error.message
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>
    return [record.message, record.code, record.error].filter(part => typeof part === 'string').join(' ')
  }
  return ''
}

/**
 * Whether one catalog failure is the gateway asking for a sign-in.
 * @param error - whatever the catalog's load rejected with.
 * @returns true when the market should offer its sign-in surface instead of a
 *   failure line.
 */
export function isAuthRequiredFailure(error: unknown): boolean {
  const status = statusOf(error)
  if (status === 401) return true
  const text = textOf(error).toLowerCase()
  if (text === '') return false
  return AUTH_REQUIRED_MARKERS.some(marker => text.includes(marker))
}

/** Whether one IAM session carries a token the gateway accepts as a bearer. */
export function hasUserBearer(session: {
  readonly authToken?: string
  readonly accessToken?: string
} | null | undefined): boolean {
  return Boolean(session?.authToken?.trim() || session?.accessToken?.trim())
}
