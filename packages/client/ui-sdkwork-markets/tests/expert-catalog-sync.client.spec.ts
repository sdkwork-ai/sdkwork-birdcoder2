import { describe, expect, it, vi } from 'vitest'
import {
  syncExpertCatalogFromSdkworkAgents,
  type ExpertCatalogPage,
  type ExpertCatalogSdkClient,
  type ExpertCatalogSyncRemote,
} from '../src/client/expertCatalogSync.ts'
import type { ManagedAgentRecord } from '../src/client/managedAgents.ts'

function page<T>(items: T[]): ExpertCatalogPage<T> {
  return { items }
}

/** A scripted App SDK client: each list method records its calls and returns its pages. */
function fakeClient(script: {
  divisions: ExpertCatalogPage<{ code: string; name: string; nameEn: string; sortOrder: number; expertCount: number }>[]
  experts: ExpertCatalogPage<{
    slug: string
    agentId: string
    name: string
    nameEn: string
    description: string
    descriptionEn: string
    emoji: string
    divisionCode: string
    tags: string[]
  }>[]
  teams: ExpertCatalogPage<{ teamId: string; divisionCode?: string | null; name: string; description: string; tags: string[]; goal: string; constraints: string; deliveryRequirements: string; examples: string[]; coordinatorMode: 'template'; coordinatorTemplateId: 'product'; coordinatorPrompt: string; locale: 'zh-CN'; members: { expertSlug: string; expertAgentId: string; duty: string; instructions: string }[] }>[]
  personas: Record<'zh-CN' | 'en-US', ExpertCatalogPage<{ expertSlug: string; agentId: string; locale: 'zh-CN' | 'en-US'; persona: string; contentSha256: string }>[]>
  agents?: {
    mine?: ExpertCatalogPage<ManagedAgentRecord>[]
    market?: ExpertCatalogPage<ManagedAgentRecord>[]
  }
}): { client: ExpertCatalogSdkClient; calls: string[] } {
  const calls: string[] = []
  const next = <T>(label: string, pages: ExpertCatalogPage<T>[] | undefined, pageNumber: number): ExpertCatalogPage<T> => {
    calls.push(`${label}:${pageNumber}`)
    return pages?.[pageNumber - 1] ?? page([])
  }
  const agentsScript = script.agents
  const agents = agentsScript === undefined
    ? undefined
    : {
      list: async (params?: { page?: number; scope?: string }) => {
        const scope = params?.scope === 'market' ? 'market' : 'mine'
        return next(`agents:${scope}`, agentsScript[scope], params?.page ?? 1)
      },
    }
  const client = {
    ai: {
      experts: {
        divisions: { list: async (params?: { page?: number }) => next('divisions', script.divisions, params?.page ?? 1) },
        list: async (params?: { page?: number }) => next('experts', script.experts, params?.page ?? 1),
      },
      expertTeams: {
        list: async (params?: { page?: number; locale?: 'zh-CN' | 'en-US' }) => next('teams', script.teams, params?.page ?? 1),
      },
      expertPersonas: {
        list: async (params?: { page?: number; locale?: 'zh-CN' | 'en-US' }) => {
          const locale = params?.locale ?? 'zh-CN'
          return next(`personas:${locale}`, script.personas[locale], params?.page ?? 1)
        },
      },
      ...(agents === undefined ? {} : { agents }),
    },
  } as unknown as ExpertCatalogSdkClient
  return { client, calls }
}

/** A Remote double that records payloads and can fail one method. */
function fakeRemote(options: { failCatalog?: boolean; failPersonas?: boolean } = {}) {
  const calls: { method: string; payload: unknown }[] = []
  const remote: ExpertCatalogSyncRemote = {
    async syncSdkworkCatalog(payload) {
      calls.push({ method: 'catalog', payload })
      if (options.failCatalog === true) return { ok: false, error: { message: 'catalog rejected' } }
      return { ok: true, value: { experts: payload.experts.length, teams: payload.teams.length } }
    },
    async syncSdkworkPersonas(payload) {
      calls.push({ method: `personas:${payload.locale}`, payload })
      if (options.failPersonas === true) return { ok: false, error: { message: 'personas rejected' } }
      return { ok: true, value: { count: payload.personas.length } }
    },
  }
  return { remote, calls }
}

