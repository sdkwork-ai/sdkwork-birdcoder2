/**
 * The relay routes this build ships as catalog members.
 *
 * `sdkwork` and `birdcoder` are OpenAI-compatible relay services like
 * OpenRouter, at `https://api.sdkwork.com/v1` and `https://api.birdcoder.com/v1`.
 * Neither exists in the installed pi-ai catalog, and a route pi-ai does not
 * ship is normally declared per-deployment in `settings.yaml`, which would
 * leave both invisible on the Models page until someone wrote a profile by
 * hand. Shipping them here makes each one a catalog route for every downstream
 * reader: offered in the add-provider dropdown before any configuration,
 * activated by storing an API key, and served from a seed catalog.
 *
 * Each route speaks the OpenRouter wire dialect and seeds from the SDKWork
 * models catalog — every current general-purpose chat model the catalog offers,
 * in the catalog's own mainstream order, with the DeepSeek block first.
 * Deprecated, retired, hidden, and replaced catalog rows never seed, and neither
 * does a row the catalog keeps off code surfaces (`codingVisible: false`: OCR,
 * translation, role-play, character, live audio, or robotics), because a coding
 * picker must not offer a specialized endpoint as a general LLM. The seed module
 * is generated (`relay-models.generated.ts`, projected by
 * `scripts/generate-sdkwork-relay-models.mjs`), so a catalog bump refreshes
 * what the picker offers instead of leaving a hand-kept list behind. A seed
 * model borrows the wire facts and compatibility block of the same model in
 * the installed OpenRouter catalog when pi-ai describes it — under its own id,
 * or by composed display name when the installed catalog renamed the id — and
 * otherwise states only what the SDKWork catalog states. The endpoint's own
 * `GET /models` (the Models page "fetch models" action) remains the authority
 * on what a deployment actually serves.
 *
 * @module dsh-llm-pi-ai/relay
 */

import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'
import type { Api, ApiKeyAuth, Model, ModelCost, OpenAICompletionsCompat, Provider, ProviderStreams } from '@earendil-works/pi-ai'
import { RELAY_MODEL_PRESETS } from './relay-models.generated.ts'
import type { SdkworkRelayModelPreset } from './relay-models.generated.ts'
import { relayCatalogPolicy } from './relay-catalog-policy.ts'

export { RELAY_MODEL_CATALOG_VERSION } from './relay-models.generated.ts'

/**
 * Pricing for a seed model. The harness never reads pi-ai's cost metadata —
 * `replay.ts` zeroes it and no consumer reports spend — and the relay's own
 * prices are not the OpenRouter entry's, so the seed states no price rather
 * than borrowing a rate from another vendor.
 */
const NO_COST: ModelCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/**
 * Capacities a seed model falls back to when neither the SDKWork catalog nor
 * the installed pi-ai catalog states one. A catalog row without capacities is
 * still routable; these are the conservative window and output cap the relay
 * effectively served before the catalog stated them.
 */
const FALLBACK_CONTEXT_WINDOW = 128_000
const FALLBACK_MAX_TOKENS = 32_768

/**
 * How one vendor's OpenAI-compatible API expects the output cap and the
 * thinking switch. Every entry is read from that vendor's own published API
 * reference, not from a shared convention: these fields are exactly where the
 * OpenAI-compatible dialects diverge.
 */
interface VendorWireDialect {
  /** Body field carrying the output cap. */
  readonly maxTokensField: NonNullable<OpenAICompletionsCompat['maxTokensField']>
  /** pi-ai thinking dialect that emits this vendor's switch. */
  readonly thinkingFormat: NonNullable<OpenAICompletionsCompat['thinkingFormat']>
  /**
   * Whether the vendor requires `reasoning_content` on a replayed tool-calling
   * assistant message (DeepSeek's documented `tool_calls` rule, inherited by
   * the vendors that adopt its dialect).
   */
  readonly requiresReasoningContent: boolean
}

