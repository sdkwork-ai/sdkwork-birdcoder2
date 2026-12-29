/**
 * One reader for the server and Host error forms the SDKWork surfaces see.
 *
 * SDKWork app/backend SDK errors carry an RFC 9457 `ProblemDetail` under
 * `problem` (numeric `code`, `title`, optional `detail`/`i18nKey`/`errors[]`,
 * `traceId`), legacy routes carry `{ code, message }`, Typert Remote results
 * carry `{ ok: false, error }`, and the Harness plugin manager carries
 * `{ code, diagnostic }`. Installation and management flows across skills,
 * plugins, experts, and connectors share this normalization so every surface
 * displays the server's readable content consistently.
 *
 * @module @deepseek-ai/dsh-client-ui-primitives/client/marketError
 */

/** How one failure should be classified for consistent UI handling. */
export type MarketErrorKind =
  | 'auth'
  | 'organization'
  | 'forbidden'
  | 'not-found'
  | 'validation'
  | 'conflict'
  | 'rate-limit'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'server'
  | 'unknown'

/** Normalized facts extracted from one thrown value or error envelope. */
export interface MarketErrorInfo {
  /** Best display sentence: server detail, diagnostic, message, title, and field errors. */
  readonly message: string
  /** HTTP status when a transport or problem document reported one. */
  readonly status?: number
  /** Most specific machine code: numeric ProblemDetail code first, then SDK/Host/token code. */
  readonly code?: string
  /** Generated SDK or Host error code such as `VALIDATION_ERROR` or `operation-error`. */
  readonly sdkCode?: string
  /** Numeric ProblemDetail code rendered as a decimal string. */
  readonly platformCode?: string
  /** Stable localization key attached by the server. */
  readonly i18nKey?: string
  /** Server correlation id from the problem document or SDK error. */
  readonly traceId?: string
  /** Stable diagnostic reason attached by the server or gateway. */
  readonly reason?: string
  /** Problem title, separate from detail. */
  readonly title?: string
  /** Problem detail, separate from title. */
  readonly detail?: string
  /** Field-level validation messages (`field: message`). */
  readonly fieldErrors: readonly string[]
  /** Classification used for consistent localized fallback copy. */
  readonly kind: MarketErrorKind
}

const WRAPPER_KEYS = [
  'problem', 'body', 'data', 'error', 'response', 'details', 'cause', 'metadata', 'context', 'payload',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function statusValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) return value
  if (typeof value === 'string' && /^\d{3}$/u.test(value.trim())) return Number(value.trim())
  return undefined
}

const ERROR_CODE_STATUS: Readonly<Record<string, number>> = {
  BAD_GATEWAY: 502,
  CONFLICT: 409,
  FORBIDDEN: 403,
  GATEWAY_TIMEOUT: 504,
  NOT_FOUND: 404,
  RATE_LIMIT: 429,
  SERVER_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  TIMEOUT: 408,
  TOKEN_EXPIRED: 401,
  TOKEN_INVALID: 401,
  UNAUTHORIZED: 401,
  VALIDATION_ERROR: 400,
}

function statusFromPlatformCode(code: string | undefined): number | undefined {
  if (code === undefined || !/^\d{5}$/u.test(code)) return undefined
  const prefix = Number(code.slice(0, 3))
  if (prefix >= 400 && prefix <= 599) return prefix
  return undefined
}

function statusFromSdkCode(code: string | undefined): number | undefined {
  if (code === undefined) return undefined
  return ERROR_CODE_STATUS[code.toUpperCase()]
}

function fieldErrorText(entry: unknown): string | undefined {
  if (typeof entry === 'string') return nonEmptyText(entry)
  if (!isRecord(entry)) return undefined
  const field = nonEmptyText(entry.field) ?? nonEmptyText(entry.name) ?? nonEmptyText(entry.path)
  const message = nonEmptyText(entry.message)
    ?? nonEmptyText(entry.msg)
    ?? nonEmptyText(entry.detail)
    ?? nonEmptyText(entry.title)
    ?? nonEmptyText(entry.i18nKey)
    ?? nonEmptyText(entry.code)
  if (message === undefined) return field
  return field === undefined ? message : `${field}: ${message}`
}

