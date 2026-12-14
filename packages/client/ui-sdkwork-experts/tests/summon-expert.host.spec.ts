/**
 * The summon loop at the plugin boundary, over the real bundled roster.
 *
 * This is the capability the product calls 召唤专家进行对话: the model calls
 * `sdkwork_summon_expert`, the plugin starts a child subagent that carries that expert's
 * persona, waits for it, and returns its answer to the conversation. The spec
 * boots the real Host `apply` with a fake Cordis context, so the registered
 * tools, the prompt sections and the child activation are the shipped ones.
 */
import { describe, expect, it, vi } from 'vitest'
import { apply, DEFAULT_DIVISIONS, type Config } from '../src/index.ts'

/** The expert the spec summons: first Chinese roster entry, stable slug. */
const EXPERT_SLUG = 'academic-anthropologist'
const EXPERT_NAME = '人类学家'
/** A roster expert the fake settings leave disabled. */
const DISABLED_SLUG = 'engineering-frontend-developer'
const DISABLED_NAME = '前端开发者'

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
  /** Answer the child run reports back. */
  answer?: string
  /** Start-activation failure the run should surface. */
  activationError?: Error
  /** Agent options the model-selection preflight reports as authorized. */
  allowRoutes?: Array<{ provider: string; model: string }>
}

/**
 * Build a fake Cordis context that records the plugin's registrations.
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
  if (options.allowRoutes !== undefined) {
    services.set('subagentModelSelection', { allowedRoutes: () => options.allowRoutes })
    services.set('llm', { resolveCallConfig: async () => ({}) })
  }
  const activations: ActivationSpec[] = []
  const startActivation = vi.fn(async (spec: ActivationSpec) => {
    if (options.activationError !== undefined) throw options.activationError
    activations.push(spec)
    return {
      result: Promise.resolve({
        stopReason: 'completed',
        output: [{ type: 'text', text: options.answer ?? '专家给出的结论' }],
      }),
      dispose: async () => {},
    }
  })
  const settings = {
    describe: () => [
      { ns: 'sdkwork-experts', revision: 1, value: { enabled: [EXPERT_SLUG] } },
      // The host locale decides the expert's display name in the tool result.
      { ns: 'locale', revision: 1, value: { preference: 'zh-CN' } },
    ],
    get: (ns: string) => (ns === 'locale' ? { preference: 'zh-CN' } : { enabled: [EXPERT_SLUG] }),
    mutate: vi.fn(async () => {}),
    configure: vi.fn(() => () => {}),
  }
  // One stable provider object: the preflight re-reads it to detect a swapped
  // provider during resolution, so a fresh object per call looks like a swap.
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

/** The config the bundle's cordis patch passes. */
function config(): Config {
  // The loader hands live settings fields as `{ get() }` wrappers; a plain array
  // is treated as a host without live settings and `apply` refuses to mount.
  const live = <T>(read: () => T) => ({ get: read })
  return {
    root: '',
    divisions: [...DEFAULT_DIVISIONS],
    provider: 'spawn',
    persona: '',
    toolFilter: { deny: [] },
    enabled: live(() => [EXPERT_SLUG]),
    customExperts: live(() => []),
    customTeams: live(() => []),
    enabledTeams: live(() => []),
  } as unknown as Config
}

/** One tool-execution context: the parent agent plus a live signal. */
function exec(): { agent: unknown; signal: AbortSignal } {
  return { agent: { id: 'agent-parent', session: { id: 'session-1' }, ctx: {} }, signal: new AbortController().signal }
}

