/**
 * Contract for a Skill capability call between a local skill script and the
 * signed-in BirdCoder client.
 *
 * The local transport is deliberately credential-free: the host hands a
 * short-lived, execution-scoped token to the spawned shell, while the client
 * executes the operation with the application's existing IAM session. No user
 * token or account context crosses this contract.
 */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Scoped } from '@deepseek-ai/dsh-scope'

export const SDKWORK_CAPABILITY_PROTOCOL_VERSION = '1.0'
export const SDKWORK_CAPABILITY_URL_ENV = 'DSH_SDKWORK_CAPABILITY_URL'
export const SDKWORK_CAPABILITY_TOKEN_ENV = 'DSH_SDKWORK_CAPABILITY_TOKEN'

export const SDKWORK_CAPABILITY_STATUSES = [
  'ok',
  'auth-required',
  'consent-required',
  'context-required',
  'grant-invalid',
  'permission-denied',
  'insufficient-balance',
  'quota-exceeded',
  'invalid-input',
  'not-found',
  'conflict',
  'rate-limited',
  'unavailable',
  'failed',
] as const

export type SdkworkCapabilityStatus = typeof SDKWORK_CAPABILITY_STATUSES[number]

export interface SdkworkCapabilityTarget {
  readonly sdk: string
  readonly surface: 'app'
  readonly operationId: string
}

export interface SdkworkCapabilityInput {
  readonly path?: Readonly<Record<string, unknown>>
  readonly query?: Readonly<Record<string, unknown>>
  readonly body?: Readonly<Record<string, unknown>>
}

export interface SdkworkCapabilityRequest {
  readonly protocolVersion: '1.0'
  readonly requestId: string
  readonly target: SdkworkCapabilityTarget
  readonly input: SdkworkCapabilityInput
  readonly idempotencyKey?: string
}

export interface SdkworkCapabilityError {
  readonly code: string
  readonly message: string
  readonly retryable: boolean
  readonly traceId?: string
  readonly details?: Readonly<Record<string, unknown>>
}

export type SdkworkCapabilityResponse =
  | {
    readonly protocolVersion: '1.0'
    readonly requestId: string
    readonly status: 'ok'
    readonly result: unknown
  }
  | {
    readonly protocolVersion: '1.0'
    readonly requestId: string | null
    readonly status: Exclude<SdkworkCapabilityStatus, 'ok'>
    readonly error: SdkworkCapabilityError
  }

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Execute one capability call through the connected client that owns the
     * signed-in application session and the generated SDK client.
     * @param request - protocol request from the local bridge.
     * @param next - host fallback when no client answers.
     * @mode waterfall
     */
    'sdkwork-capability/request'(
      this: Scoped<Agent>,
      request: SdkworkCapabilityRequest & { readonly agent?: Agent },
      next: () => Promise<SdkworkCapabilityResponse>,
    ): Promise<SdkworkCapabilityResponse>
  }
}
