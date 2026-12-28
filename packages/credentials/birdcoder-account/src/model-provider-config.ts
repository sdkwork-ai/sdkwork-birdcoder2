/**
 * Remote model-provider configuration for local pi-ai provider routes.
 *
 * The operator's enterprise model system publishes the organization's enabled
 * upstream providers through the Cloud Router app-api. Each provider lists the
 * models loaded from its upstream `/v1/models` catalog so the local Host can
 * register one pi-ai provider route per upstream and the conversation model
 * picker shows every enabled upstream's models.
 *
 * The server document overrides local provider profiles for the same route
 * while it is reachable. A last-known-good copy is cached atomically; a later
 * response is applied only when its content version changed and its update
 * time did not move backwards, so a stale server or offline launch never
 * replaces the local catalog.
 *
 * @module @deepseek-ai/dsh-birdcoder-account/model-provider-config
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  DEFAULT_RELAY_ORIGIN,
  type ModelCatalogLog,
  type ModelCatalogSessionTokens,
} from './model-catalog.ts'

/** Schema version this module accepts from the server. */
export const MODEL_PROVIDER_CONFIG_SCHEMA_VERSION = '1.0.0'

/** Supported schema major. */
export const SUPPORTED_MODEL_PROVIDER_SCHEMA_MAJOR = 1

/** Default app-api path of the model-provider configuration. */
export const MODEL_PROVIDER_CONFIG_PATH = '/app/v3/api/ai/model_provider_config'

/** Options for the generated Cloud Router app SDK retriever. */
export interface ModelProviderConfigSdkOptions {
  /** Gateway origin (`https://api.birdcoder.com`). */
  readonly origin: string
  /** Per-request timeout in milliseconds. */
  readonly timeoutMs: number
}

/** Result of one SDK read of the model-provider document. */
export type ModelProviderConfigRetriever = (
  tokens: ModelCatalogSessionTokens,
) => Promise<unknown>

interface SdkModelProviderConfigApi {
  retrieve(): Promise<unknown>
}

interface SdkAppClient {
  readonly ai: {
    readonly modelProviderConfig: SdkModelProviderConfigApi
  }
}

interface SdkCreateClientOptions {
  readonly baseUrl: string
  readonly authToken: string
  readonly accessToken: string
  readonly timeout: number
}

interface CloudRouterAppSdkModule {
  readonly createClient?: (options: SdkCreateClientOptions) => SdkAppClient
}

const CLOUD_ROUTER_APP_SDK = '@sdkwork/cloudrouter-app-sdk'

const MAX_PROVIDERS = 64
const MAX_MODELS_PER_PROVIDER = 2_000
const MAX_FIELD_LENGTH = 256
const MAX_SESSION_BYTES = 1024 * 1024

/** One model offered by an upstream provider. */
export interface RemoteModelProviderModel {
  /** Catalog key / wire model id. */
  readonly id: string
  /** Display name in the picker. */
  readonly name: string
  /** Vendor code. */
  readonly vendorCode: string
  /** Vendor-local model id. */
  readonly modelId: string
}

/** One upstream provider projected into a local provider route. */
export interface RemoteModelProvider {
  /** Stable provider route key. */
  readonly provider: string
  /** Upstream supplier code. */
  readonly providerCode: string
  /** Display label shown by model selection surfaces. */
  readonly displayName: string
  /** Supplier type (`official` or `relay`). */
  readonly supplierType: string
  /** Supplier protocol code. */
  readonly protocol: string
  /** Wire protocol name understood by the local pi-ai adapter. */
  readonly api: string
  /** Presentation order. */
  readonly sortOrder: number
  /** Models served by this provider. */
  readonly models: readonly RemoteModelProviderModel[]
}

/** Validated server model-provider configuration document. */
export interface RemoteModelProviderConfig {
  /** Contract schema version. */
  readonly schemaVersion: string
  /** Content-addressed document version. */
  readonly version: string
  /** Source change timestamp (RFC 3339). */
  readonly updatedAt: string
  /** Enabled upstream providers in presentation order. */
  readonly providers: readonly RemoteModelProvider[]
}

