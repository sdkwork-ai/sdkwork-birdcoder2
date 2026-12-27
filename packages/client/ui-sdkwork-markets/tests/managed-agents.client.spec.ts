import { describe, expect, it, vi } from 'vitest'
import {
  asManagedAgentRecord,
  deriveManagedAgentSlug,
  mergeManagedAgentsIntoCatalog,
  toSummonableManagedAgent,
  validateManagedAgent,
  validateManagedAgentLive,
  type ManagedAgentRecord,
} from '../src/client/managedAgents.ts'
import {
  buildExpertCreateRequest,
  buildExpertUpdateRequest,
  createExpertThroughAgentsApp,
  expertDivisionFor,
  generateExpertSlug,
} from '../src/client/expertCreation.ts'
import {
  createExpertAuthoringAgentsClient,
  expertCreationConfigFromAgentBody,
} from '../src/client/expertAuthoringClient.ts'
import { syncExpertCatalogFromSdkworkAgents } from '../src/client/expertCatalogSync.ts'
import { createSummonAction } from '../src/client/summonExpertAction.ts'

function conversationAgent(overrides: Partial<ManagedAgentRecord> = {}): ManagedAgentRecord {
  return {
    agentId: 'agent.expert.research-analyst',
    displayName: 'Research Analyst',
    description: 'Analyzes research evidence.',
    status: 'active',
    manifest: {
      schema_version: '1.0.0',
      manifest_type: 'agent',
      agent_id: 'agent.expert.research-analyst',
      domain: 'experts',
      agent_kind: 'conversation',
      runtime: {
        family: 'rig',
        engine: 'rig',
        implementation_kind: 'typed-local-provider',
        implementation_type: 'rig-rust',
        provider_id: 'provider.rig.rust',
      },
      category_code: 'expert-research',
      expert: { slug: 'research-analyst', division_code: 'research', emoji: '🔎', persona_locales: [] },
    },
    managementProfile: { categoryId: 'expert-research', systemPrompt: 'You are a rigorous research analyst.' },
    version: '1',
    ...overrides,
  }
}

function localAgent(overrides: Partial<ManagedAgentRecord> = {}): ManagedAgentRecord {
  return {
    agentId: 'agent.pc.local-coder.abc123',
    displayName: 'Local Coder',
    description: 'Runs in the local harness.',
    status: 'active',
    manifest: {
      agent_kind: 'local-execution',
      runtime: {
        family: 'harness',
        engine: 'codex',
        protocol: 'harness.agent.runtime.v1',
        implementation_kind: 'protocol-adapter',
        implementation_type: 'custom',
        provider_id: 'provider.harness.local',
      },
      distribution: {
        kind: 'archive',
        format: 'zip',
        archiveRef: 'archive.sdkwork.codex-cli',
        entrypoint: 'codex/manifest.json',
      },
    },
    managementProfile: { categoryId: 'engineering' },
    version: '1',
    ...overrides,
  }
}

