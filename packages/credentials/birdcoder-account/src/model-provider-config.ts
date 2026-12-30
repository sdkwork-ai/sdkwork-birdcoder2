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

import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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

/** Modality surface a provider document exposes; `text` is the LLM chat surface. */
export type ModelProviderModality = 'text' | 'image' | 'video' | 'audio' | 'music'

/** Default modality requested from the provider document. */
export const DEFAULT_MODEL_PROVIDER_MODALITY: ModelProviderModality = 'text'

/** One request passed to a model-provider document retriever. */
export interface ModelProviderConfigRequest {
  /** Modality query parameter; omitted requests every modality. */
  readonly modality?: ModelProviderModality
}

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
  request?: ModelProviderConfigRequest,
) => Promise<unknown>

interface SdkModelProviderConfigApi {
  retrieve(params?: { readonly modality?: ModelProviderModality }): Promise<unknown>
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
  /** Upstream supplier id encoded in the organization `ok-` key; `0` is the organization pool. */
  readonly upstreamId: string
  /** Organization-scoped `ok-` gateway API key for this provider route. */
  readonly apiKey: string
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
  /**
   * Absolute path of the Host-readable relay credential projection; defaults
   * to `relay-session.json` beside the durable session.
   */
  readonly relaySessionFile?: string
  /** Explicit credential overriding the session's auth token. */
  readonly authToken?: string
  /** Explicit credential overriding the session's access token. */
  readonly accessToken?: string
  /** Absolute path the last accepted document is persisted to. */
  readonly cacheFile: string
  /** Refresh interval; `0` leaves only the initial and manual refreshes. */
  readonly pollIntervalMs: number
  /**
   * How often to watch the login identity and projected document for changes;
   * `0` or absent disables the watcher. Identity or projection changes
   * invalidate or refresh immediately instead of waiting for the poll.
   */
  readonly identityPollIntervalMs?: number
  /** Per-request timeout. */
  readonly timeoutMs: number
  /**
   * Modality surface whose models the provider document should expose.
   * Defaults to `text` (LLM chat models); `all` or an empty value requests
   * every modality.
   */
  readonly modality?: string
  /** Applies the provider list; an empty list withdraws remote providers. */
  readonly applyProviders: (providers: readonly RemoteModelProvider[]) => void | Promise<void>
  /** Diagnostic sink. */
  readonly log?: ModelCatalogLog
  /** Clock, for tests. */
  readonly now?: () => Date
  /** File reader, for tests. */
  readonly readFile?: (path: string) => string
  /** Transport, for tests; defaults to the generated Cloud Router app SDK. */
  readonly retrieve?: ModelProviderConfigRetriever
}

/** Login identity a document, cache entry, or projection belongs to. */
interface ModelProviderScope {
  readonly loginScope: 'ORGANIZATION'
  readonly tenantId: string
  readonly organizationId: string
  readonly userId: string
  readonly sessionId: string
}

interface CacheFile {
  readonly version: 1
  /** Login identity this cached document belongs to. */
  readonly scope: ModelProviderScope
  /** Modality surface this cached document was requested for. */
  readonly modality: string
  readonly savedAt: string
  readonly document: RemoteModelProviderConfig
}

/** Login scope resolved from the session or its Host-readable relay projection. */
type SessionObservation =
  | {
    readonly kind: 'organization'
    readonly scope: ModelProviderScope
    readonly tokens: ModelCatalogSessionTokens | undefined
  }
  | { readonly kind: 'non-organization' }
  | { readonly kind: 'signed-out' }

type ProjectedDocumentRead =
  | { readonly kind: 'missing' }
  | { readonly kind: 'failed'; readonly error: unknown }
  | {
    readonly kind: 'document'
    readonly scope: ModelProviderScope | undefined
    readonly document: RemoteModelProviderConfig
  }

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function member(value: object, key: string): unknown {
  return (value as Record<string, unknown>)[key]
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return isObject(value) ? value : undefined
}

function textMember(value: object | undefined, camelKey: string, snakeKey: string): string {
  if (value === undefined) return ''
  const raw = member(value, camelKey) ?? member(value, snakeKey)
  if (typeof raw === 'string') return raw.trim()
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  return ''
}

function buildScope(input: {
  readonly loginScope: string
  readonly tenantId: string
  readonly organizationId: string
  readonly userId: string
  readonly sessionId: string
}): ModelProviderScope | undefined {
  let loginScope = input.loginScope.trim().toUpperCase()
  if (loginScope === '') {
    loginScope = input.organizationId !== '' && input.organizationId !== '0' ? 'ORGANIZATION' : 'UNKNOWN'
  }
  if (loginScope !== 'ORGANIZATION') return undefined
  if (input.organizationId === '' || input.organizationId === '0') return undefined
  return {
    loginScope: 'ORGANIZATION',
    tenantId: input.tenantId,
    organizationId: input.organizationId,
    userId: input.userId,
    sessionId: input.sessionId,
  }
}

