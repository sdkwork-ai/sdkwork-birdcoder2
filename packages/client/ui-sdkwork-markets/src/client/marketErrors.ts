/**
 * Re-export the shared market error reader for the SDKWork market package.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/marketErrors
 */
export {
  marketErrorMessage,
  normalizeMarketError,
  readMarketError,
  withReadableClientErrors,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
export type { MarketErrorInfo, MarketErrorKind } from '@deepseek-ai/dsh-client-ui-primitives/client'