describe('managed agent validation', () => {
  it('accepts active and draft conversation agents with a synced prompt', () => {
    const active = validateManagedAgent(conversationAgent())
    expect(active).toMatchObject({
      valid: true,
      kind: 'conversation',
      prompt: 'You are a rigorous research analyst.',
    })
    expect(validateManagedAgent(conversationAgent({ status: 'draft' })).valid).toBe(true)
  })

  it('rejects deleted, disabled, malformed and unidentified records', () => {
    expect(validateManagedAgent(conversationAgent({ deletedAt: '2026-12-01T00:00:00Z' })))
      .toEqual({ valid: false, reason: 'deleted' })
    expect(validateManagedAgent(conversationAgent({ status: 'disabled' })))
      .toEqual({ valid: false, reason: 'not-active' })
    expect(validateManagedAgent(conversationAgent({ agentId: '' })))
      .toEqual({ valid: false, reason: 'missing-agent-id' })
    expect(validateManagedAgent(conversationAgent({ displayName: '   ' })))
      .toEqual({ valid: false, reason: 'missing-name' })
    expect(validateManagedAgent(conversationAgent({
      manifest: { ...conversationAgent().manifest, agent_kind: 'external' },
    }))).toEqual({ valid: false, reason: 'invalid-kind' })
    expect(validateManagedAgent(conversationAgent({
      manifest: { ...conversationAgent().manifest, runtime: { family: '' } },
    }))).toEqual({ valid: false, reason: 'invalid-runtime' })
  })

  it('validates local-execution agents by runtime protocol, engine and archive', () => {
    const valid = validateManagedAgent(localAgent())
    expect(valid).toMatchObject({ valid: true, kind: 'local-execution', runtimeEngine: 'codex' })
    expect(validateManagedAgent(localAgent({
      manifest: {
        ...localAgent().manifest,
        runtime: { family: 'harness', engine: 'unknown-engine', protocol: 'harness.agent.runtime.v1' },
      },
    }))).toEqual({ valid: false, reason: 'invalid-runtime' })
    expect(validateManagedAgent(localAgent({
      manifest: {
        ...localAgent().manifest,
        runtime: { family: 'harness', engine: 'codex' },
      },
    }))).toEqual({ valid: false, reason: 'invalid-runtime' })
    expect(validateManagedAgent(localAgent({
      manifest: { ...localAgent().manifest, distribution: undefined },
    }))).toEqual({ valid: false, reason: 'invalid-distribution' })
  })

  it('derives stable DSH slugs for custom managed agents', () => {
    expect(deriveManagedAgentSlug('agent.expert.research-analyst', conversationAgent().manifest))
      .toBe('research-analyst')
    const localSlug = deriveManagedAgentSlug('agent.pc.local-coder.ABC123')
    expect(localSlug).toMatch(/^[a-z0-9][a-z0-9-]{1,127}$/u)
    expect(deriveManagedAgentSlug('agent.pc.local-coder.ABC123')).toBe(localSlug)
    expect(deriveManagedAgentSlug('agent.pc.local-coder.abc123')).toBe(localSlug)
  })

  it('reads live validity from the Agents API and rejects missing or disabled agents', async () => {
    const active = await validateManagedAgentLive({
      ai: { agents: { retrieve: async () => conversationAgent() } },
    }, 'agent.expert.research-analyst')
    expect(active.ok).toBe(true)

    const notFound = await validateManagedAgentLive({
      ai: { agents: { retrieve: async () => { throw Object.assign(new Error('not found'), { status: 404 }) } } },
    }, 'agent.expert.missing')
    expect(notFound).toMatchObject({ ok: false, reason: 'not-found' })

    const disabled = await validateManagedAgentLive({
      ai: { agents: { retrieve: async () => conversationAgent({ status: 'disabled' }) } },
    }, 'agent.expert.research-analyst')
    expect(disabled).toMatchObject({ ok: false, reason: 'not-active' })
  })
})

describe('managed agent catalog merge', () => {
  it('merges catalog experts with managed agents and fills missing personas', async () => {
    const personaRows = {
      'zh-CN': new Map<string, string>(),
      'en-US': new Map<string, string>(),
    }
    const retrieve = vi.fn(async (agentId: string) =>
      agentId === 'agent.expert.research-analyst' ? conversationAgent() : undefined)
    const merged = await mergeManagedAgentsIntoCatalog(
      [{
        slug: 'research-analyst',
        agentId: 'agent.expert.research-analyst',
        name: '研究分析师',
        nameEn: 'Research Analyst',
        description: '分析研究证据',
        descriptionEn: 'Analyzes research evidence.',
        emoji: '🔎',
        divisionCode: 'research',
      }],
      personaRows,
      [localAgent()],
      retrieve,
    )
    expect(retrieve).toHaveBeenCalledWith('agent.expert.research-analyst')
    expect(merged.experts.map(expert => expert.slug)).toEqual([
      'research-analyst',
      deriveManagedAgentSlug('agent.pc.local-coder.abc123'),
    ])
    expect(merged.experts[0]).toMatchObject({
      agentId: 'agent.expert.research-analyst',
      agentKind: 'conversation',
      source: 'agent',
    })
    expect(merged.experts[1]).toMatchObject({
      agentKind: 'local-execution',
      runtimeEngine: 'codex',
      source: 'agent',
    })
    expect(merged.extraPersonas['zh-CN'].get('research-analyst')).toBe('You are a rigorous research analyst.')
    expect(merged.extraPersonas['en-US'].get(deriveManagedAgentSlug('agent.pc.local-coder.abc123')))
      .toContain('local codex engine')
  })

  it('skips invalid managed agents instead of exposing them as summonable', async () => {
    const merged = await mergeManagedAgentsIntoCatalog(
      [],
      { 'zh-CN': new Map(), 'en-US': new Map() },
      [conversationAgent({ status: 'disabled', agentId: 'agent.x.disabled' })],
    )
    expect(merged.experts).toEqual([])
  })

  it('renders the local expert prompt template when system prompt is missing', () => {
    const record = conversationAgent({
      managementProfile: {},
      defaultCodeTaskIntent: { prompt: '旧默认任务提示，不是系统提示词' },
      displayName: '本地专家',
    })
    const projected = toSummonableManagedAgent(record)
    expect(projected?.prompt).toContain('本地专家')
    expect(projected?.prompt).not.toContain('{name}')
    expect(projected?.prompt).not.toContain('旧默认任务提示')
    const local = toSummonableManagedAgent(localAgent({
      displayName: '本地专家',
      managementProfile: {},
    }))
    expect(local?.prompt).toContain('本地专家')
    expect(local?.prompt).toContain('codex')
  })

  it('uses the configured system prompt verbatim instead of the template', () => {
    const projected = toSummonableManagedAgent(conversationAgent({
      displayName: '本地专家',
      description: '用于模板的描述',
      managementProfile: { systemPrompt: '  已配置的系统提示词  ' },
    }))
    expect(projected?.prompt).toBe('已配置的系统提示词')
    expect(projected?.prompt).not.toContain('本地专家')
    expect(projected?.prompt).not.toContain('请以该专家的专业身份完成任务')
  })

  it('reads a legacy Agents PC system prompt from the draft constraints', () => {
    const projected = toSummonableManagedAgent(conversationAgent({
      managementProfile: {},
      defaultCodeTaskIntent: {
        constraints: [
          'agent.type=normal',
          `sdkwork.agent.pc.config:${JSON.stringify({ systemPrompt: '旧版配置的系统提示词' })}`,
        ],
      },
    }))
    expect(projected?.prompt).toBe('旧版配置的系统提示词')
  })

  it('falls back to manifest display name when record displayName is missing', () => {
    const projected = toSummonableManagedAgent(conversationAgent({
      displayName: '',
      manifest: {
        ...conversationAgent().manifest,
        display_name: '清单命名专家',
      },
      managementProfile: {},
    }))
    expect(projected?.name).toBe('清单命名专家')
    expect(projected?.prompt).toContain('清单命名专家')
  })

  it('projects a summonable shape with kind and prompt', () => {
    expect(toSummonableManagedAgent(localAgent())).toMatchObject({
      slug: deriveManagedAgentSlug('agent.pc.local-coder.abc123'),
      agentKind: 'local-execution',
      runtimeEngine: 'codex',
    })
    expect(asManagedAgentRecord({} as never)).toMatchObject({ agentId: '', displayName: '' })
  })
})

