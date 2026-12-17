/**
 * The expert capability surface at the plugin boundary, over the real roster
 * and the built-in teams: list/team reads, single and batch summoning, team
 * summoning in subagent mode, and the create-with-AI proposal tools. The spec
 * boots the real Host `apply` with a fake Cordis context, so the registered
 * tools, catalogs and prompt assembly are the shipped ones.
 */
import { describe, expect, it, vi } from 'vitest'
import { apply, DEFAULT_DIVISIONS, type Config } from '../src/index.ts'
import { detectTeamEngine, resolveTeamEngine, type V2SubagentTeamRuntime, type V2TeamService } from '../src/team-engine.ts'

/** The experts the fake deployment enables. */
const ENABLED = ['academic-anthropologist', 'product-manager', 'design-ux-researcher', 'engineering-software-architect']
/** The built-in team whose three members are all enabled above. */
const TEAM_ID = 'team-product'

interface ActivationSpec {
  provider: string
  label: string
  childId?: string
  parent: unknown
  prompt: { type: 'text'; text: string }[]
  agentOptions?: { provider?: string; model?: string; reasoningEffort?: string }
  delivery: string
}

interface FakeHostOptions {
  /** Answer each child run reports back. */
  answer?: string
  /** Labels whose activation should fail. */
  failLabels?: readonly string[]
}

/**
 * Build a fake Cordis context that registers the plugin's tools and services.
 * @param options - per-case run behavior.
 * @returns the context, its capture surfaces and the activation mock.
 */
function fakeHost(options: FakeHostOptions = {}) {
  type RegisteredTool = {
    name: string
    parameters: Record<string, unknown>
    execute: (args: unknown, exec: unknown) => Promise<unknown>
    description: string
  }
  const tools = new Map<string, RegisteredTool>()
  const sections = new Map<string, { name: string; order: number; text: string | ((context: unknown) => string) }>()
  const contexts = new Map<string, { name: string; order: number; text: string | ((context: unknown) => string) }>()
  const provided = new Map<string, unknown>()
  const services = new Map<string, unknown>()
  const activations: ActivationSpec[] = []
  const startActivation = vi.fn(async (spec: ActivationSpec) => {
    if (options.failLabels?.includes(spec.label) === true) throw new Error(`activation failed: ${spec.label}`)
    activations.push(spec)
    return {
      result: Promise.resolve({
        stopReason: 'completed',
        output: [{ type: 'text', text: options.answer ?? `answer from ${spec.label}` }],
      }),
      dispose: async () => {},
    }
  })
  const settingsValue = {
    enabled: [...ENABLED],
    enabledTeams: [TEAM_ID],
    customExperts: [],
    customTeams: [],
  }
  const settings = {
    describe: () => [
      { ns: 'sdkwork-experts', revision: 1, value: settingsValue },
      { ns: 'locale', revision: 1, value: { preference: 'zh-CN' } },
    ],
    get: (ns: string) => (ns === 'locale' ? { preference: 'zh-CN' } : settingsValue),
    mutate: vi.fn(async () => {}),
    configure: vi.fn(() => () => {}),
  }
  const provider = { capabilities: { identity: true, toolFilter: true, depthLimit: true, agentOptions: true } }
  const ctx = {
    tools: {
      register: (tool: { name: string }) => { tools.set(tool.name, tool as never) },
      get: () => undefined,
      registered: () => undefined,
      restrict: vi.fn(),
    },
    subagents: {
      getProvider: () => provider,
      startActivation,
    },
    systemPrompt: {
      section: (section: { name: string }) => { sections.set(section.name, section as never) },
      context: (context: { name: string }) => { contexts.set(context.name, context as never) },
      getSectionOrder: () => 0,
      getContextOrder: () => 0,
    },
    settings,
    reflect: { provide: (name: string, value: unknown) => { provided.set(name, value) } },
    effect: (fn: () => unknown) => fn(),
    on: () => {},
    get: (name: string) => services.get(name) ?? provided.get(name),
  }
  return { ctx, tools, sections, contexts, provided, startActivation, activations }
}

/** The Live<> wrapper the loader hands config fields as. */
const live = <T>(read: () => T) => ({ get: read })

/** The config the bundle's cordis patch passes for a deployment with teams on. */
function config(): Config {
  return {
    root: '',
    divisions: [...DEFAULT_DIVISIONS],
    provider: 'spawn',
    persona: '',
    toolFilter: { deny: [] },
    enabled: live(() => [...ENABLED]),
    customExperts: live(() => []),
    customTeams: live(() => []),
    enabledTeams: live(() => [TEAM_ID]),
  } as unknown as Config
}

/** A deployment where nothing is enabled yet, so only the conversation pin can authorize a team. */
function pinnedOnlyConfig(): Config {
  const base = config() as unknown as Record<string, unknown>
  return {
    ...base,
    enabled: live(() => []),
    enabledTeams: live(() => []),
  } as unknown as Config
}

