/**
 * BirdCoder host adapter for the SDKWork cloudrouter API key management
 * capability.
 *
 * Constructs the generated cloudrouter app/models clients from the shared
 * ui-sdkwork-env gateway origin and the shared SDKWork token manager
 * (`ctx.sdkworkTokenManager`) and binds them through the api-keys service's
 * injectable seam (`configureApiKeyServiceClients`), so the embedded
 * ApiKeysView stays host-agnostic: it keeps calling its own service layer,
 * which now resolves clients from the seam instead of the console-only factory.
 */
import { createClient as createCloudRouterAppClient, type SdkworkAppClient } from '@sdkwork/cloudrouter-app-sdk'
import { createClient as createModelsAppClient, type SdkworkAppClient as ModelsAppClient } from '@sdkwork/models-app-sdk'
import { configureApiKeyServiceClients } from '@sdkwork/cloudrouter-pc-console-api-keys'
import type { AuthTokenManager } from '@sdkwork/sdk-common'

/** Minimal environment service consumed by the adapter. */
export interface ApiKeyHostEnvironment {
  /** @returns the active API gateway origin. */
  apiBaseUrl(): string
  /** @returns the configured static access token, if any. */
  accessToken(): string
  /** Observe profile or active-environment changes. */
  subscribe(listener: () => void): () => void
}

/** Adapter options. */
export interface ApiKeyHostOptions {
  env: ApiKeyHostEnvironment
  /**
   * The SDKWork credential transport, handed in by the plugin from
   * `ctx.sdkworkTokenManager`. Reading it by runtime-importing `ui-sdkwork-iam`
   * is what the client-bundle purity gate rejects.
   */
  tokenManager: AuthTokenManager
}

/** Constructed clients bound into the api-keys service seam. */
export interface ApiKeyHostClients {
  appClient: SdkworkAppClient
  modelsClient: ModelsAppClient
}

let activeHost: ApiKeyHost | undefined

/** Resolve the active adapter (for tests / diagnostics). */
export function readActiveApiKeyHost(): ApiKeyHost | undefined {
  return activeHost
}

/**
 * Host adapter: keeps the clients fresh across environment changes and
 * re-binds the service seam so the next service call uses the current clients.
 * Requests authenticate through the shared token manager, which IAM keeps
 * current as sessions change.
 */
export class ApiKeyHost {
  private readonly options: ApiKeyHostOptions
  private readonly tokenManager: AuthTokenManager
  private appClient: SdkworkAppClient | undefined
  private modelsClient: ModelsAppClient | undefined
  private clientBaseUrl: string | undefined
  private offEnvironment: (() => void) | undefined
  private disposed = false

  constructor(options: ApiKeyHostOptions) {
    this.options = options
    this.tokenManager = this.options.tokenManager
  }

  /** Register as the process-wide active adapter, disposing any predecessor. */
  static adopt(host: ApiKeyHost): void {
    if (activeHost !== undefined && activeHost !== host) activeHost.dispose()
    activeHost = host
  }

  /** Start observing environment changes; refresh the seam on every transition. */
  mount(): void {
    this.offEnvironment = this.options.env.subscribe(() => { this.refresh() })
    ApiKeyHost.adopt(this)
    this.refresh()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.offEnvironment?.()
    if (activeHost === this) activeHost = undefined
  }

  /** Whether the gateway origin is configured and clients can be built. */
  readReady(): boolean {
    return this.readBaseUrl() !== ''
  }

  /**
   * (Re)build the generated clients when the gateway origin changed, then
   * re-bind the service seam. No-op while the origin is unset — the section
   * renders its not-configured hint instead of failing.
   */
  refresh(): void {
    if (this.disposed) return
    const baseUrl = this.readBaseUrl()
    if (baseUrl === '') return
    if (this.appClient === undefined
      || this.modelsClient === undefined
      || this.clientBaseUrl !== baseUrl) {
      this.clientBaseUrl = baseUrl
      // The generated clients' `baseUrl` is the gateway ORIGIN: each API
      // namespace prepends its own `APP_API_PREFIX` (/app/v3/api), mirroring
      // the console's normalizeGeneratedSdkBaseUrl output for a bare origin.
      const origin = baseUrl.replace(/\/+$/u, '')
      const common = {
        baseUrl: origin,
        platform: 'pc',
        tokenManager: this.tokenManager,
      } as const
      this.appClient = createCloudRouterAppClient(common)
      this.modelsClient = createModelsAppClient(common)
    }
    configureApiKeyServiceClients({ appClient: this.appClient, modelsClient: this.modelsClient })
  }

  private readBaseUrl(): string {
    return this.options.env.apiBaseUrl().trim()
  }

}

/** Convenience: mount a host from the shared services. */
export function createApiKeyHost(options: ApiKeyHostOptions): ApiKeyHost {
  const host = new ApiKeyHost(options)
  host.mount()
  return host
}