/** A document that failed validation. */
export class ModelProviderConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ModelProviderConfigError'
  }
}

/** Refresh outcome. */
export type ModelProviderConfigLoadResult =
  | { readonly status: 'applied'; readonly version: string; readonly providerCount: number; readonly modelCount: number }
  | { readonly status: 'not-modified'; readonly version: string }
  | { readonly status: 'skipped'; readonly reason: 'disabled' | 'no-session' | 'no-token' | 'organization-required' }
  | { readonly status: 'failed'; readonly code: ModelProviderConfigErrorCode; readonly message: string }

/** Stable failure codes. */
export type ModelProviderConfigErrorCode =
  | 'model_provider_config.invalid_document'
  | 'model_provider_config.unauthorized'
  | 'model_provider_config.forbidden'
  | 'model_provider_config.unavailable'
  | 'model_provider_config.transport_failed'

/** Load lifecycle state. */
export type ModelProviderConfigLoadState =
  | 'idle'
  | 'applying'
  | 'current'
  | 'not-modified'
  | 'degraded'
  | 'unavailable'
  | 'signed-out'
  | 'organization-required'

/** Diagnostics reported to surfaces. */
export interface ModelProviderConfigStatus {
  readonly state: ModelProviderConfigLoadState
  readonly version?: string
  readonly updatedAt?: string
  readonly providerCount: number
  readonly lastCheckedAt?: string
  readonly lastSyncedAt?: string
  readonly lastErrorCode?: ModelProviderConfigErrorCode
  readonly lastErrorMessage?: string
}

/** Options for {@link RemoteModelProviderConfigLoader}. */
export interface RemoteModelProviderConfigLoaderOptions {
  /** Full app-api endpoint URL; empty disables the remote SDK path. */
  readonly endpoint: string
  /** Absolute path of a pre-fetched document projected by the desktop shell. */
  readonly documentFile: string
  /** Absolute path of the complete IAM session, when readable. */
  readonly sessionFile: string
  /** Explicit credential overriding the session's auth token. */
  readonly authToken?: string
  /** Explicit credential overriding the session's access token. */
  readonly accessToken?: string
  /** Absolute path the last accepted document is persisted to. */
  readonly cacheFile: string
  /** Refresh interval; `0` leaves only the initial and manual refreshes. */
  readonly pollIntervalMs: number
  /** Per-request timeout. */
  readonly timeoutMs: number
  /** Applies the provider list; an empty list withdraws remote providers. */
  readonly applyProviders: (providers: readonly RemoteModelProvider[]) => void
  /** Diagnostic sink. */
  readonly log?: ModelCatalogLog
  /** Clock, for tests. */
  readonly now?: () => Date
  /** File reader, for tests. */
  readonly readFile?: (path: string) => string
  /** Transport, for tests; defaults to the generated Cloud Router app SDK. */
  readonly retrieve?: ModelProviderConfigRetriever
}

interface CacheFile {
  readonly version: 1
  /** Organization scope this cached document belongs to. */
  readonly organizationId: string
  readonly savedAt: string
  readonly document: RemoteModelProviderConfig
}

/** Organization login resolved from a readable session file. */
type SessionObservation =
  | {
    readonly kind: 'organization'
    readonly organizationId: string
    readonly tokens: ModelCatalogSessionTokens
  }
  | { readonly kind: 'non-organization' }
  /** Encrypted or otherwise opaque session file; the shell writes the projection. */
  | { readonly kind: 'opaque' }
  | { readonly kind: 'signed-out' }

type ProjectedDocumentRead =
  | { readonly kind: 'missing' }
  | { readonly kind: 'failed'; readonly error: unknown }
  | {
    readonly kind: 'document'
    readonly organizationId: string | undefined
    readonly document: RemoteModelProviderConfig
  }

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function member(value: object, key: string): unknown {
  return (value as Record<string, unknown>)[key]
}