/**
 * Per-vendor wire dialects for the models a relay serves.
 *
 * A relay exists to stand in for a provider's own endpoint, so its request must
 * say what that endpoint's request says. pi-ai derives the dialect from the
 * base URL, and a relay host matches none of the vendors it knows — measured
 * across every vendor this build offers, that produced the same wrong shape for
 * all of them: `max_completion_tokens` plus a nested `reasoning` object.
 *
 * Two independent families carry the output cap:
 *
 * - `max_tokens` — DeepSeek, Alibaba, Zhipu, Moonshot, ByteDance, Tencent,
 *   StepFun, MiniMax. Alibaba's reference additionally lists
 *   `max_completion_tokens` among the parameters it *silently ignores*, which
 *   is the same silent fallback that truncates a turn at the gateway default.
 * - `max_completion_tokens` — OpenAI, xAI, Xiaomi MiMo.
 *
 * The thinking switch diverges further, and pi-ai carries a dialect for each:
 * `deepseek` writes `thinking: { type }` (+ `reasoning_effort` when supported)
 * for DeepSeek and Zhipu; `qwen` writes a top-level `enable_thinking` for
 * Alibaba; `openai` writes `reasoning_effort` for OpenAI, Tencent, StepFun and
 * xAI; `string-thinking` writes a top-level `thinking` string for Moonshot.
 * ByteDance and MiniMax expose no documented thinking switch on this door, so
 * they take `openai`, whose switch only appears when the model offers an effort
 * level — none is declared for them here.
 *
 * A vendor absent from this table (a model published after this build shipped)
 * takes {@link CONSERVATIVE_DIALECT}: the field and switch that every vendor
 * above accepts, so an unknown route degrades instead of silently dropping its
 * cap.
 */
const VENDOR_WIRE_DIALECTS: Readonly<Record<string, VendorWireDialect>> = {
  deepseek: { maxTokensField: 'max_tokens', thinkingFormat: 'deepseek', requiresReasoningContent: true },
  alibaba: { maxTokensField: 'max_tokens', thinkingFormat: 'qwen', requiresReasoningContent: false },
  zhipu: { maxTokensField: 'max_tokens', thinkingFormat: 'deepseek', requiresReasoningContent: false },
  moonshot: { maxTokensField: 'max_tokens', thinkingFormat: 'string-thinking', requiresReasoningContent: false },
  bytedance: { maxTokensField: 'max_tokens', thinkingFormat: 'openai', requiresReasoningContent: false },
  tencent: { maxTokensField: 'max_tokens', thinkingFormat: 'openai', requiresReasoningContent: false },
  stepfun: { maxTokensField: 'max_tokens', thinkingFormat: 'openai', requiresReasoningContent: false },
  minimax: { maxTokensField: 'max_tokens', thinkingFormat: 'openai', requiresReasoningContent: false },
  openai: { maxTokensField: 'max_completion_tokens', thinkingFormat: 'openai', requiresReasoningContent: false },
  xai: { maxTokensField: 'max_completion_tokens', thinkingFormat: 'openai', requiresReasoningContent: false },
  xiaomi: { maxTokensField: 'max_completion_tokens', thinkingFormat: 'openai', requiresReasoningContent: false },
  // LongCat documents `max_tokens` plus a top-level `thinking` switch.
  meituan: { maxTokensField: 'max_tokens', thinkingFormat: 'deepseek', requiresReasoningContent: false },
  // Qianfan's OpenAI-compatible mode documents `max_tokens` and no thinking field.
  baidu: { maxTokensField: 'max_tokens', thinkingFormat: 'openai', requiresReasoningContent: false },
}

/** The dialect for a vendor this build does not describe: the cap every vendor accepts. */
const CONSERVATIVE_DIALECT: VendorWireDialect = {
  maxTokensField: 'max_tokens',
  thinkingFormat: 'openai',
  requiresReasoningContent: false,
}

/**
 * The wire dialect for one relay model.
 * @param vendorCode - the model's sdkwork-models vendor code (`preset.vendorCode`).
 * @returns that vendor's dialect, or {@link CONSERVATIVE_DIALECT} when unknown.
 */
export function relayVendorDialect(vendorCode: string): VendorWireDialect {
  return VENDOR_WIRE_DIALECTS[vendorCode] ?? CONSERVATIVE_DIALECT
}