describe('managed agent catalog sync', () => {
  it('pushes created agents and enterprise-admin experts into the Host overlay', async () => {
    const calls: { method: string; payload: unknown }[] = []
    const remote = {
      async syncSdkworkCatalog(payload: { experts: { slug: string; agentKind?: string; agentId?: string }[]; teams: unknown[] }) {
        calls.push({ method: 'catalog', payload })
        return { ok: true as const, value: { experts: payload.experts.length, teams: 0 } }
      },
      async syncSdkworkPersonas(payload: { locale: string; personas: { slug: string; text: string }[] }) {
        calls.push({ method: `personas:${payload.locale}`, payload })
        return { ok: true as const, value: { count: payload.personas.length } }
      },
    }
    const page = <T,>(items: T[]) => ({ items, pageInfo: { hasMore: false } })
    const client = {
      ai: {
        experts: {
          divisions: { list: async () => page([{ code: 'research', name: '研究', nameEn: 'Research', sortOrder: 1, expertCount: 1 }]) },
          list: async () => page([{
            slug: 'research-analyst',
            agentId: 'agent.expert.research-analyst',
            name: '研究分析师',
            nameEn: 'Research Analyst',
            description: '分析研究证据',
            descriptionEn: 'Analyzes research evidence.',
            emoji: '🔎',
            divisionCode: 'research',
            tags: ['expert'],
          }]),
        },
        expertTeams: { list: async () => page([]) },
        // The seeded catalog expert has no persona row in this deployment; its
        // managed-agent record supplies the persona through the retrieve fallback.
        expertPersonas: { list: async () => page([]) },
        agents: {
          list: async (params: { scope?: string }) => page(params.scope === 'market'
            ? [{ ...localAgent(), status: 'active' }]
            : [{ ...conversationAgent(), status: 'draft', managementProfile: { systemPrompt: '新专家提示词' } }]),
          retrieve: async () => conversationAgent(),
        },
      },
    }
    const summary = await syncExpertCatalogFromSdkworkAgents({ client: client as never, remote, locale: 'zh-CN' })
    expect(summary.experts).toBe(2)
    const catalog = calls.find(call => call.method === 'catalog')!.payload as {
      experts: { slug: string; agentId?: string; agentKind?: string; runtimeEngine?: string; source?: string }[]
    }
    const research = catalog.experts.find(expert => expert.agentId === 'agent.expert.research-analyst')
    expect(research).toMatchObject({ agentKind: 'conversation', source: 'agent' })
    const local = catalog.experts.find(expert => expert.agentId === 'agent.pc.local-coder.abc123')
    expect(local).toMatchObject({ agentKind: 'local-execution', runtimeEngine: 'codex', source: 'agent' })
    const zh = calls.find(call => call.method === 'personas:zh-CN')!.payload as { personas: { slug: string; text: string }[] }
    expect(zh.personas.find(row => row.slug === 'research-analyst')?.text).toBe('新专家提示词')
  })
})

