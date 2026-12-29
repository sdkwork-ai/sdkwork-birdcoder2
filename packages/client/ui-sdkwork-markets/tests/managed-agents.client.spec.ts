import { describe, expect, it, vi } from 'vitest'
import {
  asManagedAgentRecord,
  catalogSlugForAgent,
  deriveManagedAgentSlug,
  directArchiveUrl,
  hasDownloadableLocalPackage,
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
        version: '1.0.0',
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
    expect(validateManagedAgent(conversationAgent({ status: 'deleted' })))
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
    expect(validateManagedAgent(conversationAgent({
      manifest: {
        ...conversationAgent().manifest,
        distribution: { kind: 'archive', format: 'zip', archiveRef: 'archive.sdkwork.codex-cli' },
      },
    }))).toEqual({ valid: false, reason: 'invalid-distribution' })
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
    const baseDistribution = localAgent().manifest?.distribution as Record<string, unknown>
    for (const broken of [
      { ...baseDistribution, entrypoint: '' },
      { ...baseDistribution, version: '' },
      { ...baseDistribution, checksum: 'not-a-sha256' },
      { ...baseDistribution, kind: 'manifest' },
      { ...baseDistribution, archiveRef: '', driveUri: '' },
    ]) {
      expect(validateManagedAgent(localAgent({
        manifest: { ...localAgent().manifest, distribution: broken },
      }))).toEqual({ valid: false, reason: 'invalid-distribution' })
    }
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

    const enveloped = await validateManagedAgentLive({
      ai: { agents: { retrieve: async () => ({ data: { item: conversationAgent() } }) } },
    }, 'agent.expert.research-analyst')
    expect(enveloped.ok).toBe(true)

    const notFound = await validateManagedAgentLive({
      ai: { agents: { retrieve: async () => { throw Object.assign(new Error('not found'), { status: 404 }) } } },
    }, 'agent.expert.missing')
    expect(notFound).toMatchObject({ ok: false, reason: 'not-found' })

    const sdkNotFound = await validateManagedAgentLive({
      ai: {
        agents: {
          retrieve: async () => {
            throw Object.assign(new Error('agent not found'), { httpStatus: 404, code: 'NOT_FOUND', problem: { status: 404 } })
          },
        },
      },
    }, 'agent.expert.missing')
    expect(sdkNotFound).toMatchObject({ ok: false, reason: 'not-found' })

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
      source: 'catalog',
    })
    expect(merged.experts[1]).toMatchObject({
      agentKind: 'local-execution',
      runtimeEngine: 'codex',
      source: 'agent',
    })
    expect(merged.extraPersonas['zh-CN'].get('research-analyst')).toBe('You are a rigorous research analyst.')
    // A managed agent without a configured system prompt sends no persona
    // override; the Host renders the local template (or installed package
    // instructions) at summon time.
    expect(merged.extraPersonas['zh-CN'].has(deriveManagedAgentSlug('agent.pc.local-coder.abc123'))).toBe(false)
    expect(merged.extraPersonas['en-US'].has(deriveManagedAgentSlug('agent.pc.local-coder.abc123'))).toBe(false)
  })

  it('lets a configured managed-agent prompt override a seeded catalog persona', async () => {
    const personaRows = {
      'zh-CN': new Map([['research-analyst', '种子中文人格']]),
      'en-US': new Map([['research-analyst', 'Seeded English persona']]),
    }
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
      [conversationAgent({
        managementProfile: { categoryId: 'expert-research', systemPrompt: '用户编辑后的提示词' },
      })],
    )
    expect(merged.extraPersonas['zh-CN'].get('research-analyst')).toBe('用户编辑后的提示词')
    expect(merged.extraPersonas['en-US'].get('research-analyst')).toBe('用户编辑后的提示词')
  })

  it('keeps a seeded catalog row when its linked managed agent record is invalid', async () => {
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
      { 'zh-CN': new Map([['research-analyst', '来自目录的提示词']]), 'en-US': new Map() },
      [conversationAgent({ status: 'disabled' })],
    )
    expect(merged.experts).toHaveLength(1)
    expect(merged.experts[0]).toMatchObject({ slug: 'research-analyst', source: 'catalog' })
  })

  it('resolves the canonical catalog slug for a managed agent', () => {
    const experts = [
      { slug: 'reviewer', agentId: 'agent.expert.reviewer' },
      { slug: 'agent-abc-hash', agentId: 'agent.expert.agent-abc' },
      { slug: 'ignored' },
    ]
    expect(catalogSlugForAgent(experts, 'agent.expert.agent-abc')).toBe('agent-abc-hash')
    expect(catalogSlugForAgent(experts, 'agent.expert.missing')).toBeUndefined()
    expect(catalogSlugForAgent(experts, '  ')).toBeUndefined()
  })

  it('skips invalid managed agents instead of exposing them as summonable', async () => {
    const merged = await mergeManagedAgentsIntoCatalog(
      [],
      { 'zh-CN': new Map(), 'en-US': new Map() },
      [conversationAgent({ status: 'disabled', agentId: 'agent.x.disabled' })],
    )
    expect(merged.experts).toEqual([])
  })

  it('renders template fields literally when an expert name contains replacement tokens', () => {
    const projected = toSummonableManagedAgent(conversationAgent({
      displayName: '$& 专家',
      description: '描述 $` 内容',
      managementProfile: {},
    }))
    expect(projected?.prompt).toContain('$& 专家')
    expect(projected?.prompt).toContain('描述 $` 内容')
    expect(projected?.prompt).not.toContain('{name}')
  })

  it('keeps placeholder-like text in managed agent names and descriptions literal', () => {
    const projected = toSummonableManagedAgent(conversationAgent({
      displayName: '{description} Expert',
      description: 'Focus on {name}',
      managementProfile: {},
    }))
    expect(projected?.prompt).toContain('{description} Expert')
    expect(projected?.prompt).toContain('Focus on {name}')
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

  it('honors a real legacy PC prompt even when the backend profile has other fields', () => {
    const projected = toSummonableManagedAgent(conversationAgent({
      managementProfile: { categoryId: 'expert-research' },
      defaultCodeTaskIntent: {
        constraints: [
          'agent.type=normal',
          `sdkwork.agent.pc.config:${JSON.stringify({ systemPrompt: '旧版配置的系统提示词' })}`,
        ],
      },
    }))
    expect(projected?.prompt).toBe('旧版配置的系统提示词')
  })

  it('does not treat the legacy description fallback as a configured prompt', () => {
    const record = conversationAgent({
      description: '研究描述',
      manifest: {
        ...conversationAgent().manifest,
        description: 'Analyzes research evidence.',
      },
      managementProfile: { categoryId: 'expert-research' },
      defaultCodeTaskIntent: {
        constraints: [
          'agent.type=normal',
          `sdkwork.agent.pc.config:${JSON.stringify({ systemPrompt: 'Analyzes research evidence.' })}`,
        ],
      },
    })
    const projected = toSummonableManagedAgent(record)
    expect(projected?.prompt).toContain('研究描述')
    expect(projected?.prompt).not.toContain('Analyzes research evidence.')
  })

  it('treats an explicitly cleared canonical prompt as empty instead of reviving the legacy draft prompt', () => {
    const projected = toSummonableManagedAgent(conversationAgent({
      displayName: '清除提示词专家',
      managementProfile: { systemPrompt: '   ' },
      defaultCodeTaskIntent: {
        constraints: [
          'agent.type=normal',
          `sdkwork.agent.pc.config:${JSON.stringify({ systemPrompt: '旧版配置的系统提示词' })}`,
        ],
      },
    }))
    expect(projected?.prompt).toContain('清除提示词专家')
    expect(projected?.prompt).not.toContain('旧版配置的系统提示词')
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
    const numericSize = toSummonableManagedAgent(localAgent({
      manifest: {
        ...localAgent().manifest,
        distribution: {
          ...localAgent().manifest?.distribution as Record<string, unknown>,
          sizeBytes: 4096,
        },
      },
    }))
    expect(numericSize?.localPackage?.sizeBytes).toBe(4096)
    expect(asManagedAgentRecord({} as never)).toMatchObject({ agentId: '', displayName: '' })
  })

  it('distinguishes downloadable archiveRef URLs from catalog package references', () => {
    expect(directArchiveUrl('archive.sdkwork.openclaw')).toBeUndefined()
    expect(directArchiveUrl('https://cdn.example.com/expert.zip?token=1')).toBe('https://cdn.example.com/expert.zip?token=1')
    expect(hasDownloadableLocalPackage({
      version: '1.0.0', entrypoint: 'openclaw/manifest.json', archiveRef: 'https://cdn.example.com/expert.zip',
    })).toBe(true)
    expect(hasDownloadableLocalPackage({
      version: '1.0.0', entrypoint: 'openclaw/manifest.json', archiveRef: 'archive.sdkwork.openclaw',
    })).toBe(false)
    expect(hasDownloadableLocalPackage({
      version: '1.0.0', entrypoint: 'openclaw/manifest.json', driveUri: 'drive://spaces/s/nodes/n',
    })).toBe(true)
    expect(hasDownloadableLocalPackage({
      version: '1.0.0', entrypoint: 'openclaw/manifest.json', archiveRef: 'drive://spaces/s/nodes/n',
    })).toBe(true)
  })

  it('maps the Agents PC local-execution category code to the default expert division', () => {
    const projected = toSummonableManagedAgent(localAgent({
      manifest: {
        ...localAgent().manifest,
        domain: 'local-execution',
        category_code: 'local-execution',
      },
      managementProfile: { categoryId: 'local-execution' },
    }))
    expect(projected?.divisionCode).toBe('specialized')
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
    const page = <T>(items: T[]) => ({ items, pageInfo: { hasMore: false } })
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
    expect(research).toMatchObject({ agentKind: 'conversation', source: 'catalog' })
    const local = catalog.experts.find(expert => expert.agentId === 'agent.pc.local-coder.abc123')
    expect(local).toMatchObject({ agentKind: 'local-execution', runtimeEngine: 'codex', source: 'agent' })
    const zh = calls.find(call => call.method === 'personas:zh-CN')!.payload as { personas: { slug: string; text: string }[] }
    expect(zh.personas.find(row => row.slug === 'research-analyst')?.text).toBe('新专家提示词')
  })
})