/**
 * The compat a relay model needs for one vendor, on the OpenAI face.
 *
 * `store` is an OpenAI platform request field; a relay has no store to honor, so
 * it stays off the wire for every vendor. The developer role is kept when the
 * vendor accepts it — the OpenAI family does; the DeepSeek-derived dialects use
 * `system`.
 *
 * @param vendorCode - the model's sdkwork-models vendor code.
 * @param api - the model's resolved wire protocol.
 * @returns the compat fields to force, or nothing for a protocol that takes none.
 */
function relayCompat(vendorCode: string | undefined, api: string): Readonly<Record<string, unknown>> {
  // The Anthropic face sends Anthropic Messages, whose compat type has neither
  // an output-cap field nor a thinking dialect to choose.
  if (api !== 'openai-completions') return {}
  const dialect = relayVendorDialect(vendorCode ?? '')
  const openAiFamily = dialect.maxTokensField === 'max_completion_tokens'
  return {
    maxTokensField: dialect.maxTokensField,
    thinkingFormat: dialect.thinkingFormat,
    ...dialect.requiresReasoningContent ? { requiresReasoningContentOnAssistantMessages: true } : {},
    supportsStore: false,
    ...openAiFamily ? {} : { supportsDeveloperRole: false },
  } satisfies OpenAICompletionsCompat
}

/** The `compat` a seed carries, or nothing — kept separate so `exactOptionalPropertyTypes` never sees `undefined`. */
type CompatField = { compat: NonNullable<Model<Api>['compat']> }

/**
 * The seed compat for one materialized relay model.
 * @param api - the model's own wire protocol, which decides whether a dialect applies at all.
 * @param vendorCode - the model's sdkwork-models vendor code, which decides the dialect.
 * @param borrowed - the installed entry the seed borrows from, when its compat applies.
 * @returns the `compat` field to spread in, or nothing.
 */
function seedCompat(
  api: string,
  vendorCode: string,
  borrowed: Model<Api> | undefined,
): CompatField | Record<string, never> {
  const relay = relayCompat(vendorCode, api)
  if (borrowed?.compat !== undefined) {
    return { compat: { ...borrowed.compat, ...relay } as CompatField['compat'] }
  }
  if (Object.keys(relay).length === 0) return {}
  return { compat: { ...relay } as CompatField['compat'] }
}

/**
 * The compat a harness-shipped relay model needs on one resolved protocol.
 *
 * Request resolution re-asserts this after every configured and inherited
 * switch, because a profile can repoint the route onto a protocol face the
 * seed did not speak, and a repoint starts from pi-ai's URL detection.
 * @param provider - provider route key.
 * @param api - the model's resolved wire protocol.
 * @param vendorCode - the model's sdkwork-models vendor code, when the catalog names one.
 * @returns the compat fields to force, or `undefined` for a route this build
 *   does not ship or a protocol that takes none.
 */
export function harnessRelayCompat(provider: string, api: string, vendorCode?: string): Readonly<Record<string, unknown>> | undefined {
  if (harnessRelay(provider) === undefined) return undefined
  const compat = relayCompat(vendorCode, api)
  return Object.keys(compat).length === 0 ? undefined : compat
}

/**
 * One harness-shipped relay route: an OpenAI-compatible gateway pi-ai's
 * catalog does not know, which this distribution ships anyway.
 */
export interface HarnessRelayEntry {
  /** Name shown by configuration surfaces once the route has a profile. */
  displayName: string
  /**
   * The relay's OpenAI-compatible endpoint, `https://<host>/v1`. The Chat
   * Completions and Responses faces speak here.
   */
  baseUrl: string
  /**
   * The relay's Anthropic Messages endpoint, `https://<host>/anthropic`.
   * Anthropic's SDK appends `/v1/messages`, so this is the base it takes.
   */
  anthropicBaseUrl: string
  /** Default wire protocol; every seed model starts on it. */
  api: string
  /** Seed models in picker order, projected from the SDKWork models catalog. */
  models: readonly SdkworkRelayModelPreset[]
}

/** The OpenAI Chat Completions protocol. */
const COMPLETIONS_API = 'openai-completions'

/** The Anthropic Messages protocol. */
const MESSAGES_API = 'anthropic-messages'