function textMember(value: object, camelKey: string, snakeKey: string): string {
  const raw = member(value, camelKey) ?? member(value, snakeKey)
  if (typeof raw === 'string') return raw.trim()
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  return ''
}

/**
 * Resolve the organization id carried by an IAM login context. Only a
 * non-zero organization scope is accepted; a tenant login resolves to
 * `undefined`.
 * @param context - session `context` value.
 * @returns the organization id, or `undefined` for a tenant or missing scope.
 */
function organizationScopeFromContext(context: unknown): string | undefined {
  if (!isObject(context)) return undefined
  const scope = textMember(context, 'loginScope', 'login_scope').toUpperCase()
  if (scope === 'TENANT') return undefined
  const organizationId = textMember(context, 'organizationId', 'organization_id')
  if (organizationId === '' || organizationId === '0') return undefined
  if (scope !== '' && scope !== 'ORGANIZATION') return undefined
  return organizationId
}

function requiredText(value: unknown, field: string, maxLength = MAX_FIELD_LENGTH): string {
  if (typeof value !== 'string') {
    throw new ModelProviderConfigError(`model provider configuration is missing ${field}`)
  }
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw new ModelProviderConfigError(`model provider configuration has an invalid ${field}`)
  }
  return trimmed
}

function optionalText(value: unknown, field: string, maxLength = MAX_FIELD_LENGTH): string {
  if (value === undefined || value === null) return ''
  return requiredText(value, field, maxLength)
}

/**
 * Resolve the app-api endpoint for a relay origin.
 * @param origin - relay origin such as `https://api.birdcoder.com`.
 * @returns the absolute configuration URL.
 */
export function modelProviderConfigEndpoint(origin: string): string {
  return `${origin.replace(/\/+$/u, '')}${MODEL_PROVIDER_CONFIG_PATH}`
}

/**
 * Build the default SDK retriever for one gateway origin.
 * @param options - gateway origin and per-request timeout.
 * @returns a retriever that calls `ai.modelProviderConfig.retrieve`.
 */
export function createModelProviderConfigRetriever(
  options: ModelProviderConfigSdkOptions,
): ModelProviderConfigRetriever {
  const origin = options.origin.replace(/\/+$/u, '')
  if (origin === '') throw new Error('model provider configuration needs a gateway origin')
  return async (tokens) => {
    const module = await import(CLOUD_ROUTER_APP_SDK) as CloudRouterAppSdkModule
    if (typeof module.createClient !== 'function') {
      throw new Error('the Cloud Router app SDK does not expose createClient')
    }
    const client = module.createClient({
      baseUrl: origin,
      authToken: tokens.authToken,
      accessToken: tokens.accessToken,
      timeout: options.timeoutMs,
    })
    return client.ai.modelProviderConfig.retrieve()
  }
}

/**
 * Parse and validate one server document.
 * @param value - parsed JSON or SDK value.
 * @returns the validated document.
 * @throws ModelProviderConfigError when the document is not readable.
 */
