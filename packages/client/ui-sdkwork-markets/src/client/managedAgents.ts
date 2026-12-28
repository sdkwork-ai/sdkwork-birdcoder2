/**
 * Managed agents from SDKWork Agents as summonable experts.
 *
 * An expert is an ordinary managed agent (`ai_agent`) in `sdkwork-agents`; a
 * custom agent created there is as summonable as a catalog expert as long as
 * the record is legitimate. This module owns the shared client rules:
 *
 * - derive one stable, DSH-safe slug from the managed agent identity;
 * - validate the delivery shape, runtime descriptor, archive distribution and
 *   lifecycle state before an agent enters the market catalog or is summoned;
 * - project one record onto the expert catalog row and its summonable persona.
 *
 * The rules mirror the agents platform contract
 * (`sdkwork-agents/specs/AGENTS_AGENT_KIND_AND_RUNTIME_SPEC.md`) and the
 * enterprise-admin expert creation flow, so an expert created there appears
 * here without a second per-deployment registry.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/managedAgents
 */

/** The two delivery shapes a managed agent may declare. */
export type ManagedAgentKind = 'conversation' | 'local-execution'

/** One managed-agent row as the Agents App API returns it. */
export interface ManagedAgentRecord {
  agentId: string
  displayName: string
  description?: string | null
  manifest?: Record<string, unknown> | null
  managementProfile?: Record<string, unknown> | null
  defaultCodeTaskIntent?: Record<string, unknown> | null
  implementationType?: string | null
  implementationKind?: string | null
  status?: string | null
  visibility?: string | null
  tags?: readonly string[] | null
  allowedRoleCodes?: readonly string[] | null
  deletedAt?: string | null
  updatedAt?: string | null
  createdAt?: string | null
  version?: string | number | null
}

/** Why one managed agent cannot be summoned. */
export type ManagedAgentInvalidReason =
  | 'missing-agent-id'
  | 'missing-name'
  | 'deleted'
  | 'not-active'
  | 'invalid-kind'
  | 'invalid-runtime'
  | 'invalid-distribution'

/** Result of validating one managed agent record. */
export type ManagedAgentValidation =
  | { readonly valid: true; readonly kind: ManagedAgentKind; readonly runtimeEngine?: string; readonly prompt: string }
  | { readonly valid: false; readonly reason: ManagedAgentInvalidReason }

/** The managed agents the local Harness runtime can execute. */
export const SUPPORTED_LOCAL_AGENT_ENGINES: readonly string[] = [
  'openclaw',
  'workbuddy',
  'codex',
  'claude-code',
  'gemini-cli',
  'opencode',
  'hermes',
  'deepseek-harness',
]

/** Stable DSH expert slug shape shared with the host pin registry. */
export const MANAGED_AGENT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,127}$/u

const DEFAULT_DIVISION = 'specialized'

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Project an arbitrary API payload onto the managed-agent record fields this
 * module reads. The Agents App API answers records as JSON objects; this keeps
 * the boundary defensive without accepting malformed fields.
 * @param value - the raw payload.
 * @param fallbackAgentId - id to retain when a partial payload omits it.
 * @returns the projected record, or undefined when the value is not an object.
 */
export function asManagedAgentRecord(value: unknown, fallbackAgentId = ''): ManagedAgentRecord | undefined {
  const envelope = recordOf(value)
  if (envelope === undefined) return undefined
  // Generated SDK transports normally unwrap `{ data: { item } }`, but an
  // older or manually adapted client may hand the resource envelope through.
  const record = recordOf(recordOf(envelope.data)?.item) ?? envelope
  const manifest = recordOf(record.manifest) ?? null
  const expert = recordOf(manifest?.expert)
  const stringOrNull = (input: unknown): string | null => (typeof input === 'string' ? input : null)
  const strings = (input: unknown): string[] | null => (
    Array.isArray(input) ? input.filter((entry): entry is string => typeof entry === 'string') : null
  )
  const agentId = textOf(record.agentId) || fallbackAgentId
  const displayName = textOf(record.displayName)
    || textOf(record.name)
    || textOf(manifest?.display_name)
    || textOf(expert?.name)
    || textOf(manifest?.name)
  return {
    agentId,
    displayName,
    description: stringOrNull(record.description) ?? stringOrNull(manifest?.description),
    manifest,
    managementProfile: recordOf(record.managementProfile) ?? null,
    defaultCodeTaskIntent: recordOf(record.defaultCodeTaskIntent) ?? null,
    implementationType: stringOrNull(record.implementationType),
    implementationKind: stringOrNull(record.implementationKind),
    status: stringOrNull(record.status) ?? 'active',
    visibility: stringOrNull(record.visibility),
    tags: strings(record.tags),
    allowedRoleCodes: strings(record.allowedRoleCodes),
    deletedAt: stringOrNull(record.deletedAt),
    updatedAt: stringOrNull(record.updatedAt),
    createdAt: stringOrNull(record.createdAt),
    version: typeof record.version === 'string' || typeof record.version === 'number' ? record.version : null,
  }
}