/**
 * The harness-shipped relay routes, keyed by provider route. Both seed from
 * the same SDKWork catalog projection; a deployment whose relay differs
 * overrides per profile. BirdCoder serves Anthropic Messages by default
 * because its gateway is built for Claude Code first; the OpenAI Responses
 * (Codex) and Chat Completions faces remain selectable through a profile's
 * `api`.
 */
const HARNESS_RELAYS: Readonly<Record<string, HarnessRelayEntry>> = {
  sdkwork: {
    displayName: 'SDKWork',
    baseUrl: 'https://api.sdkwork.com/v1',
    anthropicBaseUrl: 'https://api.sdkwork.com/anthropic',
    api: COMPLETIONS_API,
    models: RELAY_MODEL_PRESETS,
  },
  birdcoder: {
    displayName: 'BirdCoder',
    baseUrl: 'https://api.birdcoder.com/v1',
    anthropicBaseUrl: 'https://api.birdcoder.com/anthropic',
    api: MESSAGES_API,
    models: RELAY_MODEL_PRESETS,
  },
}

/**
 * The endpoint one protocol speaks on. The OpenAI faces use the relay's `/v1`
 * base unchanged, because their SDKs append `/chat/completions` or
 * `/responses`; Anthropic's SDK appends `/v1/messages`, so its base is the
 * sibling `/anthropic` endpoint.
 * @param entry - the harness relay route.
 * @param api - the wire protocol whose endpoint is wanted.
 * @returns the endpoint that protocol's SDK takes as its base URL.
 */
function protocolBase(entry: HarnessRelayEntry, api: string): string {
  return api === MESSAGES_API ? entry.anthropicBaseUrl : entry.baseUrl
}

/**
 * The endpoint one protocol of a harness-shipped relay speaks on.
 * @param provider - provider route key.
 * @param api - the wire protocol whose endpoint is wanted.
 * @returns that protocol's base URL, or `undefined` for a route the harness does not ship.
 */
export function harnessRelayBase(provider: string, api: string): string | undefined {
  const entry = harnessRelay(provider)
  return entry === undefined ? undefined : protocolBase(entry, api)
}

/**
 * Whether the gateway serves one relay model on its Anthropic face.
 *
 * The seed records two independent facts and both must agree: the protocol the
 * relay chose for this model, and the vendor's own declaration in
 * `vendor.json#/supportedProtocols`. Checking the declaration as well as the
 * derived protocol keeps a credential off an Anthropic face the vendor never
 * published — a model reached through an operator policy, an overridden
 * profile, or a catalog row whose protocol was repointed still has to pass the
 * vendor's own answer before anything is sent to `/anthropic`.
 * @param model - the resolved relay model.
 * @returns whether this model is served on Anthropic Messages.
 */
export function relayServesMessages(model: Model<Api>): boolean {
  if (model.api !== MESSAGES_API) return false
  const preset = relaySeedIndex().get(model.provider)?.get(model.id)
  // A model the seed does not describe has no vendor declaration to check; the
  // projected protocol is then the only answer available, and it already
  // required the prefix at construction.
  if (preset === undefined) return true
  return vendorPresets().get(model.id)?.supportsAnthropicMessages === true
}

let vendorPresetIndex: Map<string, SdkworkRelayModelPreset> | undefined

/**
 * Every projected catalog row by key, read once, so the vendor-declaration
 * check on a request path costs a map lookup rather than a scan.
 * @returns the catalog rows indexed by key.
 */
function vendorPresets(): Map<string, SdkworkRelayModelPreset> {
  vendorPresetIndex ??= new Map(RELAY_MODEL_PRESETS.map(preset => [preset.catalogKey, preset]))
  return vendorPresetIndex
}

/**
 * The protocols one relay request may present to the gateway, in the order the
 * relay tries them.
 *
 * The vendor decides the face. A model whose vendor publishes an
 * Anthropic-compatible Messages endpoint is asked there first; the only reason
 * to ask elsewhere is the credential, and that reason applies per request
 * rather than per route — an IAM token is not an API key, so a model that has
 * an Anthropic face retries on the OpenAI face only after that face refused
 * the credential, not pre-emptively.
 *
 * A model whose vendor publishes no Anthropic face has exactly one protocol.
 * @param model - the resolved relay model.
 * @returns the wire protocols to attempt, in order.
 */
