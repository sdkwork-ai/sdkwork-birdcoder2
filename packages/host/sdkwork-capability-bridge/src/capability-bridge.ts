import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Agent } from '@deepseek-ai/dsh-agent'

import {
  SDKWORK_CAPABILITY_PROTOCOL_VERSION,
  SDKWORK_CAPABILITY_STATUSES,
  type SdkworkCapabilityError,
  type SdkworkCapabilityRequest,
  type SdkworkCapabilityResponse,
  type SdkworkCapabilityStatus,
} from './capability-types.ts'

const INVOKE_PATH = '/v1/invoke'
const MAX_BODY_BYTES = 2 * 1024 * 1024
const DEFAULT_TOKEN_TTL_MS = 60 * 60 * 1000
const MAX_GRANTS = 4096
const TOKEN_PATTERN = /^[a-f0-9]{64}$/u
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u

interface Grant {
  readonly agent: Agent
  readonly expiresAt: number
}

export interface CapabilityBridgeHost {
  /** URL of the loopback invoke endpoint once listening. */
  url(): string | undefined
  /** Issue one execution token for an agent, or undefined before listening. */
  issue(agent: Agent): { url: string; token: string } | undefined
  /** Close the listener and forget all grants. */
  close(): void
}

export interface CapabilityBridgeHostOptions {
  readonly dispatch: (request: SdkworkCapabilityRequest, agent: Agent) => Promise<SdkworkCapabilityResponse>
  readonly now?: () => number
  readonly tokenTtlMs?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isStatus(value: unknown): value is SdkworkCapabilityStatus {
  return typeof value === 'string' && (SDKWORK_CAPABILITY_STATUSES as readonly string[]).includes(value)
}

function isError(value: unknown): value is SdkworkCapabilityError {
  return isRecord(value)
    && typeof value.code === 'string'
    && typeof value.message === 'string'
    && typeof value.retryable === 'boolean'
    && (value.traceId === undefined || typeof value.traceId === 'string')
    && (value.details === undefined || isRecord(value.details))
}

function isResponseFor(value: unknown, requestId: string): value is SdkworkCapabilityResponse {
  if (!isRecord(value) || value.protocolVersion !== SDKWORK_CAPABILITY_PROTOCOL_VERSION) return false
  if (value.requestId !== requestId || !isStatus(value.status)) return false
  if (value.status === 'ok') return Object.hasOwn(value, 'result') && !Object.hasOwn(value, 'error')
  return !Object.hasOwn(value, 'result') && isError(value.error)
}

function candidateRequestId(value: unknown): string | null {
  if (!isRecord(value) || typeof value.requestId !== 'string') return null
  return REQUEST_ID_PATTERN.test(value.requestId) ? value.requestId : null
}

function validateRequest(
  value: unknown,
): { request: SdkworkCapabilityRequest }
  | { requestId: string | null; code: string; message: string; field?: string } {
  const requestId = candidateRequestId(value)
  if (!isRecord(value)) {
    return { requestId, code: 'protocol.invalid_input', message: 'The bridge request must be one JSON object.' }
  }
  const allowed = new Set(['protocolVersion', 'requestId', 'target', 'input', 'idempotencyKey'])
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return { requestId, code: 'protocol.unknown_field', message: `Unknown request field: ${key}`, field: key }
  }
  if (value.protocolVersion !== SDKWORK_CAPABILITY_PROTOCOL_VERSION) {
    return { requestId, code: 'protocol.unsupported_version', message: 'Only capability protocol version 1.0 is supported.', field: 'protocolVersion' }
  }
  if (requestId === null || value.requestId !== requestId) {
    return { requestId, code: 'protocol.invalid_request_id', message: 'requestId must be 1 to 128 opaque URL-safe characters.', field: 'requestId' }
  }
  if (!isRecord(value.target)) {
    return { requestId, code: 'protocol.invalid_target', message: 'target must be an object.', field: 'target' }
  }
  const targetKeys = Object.keys(value.target)
  if (targetKeys.some(key => !['sdk', 'surface', 'operationId'].includes(key))) {
    return { requestId, code: 'protocol.invalid_target', message: 'target contains an unknown field.', field: 'target' }
  }
  const { sdk, surface, operationId } = value.target
  if (typeof sdk !== 'string' || sdk.trim() === '' || surface !== 'app' || typeof operationId !== 'string' || operationId.trim() === '') {
    return { requestId, code: 'protocol.invalid_target', message: 'target requires an SDK package name, surface "app", and an operationId.', field: 'target' }
  }
  if (!isRecord(value.input)) {
    return { requestId, code: 'protocol.invalid_input', message: 'input must be an object.', field: 'input' }
  }
  const inputKeys = Object.keys(value.input)
  if (inputKeys.some(key => !['path', 'query', 'body'].includes(key))) {
    return { requestId, code: 'protocol.invalid_input', message: 'input allows only path, query, and body buckets.', field: 'input' }
  }
  for (const key of inputKeys) {
    if (!isRecord(value.input[key])) {
      return { requestId, code: 'protocol.invalid_input', message: `input.${key} must be an object.`, field: `input.${key}` }
    }
  }
  if (value.idempotencyKey !== undefined && (typeof value.idempotencyKey !== 'string' || value.idempotencyKey.trim() === '' || value.idempotencyKey.length > 256)) {
    return { requestId, code: 'protocol.invalid_idempotency_key', message: 'idempotencyKey must be a non-empty string of at most 256 characters.', field: 'idempotencyKey' }
  }
  return {
    request: {
      protocolVersion: '1.0',
      requestId,
      target: { sdk, surface: 'app', operationId },
      input: value.input as SdkworkCapabilityRequest['input'],
      ...(value.idempotencyKey === undefined ? {} : { idempotencyKey: value.idempotencyKey }),
    },
  }
}