function collectFieldErrors(value: unknown): string[] {
  const output: string[] = []
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = fieldErrorText(entry)
      if (text !== undefined) output.push(text)
    }
    return output
  }
  if (!isRecord(value)) return output
  for (const [field, item] of Object.entries(value)) {
    if (Array.isArray(item)) {
      for (const entry of item) {
        const text = fieldErrorText(entry)
        if (text !== undefined) output.push(text.startsWith(`${field}:`) ? text : `${field}: ${text}`)
      }
      continue
    }
    const text = fieldErrorText(item)
    if (text === undefined) continue
    output.push(text.startsWith(`${field}:`) ? text : `${field}: ${text}`)
  }
  return output
}

function classify(info: {
  status?: number
  sdkCode?: string
  platformCode?: string
  reason?: string
  message: string
  name?: string
}): MarketErrorKind {
  const sdkCode = info.sdkCode?.toUpperCase() ?? ''
  const platformCode = info.platformCode ?? ''
  const reason = info.reason?.toLowerCase() ?? ''
  const message = info.message.toLowerCase()
  if (
    info.status === 401
    || sdkCode === 'UNAUTHORIZED'
    || sdkCode === 'TOKEN_EXPIRED'
    || sdkCode === 'TOKEN_INVALID'
    || platformCode.startsWith('401')
    || reason === 'credential_missing'
    || reason === 'token_expired'
    || message.includes('requires access-token before request dispatch')
    || message.includes('authorization: bearer')
    || message.includes('missing-auth-token')
    || message.includes('auth_token')
    || message.includes('unauthorized')
  ) {
    return 'auth'
  }
  if (
    sdkCode === 'ORGANIZATION_ACCESS_DENIED'
    || sdkCode === 'ORGANIZATION_LOGIN_REQUIRED'
    || sdkCode === 'ORGANIZATION_SCOPE_REQUIRED'
    || sdkCode === 'ORGANIZATION_CONTEXT_REQUIRED'
    || platformCode === '40304'
    || reason === 'organization_context_required'
    || message.includes('requires an organization login')
  ) {
    return 'organization'
  }
  if (sdkCode === 'NETWORK_ERROR' || info.name === 'NetworkError') return 'network'
  if (sdkCode === 'TIMEOUT' || info.name === 'TimeoutError') return 'timeout'
  if (sdkCode === 'CANCELLED' || info.name === 'CancelledError' || info.name === 'AbortError') return 'cancelled'
  if (info.status === 403 || sdkCode === 'FORBIDDEN' || platformCode.startsWith('403')) return 'forbidden'
  if (info.status === 404 || sdkCode === 'NOT_FOUND' || platformCode.startsWith('404')) return 'not-found'
  if (info.status === 409 || sdkCode === 'CONFLICT' || platformCode.startsWith('409')) return 'conflict'
  if (info.status === 429 || sdkCode === 'RATE_LIMIT' || platformCode.startsWith('429')) return 'rate-limit'
  if (
    info.status === 400
    || info.status === 422
    || sdkCode === 'VALIDATION_ERROR'
    || platformCode.startsWith('400')
  ) {
    return 'validation'
  }
  if (
    (info.status !== undefined && info.status >= 500)
    || sdkCode === 'SERVER_ERROR'
    || sdkCode === 'BAD_GATEWAY'
    || sdkCode === 'SERVICE_UNAVAILABLE'
    || sdkCode === 'GATEWAY_TIMEOUT'
    || platformCode.startsWith('5')
  ) {
    return 'server'
  }
  return 'unknown'
}

/**
 * Read all supported server/Host error forms into one normalized view.
 * @param error - a thrown value, SDK error, problem document, or Remote envelope error.
 * @returns the extracted display text, codes, status, field errors, and class.
 */