export function relayProtocolChain(model: Model<Api>): readonly string[] {
  return relayServesMessages(model) ? [MESSAGES_API, COMPLETIONS_API] : [model.api]
}

/**
 * The same relay model on its OpenAI-compatible face.
 *
 * The OpenAI face carries none of the Anthropic compat block, so it needs the
 * vendor dialect restated for the OpenAI spelling of this model. The endpoint
 * is derived from the one the model already resolved to, never from the
 * shipped gateway: a profile that repoints the route at another host — a
 * staging gateway, a local mock, a self-hosted mirror — keeps that host, and
 * only the face changes.
 * @param model - the resolved relay model on its Anthropic face.
 * @param entry - the harness relay route the model belongs to.
 * @returns the model to retry on the OpenAI-compatible face.
 */
export function toOpenAiFace<E extends Model<Api>>(model: E, entry: HarnessRelayEntry): E {
  const vendorCode = model.id.includes('/') ? model.id.slice(0, model.id.indexOf('/')) : ''
  const compat = relayCompat(vendorCode, COMPLETIONS_API)
  return {
    ...model,
    api: COMPLETIONS_API,
    baseUrl: openAiFaceOf(model.baseUrl, entry),
    ...Object.keys(compat).length === 0
      ? { compat: undefined }
      : { compat: compat as NonNullable<Model<Api>['compat']> },
  } as E
}

/**
 * The OpenAI-compatible face of the gateway one Anthropic base URL points at.
 *
 * The two faces are siblings on one host: the Anthropic base is the gateway
 * prefix plus `/anthropic`, and the OpenAI base is the same prefix plus `/v1`.
 * Deriving it keeps whatever host the profile configured instead of silently
 * returning to the shipped gateway, and a base that is not the Anthropic face
 * — a repoint at some other endpoint entirely — is returned unchanged rather
 * than rewritten into a path it never had.
 * @param anthropicBase - the base URL the model resolved to on the Anthropic face.
 * @param entry - the harness relay route, whose shipped faces fall back only when the base carries no face.
 * @returns the OpenAI-compatible base URL on the same gateway.
 */
function openAiFaceOf(anthropicBase: string, entry: HarnessRelayEntry): string {
  const trimmed = anthropicBase.replace(/\/+$/u, '')
  const shipped = entry.anthropicBaseUrl.replace(/\/+$/u, '')
  const prefix = [.../^(.*)\/anthropic$/u.exec(trimmed) ?? /^(.*)\/apps\/anthropic$/u.exec(trimmed) ?? []][1]
  if (prefix !== undefined) return `${prefix}/v1`
  // The gateway states its own sibling; one that matches the shipped Anthropic
  // face resolves to the shipped OpenAI face, so no path is invented.
  if (trimmed === shipped) return entry.baseUrl
  return trimmed
}

/**
 * The harness-shipped relay entry for one route, when the harness ships one.
 * @param provider - provider route key.
 * @returns the relay entry, or `undefined` for a route the harness does not ship.
 */
export function harnessRelay(provider: string): HarnessRelayEntry | undefined {
  return HARNESS_RELAYS[provider]
}

/**
 * Every harness-shipped relay route key.
 * @returns the relay route keys in declaration order.
 */
export function harnessRelayIds(): readonly string[] {
  return Object.keys(HARNESS_RELAYS)
}

/**
 * Api-key auth for a route the harness authenticates itself. `Models` calls
 * this after the adapter has already resolved the route's credential, so a
 * missing key here is not this layer's failure: a named-but-unresolvable
 * reference has already failed the request with `MISSING_CREDENTIAL`, and a
 * route naming no credential at all is deliberately unauthenticated. Reporting
 * it as configured hands the decision to the protocol, which is where the
 * requirement actually lives — pi-ai's OpenAI-compatible implementation, for
 * one, still insists on a key or an `Authorization` header of its own.
 * @param name - display name used as the resolution's status label.
 * @returns the api-key auth for a harness-authenticated route.
 */