const division = { code: 'product', name: '产品', nameEn: 'Product', sortOrder: 10, expertCount: 2 }
const expertA = { slug: 'product-manager', agentId: 'agent.expert.product-manager', name: '产品经理', nameEn: 'Product Manager', description: '负责需求', descriptionEn: 'Owns requirements', emoji: '🧩', divisionCode: 'product', tags: ['expert'] }
const expertB = { slug: 'design-ux-researcher', agentId: 'agent.expert.design-ux-researcher', name: '用户研究员', nameEn: 'UX Researcher', description: '研究用户', descriptionEn: 'Studies users', emoji: '🔍', divisionCode: 'design', tags: ['expert'] }
const team = {
  teamId: 'team-product',
  name: '产品评审团',
  description: '评审产品',
  tags: ['评审'],
  goal: '评审',
  constraints: '仅评审，不改文件',
  deliveryRequirements: '清单',
  examples: ['评审需求'],
  coordinatorMode: 'template' as const,
  coordinatorTemplateId: 'product' as const,
  coordinatorPrompt: '',
  locale: 'zh-CN' as const,
  members: [
    { expertSlug: 'product-manager', expertAgentId: 'agent.expert.product-manager', duty: '需求', instructions: '检查需求' },
    { expertSlug: 'design-ux-researcher', expertAgentId: 'agent.expert.design-ux-researcher', duty: '体验', instructions: '检查体验' },
  ],
}
const personaZh = { expertSlug: 'product-manager', agentId: 'agent.expert.product-manager', locale: 'zh-CN' as const, persona: '中文人格', contentSha256: 'a'.repeat(64) }
const personaEn = { expertSlug: 'product-manager', agentId: 'agent.expert.product-manager', locale: 'en-US' as const, persona: 'English persona', contentSha256: 'b'.repeat(64) }

function managedAgent(slug: string, name: string, systemPrompt?: string): ManagedAgentRecord {
  return {
    agentId: `agent.expert.${slug}`,
    displayName: name,
    description: '静态审查专家',
    status: 'active',
    manifest: {
      schema_version: '1.0.0',
      manifest_type: 'agent',
      agent_id: `agent.expert.${slug}`,
      display_name: name,
      domain: 'experts',
      agent_kind: 'conversation',
      runtime: {
        family: 'rig',
        engine: 'rig',
        implementation_kind: 'typed-local-provider',
        implementation_type: 'rig-rust',
        provider_id: 'provider.rig.rust',
      },
      category_code: 'expert-specialized',
      expert: { slug, division_code: 'specialized', emoji: '', persona_locales: [] },
    },
    managementProfile: {
      categoryId: 'expert-specialized',
      ...(systemPrompt === undefined ? {} : { systemPrompt }),
    },
  }
}

