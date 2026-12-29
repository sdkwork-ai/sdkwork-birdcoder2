/**
 * Expert-authoring adapter over the Agents App SDK client.
 *
 * The shared Agents PC creation flow and its editor persist ordinary managed
 * agents: their manifest carries `domain: <category>` and the host's editor
 * rewrites `manifest` from the editor config on every save. An expert created
 * in BirdCoder must instead be the same managed agent the enterprise-admin
 * expert flow creates — `agent.expert.<slug>`, `domain: experts`, delivery
 * kind, runtime descriptor, archive distribution and division. Wrapping the
 * Agents App SDK client rewrites the create and update payloads at the one
 * transport seam the shared flow uses, so every save keeps the expert
 * identity, including local archive uploads made after creation.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/expertAuthoringClient
 */

import {
  asManagedAgentRecord,
  configuredManagedAgentSystemPrompt,
  withManagedAgentUiConfigSystemPrompt,
  type ManagedAgentRecord,
} from './managedAgents.ts'
import { normalizeMarketError } from './marketErrors.ts'
import {
  buildExpertUpdateRequest,
  createExpertThroughAgentsApp,
  type ExpertCreationConfig,
  type ExpertCreationClient,
} from './expertCreation.ts'

interface RawAgentsApi {
  create(body: Record<string, unknown>, ...rest: unknown[]): Promise<unknown>
  update(agentId: string, body: Record<string, unknown>, ...rest: unknown[]): Promise<unknown>
  retrieve(agentId: string, ...rest: unknown[]): Promise<unknown>
}

interface RawClientShape {
  ai: {
    agents: RawAgentsApi
    [key: string]: unknown
  }
  [key: string]: unknown
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function stringsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((entry): entry is string => typeof entry === 'string')
}

/** Read the resource item whether the SDK unwrapped the envelope or not. */
function unwrapAgentPayload(value: unknown): unknown {
  const record = recordOf(value)
  const data = recordOf(record?.data)
  return data?.item !== undefined ? data.item : value
}

/** Whether one stored managed agent carries the expert-catalog identity. */
function hasExpertIdentity(record: ManagedAgentRecord): boolean {
  const manifest = recordOf(record.manifest)
  return record.agentId.startsWith('agent.expert.')
    || manifest?.domain === 'experts'
    || recordOf(manifest?.expert) !== undefined
}

/** Read the expert creation config from one generic Agents create body. */
export function expertCreationConfigFromAgentBody(body: Record<string, unknown>): ExpertCreationConfig {
  const patch = expertPatchFromAgentBody(body)
  return {
    ...patch,
    name: patch.name?.trim() || 'Expert',
    description: patch.description?.trim() ?? '',
    agentKind: patch.agentKind ?? 'conversation',
  }
}

/** Read the expert editor patch from one generic Agents update body. */
export function expertPatchFromAgentBody(body: Record<string, unknown>): Partial<ExpertCreationConfig> {
  const manifest = recordOf(body.manifest)
  const profile = recordOf(body.managementProfile)
  const runtime = recordOf(manifest?.runtime)
  const patch: Partial<ExpertCreationConfig> = {}
  if (typeof body.displayName === 'string') patch.name = body.displayName
  if (typeof body.description === 'string') patch.description = body.description
  if (typeof body.visibility === 'string' && body.visibility.trim() !== '') patch.visibility = body.visibility.trim()
  if (manifest?.agent_kind === 'local-execution' || manifest?.agent_kind === 'conversation') {
    patch.agentKind = manifest.agent_kind
  }
  if (textOf(runtime?.engine) !== '') patch.runtimeEngine = textOf(runtime?.engine)
  const distribution = recordOf(manifest?.distribution)
  if (distribution !== undefined) patch.distribution = distribution
  const profileCategory = textOf(profile?.categoryId)
  if (profileCategory !== '') patch.categoryId = profileCategory
  else if (textOf(manifest?.category_code) !== '') patch.categoryId = textOf(manifest?.category_code)
  if (typeof profile?.avatar === 'string') patch.avatar = profile.avatar
  if (typeof profile?.systemPrompt === 'string') patch.systemPrompt = profile.systemPrompt
  if (typeof profile?.model === 'string') patch.model = profile.model
  if (typeof profile?.temperature === 'number') patch.temperature = profile.temperature
  if (typeof profile?.memoryEnabled === 'boolean') patch.memoryEnabled = profile.memoryEnabled
  if (typeof profile?.debugMode === 'boolean') patch.debugMode = profile.debugMode
  if (typeof profile?.jsonMode === 'boolean') patch.jsonMode = profile.jsonMode
  if (typeof profile?.welcomeMessage === 'string') patch.welcomeMessage = profile.welcomeMessage
  if (profile?.type === 'normal' || profile?.type === 'independent') patch.type = profile.type
  if (profile?.executionRoute === 'in_process' || profile?.executionRoute === 'cloud' || profile?.executionRoute === 'host') {
    patch.executionRoute = profile.executionRoute
  }
  const suggested = stringsOf(profile?.suggestedPrompts)
  if (suggested !== undefined) patch.suggestedPrompts = suggested
  const knowledge = stringsOf(profile?.knowledgeBaseIds)
  if (knowledge !== undefined) patch.knowledgeBaseIds = knowledge
  const tools = stringsOf(profile?.toolIds)
  if (tools !== undefined) patch.toolIds = tools
  const skills = stringsOf(profile?.skillIds)
  if (skills !== undefined) patch.skillIds = skills
  const voices = stringsOf(profile?.voiceIds)
  if (voices !== undefined) patch.voiceIds = voices
  const roles = stringsOf(body.allowedRoleCodes)
  if (roles !== undefined) patch.allowedRoleCodes = roles
  return patch
}