export function harnessApiKeyAuth(name: string): ApiKeyAuth {
  return {
    name,
    resolve: ({ credential }) => Promise.resolve({
      auth: credential?.key === undefined ? {} : { apiKey: credential.key },
      source: name,
    }),
  }
}

let seedSource: Map<string, Model<Api>> | undefined

/**
 * The installed OpenRouter catalog by model id, read once. A seed borrows the
 * wire facts this catalog records for the same model — compatibility
 * switches, thinking dispatch, image limits — when it describes one.
 * @returns the catalog models indexed by id.
 */
function openRouterCatalog(): Map<string, Model<Api>> {
  seedSource ??= new Map((getBuiltinModels('openrouter') as Model<Api>[]).map(model => [model.id, model]))
  return seedSource
}

/**
 * Vendor codes the installed OpenRouter catalog spells differently from the
 * SDKWork models catalog. A seed borrows facts by model id, so both spellings
 * are tried against the installed catalog.
 */
const OPENROUTER_VENDOR_ALIASES: Readonly<Record<string, readonly string[]>> = {
  alibaba: ['qwen'],
  moonshot: ['moonshotai'],
  xai: ['x-ai'],
  zhipu: ['z-ai'],
}

/**
 * Catalog keys the installed OpenRouter catalog may describe one SDKWork
 * catalog model under: the catalog's own `<vendor>/<modelId>`, each vendor
 * alias, and the dotted version spelling OpenRouter uses for hyphenated model
 * ids (`claude-opus-4-5` is `claude-opus-4.5` there).
 * @param preset - one SDKWork catalog row.
 * @returns candidate ids in preference order, without duplicates.
 */
function openRouterCandidates(preset: SdkworkRelayModelPreset): string[] {
  const dotted = /^(.*)-(\d+)$/u.exec(preset.modelId)
  const modelIds = dotted === null ? [preset.modelId] : [preset.modelId, `${dotted[1]}.${dotted[2]}`]
  const vendors = [preset.vendorCode, ...(OPENROUTER_VENDOR_ALIASES[preset.vendorCode] ?? [])]
  return [...new Set(vendors.flatMap(vendor => modelIds.map(id => `${vendor}/${id}`)))]
}

/**
 * The installed catalog entry describing one SDKWork catalog model, when
 * pi-ai knows it. That entry is the only source of the wire facts the SDKWork
 * catalog does not carry: compatibility switches, thinking dispatch, and
 * image limits. An id the installed catalog has renamed is matched by its
 * composed display name instead.
 * @param preset - one SDKWork catalog row.
 * @returns the borrowed entry, or `undefined` when pi-ai does not describe it.
 */
function borrowedSeed(preset: SdkworkRelayModelPreset): Model<Api> | undefined {
  const source = openRouterCatalog()
  for (const id of openRouterCandidates(preset)) {
    const model = source.get(id)
    if (model !== undefined) return model
  }
  return nameMatchedSeed(preset)
}

/**
 * The installed catalog entry carrying one SDKWork catalog model's wire facts
 * under a renamed id.
 *
 * The installed catalog sometimes spells the same model differently — the
 * SDKWork catalog's `deepseek/deepseek-flash` is OpenRouter's
 * `deepseek/deepseek-v4.1-flash` — so an id lookup misses and the seed would
 * lose the model's thinking dispatch. Fall back to the composed display name
 * (`<vendorName>: <displayName>`) inside the same vendor family, and accept it
 * only when exactly one entry claims that name.
 * @param preset - one SDKWork catalog row.
 * @returns the borrowed entry, or `undefined` when no single entry matches.
 */
function nameMatchedSeed(preset: SdkworkRelayModelPreset): Model<Api> | undefined {
  const wanted = `${preset.vendorName}: ${preset.displayName}`
  const vendors = [preset.vendorCode, ...(OPENROUTER_VENDOR_ALIASES[preset.vendorCode] ?? [])]
  let match: Model<Api> | undefined
  for (const model of openRouterCatalog().values()) {
    if (model.name !== wanted) continue
    if (!vendors.some(vendor => model.id.startsWith(`${vendor}/`))) continue
    if (match !== undefined) return undefined
    match = model
  }
  return match
}