describe('syncExpertCatalogFromSdkworkAgents', () => {
  it('pages through the catalog and pushes experts, teams and personas', async () => {
    const { client } = fakeClient({
      divisions: [page([division])],
      // Two full one-item pages prove the loop keeps reading until a short page.
      experts: [page([expertA]), page([expertB]), page([])],
      teams: [page([team]), page([])],
      personas: { 'zh-CN': [page([personaZh])], 'en-US': [page([personaEn])] },
    })
    const { remote, calls } = fakeRemote()
    // A page size of 1 keeps every non-empty page full, so the loop reads on.
    const summary = await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 1 })
    expect(summary).toEqual({ experts: 2, teams: 1, personas: 2 })

    const catalog = calls.find(call => call.method === 'catalog')!.payload as {
      experts: { slug: string; nameEn: string; divisionZh: string; custom: boolean }[]
      teams: { id: string; constraints: string; coordinatorTemplateVersion: number; members: unknown[] }[]
    }
    expect(catalog.experts.map(expert => expert.slug)).toEqual(['product-manager', 'design-ux-researcher'])
    expect(catalog.experts[0]).toMatchObject({ nameEn: 'Product Manager', divisionZh: '产品', custom: false })
    expect(catalog.experts[1]?.divisionZh).toBe('design')
    expect(catalog.teams[0]).toMatchObject({
      id: 'team-product',
      // The catalog's shared constraints reach the plugin overlay instead of
      // being dropped, so the team runtime prompt keeps them.
      constraints: '仅评审，不改文件',
      coordinatorTemplateVersion: 1,
    })
    expect(catalog.teams[0]?.members).toHaveLength(2)
    expect(calls.filter(call => call.method.startsWith('personas:'))).toHaveLength(2)
  })

  it('pushes empty persona locales to clear stale overrides and rejects a Remote failure', async () => {
    const { client } = fakeClient({
      divisions: [page([division])],
      experts: [page([expertA])],
      teams: [page([team])],
      personas: { 'zh-CN': [page([])], 'en-US': [page([personaEn])] },
    })
    const { remote, calls } = fakeRemote({ failPersonas: true })
    await expect(syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 10 }))
      .rejects.toThrow('personas rejected')
    // The empty zh locale is still pushed so a removed prompt cannot linger;
    // the sync stops before the en locale once that push rejects.
    expect(calls.filter(call => call.method === 'personas:zh-CN')).toHaveLength(1)
    expect(calls.find(call => call.method === 'personas:zh-CN')?.payload)
      .toEqual({ locale: 'zh-CN', personas: [] })
    expect(calls.filter(call => call.method === 'personas:en-US')).toHaveLength(0)
  })

  it('overrides a seeded catalog persona with the linked managed agent configured prompt', async () => {
    const { client } = fakeClient({
      divisions: [page([division])],
      experts: [page([expertA])],
      teams: [page([])],
      personas: { 'zh-CN': [page([personaZh])], 'en-US': [page([personaEn])] },
      agents: {
        mine: [page([managedAgent('product-manager', '产品经理', '用户编辑后的提示词')])],
        market: [page([])],
      },
    })
    const { remote, calls } = fakeRemote()
    const summary = await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 10 })
    expect(summary).toEqual({ experts: 1, teams: 0, personas: 2 })
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const payload = calls.find(call => call.method === `personas:${locale}`)?.payload as {
        personas: { slug: string; text: string }[]
      }
      expect(payload.personas).toEqual([
        { slug: 'product-manager', text: '用户编辑后的提示词' },
      ])
    }
  })

  it('resolves team members by agent id after the Host disambiguates a managed-agent slug', async () => {
    const collidingCatalogExpert = {
      ...expertA,
      slug: 'shared-expert',
      agentId: 'agent.expert.catalog-shared',
      name: '共享目录专家',
      nameEn: 'Shared Catalog Expert',
    }
    const collidingTeam = {
      ...team,
      members: [
        { expertSlug: 'shared-expert', expertAgentId: 'agent.expert.catalog-shared', duty: '目录', instructions: '目录职责' },
        { expertSlug: 'shared-expert', expertAgentId: 'agent.expert.shared-expert', duty: '受管', instructions: '受管职责' },
      ],
    }
    const { client } = fakeClient({
      divisions: [page([division])],
      experts: [page([collidingCatalogExpert])],
      teams: [page([collidingTeam])],
      personas: { 'zh-CN': [page([])], 'en-US': [page([])] },
      agents: {
        mine: [page([managedAgent('shared-expert', '自定义共享专家')])],
        market: [page([])],
      },
    })
    const { remote, calls } = fakeRemote()
    await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 10 })
    const catalog = calls.find(call => call.method === 'catalog')!.payload as {
      experts: { slug: string; agentId: string }[]
      teams: { members: { expertSlug: string }[] }[]
    }
    const managedSlug = catalog.experts
      .find(expert => expert.agentId === 'agent.expert.shared-expert')?.slug
    expect(managedSlug).toBeDefined()
    expect(managedSlug).not.toBe('shared-expert')
    expect(catalog.teams[0]?.members.map(member => member.expertSlug))
      .toEqual(['shared-expert', managedSlug])
  })

  it('propagates a catalog Remote failure before touching personas', async () => {
    const { client } = fakeClient({
      divisions: [page([division])],
      experts: [page([expertA])],
      teams: [page([team])],
      personas: { 'zh-CN': [page([personaZh])], 'en-US': [page([])] },
    })
    const { remote, calls } = fakeRemote({ failCatalog: true })
    await expect(syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN' })).rejects.toThrow('catalog rejected')
    expect(calls.some(call => call.method.startsWith('personas:'))).toBe(false)
  })

  it('stops paginating when a page is not full', async () => {
    const list = vi.fn(async () => page([expertA]))
    const client = {
      ai: {
        experts: { divisions: { list: async () => page([division]) }, list },
        expertTeams: { list: async () => page([team]) },
        expertPersonas: { list: async () => page([]) },
      },
    } as unknown as ExpertCatalogSdkClient
    const { remote } = fakeRemote()
    await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 200 })
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('treats a page that carries no items as an empty page', async () => {
    const list = vi.fn(async () => ({ pageInfo: { hasMore: false } }))
    const client = {
      ai: {
        experts: { divisions: { list: async () => page([division]) }, list },
        expertTeams: { list: async () => page([team]) },
        expertPersonas: { list: async () => page([]) },
      },
    } as unknown as ExpertCatalogSdkClient
    const { remote } = fakeRemote()
    const summary = await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN' })
    expect(summary.experts).toBe(0)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('falls back to the other language for a blank translated field', async () => {
    // The catalog serves both locales on one row, and a half-translated row must
    // still reach the overlay: an empty value takes the other language.
    const blankZh = { ...expertA, name: '   ', description: '', nameEn: 'Product Manager', descriptionEn: 'Owns requirements' }
    const blankEn = { ...expertB, nameEn: ' ', descriptionEn: '' }
    // A row whose English columns are absent altogether, not merely empty.
    const missingEn = { ...expertA, name: '  ', nameEn: undefined, description: '', descriptionEn: undefined } as unknown as typeof expertA
    const client = {
      ai: {
        experts: { divisions: { list: async () => page([division]) }, list: async () => page([blankZh, blankEn, missingEn]) },
        expertTeams: { list: async () => page([]) },
        expertPersonas: { list: async () => page([]) },
      },
    } as unknown as ExpertCatalogSdkClient
    const { remote, calls } = fakeRemote()
    await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 10 })
    const catalog = calls.find(call => call.method === 'catalog')!.payload as {
      experts: { name: string; nameEn: string; description: string; descriptionEn: string }[]
    }
    expect(catalog.experts[0]).toMatchObject({
      name: 'Product Manager',
      nameEn: 'Product Manager',
      description: 'Owns requirements',
      descriptionEn: 'Owns requirements',
    })
    expect(catalog.experts[1]).toMatchObject({
      name: '用户研究员',
      nameEn: '用户研究员',
      description: '研究用户',
      descriptionEn: '研究用户',
    })
    expect(catalog.experts[2]).toMatchObject({ name: '', nameEn: '  ', description: '', descriptionEn: '' })
  })

  it('follows pageInfo.hasMore past a batch the server capped below the requested size', async () => {
    const pages: ExpertCatalogPage<typeof expertA>[] = [
      { items: [expertA], pageInfo: { hasMore: true, totalItems: '2' } },
      { items: [expertB], pageInfo: { hasMore: false, totalItems: '2' } },
    ]
    const list = vi.fn(async (params?: { page?: number }) => pages[(params?.page ?? 1) - 1] ?? page([]))
    const client = {
      ai: {
        experts: { divisions: { list: async () => page([division]) }, list },
        expertTeams: { list: async () => page([team]) },
        expertPersonas: { list: async () => page([]) },
      },
    } as unknown as ExpertCatalogSdkClient
    const { remote, calls } = fakeRemote()
    // The live App API clamps pageSize to 20 and reports hasMore, so a short
    // batch must not end the read: that would ingest 20 of 410 experts.
    const summary = await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 200 })
    expect(list).toHaveBeenCalledTimes(2)
    expect(summary.experts).toBe(2)
    const catalog = calls.find(call => call.method === 'catalog')!.payload as { experts: { slug: string }[] }
    expect(catalog.experts.map(entry => entry.slug)).toEqual(['product-manager', 'design-ux-researcher'])
  })

  it('pushes only explicitly configured managed-agent prompts as persona overrides', async () => {
    const { client, calls: clientCalls } = fakeClient({
      divisions: [page([])],
      experts: [page([])],
      teams: [page([])],
      personas: { 'zh-CN': [page([])], 'en-US': [page([])] },
      agents: {
        mine: [page([
          managedAgent('silent-reviewer', '静默评审专家'),
          managedAgent('configured-reviewer', '已配置评审专家', '你是按清单审查的专家。'),
        ])],
        market: [page([])],
      },
    })
    const { remote, calls } = fakeRemote()
    const summary = await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 10 })
    expect(summary).toEqual({ experts: 2, teams: 0, personas: 2 })
    const catalog = calls.find(call => call.method === 'catalog')!.payload as {
      experts: { slug: string; source?: string; agentKind?: string }[]
    }
    expect(catalog.experts).toEqual([
      expect.objectContaining({ slug: 'silent-reviewer', source: 'agent', agentKind: 'conversation' }),
      expect.objectContaining({ slug: 'configured-reviewer', source: 'agent', agentKind: 'conversation' }),
    ])
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const payload = calls.find(call => call.method === `personas:${locale}`)?.payload as
        | { personas: { slug: string; text: string }[] }
        | undefined
      expect(payload?.personas).toEqual([
        { slug: 'configured-reviewer', text: '你是按清单审查的专家。' },
      ])
    }
    expect(clientCalls).toEqual(expect.arrayContaining(['agents:mine:1', 'agents:market:1']))
  })

  it('passes validated local-execution agents to the local package sync callback', async () => {
    const localRecord: ManagedAgentRecord = {
      agentId: 'agent.expert.local-reviewer',
      displayName: '本地审查专家',
      description: '本地运行',
      status: 'active',
      manifest: {
        agent_kind: 'local-execution',
        runtime: { family: 'harness', engine: 'openclaw', protocol: 'harness.agent.runtime.v1' },
        expert: { slug: 'local-reviewer', division_code: 'legal' },
        distribution: {
          kind: 'archive',
          format: 'zip',
          driveUri: 'drive://spaces/space-1/nodes/node-1',
          fileName: 'local-reviewer.zip',
          checksum: 'a'.repeat(64),
          version: '2.0.0',
          entrypoint: 'openclaw/manifest.json',
        },
      },
    }
    const { client } = fakeClient({
      divisions: [page([])],
      experts: [page([])],
      teams: [page([])],
      personas: { 'zh-CN': [page([])], 'en-US': [page([])] },
      agents: {
        mine: [page([managedAgent('remote-reviewer', '远程评审专家'), localRecord])],
        market: [page([])],
      },
    })
    const { remote } = fakeRemote()
    const syncLocalPackages = vi.fn(async (_agents: readonly unknown[]) => {})
    await syncExpertCatalogFromSdkworkAgents({
      client,
      remote,
      locale: 'zh-CN',
      pageSize: 10,
      syncLocalPackages,
    })
    expect(syncLocalPackages).toHaveBeenCalledTimes(1)
    const agents = syncLocalPackages.mock.calls[0]![0] as readonly {
      agentId: string
      agentKind: string
      localPackage?: { version: string; driveUri?: string }
    }[]
    expect(agents).toHaveLength(1)
    expect(agents[0]).toMatchObject({
      agentId: 'agent.expert.local-reviewer',
      agentKind: 'local-execution',
      localPackage: { version: '2.0.0', driveUri: 'drive://spaces/space-1/nodes/node-1' },
    })
  })

  it('propagates a local package sync failure so the runner retries', async () => {
    const { client } = fakeClient({
      divisions: [page([division])],
      experts: [page([expertA])],
      teams: [page([])],
      personas: { 'zh-CN': [page([])], 'en-US': [page([])] },
    })
    const { remote } = fakeRemote()
    await expect(syncExpertCatalogFromSdkworkAgents({
      client,
      remote,
      locale: 'zh-CN',
      pageSize: 10,
      syncLocalPackages: async () => { throw new Error('package update failed') },
    })).rejects.toThrow('package update failed')
  })

  it('reports the counts the Host accepted, not the rows it was sent', async () => {
    const { client } = fakeClient({
      divisions: [page([division])],
      experts: [page([expertA])],
      teams: [page([team])],
      personas: { 'zh-CN': [page([personaZh])], 'en-US': [page([])] },
    })
    const remote: ExpertCatalogSyncRemote = {
      async syncSdkworkCatalog() { return { ok: true, value: { experts: 1, teams: 0 } } },
      async syncSdkworkPersonas(payload) { return { ok: true, value: { count: payload.personas.length } } },
    }
    const summary = await syncExpertCatalogFromSdkworkAgents({ client, remote, locale: 'zh-CN', pageSize: 10 })
    expect(summary).toEqual({ experts: 1, teams: 0, personas: 1 })
  })
})
