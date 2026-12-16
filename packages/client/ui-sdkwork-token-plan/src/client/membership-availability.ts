/**
 * Reactive projection of the deployment's membership/token-plan feature switch.
 *
 * The switch is owned by Cloud Router's public app-runtime document at
 * `GET /app/v3/api/system/app/runtime?app_id=<this app>`. Every membership surface in this
 * package reads the same projection, so hiding the rail icon and disabling the
 * page's purchase flows cannot disagree after the runtime document changes.
 */

import type { EnvServiceLike } from './token-plan-service.ts'

const APP_API_SUFFIX = '/app/v3/api'
const APP_RUNTIME_PATH = '/app/v3/api/system/app/runtime'

/** Observable membership feature state shared by the token-plan surfaces. */
export interface MembershipAvailability {
  /** @returns whether the deployment currently enables membership commerce. */
  getSnapshot(): boolean
  /** @param listener - called after every availability change. @returns unsubscribes. */
  subscribe(listener: () => void): () => void
  /** Stop observing the environment and ignore in-flight runtime reads. */
  dispose(): void
}

/** Options for {@link createMembershipAvailability}. */
export interface MembershipAvailabilityOptions {
  env: EnvServiceLike
  /** Test seam for the public runtime request. */
  fetchImpl?: typeof fetch
}

/**
 * Resolve the public runtime document URL from the configured app-API origin.
 * @param baseUrl - configured deployment base URL, with or without the app-API suffix.
 * @returns the absolute or root-relative runtime URL, or an empty string when unconfigured.
 */
export function appRuntimeUrl(baseUrl: string, appId?: string): string {
  const origin = baseUrl.trim().replace(/\/+$/u, '')
  if (origin === '') return ''
  const root = origin.endsWith(APP_API_SUFFIX)
    ? origin.slice(0, -APP_API_SUFFIX.length)
    : origin
  const runtimeUrl = `${root}${APP_RUNTIME_PATH}`
  const trimmedAppId = appId?.trim()
  return trimmedAppId ? `${runtimeUrl}?app_id=${encodeURIComponent(trimmedAppId)}` : runtimeUrl
}

/**
 * Read the membership switch from an app-runtime response. Both the direct
 * model and the `{ data: model }` envelope are accepted; an older deployment
 * that omits the field keeps the feature enabled.
 * @param payload - decoded runtime response body.
 * @returns the effective membership feature state.
 */
export function membershipEnabledFromRuntime(payload: unknown): boolean {
  const root = recordOf(payload)
  if (root === undefined) return true
  const data = recordOf(root.data) ?? root
  return typeof data.membershipEnabled === 'boolean' ? data.membershipEnabled : true
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/**
 * Create the shared membership availability projection.
 *
 * It starts enabled so an unconfigured or older deployment keeps the feature
 * it had before this switch existed. A successful runtime read replaces that
 * default; a failed read retains the last known value instead of disabling the
 * feature because of a transient network error.
 * @param options - environment face and the runtime request seam.
 * @returns the observable projection and its environment subscription cleanup.
 */
export function createMembershipAvailability(
  options: MembershipAvailabilityOptions,
): MembershipAvailability {
  const { env } = options
  const fetcher: typeof fetch = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  let enabled = true
  let disposed = false
  let requestVersion = 0
  const listeners = new Set<() => void>()

  const publish = (next: boolean): void => {
    if (next === enabled) return
    enabled = next
    for (const listener of [...listeners]) listener()
  }

  const refresh = async (): Promise<void> => {
    const version = ++requestVersion
    if (!env.isConfigured()) {
      publish(true)
      return
    }
    const url = appRuntimeUrl(env.apiBaseUrl(), env.appKey?.())
    if (url === '') {
      publish(true)
      return
    }
    try {
      const response = await fetcher(url, {
        headers: { accept: 'application/json' },
      })
      if (!response.ok) return
      const payload: unknown = await response.json()
      if (disposed || version !== requestVersion) return
      publish(membershipEnabledFromRuntime(payload))
    } catch {
      // Keep the last known/default state: a transient runtime read failure
      // must not make a genuinely enabled membership surface disappear.
    }
  }

  const offEnv = env.subscribe(() => { void refresh() })
  void refresh()

  return {
    getSnapshot: () => enabled,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    dispose() {
      if (disposed) return
      disposed = true
      requestVersion += 1
      offEnv()
      listeners.clear()
    },
  }
}