/** FNV-1a 32-bit hash rendered as 8 lower-case hex characters. */
function stableHash(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/**
 * Derive a stable DSH slug for one managed agent.
 *
 * - An expert manifest slug wins because it is the catalog identity.
 * - `agent.expert.<slug>` keeps the catalog slug verbatim.
 * - Every other managed agent id sanitizes to `[a-z0-9-]`; a suffixed hash
 *   keeps two ids that sanitize alike from colliding.
 * @param agentId - the managed agent business id.
 * @param manifest - the authored manifest, when present.
 * @returns a slug accepted by the expert library, pin registry and wire.
 */
export function deriveManagedAgentSlug(
  agentId: string,
  manifest?: Record<string, unknown> | null,
): string {
  const manifestExpert = recordOf(recordOf(manifest)?.expert)
  const manifestSlug = textOf(manifestExpert?.slug).toLowerCase()
  if (MANAGED_AGENT_SLUG_PATTERN.test(manifestSlug)) return manifestSlug

  const id = agentId.trim()
  const prefix = 'agent.expert.'
  if (id.startsWith(prefix)) {
    const candidate = id.slice(prefix.length).toLowerCase()
    if (MANAGED_AGENT_SLUG_PATTERN.test(candidate)) return candidate
  }
  const normalized = id
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  const base = normalized.length === 0 ? 'managed-agent' : normalized
  const suffix = stableHash(id.toLowerCase())
  const keepHash = base !== id.toLowerCase()
    || !MANAGED_AGENT_SLUG_PATTERN.test(base)
    || base.length > 100
  let slug = keepHash ? `${base.slice(0, 100).replace(/-+$/u, '')}-${suffix}` : base
  if (!MANAGED_AGENT_SLUG_PATTERN.test(slug)) slug = `agent-${suffix}`
  return slug
}

/** The authored expert metadata block, when the manifest carries one. */
export function managedAgentExpertMeta(record: ManagedAgentRecord): Record<string, unknown> | undefined {
  return recordOf(recordOf(record.manifest)?.expert)
}

/** Resolve the expert display name from the record or its authored manifest. */
export function managedAgentDisplayName(record: Pick<ManagedAgentRecord, 'agentId' | 'displayName' | 'manifest'>): string {
  const manifest = recordOf(record.manifest)
  const expert = recordOf(manifest?.expert)
  return textOf(record.displayName)
    || textOf(manifest?.display_name)
    || textOf(expert?.name)
    || textOf(manifest?.name)
}

/** Read the delivery shape declared by a manifest (`conversation` default). */
export function managedAgentKind(record: Pick<ManagedAgentRecord, 'manifest'>): ManagedAgentKind | undefined {
  const manifest = recordOf(record.manifest)
  const raw = manifest?.agent_kind
  if (raw === undefined || raw === null || raw === '') return 'conversation'
  return raw === 'conversation' || raw === 'local-execution' ? raw : undefined
}

/** Read the local Harness engine id from a local-execution manifest. */
export function managedAgentRuntimeEngine(record: Pick<ManagedAgentRecord, 'manifest'>): string | undefined {
  const runtime = recordOf(recordOf(record.manifest)?.runtime)
  if (runtime?.family !== 'harness') return undefined
  const engine = textOf(runtime.engine)
  return engine === '' ? undefined : engine
}

/** The division code an agent belongs to under the expert catalog taxonomy. */
export function managedAgentDivision(record: ManagedAgentRecord): string {
  const manifest = recordOf(record.manifest)
  const expert = recordOf(manifest?.expert)
  const raw = textOf(expert?.division_code)
    || textOf(manifest?.category_code)
    || textOf(recordOf(record.managementProfile)?.categoryId)
  const bare = raw.replace(/^expert-/u, '').toLowerCase()
  // The shared Agents PC creation flow stamps local agents with the category
  // code `local-execution`; it is a delivery kind, not an expert division.
  return bare === '' || bare === 'local-execution' ? DEFAULT_DIVISION : bare
}

function hasArchiveDistribution(manifest: Record<string, unknown> | undefined): boolean {
  const distribution = recordOf(manifest?.distribution)
  if (distribution === undefined) return false
  if (distribution.kind !== 'archive' || distribution.format !== 'zip') return false
  if (textOf(distribution.entrypoint) === '') return false
  const version = textOf(distribution.version)
  if (
    version === ''
    || version.length > 64
    || !/^[A-Za-z0-9._+-]+$/u.test(version)
  ) return false
  const checksum = textOf(distribution.checksum)
  if (checksum !== '' && !/^[a-f0-9]{64}$/iu.test(checksum)) return false
  return textOf(distribution.archiveRef) !== '' || textOf(distribution.driveUri) !== ''
}

/** Archive distribution facts of a local-execution managed agent. */
export interface ManagedAgentLocalPackage {
  readonly version: string
  readonly entrypoint: string
  readonly archiveRef?: string
  readonly driveUri?: string
  readonly checksum?: string
  readonly fileName?: string
  readonly sizeBytes?: number
}

/**
 * Read the local package descriptor from a managed agent manifest.
 * @param record - the managed agent record.
 * @returns the distribution facts, or undefined when the agent is not an archive package.
 */
export function managedAgentLocalPackage(record: Pick<ManagedAgentRecord, 'manifest'>): ManagedAgentLocalPackage | undefined {
  const manifest = recordOf(record.manifest)
  const distribution = recordOf(manifest?.distribution)
  if (distribution === undefined || distribution.kind !== 'archive' || distribution.format !== 'zip') return undefined
  const driveUri = textOf(distribution.driveUri)
  const archiveRef = textOf(distribution.archiveRef)
  if (driveUri === '' && archiveRef === '') return undefined
  const checksum = textOf(distribution.checksum).toLowerCase()
  const rawSize = distribution.sizeBytes
  const parsedSize = typeof rawSize === 'number'
    ? rawSize
    : textOf(rawSize) === '' ? Number.NaN : Number(textOf(rawSize))
  const entrypoint = textOf(distribution.entrypoint)
  const fileName = textOf(distribution.fileName)
  return {
    version: textOf(distribution.version) || '1.0.0',
    entrypoint,
    ...(archiveRef === '' ? {} : { archiveRef }),
    ...(driveUri === '' ? {} : { driveUri }),
    ...(/^[a-f0-9]{64}$/u.test(checksum) ? { checksum } : {}),
    ...(fileName === '' ? {} : { fileName }),
    ...(Number.isFinite(parsedSize) && parsedSize > 0 ? { sizeBytes: Math.trunc(parsedSize) } : {}),
  }
}

/** Compare two semantic local package versions; falls back to locale order. */
export function compareLocalExpertPackageVersions(left: string, right: string): number {
  const parse = (value: string): [number, number, number, string?] | undefined => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(value.trim())
    if (match === null) return undefined
    return [Number(match[1]), Number(match[2]), Number(match[3]), match[4]]
  }
  const a = parse(left)
  const b = parse(right)
  if (a === undefined || b === undefined) return left.localeCompare(right)
  for (const [leftPart, rightPart] of [
    [a[0], b[0]],
    [a[1], b[1]],
    [a[2], b[2]],
  ] as const) {
    if (leftPart !== rightPart) return leftPart - rightPart
  }
  if (a[3] === b[3]) return 0
  if (a[3] === undefined) return 1
  if (b[3] === undefined) return -1
  return a[3].localeCompare(b[3])
}