export function readMarketError(error: unknown): MarketErrorInfo {
  if (typeof error === 'string') {
    const message = error.trim()
    return { message, fieldErrors: [], kind: 'unknown' }
  }
  if (typeof error === 'number' || typeof error === 'boolean') {
    const message = String(error)
    return { message, fieldErrors: [], kind: 'unknown' }
  }
  if (!isRecord(error)) {
    return { message: '', fieldErrors: [], kind: 'unknown' }
  }

  const queue: { value: Record<string, unknown>; depth: number }[] = [{ value: error, depth: 0 }]
  const seen = new Set<unknown>([error])
  const records: Record<string, unknown>[] = []
  while (queue.length > 0 && records.length < 16) {
    const current = queue.shift()
    if (current === undefined || current.depth > 5) continue
    records.push(current.value)
    for (const key of WRAPPER_KEYS) {
      const nested = current.value[key]
      if (isRecord(nested) && !seen.has(nested)) {
        seen.add(nested)
        queue.push({ value: nested, depth: current.depth + 1 })
      }
    }
  }

  let status: number | undefined
  let platformCode: string | undefined
  let sdkCode: string | undefined
  let i18nKey: string | undefined
  let traceId: string | undefined
  let reason: string | undefined
  let title: string | undefined
  let detail: string | undefined
  let genericMessage: string | undefined
  const messages: string[] = []
  const titles: string[] = []
  const details: string[] = []
  const diagnostics: string[] = []
  const reasons: string[] = []
  const fieldErrors: string[] = []
  const fieldSeen = new Set<string>()

  const addFieldErrors = (entries: string[]): void => {
    for (const entry of entries) {
      if (fieldSeen.has(entry)) continue
      fieldSeen.add(entry)
      fieldErrors.push(entry)
    }
  }

  for (const record of records) {
    status ??= statusValue(record.httpStatus)
      ?? statusValue(record.http_status)
      ?? statusValue(record.status)
      ?? statusValue(record.statusCode)
      ?? statusValue(record.status_code)
    if (isRecord(record.response)) status ??= statusValue(record.response.status)
    const rawCode = record.code ?? record.errorCode ?? record.error_code
    if (typeof rawCode === 'number' && Number.isFinite(rawCode)) {
      platformCode ??= String(rawCode)
    } else if (typeof rawCode === 'string') {
      const code = rawCode.trim()
      if (code !== '') {
        if (/^\d+$/u.test(code)) platformCode ??= code
        else sdkCode ??= code
      }
    }
    i18nKey ??= nonEmptyText(record.i18nKey) ?? nonEmptyText(record.i18n_key)
    traceId ??= nonEmptyText(record.traceId) ?? nonEmptyText(record.trace_id)
    reason ??= nonEmptyText(record.reason)
    const candidateDetail = nonEmptyText(record.detail)
    if (candidateDetail !== undefined) details.push(candidateDetail)
    const candidateDiagnostic = nonEmptyText(record.diagnostic)
    if (candidateDiagnostic !== undefined) diagnostics.push(candidateDiagnostic)
    const candidateTitle = nonEmptyText(record.title)
    if (candidateTitle !== undefined) titles.push(candidateTitle)
    const candidateMessage = nonEmptyText(record.message)
      ?? nonEmptyText(record.msg)
      ?? nonEmptyText(record.errorMessage)
      ?? nonEmptyText(record.error_message)
      ?? (typeof record.error === 'string' ? nonEmptyText(record.error) : undefined)
    if (candidateMessage !== undefined) messages.push(candidateMessage)
    const candidateReason = nonEmptyText(record.reason)
    if (candidateReason !== undefined) reasons.push(candidateReason)
    addFieldErrors(collectFieldErrors(record.errors))
    addFieldErrors(collectFieldErrors(record.fieldErrors))
    addFieldErrors(collectFieldErrors(record.details))
  }

  detail = details[0]
  title = titles.find(candidate => candidate !== detail)
  status ??= statusFromPlatformCode(platformCode) ?? statusFromSdkCode(sdkCode)
  const errorName = nonEmptyText(error.name)
  const message = messages.find(candidate => !/^HTTP \d{3}(?::|$)/u.test(candidate))
  const primary = detail
    ?? diagnostics[0]
    ?? message
    ?? titles[0]
    ?? reasons[0]
    ?? messages[0]
    ?? ''
  genericMessage = primary
  const extraFields = fieldErrors.filter(entry => !primary.includes(entry))
  const display = primary === ''
    ? extraFields.join('; ')
    : extraFields.length === 0
      ? primary
      : `${primary} (${extraFields.join('; ')})`
  const code = platformCode ?? sdkCode
  return {
    message: display,
    ...(status === undefined ? {} : { status }),
    ...(code === undefined ? {} : { code }),
    ...(sdkCode === undefined ? {} : { sdkCode }),
    ...(platformCode === undefined ? {} : { platformCode }),
    ...(i18nKey === undefined ? {} : { i18nKey }),
    ...(traceId === undefined ? {} : { traceId }),
    ...(reason === undefined ? {} : { reason }),
    ...(title === undefined ? {} : { title }),
    ...(detail === undefined ? {} : { detail }),
    fieldErrors,
    kind: classify({
      ...(status === undefined ? {} : { status }),
      ...(sdkCode === undefined ? {} : { sdkCode }),
      ...(platformCode === undefined ? {} : { platformCode }),
      ...(reason === undefined ? {} : { reason }),
      message: display || title || genericMessage || '',
      ...(errorName === undefined ? {} : { name: errorName }),
    }),
  }
}

