/**
 * Client half of the SDKWork Skill capability bridge.
 *
 * Skills never receive user credentials. The host forwards a protocol request
 * scoped to the calling Agent; this handler rejects anonymous callers, then
 * dispatches the operation through the existing signed-in Generations SDK
 * client and converts SDK failures into the protocol's typed outcomes.
 */
import type {
  SdkworkCapabilityRequest,
  SdkworkCapabilityResponse,
  SdkworkCapabilityStatus,
} from '@deepseek-ai/dsh-sdkwork-capability-bridge/types'
import type {
  CreateGenerationCommandRequest,
  SdkworkGenerationsAppClient,
} from '@sdkwork/agents-pc-core/sdk/generationsAppSdkClient'
import type {
  ApiRequestOptions,
  GenerationActionRequest,
  GenerationPricingEstimateRequest,
  GenerationsListParams,
  SaveGenerationResultToAssetsRequest,
} from '@sdkwork/generations-app-sdk'

const SDK = '@sdkwork/generations-app-sdk'
const CREATION_OPERATIONS = new Set([
  'generations.images.textToImage',
  'generations.images.imageEdit',
  'generations.videos.textToVideo',
  'generations.videos.imageToVideo',
  'generations.videos.videoExtend',
  'generations.videos.avatar',
  'generations.videos.motionMimicry',
  'generations.music.textToMusic',
  'generations.music.lyricsToMusic',
  'generations.soundEffects.create',
  'generations.voice.speech',
  'generations.voice.transcription',
  'generations.voice.translation',
])
const MUTATION_OPERATIONS = new Set([
  'generations.cancel',
  'generations.retry',
  'generations.favorite',
  'generations.results.saveToAssets',
])
const READ_OPERATIONS = new Set([
  'generations.list',
  'generations.retrieve',
  'generations.results.list',
  'generations.timeline.list',
  'generations.pricing.estimate',
])