/** Local expert prompt template used when a managed agent has no system prompt. */
export const LOCAL_EXPERT_PROMPT_TEMPLATES = {
  zh: '你是被召唤的专家「{name}」。{description}\n\n{engine}请以该专家的专业身份完成任务：先明确目标、约束与可用资料，再给出清晰、可执行、可核验的结论。资料不足时请明确说明缺口，不要编造事实。',
  en: 'You are the summoned expert "{name}".{description}\n\n{engine}Complete the delegated task in that expert\'s professional voice: clarify the goal, constraints and available material, then give a clear, actionable and verifiable result. State missing facts instead of inventing them.',
} as const

/** Render the local expert prompt template with the expert's identity. */
export function renderLocalExpertPrompt(values: {
  readonly name: string
  readonly description?: string
  readonly engine?: string
  readonly kind?: ManagedAgentKind
}): string {
  const name = values.name.trim() || '专家'
  const locale = /[\u3400-\u9fff\uf900-\ufaff]/u.test(name) ? 'zh' : 'en'
  const descriptionText = (values.description ?? '').trim()
  const description = descriptionText === ''
    ? ''
    : locale === 'zh'
      ? `专业方向：${descriptionText}`
      : ` Professional focus: ${descriptionText}`
  const engineId = (values.engine ?? '').trim()
  const engine = values.kind === 'local-execution' && engineId !== ''
    ? locale === 'zh'
      ? `你运行在本地 ${engineId} 引擎上。\n\n`
      : `You run on the local ${engineId} engine.\n\n`
    : ''
  // Substitute every placeholder in one pass over the template so a name or
  // description containing another placeholder (for example `{engine}`) is
  // kept literally instead of being expanded by a later replace.
  return LOCAL_EXPERT_PROMPT_TEMPLATES[locale].replace(
    /\{(?:name|description|engine)\}/gu,
    token => token === '{name}' ? name : token === '{description}' ? description : engine,
  )
}

