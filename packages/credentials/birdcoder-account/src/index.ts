/**
 * BirdCoder account plugin: keeps the relay provider configured from the
 * signed-in SDKWork IAM session.
 *
 * The desktop shell commits the IAM session to `<DSH_HOME>/iam/session.json`.
 * BirdCoder accepts that session's `authToken` as the relay API key, so this
 * plugin mirrors it into the `BIRDCODER_API_KEY` credential and declares the
 * relay profile through the settings seam while the user is signed in. The
 * Models page then reports the provider as configured, lists its models, and
 * request discovery and dispatch resolve the mirrored credential without the
 * user entering a key. A user-stored key always wins: this plugin reads the
 * reference before writing and leaves a value it did not write untouched.
 *
 * Sign-out removes the mirrored credential, the profile this plugin declared,
 * and the default-model switch it made, returning the composition to its
 * unconfigured state.
 *
 * @module @deepseek-ai/dsh-birdcoder-account
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm-pi-ai'
import type {} from '@deepseek-ai/dsh-settings'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { credentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { dirname, join, resolve } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { BIRDCODER_CREDENTIAL_REF, BIRDCODER_PROVIDER, BIRDCODER_SESSION_CREDENTIAL_REF, BirdcoderAccountProvisioner } from './account.ts'
import type { DefaultModelPort } from './account.ts'
import {
  DEFAULT_CHANNEL_CODE,
  DEFAULT_RELAY_ORIGIN,
  FrontendModelCatalogLoader,
  frontendModelConfigEndpoint,
} from './model-catalog.ts'
import {
  defaultModelProviderConfigEndpoint,
  RemoteModelProviderConfigLoader,
} from './model-provider-config.ts'
import { RemoteModelProviderRegistrar } from './model-provider-registration.ts'
import { RELAY_SESSION_FILENAME } from './session.ts'

export {
  BIRDCODER_CREDENTIAL_REF, BIRDCODER_PROVIDER, BIRDCODER_SESSION_CREDENTIAL_REF,
} from './account.ts'
export {
  FRONTEND_MODEL_CONFIG_PATH, FRONTEND_MODEL_CONFIG_SCHEMA_VERSION, frontendModelConfigEndpoint,
} from './model-catalog.ts'
export {
  MODEL_PROVIDER_CONFIG_PATH, MODEL_PROVIDER_CONFIG_SCHEMA_VERSION, modelProviderConfigEndpoint,
  parseRemoteModelProviderConfig, RemoteModelProviderConfigLoader,
} from './model-provider-config.ts'
export type {
  ModelProviderConfigStatus, RemoteModelProvider, RemoteModelProviderConfig,
  RemoteModelProviderModel,
} from './model-provider-config.ts'

/** Configuration for the BirdCoder account relay plugin. */
export interface Config {
  /** Absolute mirrored-session path; defaults to `<DSH_HOME>/iam/session.json`. */
  sessionFile?: string
  /** Absolute path of the Host-readable relay credential projection; defaults beside the session. */
  relaySessionFile?: string
  /** Absolute ownership-marker path; defaults to the session directory's `birdcoder-account.json`. */
  stateFile?: string
  /** Credential reference the relay token is stored under. */
  credentialRef?: string
  /**
   * Credential reference a browser client mirrors the signed-in `authToken`
   * under. It is a session source, never the relay's own key, so a key the user
   * stores at {@link credentialRef} still wins.
   */
  sessionCredentialRef?: string
  /** Settings namespace owning the relay profile. */
  settingsNs?: string
  /** Session poll interval in milliseconds; `0` disables polling. */
  pollIntervalMs?: number
  /**
   * Whether to load the operator-authored front-end model configuration that
   * decides which catalog models the relay exposes. Defaults to `false`: the
   * local `birdcoder` route keeps its complete build-time seed unless a
   * deployment explicitly opts in, because the web app's default `llm`
   * surface exposes only three initialization models and must not shrink the
   * harness relay catalog. When enabled, the loader falls back to the seed
   * whenever the document is not reachable.
   */
  modelCatalogEnabled?: boolean
  /** Absolute app-api URL; defaults to the BirdCoder gateway's front-end configuration path. */
  modelCatalogEndpoint?: string
  /**
   * Absolute path of a pre-fetched configuration document. A shell that holds
   * the IAM tokens can project the document here so this Host child process
   * never needs the access token.
   */
  modelCatalogDocumentFile?: string
  /** Product surface whose exposure drives the relay catalog; defaults to `llm`. */
  modelCatalogChannelCode?: string
  /** Refresh interval for the remote document; `0` leaves only the start-up load. */
  modelCatalogPollIntervalMs?: number
  /** Per-request timeout for the remote document. */
  modelCatalogTimeoutMs?: number
  /** Explicit app-api auth token, for a deployment that provisions it. */
  modelCatalogAuthToken?: string
  /** Explicit app-api access token, for a deployment that provisions it. */
  modelCatalogAccessToken?: string
  /**
   * Whether to load the organization's remote model-provider configuration and
   * register each enabled upstream as a local provider route. Defaults to
   * `true`; only an `ORGANIZATION` login requests or caches it, and failures
   * keep that organization's cached providers.
   */
  modelProviderConfigEnabled?: boolean
  /** Absolute app-api URL of the model-provider document; empty disables the remote SDK path. */
  modelProviderConfigEndpoint?: string
  /**
   * Absolute path of a shell-projected model-provider document; an empty value
   * defaults to `model-provider-config.json` beside the IAM session.
   */
  modelProviderConfigDocumentFile?: string
  /** Refresh interval for the provider document; `0` leaves only the start-up load. */
  modelProviderConfigPollIntervalMs?: number
  /**
   * How often the Host watches the login identity and projected document for
   * changes so a switch to TENANT, another organization, or another user
   * invalidates or refreshes immediately; `0` disables the watcher.
   */
  modelProviderConfigIdentityPollIntervalMs?: number
  /** Per-request timeout for the provider document. */
  modelProviderConfigTimeoutMs?: number
  /**
   * Modality surface whose models the provider document should expose:
   * `text` (default, LLM chat models), `image`, `video`, `audio`, or `music`;
   * `all` or an empty value requests every modality.
   */
  modelProviderConfigModality?: string
  /** Explicit app-api auth token; still requires a readable `ORGANIZATION` session for scope. */
  modelProviderConfigAuthToken?: string
  /** Explicit app-api access token; still requires a readable `ORGANIZATION` session for scope. */
  modelProviderConfigAccessToken?: string
}