/**
 * One borrowed entry without its `compat` block, which describes the protocol
 * that entry speaks and must not travel to a route speaking another one.
 * @param model - the borrowed installed entry.
 * @returns the entry's facts without `compat`.
 */
function withoutCompat(model: Model<Api>): Omit<Model<Api>, 'compat'> {
  const { compat: _compat, ...facts } = model
  return facts
}

/**
 * One seed model, stamped to the route. The SDKWork catalog owns the id, name,
 * and capacities; a borrowed pi-ai entry contributes the wire facts the
 * catalog omits. A model pi-ai does not describe still seeds — it just carries
 * no reasoning dispatch and no compatibility switches.
 * @param provider - harness relay route key.
 * @param entry - the harness relay route whose seeds to materialize.
 * @param preset - one catalog row.
 * @returns the route's seed model.
 */
function seedModel(provider: string, entry: HarnessRelayEntry, preset: SdkworkRelayModelPreset): Model<Api> {
  const borrowed = borrowedSeed(preset)
  // The model's own protocol, not the route's: a relay serves each vendor on
  // the face that vendor publishes, so the seed decides what its request says
  // and where it goes.
  const api = preset.api
  const compatApplies = borrowed !== undefined && borrowed.api === api
  return {
    ...(borrowed === undefined ? {} : compatApplies ? borrowed : withoutCompat(borrowed)),
    id: preset.catalogKey,
    name: `${preset.vendorName}: ${preset.displayName}`,
    provider,
    baseUrl: protocolBase(entry, api),
    api,
    input: preset.input.length > 0 ? [...preset.input] : (borrowed?.input ?? ['text']),
    cost: NO_COST,
    reasoning: borrowed?.reasoning ?? false,
    contextWindow: preset.contextWindow > 0
      ? preset.contextWindow
      : (borrowed?.contextWindow ?? FALLBACK_CONTEXT_WINDOW),
    maxTokens: preset.maxTokens > 0 ? preset.maxTokens : (borrowed?.maxTokens ?? FALLBACK_MAX_TOKENS),
    // A borrowed entry's compat describes OpenRouter's dialect, so the relay's
    // own vendor dialect is layered over it; a borrow from another protocol carries none.
    ...seedCompat(api, preset.vendorCode, compatApplies ? borrowed : undefined),
  }
}

let seedIndex: Map<string, Map<string, Model<Api>>> | undefined

/**
 * Every relay route's seed models by id, materialized once. The picker and
 * request resolution both read this index, so the generated catalog order is
 * what every surface shows.
 * @returns the seed models per route.
 */
function relaySeedIndex(): Map<string, Map<string, Model<Api>>> {
  seedIndex ??= new Map(Object.entries(HARNESS_RELAYS).map(([provider, entry]) => [
    provider,
    new Map(entry.models.map(preset => seedModel(provider, entry, preset)).map(model => [model.id, model])),
  ]))
  return seedIndex
}

let relayIndex: Map<string, Provider> | undefined

/**
 * One relay model for a catalog key the build-time seed does not describe.
 *
 * The operator can expose a model a vendor published after this build shipped,
 * so the runtime document may name an unknown key. A minimal relay entry keeps
 * that model selectable and routable without pretending to know
 * capacities nobody declared; the first request that exercises it fails with
 * the provider's own answer if the deployment does not serve it. Its catalog
 * key is `<vendorCode>/<modelId>`, so the vendor's wire dialect still applies.
 * A key no seed describes also carries no projected protocol, so it takes the
 * route's default face rather than inventing a vendor capability.
 * @param provider - harness relay route key.
 * @param entry - the harness relay route whose catalog is being materialized.
 * @param catalogKey - `<vendorCode>/<modelId>` key the document named.
 * @returns a minimal relay model for that key.
 */
function remoteSeedModel(provider: string, entry: HarnessRelayEntry, catalogKey: string): Model<Api> {
  const vendorCode = catalogKey.includes('/') ? catalogKey.slice(0, catalogKey.indexOf('/')) : ''
  return {
    id: catalogKey,
    name: catalogKey,
    provider,
    baseUrl: protocolBase(entry, entry.api),
    api: entry.api,
    input: ['text'],
    cost: NO_COST,
    reasoning: false,
    contextWindow: FALLBACK_CONTEXT_WINDOW,
    maxTokens: FALLBACK_MAX_TOKENS,
    ...seedCompat(entry.api, vendorCode, undefined),
  }
}