/** One tool-execution context: the parent agent plus a live signal. */
function exec(): { agent: unknown; signal: AbortSignal } {
  return { agent: { id: 'agent-parent', session: { id: 'session-1' }, ctx: {} }, signal: new AbortController().signal }
}

/** Parse one tool's JSON report output. */
function report<T>(value: unknown): T {
  const record = value as { report?: unknown }
  return JSON.parse(String(record.report ?? '')) as T
}

describe('the expert capability surface', () => {
  it('reads the built-in team roster and its coordinator rules', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const list = host.tools.get('sdkwork_list_expert_teams')!
    const listed = report<Array<{ id: string; name: string }>>(await list.execute({}, exec()))
    expect(listed.map(team => team.id)).toContain(TEAM_ID)
    expect(listed.find(team => team.id === TEAM_ID)?.name).toContain('产品')

    const get = host.tools.get('sdkwork_get_expert_team')!
    const detail = report<{
      id: string
      members: Array<{ expertSlug: string }>
      coordinator: string
      collaboration: { memberOutput: string[]; reviewChecklist: string[] }
      engine: { state: string; mode: string }
    }>(await get.execute({ team: TEAM_ID }, exec()))
    expect(detail.id).toBe(TEAM_ID)
    expect(detail.members.map(member => member.expertSlug)).toEqual([
      'product-manager', 'design-ux-researcher', 'engineering-software-architect',
    ])
    expect(detail.coordinator.length).toBeGreaterThan(0)
    expect(detail.collaboration.memberOutput.length).toBeGreaterThan(0)
    expect(detail.collaboration.reviewChecklist.length).toBeGreaterThan(0)
    // No Agent Team service in this host, so the tool reports the subagent path.
    expect(detail.engine.mode).toBe('subagent')
  })

  it('summons every team member in parallel and returns their answers', async () => {
    const host = fakeHost({ answer: '团队成员结论' })
    apply(host.ctx as never, config())
    const summon = host.tools.get('sdkwork_summon_expert_team')!
    const result = await summon.execute({ team: TEAM_ID, task: '评审这份产品方案' }, exec())
    const output = report<{
      results: Array<{ expert: string; ok: boolean; answer: string }>
      coverage: { status: string; completed: number; total: number }
      engine: { mode: string }
    }>(result)
    expect(host.startActivation).toHaveBeenCalledTimes(3)
    expect(output.results).toHaveLength(3)
    expect(output.results.every(member => member.ok && member.answer === '团队成员结论')).toBe(true)
    expect(output.coverage).toMatchObject({ status: 'complete', completed: 3, total: 3 })
    expect(output.engine.mode).toBe('subagent')
  })

  it('honors a team pinned from the market even while its enable write has not landed', async () => {
    const host = fakeHost({ answer: '固定团队结论' })
    apply(host.ctx as never, pinnedOnlyConfig())
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, selections: { kind?: 'team'; slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ kind: 'team', slug: TEAM_ID, name: '产品方案评审团' }])

    // Listing and reading the team are part of the summon contract, so the
    // pinned team must be visible before the model can delegate to it.
    const list = host.tools.get('sdkwork_list_expert_teams')!
    const listed = report<Array<{ id: string }>>(await list.execute({}, exec()))
    expect(listed.map(team => team.id)).toContain(TEAM_ID)

    const get = host.tools.get('sdkwork_get_expert_team')!
    const detail = report<{ id: string }>(await get.execute({ team: TEAM_ID }, exec()))
    expect(detail.id).toBe(TEAM_ID)

    const summon = host.tools.get('sdkwork_summon_expert_team')!
    const result = report<{
      results: Array<{ ok: boolean }>
      coverage: { status: string; completed: number; total: number }
    }>(await summon.execute({ team: TEAM_ID, task: '评审这份产品方案' }, exec()))
    expect(result.results).toHaveLength(3)
    expect(result.results.every(member => member.ok)).toBe(true)
    expect(result.coverage).toMatchObject({ status: 'complete', completed: 3, total: 3 })
    expect(host.startActivation).toHaveBeenCalledTimes(3)
  })

  it('summons several experts in one batch call', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const summon = host.tools.get('sdkwork_summon_experts')!
    const result = await summon.execute({
      experts: [
        { expert: '人类学家', task: '给出田野调查建议' },
        { expert: '产品经理', task: '梳理需求优先级' },
      ],
    }, exec())
    const output = result as { results: Array<{ expert: string; ok: boolean }> }
    expect(output.results).toHaveLength(2)
    expect(output.results.every(item => item.ok)).toBe(true)
    expect(host.startActivation).toHaveBeenCalledTimes(2)
  })

  it('reports a failed batch member without dropping the successful ones', async () => {
    const host = fakeHost({ failLabels: ['产品经理'] })
    apply(host.ctx as never, config())
    const summon = host.tools.get('sdkwork_summon_experts')!
    const result = await summon.execute({
      experts: [
        { expert: '人类学家', task: '给出田野调查建议' },
        { expert: '产品经理', task: '梳理需求优先级' },
      ],
    }, exec())
    const output = result as { results: Array<{ expert: string; ok: boolean; error?: string }> }
    expect(output.results.filter(item => item.ok)).toHaveLength(1)
    expect(output.results.filter(item => !item.ok)).toHaveLength(1)
    expect(output.results.find(item => !item.ok)?.error).toContain('activation failed')
  })

  it('stores a custom-expert proposal and renders its preview', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const propose = host.tools.get('sdkwork_propose_custom_expert')!
    const value = await propose.execute({
      name: 'Rust 并发安全专家',
      division: 'engineering',
      description: '专攻 Tokio 异步死锁与取消安全',
      emoji: '🦀',
      prompt: '你是一名专业的 Rust 异步并发安全专家。'.repeat(8),
    }, exec()) as { proposalId: string; actionLink: string; markdown: string }
    expect(value.proposalId).toMatch(/^prop-/)
    expect(value.actionLink).toContain('dsh-agency:apply-draft?id=')
    expect(value.markdown).toContain('Rust 并发安全专家')
    const registry = host.provided.get('agencyProposalRegistry') as {
      get: (id: string) => { kind?: string; data?: { name?: string } } | undefined
    }
    expect(registry.get(value.proposalId)?.kind).toBe('expert')
    expect(registry.get(value.proposalId)?.data?.name).toBe('Rust 并发安全专家')
  })

  it('stores an expert-team proposal with its member roster', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const propose = host.tools.get('sdkwork_propose_expert_team')!
    const value = await propose.execute({
      name: '交付评审团',
      description: '从需求、体验与技术角度评审交付方案',
      tags: ['评审'],
      goal: '给出可执行的交付结论',
      deliveryRequirements: '一份带优先级的结论清单',
      constraints: '只评审，不改代码',
      examples: ['评审这次交付'],
      coordinatorTemplateId: 'product',
      members: [
        { expertSlug: 'product-manager', duty: '需求价值', instructions: '按需求项说明范围与价值', reason: '负责范围' },
        { expertSlug: 'engineering-software-architect', duty: '技术约束', instructions: '说明集成与改造成本', reason: '负责可行性' },
      ],
    }, exec()) as { proposalId: string; markdown: string }
    expect(value.proposalId).toMatch(/^prop-/)
    expect(value.markdown).toContain('交付评审团')
    const registry = host.provided.get('agencyProposalRegistry') as {
      get: (id: string) => { kind?: string; data?: { members?: unknown[] } } | undefined
    }
    expect(registry.get(value.proposalId)?.kind).toBe('team')
    expect(registry.get(value.proposalId)?.data?.members).toHaveLength(2)
  })

  it('rejects an unusable custom-expert draft before storing it', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const propose = host.tools.get('sdkwork_propose_custom_expert')!
    await expect(propose.execute({
      name: 'Too short',
      division: 'not-a-division',
      description: 'short',
      prompt: 'too short',
    }, exec())).rejects.toThrow()
    const registry = host.provided.get('agencyProposalRegistry') as {
      getLatest: (afterTimestamp: number, sessionId?: string) => unknown
    }
    expect(registry.getLatest(0, 'session-1')).toBeNull()
  })

  it('rejects a team draft whose member is not in the roster', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const propose = host.tools.get('sdkwork_propose_expert_team')!
    await expect(propose.execute({
      name: 'Broken team',
      description: 'A team with an unknown member',
      goal: 'Reject invalid members',
      deliveryRequirements: 'One report',
      examples: ['review it'],
      members: [
        { expertSlug: 'not-a-real-expert', duty: 'scope', instructions: 'scope it' },
        { expertSlug: 'product-manager', duty: 'value', instructions: 'value it' },
      ],
    }, exec())).rejects.toThrow()
  })

  it('resolves native Agent Team mode over the DSH services and tool fit', () => {
    const service = {
      isEnabled: () => true,
      createTask: vi.fn(),
      getTask: vi.fn(),
      listTasks: vi.fn(),
      updateTask: vi.fn(),
    } satisfies V2TeamService
    const subagents = {
      startActivation: vi.fn(),
      namesOf: () => ({ self: 'lead' }),
      rootOf: () => ({ id: 'root' }),
      listDescendants: vi.fn(async () => []),
      sendMessage: vi.fn(),
      interrupt: vi.fn(),
      getProvider: () => ({ prepareContinuable: true }),
    } satisfies V2SubagentTeamRuntime
    const ctx = {
      get: (name: string) => (name === 'agentTeams' ? service : name === 'subagents' ? subagents : undefined),
    }
    // The session exposes every host tool the native coordinator needs.
    const agent = { ctx: { tools: { get: () => ({ name: 'visible' }) } } }
    const resolved = resolveTeamEngine(ctx as never, agent as never, undefined, 'zh')
    expect(resolved.status).toMatchObject({ state: 'enabled', mode: 'native' })
    // Without the Agent Team service the same deployment falls back to subagents.
    expect(detectTeamEngine(undefined, false, true, undefined, 'zh', subagents).state).toBe('unsupported')
  })
})
