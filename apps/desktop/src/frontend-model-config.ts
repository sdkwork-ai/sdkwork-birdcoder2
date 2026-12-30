/**
 * Host-readable projection of the operator's front-end model configuration.
 *
 * The Host's relay catalog is a projection of the operator-authored surface
 * document (which models the `llm` surface exposes). Reading that document from
 * the app API needs the IAM session's `Auth-Token` + `Access-Token`, which the
 * desktop shell holds but a Host child process deliberately cannot read (the
 * durable session is encrypted with the OS secret store, and the plaintext
 * relay projection carries only the inference token).
 *
 * This module closes that gap without widening the Host's credential surface:
 * the shell, which already has both tokens, fetches the document and writes it
 * to `<DSH_HOME>/iam/frontend-model-config.json` with owner-only permissions and
 * an atomic rename. The Host's `birdcoder-account` loader reads that file, so
 * the operator's enable/disable takes effect without any token leaving the
 * shell. A failed fetch leaves the previous document in place.
 *
 * @module @sdkwork-birdcoder2-desktop/frontend-model-config
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import {
  isOrganizationSessionIdentity,
  readIamSessionIdentity,
  type IamSessionRecord,
} from './iam-session-protocol.ts'

/** File name of the Host-readable front-end model configuration projection. */
export const IAM_FRONTEND_MODEL_CONFIG_FILENAME = 'frontend-model-config.json'

/** File name of the Host-readable model-provider configuration projection. */
export const IAM_MODEL_PROVIDER_CONFIG_FILENAME = 'model-provider-config.json'

/** Schema version the projection accepts from the app API. */
export const IAM_FRONTEND_MODEL_CONFIG_VERSION = 1

/** Default app-api path of the front-end model configuration. */
export const DEFAULT_FRONTEND_MODEL_CONFIG_URL = 'https://api.birdcoder.com/app/v3/api/ai/frontend_config'

/** Default app-api path of the model-provider configuration. */
export const DEFAULT_MODEL_PROVIDER_CONFIG_URL = 'https://api.birdcoder.com/app/v3/api/ai/model_provider_config'

/** Modality surface the Host projects for the local model-provider routes. */
export const MODEL_PROVIDER_CONFIG_MODALITY = 'text'

/** Size bound for the projected document. */
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024

/** Absolute path of the projection beside the durable session. */
export function iamFrontendModelConfigPath(sessionPath: string): string {
  return join(dirname(sessionPath), IAM_FRONTEND_MODEL_CONFIG_FILENAME)
}

/** Absolute path of the model-provider projection beside the durable session. */
export function iamModelProviderConfigPath(sessionPath: string): string {
  return join(dirname(sessionPath), IAM_MODEL_PROVIDER_CONFIG_FILENAME)
}

/** Options for one projection refresh. */
export interface FrontendModelConfigProjectionOptions {
  /** Absolute app-api URL; empty disables the projection. */
  endpoint: string
  /** Per-request timeout. */
  timeoutMs?: number
  /** HTTP implementation, for tests. */
  fetch?: typeof fetch
  /** Clock, for tests. */
  now?: () => Date
  /** File writer, for tests. */
  writeFile?: (path: string, body: string) => void
  /**
   * Whether this attempt still belongs to the current login generation. A
   * false result skips the write so a superseded fetch cannot overwrite a
   * newer login's projection or resurrect one after sign-out.
   */
  shouldWrite?: () => boolean
}

/** Whether one value is an acceptable front-end configuration document. */
function isFrontendModelConfigDocument(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const channels = (value as Record<string, unknown>).channels
  return Array.isArray(channels)
}

/** Whether one value is an acceptable model-provider configuration document. */
function isModelProviderConfigDocument(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const providers = (value as Record<string, unknown>).providers
  return Array.isArray(providers)
}

/**
 * Resolve the organization scope of an IAM session. Only an ORGANIZATION
 * login with a non-zero organization id carries a scope; a tenant login or a
 * session without an organization returns `undefined`.
 * @param session - complete IAM session record.
 * @returns the organization id, or `undefined` when not an organization login.
 */
export function organizationScopeOfIamSession(session: IamSessionRecord): string | undefined {
  const identity = readIamSessionIdentity(session)
  return isOrganizationSessionIdentity(identity) ? identity.organizationId : undefined
}

function modelProviderScopeOfIamSession(session: IamSessionRecord): Record<string, string> | undefined {
  const identity = readIamSessionIdentity(session)
  if (!isOrganizationSessionIdentity(identity)) return undefined
  return {
    loginScope: identity.loginScope,
    tenantId: identity.tenantId,
    organizationId: identity.organizationId,
    userId: identity.userId,
    sessionId: identity.sessionId,
  }
}

function sameProjectedScope(left: unknown, right: Readonly<Record<string, string>>): boolean {
  if (left === null || typeof left !== 'object' || Array.isArray(left)) return false
  const record = left as Record<string, unknown>
  return record.loginScope === right.loginScope
    && record.tenantId === right.tenantId
    && record.organizationId === right.organizationId
    && record.userId === right.userId
    && record.sessionId === right.sessionId
}

