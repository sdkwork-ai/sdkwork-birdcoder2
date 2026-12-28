/**
 * Summoning managed agents synced from `sdkwork-agents`.
 *
 * The overlay receives the catalog rows the market page fetched: seeded
 * experts plus managed agents created in `sdkwork-agents` (hosted
 * conversation agents and locally executed Harness-engine agents). This spec
 * lives at the Host boundary and proves that both kinds resolve and complete a
 * delegated run.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { apply, DEFAULT_DIVISIONS, type Config } from '../src/index.ts'
import { SDKWORK_CATALOG_SYNC_SERVICE } from '../src/sdkwork-catalog-sync.ts'
import { LOCAL_EXPERT_PACKAGES_SERVICE } from '../src/local-expert-package.ts'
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
  const settingsValue: {
    enabled: string[]
    enabledTeams: string[]
    customExperts: unknown[]
    customTeams: unknown[]
  } = { enabled: [], enabledTeams: [], customExperts: [], customTeams: [] }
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
  return { ctx, tools, provided, startActivation, activations, settingsValue }
}

const live = <T>(read: () => T) => ({ get: read })

function config(enabled: () => readonly string[] = () => []): Config {
  return {
    root: '',
    divisions: [...DEFAULT_DIVISIONS],
    provider: 'spawn',
    persona: '',
    toolFilter: { deny: [] },
    enabled: live(enabled),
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
    expect(getSubagentConfig(childId!)).toMatchObject({ persona: '你是一位严谨的研究分析师。' })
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
    expect(getSubagentConfig(childId!)?.persona).toBe('受管智能体已配置人设')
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
    expect(getSubagentConfig(childId!)?.persona).toContain('研究分析师')
  })

  it('renders its own template instead of borrowing a bundled persona on a slug collision', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as {
      ingestExperts(rows: unknown[]): number
    }
    expect(sync.ingestExperts([{
      ...CONVERSATION_AGENT,
      slug: 'engineering-code-reviewer',
      name: '自定义审查专家',
      nameEn: 'Custom Review Expert',
      description: '按团队规范审查变更',
      descriptionEn: 'Reviews changes against team rules.',
      agentId: 'agent.expert.custom-review-expert',
      source: 'agent',
    }])).toBe(1)
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, items: { slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ slug: 'engineering-code-reviewer', name: '自定义审查专家' }])
    const summon = host.tools.get('sdkwork_summon_expert')!
    const result = await summon.execute({ expert: '自定义审查专家', task: '审查本次变更' }, exec())
    expect(result).toEqual({ expert: '自定义审查专家', answer: 'answer from 自定义审查专家' })
    const childId = (host.startActivation.mock.calls[0]![0] as ActivationSpec & { childId?: string }).childId
    const persona = getSubagentConfig(childId!)?.persona ?? ''
    expect(persona).toContain('自定义审查专家')
    expect(persona).toContain('请以该专家的专业身份完成任务')
  })

  it('runs a local-execution team member through its Harness engine provider', async () => {
    const host = fakeHost()
    const teamId = 'team-custom-11111111-1111-4111-8111-111111111111'
    const customTeam = {
      id: teamId,
      builtin: false,
      name: '本地混合团队',
      description: '测试本地引擎成员',
      tags: ['测试'],
      goal: '完成本地与远程协作',
      constraints: '',
      deliveryRequirements: '给出结论',
      examples: ['测试团队'],
      coordinatorMode: 'template',
      coordinatorTemplateId: 'general',
      coordinatorTemplateVersion: 1,
      coordinatorPrompt: '',
      members: [
        { expertSlug: 'research-analyst', duty: '分析', instructions: '分析问题' },
        { expertSlug: 'local-coder', duty: '实现', instructions: '在本地实现' },
      ],
    }
    apply(host.ctx as never, {
      ...config() as unknown as Record<string, unknown>,
      enabled: live(() => ['research-analyst', 'local-coder']),
      enabledTeams: live(() => [teamId]),
      customTeams: live(() => [customTeam]),
    } as never)
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as {
      ingestExperts(rows: unknown[]): number
      ingestPersonas(locale: string, rows: { slug: string; text: string }[]): number
    }
    expect(sync.ingestExperts([CONVERSATION_AGENT, LOCAL_AGENT])).toBe(2)
    sync.ingestPersonas('zh-CN', [{ slug: 'research-analyst', text: '你是一位严谨的研究分析师。' }])
    const binding = host.provided.get('sdkworkExpertsSummon') as {
      bind: (sessionId: string, items: { kind?: 'team'; slug: string; name: string }[]) => unknown
    }
    binding.bind('session-1', [{ kind: 'team', slug: teamId, name: '本地混合团队' }])
    const summon = host.tools.get('sdkwork_summon_expert_team')!
    await summon.execute({ team: teamId, task: '完成本次任务' }, exec())
    expect(host.activations).toHaveLength(2)
    const byProvider = new Map(host.activations.map(spec => [spec.provider, spec]))
    expect([...byProvider.keys()].sort()).toEqual(['codex', 'spawn'])
    const codexPrompt = byProvider.get('codex')?.prompt[0]?.text ?? ''
    expect(codexPrompt).toContain('本地编码助手')
    expect(codexPrompt).toContain('codex')
    expect(codexPrompt).toContain('完成本次任务')
  })

  it('rejects an unpinned duplicate display name instead of picking the first row', async () => {
    const host = fakeHost()
    apply(host.ctx as never, config(() => ['builtin-anthropologist', 'managed-anthropologist']))
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as {
      ingestExperts(rows: unknown[]): number
      ingestPersonas(locale: string, rows: { slug: string; text: string }[]): number
    }
    expect(sync.ingestExperts([
      {
        ...CONVERSATION_AGENT,
        slug: 'builtin-anthropologist',
        name: '人类学家',
        nameEn: 'Anthropologist',
        source: 'catalog',
      },
      {
        ...CONVERSATION_AGENT,
        slug: 'managed-anthropologist',
        name: '人类学家',
        nameEn: 'Anthropologist',
        agentId: 'agent.expert.managed-anthropologist',
        source: 'agent',
      },
    ])).toBe(2)
    sync.ingestPersonas('zh-CN', [
      { slug: 'builtin-anthropologist', text: '内置专家人设' },
      { slug: 'managed-anthropologist', text: '受管智能体人设' },
    ])
    const summon = host.tools.get('sdkwork_summon_expert')!
    await expect(summon.execute({ expert: '人类学家', task: '给出结论' }, exec())).rejects.toThrow()
    expect(host.activations).toHaveLength(0)
    // The stable slug still selects the intended row unambiguously.
    const bySlug = await summon.execute({ expert: 'managed-anthropologist', task: '给出结论' }, exec())
    expect(bySlug).toEqual({ expert: '人类学家', answer: 'answer from 人类学家' })
    const childId = (host.startActivation.mock.calls[0]![0] as ActivationSpec & { childId?: string }).childId
    expect(getSubagentConfig(childId!)?.persona).toBe('受管智能体人设')
  })

  it('rejects a managed agent row without a local engine at ingest', () => {
    const host = fakeHost()
    apply(host.ctx as never, config())
    const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as { ingestExperts(rows: unknown[]): number }
    expect(sync.ingestExperts([{ ...LOCAL_AGENT, runtimeEngine: undefined }])).toBe(0)
  })

  it('uses the active installed package version over a synced persona and follows version switches', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sdkwork-expert-package-'))
    try {
      const host = fakeHost()
      host.provided.set('profileContext', { home })
      apply(host.ctx as never, config())
      const sync = host.provided.get(SDKWORK_CATALOG_SYNC_SERVICE) as {
        ingestExperts(rows: unknown[]): number
        ingestPersonas(locale: string, rows: { slug: string; text: string }[]): number
      }
      expect(sync.ingestExperts([LOCAL_AGENT])).toBe(1)
      for (const locale of ['zh-CN', 'en-US'] as const) {
        sync.ingestPersonas(locale, [{ slug: 'local-coder', text: 'Synced conversation persona.' }])
      }
      const slugDir = join(home, 'local-experts', 'local-coder')
      for (const [version, prompt] of [['1.0.0', 'Package version one instructions.'], ['2.0.0', 'Package version two instructions.']] as const) {
        const versionDir = join(slugDir, version, 'codex')
        await mkdir(versionDir, { recursive: true })
        await writeFile(join(versionDir, 'manifest.json'), JSON.stringify({ prompt }), 'utf8')
      }
      await writeFile(join(slugDir, 'state.json'), JSON.stringify({
        agentId: LOCAL_AGENT.agentId,
        slug: 'local-coder',
        engine: 'codex',
        activeVersion: '2.0.0',
        lastSyncedVersion: '2.0.0',
        versions: [
          { version: '1.0.0', engine: 'codex', entrypoint: 'codex/manifest.json', installedAt: '2026-12-20T00:00:00.000Z', files: 1, bytes: 32 },
          { version: '2.0.0', engine: 'codex', entrypoint: 'codex/manifest.json', installedAt: '2026-12-28T00:00:00.000Z', files: 1, bytes: 38 },
        ],
      }), 'utf8')

      const binding = host.provided.get('sdkworkExpertsSummon') as {
        bind: (sessionId: string, items: { slug: string; name: string }[]) => unknown
      }
      binding.bind('session-1', [{ slug: 'local-coder', name: '本地编码助手' }])
      const summon = host.tools.get('sdkwork_summon_expert')!
      await summon.execute({ expert: '本地编码助手', task: '检查当前版本' }, exec())
      expect(host.activations[0]?.prompt[0]?.text).toContain('Package version two instructions.')
      expect(host.activations[0]?.prompt[0]?.text).not.toContain('Synced conversation persona.')

      const packages = host.provided.get(LOCAL_EXPERT_PACKAGES_SERVICE) as {
        activate(activation: { agentId: string; slug: string; version: string }): Promise<unknown>
      }
      await packages.activate({ agentId: LOCAL_AGENT.agentId, slug: 'local-coder', version: '1.0.0' })
      await summon.execute({ expert: '本地编码助手', task: '检查回滚版本' }, exec())
      expect(host.activations[1]?.prompt[0]?.text).toContain('Package version one instructions.')
      expect(host.activations[1]?.prompt[0]?.text).not.toContain('Package version two instructions.')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