export function parseRemoteModelProviderConfig(value: unknown): RemoteModelProviderConfig {
  if (!isObject(value)) throw new ModelProviderConfigError('model provider configuration is not an object')
  const schemaVersion = typeof member(value, 'schemaVersion') === 'string'
    ? (member(value, 'schemaVersion') as string).trim()
    : MODEL_PROVIDER_CONFIG_SCHEMA_VERSION
  const major = Number(schemaVersion.split('.')[0])
  if (!Number.isInteger(major) || major > SUPPORTED_MODEL_PROVIDER_SCHEMA_MAJOR) {
    throw new ModelProviderConfigError(`unsupported model provider schema version: ${schemaVersion}`)
  }
  const version = requiredText(member(value, 'version'), 'version', 128)
  const updatedAt = requiredText(member(value, 'updatedAt'), 'updatedAt', 64)
  const rawProviders = member(value, 'providers')
  if (!Array.isArray(rawProviders)) {
    throw new ModelProviderConfigError('model provider configuration has no providers array')
  }
  if (rawProviders.length > MAX_PROVIDERS) {
    throw new ModelProviderConfigError('model provider configuration has too many providers')
  }
  const seenProviders = new Set<string>()
  const providers: RemoteModelProvider[] = []
  for (const raw of rawProviders) {
    if (!isObject(raw)) throw new ModelProviderConfigError('model provider entry is not an object')
    const provider = requiredText(member(raw, 'provider'), 'provider', 160)
    if (seenProviders.has(provider)) {
      throw new ModelProviderConfigError(`model provider configuration repeats provider ${provider}`)
    }
    seenProviders.add(provider)
    const rawModels = member(raw, 'models')
    if (!Array.isArray(rawModels)) {
      throw new ModelProviderConfigError(`model provider ${provider} has no models array`)
    }
    if (rawModels.length > MAX_MODELS_PER_PROVIDER) {
      throw new ModelProviderConfigError(`model provider ${provider} lists too many models`)
    }
    const seenModels = new Set<string>()
    const models: RemoteModelProviderModel[] = []
    for (const rawModel of rawModels) {
      if (!isObject(rawModel)) throw new ModelProviderConfigError(`model provider ${provider} has an invalid model`)
      const id = requiredText(member(rawModel, 'id'), 'model.id')
      if (seenModels.has(id)) {
        throw new ModelProviderConfigError(`model provider ${provider} repeats model ${id}`)
      }
      seenModels.add(id)
      const vendorCode = optionalText(member(rawModel, 'vendorCode'), 'model.vendorCode', 64)
      const modelId = optionalText(member(rawModel, 'modelId'), 'model.modelId')
      models.push({
        id,
        name: optionalText(member(rawModel, 'name'), 'model.name') || id,
        vendorCode,
        modelId: modelId || id,
      })
    }
    const sortOrder = member(raw, 'sortOrder')
    providers.push({
      provider,
      providerCode: optionalText(member(raw, 'providerCode'), 'providerCode', 128) || provider,
      displayName: optionalText(member(raw, 'displayName'), 'displayName', 200) || provider,
      supplierType: optionalText(member(raw, 'supplierType'), 'supplierType', 32) || 'relay',
      protocol: optionalText(member(raw, 'protocol'), 'protocol', 64) || 'openai_chat_completions',
      api: optionalText(member(raw, 'api'), 'api', 64) || 'openai-completions',
      sortOrder: typeof sortOrder === 'number' && Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
      models,
    })
  }
  providers.sort((left, right) => left.sortOrder - right.sortOrder || left.provider.localeCompare(right.provider))
  return { schemaVersion, version, updatedAt, providers }
}

function documentMember(value: unknown): unknown {
  if (isObject(value) && isObject(member(value, 'document'))) return member(value, 'document')
  return value
}

function isNewerDocument(incoming: RemoteModelProviderConfig, current: RemoteModelProviderConfig): boolean {
  if (incoming.version === current.version) return false
  const incomingTime = Date.parse(incoming.updatedAt)
  const currentTime = Date.parse(current.updatedAt)
  if (Number.isFinite(incomingTime) && Number.isFinite(currentTime)) {
    if (incomingTime < currentTime) return false
  }
  return true
}

/**
 * Loads, version-compares, caches, and publishes the remote provider list.
 */
export class RemoteModelProviderConfigLoader {
  private readonly options: RemoteModelProviderConfigLoaderOptions
  private readonly now: () => Date
  private readonly readFile: (path: string) => string
  private readonly retrieve: ModelProviderConfigRetriever | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private inflight: Promise<ModelProviderConfigLoadResult> | undefined
  private disposed = false
  private hydrated = false
  private organizationId: string | undefined
  private applied: RemoteModelProviderConfig | undefined
  private state: ModelProviderConfigLoadState = 'idle'
  private lastCheckedAt: string | undefined
  private lastSyncedAt: string | undefined
  private lastErrorCode: ModelProviderConfigErrorCode | undefined
  private lastErrorMessage: string | undefined

