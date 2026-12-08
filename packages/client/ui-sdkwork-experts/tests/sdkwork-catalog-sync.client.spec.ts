import { describe, expect, it } from 'vitest'
import { createSdkworkCatalogSync } from '../src/sdkwork-catalog-sync.ts'
import type { ExpertSummary } from '../src/expert-contract.ts'
import type { SdkworkTeamInput } from '../src/sdkwork-catalog-sync.ts'

/** One expert summary in the wire shape the Agents App API serves. */
function expert(slug: string, division: string): ExpertSummary {
  return {
    slug,
    name: `${slug} zh`,
    nameEn: `${slug} en`,
    description: 'zh description',
    descriptionEn: 'en description',
    emoji: '🧩',
    division,
    divisionZh: division,
    custom: false,
  }
}

/** One two-member team in the wire shape the Agents App API serves. */
function team(id = 'team-product'): SdkworkTeamInput {
  const member = (expertSlug: string, duty: string) => ({
    expertSlug,
    duty,
    instructions: `${duty} instructions`,
  })
  return {
    id,
    name: '产品评审团',
    description: '评审产品方案',
    tags: ['评审'],
    goal: '评审',
    constraints: '只评审',
    deliveryRequirements: '清单',
    members: [member('product-manager', '需求'), member('engineering-software-architect', '成本')],
    examples: ['评审这份需求'],
    coordinatorMode: 'template',
    coordinatorTemplateId: 'product',
    coordinatorTemplateVersion: 1,
    coordinatorPrompt: '',
  }
}

describe('sdkwork catalog overlay', () => {
  it('starts empty so readers fall back to the bundled roster', () => {
    const sync = createSdkworkCatalogSync()
    expect(sync.experts()).toEqual([])
    expect(sync.teams()).toEqual([])
    expect(sync.persona('product-manager', 'zh-CN')).toBeUndefined()
    expect(sync.stats()).toEqual({ experts: 0, teams: 0, personas: 0 })
  })

  it('ingests experts, teams and personas and reads them back', () => {
    const sync = createSdkworkCatalogSync()
    expect(sync.ingestExperts([expert('product-manager', 'product')])).toBe(1)
    expect(sync.ingestTeams([team()])).toBe(1)
    expect(sync.ingestPersonas('zh-CN', [{ slug: 'product-manager', text: 'zh persona' }])).toBe(1)
    expect(sync.ingestPersonas('en-US', [{ slug: 'product-manager', text: 'en persona' }])).toBe(1)
    expect(sync.experts()).toHaveLength(1)
    expect(sync.experts()[0]?.slug).toBe('product-manager')
    expect(sync.teams()[0]?.id).toBe('team-product')
    expect(sync.teams()[0]?.builtin).toBe(true)
    expect(sync.persona('product-manager', 'zh-CN')).toBe('zh persona')
    expect(sync.persona('product-manager', 'en-US')).toBe('en persona')
    expect(sync.persona('product-manager', 'en')).toBe('en persona')
    expect(sync.stats()).toEqual({ experts: 1, teams: 1, personas: 2 })
  })

  it('falls back to the other locale when a persona is missing', () => {
    const sync = createSdkworkCatalogSync()
    sync.ingestPersonas('zh-CN', [{ slug: 'expert-a', text: 'zh' }])
    expect(sync.persona('expert-a', 'en-US')).toBe('zh')
    sync.ingestPersonas('en-US', [{ slug: 'expert-b', text: 'en' }])
    expect(sync.persona('expert-b', 'zh-CN')).toBe('en')
  })

  it('skips persona rows with a blank slug or body', () => {
    const sync = createSdkworkCatalogSync()
    expect(sync.ingestPersonas('zh-CN', [
      { slug: 'product-manager', text: 'zh persona' },
      { slug: '', text: 'orphan body' },
      { slug: 'blank-body', text: '  ' },
    ])).toBe(1)
    expect(sync.stats().personas).toBe(1)
    expect(sync.persona('blank-body', 'zh-CN')).toBeUndefined()
  })

  it('replaces the overlay on every ingest instead of merging stale rows', () => {
    const sync = createSdkworkCatalogSync()
    sync.ingestExperts([expert('a-expert', 'product'), expert('b-expert', 'product')])
    expect(sync.experts()).toHaveLength(2)
    sync.ingestExperts([expert('a-expert', 'product')])
    expect(sync.experts().map(entry => entry.slug)).toEqual(['a-expert'])
    sync.ingestTeams([team('team-product'), team('team-technical')])
    sync.ingestTeams([team('team-product')])
    expect(sync.teams().map(entry => entry.id)).toEqual(['team-product'])
  })

  it('skips a team without an id and keeps the teams that satisfy the contract', () => {
    const sync = createSdkworkCatalogSync()
    expect(sync.ingestTeams([team('team-product'), { ...team('team-technical'), id: '' }])).toBe(1)
    expect(sync.teams().map(entry => entry.id)).toEqual(['team-product'])
  })

  it('accepts the catalog’s hyphenated team ids, which a person-authored team id may not use', () => {
    const sync = createSdkworkCatalogSync()
    // The catalog names its teams after their division and topic; the narrower
    // person-authored rule only knows `team-<word>` and `team-custom-<uuid>`.
    expect(sync.ingestTeams([team('team-product'), team('team-academic-evidence-writing')])).toBe(2)
    expect(sync.teams().map(entry => entry.id)).toEqual(['team-product', 'team-academic-evidence-writing'])
  })

  it('skips a team id outside both id shapes', () => {
    const sync = createSdkworkCatalogSync()
    expect(sync.ingestTeams([team('not-a-team-id'), team('team-product')])).toBe(1)
    expect(sync.teams().map(entry => entry.id)).toEqual(['team-product'])
  })

  it('keeps a custom coordinator only when the catalog authored its prompt', () => {
    const sync = createSdkworkCatalogSync()
    const custom = (coordinatorPrompt: string) => ({
      ...team('team-product'),
      coordinatorMode: 'custom' as const,
      coordinatorTemplateId: 'general' as const,
      coordinatorPrompt,
    })
    expect(sync.ingestTeams([custom('统筹各角色意见，输出阶段目标。')])).toBe(1)
    expect(sync.ingestTeams([custom('  ')])).toBe(0)
  })

  it('skips a team row that is not an object', () => {
    const sync = createSdkworkCatalogSync()
    expect(sync.ingestTeams(['team-product', null, 42, ['team-product'], team('team-product')])).toBe(1)
    expect(sync.teams().map(entry => entry.id)).toEqual(['team-product'])
  })

  it('skips a team the contract bounds reject instead of failing the whole payload', () => {
    const sync = createSdkworkCatalogSync()
    // The live catalog ships team descriptions longer than 160 characters and
    // four tags; one such row must not discard every other expert and team.
    const oversize = { ...team('team-oversize'), description: 'x'.repeat(169), tags: ['a', 'b', 'c', 'd'] }
    expect(sync.ingestTeams([team('team-product'), oversize])).toBe(1)
    expect(sync.teams().map(entry => entry.id)).toEqual(['team-product'])
  })

  it('skips an expert summary whose required fields are missing', () => {
    const sync = createSdkworkCatalogSync()
    expect(sync.ingestExperts([expert('product-manager', 'product'), { slug: 'broken' } as never])).toBe(1)
    expect(sync.experts().map(entry => entry.slug)).toEqual(['product-manager'])
  })
})