function scopeFromSessionRecord(session: Record<string, unknown>): ModelProviderScope | undefined {
  const context = recordOf(member(session, 'context'))
  const user = recordOf(member(session, 'user'))
  return buildScope({
    loginScope: textMember(context, 'loginScope', 'login_scope'),
    tenantId: textMember(context, 'tenantId', 'tenant_id'),
    organizationId: textMember(context, 'organizationId', 'organization_id'),
    userId: textMember(context, 'userId', 'user_id') || textMember(user, 'id', 'userId'),
    sessionId: textMember(session, 'sessionId', 'session_id') || textMember(context, 'sessionId', 'session_id'),
  })
}

function scopeFromScopeObject(value: unknown): ModelProviderScope | undefined {
  const scope = recordOf(value)
  if (scope === undefined) return undefined
  const loginScope = textMember(scope, 'loginScope', 'login_scope').toUpperCase()
  if (loginScope !== 'ORGANIZATION') return undefined
  return buildScope({
    loginScope,
    tenantId: textMember(scope, 'tenantId', 'tenant_id'),
    organizationId: textMember(scope, 'organizationId', 'organization_id'),
    userId: textMember(scope, 'userId', 'user_id'),
    sessionId: textMember(scope, 'sessionId', 'session_id'),
  })
}