  constructor(options: RemoteModelProviderConfigLoaderOptions) {
    this.options = options
    this.now = options.now ?? (() => new Date())
    this.readFile = options.readFile ?? (path => readFileSync(path, 'utf8'))
    const endpoint = options.endpoint.trim()
    if (options.retrieve !== undefined) {
      this.retrieve = options.retrieve
    } else if (endpoint !== '') {
      let origin: string
      try {
        origin = new URL(endpoint).origin
      } catch {
        origin = ''
      }
      if (origin !== '') {
        this.retrieve = createModelProviderConfigRetriever({ origin, timeoutMs: options.timeoutMs })
      }
    }
  }

  /**
   * Current synchronization diagnostics.
   * @returns the loader state, applied version, provider count, and last error.
   */
  status(): ModelProviderConfigStatus {
    return {
      state: this.state,
      ...(this.applied === undefined ? {} : {
        version: this.applied.version,
        updatedAt: this.applied.updatedAt,
      }),
      providerCount: this.applied?.providers.length ?? 0,
      ...(this.lastCheckedAt === undefined ? {} : { lastCheckedAt: this.lastCheckedAt }),
      ...(this.lastSyncedAt === undefined ? {} : { lastSyncedAt: this.lastSyncedAt }),
      ...(this.lastErrorCode === undefined ? {} : { lastErrorCode: this.lastErrorCode }),
      ...(this.lastErrorMessage === undefined ? {} : { lastErrorMessage: this.lastErrorMessage }),
    }
  }

  /** Refresh once and install the poll timer. */
  start(): void {
    if (this.disposed) return
    void this.refresh()
    if (this.options.pollIntervalMs > 0) {
      this.timer = setInterval(() => { void this.refresh() }, this.options.pollIntervalMs)
      this.timer.unref()
    }
  }

  /** Stop polling. Applied providers stay registered. */
  stop(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  /** Stop polling and release resources. */
  dispose(): void {
    this.stop()
    this.disposed = true
  }

  /**
   * Run one refresh; concurrent callers share the same attempt.
   * @returns the attempt outcome.
   */
  refresh(): Promise<ModelProviderConfigLoadResult> {
    if (this.disposed) return Promise.resolve({ status: 'skipped', reason: 'disabled' })
    this.inflight ??= this.run().finally(() => { this.inflight = undefined })
    return this.inflight
  }

  /** Resolve the current login scope from the readable session file. */
  private observeSession(): SessionObservation {
    let text: string
    try {
      text = this.readFile(this.options.sessionFile)
    } catch {
      return { kind: 'signed-out' }
    }
    if (text.length > MAX_SESSION_BYTES) return { kind: 'opaque' }
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return { kind: 'opaque' }
    }
    if (!isObject(value)) return { kind: 'opaque' }
    if (member(value, 'encrypted') === true) return { kind: 'opaque' }
    const authToken = typeof member(value, 'authToken') === 'string'
      ? (member(value, 'authToken') as string).trim()
      : ''
    const accessToken = typeof member(value, 'accessToken') === 'string'
      ? (member(value, 'accessToken') as string).trim()
      : ''
    const context = member(value, 'context')
    const organizationId = organizationScopeFromContext(context)
    if (organizationId === undefined) {
      if (authToken === '' && accessToken === '') {
        return isObject(context) ? { kind: 'non-organization' } : { kind: 'signed-out' }
      }
      return { kind: 'non-organization' }
    }
    if (authToken === '' || accessToken === '') return { kind: 'signed-out' }
    return {
      kind: 'organization',
      organizationId,
      tokens: { authToken, accessToken },
    }
  }

  /** Switch the accepted organization, withdrawing providers and cache from another scope. */
  private activateOrganization(organizationId: string): void {
    if (this.organizationId === organizationId) {
      if (!this.hydrated) this.hydrate(organizationId)
      return
    }
    if (this.applied !== undefined && this.applied.providers.length > 0) {
      this.applyProviders([])
    }
    this.applied = undefined
    this.hydrated = false
    this.organizationId = organizationId
    this.hydrate(organizationId)
  }

