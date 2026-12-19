/**
 * SDKWork Skill capability bridge: a loopback transport that turns shell
 * execution into a scoped capability request handled by the signed-in client.
 *
 * The bridge owns no login state or user token. It hands the spawned command a
 * short-lived token identifying its Agent execution; the client uses the
 * existing IAM session and generated SDK client to perform the operation.
 */
import type { Context } from '@deepseek-ai/cordis'
import { scopeTarget } from '@deepseek-ai/dsh-scope'
import type {} from '@deepseek-ai/dsh-shell-env'

import { createCapabilityBridgeHost } from './capability-bridge.ts'
import {
  SDKWORK_CAPABILITY_PROTOCOL_VERSION,
  SDKWORK_CAPABILITY_TOKEN_ENV,
  SDKWORK_CAPABILITY_URL_ENV,
  type SdkworkCapabilityResponse,
} from './capability-types.ts'

export const name = 'sdkwork-capability-bridge'

export type {
  SdkworkCapabilityError,
  SdkworkCapabilityInput,
  SdkworkCapabilityRequest,
  SdkworkCapabilityResponse,
  SdkworkCapabilityStatus,
  SdkworkCapabilityTarget,
} from './capability-types.ts'
export {
  SDKWORK_CAPABILITY_PROTOCOL_VERSION,
  SDKWORK_CAPABILITY_STATUSES,
  SDKWORK_CAPABILITY_TOKEN_ENV,
  SDKWORK_CAPABILITY_URL_ENV,
} from './capability-types.ts'

function errorResponse(
  requestId: string,
  code: string,
  message: string,
  retryable: boolean,
): SdkworkCapabilityResponse {
  return {
    protocolVersion: SDKWORK_CAPABILITY_PROTOCOL_VERSION,
    requestId,
    status: 'unavailable',
    error: { code, message, retryable },
  }
}

/**
 * Register the loopback capability endpoint and per-execution environment.
 * @param ctx - host plugin context.
 */
export function apply(ctx: Context): void {
  const bridge = createCapabilityBridgeHost({
    dispatch: async (request, agent) => {
      const next = async (): Promise<SdkworkCapabilityResponse> => errorResponse(
        request.requestId,
        'capability.client_unavailable',
        'No signed-in BirdCoder client is connected to execute this capability.',
        true,
      )
      try {
        return await ctx.waterfall(
          scopeTarget(agent, agent),
          'sdkwork-capability/request',
          { ...request, agent },
          next,
        )
      } catch {
        return errorResponse(
          request.requestId,
          'capability.dispatch_failed',
          'The connected BirdCoder client could not complete the capability request.',
          false,
        )
      }
    },
  })
  ctx.effect(() => () => { bridge.close() }, 'sdkwork-capability-bridge: loopback endpoint')

  ctx.inject(['shellEnv'], (runtimeCtx) => {
    runtimeCtx.shellEnv.register({
      name: 'sdkwork-capability',
      variables: {
        [SDKWORK_CAPABILITY_URL_ENV]: {
          description: 'Execution-scoped loopback URL for SDKWork capability invocation.',
        },
        [SDKWORK_CAPABILITY_TOKEN_ENV]: {
          description: 'Short-lived host token authorizing this execution to invoke SDKWork capabilities.',
        },
      },
      resolve: (execution) => {
        if (execution.agent === undefined) return {}
        const grant = bridge.issue(execution.agent)
        if (grant === undefined) return {}
        return {
          [SDKWORK_CAPABILITY_URL_ENV]: grant.url,
          [SDKWORK_CAPABILITY_TOKEN_ENV]: grant.token,
        }
      },
    })
  })
}