describe('sdkwork_summon_expert at the plugin boundary', () => {
  it('registers the summon, team and create tools plus both expert prompt sections', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    expect([...host.tools.keys()].sort()).toEqual([
      'sdkwork_get_expert_team', 'sdkwork_list_expert_teams', 'sdkwork_list_experts',
      'sdkwork_open_custom_expert_editor', 'sdkwork_open_expert_team_editor',
      'sdkwork_propose_custom_expert', 'sdkwork_propose_expert_team',
      'sdkwork_summon_expert', 'sdkwork_summon_expert_team', 'sdkwork_summon_experts',
    ])
    expect([...host.sections.keys()].sort()).toEqual(['sdkwork-experts:experts', 'sdkwork-experts:summon', 'sdkwork-experts:teams'])
    expect([...host.contexts.keys()]).toEqual(['sdkwork:summoned-expert'])
  })

  it('starts a child run carrying the expert persona and returns its answer', async () => {
    const host = fakeHost({ answer: '田野调查的三条建议' })
    apply(host.ctx as never, config())

    const tool = host.tools.get('sdkwork_summon_expert')!
    const parent = exec()
    const result = await tool.execute({ expert: EXPERT_NAME, task: '为一个跨文化产品场景给出田野调查建议' }, parent)

    // The answer comes back as the tool result, which is what the conversation shows.
    expect(result).toEqual({ expert: EXPERT_NAME, answer: '田野调查的三条建议' })
    // And the expert worked as a child of this conversation, not inline.
    expect(host.startActivation).toHaveBeenCalledTimes(1)
    const spec = host.activations[0]!
    expect(spec.parent).toBe(parent.agent)
    expect(spec.provider).toBe('spawn')
    expect(spec.delivery).toBe('caller')
    expect(spec.label).toBe(EXPERT_NAME)
    expect(spec.childId).toEqual(expect.any(String))
    expect(spec.prompt).toEqual([{ type: 'text', text: '为一个跨文化产品场景给出田野调查建议' }])
    // No model options were requested, so the child inherits the conversation.
    expect(spec.agentOptions).toBeUndefined()
  })

  it('resolves a conversation that carries no session id as unpinned', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const tool = host.tools.get('sdkwork_summon_expert')!
    const result = await tool.execute(
      { expert: EXPERT_NAME, task: '给出结论' },
      { agent: { id: 'agent-parent' }, signal: new AbortController().signal },
    )
    expect(result).toEqual({ expert: EXPERT_NAME, answer: '专家给出的结论' })
  })

  it('refuses a roster expert the user has not enabled', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const tool = host.tools.get('sdkwork_summon_expert')!
    await expect(tool.execute({ expert: DISABLED_NAME, task: '给出结论' }, exec()))
      .rejects.toThrow(`专家 "${DISABLED_NAME}" 已停用`)
    expect(host.startActivation).not.toHaveBeenCalled()
  })

  it('summons an expert the user pinned even while its enable write has not landed', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, experts: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ slug: DISABLED_SLUG, name: DISABLED_NAME }])
    const tool = host.tools.get('sdkwork_summon_expert')!
    const result = await tool.execute({ expert: DISABLED_NAME, task: '实现首页' }, exec())
    expect(result).toEqual({ expert: DISABLED_NAME, answer: '专家给出的结论' })
    expect(host.activations[0]!.label).toBe(DISABLED_NAME)
  })

  it('summons pinned primary and junior-high math experts from the bundled catalog', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, experts: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [
      { slug: 'primary-math-teacher', name: '小学数学老师' },
      { slug: 'junior-high-math-teacher', name: '初中数学老师' },
    ])
    const tool = host.tools.get('sdkwork_summon_expert')!
    const primary = await tool.execute({ expert: '小学数学老师', task: '讲解两位数乘法的算理' }, exec())
    const junior = await tool.execute({ expert: '初中数学老师', task: '梳理二次函数的概念教学顺序' }, exec())
    expect(primary).toEqual({ expert: '小学数学老师', answer: '专家给出的结论' })
    expect(junior).toEqual({ expert: '初中数学老师', answer: '专家给出的结论' })
    expect(host.activations.map(spec => spec.label)).toEqual(['小学数学老师', '初中数学老师'])
  })

  it('reports a failed child instead of inventing an answer', async () => {
    const host = fakeHost({ activationError: new Error('spawn unavailable') })
    apply(host.ctx as never, config())
    const tool = host.tools.get('sdkwork_summon_expert')!
    await expect(tool.execute({ expert: EXPERT_NAME, task: '给出结论' }, exec()))
      .rejects.toThrow('spawn unavailable')
  })

  it('refuses a model route that is not a provider/model pair', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const tool = host.tools.get('sdkwork_summon_expert')!
    await expect(tool.execute({ expert: EXPERT_NAME, task: '给出结论', provider: 'openai' }, exec()))
      .rejects.toThrow(/provider/)
    expect(host.startActivation).not.toHaveBeenCalled()
  })

  it('refuses an expert that is not in the roster', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const tool = host.tools.get('sdkwork_summon_expert')!
    await expect(tool.execute({ expert: '不存在的专家', task: '给出结论' }, exec()))
      .rejects.toThrow()
    expect(host.startActivation).not.toHaveBeenCalled()
  })

  it('declares the optional model fields on the summon tools', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const properties = (name: string): Record<string, unknown> => (
      (host.tools.get(name)!.parameters as { properties: Record<string, unknown> }).properties
    )
    expect(Object.keys(properties('sdkwork_summon_expert'))).toEqual(
      expect.arrayContaining(['expert', 'task', 'provider', 'model', 'reasoning_effort']),
    )
    expect(Object.keys(properties('sdkwork_summon_experts'))).toEqual(
      expect.arrayContaining(['experts', 'provider', 'model', 'reasoning_effort']),
    )
    expect(Object.keys(properties('sdkwork_summon_expert_team'))).toEqual(
      expect.arrayContaining(['team', 'task', 'provider', 'model', 'member_models']),
    )
  })

  it('runs the expert on the authorized model route the caller asked for', async () => {
    const host = fakeHost({ allowRoutes: [{ provider: 'deepseek', model: 'fast' }] })
    apply(host.ctx as never, config())
    const tool = host.tools.get('sdkwork_summon_expert')!
    await tool.execute(
      { expert: EXPERT_NAME, task: '给出结论', provider: 'deepseek', model: 'fast', reasoning_effort: 'low' },
      exec(),
    )
    expect(host.activations[0]!.agentOptions).toMatchObject({ provider: 'deepseek', model: 'fast' })
  })

  it('refuses a route the host did not authorize and starts no child', async () => {
    const host = fakeHost({ allowRoutes: [{ provider: 'deepseek', model: 'fast' }] })
    apply(host.ctx as never, config())
    const tool = host.tools.get('sdkwork_summon_expert')!
    await expect(tool.execute(
      { expert: EXPERT_NAME, task: '给出结论', provider: 'other', model: 'expensive' },
      exec(),
    )).rejects.toThrow()
    expect(host.startActivation).not.toHaveBeenCalled()
  })
})

