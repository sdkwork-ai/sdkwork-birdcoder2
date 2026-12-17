import { describe, expect, it } from 'vitest'
import {
  createSummonBinding,
  MAX_SUMMONED_EXPERTS,
  summonBindingContextText,
  summonBindingText,
  type SummonedExpert,
} from '../src/summon-binding.ts'

/** One pinned expert. */
function expert(slug: string, name = slug): SummonedExpert {
  return { slug, name }
}

/** One pinned expert team. */
function team(id: string, name = id): SummonedExpert {
  return { kind: 'team', slug: id, name }
}

describe('summon binding', () => {
  it('stores one conversation pin and reports it as a copy', () => {
    const binding = createSummonBinding()
    const stored = binding.bind('session-1', [expert('reviewer', '代码审查专家')])
    expect(stored).toEqual([{ slug: 'reviewer', name: '代码审查专家' }])

    const read = binding.of('session-1')
    expect(read).toEqual(stored)
    // A caller mutating what it read must not change the pin.
    ;(read as SummonedExpert[]).push(expert('intruder'))
    expect(binding.of('session-1')).toHaveLength(1)
  })

  it('keeps conversations apart and reports none for an unknown or absent session', () => {
    const binding = createSummonBinding()
    binding.bind('session-1', [expert('reviewer')])
    binding.bind('session-2', [expert('architect')])
    expect(binding.of('session-1').map(item => item.slug)).toEqual(['reviewer'])
    expect(binding.of('session-2').map(item => item.slug)).toEqual(['architect'])
    expect(binding.of('session-3')).toEqual([])
    expect(binding.of(undefined)).toEqual([])
  })

  it('replaces the pin instead of appending to it', () => {
    const binding = createSummonBinding()
    binding.bind('session-1', [expert('reviewer')])
    binding.bind('session-1', [expert('architect')])
    expect(binding.of('session-1').map(item => item.slug)).toEqual(['architect'])
  })

  it('drops duplicate slugs and entries the roster could not resolve', () => {
    const binding = createSummonBinding()
    const stored = binding.bind('session-1', [
      expert('reviewer', '审阅者'),
      expert('reviewer', 'Repeated reviewer'),
      expert('', 'No slug'),
      expert('UPPER', 'Bad slug'),
      { slug: 'ok', name: '   ' },
      expert('architect'),
    ])
    expect(stored).toEqual([
      { slug: 'reviewer', name: '审阅者' },
      { slug: 'architect', name: 'architect' },
    ])
  })

  it('keeps the card avatar a pin carries and drops one it cannot draw', () => {
    const binding = createSummonBinding()
    const stored = binding.bind('session-1', [
      { slug: 'reviewer', name: '代码审查专家', emoji: '🔍' },
      { slug: 'architect', name: '架构师', emoji: '   ' },
      { slug: 'designer', name: '设计师', emoji: 'x'.repeat(17) },
    ])
    expect(stored).toEqual([
      { slug: 'reviewer', name: '代码审查专家', emoji: '🔍' },
      { slug: 'architect', name: '架构师' },
      { slug: 'designer', name: '设计师' },
    ])
  })

  it(`keeps at most ${MAX_SUMMONED_EXPERTS} experts`, () => {
    const binding = createSummonBinding()
    const many = Array.from({ length: MAX_SUMMONED_EXPERTS + 3 }, (_, index) => expert(`expert-${index}`))
    expect(binding.bind('session-1', many)).toHaveLength(MAX_SUMMONED_EXPERTS)
  })

  it('stores a pinned expert team with its stable id and kind', () => {
    const binding = createSummonBinding()
    const stored = binding.bind('session-1', [team('team-product', '产品方案评审团')])
    expect(stored).toEqual([{ kind: 'team', slug: 'team-product', name: '产品方案评审团' }])
  })

  it('keeps one team pin while allowing experts to stay pinned beside it', () => {
    const binding = createSummonBinding()
    const stored = binding.bind('session-1', [
      expert('reviewer', '审阅者'),
      team('team-product', '产品方案评审团'),
      team('team-technical', '技术方案评审团'),
    ])
    expect(stored).toEqual([
      { slug: 'reviewer', name: '审阅者' },
      { kind: 'team', slug: 'team-product', name: '产品方案评审团' },
    ])
  })

  it('clears a pin whose list is empty and rejects an unusable session id', () => {
    const binding = createSummonBinding()
    binding.bind('session-1', [expert('reviewer')])
    expect(binding.bind('session-1', [])).toEqual([])
    expect(binding.of('session-1')).toEqual([])

    expect(() => binding.bind('  ', [expert('reviewer')])).toThrow()
    expect(() => binding.bind('bad session', [expert('reviewer')])).toThrow()
    binding.bind('session-1', [expert('reviewer')])
    binding.clear('session-1')
    expect(binding.of('session-1')).toEqual([])
  })
})

