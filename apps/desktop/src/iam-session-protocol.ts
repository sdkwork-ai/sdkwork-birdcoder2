/**
 * Wire contract of the durable IAM session bridge.
 *
 * Kept free of Node built-ins because the Electron preload half imports it:
 * the file I/O lives in `iam-session.ts`, which only the main process loads.
 */

/** IPC channels of the renderer-facing session bridge. */
export const IAM_SESSION_BRIDGE = {
  read: 'sdkwork:iamSession:read',
  save: 'sdkwork:iamSession:save',
  clear: 'sdkwork:iamSession:clear',
} as const

/** Schema version of the persisted record. */
export const IAM_SESSION_VERSION = 1

/** One complete dual-token IAM session as the renderer committed it. */
export interface IamSessionRecord {
  readonly version: number
  readonly authToken: string
  readonly accessToken: string
  readonly refreshToken?: string
  readonly sessionId?: string
  readonly expiresAt?: number | string
  readonly user?: unknown
  readonly context?: unknown
  /** ISO-8601 time this record was written. */
  readonly savedAt: string
}

/** Normalized login identity of one durable IAM session. */
export interface IamSessionIdentity {
  readonly loginScope: 'TENANT' | 'ORGANIZATION' | 'UNKNOWN'
  readonly tenantId: string
  readonly organizationId: string
  readonly userId: string
  readonly sessionId: string
}

function identityRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function identityText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

/**
 * Read the login scope, tenant, organization, user, and session id from a
 * durable IAM session. A missing scope is inferred from a non-zero
 * organization id; any contradictory or unreadable identity stays `UNKNOWN`.
 * @param session - complete IAM session record.
 * @returns the normalized login identity.
 */
export function readIamSessionIdentity(session: IamSessionRecord): IamSessionIdentity {
  const context = identityRecord(session.context)
  const user = identityRecord(session.user)
  const rawScope = identityText(context?.loginScope ?? context?.login_scope).toUpperCase()
  const organizationId = identityText(context?.organizationId ?? context?.organization_id)
  const tenantId = identityText(context?.tenantId ?? context?.tenant_id)
  const userId = identityText(context?.userId ?? context?.user_id)
    || identityText(user?.id ?? user?.userId)
  const sessionId = identityText(session.sessionId)
    || identityText(context?.sessionId ?? context?.session_id)
  let loginScope: IamSessionIdentity['loginScope']
  if (rawScope === 'TENANT' || rawScope === 'ORGANIZATION') loginScope = rawScope
  else if (rawScope === '') loginScope = organizationId !== '' && organizationId !== '0' ? 'ORGANIZATION' : 'UNKNOWN'
  else loginScope = 'UNKNOWN'
  return { loginScope, tenantId, organizationId, userId, sessionId }
}

/**
 * Whether an identity is a concrete organization login that can read the
 * organization's model-provider configuration.
 * @param identity - normalized session identity.
 * @returns true only for a concrete `ORGANIZATION` scope.
 */
export function isOrganizationSessionIdentity(identity: IamSessionIdentity): boolean {
  return identity.loginScope === 'ORGANIZATION'
    && identity.organizationId !== ''
    && identity.organizationId !== '0'
}