function sameScope(left: ModelProviderScope, right: ModelProviderScope): boolean {
  return left.tenantId === right.tenantId
    && left.organizationId === right.organizationId
    && left.userId === right.userId
    && left.sessionId === right.sessionId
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
 * Normalize a configured modality selector. `llm` aliases `text`; `all` and
 * an empty value request every modality.
 * @param value - configured modality.
 * @returns the normalized selector.
 * @throws ModelProviderConfigError when the modality is not supported.
 */
export function normalizeModelProviderModality(
  value: string | undefined,
): ModelProviderModality | 'all' {
  const normalized = (value ?? DEFAULT_MODEL_PROVIDER_MODALITY).trim().toLowerCase()
  if (normalized === '' || normalized === 'all') return 'all'
  if (normalized === 'llm') return 'text'
  if (normalized === 'text' || normalized === 'image' || normalized === 'video'
    || normalized === 'audio' || normalized === 'music') {
    return normalized
  }
  throw new ModelProviderConfigError(`unsupported model provider modality: ${value}`)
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
  return async (tokens, request) => {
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
    return request?.modality === undefined
      ? client.ai.modelProviderConfig.retrieve()
      : client.ai.modelProviderConfig.retrieve({ modality: request.modality })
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
    const apiKey = optionalText(member(raw, 'apiKey'), 'apiKey', 128)
    const upstreamId = parseRemoteProviderUpstreamId(raw, provider, apiKey)
    providers.push({
      provider,
      providerCode: optionalText(member(raw, 'providerCode'), 'providerCode', 128) || provider,
      displayName: optionalText(member(raw, 'displayName'), 'displayName', 200) || provider,
      supplierType: optionalText(member(raw, 'supplierType'), 'supplierType', 32) || 'relay',
      protocol: optionalText(member(raw, 'protocol'), 'protocol', 64) || 'openai_chat_completions',
      api: optionalText(member(raw, 'api'), 'api', 64) || 'openai-completions',
      sortOrder: typeof sortOrder === 'number' && Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
      upstreamId,
      apiKey,
      models,
    })
  }
  providers.sort((left, right) => left.sortOrder - right.sortOrder || left.provider.localeCompare(right.provider))
  return { schemaVersion, version, updatedAt, providers }
}

function parseRemoteProviderUpstreamId(
  raw: object,
  provider: string,
  apiKey: string,
): string {
  const declared = optionalText(member(raw, 'upstreamId'), 'upstreamId', 32)
  if (declared !== '' && !/^(0|[1-9][0-9]*)$/u.test(declared)) {
    throw new ModelProviderConfigError(`model provider ${provider} has an invalid upstreamId`)
  }
  if (apiKey === '') {
    return declared === '' ? '0' : declared
  }
  const match = /^ok-(0|[1-9][0-9]*)-[A-Za-z0-9_-]+$/u.exec(apiKey)
  if (match === null) {
    throw new ModelProviderConfigError(`model provider ${provider} has an invalid ok- apiKey`)
  }
  const encodedUpstreamId = match[1] as string
  if (declared !== '' && declared !== encodedUpstreamId) {
    throw new ModelProviderConfigError(
      `model provider ${provider} apiKey upstream id does not match upstreamId`,
    )
  }
  return encodedUpstreamId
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
  private readonly relaySessionFile: string
  private readonly modality: ModelProviderModality | 'all'
  private readonly retrieve: ModelProviderConfigRetriever | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private identityTimer: ReturnType<typeof setInterval> | undefined
  private inflight: Promise<ModelProviderConfigLoadResult> | undefined
  private pendingRefresh = false
  private lastWatchSignature: string | undefined
  private generation = 0
  private disposed = false
  private hydrated = false
  private hydrateTask: Promise<void> = Promise.resolve()
  private scope: ModelProviderScope | undefined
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
    this.relaySessionFile = options.relaySessionFile
      ?? join(dirname(options.sessionFile), 'relay-session.json')
    this.modality = normalizeModelProviderModality(options.modality)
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

  /** Refresh once and install the poll and identity-watch timers. */
  start(): void {
    if (this.disposed) return
    this.lastWatchSignature = this.watchSignature()
    void this.refresh()
    if (this.options.pollIntervalMs > 0) {
      this.timer = setInterval(() => { void this.refresh() }, this.options.pollIntervalMs)
      this.timer.unref()
    }
    const watchIntervalMs = this.options.identityPollIntervalMs ?? 0
    if (watchIntervalMs > 0) {
      this.identityTimer = setInterval(() => { this.watchIdentity() }, watchIntervalMs)
      this.identityTimer.unref()
    }
  }

  /** Stop polling. Applied providers stay registered. */
  stop(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer)
      this.timer = undefined
    }
    if (this.identityTimer !== undefined) {
      clearInterval(this.identityTimer)
      this.identityTimer = undefined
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
    if (this.inflight === undefined) {
      const attempt = this.run().finally(() => {
        if (this.inflight === attempt) this.inflight = undefined
        if (this.pendingRefresh && !this.disposed) {
          this.pendingRefresh = false
          void this.refresh()
        }
      })
      this.inflight = attempt
    } else {
      this.syncIdentityNow()
    }
    return this.inflight
  }

  /** Schedule a refresh after the current attempt, if one is running. */
  private requestRefresh(): void {
    if (this.disposed) return
    if (this.inflight !== undefined) {
      this.pendingRefresh = true
      this.syncIdentityNow()
      return
    }
    void this.refresh()
  }

  /**
   * Apply a login identity change synchronously while an earlier refresh is
   * still awaiting the network, so old providers never stay visible after a
   * switch to another user, organization, or TENANT login.
   */
  private syncIdentityNow(): void {
    const session = this.observeSession()
    if (session.kind === 'non-organization') {
      if (this.scope !== undefined || this.applied !== undefined || this.state !== 'organization-required') {
        this.invalidate('organization-required')
      }
      return
    }
    if (session.kind === 'signed-out') {
      if (this.scope !== undefined || this.applied !== undefined || this.state !== 'signed-out') {
        this.invalidate('signed-out')
      }
      return
    }
    if (this.scope === undefined || !sameScope(this.scope, session.scope)) {
      this.activateScope(session.scope)
    }
  }

  /** Cheap signature of login identity plus projected document metadata. */
  private watchSignature(): string {
    const session = this.observeSession()
    const identity = session.kind === 'organization'
      ? JSON.stringify([
        session.scope.tenantId,
        session.scope.organizationId,
        session.scope.userId,
        session.scope.sessionId,
      ])
      : session.kind
    let projection = ''
    if (this.options.documentFile !== '') {
      try {
        const stat = statSync(this.options.documentFile)
        projection = `${stat.mtimeMs}:${stat.size}`
      } catch {
        projection = 'missing'
      }
    }
    return `${identity}|${projection}`
  }

  /** Refresh at once when the login identity or projected document changed. */
  private watchIdentity(): void {
    if (this.disposed) return
    const next = this.watchSignature()
    if (this.lastWatchSignature === undefined) {
      this.lastWatchSignature = next
      return
    }
    if (next === this.lastWatchSignature) return
    this.lastWatchSignature = next
    this.requestRefresh()
  }

  /** Resolve the current login scope from the readable session or relay projection. */
  private observeSession(): SessionObservation {
    let text: string
    try {
      text = this.readFile(this.options.sessionFile)
    } catch {
      return { kind: 'signed-out' }
    }
    if (text.length > MAX_SESSION_BYTES) return { kind: 'signed-out' }
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return { kind: 'signed-out' }
    }
    if (!isObject(value)) return { kind: 'signed-out' }
    if (member(value, 'encrypted') === true) return this.observeRelaySession()
    const authToken = typeof member(value, 'authToken') === 'string'
      ? (member(value, 'authToken') as string).trim()
      : ''
    const accessToken = typeof member(value, 'accessToken') === 'string'
      ? (member(value, 'accessToken') as string).trim()
      : ''
    const scope = scopeFromSessionRecord(value)
    if (scope !== undefined) {
      if (authToken === '' || accessToken === '') return { kind: 'signed-out' }
      return {
        kind: 'organization',
        scope,
        tokens: { authToken, accessToken },
      }
    }
    if (authToken !== '' || accessToken !== '' || member(value, 'context') !== undefined
      || member(value, 'user') !== undefined || member(value, 'sessionId') !== undefined) {
      return { kind: 'non-organization' }
    }
    return { kind: 'signed-out' }
  }

  /** Resolve the login identity projected beside an encrypted durable session. */
  private observeRelaySession(): SessionObservation {
    let text: string
    try {
      text = this.readFile(this.relaySessionFile)
    } catch {
      return { kind: 'signed-out' }
    }
    if (text.length > MAX_SESSION_BYTES) return { kind: 'signed-out' }
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return { kind: 'signed-out' }
    }
    if (!isObject(value) || member(value, 'version') !== 1) return { kind: 'signed-out' }
    const authToken = typeof member(value, 'authToken') === 'string'
      ? (member(value, 'authToken') as string).trim()
      : ''
    if (authToken === '') return { kind: 'signed-out' }
    const rawScope = member(value, 'scope')
    if (!isObject(rawScope)) return { kind: 'signed-out' }
    const scope = scopeFromScopeObject(rawScope)
    if (scope === undefined) return { kind: 'non-organization' }
    return { kind: 'organization', scope, tokens: undefined }
  }

  /** Switch the accepted login identity, withdrawing providers and cache from another scope. */
  private activateScope(scope: ModelProviderScope): void {
    if (this.scope !== undefined && sameScope(this.scope, scope)) {
      if (!this.hydrated) this.hydrate(scope)
      return
    }
    const switching = this.scope !== undefined
    if (this.applied !== undefined && this.applied.providers.length > 0) {
      void this.applyProviders([]).catch((error: unknown) => {
        this.options.log?.('warn', 'birdcoder-account: could not withdraw remote providers', error)
      })
    }
    this.applied = undefined
    this.hydrated = false
    this.scope = scope
    this.generation += 1
    if (switching) this.removeCacheFile()
    this.hydrate(scope)
  }

  /** Withdraw remote providers and cached data when the login cannot read organization configuration. */
  private invalidate(state: ModelProviderConfigLoadState): void {
    this.generation += 1
    if (this.applied !== undefined && this.applied.providers.length > 0) {
      void this.applyProviders([]).catch((error: unknown) => {
        this.options.log?.('warn', 'birdcoder-account: could not withdraw remote providers', error)
      })
    }
    this.applied = undefined
    this.hydrated = false
    this.scope = undefined
    this.removeCacheFile()
    this.state = state
  }

  /** Read and apply the persisted cache for the current login identity. */
  private hydrate(scope: ModelProviderScope): void {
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
      if (!isObject(value) || member(value, 'version') !== 1) {
        this.removeCacheFile()
        return
      }
      const cachedScope = scopeFromScopeObject(member(value, 'scope'))
      if (cachedScope === undefined || !sameScope(cachedScope, scope)) {
        this.removeCacheFile()
        return
      }
      if (member(value, 'modality') !== this.modality) {
        this.removeCacheFile()
        return
      }
      const document = parseRemoteModelProviderConfig(documentMember(value))
      this.hydrateTask = this.applyDocument(document).catch((error: unknown) => {
        this.options.log?.('warn', 'birdcoder-account: could not apply cached model providers', error)
      })
    } catch (error) {
      this.options.log?.('warn', 'birdcoder-account: persisted model provider configuration is unusable', error)
      this.removeCacheFile()
    }
  }

  private async run(): Promise<ModelProviderConfigLoadResult> {
    this.lastCheckedAt = this.now().toISOString()
    const session = this.observeSession()
    if (session.kind === 'non-organization') {
      this.invalidate('organization-required')
      return { status: 'skipped', reason: 'organization-required' }
    }
    if (session.kind === 'signed-out') {
      this.invalidate('signed-out')
      return { status: 'skipped', reason: 'no-token' }
    }
    const scope = session.scope
    this.activateScope(scope)
    await this.hydrateTask

    if (this.options.documentFile !== '') {
      const projected = this.readProjectedDocument()
      if (projected.kind === 'failed') {
        this.options.log?.('warn', 'birdcoder-account: projected model provider configuration is invalid', projected.error)
        return this.fail(
          'model_provider_config.invalid_document',
          projected.error instanceof Error ? projected.error : new Error(String(projected.error)),
        )
      }
      if (projected.kind === 'document' && projected.scope !== undefined && sameScope(projected.scope, scope)) {
        return await this.acceptDocument(projected.document, scope)
      }
    }

    const retriever = this.retrieve
    if (retriever === undefined) {
      return { status: 'skipped', reason: 'disabled' }
    }
    const tokens = this.resolveTokens(session.tokens)
    if (tokens === undefined) {
      if (this.applied === undefined) this.state = 'degraded'
      else if (this.state === 'idle') this.state = 'current'
      return { status: 'skipped', reason: 'no-token' }
    }

    const generation = this.generation
    this.state = 'applying'
    let raw: unknown
    try {
      raw = await retriever(
        tokens,
        this.modality === 'all' ? undefined : { modality: this.modality },
      )
    } catch (error) {
      const latest = this.observeSession()
      if (generation !== this.generation || latest.kind !== 'organization' || !sameScope(latest.scope, scope)) {
        this.pendingRefresh = true
        return { status: 'skipped', reason: latest.kind === 'non-organization' ? 'organization-required' : 'no-session' }
      }
      return this.fail(this.classifyError(error), error)
    }

    const latest = this.observeSession()
    if (generation !== this.generation || latest.kind !== 'organization' || !sameScope(latest.scope, scope)) {
      this.pendingRefresh = true
      return { status: 'skipped', reason: latest.kind === 'non-organization' ? 'organization-required' : 'no-session' }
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
    return await this.acceptDocument(document, scope)
  }

  private async acceptDocument(
    document: RemoteModelProviderConfig,
    scope: ModelProviderScope,
  ): Promise<ModelProviderConfigLoadResult> {
    if (this.applied !== undefined && !isNewerDocument(document, this.applied)) {
      this.state = 'not-modified'
      this.lastErrorCode = undefined
      this.lastErrorMessage = undefined
      return { status: 'not-modified', version: this.applied.version }
    }
    await this.applyDocument(document)
    this.lastSyncedAt = this.now().toISOString()
    this.lastErrorCode = undefined
    this.lastErrorMessage = undefined
    this.state = 'current'
    this.persist(document, scope)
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
      if (!isObject(parsed) || member(parsed, 'version') !== 1) {
        throw new Error('projected model provider configuration has an unsupported version')
      }
      const scope = scopeFromScopeObject(member(parsed, 'scope'))
      const rawModality = member(parsed, 'modality')
      const projectedModality = rawModality === undefined
        ? 'all'
        : normalizeModelProviderModality(
          typeof rawModality === 'string' ? rawModality : String(rawModality),
        )
      if (projectedModality !== this.modality) return { kind: 'missing' }
      return {
        kind: 'document',
        scope,
        document: parseRemoteModelProviderConfig(documentMember(parsed)),
      }
    } catch (error) {
      return { kind: 'failed', error }
    }
  }

  private resolveTokens(sessionTokens: ModelCatalogSessionTokens | undefined): ModelCatalogSessionTokens | undefined {
    if (this.options.authToken !== undefined && this.options.accessToken !== undefined
      && this.options.authToken !== '' && this.options.accessToken !== '') {
      return { authToken: this.options.authToken, accessToken: this.options.accessToken }
    }
    return sessionTokens
  }

  private async applyDocument(document: RemoteModelProviderConfig): Promise<void> {
    this.applied = document
    await this.applyProviders(document.providers)
  }

  private async applyProviders(providers: readonly RemoteModelProvider[]): Promise<void> {
    await this.options.applyProviders(providers)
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

  private persist(document: RemoteModelProviderConfig, scope: ModelProviderScope): void {
    const payload: CacheFile = {
      version: 1,
      scope,
      modality: this.modality,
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

  private removeCacheFile(): void {
    try { rmSync(this.options.cacheFile, { force: true }) } catch { /* best-effort cleanup */ }
    try { rmSync(`${this.options.cacheFile}.tmp`, { force: true }) } catch { /* best-effort cleanup */ }
  }
}

/**
 * Default endpoint origin helper for the plugin configuration.
 * @returns the absolute app-api URL for the default relay origin.
 */
export function defaultModelProviderConfigEndpoint(): string {
  return modelProviderConfigEndpoint(DEFAULT_RELAY_ORIGIN)
}