export interface GenerationCapabilityDeps {
  /** Whether the application has a verified user session, never a static app token. */
  isSignedIn(): boolean
  /** Return the SDK client bound to the shared application session and token manager. */
  getClient(): SdkworkGenerationsAppClient
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function failure(
  request: SdkworkCapabilityRequest,
  status: Exclude<SdkworkCapabilityStatus, 'ok'>,
  code: string,
  message: string,
  retryable = false,
  extra: { traceId?: string; details?: Readonly<Record<string, unknown>> } = {},
): SdkworkCapabilityResponse {
  return {
    protocolVersion: '1.0',
    requestId: request.requestId,
    status,
    error: {
      code,
      message,
      retryable,
      ...(extra.traceId === undefined ? {} : { traceId: extra.traceId }),
      ...(extra.details === undefined ? {} : { details: extra.details }),
    },
  }
}

function invalid(request: SdkworkCapabilityRequest, message: string, field?: string): SdkworkCapabilityResponse {
  return failure(request, 'invalid-input', 'generation.invalid_input', message, false, {
    ...(field === undefined ? {} : { details: { field } }),
  })
}

function requireText(map: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = map[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function requireBody(request: SdkworkCapabilityRequest): CreateGenerationCommandRequest | undefined {
  const body = request.input.body
  return isRecord(body) ? body as CreateGenerationCommandRequest : undefined
}

function idempotencyKey(request: SdkworkCapabilityRequest): string | undefined {
  return typeof request.idempotencyKey === 'string' && request.idempotencyKey.trim() !== ''
    ? request.idempotencyKey.trim()
    : undefined
}

function lookup(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

function errorTraceId(error: unknown): string | undefined {
  const value = isRecord(error) ? error : undefined
  const trace = value?.traceId ?? lookup(value?.problem, 'traceId')
  return typeof trace === 'string' && trace.trim() !== '' ? trace.trim() : undefined
}

function errorPlatformCode(error: unknown): string | undefined {
  const value = isRecord(error) ? error : undefined
  const code = lookup(value?.problem, 'code') ?? value?.code
  return typeof code === 'string' && code.trim() !== '' ? code.trim() : undefined
}

/**
 * Convert generated SDK failures into the capability protocol's semantic
 * statuses. The SDK interceptor chain owns token refresh; a 401 that still
 * reaches here is a sign-in requirement, never a hint to retry with another
 * credential.
 * @param error - exception thrown by the generated SDK.
 * @returns a protocol response fragment without the request id.
 */
export function mapGenerationError(error: unknown): {
  status: Exclude<SdkworkCapabilityStatus, 'ok'>
  code: string
  message: string
  retryable: boolean
  traceId?: string
  details?: Readonly<Record<string, unknown>>
} {
  const value = isRecord(error) ? error : undefined
  const problem = isRecord(value?.problem) ? value.problem : undefined
  const numericStatus = typeof problem?.status === 'number'
    ? problem.status
    : typeof value?.httpStatus === 'number' ? value.httpStatus : undefined
  const platformCode = errorPlatformCode(error)
  const normalizedCode = (platformCode ?? '').toLowerCase()
  const traceId = errorTraceId(error)
  const details = {
    ...(numericStatus === undefined ? {} : { httpStatus: numericStatus }),
    ...(platformCode === undefined ? {} : { platformCode }),
  }
  const extra = {
    ...(traceId === undefined ? {} : { traceId }),
    ...(Object.keys(details).length === 0 ? {} : { details }),
  }
  const code = platformCode ?? 'generation.request_failed'

  if (numericStatus === 401 || normalizedCode === 'unauthorized' || normalizedCode === 'token_expired' || normalizedCode === 'token_invalid') {
    return {
      status: 'auth-required',
      code: platformCode ?? 'iam.login_required',
      message: 'Sign in to the application to use this generation capability.',
      retryable: false,
      ...extra,
    }
  }
  if (numericStatus === 403) {
    return {
      status: 'permission-denied',
      code,
      message: 'The current account is not allowed to perform this generation operation.',
      retryable: false,
      ...extra,
    }
  }
  if (numericStatus === 402 || normalizedCode.includes('balance') || normalizedCode.includes('insufficient_credit')) {
    return {
      status: 'insufficient-balance',
      code,
      message: 'The current account has insufficient balance for this generation.',
      retryable: false,
      ...extra,
    }
  }
  if (normalizedCode.includes('quota')) {
    return {
      status: 'quota-exceeded',
      code,
      message: 'The current generation quota is exhausted.',
      retryable: false,
      ...extra,
    }
  }
  if (numericStatus === 400 || numericStatus === 422) {
    return {
      status: 'invalid-input',
      code,
      message: 'The generation request was rejected as invalid.',
      retryable: false,
      ...extra,
    }
  }
  if (numericStatus === 404) {
    return {
      status: 'not-found',
      code,
      message: 'The requested generation was not found in the current scope.',
      retryable: false,
      ...extra,
    }
  }
  if (numericStatus === 409) {
    return {
      status: 'conflict',
      code,
      message: 'The generation is in a conflicting state; refresh it before trying again.',
      retryable: false,
      ...extra,
    }
  }
  if (numericStatus === 429) {
    return {
      status: 'rate-limited',
      code,
      message: 'The generation service is temporarily rate-limited.',
      retryable: true,
      ...extra,
    }
  }
  if (normalizedCode === 'network_error' || normalizedCode === 'timeout'
    || numericStatus === 408 || numericStatus === 502 || numericStatus === 503 || numericStatus === 504
    || (numericStatus !== undefined && numericStatus >= 500)) {
    return {
      status: 'unavailable',
      code,
      message: 'The generation service is temporarily unavailable.',
      retryable: true,
      ...extra,
    }
  }
  return {
    status: 'failed',
    code,
    message: 'The generation operation failed.',
    retryable: false,
    ...extra,
  }
}

async function dispatch(
  request: SdkworkCapabilityRequest,
  client: SdkworkGenerationsAppClient,
): Promise<unknown> {
  const { operationId } = request.target
  const path = request.input.path ?? {}
  const query = request.input.query ?? {}
  const body = request.input.body
  const key = idempotencyKey(request) ?? ''
  const pageQuery = () => {
    const cursor = requireText(query, 'cursor')
    const pageSize = typeof query.pageSize === 'number' && Number.isInteger(query.pageSize) && query.pageSize > 0
      ? query.pageSize
      : undefined
    return {
      ...(cursor === undefined ? {} : { cursor }),
      ...(pageSize === undefined ? {} : { pageSize }),
    }
  }
  const create = (
    call: (body: CreateGenerationCommandRequest, params: { idempotencyKey: string }, options: ApiRequestOptions) => Promise<unknown>,
  ): Promise<unknown> | undefined => {
    const value = requireBody(request)
    if (value === undefined) return undefined
    return call(value, { idempotencyKey: key }, { retry: { maxRetries: 0 }, timeout: 120_000 })
  }

  switch (operationId) {
    case 'generations.images.textToImage':
      return create((body, params, options) => client.generations.images.textToImage(body, params, options))
    case 'generations.images.imageEdit':
      return create((body, params, options) => client.generations.images.imageEdit(body, params, options))
    case 'generations.videos.textToVideo':
      return create((body, params, options) => client.generations.videos.textToVideo(body, params, options))
    case 'generations.videos.imageToVideo':
      return create((body, params, options) => client.generations.videos.imageToVideo(body, params, options))
    case 'generations.videos.videoExtend':
      return create((body, params, options) => client.generations.videos.videoExtend(body, params, options))
    case 'generations.videos.avatar':
      return create((body, params, options) => client.generations.videos.avatar(body, params, options))
    case 'generations.videos.motionMimicry':
      return create((body, params, options) => client.generations.videos.motionMimicry(body, params, options))
    case 'generations.music.textToMusic':
      return create((body, params, options) => client.generations.music.textToMusic(body, params, options))
    case 'generations.music.lyricsToMusic':
      return create((body, params, options) => client.generations.music.lyricsToMusic(body, params, options))
    case 'generations.soundEffects.create':
      return create((body, params, options) => client.generations.soundEffects.create(body, params, options))
    case 'generations.voice.speech':
      return create((body, params, options) => client.generations.voice.speech(body, params, options))
    case 'generations.voice.transcription':
      return create((body, params, options) => client.generations.voice.transcription(body, params, options))
    case 'generations.voice.translation':
      return create((body, params, options) => client.generations.voice.translation(body, params, options))
    case 'generations.list': {
      const filters: Record<string, unknown> = { ...pageQuery() }
      for (const field of ['status', 'modality', 'operationType', 'q', 'conversationId']) {
        const value = requireText(query, field)
        if (value !== undefined) filters[field] = value
      }
      return client.generations.list(filters as GenerationsListParams)
    }
    case 'generations.timeline.list': {
      const generationId = requireText(path, 'generationId')
      if (generationId === undefined) return undefined
      return client.generations.timeline.list(generationId, pageQuery())
    }
    case 'generations.cancel': {
      const generationId = requireText(path, 'generationId')
      if (generationId === undefined) return undefined
      return client.generations.cancel(generationId, { idempotencyKey: key }, isRecord(body) ? body as GenerationActionRequest : undefined)
    }
    case 'generations.retry': {
      const generationId = requireText(path, 'generationId')
      if (generationId === undefined) return undefined
      return client.generations.retry(generationId, { idempotencyKey: key }, isRecord(body) ? body as GenerationActionRequest : undefined)
    }
    case 'generations.favorite': {
      const generationId = requireText(path, 'generationId')
      if (generationId === undefined || !isRecord(body) || typeof body.favorite !== 'boolean') return undefined
      return client.generations.favorite(generationId, { favorite: body.favorite }, { idempotencyKey: key })
    }
    case 'generations.results.saveToAssets': {
      const generationId = requireText(path, 'generationId')
      const resultId = requireText(path, 'resultId')
      if (generationId === undefined || resultId === undefined || !isRecord(body)) return undefined
      return client.generations.results.saveToAssets(
        generationId,
        resultId,
        body as SaveGenerationResultToAssetsRequest,
        { idempotencyKey: key },
      )
    }
    case 'generations.pricing.estimate': {
      if (!isRecord(body)) return undefined
      return client.generations.pricing.estimate(body as unknown as GenerationPricingEstimateRequest)
    }
    case 'generations.retrieve': {
      const generationId = requireText(path, 'generationId')
      if (generationId === undefined) return undefined
      return client.generations.retrieve(generationId)
    }
    case 'generations.results.list': {
      const generationId = requireText(path, 'generationId')
      if (generationId === undefined) return undefined
      return client.generations.results.list(generationId, pageQuery())
    }
    default:
      return undefined
  }
}

/**
 * Run one capability request for the connected client.
 * @param request - validated protocol request from the host bridge.
 * @param deps - application session and generated SDK client providers.
 * @returns protocol response with either the client result or a typed failure.
 */
export async function runGenerationCapability(
  request: SdkworkCapabilityRequest,
  deps: GenerationCapabilityDeps,
): Promise<SdkworkCapabilityResponse> {
  if (request.target.sdk !== SDK || request.target.surface !== 'app') {
    return invalid(request, 'The capability target is not an SDKWork Generations app operation.', 'target')
  }
  if (
    !CREATION_OPERATIONS.has(request.target.operationId)
    && !MUTATION_OPERATIONS.has(request.target.operationId)
    && !READ_OPERATIONS.has(request.target.operationId)
  ) {
    return invalid(request, 'This generation capability is not registered for Skill execution.', 'target.operationId')
  }
  if (!deps.isSignedIn()) {
    return failure(request, 'auth-required', 'iam.login_required', 'Sign in to the application to use this generation capability.')
  }

  const operationId = request.target.operationId
  if (CREATION_OPERATIONS.has(operationId) || MUTATION_OPERATIONS.has(operationId)) {
    if (idempotencyKey(request) === undefined) return invalid(request, 'A non-empty idempotency key is required for a generation mutation.', 'idempotencyKey')
  }
  if (CREATION_OPERATIONS.has(operationId)) {
    if (requireBody(request) === undefined) return invalid(request, 'A generation body is required.', 'input.body')
  }
  if (MUTATION_OPERATIONS.has(operationId)) {
    if (requireText(request.input.path ?? {}, 'generationId') === undefined) return invalid(request, 'generationId is required for this generation action.', 'input.path.generationId')
    if (operationId === 'generations.favorite' && typeof request.input.body?.favorite !== 'boolean') return invalid(request, 'favorite must be a boolean.', 'input.body.favorite')
    if (operationId === 'generations.results.saveToAssets') {
      if (requireText(request.input.path ?? {}, 'resultId') === undefined) return invalid(request, 'resultId is required for this generation action.', 'input.path.resultId')
      if (requireBody(request) === undefined) return invalid(request, 'A body is required for this generation action.', 'input.body')
    }
  }
  if (READ_OPERATIONS.has(operationId)) {
    if (operationId === 'generations.pricing.estimate') {
      if (requireBody(request) === undefined) return invalid(request, 'A pricing request body is required.', 'input.body')
    } else if (operationId !== 'generations.list' && requireText(request.input.path ?? {}, 'generationId') === undefined) {
      return invalid(request, 'generationId is required for this generation read.', 'input.path.generationId')
    }
  }

  let client: SdkworkGenerationsAppClient
  try {
    client = deps.getClient()
  } catch {
    return failure(request, 'unavailable', 'generation.sdk_unavailable', 'The signed-in Generations SDK client is not configured.', false)
  }

  try {
    const result = await dispatch(request, client)
    if (result === undefined) return invalid(request, 'The generation operation requires its documented path and body inputs.', 'input')
    return { protocolVersion: '1.0', requestId: request.requestId, status: 'ok', result }
  } catch (error) {
    const mapped = mapGenerationError(error)
    return failure(request, mapped.status, mapped.code, mapped.message, mapped.retryable, {
      ...(mapped.traceId === undefined ? {} : { traceId: mapped.traceId }),
      ...(mapped.details === undefined ? {} : { details: mapped.details }),
    })
  }
}
