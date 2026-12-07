/**
 * The SDKWork credential transport as a Cordis service.
 *
 * Every SDKWork-backed surface (App Store, Drive, Knowledge, Markets, Token Plan,
 * and the rest) reads the same `AuthTokenManager`, so one sign-in serves them all.
 * It used to live on `globalThis` and be reached by runtime-importing this package
 * from each consumer, which `packages/client/AGENTS.md` forbids: one feature plugin
 * must not runtime-import another feature plugin's values. The client-bundle purity
 * gate enforces the same rule for every consumer bundle.
 *
 * The manager is published as `ctx.sdkworkTokenManager`, the collaboration surface
 * the same rule prescribes ("behavior crosses packages through injected Cordis
 * services"). The `globalThis` handle stays as the storage: the SDKWork embed
 * runtimes reach it directly, and it keeps one manager across plugin reloads.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-iam/sdkwork-token-manager-service
 */

import type { AuthTokenManager } from '@sdkwork/sdk-common'
import { getSdkworkGlobalTokenManager } from '../sdkwork-global-token-manager.ts'

/**
 * Publish the shared token manager on a context.
 * @param provide - the context's `provide`, bound by the caller's plugin body.
 * @returns a disposer that withdraws the service.
 */
export function provideSdkworkTokenManager(
  provide: (name: 'sdkworkTokenManager', value: AuthTokenManager) => () => void,
): () => void {
  return provide('sdkworkTokenManager', getSdkworkGlobalTokenManager())
}
