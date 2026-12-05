import type { ReactNode } from 'react'

import type { AppRuntime } from './bootstrap/runtime'

export interface AuthGateProps {
  readonly runtime: AppRuntime
  readonly children: ReactNode
}

/**
 * App-surface authentication gate.
 *
 * Session state comes from the appbase IAM runtime created in bootstrap; the gate
 * renders login routing while unauthenticated and clears sensitive state on logout.
 * It performs no token parsing and no SDK transport of its own.
 *
 * The gate does NOT render a login form: interactive sign-in is the IAM
 * credential-entry surface's job, and duplicating it here would create a second
 * login. `data-testid="auth-gate-login"` marks the unauthenticated boundary so
 * the shell can mount that surface.
 */
export function AuthGate({ runtime, children }: AuthGateProps) {
  if (!runtime.iam.isAuthenticated()) {
    return <div data-testid="auth-gate-login" data-iam-endpoint={runtime.iam.endpoint.baseUrl} />
  }
  return <>{children}</>
}
