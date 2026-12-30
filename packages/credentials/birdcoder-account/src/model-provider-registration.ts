/**
 * Registers remote upstream providers as local pi-ai provider routes.
 *
 * Each provider is registered through `ctx.piAiProviders` under a route key
 * namespaced to the organization document, so an organization provider never
 * replaces the app's own `birdcoder` route or another local profile even when
 * the server reuses a provider code. Organization routes are withdrawn when
 * the document removes them or the login scope changes; local routes stay
 * registered independently.
 *
 * Each provider's organization `ok-` key is written to its own local
 * credential reference before the route is registered; providers without a key
 * fall back to the shared relay credential reference. Providers that fail
 * profile validation are reported and skipped without dropping the other
 * registrations.
 *
 * @module @deepseek-ai/dsh-birdcoder-account/model-provider-registration
 */

import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialProvider, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type {
  PiAiProviderProfile,
  PiAiProviderRegistration,
} from '@deepseek-ai/dsh-llm-pi-ai'
import type { RemoteModelProvider } from './model-provider-config.ts'

/** One log sink bound by the plugin. */
export type RegistrationLog = (level: 'info' | 'warn', message: string, error?: unknown) => void

/** Credential operations the registrar needs to store per-provider `ok-` keys. */
export type ProviderCredentialWriter = Pick<CredentialProvider, 'set' | 'unset'>

/** Options for {@link RemoteModelProviderRegistrar}. */
export interface RemoteModelProviderRegistrarOptions {
  /** Gateway origin whose `/v1` and `/anthropic` faces serve the providers. */
  readonly gatewayOrigin: string
  /** Credential reference resolved per request by the local provider adapter. */
  readonly credentialRef: string
  /** Credential seam that stores per-provider `ok-` keys. */
  readonly credentials?: ProviderCredentialWriter
  /** Diagnostic sink. */
  readonly log?: RegistrationLog
}

const SUPPORTED_APIS = new Set([
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
])

const PROVIDER_CREDENTIAL_PREFIX = 'BIRDCODER_PROVIDER_'

/** Route-key prefix isolating organization providers from app-owned local routes. */
const ORGANIZATION_ROUTE_PREFIX = 'sdkwork-org-'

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

function shortHash(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash.toString(16).padStart(8, '0').toUpperCase()
}

/**
 * Build the local pi-ai route key for one organization provider. The namespace
 * keeps organization routes independent from the app's own `birdcoder` route
 * and other local profiles even when the server reuses a provider code.
 * @param provider - remote provider key from the organization document.
 * @returns the namespaced local route key.
 */
export function remoteProviderRouteKey(provider: string): string {
  return `${ORGANIZATION_ROUTE_PREFIX}${provider}`
}

/**
 * Build the stable local credential reference that stores one remote
 * provider's organization `ok-` key.
 * @param provider - remote provider route key.
 * @returns a valid credential reference unique to the provider route.
 */
export function remoteProviderCredentialRef(provider: string): CredentialRef {
  const sanitized = provider.toUpperCase()
    .replace(/[^A-Z0-9_]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 32) || 'PROVIDER'
  return credentialRef(`${PROVIDER_CREDENTIAL_PREFIX}${sanitized}_${shortHash(provider)}`)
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
  private readonly providerRefs = new Map<string, CredentialRef>()

  constructor(
    private readonly ctx: Context,
    private readonly options: RemoteModelProviderRegistrarOptions,
  ) {}

  /**
   * Apply the complete provider list. Unknown providers are removed, existing
   * providers are replaced in place, and new providers are registered after
   * their own `ok-` credential is stored.
   * @param providers - providers from the accepted server document.
   */
  async apply(providers: readonly RemoteModelProvider[]): Promise<void> {
    const wanted = new Map<string, { readonly profile: PiAiProviderProfile; readonly ref: CredentialRef }>()
    for (const provider of providers) {
      const routeKey = remoteProviderRouteKey(provider.provider)
      const baseRef = credentialRef(this.options.credentialRef)
      const apiKey = provider.apiKey.trim()
      const providerRef = apiKey === '' ? baseRef : remoteProviderCredentialRef(provider.provider)
      const profile = remoteProviderProfile(provider, this.options.gatewayOrigin, String(providerRef))
      if (profile === undefined) {
        this.options.log?.('warn', `birdcoder-account: skipped remote provider without models: ${provider.provider}`)
        continue
      }
      if (apiKey !== '' && this.options.credentials !== undefined) {
        try {
          await this.options.credentials.set(providerRef, apiKey)
        } catch (error) {
          this.options.log?.(
            'warn',
            `birdcoder-account: could not store the ok- key for remote provider ${provider.provider}`,
            error,
          )
          continue
        }
      }
      wanted.set(routeKey, { profile, ref: providerRef })
    }
    for (const [provider, handle] of [...this.handles]) {
      if (wanted.has(provider)) continue
      this.withdraw(provider, handle)
    }
    for (const [provider, entry] of wanted) {
      const previousRef = this.providerRefs.get(provider)
      const existing = this.handles.get(provider)
      if (existing !== undefined) {
        try {
          existing.replace(entry.profile)
          this.providerRefs.set(provider, entry.ref)
          if (previousRef !== undefined && String(previousRef) !== String(entry.ref)) {
            this.releaseProviderRef(previousRef)
          }
        } catch (error) {
          this.options.log?.('warn', `birdcoder-account: could not update remote provider ${provider}`, error)
        }
        continue
      }
      try {
        const handle = this.ctx.piAiProviders.register(provider, entry.profile)
        this.handles.set(provider, handle)
        this.providerRefs.set(provider, entry.ref)
      } catch (error) {
        this.options.log?.('warn', `birdcoder-account: could not register remote provider ${provider}`, error)
      }
    }
  }

  /** Remove every remote provider registration and its plugin-owned key. */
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
    const ref = this.providerRefs.get(provider)
    this.providerRefs.delete(provider)
    if (ref !== undefined) this.releaseProviderRef(ref)
  }

  private releaseProviderRef(ref: CredentialRef): void {
    if (!String(ref).startsWith(PROVIDER_CREDENTIAL_PREFIX)) return
    for (const active of this.providerRefs.values()) {
      if (String(active) === String(ref)) return
    }
    const credentials = this.options.credentials
    if (credentials === undefined) return
    void credentials.unset(ref).catch((error: unknown) => {
      this.options.log?.('warn', `birdcoder-account: could not remove provider credential ${String(ref)}`, error)
    })
  }
}
