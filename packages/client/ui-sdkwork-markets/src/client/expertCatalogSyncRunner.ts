/**
 * Trigger the SDKWork expert-catalog sync from the market page's host adapter.
 *
 * The adapter publishes environment and IAM changes; this runner waits until the
 * gateway is configured, a session is signed in, and the expert market plugin's
 * `sdkworkExperts` Remote namespace is mounted, then pushes the catalog once per
 * (identity, gateway, locale). A missing Remote — the plugin row may activate
 * after the market page — is retried a bounded number of times. Failures are
 * logged and retried on the next adapter change; the plugin keeps its bundled
 * roster until a sync succeeds.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/expertCatalogSyncRunner
 */
import {
  syncExpertCatalogFromSdkworkAgents,
  type ExpertCatalogSdkClient,
  type ExpertCatalogSyncRemote,
  type ExpertCatalogSyncSummary,
} from './expertCatalogSync.ts'
import type { SummonableManagedAgent } from './managedAgents.ts'

/** The host-adapter slice the runner reads. */
export interface ExpertCatalogSyncAdapter {
  subscribe(listener: () => void): () => void
  getSnapshot(): { configured: boolean }
  getIdentityKey(): string
  resolveHostLanguage(): string
  /** Gateway origin/endpoint identity so switching deployments re-syncs even with the same user. */
  getGatewayKey?(): string
  /** Sync identity for non-login static-token deployments; defaults to the login identity. */
  getCatalogIdentityKey?(): string
}

/** Options for {@link startExpertCatalogSync}. */
export interface StartExpertCatalogSyncOptions {
  adapter: ExpertCatalogSyncAdapter
  /** Resolve the plugin's mounted Remote namespace, or undefined while it is absent. */
  resolveRemote: () => ExpertCatalogSyncRemote | undefined
  /** Read the configured generated App SDK client. */
  readClient: () => ExpertCatalogSdkClient
  /** Diagnostic sink; defaults to `console.warn`. */
  log?: (message: string, error?: unknown) => void
  /** Delays between Remote-availability retries; defaults to four attempts. */
  retryDelaysMs?: readonly number[]
  /** Observe local-execution agents so installed packages can auto-update. */
  syncLocalPackages?: (agents: readonly SummonableManagedAgent[]) => Promise<void> | void
}

/** The started sync runner. */
export interface ExpertCatalogSyncRunner {
  dispose(): void
  /** Force one sync attempt (used by focused tests). */
  syncNow(): Promise<ExpertCatalogSyncSummary | undefined>
}

const DEFAULT_RETRY_DELAYS_MS = [250, 1000, 2500, 5000] as const

/**
 * Start the catalog sync runner.
 * @param options - adapter, Remote resolver, client reader, and retry policy.
 * @returns the runner; call `dispose` from the plugin effect.
 */
export function startExpertCatalogSync(options: StartExpertCatalogSyncOptions): ExpertCatalogSyncRunner {
  const log = options.log ?? ((message, error) =>{  console.warn(`[sdkwork-markets] ${message}`, error) })
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  let disposed = false
  let inFlight: Promise<ExpertCatalogSyncSummary | undefined> | undefined
  let activeToken: symbol | undefined
  let retryIndex = 0
  let lastKey = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let off: (() => void) | undefined

  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  const scheduleRetry = (): void => {
    if (disposed || retryIndex >= retryDelays.length) return
    const delay = retryDelays[retryIndex] ?? 0
    retryIndex += 1
    clearTimer()
    timer = setTimeout(() => {
      timer = undefined
      void run()
    }, delay)
  }

  const performSync = async (force: boolean): Promise<ExpertCatalogSyncSummary | undefined> => {
    if (disposed) return undefined
    const gatewayKey = (): string => options.adapter.getGatewayKey?.() ?? ''
    const identityKey = (): string => options.adapter.getCatalogIdentityKey?.() ?? options.adapter.getIdentityKey()
    const snapshot = options.adapter.getSnapshot()
    const identity = identityKey()
    if (!snapshot.configured || identity === '') return undefined
    const locale = options.adapter.resolveHostLanguage() === 'en-US' ? 'en-US' : 'zh-CN'
    const initialKey = `${identity}|${locale}|${snapshot.configured}|${gatewayKey()}`
    if (!force && initialKey === lastKey) return undefined
    // Every sync serializes behind the running one. A forced refresh waits so
    // the overlay includes records created after the previous read started;
    // an adapter change that arrived mid-sync runs again with the latest key
    // instead of being dropped because a sync was already in flight.
    while (inFlight !== undefined) {
      await inFlight.catch(() => undefined)
      if (disposed) return undefined
    }
    const latestSnapshot = options.adapter.getSnapshot()
    const latestIdentity = identityKey()
    if (!latestSnapshot.configured || latestIdentity === '') return undefined
    const latestLocale = options.adapter.resolveHostLanguage() === 'en-US' ? 'en-US' : 'zh-CN'
    const key = `${latestIdentity}|${latestLocale}|${latestSnapshot.configured}|${gatewayKey()}`
    if (!force && key === lastKey) return undefined
    const remote = options.resolveRemote()
    if (remote === undefined) {
      scheduleRetry()
      return undefined
    }
    const token = Symbol('expert-catalog-sync')
    activeToken = token
    const next = (async (): Promise<ExpertCatalogSyncSummary | undefined> => {
      try {
        const summary = await syncExpertCatalogFromSdkworkAgents({
          client: options.readClient(),
          remote,
          locale: latestLocale,
          ...(options.syncLocalPackages === undefined ? {} : { syncLocalPackages: options.syncLocalPackages }),
        })
        lastKey = key
        retryIndex = 0
        clearTimer()
        return summary
      } catch (error) {
        // Drop the synced-key marker and schedule a bounded retry so a
        // transient failure does not leave the bundled roster stale until the
        // next environment or identity change.
        lastKey = ''
        log('expert catalog sync failed; keeping the bundled roster', error)
        scheduleRetry()
        return undefined
      } finally {
        if (activeToken === token) {
          activeToken = undefined
          inFlight = undefined
        }
      }
    })()
    inFlight = next
    return next
  }

  const run = (): Promise<ExpertCatalogSyncSummary | undefined> => performSync(false)


  off = options.adapter.subscribe(() => {
    retryIndex = 0
    void run()
  })
  void run()

  return {
    async syncNow() {
      return performSync(true)
    },
    dispose() {
      disposed = true
      clearTimer()
      off?.()
      off = undefined
    },
  }
}