describe('the prompt tells the model when to delegate', () => {
  it('names the roster concept and the summon contract', () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const text = host.sections.get('sdkwork-experts:experts')!.text as (context: unknown) => string
    const rendered = text({ agent: { session: { header: {} } } })
    expect(rendered).toContain('## SDKWork expert mode')
    expect(rendered).toContain('call sdkwork_summon_expert or sdkwork_summon_experts immediately')
    // No route-discovery tool is visible in this host, so no guidance to call one.
    expect(rendered).not.toContain('list_subagent_models')
  })

  it('stays silent in an expert child session', () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const text = host.sections.get('sdkwork-experts:experts')!.text as (context: unknown) => string
    expect(text({ agent: { session: { header: { parentSession: 'parent' } } } })).toBe('')
  })

  it('names the pinned expert only while the conversation has a pin', () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const text = host.sections.get('sdkwork-experts:summon')!.text as (context: unknown) => string
    expect(text({ session: { id: 'session-1' } })).toBe('')
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, experts: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ slug: EXPERT_SLUG, name: EXPERT_NAME }])
    expect(text({ session: { id: 'session-1' } })).toContain(EXPERT_NAME)
    expect(text({ session: { id: 'other-session' } })).toBe('')
  })

  it('answers identity questions as the pinned expert instead of the lead agent', () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const identity = host.contexts.get('sdkwork:summoned-expert')!.text as (context: unknown) => string
    const section = host.sections.get('sdkwork-experts:summon')!.text as (context: unknown) => string
    // No pin: both channels stay silent, so an ordinary conversation is unchanged.
    expect(identity({ session: { id: 'session-1' } })).toBe('')
    expect(section({ session: { id: 'session-1' } })).toBe('')
    // A context without a Session (diagnostics) cannot be pinned either.
    expect(identity({})).toBe('')
    expect(section({})).toBe('')

    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, experts: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ slug: EXPERT_SLUG, name: EXPERT_NAME }])

    expect(identity({ session: { id: 'session-1' } })).toContain(`You speak as the summoned expert ${EXPERT_NAME}`)
    expect(identity({ session: { id: 'session-1' } })).toContain('never as the root agent named "lead"')
    expect(section({ session: { id: 'session-1' } })).toContain(`You are speaking as the expert ${EXPERT_NAME}`)
    expect(identity({ session: { id: 'other-session' } })).toBe('')
  })
})