const AGENT_UI_CONFIG_CONSTRAINT_PREFIX = 'sdkwork.agent.pc.config:'

/**
 * Read the configured system prompt of a managed agent.
 *
 * Only an explicitly configured prompt counts: `managementProfile.systemPrompt`
 * is the canonical field, with a legacy Agents PC draft's embedded UI config as
 * the compatibility fallback. Description and default task-intent text are not
 * system prompts, so a missing prompt stays empty and the local template takes
 * over at summon time.
 */
export function configuredManagedAgentSystemPrompt(record: ManagedAgentRecord): string {
  const profile = recordOf(record.managementProfile)
  // An explicit canonical field wins even when cleared to blank.
  if (typeof profile?.systemPrompt === 'string') return profile.systemPrompt.trim()
  const descriptionFallback = textOf(recordOf(record.manifest)?.description)
  const constraints = recordOf(record.defaultCodeTaskIntent)?.constraints
  if (!Array.isArray(constraints)) return ''
  for (const item of constraints) {
    if (typeof item !== 'string' || !item.startsWith(AGENT_UI_CONFIG_CONSTRAINT_PREFIX)) continue
    try {
      const parsed = recordOf(JSON.parse(item.slice(AGENT_UI_CONFIG_CONSTRAINT_PREFIX.length)))
      const prompt = textOf(parsed?.systemPrompt)
      // The shared Agents PC editor used to persist `manifest.description`
      // as a fallback prompt; that value is not an explicit configuration.
      if (prompt !== '' && prompt !== descriptionFallback) return prompt
    } catch {
      // Ignore a malformed legacy constraint; the template fallback still works.
    }
  }
  return ''
}

/**
 * Rewrite the system prompt recorded in a legacy Agents PC UI-config
 * constraint while preserving the constraint's other fields.
 * @param intent - the `defaultCodeTaskIntent` carrying the legacy constraint.
 * @param systemPrompt - the configured system prompt; an empty string clears it.
 * @returns the intent with the rewritten constraint, or the original when it
 *   carries no readable PC UI-config constraint.
 */
export function withManagedAgentUiConfigSystemPrompt(
  intent: Record<string, unknown>,
  systemPrompt: string,
): Record<string, unknown> {
  const rawConstraints: unknown = intent.constraints
  if (!Array.isArray(rawConstraints)) return intent
  const constraints: readonly unknown[] = rawConstraints
  const next: unknown[] = []
  let changed = false
  for (const item of constraints) {
    if (typeof item !== 'string' || !item.startsWith(AGENT_UI_CONFIG_CONSTRAINT_PREFIX)) {
      next.push(item)
      continue
    }
    try {
      const parsed = recordOf(JSON.parse(item.slice(AGENT_UI_CONFIG_CONSTRAINT_PREFIX.length)))
      if (parsed === undefined || parsed.systemPrompt === systemPrompt) {
        next.push(item)
        continue
      }
      changed = true
      next.push(`${AGENT_UI_CONFIG_CONSTRAINT_PREFIX}${JSON.stringify({ ...parsed, systemPrompt })}`)
    } catch {
      // A malformed legacy constraint carries no readable config to sync.
      next.push(item)
    }
  }
  return changed ? { ...intent, constraints: next } : intent
}