describe('summon validation', () => {
  it('runs validate before enable and reports a validation refusal without opening a session', async () => {
    const fail = vi.fn()
    const enable = vi.fn()
    const openConversation = vi.fn()
    const action = createSummonAction({
      validate: async () => { throw new Error('agent is disabled') },
      enable,
      openConversation,
      resolveSummon: () => ({ bind: vi.fn() }),
      focus: vi.fn(),
      fail,
    })
    action({ kind: 'expert', slug: 'x', name: 'X', agentId: 'agent.x' })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(fail).toHaveBeenCalledWith({
      phase: 'validate',
      selection: expect.objectContaining({ slug: 'x' }),
      error: expect.any(Error),
    })
    expect(enable).not.toHaveBeenCalled()
    expect(openConversation).not.toHaveBeenCalled()
  })

  it('uses the refined selection a successful validation returns', async () => {
    const enable = vi.fn(async () => {})
    const bind = vi.fn(async () => true)
    const action = createSummonAction({
      validate: async selection => ({ ...selection, slug: 'canonical-slug', source: 'agent' }),
      enable,
      openConversation: async () => 'session-1',
      resolveSummon: () => ({ bind }),
      focus: vi.fn(),
      fail: vi.fn(),
    })
    action({ kind: 'expert', slug: 'x', name: 'X' })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(enable).toHaveBeenCalledWith(expect.objectContaining({ slug: 'canonical-slug', source: 'agent' }))
    expect(bind).toHaveBeenCalledWith('session-1', expect.objectContaining({ slug: 'canonical-slug' }))
  })
})