/** Unwrap the app-api success envelope while accepting a bare document. */
function endpointWithModality(endpoint: string, modality: string): string {
  try {
    const url = new URL(endpoint)
    url.searchParams.set('modality', modality)
    return url.toString()
  } catch {
    return endpoint
  }
}

function appApiDocument(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
  const record = value as Record<string, unknown>
  if ('code' in record && 'data' in record && record.data !== null && typeof record.data === 'object') {
    return record.data
  }
  return value
}

/**
 * Write one private file atomically with owner-only permissions.
 * @param path - absolute destination path.
 * @param body - complete file content.
 */
function writePrivateFile(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(temporary, body, { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(temporary, 0o600)
  } catch {
    // Windows has no POSIX mode bits; the user profile ACL applies.
  }
  renameSync(temporary, path)
}

/**
 * Fetch the front-end model configuration with the signed-in session and
 * project it for the Host.
 *
 * Best-effort by construction: a renderer-driven sign-in can race an offline
 * gateway, and the previous projection keeps the last known surface. The
 * returned promise resolves `true` when a document was written.
 * @param sessionPath - durable session file path the projection sits beside.
 * @param session - complete IAM session carrying both tokens.
 * @param options - endpoint, clock, timeouts, and injectable I/O.
 * @returns whether a projection was written.
 */
export async function writeFrontendModelConfigProjection(
  sessionPath: string,
  session: IamSessionRecord,
  options: FrontendModelConfigProjectionOptions,
): Promise<boolean> {
  return writeModelConfigProjection(
    sessionPath,
    session,
    options,
    isFrontendModelConfigDocument,
    iamFrontendModelConfigPath,
    {},
  )
}

/**
 * Fetch the model-provider configuration with the signed-in session and
 * project it for the Host.
 *
 * Best-effort by construction: a failed fetch leaves the previous projection
 * in place. The returned promise resolves `true` when a document was written.
 * @param sessionPath - durable session file path the projection sits beside.
 * @param session - complete IAM session carrying both tokens.
 * @param options - endpoint, clock, timeouts, and injectable I/O.
 * @returns whether a projection was written.
 */
export async function writeModelProviderConfigProjection(
  sessionPath: string,
  session: IamSessionRecord,
  options: FrontendModelConfigProjectionOptions,
): Promise<boolean> {
  if (options.shouldWrite !== undefined && !options.shouldWrite()) return false
  const scope = modelProviderScopeOfIamSession(session)
  if (scope === undefined) return false
  const target = iamModelProviderConfigPath(sessionPath)
  try {
    const existing: unknown = JSON.parse(readFileSync(target, 'utf8'))
    const existingScope = existing !== null && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as Record<string, unknown>).scope
      : undefined
    if (!sameProjectedScope(existingScope, scope)) rmSync(target, { force: true })
  } catch {
    // No readable previous projection to replace.
  }
  return writeModelConfigProjection(
    sessionPath,
    session,
    {
      ...options,
      endpoint: endpointWithModality(options.endpoint, MODEL_PROVIDER_CONFIG_MODALITY),
    },
    isModelProviderConfigDocument,
    iamModelProviderConfigPath,
    { scope, modality: MODEL_PROVIDER_CONFIG_MODALITY },
  )
}

async function writeModelConfigProjection(
  sessionPath: string,
  session: IamSessionRecord,
  options: FrontendModelConfigProjectionOptions,
  acceptsDocument: (value: unknown) => boolean,
  pathFor: (sessionPath: string) => string,
  scopeFields: Readonly<Record<string, unknown>>,
): Promise<boolean> {
  if (options.endpoint === '') return false
  if (options.shouldWrite !== undefined && !options.shouldWrite()) return false
  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? 10_000
  const timer = setTimeout(() =>{  controller.abort() }, timeoutMs)
  timer.unref()
  try {
    const response = await (options.fetch ?? fetch)(options.endpoint, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${session.authToken}`,
        'access-token': session.accessToken,
      },
      signal: controller.signal,
    })
    if (!response.ok) return false
    const declared = Number(response.headers.get('content-length') ?? Number.NaN)
    if (Number.isFinite(declared) && declared > MAX_DOCUMENT_BYTES) return false
    const body = await response.text()
    if (body.length > MAX_DOCUMENT_BYTES) return false
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      return false
    }
    const document = appApiDocument(parsed)
    if (!acceptsDocument(document)) return false
    if (options.shouldWrite !== undefined && !options.shouldWrite()) return false
    const projected = {
      version: IAM_FRONTEND_MODEL_CONFIG_VERSION,
      savedAt: (options.now ?? (() => new Date()))().toISOString(),
      source: options.endpoint,
      ...scopeFields,
      document,
    }
    const write = options.writeFile ?? writePrivateFile
    write(pathFor(sessionPath), `${JSON.stringify(projected, null, 2)}\n`)
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