describe('summon binding prompt text', () => {
  it('contributes nothing while the conversation has no pin', () => {
    expect(summonBindingText([])).toBe('')
  })

  it('names a single expert and its tool', () => {
    const text = summonBindingText([expert('reviewer', '代码审查专家')])
    expect(text).toContain('代码审查专家')
    expect(text).toContain('sdkwork_summon_expert')
    expect(text).not.toContain('sdkwork_summon_experts')
    // The other half of the contract: non-task messages answer as the expert.
    expect(text).toContain('answered in the expert voice without summoning')
  })

  it('names every pinned expert and the plural tool', () => {
    const text = summonBindingText([expert('reviewer', '审阅者'), expert('architect', '架构师')])
    expect(text).toContain('审阅者')
    expect(text).toContain('架构师')
    expect(text).toContain('sdkwork_summon_experts')
    expect(text).toContain('never add a different expert on your own')
  })

  it('makes the pinned expert the speaking identity instead of the lead agent', () => {
    const text = summonBindingText([expert('reviewer', '代码审查专家')])
    expect(text).toContain('You are speaking as the expert 代码审查专家')
    expect(text).toContain('root agent named "lead"')
    expect(text).toContain('Never introduce yourself as the DeepSeek Harness coding agent')
  })

  it('names a pinned expert team and the team summoning tools', () => {
    const text = summonBindingText([team('team-product', '产品方案评审团')])
    expect(text).toContain('产品方案评审团')
    expect(text).toContain('team-product')
    expect(text).toContain('sdkwork_get_expert_team')
    expect(text).toContain('sdkwork_summon_expert_team')
    expect(text).toContain('Do not answer the task yourself')
    expect(text).not.toContain('sdkwork_summon_experts')
    expect(text).toContain('expert team 产品方案评审团')
  })

  it('delegates to both a pinned expert and a pinned team', () => {
    const text = summonBindingText([
      expert('reviewer', '审阅者'),
      team('team-product', '产品方案评审团'),
    ])
    expect(text).toContain('审阅者')
    expect(text).toContain('产品方案评审团')
    expect(text).toContain('sdkwork_summon_expert')
    expect(text).toContain('sdkwork_get_expert_team')
    expect(text).toContain('sdkwork_summon_expert_team')
  })
})

describe('summon binding identity context', () => {
  it('contributes nothing while the conversation has no pin', () => {
    expect(summonBindingContextText([])).toBe('')
  })

  it('states the pinned expert as the speaking identity', () => {
    const text = summonBindingContextText([expert('reviewer', '代码审查专家')])
    expect(text).toContain('You speak as the summoned expert 代码审查专家')
    expect(text).toContain('never as the root agent named "lead"')
  })

  it('names every pinned expert as the plural speaking identity', () => {
    const text = summonBindingContextText([expert('reviewer', '审阅者'), expert('architect', '架构师')])
    expect(text).toContain('the summoned experts 审阅者, 架构师')
  })

  it('states a pinned expert team as the speaking identity', () => {
    const text = summonBindingContextText([team('team-product', '产品方案评审团')])
    expect(text).toContain('the summoned expert team 产品方案评审团')
    expect(text).toContain('never as the root agent named "lead"')
  })
})
