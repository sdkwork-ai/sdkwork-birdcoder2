/**
 * Registers remote upstream providers as local pi-ai provider routes.
 *
 * Each provider is registered through `ctx.piAiProviders`, the same route
 * registry a provider row uses, so the remote declaration overrides a local
 * profile for the same route and is withdrawn when the document removes it.
 * Providers that fail profile validation are reported and skipped without
 * dropping the other registrations.
 *
 * @module @deepseek-ai/dsh-birdcoder-account/model-provider-registration
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  PiAiProviderProfile,
  PiAiProviderRegistration,
} from '@deepseek-ai/dsh-llm-pi-ai'
import type { RemoteModelProvider } from './model-provider-config.ts'

/** One log sink bound by the plugin. */
export type RegistrationLog = (level: 'info' | 'warn', message: string, error?: unknown) => void

/** Options for {@link RemoteModelProviderRegistrar}. */
export interface RemoteModelProviderRegistrarOptions {
  /** Gateway origin whose `/v1` and `/anthropic` faces serve the providers. */
  readonly gatewayOrigin: string
  /** Credential reference resolved per request by the local provider adapter. */
  readonly credentialRef: string
  /** Diagnostic sink. */
  readonly log?: RegistrationLog
}

const SUPPORTED_APIS = new Set([
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
])

function mapApi(provider: RemoteModelProvider): string {
  const api = provider.api.trim()
  if (SUPPORTED_APIS.has(api)) return api
  switch (provider.protocol.trim().toLowerCase()) {
    case 'anthropic_messages':
      return 'anthropic-messages'
    case 'openai_responses':
      return 'openai-responses'
    default:
      return 'openai-completions'
  }
}

/**
 * Convert one remote provider into a local pi-ai profile.
 * @param provider - validated remote provider entry.
 * @param gatewayOrigin - gateway origin that terminates the provider faces.
 * @param credentialRef - local credential reference read per request.
 * @returns the provider profile, or `undefined` when it has no models.
 */
export function remoteProviderProfile(
  provider: RemoteModelProvider,
  gatewayOrigin: string,
  credentialRef: string,
): PiAiProviderProfile | undefined {
  const origin = gatewayOrigin.trim().replace(/\/+$/u, '')
  if (origin === '' || provider.provider.trim() === '') return undefined
  if (provider.models.length === 0) return undefined
  const api = mapApi(provider)
  const baseURL = api === 'anthropic-messages' ? `${origin}/anthropic` : `${origin}/v1`
  return {
    displayName: provider.displayName.trim() || provider.provider,
    api,
    baseURL,
    apiKeyEnv: credentialRef,
    models: provider.models.map(model => ({
      id: model.id,
      name: model.name.trim() || model.id,
    })),
  }
}

/**
 * Keeps the local `ctx.piAiProviders` registrations in sync with the latest
 * remote provider document.
 */
export class RemoteModelProviderRegistrar {
  private readonly handles = new Map<string, PiAiProviderRegistration>()

  constructor(
    private readonly ctx: Context,
    private readonly options: RemoteModelProviderRegistrarOptions,
  ) {}

  /**
   * Apply the complete provider list. Unknown providers are removed, existing
   * providers are replaced in place, and new providers are registered.
   * @param providers - providers from the accepted server document.
   */
  apply(providers: readonly RemoteModelProvider[]): void {
    const wanted = new Map<string, PiAiProviderProfile>()
    for (const provider of providers) {
      const profile = remoteProviderProfile(
        provider,
        this.options.gatewayOrigin,
        this.options.credentialRef,
      )
      if (profile === undefined) {
        this.options.log?.('warn', `birdcoder-account: skipped remote provider without models: ${provider.provider}`)
        continue
      }
      wanted.set(provider.provider, profile)
    }
    for (const [provider, handle] of [...this.handles]) {
      if (wanted.has(provider)) continue
      this.withdraw(provider, handle)
    }
    for (const [provider, profile] of wanted) {
      const existing = this.handles.get(provider)
      if (existing !== undefined) {
        try {
          existing.replace(profile)
        } catch (error) {
          this.options.log?.('warn', `birdcoder-account: could not update remote provider ${provider}`, error)
        }
        continue
      }
      try {
        const handle = this.ctx.piAiProviders.register(provider, profile)
        this.handles.set(provider, handle)
      } catch (error) {
        this.options.log?.('warn', `birdcoder-account: could not register remote provider ${provider}`, error)
      }
    }
  }

  /** Remove every remote provider registration. */
  clear(): void {
    for (const [provider, handle] of [...this.handles]) {
      this.withdraw(provider, handle)
    }
  }

  private withdraw(provider: string, handle: PiAiProviderRegistration): void {
    try {
      handle()
    } catch (error) {
      this.options.log?.('warn', `birdcoder-account: could not withdraw remote provider ${provider}`, error)
    }
    this.handles.delete(provider)
  }
}