/** Runtime schema for {@link Config}. */
export const Config = z.object({
  sessionFile: z.string(),
  relaySessionFile: z.string(),
  stateFile: z.string(),
  credentialRef: z.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/u).default(BIRDCODER_CREDENTIAL_REF),
  sessionCredentialRef: z.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/u).default(BIRDCODER_SESSION_CREDENTIAL_REF),
  settingsNs: z.string().default('llm-pi-ai'),
  pollIntervalMs: z.natural().default(2000),
  modelCatalogEnabled: z.boolean().default(false),
  modelCatalogEndpoint: z.string().default(frontendModelConfigEndpoint(DEFAULT_RELAY_ORIGIN)),
  modelCatalogDocumentFile: z.string().default(''),
  modelCatalogChannelCode: z.string().default(DEFAULT_CHANNEL_CODE),
  modelCatalogPollIntervalMs: z.natural().default(300_000),
  modelCatalogTimeoutMs: z.natural().default(10_000),
  modelCatalogAuthToken: z.string().default(''),
  modelCatalogAccessToken: z.string().default(''),
  modelProviderConfigEnabled: z.boolean().default(true),
  modelProviderConfigEndpoint: z.string().default(defaultModelProviderConfigEndpoint()),
  modelProviderConfigDocumentFile: z.string().default(''),
  modelProviderConfigPollIntervalMs: z.natural().default(300_000),
  modelProviderConfigIdentityPollIntervalMs: z.natural().default(2_000),
  modelProviderConfigTimeoutMs: z.natural().default(10_000),
  modelProviderConfigModality: z.string().default('text'),
  modelProviderConfigAuthToken: z.string().default(''),
  modelProviderConfigAccessToken: z.string().default(''),
})