/** The persona body carried by a managed agent, or the rendered local template. */
export function managedAgentPersona(record: ManagedAgentRecord): string {
  const explicit = configuredManagedAgentSystemPrompt(record)
  if (explicit !== '') return explicit
  const manifest = recordOf(record.manifest)
  const name = managedAgentDisplayName(record) || record.agentId.trim()
  const kind = managedAgentKind(record) ?? 'conversation'
  const engine = managedAgentRuntimeEngine(record)
  return renderLocalExpertPrompt({
    name,
    description: textOf(record.description) || descriptionFromManifest(manifest),
    ...(engine === undefined ? {} : { engine }),
    kind,
  })
}

function descriptionFromManifest(manifest: Record<string, unknown> | undefined): string {
  return textOf(manifest?.description) || textOf(recordOf(manifest?.expert)?.description)
}

/**
 * Validate one managed agent for summoning.
 *
 * Only active, non-deleted records with a valid delivery shape are
 * summonable: a `conversation` agent needs either no runtime or a coherent
 * runtime descriptor, while a `local-execution` agent needs the Harness
 * runtime protocol, a supported engine and an archive distribution.
 * @param record - the managed agent record.
 * @returns validity and the derived execution facts.
 */
export function validateManagedAgent(record: ManagedAgentRecord): ManagedAgentValidation {
  const agentId = textOf(record.agentId)
  if (agentId === '' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{1,191}$/u.test(agentId)) {
    return { valid: false, reason: 'missing-agent-id' }
  }
  if (managedAgentDisplayName(record) === '') {
    return { valid: false, reason: 'missing-name' }
  }
  if (
    record.status === 'deleted'
    || (record.deletedAt !== undefined && record.deletedAt !== null && textOf(record.deletedAt) !== '')
  ) {
    return { valid: false, reason: 'deleted' }
  }
  // A managed agent created in the app console starts as a draft until an
  // operator publishes it; the owner can still summon it from My experts.
  // Disabled, archived, deleted or lifecycle-less records are not summonable.
  const status = textOf(record.status)
  if (status !== 'active' && status !== 'draft') {
    return { valid: false, reason: 'not-active' }
  }
  const kind = managedAgentKind(record)
  if (kind === undefined) return { valid: false, reason: 'invalid-kind' }
  const manifest = recordOf(record.manifest)
  if (kind === 'local-execution') {
    const runtime = recordOf(manifest?.runtime)
    if (
      runtime === undefined
      || runtime.family !== 'harness'
      || textOf(runtime.protocol) !== 'harness.agent.runtime.v1'
    ) {
      return { valid: false, reason: 'invalid-runtime' }
    }
    const engine = textOf(runtime.engine)
    if (!SUPPORTED_LOCAL_AGENT_ENGINES.includes(engine)) {
      return { valid: false, reason: 'invalid-runtime' }
    }
    if (!hasArchiveDistribution(manifest)) {
      return { valid: false, reason: 'invalid-distribution' }
    }
    return {
      valid: true,
      kind,
      runtimeEngine: engine,
      prompt: managedAgentPersona(record),
    }
  }
  const runtime = recordOf(manifest?.runtime)
  if (runtime !== undefined) {
    const family = textOf(runtime.family)
    const engine = textOf(runtime.engine)
    if (family === '' && engine === '') return { valid: false, reason: 'invalid-runtime' }
  }
  const distribution = recordOf(manifest?.distribution)
  if (distribution !== undefined && (textOf(distribution.kind) || 'manifest') !== 'manifest') {
    return { valid: false, reason: 'invalid-distribution' }
  }
  return {
    valid: true,
    kind,
    prompt: managedAgentPersona(record),
  }
}

/** One summonable managed agent projected for the market roster and Host overlay. */
export interface SummonableManagedAgent {
  readonly slug: string
  readonly agentId: string
  readonly name: string
  readonly nameEn: string
  readonly description: string
  readonly descriptionEn: string
  readonly emoji: string
  readonly divisionCode: string
  readonly agentKind: ManagedAgentKind
  readonly runtimeEngine?: string
  readonly localPackage?: ManagedAgentLocalPackage
  readonly prompt: string
  readonly tags: readonly string[]
}

/**
 * Project one validated managed agent onto the summonable expert shape.
 * @param record - the managed agent record.
 * @returns the summonable agent, or undefined when the record is invalid.
 */