function errorResponse(
  requestId: string | null,
  status: Exclude<SdkworkCapabilityStatus, 'ok'>,
  code: string,
  message: string,
  retryable = false,
  details?: Readonly<Record<string, unknown>>,
): SdkworkCapabilityResponse {
  return {
    protocolVersion: '1.0',
    requestId,
    status,
    error: { code, message, retryable, ...(details === undefined ? {} : { details }) },
  }
}

function writeJson(res: ServerResponse, statusCode: number, response: SdkworkCapabilityResponse): void {
  if (res.writableEnded) return
  const body = JSON.stringify(response)
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(body)
}

/**
 * Create the loopback HTTP listener. It never listens on an external
 * interface and accepts only POST /v1/invoke with a live execution token.
 * @param options - dispatch callback and clock for tests.
 * @returns a lifecycle handle with URL, token issuance, and close.
 */
export function createCapabilityBridgeHost(options: CapabilityBridgeHostOptions): CapabilityBridgeHost {
  const now = options.now ?? Date.now
  const tokenTtlMs = options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS
  const grants = new Map<string, Grant>()
  let endpoint: string | undefined

  const prune = (): void => {
    const timestamp = now()
    for (const [token, grant] of grants) {
      if (grant.expiresAt <= timestamp) grants.delete(token)
    }
    while (grants.size >= MAX_GRANTS) {
      const oldest = grants.keys().next().value
      if (oldest === undefined) break
      grants.delete(oldest)
    }
  }

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST' || req.url !== INVOKE_PATH) {
      writeJson(res, 404, errorResponse(null, 'invalid-input', 'capability.not_found', 'Only POST /v1/invoke is available.'))
      return
    }
    const token = req.headers['x-dsh-capability-token']
    const grant = typeof token === 'string' && TOKEN_PATTERN.test(token) ? grants.get(token) : undefined
    if (grant === undefined || grant.expiresAt <= now()) {
      writeJson(res, 401, errorResponse(null, 'unavailable', 'capability.bridge_unauthorized', 'The host capability token is missing or expired.'))
      return
    }

    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > MAX_BODY_BYTES) {
        writeJson(res, 413, errorResponse(null, 'invalid-input', 'capability.request_too_large', 'The capability request exceeds the host size limit.'))
        return
      }
      chunks.push(bytes)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      writeJson(res, 400, errorResponse(null, 'invalid-input', 'protocol.invalid_json', 'The capability request must be one JSON object.'))
      return
    }
    const validation = validateRequest(parsed)
    if (!('request' in validation)) {
      writeJson(res, 400, errorResponse(validation.requestId, 'invalid-input', validation.code, validation.message, false, validation.field === undefined ? undefined : { field: validation.field }))
      return
    }

    const request = validation.request
    let response: SdkworkCapabilityResponse
    try {
      response = await options.dispatch(request, grant.agent)
    } catch {
      response = errorResponse(request.requestId, 'failed', 'capability.dispatch_failed', 'The host could not dispatch the capability call.')
    }
    if (!isResponseFor(response, request.requestId)) {
      response = errorResponse(request.requestId, 'unavailable', 'capability.invalid_response', 'The capability handler returned an invalid response.')
    }
    writeJson(res, 200, response)
  }

  const server: Server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.writableEnded) {
        res.statusCode = 500
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify(errorResponse(null, 'failed', 'capability.internal_error', 'The host capability bridge failed.')))
      }
    })
  })

  server.listen(0, '127.0.0.1', () => {
    const address = server.address()
    if (address !== null && typeof address !== 'string') {
      endpoint = `http://127.0.0.1:${String(address.port)}${INVOKE_PATH}`
    }
  })

  return {
    url: () => endpoint,
    issue(agent) {
      if (endpoint === undefined) return undefined
      prune()
      const token = randomBytes(32).toString('hex')
      grants.set(token, { agent, expiresAt: now() + tokenTtlMs })
      return { url: endpoint, token }
    },
    close() {
      endpoint = undefined
      grants.clear()
      server.close()
    },
  }
}