describe('managed agent catalog sync fallbacks', () => {
  it('reads the unscoped owner list when the backend rejects the scope parameter', async () => {
    const calls: { method: string; payload: unknown }[] = []
    const remote = {
      async syncSdkworkCatalog(payload: { experts: unknown[]; teams: unknown[] }) {
        calls.push({ method: 'catalog', payload })
        return { ok: true as const, value: { experts: payload.experts.length, teams: 0 } }
      },
      async syncSdkworkPersonas(payload: { personas: unknown[] }) {
        calls.push({ method: 'personas', payload })
        return { ok: true as const, value: { count: payload.personas.length } }
      },
    }
    const page = <T>(items: T[]) => ({ items, pageInfo: { hasMore: false } })
    const client = {
      ai: {
        experts: {
          divisions: { list: async () => page([]) },
          list: async () => page([]),
        },
        expertTeams: { list: async () => page([]) },
        expertPersonas: { list: async () => page([]) },
        agents: {
          list: async (params?: { scope?: string }) => {
            if (params?.scope !== undefined) throw new Error('unsupported scope')
            return page([localAgent()])
          },
        },
      },
    }
    const summary = await syncExpertCatalogFromSdkworkAgents({ client: client as never, remote, locale: 'zh-CN' })
    expect(summary.experts).toBe(1)
    const experts = (calls.find(call => call.method === 'catalog')!.payload as { experts: { agentId?: string }[] }).experts
    expect(experts[0]?.agentId).toBe('agent.pc.local-coder.abc123')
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
      allowedRoleCodes: ['org_admin', 'member'],
      visibility: 'organization',
    }, '2026-12-28T00:00:00Z')
    expect(body).toMatchObject({
      displayName: 'Senior Research Analyst',
      expectedVersion: '7',
      implementationType: 'rig-rust',
      visibility: 'organization',
      allowedRoleCodes: ['org_admin', 'member'],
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

  it('keeps catalog archive defaults when a shared-editor distribution omits optional fields', () => {
    const current = localAgent({
      manifest: {
        ...localAgent().manifest,
        distribution: {
          kind: 'archive',
          format: 'zip',
          archiveRef: 'archive.sdkwork.openclaw',
          version: '1.0.0',
          entrypoint: 'openclaw/manifest.json',
          installMode: 'extract',
          checksum: null,
        },
      },
    })
    const body = buildExpertUpdateRequest(current, {
      agentKind: 'local-execution',
      runtimeEngine: 'openclaw',
      distribution: {
        kind: 'archive',
        format: 'zip',
        archiveRef: 'archive.sdkwork.openclaw',
        version: '2.0.0',
        entrypoint: 'openclaw/manifest.json',
        installMode: undefined,
        checksum: undefined,
        driveUri: 'drive://spaces/s/nodes/n',
      },
    }, '2026-12-28T00:00:00Z')
    expect(body.manifest.distribution).toMatchObject({
      kind: 'archive',
      format: 'zip',
      version: '2.0.0',
      installMode: 'extract',
    })
  })

  it('preserves stored suggested prompts on partial expert updates', () => {
    const current = {
      ...conversationAgent(),
      managementProfile: {
        categoryId: 'expert-research',
        systemPrompt: 'You are a rigorous research analyst.',
        suggestedPrompts: ['Summarize findings', 'List open questions'],
      },
    }
    const preserved = buildExpertUpdateRequest(current, { name: 'Renamed' }, '2026-12-28T00:00:00Z')
    expect((preserved.managementProfile as Record<string, unknown>).suggestedPrompts)
      .toEqual(['Summarize findings', 'List open questions'])
    const cleared = buildExpertUpdateRequest(current, { suggestedPrompts: [] }, '2026-12-28T00:00:00Z')
    expect((cleared.managementProfile as Record<string, unknown>).suggestedPrompts).toEqual([])
    const replaced = buildExpertUpdateRequest(current, { suggestedPrompts: ['New prompt'] }, '2026-12-28T00:00:00Z')
    expect((replaced.managementProfile as Record<string, unknown>).suggestedPrompts).toEqual(['New prompt'])
  })

  it('retries a slug collision when creating through the App SDK', async () => {
    const create = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), {
        httpStatus: 409,
        problem: { status: 409, code: 'CONFLICT' },
      }))
      .mockResolvedValueOnce({ agentId: 'agent.expert.retry-abcdef1234567890', version: '1' })
    const result = await createExpertThroughAgentsApp(
      { ai: { agents: { create, update: vi.fn(), retrieve: vi.fn() } } },
      { name: 'Retry', description: '', agentKind: 'conversation', categoryId: 'research' },
    )
    expect(create).toHaveBeenCalledTimes(2)
    expect(result.id).toBe('agent.expert.retry-abcdef1234567890')

    const codeOnly = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'CONFLICT' }))
      .mockResolvedValueOnce({ agentId: 'agent.expert.retry-code-abcdef1234567890', version: '1' })
    const coded = await createExpertThroughAgentsApp(
      { ai: { agents: { create: codeOnly, update: vi.fn(), retrieve: vi.fn() } } },
      { name: 'Retry Code', description: '', agentKind: 'conversation', categoryId: 'research' },
    )
    expect(codeOnly).toHaveBeenCalledTimes(2)
    expect(coded.id).toBe('agent.expert.retry-code-abcdef1234567890')
  })

  it('surfaces nested ProblemDetail detail and field errors when expert authoring fails', async () => {
    const failure = Object.assign(new Error('request failed'), {
      httpStatus: 422,
      problem: {
        status: 422,
        code: 40001,
        title: 'Validation failed',
        detail: 'The expert definition is invalid.',
        errors: [{ field: 'manifest', message: 'is required' }],
      },
    })
    const create = vi.fn().mockRejectedValue(failure)
    await expect(createExpertThroughAgentsApp(
      { ai: { agents: { create, update: vi.fn(), retrieve: vi.fn() } } },
      { name: 'Broken', description: '', agentKind: 'conversation', categoryId: 'research' },
    )).rejects.toThrow('The expert definition is invalid. (manifest: is required)')

    const retrieve = vi.fn().mockRejectedValue(failure)
    const client = createExpertAuthoringAgentsClient({
      ai: { agents: { create: vi.fn(), update: vi.fn(), retrieve } },
    })
    await expect(client.ai.agents.update('agent.expert.broken', { displayName: 'Broken' }))
      .rejects.toThrow('The expert definition is invalid. (manifest: is required)')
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
      managementProfile: {
        categoryId: 'research',
        systemPrompt: 'Analyze with rigor.',
        model: 'deepseek-chat',
        memoryEnabled: true,
      },
      defaultCodeTaskIntent: { prompt: 'legacy', constraints: [] },
      allowedRoleCodes: ['org_admin'],
      requestedAt: '2026-12-28T00:00:00Z',
    })
    expect(created.agentId).toMatch(/^agent\.expert\.analyst-[0-9a-f]{16}$/u)
    const createBody = create.mock.calls[0]![0]
    expect(createBody).toMatchObject({
      visibility: 'tenant',
      manifest: { domain: 'experts', agent_kind: 'conversation', category_code: 'expert-research' },
      tags: ['expert', 'conversation', 'research'],
      managementProfile: {
        categoryId: 'expert-research',
        systemPrompt: 'Analyze with rigor.',
        model: 'deepseek-chat',
        memoryEnabled: true,
      },
      allowedRoleCodes: ['org_admin'],
    })
    expect(expertCreationConfigFromAgentBody(createBody)).toMatchObject({
      name: 'Analyst',
      agentKind: 'conversation',
      categoryId: 'expert-research',
      systemPrompt: 'Analyze with rigor.',
      model: 'deepseek-chat',
      memoryEnabled: true,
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
    // A clean record without a stored legacy intent does not gain one from the
    // shared editor's update body.
    expect(updateBody).not.toHaveProperty('defaultCodeTaskIntent')
    expect(updated.agentId).toBe('agent.expert.research-analyst')
    // Other namespaces pass through untouched.
    expect(client.ai.other.list).toEqual(expect.any(Function))
  })

  it('does not persist the shared editor description fallback as an expert system prompt', async () => {
    const legacyConstraint = (systemPrompt: string) =>
      `sdkwork.agent.pc.config:${JSON.stringify({ systemPrompt, mcpServerKeys: ['docs'] })}`
    const stored = conversationAgent({
      description: '契约审查摘要',
      manifest: {
        ...conversationAgent().manifest,
        description: '契约审查摘要',
      },
      managementProfile: { categoryId: 'expert-research' },
      defaultCodeTaskIntent: {
        prompt: '契约审查摘要',
        contextPaths: [],
        constraints: ['agent.type=normal', legacyConstraint('契约审查摘要')],
      },
    })
    const retrieve = vi.fn(async () => stored)
    const update = vi.fn(async (_id: string, body: Record<string, unknown>) => ({
      ...stored,
      ...body,
      version: '2',
    }))
    const client = createExpertAuthoringAgentsClient({
      ai: { agents: { create: vi.fn(), update, retrieve } },
    })
    const sentLegacySystemPrompt = (body: Record<string, unknown>): string | undefined => {
      const intent = body.defaultCodeTaskIntent as { constraints?: unknown[] } | undefined
      const constraint = intent?.constraints?.find(item =>
        typeof item === 'string' && item.startsWith('sdkwork.agent.pc.config:'))
      if (typeof constraint !== 'string') return undefined
      const config = JSON.parse(constraint.slice('sdkwork.agent.pc.config:'.length)) as {
        systemPrompt?: string
        mcpServerKeys?: string[]
      }
      expect(config.mcpServerKeys).toEqual(['docs'])
      return config.systemPrompt
    }
    await client.ai.agents.update(stored.agentId, {
      displayName: 'Renamed Analyst',
      description: '契约审查摘要',
      expectedVersion: '1',
      manifest: { agent_kind: 'conversation', description: '契约审查摘要' },
      managementProfile: { categoryId: 'expert-research', systemPrompt: '契约审查摘要' },
      defaultCodeTaskIntent: {
        prompt: '契约审查摘要',
        contextPaths: [],
        constraints: ['agent.type=normal', legacyConstraint('契约审查摘要')],
      },
    })
    const fallbackBody = update.mock.calls[0]![1]
    expect(fallbackBody.managementProfile).not.toHaveProperty('systemPrompt')
    // The shared editor writes its normalized fallback into the legacy PC
    // constraint too; the expert update clears it there so neither the Host
    // nor a later editor round-trip revives the description as a prompt.
    expect(sentLegacySystemPrompt(fallbackBody)).toBe('')

    update.mockClear()
    retrieve.mockResolvedValue({ ...stored, version: '2' })
    await client.ai.agents.update(stored.agentId, {
      displayName: 'Renamed Analyst',
      description: '契约审查摘要',
      expectedVersion: '2',
      manifest: { agent_kind: 'conversation', description: '契约审查摘要' },
      managementProfile: { categoryId: 'expert-research', systemPrompt: '只做契约风险清单。' },
      defaultCodeTaskIntent: {
        prompt: '契约审查摘要',
        contextPaths: [],
        constraints: ['agent.type=normal', legacyConstraint('契约审查摘要')],
      },
    })
    const promptBody = update.mock.calls[0]![1]
    expect(promptBody.managementProfile).toMatchObject({
      systemPrompt: '只做契约风险清单。',
    })
    expect(sentLegacySystemPrompt(promptBody)).toBe('只做契约风险清单。')

    update.mockClear()
    retrieve.mockResolvedValue({ ...stored, version: '3' })
    await client.ai.agents.update(stored.agentId, {
      displayName: 'Renamed Analyst',
      description: '契约审查摘要',
      expectedVersion: '3',
      manifest: { agent_kind: 'conversation', description: '契约审查摘要' },
      managementProfile: { categoryId: 'expert-research', systemPrompt: '' },
      defaultCodeTaskIntent: {
        prompt: '契约审查摘要',
        contextPaths: [],
        constraints: ['agent.type=normal', legacyConstraint('旧提示词')],
      },
    })
    const clearedBody = update.mock.calls[0]![1]
    expect(clearedBody.managementProfile).toMatchObject({ systemPrompt: '' })
    expect(sentLegacySystemPrompt(clearedBody)).toBe('')

    update.mockClear()
    retrieve.mockResolvedValue({
      ...conversationAgent({
        description: '契约审查摘要',
        manifest: {
          ...conversationAgent().manifest,
          description: '契约审查摘要',
        },
        managementProfile: null,
        defaultCodeTaskIntent: {
          prompt: '契约审查摘要',
          contextPaths: [],
          constraints: ['agent.type=normal', legacyConstraint('契约审查摘要')],
        },
      }),
      version: '4',
    })
    await client.ai.agents.update(stored.agentId, {
      displayName: 'Renamed Analyst',
      description: '契约审查摘要',
      expectedVersion: '4',
      manifest: { agent_kind: 'conversation', description: '契约审查摘要' },
      managementProfile: { categoryId: 'expert-research', systemPrompt: '契约审查摘要' },
      defaultCodeTaskIntent: {
        prompt: '契约审查摘要',
        contextPaths: [],
        constraints: ['agent.type=normal', legacyConstraint('契约审查摘要')],
      },
    })
    const legacyBody = update.mock.calls[0]![1]
    expect(legacyBody.managementProfile).not.toHaveProperty('systemPrompt')
    expect(sentLegacySystemPrompt(legacyBody)).toBe('')
  })

  it('keeps a real legacy prompt when the editor sends the description fallback', async () => {
    const legacyConstraint = (systemPrompt: string) =>
      `sdkwork.agent.pc.config:${JSON.stringify({ systemPrompt, mcpServerKeys: ['docs'] })}`
    const stored = conversationAgent({
      description: '契约审查摘要',
      manifest: {
        ...conversationAgent().manifest,
        description: '契约审查摘要',
      },
      managementProfile: { categoryId: 'expert-research' },
      defaultCodeTaskIntent: {
        prompt: '契约审查摘要',
        contextPaths: [],
        constraints: ['agent.type=normal', legacyConstraint('旧版真实提示词')],
      },
    })
    const retrieve = vi.fn(async () => stored)
    const update = vi.fn(async (_id: string, body: Record<string, unknown>) => ({
      ...stored,
      ...body,
      version: '2',
    }))
    const client = createExpertAuthoringAgentsClient({
      ai: { agents: { create: vi.fn(), update, retrieve } },
    })
    await client.ai.agents.update(stored.agentId, {
      displayName: '方案审查专家',
      description: '契约审查摘要',
      expectedVersion: '1',
      manifest: { agent_kind: 'conversation', description: '契约审查摘要' },
      managementProfile: { categoryId: 'expert-research', systemPrompt: '契约审查摘要' },
      defaultCodeTaskIntent: {
        prompt: '契约审查摘要',
        contextPaths: [],
        constraints: ['agent.type=normal', legacyConstraint('契约审查摘要')],
      },
    })
    const body = update.mock.calls[0]![1]
    expect((body.managementProfile as Record<string, unknown>).systemPrompt).toBe('旧版真实提示词')
  })

  it('unwraps enveloped records and leaves ordinary managed-agent updates untouched', async () => {
    const retrieve = vi.fn(async (_id: string) => ({ data: { item: conversationAgent() } }))
    const update = vi.fn(async (_id: string, _body: Record<string, unknown>) => ({
      data: { item: { ...conversationAgent(), version: '2' } },
    }))
    const expertClient = createExpertAuthoringAgentsClient({
      ai: { agents: { create: vi.fn(), update, retrieve } },
    })
    const updated = await expertClient.ai.agents.update('agent.expert.research-analyst', {
      displayName: 'Research Analyst',
      description: 'Updated',
      expectedVersion: '1',
      manifest: { agent_kind: 'conversation' },
      managementProfile: { systemPrompt: 'New prompt' },
      requestedAt: '2026-12-28T00:00:00Z',
    })
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith('agent.expert.research-analyst', expect.objectContaining({
      manifest: expect.objectContaining({ domain: 'experts', category_code: 'expert-research' }),
    }))
    expect(updated).toMatchObject({ agentId: 'agent.expert.research-analyst', version: '2' })

    const ordinaryRetrieve = vi.fn(async (_id: string) => ({
      agentId: 'agent.pc.ordinary.1',
      displayName: 'Ordinary',
      status: 'active',
      manifest: { agent_kind: 'conversation', domain: 'intelligence' },
      managementProfile: {},
    }))
    const ordinaryUpdate = vi.fn(async (_id: string, _body: Record<string, unknown>) => ({
      agentId: 'agent.pc.ordinary.1',
      version: '4',
    }))
    const ordinaryClient = createExpertAuthoringAgentsClient({
      ai: { agents: { create: vi.fn(), update: ordinaryUpdate, retrieve: ordinaryRetrieve } },
    })
    const body = {
      displayName: 'Ordinary Renamed',
      description: 'Unchanged shape',
      manifest: { agent_kind: 'conversation', domain: 'intelligence' },
      managementProfile: { categoryId: 'general' },
      requestedAt: '2026-12-28T00:00:00Z',
    }
    await ordinaryClient.ai.agents.update('agent.pc.ordinary.1', body)
    expect(ordinaryUpdate).toHaveBeenCalledWith('agent.pc.ordinary.1', body)
  })
})
