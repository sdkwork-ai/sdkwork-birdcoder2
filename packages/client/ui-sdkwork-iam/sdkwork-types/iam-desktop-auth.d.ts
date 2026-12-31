/**
 * Declaration facade for `@sdkwork/iam-desktop-auth`: the desktop auth surface
 * `@deepseek-ai/dsh-client-ui-sdkwork-iam`'s emitted declarations name. The
 * emit program resolves these declarations so the sdkwork source closure (and
 * its `dist`-only `@sdkwork/utils` types) never enters the typecheck and
 * declaration machinery; the tests project (tsconfig.tests.json) and the
 * bundle resolve the REAL package and act as the drift guard.
 */

/** Standard dual-token IAM session returned by the redeem leg. */
export interface SdkworkDesktopAuthSession {
  accessToken: string
  authToken: string
  context?: Record<string, unknown> | null
  refreshToken?: string
  sessionId?: string
  user?: Record<string, unknown> | null
}

/** One in-flight browser login: PKCE pair plus binding state. */
export interface SdkworkDesktopPendingFlow {
  appId: string
  codeChallenge: string
  codeVerifier: string
  createdAt: number
  expiresAt: number
  redirectUri: string
  state: string
}

/** Renderer-visible shape of the preload bridge for Electron hosts. */
export interface SdkworkDesktopBridgeShape {
  deepLinks: {
    getInitialUrl(): Promise<string | null>
    onOpenUrl(handler: (url: string) => void): () => void
  }
  shellOpen: {
    open(url: string): Promise<void>
  }
}