export function toSummonableManagedAgent(record: ManagedAgentRecord): SummonableManagedAgent | undefined {
  const validation = validateManagedAgent(record)
  if (!validation.valid) return undefined
  const expert = managedAgentExpertMeta(record)
  const name = managedAgentDisplayName(record)
  const description = textOf(record.description) || descriptionFromManifest(recordOf(record.manifest))
  const emoji = textOf(expert?.emoji)
  const division = managedAgentDivision(record)
  const tags = [
    'expert',
    validation.kind === 'conversation' ? 'conversation' : 'local-execution',
    division,
  ]
  const localPackage = validation.kind === 'local-execution' ? managedAgentLocalPackage(record) : undefined
  return {
    slug: deriveManagedAgentSlug(record.agentId, record.manifest),
    agentId: record.agentId.trim(),
    name,
    nameEn: name,
    description,
    descriptionEn: description,
    emoji,
    divisionCode: division,
    agentKind: validation.kind,
    ...(validation.runtimeEngine === undefined ? {} : { runtimeEngine: validation.runtimeEngine }),
    ...(localPackage === undefined ? {} : { localPackage }),
    prompt: validation.prompt,
    tags,
  }
}

/** The refusal reasons a live agent lookup can answer with. */
export type AgentLookupFailureReason = 'not-found' | 'lookup-failed' | ManagedAgentInvalidReason

/** Why a live agent lookup could not confirm an agent as summonable. */
export type AgentLookupFailure =
  | { readonly ok: false; readonly reason: 'not-found' | 'lookup-failed'; readonly detail?: string }
  | { readonly ok: false; readonly reason: ManagedAgentInvalidReason }
  | { readonly ok: true; readonly agent: SummonableManagedAgent; readonly record: ManagedAgentRecord }

/** Minimal Agents App SDK slice used to validate one agent live. */
export interface ManagedAgentLookupClient {
  ai?: {
    agents?: {
      retrieve?(agentId: string): Promise<unknown>
    }
  }
}

const ERROR_CODE_STATUS: Readonly<Record<string, number>> = {
  CONFLICT: 409,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  VALIDATION_ERROR: 400,
}

function statusCodeOf(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 100 && raw <= 599) return raw
  if (typeof raw === 'string' && /^\d{3}$/u.test(raw.trim())) return Number(raw.trim())
  return undefined
}

/**
 * Read the HTTP status and message of an SDK or transport error.
 *
 * The generated SDK reports the status as `httpStatus`, the raw `problem.status`
 * or a `code` such as `NOT_FOUND`; fetch transports report `status` or
 * `response.status`. All of them identify a missing agent the same way.
 */
function errorDetails(error: unknown): { status?: number; code?: string; message: string } {
  if (error !== null && typeof error === 'object') {
    const record = error as {
      status?: unknown
      statusCode?: unknown
      httpStatus?: unknown
      code?: unknown
      message?: unknown
      problem?: { status?: unknown; detail?: unknown; title?: unknown; message?: unknown }
      response?: { status?: unknown }
      body?: { message?: unknown }
    }
    const rawStatus = statusCodeOf(record.status)
      ?? statusCodeOf(record.statusCode)
      ?? statusCodeOf(record.httpStatus)
      ?? statusCodeOf(record.problem?.status)
      ?? statusCodeOf(record.response?.status)
    const rawCode = typeof record.code === 'string' ? record.code.trim().toUpperCase() : ''
    const status = rawStatus ?? ERROR_CODE_STATUS[rawCode]
    const message = typeof record.message === 'string'
      ? record.message
      : typeof record.problem?.detail === 'string'
        ? record.problem.detail
        : typeof record.problem?.message === 'string'
          ? record.problem.message
          : typeof record.problem?.title === 'string'
            ? record.problem.title
            : typeof record.body?.message === 'string' ? record.body.message : ''
    return {
      ...(status === undefined ? {} : { status }),
      ...(rawCode === '' ? {} : { code: rawCode }),
      message,
    }
  }
  return { message: error instanceof Error ? error.message : String(error ?? '') }
}

/**
 * Resolve the catalog slug the Host overlay assigned to one managed agent.
 *
 * The overlay keeps a catalog expert's slug and disambiguates a colliding
 * managed-agent slug; the selection must use that canonical slug so enabling it
 * resolves the row that actually exists in the Host catalog.
 * @param experts - the Host catalog's expert rows.
 * @param agentId - the managed agent business id to find.
 * @returns the matching slug, or undefined when the row is absent.
 */
export function catalogSlugForAgent(experts: readonly unknown[], agentId: string): string | undefined {
  const id = agentId.trim()
  if (id === '') return undefined
  for (const entry of experts) {
    const record = recordOf(entry)
    if (record === undefined || textOf(record.agentId) !== id) continue
    const slug = textOf(record.slug)
    if (slug !== '') return slug
  }
  return undefined
}

