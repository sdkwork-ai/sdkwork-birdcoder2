/**
 * Classification of SDKWork Knowledge Base failures for composer surfaces.
 *
 * The SDKWork application throws its own coded errors and the generated client
 * wraps HTTP problem details. Composer rows and the remote file picker share
 * this structural reader so both report the same localized reason instead of
 * exposing raw SDK diagnostics.
 */

/** Localized failure category a composer surface can render. */
export type KnowledgeFailureKind =
  | 'signedOut'
  | 'unauthorized'
  | 'forbidden'
  | 'offline'
  | 'serviceUnavailable'

/** One error's classification fields, read structurally from the SDKWork error shapes. */
interface CatalogFailureSignal {
  readonly code?: string
  readonly status?: number
}

/**
 * Find the knowledge-base failure code or HTTP status inside an error and its
 * wrappers. KnowledgebaseAppError exposes `code` and `httpStatus` directly;
 * generated-SDK problem details can sit under `problem`, `body`, `data`,
 * `error`, or `response.data` with a numeric `status`.
 * @param error - the value a catalog read rejected with.
 * @returns the first code/status pair found, or an empty object.
 */
function catalogFailureSignal(error: unknown): CatalogFailureSignal {
  const pending: unknown[] = [error]
  const seen = new Set<unknown>()
  while (pending.length > 0 && seen.size < 8) {
    const value = pending.shift()
    if (typeof value !== 'object' || value === null || seen.has(value)) continue
    seen.add(value)
    const record = value as Record<string, unknown>
    const rawCode = record.code
    const code = typeof rawCode === 'string' ? rawCode : typeof rawCode === 'number' ? String(rawCode) : undefined
    const rawStatus = record.httpStatus ?? record.status
    const status = typeof rawStatus === 'number'
      ? rawStatus
      : typeof rawStatus === 'string' && /^\d{3}$/u.test(rawStatus) ? Number(rawStatus) : undefined
    if (code !== undefined || status !== undefined) {
      return {
        ...(code === undefined ? {} : { code }),
        ...(status === undefined ? {} : { status }),
      }
    }
    for (const key of ['cause', 'problem', 'body', 'data', 'error', 'response']) {
      const nested = record[key]
      if (typeof nested === 'object' && nested !== null) pending.push(nested)
    }
  }
  return {}
}

/**
 * Classify a thrown SDKWork Knowledge Base failure into the categories composer
 * copy knows how to explain.
 * @param error - the failure thrown by a knowledge catalog read or write.
 * @returns the failure category, or undefined for an unclassified failure.
 */
export function classifyKnowledgeFailure(error: unknown): KnowledgeFailureKind | undefined {
  const { code, status } = catalogFailureSignal(error)
  if (code === 'runtime.tenantMissing') return 'signedOut'
  if (code === 'http.unauthorized' || status === 401) return 'unauthorized'
  if (code === 'http.forbidden' || status === 403) return 'forbidden'
  if (code === 'network.offline') return 'offline'
  if (code?.startsWith('api.unavailable') === true || (status !== undefined && status >= 500)) {
    return 'serviceUnavailable'
  }
  return undefined
}