describe('expert creation alignment with enterprise admin', () => {
  it('builds the expert manifest identity, runtime and archive distribution', () => {
    expect(generateExpertSlug('产品评审专家')).toMatch(/^expert-[0-9a-f]{16}$/u)
    expect(generateExpertSlug('Research Analyst')).toMatch(/^research-analyst-[0-9a-f]{16}$/u)
    expect(expertDivisionFor('expert-engineering', 'conversation')).toBe('engineering')
    expect(expertDivisionFor('local-execution', 'local-execution')).toBe('specialized')

    const conversation = buildExpertCreateRequest({
      name: 'Research Analyst',
      description: 'Analyzes evidence',
      agentKind: 'conversation',
      categoryId: 'research',
    }, 'research-analyst-1234567890abcdef', '2026-12-28T00:00:00Z')
    expect(conversation).toMatchObject({
      agentId: 'agent.expert.research-analyst-1234567890abcdef',
      code: 'expert-research-analyst-1234567890abcdef',
      displayName: 'Research Analyst',
      visibility: 'tenant',
      implementationType: 'rig-rust',
      implementationKind: 'typed-local-provider',
      implementationProviderId: 'provider.rig.rust',
      tags: ['expert', 'conversation', 'research'],
      manifest: {
        domain: 'experts',
        agent_kind: 'conversation',
        category_code: 'expert-research',
        expert: { slug: 'research-analyst-1234567890abcdef', division_code: 'research', emoji: '', persona_locales: [] },
        runtime: { family: 'rig', engine: 'rig', provider_id: 'provider.rig.rust' },
      },
      managementProfile: { categoryId: 'expert-research', suggestedPrompts: [] },
    })

    const local = buildExpertCreateRequest({
      name: 'Codex Expert',
      description: 'Runs locally',
      agentKind: 'local-execution',
      runtimeEngine: 'codex',
      categoryId: 'local-execution',
    }, 'codex-expert-1234567890abcdef', '2026-12-28T00:00:00Z')
    expect(local).toMatchObject({
      implementationType: 'custom',
      implementationKind: 'protocol-adapter',
      implementationProviderId: 'provider.harness.local',
      managementProfile: { categoryId: 'expert-specialized', executionRoute: 'host' },
      manifest: {
        agent_kind: 'local-execution',
        category_code: 'expert-specialized',
        runtime: {
          family: 'harness',
          engine: 'codex',
          protocol: 'harness.agent.runtime.v1',
        },
        distribution: {
          kind: 'archive',
          format: 'zip',
          archiveRef: 'archive.sdkwork.codex-cli',
          entrypoint: 'codex/manifest.json',
        },
      },
    })
  })

  it('keeps expert identity across editor updates', () => {
    const current = {
      ...conversationAgent(),
      version: '7',
      manifest: {
        ...conversationAgent().manifest,
        expert: {
          slug: 'research-analyst',
          division_code: 'research',
          emoji: '🔎',
          persona_locales: ['zh-CN', 'en-US'],
        },
      },
    }
    const body = buildExpertUpdateRequest(current, {
      name: 'Senior Research Analyst',
      description: 'Updated description',
      systemPrompt: 'Updated prompt',
      agentKind: 'conversation',
    }, '2026-12-28T00:00:00Z')
    expect(body).toMatchObject({
      displayName: 'Senior Research Analyst',
      expectedVersion: '7',
      implementationType: 'rig-rust',
      manifest: {
        domain: 'experts',
        agent_id: 'agent.expert.research-analyst',
        agent_kind: 'conversation',
        category_code: 'expert-research',
        expert: { slug: 'research-analyst', division_code: 'research' },
      },
      managementProfile: {
        categoryId: 'expert-research',
        systemPrompt: 'Updated prompt',
      },
    })
  })

  it('retries a slug collision when creating through the App SDK', async () => {
    const create = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { status: 409 }))
      .mockResolvedValueOnce({ agentId: 'agent.expert.retry-abcdef1234567890', version: '1' })
    const result = await createExpertThroughAgentsApp(
      { ai: { agents: { create, update: vi.fn(), retrieve: vi.fn() } } },
      { name: 'Retry', description: '', agentKind: 'conversation', categoryId: 'research' },
    )
    expect(create).toHaveBeenCalledTimes(2)
    expect(result.id).toBe('agent.expert.retry-abcdef1234567890')
  })

  it('rewrites generic agent create and update calls into expert authoring', async () => {
    const create = vi.fn(async (body: Record<string, unknown>) => ({
      agentId: body.agentId,
      displayName: body.displayName,
      version: '1',
    }))
    const retrieve = vi.fn(async () => conversationAgent())
    const update = vi.fn(async (_id: string, body: Record<string, unknown>) => ({
      ...conversationAgent(),
      manifest: body.manifest,
      version: '2',
    }))
    const client = createExpertAuthoringAgentsClient({
      ai: {
        agents: { create, update, retrieve },
        other: { list: async () => [] },
      },
      auth: { token: 't' },
    })
    const created = await client.ai.agents.create({
      agentId: 'agent.pc.analyst.1234',
      code: 'agent.pc.analyst.1234',
      displayName: 'Analyst',
      description: 'Analyzes things',
      visibility: 'private',
      manifest: {
        agent_kind: 'conversation',
        domain: 'research',
        runtime: { family: 'rig', engine: 'rig' },
      },
      managementProfile: { categoryId: 'research' },
      allowedRoleCodes: ['org_admin'],
      requestedAt: '2026-12-28T00:00:00Z',
    })
    expect(created.agentId).toMatch(/^agent\.expert\.analyst-[0-9a-f]{16}$/u)
    const createBody = create.mock.calls[0]![0]
    expect(createBody).toMatchObject({
      visibility: 'tenant',
      manifest: { domain: 'experts', agent_kind: 'conversation', category_code: 'expert-research' },
      tags: ['expert', 'conversation', 'research'],
    })
    expect(expertCreationConfigFromAgentBody(createBody)).toMatchObject({
      name: 'Analyst',
      agentKind: 'conversation',
      categoryId: 'expert-research',
    })

    const updated = await client.ai.agents.update('agent.expert.research-analyst', {
      displayName: 'Research Analyst',
      description: 'Updated',
      expectedVersion: '1',
      manifest: { agent_kind: 'conversation', domain: 'research', runtime: { family: 'rig', engine: 'rig' } },
      managementProfile: { categoryId: 'research', systemPrompt: 'New prompt' },
      requestedAt: '2026-12-28T00:00:00Z',
    })
    expect(retrieve).toHaveBeenCalledWith('agent.expert.research-analyst')
    expect(update).toHaveBeenCalledTimes(1)
    const updateBody = update.mock.calls[0]![1]
    expect(updateBody).toMatchObject({
      expectedVersion: '1',
      manifest: { domain: 'experts', category_code: 'expert-research', expert: { division_code: 'research' } },
      managementProfile: { systemPrompt: 'New prompt' },
    })
    expect(updated.agentId).toBe('agent.expert.research-analyst')
    // Other namespaces pass through untouched.
    expect(client.ai.other.list).toEqual(expect.any(Function))
  })
})
