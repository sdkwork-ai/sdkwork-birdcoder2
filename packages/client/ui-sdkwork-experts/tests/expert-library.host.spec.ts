import type { SettingsPathOp } from '@deepseek-ai/dsh-settings'
import { describe, expect, it, vi } from 'vitest'
import { createExpertLibrary, type AgencySettings } from '../src/expert-library.ts'
import type { ExpertSummary } from '../src/expert-contract.ts'
import { renderLocalExpertPrompt } from '../src/expert-prompt-template.ts'

function expert(overrides: Partial<ExpertSummary> = {}): ExpertSummary {
  return {
    slug: 'reviewer',
    name: '审阅专家',
    nameEn: 'Reviewer',
    description: 'Reviews work.',
    descriptionEn: 'Reviews work.',
    emoji: '🔍',
    division: 'engineering',
    divisionZh: '工程',
    custom: false,
    ...overrides,
  }
}

function setup(options: { enabled?: string[]; base?: ExpertSummary[] } = {}) {
  let revision = 3
  const state: AgencySettings = { enabled: [...(options.enabled ?? [])], customExperts: [], customTeams: [], enabledTeams: [] }
  const mutate = vi.fn(async (ops: SettingsPathOp[], _expectedRevision: number) => {
    for (const op of ops) {
      if (op.op !== 'set') continue
      if (op.path[0] === 'enabled' && Array.isArray(op.value)) state.enabled = op.value as string[]
      if (op.path[0] === 'customExperts' && Array.isArray(op.value)) state.customExperts = op.value as never
    }
    revision += 1
  })
  const library = createExpertLibrary(
    async () => options.base ?? [expert()],
    { read: () => ({ ...state, enabled: [...state.enabled] }), revision: () => revision, mutate },
    ['engineering'],
    () => 'zh',
  )
  return { library, mutate, state }
}

describe('expert library enablement', () => {
  it('drops stale stored slugs when enabling a valid expert', async () => {
    const { library, state } = setup({ enabled: ['deleted-expert'] })
    expect(await library.catalog()).toMatchObject({ enabled: [] })
    await expect(library.setEnabled(['deleted-expert', 'reviewer'], 3)).resolves.toEqual({
      enabled: ['reviewer'],
      revision: 4,
    })
    expect(state.enabled).toEqual(['reviewer'])
  })

  it('still rejects a newly requested slug that is not in the live catalog', async () => {
    const { library } = setup()
    await expect(library.setEnabled(['reviewer', 'missing'], 3)).rejects.toThrow(/不存在|missing|deleted/i)
  })

  it('keeps name conflicts for catalog rows that carry an agent id', async () => {
    const first = expert({
      slug: 'catalog-one',
      name: '同名专家',
      nameEn: 'Same Name',
      agentId: 'agent.expert.catalog-one',
      source: 'catalog',
    })
    const second = expert({
      slug: 'catalog-two',
      name: '同名专家',
      nameEn: 'Same Name',
      agentId: 'agent.expert.catalog-two',
      source: 'catalog',
    })
    const { library } = setup({ base: [first, second] })
    const catalog = await library.catalog()
    expect(catalog.experts.filter(item => item.conflict).map(item => item.slug)).toEqual(['catalog-one', 'catalog-two'])
  })

  it('does not treat a managed agent sharing a display name as a name conflict', async () => {
    const managed = expert({
      slug: 'agent-reviewer-123',
      name: '审阅专家',
      nameEn: '审阅专家',
      agentId: 'agent.expert.reviewer-123',
      source: 'agent',
      agentKind: 'conversation',
    })
    const { library } = setup({ base: [expert(), managed] })
    const catalog = await library.catalog()
    expect(catalog.experts.find(item => item.slug === 'agent-reviewer-123')?.conflict).toBe(false)
    await expect(library.setEnabled(['agent-reviewer-123'], 3)).resolves.toMatchObject({
      enabled: ['agent-reviewer-123'],
    })
  })

  it('renders the local expert prompt template with the expert name', () => {
    const zh = renderLocalExpertPrompt({ name: '本地专家', description: '处理本地任务', engine: 'openclaw', kind: 'local-execution', locale: 'zh' })
    expect(zh).toContain('本地专家')
    expect(zh).toContain('处理本地任务')
    expect(zh).toContain('openclaw')
    expect(zh).not.toContain('{name}')
    const en = renderLocalExpertPrompt({ name: 'Local Expert', kind: 'conversation' })
    expect(en).toContain('Local Expert')
    expect(en).not.toContain('{name}')
  })

  it('keeps placeholder-like text in names and descriptions literal', () => {
    const zh = renderLocalExpertPrompt({
      name: '{description}专家',
      description: '方向 {engine}',
      engine: 'codex',
      kind: 'local-execution',
      locale: 'zh',
    })
    expect(zh).toContain('{description}专家')
    expect(zh).toContain('方向 {engine}')
    expect(zh).not.toContain('{name}')
  })
})