/**
 * Wrap one Agents App SDK client so its agent create/update calls author
 * expert-catalog managed agents. All other namespaces and methods pass through
 * untouched.
 * @param client - the configured generated App SDK client.
 * @returns a client with the same surface whose agent writes are expert-aware.
 */
export function createExpertAuthoringAgentsClient<C extends object>(client: C): C {
  const maybe = client as { ai?: unknown }
  const agentsShape = recordOf(recordOf(maybe.ai)?.agents)
  if (agentsShape === undefined) return client
  const shape = client as RawClientShape
  const agents = shape.ai.agents
  const rawCreate = agents.create.bind(agents)
  const rawUpdate = agents.update.bind(agents)
  const rawRetrieve = agents.retrieve.bind(agents)
  const readable = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      throw normalizeMarketError(error)
    }
  }
  const rawClient: ExpertCreationClient = {
    ai: {
      agents: {
        create: async (body, ...rest) => unwrapAgentPayload(await rawCreate(body, ...rest)),
        update: async (agentId, body, ...rest) => unwrapAgentPayload(await rawUpdate(agentId, body, ...rest)),
        retrieve: async (agentId, ...rest) => unwrapAgentPayload(await rawRetrieve(agentId, ...rest)),
      },
    },
  }
  const wrappedAgents = new Proxy(agents, {
    get(target, property) {
      if (property === 'create') {
        return async (body: Record<string, unknown>, ...rest: unknown[]) => readable(async () => {
          const created = await createExpertThroughAgentsApp(
            rawClient,
            expertCreationConfigFromAgentBody(body),
            ...rest,
          )
          return created.record ?? {
            agentId: created.id,
            ...(created.version === undefined ? {} : { version: created.version }),
          }
        })
      }
      if (property === 'update') {
        return async (agentId: string, body: Record<string, unknown>, ...rest: unknown[]) => readable(async () => {
          const current = unwrapAgentPayload(await rawRetrieve(agentId))
          const record = asManagedAgentRecord(current, agentId)
          if (record === undefined) {
            throw new Error('Expert record was not found')
          }
          // Only expert-catalog records are rewritten; an ordinary managed
          // agent keeps its own payload when edited through the shared client.
          if (!hasExpertIdentity(record)) {
            return unwrapAgentPayload(await rawUpdate(agentId, body, ...rest))
          }
          const currentVersion = recordOf(current)?.version
          const rawVersion = typeof body.expectedVersion === 'string' || typeof body.expectedVersion === 'number'
            ? body.expectedVersion
            : typeof currentVersion === 'string' || typeof currentVersion === 'number'
              ? currentVersion
              : undefined
          const versioned = rawVersion === undefined ? record : { ...record, version: rawVersion }
          const patch = expertPatchFromAgentBody(body)
          // The shared editor's normalization falls back to
          // `manifest.description` when a record carries no configured
          // prompt. Saving that fallback back as a configured prompt would
          // replace the expert's template persona with its description.
          const currentProfile = recordOf(record.managementProfile)
          const canonicalPrompt = typeof currentProfile?.systemPrompt === 'string'
            ? currentProfile.systemPrompt.trim()
            : undefined
          const descriptionFallback = textOf(recordOf(record.manifest)?.description)
          const configuredPrompt = configuredManagedAgentSystemPrompt(record)
          const patchPrompt = textOf(patch.systemPrompt)
          const hasLegacyPrompt = canonicalPrompt === undefined && configuredPrompt !== ''
          if (
            descriptionFallback !== ''
            && patchPrompt === descriptionFallback
            && (configuredPrompt === '' || hasLegacyPrompt)
          ) {
            delete patch.systemPrompt
          }
          const transformed = buildExpertUpdateRequest(
            versioned,
            patch,
            typeof body.requestedAt === 'string' ? body.requestedAt : new Date().toISOString(),
          )
          if (typeof body.expectedVersion === 'string' || typeof body.expectedVersion === 'number') {
            transformed.expectedVersion = body.expectedVersion
          }
          let transformedProfile = recordOf(transformed.managementProfile)
          if (
            typeof transformedProfile?.systemPrompt !== 'string'
            && configuredPrompt !== ''
            && configuredPrompt !== descriptionFallback
          ) {
            transformed.managementProfile = { ...(transformedProfile ?? {}), systemPrompt: configuredPrompt }
            transformedProfile = recordOf(transformed.managementProfile)
          }
          const effectivePrompt = typeof transformedProfile?.systemPrompt === 'string'
            ? transformedProfile.systemPrompt.trim()
            : ''
          // Keep a stored legacy PC constraint's prompt aligned with the
          // canonical profile so clearing or changing the prompt does not
          // revive the old value on a later read. Records without a stored
          // intent stay clean instead of gaining the shared editor's intent.
          const storedIntent = recordOf(record.defaultCodeTaskIntent)
          if (storedIntent !== undefined) {
            const sanitizedIntent = withManagedAgentUiConfigSystemPrompt(storedIntent, effectivePrompt)
            if (sanitizedIntent !== storedIntent) transformed.defaultCodeTaskIntent = sanitizedIntent
          }
          return unwrapAgentPayload(await rawUpdate(agentId, transformed, ...rest))
        })
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const wrappedAi = new Proxy(shape.ai, {
    get(target, property) {
      if (property === 'agents') return wrappedAgents
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return new Proxy(client, {
    get(target, property) {
      if (property === 'ai') return wrappedAi
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
