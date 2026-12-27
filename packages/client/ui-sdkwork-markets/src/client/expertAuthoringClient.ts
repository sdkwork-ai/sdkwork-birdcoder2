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

import { asManagedAgentRecord } from './managedAgents.ts'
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

/** Read the expert creation config from one generic Agents create body. */
export function expertCreationConfigFromAgentBody(body: Record<string, unknown>): ExpertCreationConfig {
  const manifest = recordOf(body.manifest)
  const profile = recordOf(body.managementProfile)
  const runtime = recordOf(manifest?.runtime)
  const kind = manifest?.agent_kind === 'local-execution' ? 'local-execution' : 'conversation'
  const config: ExpertCreationConfig = {
    name: textOf(body.displayName) || 'Expert',
    description: textOf(body.description),
    agentKind: kind,
    ...(textOf(profile?.categoryId) === '' && textOf(manifest?.category_code) === ''
      ? {}
      : {
          categoryId: textOf(profile?.categoryId) || textOf(manifest?.category_code),
        }),
    ...(textOf(profile?.avatar) === '' ? {} : { avatar: textOf(profile?.avatar) }),
  }
  if (textOf(runtime?.engine) !== '') config.runtimeEngine = textOf(runtime?.engine)
  const distribution = recordOf(manifest?.distribution)
  if (distribution !== undefined) config.distribution = distribution
  const allowed = stringsOf(body.allowedRoleCodes)
  if (allowed !== undefined) config.allowedRoleCodes = allowed
  return config
}

/** Read the expert editor patch from one generic Agents update body. */
export function expertPatchFromAgentBody(body: Record<string, unknown>): Partial<ExpertCreationConfig> {
  const manifest = recordOf(body.manifest)
  const profile = recordOf(body.managementProfile)
  const runtime = recordOf(manifest?.runtime)
  const patch: Partial<ExpertCreationConfig> = {}
  if (typeof body.displayName === 'string') patch.name = body.displayName
  if (typeof body.description === 'string') patch.description = body.description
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
  const rawClient: ExpertCreationClient = {
    ai: {
      agents: {
        create: body => rawCreate(body),
        update: (agentId, body) => rawUpdate(agentId, body),
        retrieve: agentId => rawRetrieve(agentId),
      },
    },
  }
  const wrappedAgents = new Proxy(agents, {
    get(target, property) {
      if (property === 'create') {
        return async (body: Record<string, unknown>, ...rest: unknown[]) => {
          const created = await createExpertThroughAgentsApp(
            rawClient,
            expertCreationConfigFromAgentBody(body),
          )
          return created.record ?? rawCreate(body, ...rest)
        }
      }
      if (property === 'update') {
        return async (agentId: string, body: Record<string, unknown>, ...rest: unknown[]) => {
          const current = await rawRetrieve(agentId)
          const record = asManagedAgentRecord(current, agentId)
          if (record === undefined) return rawUpdate(agentId, body, ...rest)
          const currentVersion = recordOf(current)?.version
          const rawVersion = typeof body.expectedVersion === 'string' || typeof body.expectedVersion === 'number'
            ? body.expectedVersion
            : typeof currentVersion === 'string' || typeof currentVersion === 'number'
              ? currentVersion
              : undefined
          const versioned = rawVersion === undefined ? record : { ...record, version: rawVersion }
          const patch = expertPatchFromAgentBody(body)
          const transformed = buildExpertUpdateRequest(
            versioned,
            patch,
            typeof body.requestedAt === 'string' ? body.requestedAt : new Date().toISOString(),
          )
          if (typeof body.expectedVersion === 'string' || typeof body.expectedVersion === 'number') {
            transformed.expectedVersion = body.expectedVersion
          }
          return rawUpdate(agentId, transformed, ...rest)
        }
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
