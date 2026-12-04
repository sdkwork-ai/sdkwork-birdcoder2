/**
 * The sign-in gate the Bot mode requires.
 *
 * The Bot surface starts an application with the person's own account: it seeds
 * their provider configuration from the signed-in session and shows their bots.
 * Opening it before that session exists would start the application with nothing
 * to authenticate as, so both entries demand a session first and the page refuses
 * to launch the view while none is held.
 *
 * The gate is read from the shell's `iam` service through a structural face, not
 * a package dependency: this plugin only needs "is there a session", "tell me when
 * that changes", "ask the person to sign in", and "hand me the token", and a
 * composition without an IAM service keeps opening the surface directly.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-bot/client/auth
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/** The shell's sign-in service, as this plugin needs it. */
export interface BotSignIn {
  /** Whether a signed-in session is held right now. */
  isSignedIn(): boolean
  /** Observe session changes: sign-ins, sign-outs, token refreshes. */
  subscribe(listener: () => void): () => void
  /**
   * Demand a session from the surface the caller already owns: the in-page
   * overlay, never the desktop welcome page.
   * @returns true once signed in, false when the person dismissed it.
   */
  requestSignInInPlace(): Promise<boolean>
  /** The session token used to seed the application's provider, when held. */
  authToken(): string | undefined
}

/**
 * Resolve the sign-in gate from the client context.
 * @param ctx - the client root context.
 * @returns the service when this composition provides one, else undefined.
 */
export function botSignIn(ctx: ClientContext): BotSignIn | undefined {
  const candidate = ctx.get('iam') as Partial<BotSignIn> | undefined
  if (candidate === undefined) return undefined
  const usable = typeof candidate.isSignedIn === 'function'
    && typeof candidate.subscribe === 'function'
    && typeof candidate.requestSignInInPlace === 'function'
  return usable ? candidate as BotSignIn : undefined
}

/**
 * The `useSignedIn` source the Bot page renders from.
 *
 * One handle for the plugin's lifetime: the hook binding is cached per source,
 * so a fresh object per render would rebind on every frame. The value is `true`
 * when no IAM service exists, which is what lets a composition without sign-in
 * keep opening the surface.
 * @param gate - the resolved service, or undefined.
 * @returns an observable of the session state.
 */
export function signedInSource(gate: () => BotSignIn | undefined): HostObservable<boolean> {
  const listeners = new Set<() => void>()
  /** Subscriptions bound to whichever service is current. */
  let bound: (() => void) | undefined
  let boundTo: BotSignIn | undefined
  const bind = (): void => {
    const service = gate()
    if (service === boundTo) return
    bound?.()
    bound = undefined
    boundTo = service
    bound = service?.subscribe(() => { for (const listener of [...listeners]) listener() })
  }
  return {
    getSnapshot: () => {
      bind()
      return gate()?.isSignedIn() ?? true
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      bind()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          bound?.()
          bound = undefined
          boundTo = undefined
        }
      }
    },
  }
}

/**
 * Demand a session before entering the Bot surface.
 * @param gate - the resolved service, or undefined.
 * @returns true when the caller may proceed; false when the person dismissed it.
 */
export async function ensureSignedIn(gate: BotSignIn | undefined): Promise<boolean> {
  if (gate === undefined || gate.isSignedIn()) return true
  try {
    return await gate.requestSignInInPlace()
  } catch {
    // A refused or failed surface is a dismissal: nothing opens.
    return false
  }
}