/**
 * One route's catalog after the operator policy, if one is published.
 *
 * The policy is an ordered allow-list: its order is the picker order, keys the
 * seed knows keep their seed facts, and keys it does not know become minimal
 * relay entries. No policy leaves the seed untouched; an empty policy is an
 * explicit "expose nothing" and returns an empty catalog.
 * @param provider - harness relay route key.
 * @param entry - the harness relay route.
 * @param seed - the route's build-time seed models by id.
 * @returns the effective catalog by id, in policy order.
 */
function policyModels(
  provider: string,
  entry: HarnessRelayEntry,
  seed: ReadonlyMap<string, Model<Api>>,
): Map<string, Model<Api>> {
  const policy = relayCatalogPolicy(provider)
  if (policy === undefined) return new Map(seed)
  const models = new Map<string, Model<Api>>()
  for (const catalogKey of policy.catalogKeys) {
    models.set(catalogKey, seed.get(catalogKey) ?? remoteSeedModel(provider, entry, catalogKey))
  }
  return models
}

/**
 * The stream implementation one relay model is dispatched to.
 *
 * A relay serves each vendor on the face that vendor publishes, so one route
 * carries more than one protocol and the model — not the route — decides which
 * implementation answers. An unrecognized protocol falls back to Chat
 * Completions, the face this build can always describe, rather than failing the
 * whole route: the vendor's own answer rejects a request it cannot serve.
 * @param api - the model's wire protocol.
 * @returns the pi-ai protocol implementation that speaks it.
 */
function relayStreams(api: string): ProviderStreams {
  return api === MESSAGES_API ? anthropicMessagesApi() : openAICompletionsApi()
}

/**
 * The harness-shipped relay providers by route, constructed once. A harness
 * route is a catalog route for every downstream reader — provider construction
 * reuses this provider exactly as it reuses an installed one — so it mirrors
 * the installed providers' shape with the api-key method the harness resolves
 * itself.
 * @returns the harness relay provider index.
 */
function relayProviders(): Map<string, Provider> {
  relayIndex ??= new Map<string, Provider>(Object.entries(HARNESS_RELAYS).map(([provider, entry]) => {
    // pi-ai dispatches every request through the model's own `api`, so this
    // provider must answer for whichever protocol that model names. A profile
    // repointing the whole route at one protocol stays expressible: it rewrites
    // each model's `api` before this provider is reached.
    return [provider, {
      id: provider,
      name: entry.displayName,
      baseUrl: protocolBase(entry, entry.api),
      auth: { apiKey: harnessApiKeyAuth(entry.displayName) },
      // Read through the policy seam on every call: the operator's exposure
      // document can change without rebuilding this provider.
      getModels: () => [...(harnessModels(provider)?.values() ?? [])],
      stream: (model, context, options) => relayStreams(model.api).stream(model, context, options),
      streamSimple: (model, context, options) => relayStreams(model.api).streamSimple(model, context, options),
    }]
  }))
  return relayIndex
}

/**
 * The harness-shipped relay provider for one route, when the harness ships one.
 * @param provider - provider route key.
 * @returns the relay provider, or `undefined` for a route the harness does not ship.
 */
export function harnessProvider(provider: string): Provider | undefined {
  if (harnessRelay(provider) === undefined) return undefined
  return relayProviders().get(provider)
}

/**
 * The harness-shipped relay models for one route, when the harness ships one.
 *
 * The build-time seed stays the base catalog; a published operator policy
 * replaces its ordering and membership. The returned map is a fresh copy, so a
 * caller may keep it while a later publication changes the route's catalog.
 * @param provider - provider route key.
 * @returns the effective models by id in presentation order (seed order without
 *   a policy), or `undefined` for a route the harness does not ship.
 */
export function harnessModels(provider: string): Map<string, Model<Api>> | undefined {
  const seed = relaySeedIndex().get(provider)
  if (seed === undefined) return undefined
  const entry = harnessRelay(provider)
  if (entry === undefined) return new Map(seed)
  return policyModels(provider, entry, seed)
}
