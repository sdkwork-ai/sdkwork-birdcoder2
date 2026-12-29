/**
 * Expert authoring through the shared managed-agent creation flow.
 *
 * BirdCoder's remote-expert flow creates an expert in `sdkwork-agents`. An
 * expert is an ordinary managed agent stamped with the expert-catalog identity
 * (`EXPERTS_CATALOG_SPEC.md` section 3): `agent.expert.<slug>` identity,
 * `manifest.domain = 'experts'`, the `expert` block with its division, the
 * delivery kind (`conversation` / `local-execution`), the runtime descriptor
 * and — for a local agent — the zip archive distribution. The payload matches
 * `sdkwork-enterprise-admin`'s `createExpert` flow so an expert created from
 * either surface is the same managed agent and is summonable in the market.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/expertCreation
 */

import { normalizeMarketError } from './marketErrors.ts'
import type { ManagedAgentRecord } from './managedAgents.ts'

/** Supported local Harness engines, aligned with `sdkwork-agents`. */
const LOCAL_ENGINES: Readonly<Record<string, {
  label: string
  implementationKind: 'process-adapter' | 'protocol-adapter'
  archiveRef: string
  entrypoint: string
}>> = {
  openclaw: {
    label: 'OpenClaw',
    implementationKind: 'process-adapter',
    archiveRef: 'archive.sdkwork.openclaw',
    entrypoint: 'openclaw/manifest.json',
  },
  workbuddy: {
    label: 'WorkBuddy',
    implementationKind: 'process-adapter',
    archiveRef: 'archive.sdkwork.workbuddy',
    entrypoint: 'workbuddy/manifest.json',
  },
  codex: {
    label: 'Codex CLI',
    implementationKind: 'protocol-adapter',
    archiveRef: 'archive.sdkwork.codex-cli',
    entrypoint: 'codex/manifest.json',
  },
  'claude-code': {
    label: 'Claude Code',
    implementationKind: 'protocol-adapter',
    archiveRef: 'archive.sdkwork.claude-code',
    entrypoint: 'claude-code/manifest.json',
  },
  'gemini-cli': {
    label: 'Gemini CLI',
    implementationKind: 'protocol-adapter',
    archiveRef: 'archive.sdkwork.gemini-cli',
    entrypoint: 'gemini-cli/manifest.json',
  },
  opencode: {
    label: 'OpenCode',
    implementationKind: 'protocol-adapter',
    archiveRef: 'archive.sdkwork.opencode',
    entrypoint: 'opencode/manifest.json',
  },
  hermes: {
    label: 'Hermes',
    implementationKind: 'process-adapter',
    archiveRef: 'archive.sdkwork.hermes-agent',
    entrypoint: 'hermes/manifest.json',
  },
  'deepseek-harness': {
    label: 'DeepSeek Harness',
    implementationKind: 'protocol-adapter',
    archiveRef: 'archive.sdkwork.deepseek-harness',
    entrypoint: 'deepseek-harness/manifest.json',
  },
}

export const DEFAULT_EXPERT_LOCAL_ENGINE = 'openclaw'
const DEFAULT_EXPERT_DIVISION = 'specialized'
const EXPERT_SLUG_ATTEMPTS = 5

/** One authored agent configuration as the shared creation flow hands it over. */
export interface ExpertCreationConfig {
  id?: string
  name: string
  description: string
  avatar?: string
  type?: 'normal' | 'independent'
  visibility?: string
  agentKind?: 'conversation' | 'local-execution'
  runtimeEngine?: string
  distribution?: Record<string, unknown> | null
  categoryId?: string
  systemPrompt?: string
  model?: string
  temperature?: number
  memoryEnabled?: boolean
  debugMode?: boolean
  jsonMode?: boolean
  suggestedPrompts?: string[]
  knowledgeBaseIds?: string[]
  toolIds?: string[]
  skillIds?: string[]
  voiceIds?: string[]
  welcomeMessage?: string
  allowedRoleCodes?: string[]
  executionRoute?: 'in_process' | 'cloud' | 'host'
}

