/**
 * Summoning managed agents synced from `sdkwork-agents`.
 *
 * The overlay receives the catalog rows the market page fetched: seeded
 * experts plus managed agents created in `sdkwork-agents` (hosted
 * conversation agents and locally executed Harness-engine agents). This spec
 * lives at the Host boundary and proves that both kinds resolve and complete a
 * delegated run.
 */
import { describe, expect, it, vi } from 'vitest'
import { apply, DEFAULT_DIVISIONS, type Config } from '../src/index.ts'
import { SDKWORK_CATALOG_SYNC_SERVICE } from '../src/sdkwork-catalog-sync.ts'
import { getSubagentConfig } from '../src/subagent-registry.ts'

interface ActivationSpec {
  provider: string
  label: string
  childId?: string
  prompt: { type: 'text'; text: string }[]
}

function fakeHost() {
  type RegisteredTool = {
    name: string
    execute: (args: unknown, exec: unknown) => Promise<unknown>
  }
  const tools = new Map<string, RegisteredTool>()
  const sections = new Map<string, { text: string | ((context: unknown) => string) }>()
  const contexts = new Map<string, { text: string | ((context: unknown) => string) }>()
  const provided = new Map<string, unknown>()
  const activations: ActivationSpec[] = []
  const startActivation = vi.fn(async (spec: ActivationSpec) => {
    activations.push(spec)
    return {
      result: Promise.resolve({
        stopReason: 'completed',
        output: [{ type: 'text', text: `answer from ${spec.label}` }],
      }),
      dispose: async () => {},
    }
  })
  const provider = { capabilities: { identity: true, toolFilter: true, depthLimit: true, agentOptions: true } }
  // A registered external one-shot provider exposes `start` and allocates its
  // own child id; the default in-process provider stays continuable.
  const externalProvider = {
    ...provider,
    start: async () => ({ id: 'external-child', result: Promise.resolve({ stopReason: 'completed', output: [] }), dispose: async () => {} }),
  }
  const settingsValue = { enabled: [], enabledTeams: [], customExperts: [], customTeams: [] }
  const settings = {
    describe: () => [
      { ns: 'sdkwork-experts', revision: 1, value: settingsValue },
      { ns: 'locale', revision: 1, value: { preference: 'zh-CN' } },
    ],
    get: (ns: string) => (ns === 'locale' ? { preference: 'zh-CN' } : settingsValue),
    mutate: vi.fn(async () => {}),
    configure: vi.fn(() => () => {}),
  }
  const ctx = {
    tools: {
      register: (tool: { name: string }) => { tools.set(tool.name, tool as never) },
      get: () => undefined,
      registered: () => undefined,
      restrict: vi.fn(),
    },
    subagents: {
      getProvider: (name: string) => (name === 'codex' ? externalProvider : provider),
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
    get: (name: string) => provided.get(name),
  }
  return { ctx, tools, provided, startActivation, activations }
}

const live = <T>(read: () => T) => ({ get: read })

function config(): Config {
  return {
    root: '',
    divisions: [...DEFAULT_DIVISIONS],
    provider: 'spawn',
    persona: '',
    toolFilter: { deny: [] },
    enabled: live(() => []),
    customExperts: live(() => []),
    customTeams: live(() => []),
    enabledTeams: live(() => []),
  } as never
}

function exec() {
  return { agent: { id: 'agent-parent', session: { id: 'session-1' }, ctx: {} }, signal: new AbortController().signal }
}

const CONVERSATION_AGENT = {
  slug: 'research-analyst',
  name: '研究分析师',
  nameEn: 'Research Analyst',
  description: '分析研究证据',
  descriptionEn: 'Analyzes research evidence.',
  emoji: '🔎',
  division: 'research',
  divisionZh: '研究',
  custom: false,
  agentId: 'agent.expert.research-analyst',
  agentKind: 'conversation' as const,
  source: 'agent' as const,
}

const LOCAL_AGENT = {
  slug: 'local-coder',
  name: '本地编码助手',
  nameEn: 'Local Coder',
  description: '本地运行',
  descriptionEn: 'Runs locally.',
  emoji: '💻',
  division: 'engineering',
  divisionZh: '工程',
  custom: false,
  agentId: 'agent.pc.local-coder.abc123',
  agentKind: 'local-execution' as const,
  runtimeEngine: 'codex',
  source: 'agent' as const,
}

describe('managed agents synced from sdkwork-agents', () => {
  it('summons a hosted conversation agent with its synced persona', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as {
      ingestExperts(rows: unknown[]): number
      ingestPersonas(locale: string, rows: { slug: string; text: string }[]): number
    }
    expect(sync.ingestExperts([CONVERSATION_AGENT, LOCAL_AGENT])).toBe(2)
    expect(sync.ingestPersonas('zh-CN', [{ slug: 'research-analyst', text: '你是一位严谨的研究分析师。' }])).toBe(1)
    expect(sync.ingestPersonas('en-US', [{ slug: 'local-coder', text: 'You are a local coding agent.' }])).toBe(1)

    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, items: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [
      { slug: 'research-analyst', name: '研究分析师' },
      { slug: 'local-coder', name: '本地编码助手' },
    ])
    const summon = host.tools.get('sdkwork_summon_expert')!
    const result = await summon.execute({ expert: '研究分析师', task: '分析这份材料' }, exec())
    expect(result).toEqual({ expert: '研究分析师', answer: 'answer from 研究分析师' })
    expect(host.activations[0]).toMatchObject({
      provider: 'spawn',
      label: '研究分析师',
      prompt: [{ type: 'text', text: '分析这份材料' }],
    })
    // The synced persona is attached to the child registry entry.
    const childId = (host.startActivation.mock.calls[0]![0] as ActivationSpec & { childId?: string }).childId
    expect(getSubagentConfig(childId)).toMatchObject({ persona: '你是一位严谨的研究分析师。' })
  })

  it('routes a local-execution agent through its Harness engine provider when registered', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as {
      ingestExperts(rows: unknown[]): number
      ingestPersonas(locale: string, rows: { slug: string; text: string }[]): number
    }
    sync.ingestExperts([LOCAL_AGENT])
    sync.ingestPersonas('en-US', [{ slug: 'local-coder', text: 'You are a local coding agent.' }])
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, items: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ slug: 'local-coder', name: '本地编码助手' }])
    const summon = host.tools.get('sdkwork_summon_expert')!
    const result = await summon.execute({ expert: '本地编码助手', task: '修复构建问题' }, exec())
    expect(result).toEqual({ expert: '本地编码助手', answer: 'answer from 本地编码助手' })
    expect(host.activations[0]?.provider).toBe('codex')
    expect(host.activations[0]?.childId).toBeUndefined()
    expect(host.activations[0]?.prompt[0]?.text).toContain('You are a local coding agent.')
    expect(host.activations[0]?.prompt[0]?.text).toContain('修复构建问题')
  })

  it('resolves the pinned managed agent even when its display name repeats a bundled expert', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as {
      ingestExperts(rows: unknown[]): number
      ingestPersonas(locale: string, rows: { slug: string; text: string }[]): number
    }
    expect(sync.ingestExperts([{
      ...CONVERSATION_AGENT,
      slug: 'managed-anthropologist',
      name: '人类学家',
      nameEn: '人类学家',
      agentId: 'agent.expert.managed-anthropologist',
      source: 'agent',
    }])).toBe(1)
    expect(sync.ingestPersonas('zh-CN', [{ slug: 'managed-anthropologist', text: '受管智能体已配置人设' }])).toBe(1)
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, items: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ slug: 'managed-anthropologist', name: '人类学家' }])
    const summon = host.tools.get('sdkwork_summon_expert')!
    const result = await summon.execute({ expert: '人类学家', task: '给出结论' }, exec())
    expect(result).toEqual({ expert: '人类学家', answer: 'answer from 人类学家' })
    expect(host.activations).toHaveLength(1)
    const childId = (host.startActivation.mock.calls[0]![0] as ActivationSpec & { childId?: string }).childId
    expect(getSubagentConfig(childId)?.persona).toBe('受管智能体已配置人设')
  })

  it('renders the local expert prompt template when no persona is synced', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as {
      ingestExperts(rows: unknown[]): number
    }
    expect(sync.ingestExperts([{ ...CONVERSATION_AGENT, description: '', descriptionEn: '' }])).toBe(1)
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, items: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ slug: 'research-analyst', name: '研究分析师' }])
    const summon = host.tools.get('sdkwork_summon_expert')!
    const result = await summon.execute({ expert: '研究分析师', task: '给出结论' }, exec())
    expect(result).toEqual({ expert: '研究分析师', answer: 'answer from 研究分析师' })
    const childId = (host.startActivation.mock.calls[0]![0] as ActivationSpec & { childId?: string }).childId
    expect(getSubagentConfig(childId)?.persona).toContain('研究分析师')
  })

  it('rejects a managed agent row without a local engine at ingest', () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as { ingestExperts(rows: unknown[]): number }
    expect(sync.ingestExperts([{ ...LOCAL_AGENT, runtimeEngine: undefined }])).toBe(0)
  })
})