/**
 * Confirm one agent against the live Agents service before summoning it.
 *
 * The record read is the authority: a locally cached catalog row can be stale
 * after the agent was disabled, deleted or moved out of the caller's scope.
 * Absence of a retrieve method (an older generated client) skips only the live
 * read; a real rejection is reported as a failure instead of being treated as
 * success.
 * @param client - the configured Agents App SDK client.
 * @param agentId - the managed agent id to confirm.
 * @returns the validated summonable agent or the failing reason.
 */
export async function validateManagedAgentLive(
  client: ManagedAgentLookupClient,
  agentId: string,
): Promise<AgentLookupFailure> {
  const id = agentId.trim()
  if (id === '') return { ok: false, reason: 'missing-agent-id' }
  const retrieve = client.ai?.agents?.retrieve
  if (typeof retrieve !== 'function') return { ok: false, reason: 'lookup-failed', detail: 'agent lookup is unavailable' }
  let raw: unknown
  try {
    raw = await retrieve(id)
  } catch (error: unknown) {
    const details = errorDetails(error)
    if (details.status === 404 || details.code === 'NOT_FOUND' || /not.?found/iu.test(details.message)) {
      return { ok: false, reason: 'not-found', detail: details.message }
    }
    return { ok: false, reason: 'lookup-failed', detail: details.message }
  }
  const record = asManagedAgentRecord(raw, id)
  if (record === undefined) return { ok: false, reason: 'not-found' }
  const validation = validateManagedAgent(record)
  if (!validation.valid) return { ok: false, reason: validation.reason }
  const agent = toSummonableManagedAgent(record)
  if (agent === undefined) return { ok: false, reason: 'invalid-kind' }
  return { ok: true, agent, record }
}

/** Human-readable failure copy key for one invalidity reason. */
export function managedAgentFailureKey(reason: AgentLookupFailureReason): string {
  switch (reason) {
    case 'not-found': return 'experts.validate.failed.notFound'
    case 'lookup-failed': return 'experts.validate.failed.unavailable'
    case 'missing-agent-id': return 'experts.validate.failed.invalid'
    case 'missing-name': return 'experts.validate.failed.invalid'
    case 'deleted': return 'experts.validate.failed.deleted'
    case 'not-active': return 'experts.validate.failed.inactive'
    case 'invalid-kind':
    case 'invalid-runtime':
    case 'invalid-distribution':
      return 'experts.validate.failed.invalid'
  }
}

/**
 * Merge summonable managed agents into the catalog sync payload.
 *
 * Experts already served by the expert catalog keep their canonical slug and
 * locale display; their delivery metadata and persona are filled from the
 * managed agent record. Every other valid managed agent joins the roster under
 * its derived slug so it can be listed, enabled and summoned.
 * @param experts - the expert rows fetched from the expert catalog.
 * @param personas - locale persona maps keyed by `zh-CN` and `en-US`.
 * @param records - managed agent records fetched from the agents list.
 * @param retrieve - fallback record lookup for catalog experts that carry no
 *   persona yet (custom experts created by enterprise admin).
 */