/**
 * Return the display sentence for one failure, including nested ProblemDetail,
 * Host diagnostic, and field-error content when present.
 * @param error - the thrown value or Remote error envelope.
 * @param fallback - used when no message can be extracted.
 * @returns the normalized display text.
 */
export function marketErrorMessage(error: unknown, fallback = ''): string {
  const message = readMarketError(error).message
  return message === '' ? fallback : message
}

function copyErrorFields(target: Error, source: object): Error {
  for (const key of Object.keys(source)) {
    if (key === 'message' || key === 'name' || key === 'stack') continue
    Object.defineProperty(target, key, {
      value: Reflect.get(source, key),
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return target
}

/**
 * Turn a thrown heterogeneous error value into an `Error` whose `message` carries
 * the normalized server detail while preserving inspectable fields such as `code`,
 * `status`, and `problem`.
 * @param error - the thrown value.
 * @param fallback - message used when no server text exists.
 * @returns the original `Error` when its message already matches, otherwise a readable `Error`.
 */
export function normalizeMarketError(error: unknown, fallback = ''): Error {
  if (error instanceof Error) {
    const message = marketErrorMessage(error, fallback)
    if (message === '' || message === error.message.trim()) return error
    const next = new Error(message, { cause: error })
    Object.defineProperty(next, 'name', { value: error.name, configurable: true })
    copyErrorFields(next, error)
    return next
  }
  const message = marketErrorMessage(error, fallback)
  if (isRecord(error)) {
    return copyErrorFields(new Error(message === '' ? 'Request failed' : message, { cause: error }), error)
  }
  return new Error(message === '' ? (fallback === '' ? String(error ?? 'Request failed') : fallback) : message)
}

/**
 * Wrap a promise-returning client tree so rejected calls carry the normalized
 * server message on `error.message`. Other values and non-plain objects pass
 * through unchanged.
 * @param client - generated SDK client or namespace object.
 * @returns a proxy with the same call surface and normalized rejections.
 */
export function withReadableClientErrors<T>(client: T): T {
  const seen = new WeakMap<object, object>()
  const wrapFunction = (fn: (...args: unknown[]) => unknown, receiver: unknown): (...args: unknown[]) => unknown => {
    return (...args: unknown[]): unknown => {
      try {
        const result = Reflect.apply(fn, receiver, args)
        if (result !== null && typeof result === 'object' && typeof (result as { then?: unknown }).then === 'function') {
          return Promise.resolve(result).catch((error: unknown) => { throw normalizeMarketError(error) })
        }
        return result
      } catch (error) {
        throw normalizeMarketError(error)
      }
    }
  }
  const wrap = (value: unknown): unknown => {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value
    if (typeof value === 'function') return wrapFunction(value as (...args: unknown[]) => unknown, undefined)
    if (value instanceof Promise) return value
    const tag = Object.prototype.toString.call(value)
    if (tag !== '[object Object]' && tag !== '[object Array]') return value
    const existing = seen.get(value)
    if (existing !== undefined) return existing
    const proxy = new Proxy(value as object, {
      get(target, property) {
        if (property === 'then') return undefined
        const found = Reflect.get(target, property, target)
        if (typeof found === 'function') {
          return wrapFunction(found as (...args: unknown[]) => unknown, target)
        }
        return wrap(found)
      },
    })
    seen.set(value, proxy)
    return proxy
  }
  return wrap(client) as T
}