export const name = 'birdcoder-account'
export const inject = ['credentials', 'settings']

/**
 * Adapt the default-model service to the provisioner's narrow port.
 * @param selection - stored selection value.
 * @returns the plain snapshot, with the branded effort as a string.
 */
function snapshot(selection: { provider: string; model: string; reasoningEffort?: unknown }): {
  provider: string
  model: string
  reasoningEffort?: string
} {
  const effort = typeof selection.reasoningEffort === 'string' ? selection.reasoningEffort : undefined
  return {
    provider: selection.provider,
    model: selection.model,
    ...effort === undefined ? {} : { reasoningEffort: effort },
  }
}

/**
 * Mount the relay provisioning controller.
 * @param ctx - Host context carrying the credential and optional settings seams.
 * @param config - resolved loader configuration.
 */
export function apply(ctx: Context, config: Config): void {
  // Validate the reference before any operation: an invalid name cannot be
  // stored, and failing at mount names the configuration field immediately.
  const ref: CredentialRef = credentialRef(config.credentialRef ?? BIRDCODER_CREDENTIAL_REF)
  const sessionCredentialRef = credentialRef(config.sessionCredentialRef ?? BIRDCODER_SESSION_CREDENTIAL_REF)
  const sessionFile = resolve(config.sessionFile ?? join(resolveDshHome(), 'iam', 'session.json'))
  const relaySessionFile = resolve(config.relaySessionFile ?? join(dirname(sessionFile), RELAY_SESSION_FILENAME))
  const stateFile = resolve(config.stateFile ?? join(dirname(sessionFile), 'birdcoder-account.json'))
  const defaults = ctx.get('agentDefaultModel')
  const llm = ctx.get('llm')
  const defaultModel: DefaultModelPort | undefined = defaults === undefined ? undefined : {
    current: () => snapshot(defaults.currentSelection()),
    save: async (next) => {
      await defaults.saveSelection({
        provider: next.provider,
        model: next.model,
        ...next.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: ReasoningEffortId(next.reasoningEffort) },
      })
    },
  }
  const provisioner = new BirdcoderAccountProvisioner({
    credentials: ctx.credentials,
    settings: ctx.settings,
    ...defaultModel === undefined ? {} : { defaultModel },
    ...llm === undefined ? {} : { listModels: provider => llm.listModels(provider) },
    log: (level, message, error) => {
      if (level === 'warn') ctx.logger.warn(message)
      else ctx.logger.info(message)
      if (error !== undefined) ctx.logger.warn(error)
    },
  }, {
    sessionFile,
    relaySessionFile,
    stateFile,
    credentialRef: ref,
    sessionCredentialRef,
    settingsNs: config.settingsNs ?? 'llm-pi-ai',
    pollIntervalMs: config.pollIntervalMs ?? 2000,
  })
  // The relay catalog is exposed by the operator's front-end model surface, not
  // by the build-time seed. This loader keeps the two in step while the session
  // can reach the app API or a shell-projected document exists; a failure keeps
  // the last known exposure and finally the seed.
  const catalogLoader = config.modelCatalogEnabled !== true
    ? undefined
    : new FrontendModelCatalogLoader({
      provider: BIRDCODER_PROVIDER,
      channelCode: config.modelCatalogChannelCode ?? DEFAULT_CHANNEL_CODE,
      endpoint: config.modelCatalogEndpoint ?? '',
      documentFile: config.modelCatalogDocumentFile === undefined || config.modelCatalogDocumentFile === ''
        ? join(dirname(sessionFile), 'frontend-model-config.json')
        : config.modelCatalogDocumentFile,
      sessionFile,
      cacheFile: join(dirname(stateFile), 'frontend-model-config.cache.json'),
      pollIntervalMs: config.modelCatalogPollIntervalMs ?? 300_000,
      timeoutMs: config.modelCatalogTimeoutMs ?? 10_000,
      ...config.modelCatalogAuthToken === undefined || config.modelCatalogAuthToken === ''
        ? {}
        : { authToken: config.modelCatalogAuthToken },
      ...config.modelCatalogAccessToken === undefined || config.modelCatalogAccessToken === ''
        ? {}
        : { accessToken: config.modelCatalogAccessToken },
      applyPolicy: (catalogKeys, metadata) => {
        // No policy means "withdraw": the relay returns to its build-time seed.
        if (catalogKeys === undefined) {
          ctx.emit('llm/model-exposure-policy', BIRDCODER_PROVIDER, null)
          return
        }
        ctx.emit('llm/model-exposure-policy', BIRDCODER_PROVIDER, {
          catalogKeys,
          revision: metadata.revision,
          updatedAt: metadata.updatedAt,
          source: metadata.source,
        })
      },
      log: (level, message, error) => {
        if (level === 'warn') ctx.logger.warn(message)
        else ctx.logger.info(message)
        if (error !== undefined) ctx.logger.warn(error)
      },
    })
  if (config.modelProviderConfigEnabled !== false) {
    const providerEndpoint = config.modelProviderConfigEndpoint ?? defaultModelProviderConfigEndpoint()
    let gatewayOrigin = ''
    try {
      gatewayOrigin = providerEndpoint.trim() === '' ? '' : new URL(providerEndpoint).origin
    } catch {
      gatewayOrigin = ''
    }
    ctx.inject(['piAiProviders'], (child) => {
      const registrar = new RemoteModelProviderRegistrar(child, {
        gatewayOrigin,
        credentialRef: String(ref),
        credentials: ctx.credentials,
        log: (level, message, error) => {
          if (level === 'warn') child.logger.warn(message)
          else child.logger.info(message)
          if (error !== undefined) child.logger.warn(error)
        },
      })
      const loader = new RemoteModelProviderConfigLoader({
        endpoint: providerEndpoint,
        documentFile: config.modelProviderConfigDocumentFile === undefined || config.modelProviderConfigDocumentFile === ''
          ? join(dirname(sessionFile), 'model-provider-config.json')
          : config.modelProviderConfigDocumentFile,
        sessionFile,
        relaySessionFile,
        cacheFile: join(dirname(stateFile), 'model-provider-config.cache.json'),
        pollIntervalMs: config.modelProviderConfigPollIntervalMs ?? 300_000,
        identityPollIntervalMs: config.modelProviderConfigIdentityPollIntervalMs ?? 2_000,
        timeoutMs: config.modelProviderConfigTimeoutMs ?? 10_000,
        modality: config.modelProviderConfigModality ?? 'text',
        ...config.modelProviderConfigAuthToken === undefined || config.modelProviderConfigAuthToken === ''
          ? {}
          : { authToken: config.modelProviderConfigAuthToken },
        ...config.modelProviderConfigAccessToken === undefined || config.modelProviderConfigAccessToken === ''
          ? {}
          : { accessToken: config.modelProviderConfigAccessToken },
        applyProviders: (providers) => { registrar.apply(providers) },
        log: (level, message, error) => {
          if (level === 'warn') child.logger.warn(message)
          else child.logger.info(message)
          if (error !== undefined) child.logger.warn(error)
        },
      })
      child.effect(() => {
        loader.start()
        return () => {
          loader.dispose()
          registrar.clear()
        }
      }, 'birdcoder-account: remote model providers')
    })
  }
  ctx.effect(() => {
    provisioner.start()
    catalogLoader?.start()
    // The client writes its mirrored session through the credential plane, so a
    // committed write there is the moment a browser sign-in becomes usable: a
    // poll-only Host would leave the first request after login without a key.
    // The relay key this controller mirrors back is a different reference, so
    // its own write does not re-enter this handler.
    const off = ctx.on('credentials/reference-updated', (updated) => {
      if (updated === sessionCredentialRef) void provisioner.refresh()
    })
    // The adapter plugin can mount after the first exposure publication; replay
    // it when the provider topology settles so load order cannot lose it.
    const offAdapters = ctx.on('llm/adapters-updated', () => catalogLoader?.republish())
    return () => { off(); offAdapters(); provisioner.dispose(); catalogLoader?.dispose() }
  }, 'birdcoder-account: IAM session reconciliation')
}