export async function mergeManagedAgentsIntoCatalog(
  experts: readonly ManagedAgentExpertInput[],
  personas: { 'zh-CN': Map<string, string>; 'en-US': Map<string, string> },
  records: readonly ManagedAgentRecord[],
  retrieve?: (agentId: string) => Promise<unknown>,
): Promise<{
  experts: ManagedAgentExpertOutput[]
  extraPersonas: { 'zh-CN': Map<string, string>; 'en-US': Map<string, string> }
}> {
  const recordByAgentId = new Map<string, ManagedAgentRecord>()
  for (const record of records) {
    const id = textOf(record.agentId)
    if (id !== '') recordByAgentId.set(id, record)
  }
  const output: ManagedAgentExpertOutput[] = []
  const usedSlugs = new Set<string>()
  const matchedAgentIds = new Set<string>()
  const extraPersonas = {
    'zh-CN': new Map<string, string>(),
    'en-US': new Map<string, string>(),
  }

  const reserveSlug = (candidate: string, agentId: string): string => {
    let slug = candidate
    if (usedSlugs.has(slug)) slug = `${candidate.slice(0, 110)}-${stableHash(agentId)}`
    let attempt = 1
    while (usedSlugs.has(slug)) {
      slug = `${candidate.slice(0, 100)}-${stableHash(`${agentId}:${attempt}`)}`
      attempt += 1
    }
    usedSlugs.add(slug)
    return slug
  }

  for (const row of experts) {
    const agentId = textOf(row.agentId)
    let record = agentId === '' ? undefined : recordByAgentId.get(agentId)
    let validation: ReturnType<typeof validateManagedAgent> | undefined
    if (record !== undefined) {
      const checked = validateManagedAgent(record)
      if (checked.valid) validation = checked
    } else if (
      agentId !== ''
      && retrieve !== undefined
      && (!personas['zh-CN'].has(row.slug) && !personas['en-US'].has(row.slug))
    ) {
      try {
        const fetched = asManagedAgentRecord(await retrieve(agentId), agentId)
        // The retrieve callback returns the raw managed-agent payload; the
        // projection above keeps only the fields this module validates.
        if (fetched !== undefined) {
          const checked = validateManagedAgent(fetched)
          if (checked.valid) {
            validation = checked
            record = fetched
            recordByAgentId.set(agentId, fetched)
          }
        }
      } catch {
        // A catalog row without a readable agent still serves its own summary;
        // its persona falls back to the generated one when summoned.
      }
    }
    if (agentId !== '') matchedAgentIds.add(agentId)
    // A seeded catalog row is legitimate even when its linked managed-agent
    // record is unavailable or fails managed-agent validation; keep serving
    // the catalog row's own summary rather than dropping it from the roster.
    const derived = validation !== undefined && record !== undefined
      ? toSummonableManagedAgent(record)
      : undefined
    const slug = reserveSlug(
      textOf(row.slug) || (agentId !== '' ? deriveManagedAgentSlug(agentId, record?.manifest) : ''),
      agentId || textOf(row.slug),
    )
    const kind = derived?.agentKind ?? 'conversation'
    output.push({
      slug,
      agentId,
      name: row.name,
      nameEn: row.nameEn,
      description: row.description,
      descriptionEn: row.descriptionEn,
      emoji: row.emoji || derived?.emoji || '',
      division: row.divisionCode,
      divisionZh: row.divisionCode,
      custom: false,
      agentKind: kind,
      ...(derived?.runtimeEngine === undefined ? {} : { runtimeEngine: derived.runtimeEngine }),
      // A seeded catalog row stays a catalog entry for name-conflict rules;
      // managed agents without a catalog row join from the agents list below.
      source: 'catalog',
    })
    if (derived !== undefined && record !== undefined) {
      const configured = configuredManagedAgentSystemPrompt(record)
      for (const locale of ['zh-CN', 'en-US'] as const) {
        // An explicit prompt configured on the managed agent wins over the
        // seeded catalog persona; otherwise keep the seeded persona for this
        // row (including under a disambiguated slug).
        const text = configured !== '' ? configured : personas[locale].get(row.slug) ?? ''
        if (text !== '') extraPersonas[locale].set(slug, text)
      }
    }
  }

  for (const record of recordByAgentId.values()) {
    const agentId = textOf(record.agentId)
    if (agentId === '' || matchedAgentIds.has(agentId)) continue
    const agent = toSummonableManagedAgent(record)
    if (agent === undefined) continue
    const configured = configuredManagedAgentSystemPrompt(record)
    const slug = reserveSlug(agent.slug, agentId)
    output.push({
      slug,
      agentId,
      name: agent.name,
      nameEn: agent.nameEn,
      description: agent.description,
      descriptionEn: agent.descriptionEn,
      emoji: agent.emoji,
      division: agent.divisionCode,
      divisionZh: agent.divisionCode,
      custom: false,
      agentKind: agent.agentKind,
      ...(agent.runtimeEngine === undefined ? {} : { runtimeEngine: agent.runtimeEngine }),
      source: 'agent',
    })
    // Only an explicitly configured system prompt is pushed as a persona
    // override. A managed agent without one falls back in the Host to installed
    // local package instructions or the name-rendered local prompt template,
    // so the generic template never shadows a package's own instructions.
    if (configured !== '') {
      for (const locale of ['zh-CN', 'en-US'] as const) {
        if (!personas[locale].has(slug)) extraPersonas[locale].set(slug, configured)
      }
    }
  }

  return { experts: output, extraPersonas }
}

/** One expert row input to {@link mergeManagedAgentsIntoCatalog}. */
export interface ManagedAgentExpertInput {
  slug: string
  agentId: string
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  emoji: string
  divisionCode: string
}

/** One catalog sync expert row output. */
export interface ManagedAgentExpertOutput {
  slug: string
  agentId: string
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  emoji: string
  division: string
  divisionZh: string
  custom: boolean
  agentKind: ManagedAgentKind
  runtimeEngine?: string
  source: 'catalog' | 'agent'
}