/** Minimal Agents App SDK slice used for expert writes. */
export interface ExpertCreationClient {
  ai: {
    agents: {
      create(body: Record<string, unknown>, ...rest: unknown[]): Promise<unknown>
      update(agentId: string, body: Record<string, unknown>, ...rest: unknown[]): Promise<unknown>
      retrieve(agentId: string, ...rest: unknown[]): Promise<unknown>
    }
  }
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function errorStatus(error: unknown): number | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const candidate = error as {
    status?: unknown
    statusCode?: unknown
    httpStatus?: unknown
    code?: unknown
    problem?: { status?: unknown }
    response?: { status?: unknown }
  }
  const raw = candidate.status
    ?? candidate.statusCode
    ?? candidate.httpStatus
    ?? candidate.problem?.status
    ?? candidate.response?.status
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw
  if (typeof raw === 'string' && /^\d{3}$/u.test(raw.trim())) return Number(raw.trim())
  if (typeof candidate.code === 'string') {
    const code = candidate.code.trim().toUpperCase()
    if (code === 'CONFLICT') return 409
    if (code === 'NOT_FOUND') return 404
  }
  return undefined
}

function randomToken(): string {
  const cryptoApi = globalThis.crypto as { randomUUID?: () => string } | undefined
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID().replace(/-/gu, '').slice(0, 16)
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`.slice(0, 16)
}

/**
 * Generate one expert slug: a name-derived token plus 16 hex characters of
 * entropy (64 bits), matching the enterprise-admin creation flow.
 * @param name - the display name entered in the basic-information dialog.
 * @returns the slug used in `agent.expert.<slug>` and `expert-<slug>`.
 */
export function generateExpertSlug(name: string): string {
  const token = name.trim().toLowerCase().replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '').slice(0, 40).replace(/-+$/gu, '')
  const base = /^[a-z]/u.test(token) ? token : 'expert'
  return `${base}-${randomToken()}`
}

/** Normalize a selected category code to the expert division vocabulary. */
export function expertDivisionFor(categoryId: string | undefined, _kind: 'conversation' | 'local-execution'): string {
  const raw = (categoryId ?? '').trim().toLowerCase().replace(/^expert-/u, '')
  if (raw !== '' && raw !== 'local-execution') return raw
  return DEFAULT_EXPERT_DIVISION
}

function localEngineConfig(engineId: string | undefined) {
  const id = engineId !== undefined && LOCAL_ENGINES[engineId] !== undefined
    ? engineId
    : DEFAULT_EXPERT_LOCAL_ENGINE
  const engine = LOCAL_ENGINES[id]
  if (engine === undefined) throw new Error(`Unsupported local expert engine: ${id}`)
  return { id, ...engine }
}

function conversationRuntime() {
  return {
    family: 'rig',
    engine: 'rig',
    implementation_kind: 'typed-local-provider',
    implementation_type: 'rig-rust',
    provider_id: 'provider.rig.rust',
    capabilities: ['model.chat', 'tool.invoke', 'knowledge.retrieve', 'memory.retrieve', 'session.resume'],
  }
}

function localRuntime(engineId: string) {
  const engine = localEngineConfig(engineId)
  return {
    family: 'harness',
    engine: engine.id,
    protocol: 'harness.agent.runtime.v1',
    implementation_kind: engine.implementationKind,
    implementation_type: 'custom',
    provider_id: 'provider.harness.local',
    capabilities: ['tool.invoke', 'shell.exec', 'file.read', 'file.write', 'process.manage', 'session.resume'],
  }
}

function localDistribution(engineId: string, supplied?: Record<string, unknown> | null) {
  const engine = localEngineConfig(engineId)
  const base = {
    kind: 'archive',
    format: 'zip',
    archiveRef: engine.archiveRef,
    version: '1.0.0',
    entrypoint: engine.entrypoint,
    installMode: 'extract',
    checksum: null,
  }
  if (supplied === undefined || supplied === null) return base
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(supplied)) {
    // The shared editor normalizes absent archive fields to undefined;
    // serialization drops them, so they must not erase the catalog defaults.
    if (value !== undefined) merged[key] = value
  }
  if (textOf(merged.entrypoint) === '') merged.entrypoint = engine.entrypoint
  if (textOf(merged.archiveRef) === '') merged.archiveRef = engine.archiveRef
  return merged
}

function managementProfileOf(config: ExpertCreationConfig, categoryCode: string, kind: 'conversation' | 'local-execution') {
  const profile: Record<string, unknown> = {
    categoryId: categoryCode,
    suggestedPrompts: Array.isArray(config.suggestedPrompts) ? [...config.suggestedPrompts] : [],
  }
  if (textOf(config.avatar) !== '') profile.avatar = config.avatar
  if (config.type !== undefined) profile.type = config.type
  if (kind === 'local-execution') profile.executionRoute = 'host'
  else if (config.executionRoute !== undefined) profile.executionRoute = config.executionRoute
  if (config.model !== undefined) profile.model = config.model
  if (config.temperature !== undefined) profile.temperature = config.temperature
  if (config.memoryEnabled !== undefined) profile.memoryEnabled = config.memoryEnabled
  if (config.debugMode !== undefined) profile.debugMode = config.debugMode
  if (config.jsonMode !== undefined) profile.jsonMode = config.jsonMode
  if (config.systemPrompt !== undefined) profile.systemPrompt = config.systemPrompt
  if (config.welcomeMessage !== undefined) profile.welcomeMessage = config.welcomeMessage
  if (config.knowledgeBaseIds !== undefined) profile.knowledgeBaseIds = [...config.knowledgeBaseIds]
  if (config.toolIds !== undefined) profile.toolIds = [...config.toolIds]
  if (config.skillIds !== undefined) profile.skillIds = [...config.skillIds]
  if (config.voiceIds !== undefined) profile.voiceIds = [...config.voiceIds]
  return profile
}

/**
 * Build the expert identity and manifest shared by create and update.
 * @param config - the creation-flow values.
 * @param slug - the expert slug.
 * @returns the manifest, category code, kind, engine and implementation fields.
 */
export function expertIdentityFor(config: ExpertCreationConfig, slug: string) {
  const kind: 'conversation' | 'local-execution' = config.agentKind === 'local-execution'
    ? 'local-execution'
    : 'conversation'
  const division = expertDivisionFor(config.categoryId, kind)
  const categoryCode = `expert-${division}`
  const engine = localEngineConfig(config.runtimeEngine)
  const runtime = kind === 'local-execution' ? localRuntime(engine.id) : conversationRuntime()
  const distribution = kind === 'local-execution'
    ? localDistribution(engine.id, config.distribution)
    : undefined
  const agentId = `agent.expert.${slug}`
  const name = config.name.trim()
  const description = config.description.trim()
  const manifest: Record<string, unknown> = {
    schema_version: '1.0.0',
    manifest_type: 'agent',
    agent_id: agentId,
    name: agentId,
    display_name: name,
    description,
    version: '0.1.0',
    domain: 'experts',
    required_capabilities: kind === 'conversation' ? [{ capability_id: 'model.chat' }] : [],
    optional_capabilities: [],
    event_families: ['agent.lifecycle'],
    owner: { name: 'sdkwork' },
    status: 'active',
    agent_kind: kind,
    runtime,
    ...(distribution === undefined ? {} : { distribution }),
    category_code: categoryCode,
    expert: {
      slug,
      division_code: division,
      emoji: '',
      persona_locales: [],
    },
    enterprise_admin: {},
  }
  return {
    kind,
    division,
    categoryCode,
    agentId,
    manifest,
    distribution,
    implementationType: kind === 'local-execution' ? 'custom' : 'rig-rust',
    implementationKind: kind === 'local-execution' ? engine.implementationKind : 'typed-local-provider',
    implementationProviderId: kind === 'local-execution' ? 'provider.harness.local' : 'provider.rig.rust',
  }
}

/**
 * Build the `CreateAgentRequest` of one new expert.
 * @param config - creation-flow values.
 * @param slug - generated expert slug.
 * @param requestedAt - request timestamp.
 * @returns the body POSTed to `/app/v3/api/ai/agents`.
 */
export function buildExpertCreateRequest(
  config: ExpertCreationConfig,
  slug: string,
  requestedAt: string = new Date().toISOString(),
): Record<string, unknown> {
  const identity = expertIdentityFor(config, slug)
  return {
    agentId: identity.agentId,
    code: `expert-${slug}`,
    displayName: config.name.trim(),
    description: config.description.trim() === '' ? null : config.description.trim(),
    manifest: identity.manifest,
    managementProfile: managementProfileOf(config, identity.categoryCode, identity.kind),
    implementationProviderId: identity.implementationProviderId,
    implementationKind: identity.implementationKind,
    implementationType: identity.implementationType,
    // Align with the enterprise-admin expert creation flow: experts are
    // tenant-scoped managed agents.
    visibility: 'tenant',
    tags: ['expert', identity.kind === 'conversation' ? 'conversation' : 'local-execution', identity.division],
    allowedRoleCodes: stringArray(config.allowedRoleCodes),
    requestedAt,
  }
}

/**
 * Build the `UpdateAgentRequest` of an expert while keeping its expert
 * identity and manifest metadata (division, delivery kind, runtime, archive
 * and `domain: experts`) intact across editor saves.
 * @param record - the current managed-agent record.
 * @param patch - the editor's configuration values.
 * @param requestedAt - request timestamp.
 * @returns the body PATCHed to `/app/v3/api/ai/agents/{agentId}`.
 */
export function buildExpertUpdateRequest(
  record: ManagedAgentRecord & { version?: string | number | null },
  patch: Partial<ExpertCreationConfig>,
  requestedAt: string = new Date().toISOString(),
): Record<string, unknown> {
  const currentManifest = recordOf(record.manifest) ?? {}
  const currentProfile = recordOf(record.managementProfile) ?? {}
  const currentExpert = recordOf(currentManifest.expert) ?? {}
  const slug = textOf(currentExpert.slug)
    || (record.agentId.startsWith('agent.expert.') ? record.agentId.slice('agent.expert.'.length) : record.agentId)
  const kind = (patch.agentKind ?? (currentManifest.agent_kind === 'local-execution' ? 'local-execution' : 'conversation')) as
    'conversation' | 'local-execution'
  const divisionSource = textOf(currentExpert.division_code)
    || textOf(currentManifest.category_code)
    || textOf(currentProfile.categoryId)
  const mergedConfig: ExpertCreationConfig = {
    ...patch,
    name: (patch.name ?? record.displayName).trim(),
    description: (patch.description ?? record.description ?? '').trim(),
    categoryId: patch.categoryId ?? divisionSource,
    agentKind: kind,
    runtimeEngine: patch.runtimeEngine
      ?? textOf(recordOf(currentManifest.runtime)?.engine)
      ?? undefined,
    distribution: patch.distribution ?? recordOf(currentManifest.distribution) ?? null,
    // A partial editor patch (avatar, archive upload, basic info) must keep
    // the stored suggested prompts unless it explicitly supplies a new list.
    suggestedPrompts: patch.suggestedPrompts ?? stringArray(currentProfile.suggestedPrompts),
  }
  const identity = expertIdentityFor(mergedConfig, slug)
  // Preserve any unrelated authored keys while the expert core keys stay
  // canonical and ordered like the create payload.
  const manifest: Record<string, unknown> = {
    ...currentManifest,
    schema_version: textOf(currentManifest.schema_version) || '1.0.0',
    manifest_type: 'agent',
    agent_id: record.agentId,
    name: record.agentId,
    display_name: identity.manifest.display_name,
    description: identity.manifest.description,
    version: textOf(currentManifest.version) || '0.1.0',
    domain: 'experts',
    required_capabilities: identity.manifest.required_capabilities,
    optional_capabilities: currentManifest.optional_capabilities ?? identity.manifest.optional_capabilities,
    event_families: Array.isArray(currentManifest.event_families)
      ? currentManifest.event_families
      : identity.manifest.event_families,
    owner: recordOf(currentManifest.owner) ?? identity.manifest.owner,
    status: textOf(currentManifest.status) || 'active',
    agent_kind: identity.kind,
    runtime: identity.manifest.runtime,
    category_code: identity.categoryCode,
    expert: {
      ...currentExpert,
      slug,
      division_code: identity.division,
      emoji: textOf(currentExpert.emoji),
      persona_locales: Array.isArray(currentExpert.persona_locales)
        ? currentExpert.persona_locales
        : [],
    },
    enterprise_admin: recordOf(currentManifest.enterprise_admin) ?? {},
  }
  if (identity.distribution !== undefined) manifest.distribution = identity.distribution
  else delete manifest.distribution
  const profile = {
    ...currentProfile,
    ...managementProfileOf(mergedConfig, identity.categoryCode, identity.kind),
  }
  return {
    displayName: mergedConfig.name,
    description: mergedConfig.description === '' ? null : mergedConfig.description,
    manifest,
    managementProfile: profile,
    implementationProviderId: identity.implementationProviderId,
    implementationKind: identity.implementationKind,
    implementationType: identity.implementationType,
    tags: ['expert', identity.kind === 'conversation' ? 'conversation' : 'local-execution', identity.division],
    ...(textOf(patch.visibility) === '' ? {} : { visibility: textOf(patch.visibility) }),
    ...(patch.allowedRoleCodes === undefined ? {} : { allowedRoleCodes: [...patch.allowedRoleCodes] }),
    ...(record.version === undefined || record.version === null ? {} : { expectedVersion: String(record.version) }),
    requestedAt,
  }
}

function returnedAgentId(value: unknown): string | undefined {
  const record = recordOf(value)
  const direct = textOf(record?.agentId) || textOf(record?.id)
  if (direct !== '') return direct
  const item = recordOf(record?.data)?.item
  return textOf(recordOf(item)?.agentId) || textOf(recordOf(item)?.id) || undefined
}

function returnedVersion(value: unknown): string | undefined {
  const record = recordOf(value)
  const direct = record?.version
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim()
  if (typeof direct === 'number' && Number.isFinite(direct)) return String(direct)
  const item = recordOf(recordOf(record?.data)?.item)
  const nested = item?.version
  if (typeof nested === 'string' && nested.trim() !== '') return nested.trim()
  if (typeof nested === 'number' && Number.isFinite(nested)) return String(nested)
  return undefined
}

/**
 * Create one expert in `sdkwork-agents`, retrying a slug collision.
 * @param client - the configured Agents App SDK client.
 * @param config - creation-flow values.
 * @returns the created agent identity and version.
 */
export async function createExpertThroughAgentsApp(
  client: ExpertCreationClient,
  config: ExpertCreationConfig,
  ...rest: unknown[]
): Promise<{ id: string; slug: string; version?: string; record?: unknown }> {
  const name = config.name.trim()
  if (name === '') throw new Error('Expert name is required')
  for (let attempt = 1; attempt <= EXPERT_SLUG_ATTEMPTS; attempt += 1) {
    const slug = generateExpertSlug(name)
    try {
      const created = await client.ai.agents.create(buildExpertCreateRequest(config, slug), ...rest)
      const id = returnedAgentId(created)
      if (id === undefined) throw new Error('Created expert did not return an agent id')
      const version = returnedVersion(created)
      return {
        id,
        slug,
        ...(version === undefined ? {} : { version }),
        record: created,
      }
    } catch (error) {
      if (attempt === EXPERT_SLUG_ATTEMPTS || errorStatus(error) !== 409) throw normalizeMarketError(error)
    }
  }
  throw new Error('The expert could not be created with a unique slug.')
}

/**
 * Persist one expert editor update without losing its expert identity.
 * @param client - the configured Agents App SDK client.
 * @param agentId - the expert's managed-agent id.
 * @param patch - the editor's configuration patch.
 * @returns the saved agent identity and version.
 */
export async function updateExpertThroughAgentsApp(
  client: ExpertCreationClient,
  agentId: string,
  patch: Partial<ExpertCreationConfig>,
): Promise<{ id: string; version?: string }> {
  let raw: unknown
  try {
    raw = await client.ai.agents.retrieve(agentId)
  } catch (error) {
    throw normalizeMarketError(error)
  }
  const current = recordOf(raw)
  const item = recordOf(recordOf(current?.data)?.item)
  const record = (item ?? current) as (ManagedAgentRecord & { version?: string | number | null }) | undefined
  if (record === undefined) throw new Error('Expert record was not found')
  // A local agent upload patch carries only `distribution`. Merge it into the
  // stored record's identity so the manifest keeps the selected engine.
  let saved: unknown
  try {
    saved = await client.ai.agents.update(agentId, buildExpertUpdateRequest(record, patch))
  } catch (error) {
    throw normalizeMarketError(error)
  }
  const savedRecord = recordOf(saved)
  const savedItem = recordOf(recordOf(savedRecord?.data)?.item)
  const payload = savedItem ?? saved
  const version = returnedVersion(payload)
  return { id: returnedAgentId(payload) ?? agentId, ...(version === undefined ? {} : { version }) }
}

/** Taxonomy root label for the expert division picker. */
export const EXPERT_DIVISION_GROUP_LABEL = 'Expert divisions'

/**
 * Build the expert division tree the shared basic-information dialog renders.
 * @param divisions - localized division labels keyed by bare code.
 * @returns a single-level grouping accepted by `AgentCreationFlow`.
 */
export function expertDivisionCategories(
  divisions: Readonly<Partial<Record<string, { zh: string; en: string }>>>,
  locale: string,
): Array<{
  code: string
  label: string
  description: string
  iconRef: string
  children: Array<{ code: string; label: string; description: string; iconRef: string; children: [] }>
}> {
  const english = locale.toLowerCase().startsWith('en')
  const children: Array<{ code: string; label: string; description: string; iconRef: string; children: [] }> = []
  for (const [code, labels] of Object.entries(divisions)) {
    if (labels === undefined) continue
    children.push({
      code,
      label: english ? labels.en : labels.zh,
      description: '',
      iconRef: '',
      children: [],
    })
  }
  return [{
    code: 'expert-divisions',
    label: EXPERT_DIVISION_GROUP_LABEL,
    description: '',
    iconRef: '',
    children,
  }]
}