  /** Withdraw remote providers when the current login cannot read organization configuration. */
  private withdrawProviders(state: ModelProviderConfigLoadState): void {
    if (this.applied !== undefined && this.applied.providers.length > 0) {
      this.applyProviders([])
    }
    this.applied = undefined
    this.hydrated = false
    this.organizationId = undefined
    this.state = state
  }

  /** Read and apply the persisted cache for one organization before network activity. */
  private hydrate(organizationId: string): void {
    if (this.hydrated) return
    this.hydrated = true
    let text: string
    try {
      text = this.readFile(this.options.cacheFile)
    } catch {
      return
    }
    try {
      const value: unknown = JSON.parse(text)
      if (!isObject(value) || member(value, 'version') !== 1) return
      if (textMember(value, 'organizationId', 'organization_id') !== organizationId) return
      const document = parseRemoteModelProviderConfig(documentMember(value))
      this.applyDocument(document)
    } catch (error) {
      this.options.log?.('warn', 'birdcoder-account: persisted model provider configuration is unusable', error)
    }
  }

  private async run(): Promise<ModelProviderConfigLoadResult> {
    this.lastCheckedAt = this.now().toISOString()
    const session = this.observeSession()
    if (session.kind === 'non-organization') {
      this.withdrawProviders('organization-required')
      return { status: 'skipped', reason: 'organization-required' }
    }
    if (session.kind === 'signed-out') {
      this.withdrawProviders('signed-out')
      return { status: 'skipped', reason: 'no-token' }
    }
    const sessionOrganizationId = session.kind === 'organization' ? session.organizationId : undefined

    if (this.options.documentFile !== '') {
      const projected = this.readProjectedDocument()
      if (projected.kind === 'failed') {
        this.options.log?.('warn', 'birdcoder-account: projected model provider configuration is invalid', projected.error)
        return this.fail(
          'model_provider_config.invalid_document',
          projected.error instanceof Error ? projected.error : new Error(String(projected.error)),
        )
      }
      if (projected.kind === 'document') {
        const projectedOrganizationId = projected.organizationId
        const sameOrganization = projectedOrganizationId === undefined
          || sessionOrganizationId === undefined
          || projectedOrganizationId === sessionOrganizationId
        if (sameOrganization) {
          const organizationId = projectedOrganizationId ?? sessionOrganizationId
          if (organizationId !== undefined) {
            this.activateOrganization(organizationId)
            return this.acceptDocument(projected.document, organizationId)
          }
        }
      }
    }

    if (session.kind !== 'organization') {
      this.withdrawProviders('organization-required')
      return { status: 'skipped', reason: 'no-session' }
    }
    const organizationId = session.organizationId
    this.activateOrganization(organizationId)

    const retriever = this.retrieve
    if (retriever === undefined) {
      return { status: 'skipped', reason: 'disabled' }
    }
    const tokens = this.resolveTokens(session.tokens)
    this.state = 'applying'
    let raw: unknown
    try {
      raw = await retriever(tokens)
    } catch (error) {
      return this.fail(this.classifyError(error), error)
    }

    let document: RemoteModelProviderConfig
    try {
      document = parseRemoteModelProviderConfig(raw)
    } catch (error) {
      this.options.log?.('warn', 'birdcoder-account: model provider configuration is invalid', error)
      return this.fail(
        'model_provider_config.invalid_document',
        error instanceof Error ? error : new Error(String(error)),
      )
    }
    return this.acceptDocument(document, organizationId)
  }

  private acceptDocument(
    document: RemoteModelProviderConfig,
    organizationId: string,
  ): ModelProviderConfigLoadResult {
    if (this.applied !== undefined && !isNewerDocument(document, this.applied)) {
      this.state = 'not-modified'
      this.lastErrorCode = undefined
      this.lastErrorMessage = undefined
      return { status: 'not-modified', version: this.applied.version }
    }
    this.applyDocument(document)
    this.lastSyncedAt = this.now().toISOString()
    this.lastErrorCode = undefined
    this.lastErrorMessage = undefined
    this.state = 'current'
    this.persist(document, organizationId)
    return {
      status: 'applied',
      version: document.version,
      providerCount: document.providers.length,
      modelCount: document.providers.reduce((count, provider) => count + provider.models.length, 0),
    }
  }

  /** Read a shell-projected document when present. */
  private readProjectedDocument(): ProjectedDocumentRead {
    let text: string
    try {
      text = this.readFile(this.options.documentFile)
    } catch {
      return { kind: 'missing' }
    }
    try {
      const parsed: unknown = JSON.parse(text)
      const organizationId = isObject(parsed)
        ? textMember(parsed, 'organizationId', 'organization_id')
        : ''
      return {
        kind: 'document',
        organizationId: organizationId === '' ? undefined : organizationId,
        document: parseRemoteModelProviderConfig(documentMember(parsed)),
      }
    } catch (error) {
      return { kind: 'failed', error }
    }
  }

  private resolveTokens(sessionTokens: ModelCatalogSessionTokens): ModelCatalogSessionTokens {
    if (this.options.authToken !== undefined && this.options.accessToken !== undefined
      && this.options.authToken !== '' && this.options.accessToken !== '') {
      return { authToken: this.options.authToken, accessToken: this.options.accessToken }
    }
    return sessionTokens
  }

  private applyDocument(document: RemoteModelProviderConfig): void {
    this.applied = document
    this.applyProviders(document.providers)
  }

  private applyProviders(providers: readonly RemoteModelProvider[]): void {
    this.options.applyProviders(providers)
  }

  private fail(code: ModelProviderConfigErrorCode, error: unknown): ModelProviderConfigLoadResult {
    const message = error instanceof Error ? error.message : String(error)
    this.lastErrorCode = code
    this.lastErrorMessage = message
    this.state = code === 'model_provider_config.transport_failed' || code === 'model_provider_config.unavailable'
      ? 'unavailable'
      : 'degraded'
    this.options.log?.('warn', `birdcoder-account: model provider configuration load failed: ${message}`)
    return { status: 'failed', code, message }
  }

  private classifyError(error: unknown): ModelProviderConfigErrorCode {
    const candidates: unknown[] = [error]
    if (isObject(error)) {
      candidates.push(member(error, 'problem'), member(error, 'cause'), member(error, 'response'))
    }
    for (const candidate of candidates) {
      if (!isObject(candidate)) continue
      const status = member(candidate, 'status') ?? member(candidate, 'httpStatus')
      const code = typeof member(candidate, 'code') === 'string' ? member(candidate, 'code') as string : ''
      if (status === 401 || code === 'UNAUTHORIZED' || code === 'TOKEN_EXPIRED' || code === 'TOKEN_INVALID') {
        return 'model_provider_config.unauthorized'
      }
      if (status === 403 || code === 'FORBIDDEN') return 'model_provider_config.forbidden'
      if (status === 404 || status === 429 || (typeof status === 'number' && status >= 500)) {
        return 'model_provider_config.unavailable'
      }
    }
    return 'model_provider_config.transport_failed'
  }

  private persist(document: RemoteModelProviderConfig, organizationId: string): void {
    const payload: CacheFile = {
      version: 1,
      organizationId,
      savedAt: this.now().toISOString(),
      document,
    }
    const temporary = `${this.options.cacheFile}.tmp`
    try {
      mkdirSync(dirname(this.options.cacheFile), { recursive: true })
      writeFileSync(temporary, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 })
      renameSync(temporary, this.options.cacheFile)
    } catch (error) {
      try { rmSync(temporary, { force: true }) } catch { /* best-effort cleanup */ }
      this.options.log?.('warn', 'birdcoder-account: could not persist model provider configuration', error)
    }
  }
}

/**
 * Default endpoint origin helper for the plugin configuration.
 * @returns the absolute app-api URL for the default relay origin.
 */
export function defaultModelProviderConfigEndpoint(): string {
  return modelProviderConfigEndpoint(DEFAULT_RELAY_ORIGIN)
}
