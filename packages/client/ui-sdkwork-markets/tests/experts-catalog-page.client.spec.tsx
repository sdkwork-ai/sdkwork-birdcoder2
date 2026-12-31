// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import {
  ExpertsCatalogPage,
  formatExpertUsage,
  type ExpertCollectionRecord,
  type ExpertDivisionRecord,
  type ExpertRecord,
  type ExpertsCatalogActions,
  type ExpertsPageData,
  type ExpertTeamRecord,
} from '../src/client/ExpertsCatalogPage.tsx'

/** The magnitude words the usage formatter asks the dictionary for. */
const UNITS: Record<string, string> = {
  'experts.catalog.unit.tenThousand': '万',
  'experts.catalog.unit.thousand': 'K',
  'experts.catalog.unit.million': 'M',
}

const t = (key: string, params?: Record<string, unknown>): string => {
  const text = UNITS[key] ?? key
  return params === undefined ? text : Object.entries(params).reduce(
    (result, [name, value]) => result.replace(`{${name}}`, String(value)),
    text,
  )
}

function pages<T>(items: T[]): ExpertsPageData<T> {
  return { items, pageInfo: { page: 1, pageSize: 200, hasMore: false } }
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => { resolve = settle })
  return { promise, resolve }
}

function division(overrides: Partial<ExpertDivisionRecord> = {}): ExpertDivisionRecord {
  return { code: 'engineering', name: '工程', nameEn: 'Engineering', sortOrder: 10, expertCount: 2, ...overrides }
}

function expert(overrides: Partial<ExpertRecord> = {}): ExpertRecord {
  return {
    slug: 'engineering-code-reviewer',
    agentId: 'agent.expert.engineering-code-reviewer',
    name: 'Code reviewer',
    nameEn: 'Code reviewer',
    description: 'Reviews a change for correctness.',
    descriptionEn: 'Reviews a change for correctness.',
    emoji: '🔍',
    divisionCode: 'engineering',
    tags: ['review', 'quality'],
    usageCount: 12_000,
    badgeCode: null,
    sortOrder: 0,
    publishedAt: null,
    ...overrides,
  }
}

function team(overrides: Partial<ExpertTeamRecord> = {}): ExpertTeamRecord {
  return {
    teamId: 'team-product',
    divisionCode: 'product',
    name: 'Product review team',
    description: 'Reviews a product plan from four angles.',
    tags: ['product'],
    goal: 'Ship a reviewed plan.',
    constraints: 'Review only; report gaps instead of editing.',
    deliveryRequirements: 'One reviewed plan.',
    examples: [],
    coordinatorMode: 'template',
    coordinatorTemplateId: 'product',
    locale: 'zh-CN',
    members: [
      { expertSlug: 'product-manager', expertAgentId: 'agent.expert.product-manager', duty: 'scope', instructions: 'scope it' },
      { expertSlug: 'designer', expertAgentId: 'agent.expert.designer', duty: 'flows', instructions: 'draw it' },
    ],
    ...overrides,
  }
}

function collection(overrides: Partial<ExpertCollectionRecord> = {}): ExpertCollectionRecord {
  return {
    collectionCode: 'collection-ecommerce',
    name: '电商运营',
    nameEn: 'E-commerce',
    description: '店铺与直播',
    descriptionEn: 'Storefronts',
    coverKey: 'collection-ecommerce',
    sortOrder: 10,
    experts: [
      {
        expertSlug: 'engineering-code-reviewer',
        expertAgentId: 'agent.expert.engineering-code-reviewer',
        label: 'Code reviewer',
        labelEn: 'Code reviewer',
      },
    ],
    ...overrides,
  }
}

interface CatalogFixture {
  divisions?: ExpertDivisionRecord[]
  experts?: ExpertRecord[]
  teams?: ExpertTeamRecord[]
  collections?: ExpertCollectionRecord[]
}

function actions(fixture: CatalogFixture = {}): ExpertsCatalogActions & { listCollections: ReturnType<typeof vi.fn> } {
  return {
    listDivisions: vi.fn(async () => pages(fixture.divisions ?? [division()])),
    listExperts: vi.fn(async () => pages(fixture.experts ?? [expert()])),
    listTeams: vi.fn(async () => pages(fixture.teams ?? [team()])),
    listCollections: vi.fn(async () => pages(fixture.collections ?? [collection()])),
  } as ExpertsCatalogActions & { listCollections: ReturnType<typeof vi.fn> }
}

// jsdom implements no ResizeObserver; the stub records instances so a test can
// drive the shelf's size-change recompute path.
const observers: { callback: ResizeObserverCallback; observed: Element[] }[] = []
beforeEach(() => {
  observers.length = 0
  vi.stubGlobal('ResizeObserver', class {
    observed: Element[] = []
    constructor(callback: ResizeObserverCallback) {
      observers.push({ callback, observed: this.observed })
    }

    observe(element: Element) { this.observed.push(element) }
    disconnect() { this.observed.length = 0 }
  })
})

afterEach(() => { cleanup() })
afterEach(() => { vi.unstubAllGlobals() })

/** Eight collections, so the shelf overflows any plausible first screen. */
function shelfCollections(): ExpertCollectionRecord[] {
  return Array.from({ length: 8 }, (_, index) => collection({
    collectionCode: `collection-${index}`,
    name: `场景 ${index}`,
    sortOrder: index,
  }))
}

const originalGetComputedStyle = globalThis.getComputedStyle.bind(globalThis)

/**
 * Stub the shelf's scroll geometry, which jsdom reports as zero. Each card's
 * bounding box is stubbed too: the shelf sizes its pages from a card.
 */
function stubShelf(
  rail: HTMLElement,
  { scrollWidth, clientWidth, cardWidth = 100, gap = '12px' }: {
    scrollWidth: number
    clientWidth: number
    cardWidth?: number
    gap?: string
  },
) {
  Object.defineProperty(rail, 'scrollWidth', { value: scrollWidth, configurable: true })
  Object.defineProperty(rail, 'clientWidth', { value: clientWidth, configurable: true })
  let scrollLeft = 0
  Object.defineProperty(rail, 'scrollLeft', {
    configurable: true,
    get: () => scrollLeft,
    set: (value: number) => { scrollLeft = value },
  })
  for (const card of Array.from(rail.children)) {
    card.getBoundingClientRect = () => ({ width: cardWidth }) as DOMRect
  }
  // Only the shelf's own gap is needed; every other query keeps the real
  // implementation the testing-library queries rely on.
  vi.spyOn(globalThis, 'getComputedStyle').mockImplementation(element => (
    element === rail ? ({ columnGap: gap } as CSSStyleDeclaration) : originalGetComputedStyle(element)
  ))
  const scrollBy = vi.fn((options: { left: number }) => {
    scrollLeft = Math.max(0, Math.min(scrollWidth - clientWidth, scrollLeft + options.left))
  })
  rail.scrollBy = scrollBy as unknown as typeof rail.scrollBy
  return {
    scrollBy,
    setScrollLeft: (value: number) => { scrollLeft = value },
    restore: () => { vi.mocked(globalThis.getComputedStyle).mockRestore?.() },
  }
}

describe('formatExpertUsage', () => {
  it('uses the market unit of each locale', () => {
    expect(formatExpertUsage(28_021_200, 'zh-CN', t)).toBe('2802.12 万')
    expect(formatExpertUsage(28_021_200, 'en-US', t)).toBe('28.02M')
    expect(formatExpertUsage(4_300, 'en-US', t)).toBe('4.3K')
    expect(formatExpertUsage(0, 'zh-CN', t)).toBe('0')
  })
})

describe('ExpertsCatalogPage', () => {
  it('renders the curated shelf, the division chips and the expert cards from the catalog', async () => {
    const catalog = actions({
      divisions: [division(), division({ code: 'design', name: '设计', nameEn: 'Design', sortOrder: 20, expertCount: 1 })],
      experts: [
        expert(),
        expert({ slug: 'designer', name: 'Designer', divisionCode: 'design', emoji: '🎨', usageCount: 900 }),
      ],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)

    await waitFor(() => { expect(view.container.querySelectorAll('[data-expert-card]').length).toBe(2) })
    // The featured shelf leads, with its curated links. The card states the
    // collection twice by design — once on the cover, once as its title — so
    // this asserts the heading the reader scans by.
    expect(view.getByRole('heading', { name: '电商运营' })).toBeTruthy()
    expect(view.getByRole('button', { name: /Code reviewer/ })).toBeTruthy()
    // The division chips carry the counts the catalog reports.
    const categories = view.getByRole('group', { name: 'experts.catalog.categories.label' })
    expect(within(categories).getByRole('button', { name: 'experts.catalog.category.all' })).toBeTruthy()
    expect(within(categories).getByText('工程')).toBeTruthy()
    // The card shows the usage statistic the catalog curates, not a guess.
    expect(within(view.container.querySelector('[data-expert-card]') as HTMLElement).getByText('experts.catalog.usage'))
      .toBeTruthy()
    // The 专家 / 专家团 switch and the sort capsule are both present.
    expect(view.getByRole('tablist', { name: 'experts.catalog.view.label' })).toBeTruthy()
    expect(view.getByRole('tablist', { name: 'experts.catalog.sort.label' })).toBeTruthy()
  })

  it('filters by a division chip and by the page header query', async () => {
    const catalog = actions({
      divisions: [division(), division({ code: 'design', name: '设计', nameEn: 'Design', sortOrder: 20, expertCount: 1 })],
      experts: [
        expert(),
        expert({ slug: 'designer', name: 'Designer', divisionCode: 'design', description: 'Draws flows.' }),
      ],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} searchQuery="" />)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-expert-card]').length).toBe(2) })

    fireEvent.click(view.getByRole('button', { name: /设计/ }))
    await waitFor(() => { expect(view.container.querySelectorAll('[data-expert-card]').length).toBe(1) })
    expect(view.container.querySelector('[data-expert-card]')!.getAttribute('data-expert-card')).toBe('designer')
    // Clicking the same chip clears the facet.
    fireEvent.click(view.getByRole('button', { name: /设计/ }))
    await waitFor(() => { expect(view.container.querySelectorAll('[data-expert-card]').length).toBe(2) })

    // The header owns the search text; the page obeys it after the debounce.
    view.rerender(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} searchQuery="draws" />)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-expert-card]').length).toBe(1) })
    expect(view.container.querySelector('[data-expert-card]')!.getAttribute('data-expert-card')).toBe('designer')
  })

  it('states the localized division instead of the catalog kind tags', async () => {
    const catalog = actions({
      divisions: [division({ code: 'engineering', name: '工程', nameEn: 'Engineering' })],
      experts: [
        // The Agents catalog carries its own taxonomy as tags: every expert is
        // seeded with the same kind words plus its division code, untranslated.
        expert({ name: '代码审查工程师', tags: ['expert', 'conversation', 'engineering', 'official', 'commercial'] }),
      ],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })
    const card = view.container.querySelector('[data-expert-card]') as HTMLElement
    // A Chinese reader gets the division in Chinese, never the catalog's codes.
    expect(within(card).getByText('工程')).toBeTruthy()
    for (const code of ['expert', 'conversation', 'official', 'commercial']) {
      expect(within(card).queryByText(code)).toBeNull()
    }
    // The detail dialog reads the same chips, so opening a card cannot bring the
    // untranslated vocabulary back.
    fireEvent.click(within(card).getByRole('button', { name: /experts.catalog.openExpert/ }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).queryByText('conversation')).toBeNull()
    expect(within(dialog).getAllByText('工程').length).toBeGreaterThan(0)
  })

  it('localizes the division rail when the API serves one English label for both languages', async () => {
    const catalog = actions({
      divisions: [
        division({ code: 'academic', name: 'Academic', nameEn: 'Academic', sortOrder: 10, expertCount: 1 }),
        division({
          code: 'company',
          name: 'Company Leadership',
          nameEn: 'Company Leadership',
          sortOrder: 20,
          expertCount: 1,
        }),
      ],
      experts: [expert({ divisionCode: 'academic' })],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })

    const categories = view.getByRole('group', { name: 'experts.catalog.categories.label' })
    expect(within(categories).getByText('学术')).toBeTruthy()
    expect(within(categories).getByText('公司经营')).toBeTruthy()
    expect(within(categories).queryByText('Academic')).toBeNull()
    expect(within(categories).queryByText('Company Leadership')).toBeNull()

    const card = view.container.querySelector('[data-expert-card]') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.openExpert' }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).getByText('学术')).toBeTruthy()
  })

  it('localizes expert cards when the catalog serves the built-in English record for both languages', async () => {
    const onSummonExpert = vi.fn()
    const source = expert({
      slug: 'marketing-ecommerce-operator',
      agentId: 'agent.expert.marketing-ecommerce-operator',
      name: 'China E-commerce Operations Specialist',
      nameEn: 'China E-commerce Operations Specialist',
      description: 'Full-funnel e-commerce operator for Taobao, Tmall, JD.com, and Pinduoduo, covering merchandising, listing optimization, campaign planning, livestream commerce, conversion, retention, and platform-specific execution.',
      descriptionEn: 'Full-funnel e-commerce operator for Taobao, Tmall, JD.com, and Pinduoduo, covering merchandising, listing optimization, campaign planning, livestream commerce, conversion, retention, and platform-specific execution.',
      divisionCode: 'marketing',
      tags: ['expert', 'conversation', 'marketing'],
    })
    const view = render(
      <ExpertsCatalogPage
        actions={actions({
          divisions: [division({ code: 'marketing', name: 'Marketing', nameEn: 'Marketing' })],
          experts: [source],
        })}
        locale="zh-CN"
        t={t}
        onSummonExpert={onSummonExpert}
      />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-expert-card="marketing-ecommerce-operator"]')).not.toBeNull()
    })
    const card = view.container.querySelector('[data-expert-card="marketing-ecommerce-operator"]') as HTMLElement
    expect(within(card).getByText('电商运营师')).toBeTruthy()
    expect(within(card).getByText('专注中国电商平台全链路运营的策略专家，精通淘宝/天猫/拼多多/京东的店铺运营、商品优化、直播带货、大促策划（618/双十一），以及跨平台差异化运营策略。')).toBeTruthy()
    expect(within(card).queryByText('China E-commerce Operations Specialist')).toBeNull()
    expect(within(card).queryByText(/Full-funnel e-commerce operator/)).toBeNull()

    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.openExpert' }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).getByText('电商运营师')).toBeTruthy()
    expect(dialog.textContent).toContain('专注中国电商平台全链路运营的策略专家')
    fireEvent.click(within(dialog).getByRole('button', { name: 'experts.catalog.summon' }))
    expect(onSummonExpert).toHaveBeenCalledWith(expect.objectContaining({
      slug: 'marketing-ecommerce-operator',
      name: '电商运营师',
      nameEn: 'China E-commerce Operations Specialist',
    }))
  })

  it('matches the localized expert name and description even when the catalog serves English', async () => {
    const source = expert({
      slug: 'marketing-ecommerce-operator',
      agentId: 'agent.expert.marketing-ecommerce-operator',
      name: 'China E-commerce Operations Specialist',
      nameEn: 'China E-commerce Operations Specialist',
      description: 'Full-funnel e-commerce operator for Taobao, Tmall, JD.com, and Pinduoduo, covering merchandising, listing optimization, campaign planning, livestream commerce, conversion, retention, and platform-specific execution.',
      descriptionEn: 'Full-funnel e-commerce operator for Taobao, Tmall, JD.com, and Pinduoduo, covering merchandising, listing optimization, campaign planning, livestream commerce, conversion, retention, and platform-specific execution.',
      divisionCode: 'marketing',
      tags: ['expert', 'conversation', 'marketing'],
    })
    const catalog = actions({
      divisions: [division({ code: 'marketing', name: 'Marketing', nameEn: 'Marketing' })],
      experts: [source],
      collections: [],
    })
    const view = render(
      <ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} searchQuery="电商运营师" />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-expert-card="marketing-ecommerce-operator"]')).not.toBeNull()
    })

    view.rerender(
      <ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} searchQuery="全链路运营" />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-expert-card="marketing-ecommerce-operator"]')).not.toBeNull()
    })
  })

  it('localizes the expert introduction opened from a scene shortcut', async () => {
    const source = expert({
      slug: 'marketing-ecommerce-operator',
      agentId: 'agent.expert.marketing-ecommerce-operator',
      name: 'China E-commerce Operations Specialist',
      nameEn: 'China E-commerce Operations Specialist',
      description: 'Full-funnel e-commerce operator for Taobao, Tmall, JD.com, and Pinduoduo, covering merchandising, listing optimization, campaign planning, livestream commerce, conversion, retention, and platform-specific execution.',
      descriptionEn: 'Full-funnel e-commerce operator for Taobao, Tmall, JD.com, and Pinduoduo, covering merchandising, listing optimization, campaign planning, livestream commerce, conversion, retention, and platform-specific execution.',
      divisionCode: 'marketing',
      tags: [],
    })
    const curated = collection({
      experts: [{
        expertSlug: source.slug,
        expertAgentId: source.agentId,
        label: '电商运营专家',
        labelEn: 'E-commerce Operations Specialist',
      }],
    })
    const view = render(
      <ExpertsCatalogPage
        actions={actions({
          divisions: [division({ code: 'marketing', name: 'Marketing', nameEn: 'Marketing' })],
          experts: [source],
          collections: [curated],
        })}
        locale="zh-CN"
        t={t}
      />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-collection-card]')).not.toBeNull()
    })
    const card = view.container.querySelector('[data-collection-card="collection-ecommerce"]') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: '电商运营专家' }))
    const dialog = await view.findByRole('dialog')
    expect(dialog.getAttribute('aria-label')).toBe('电商运营专家')
    expect(dialog.textContent).toContain('专注中国电商平台全链路运营的策略专家')
  })

  it('shows up to three authored subject tags and localizes a division tag', async () => {
    const catalog = actions({
      divisions: [
        division({ code: 'engineering', name: '工程', nameEn: 'Engineering' }),
        division({ code: 'sales', name: '销售', nameEn: 'Sales', sortOrder: 20, expertCount: 1 }),
      ],
      experts: [expert({ tags: ['评审', '质量', 'sales', 'beyond-the-cap'] })],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })
    const card = view.container.querySelector('[data-expert-card]') as HTMLElement
    expect(within(card).getByText('评审')).toBeTruthy()
    expect(within(card).getByText('质量')).toBeTruthy()
    // A tag naming another division is served in the reader's language too.
    expect(within(card).getByText('销售')).toBeTruthy()
    // The card keeps to three chips.
    expect(within(card).queryByText('beyond-the-cap')).toBeNull()
  })

  it('asks the curated shelf for the reader language', async () => {
    const catalog = actions()
    render(<ExpertsCatalogPage actions={catalog} locale="en-US" t={t} />)
    await waitFor(() => {
      expect(catalog.listCollections).toHaveBeenCalledWith(
        { page: 1, pageSize: 200, locale: 'en-US' },
        expect.anything(),
      )
    })
  })

  it('renders the English catalog fields and filters teams by their authored division', async () => {
    const catalog = actions({
      divisions: [
        division({ code: 'engineering', name: '工程', nameEn: 'Engineering' }),
        division({ code: 'design', name: '设计', nameEn: 'Design', sortOrder: 20, expertCount: 1 }),
      ],
      experts: [
        expert({ name: '代码审查工程师', nameEn: 'Code reviewer' }),
        expert({
          slug: 'designer',
          name: '设计师',
          nameEn: 'Designer',
          description: '设计流程',
          descriptionEn: 'Draws flows.',
          divisionCode: 'design',
        }),
      ],
      teams: [
        team({ teamId: 'team-design', divisionCode: 'design', name: '设计评审团' }),
        team({ teamId: 'team-cross', divisionCode: 'engineering', name: '工程评审团' }),
      ],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="en-US" t={t} />)
    await waitFor(() => { expect(view.container.querySelectorAll('[data-expert-card]').length).toBe(2) })
    const grid = view.container.querySelector('[data-experts-grid]') as HTMLElement
    expect(within(grid).getByText('Code reviewer')).toBeTruthy()
    expect(
      within(view.getByRole('group', { name: 'experts.catalog.categories.label' })).getByText('Engineering'),
    ).toBeTruthy()

    // The team rail is classified by the persisted division; a cross-division
    // team stays visible only under the divisions its members staff.
    fireEvent.click(view.getByRole('tab', { name: /experts.catalog.view.teams/ }))
    await waitFor(() => { expect(view.container.querySelectorAll('[data-team-card]').length).toBe(2) })
    fireEvent.click(view.getByRole('button', { name: 'Design' }))
    await waitFor(() => { expect(view.container.querySelectorAll('[data-team-card]').length).toBe(1) })
    expect(view.container.querySelector('[data-team-card]')!.getAttribute('data-team-card')).toBe('team-design')
  })

  it('orders by the curated ranking, all-time usage and publication time', async () => {
    const catalog = actions({
      experts: [
        expert({ slug: 'alpha', name: 'Alpha', sortOrder: 2, usageCount: 5, publishedAt: '2026-01-01T00:00:00Z' }),
        expert({ slug: 'beta', name: 'Beta', sortOrder: 0, usageCount: 900, publishedAt: null }),
        expert({ slug: 'gamma', name: 'Gamma', sortOrder: 1, usageCount: 40, publishedAt: '2026-06-01T00:00:00Z' }),
      ],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)
    const slugs = (): (string | null)[] => Array.from(view.container.querySelectorAll('[data-expert-card]'))
      .map(node => node.getAttribute('data-expert-card'))
    await waitFor(() => { expect(slugs()).toEqual(['beta', 'gamma', 'alpha']) })

    fireEvent.click(view.getByRole('tab', { name: 'experts.catalog.sort.popular' }))
    await waitFor(() => { expect(slugs()).toEqual(['beta', 'gamma', 'alpha']) })
    expect(slugs()).toEqual(['beta', 'gamma', 'alpha'])

    fireEvent.click(view.getByRole('tab', { name: 'experts.catalog.sort.latest' }))
    await waitFor(() => { expect(slugs()).toEqual(['gamma', 'alpha', 'beta']) })
  })

  it('switches to the expert teams and says how many experts each team staffs', async () => {
    const catalog = actions()
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })

    fireEvent.click(view.getByRole('tab', { name: /experts.catalog.view.teams/ }))
    await waitFor(() => { expect(view.container.querySelector('[data-team-card]')).not.toBeNull() })
    const card = view.container.querySelector('[data-team-card]') as HTMLElement
    expect(card.getAttribute('data-team-card')).toBe('team-product')
    // A team card says how many experts it coordinates instead of a usage
    // statistic, because a team's value is its staffing.
    expect(within(card).getByText('experts.catalog.memberCount')).toBeTruthy()
    expect(view.container.querySelector('[data-expert-card]')).toBeNull()
  })

  it('renders each team avatar, resolving Drive locators through the surface resolver', async () => {
    const resolveTeamAvatarUrl = vi.fn(async (uri: string) => {
      expect(uri).toBe('drive://spaces/space-9/nodes/avatar-3')
      return 'https://cdn.example.test/teams/avatar-3.png'
    })
    const catalog = actions({
      teams: [
        team({ avatarUri: 'drive://spaces/space-9/nodes/avatar-3' }),
        team({ teamId: 'team-https', avatarUri: 'https://cdn.example.test/teams/https.png' }),
      ],
    })
    const view = render(
      <ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} resolveTeamAvatarUrl={resolveTeamAvatarUrl} />,
    )
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })

    fireEvent.click(view.getByRole('tab', { name: /experts.catalog.view.teams/ }))
    await waitFor(() => { expect(view.container.querySelectorAll('[data-team-card]').length).toBe(2) })
    // A Drive avatar renders only the URL the resolver produced, never the
    // raw locator as an image source.
    await waitFor(() => {
      expect(view.container.querySelector('[data-team-card="team-product"] img')?.getAttribute('src'))
        .toBe('https://cdn.example.test/teams/avatar-3.png')
    })
    expect(view.container.querySelector('[data-team-card="team-https"] img')?.getAttribute('src'))
      .toBe('https://cdn.example.test/teams/https.png')
  })

  it('names a team member in the catalog language', async () => {
    const catalog = actions({
      divisions: [division({ code: 'product', name: '产品', nameEn: 'Product' })],
      experts: [
        expert({ slug: 'product-manager', name: '产品经理', nameEn: 'Product manager', divisionCode: 'product' }),
      ],
      teams: [team()],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="en-US" t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })
    fireEvent.click(view.getByRole('tab', { name: /experts.catalog.view.teams/ }))
    await waitFor(() => { expect(view.container.querySelector('[data-team-card]')).not.toBeNull() })
    fireEvent.click(view.getByRole('button', { name: 'experts.catalog.openTeam' }))
    const dialog = await view.findByRole('dialog')
    // The member row resolves the staffing expert through the catalog, so it
    // follows the same language as the rest of the page; the row it cannot
    // resolve keeps the slug it was served.
    expect(within(dialog).getByText('Product manager')).toBeTruthy()
    expect(within(dialog).queryByText('产品经理')).toBeNull()
  })

  it('never states a taxonomy code when the catalog serves no division row', async () => {
    const catalog = actions({
      divisions: [],
      experts: [expert({ divisionCode: 'academic', tags: ['expert', 'conversation', 'academic'] })],
      teams: [team({ teamId: 'team-academic', divisionCode: 'academic' })],
    })
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })
    const card = view.container.querySelector('[data-expert-card]') as HTMLElement
    // Without a taxonomy row the card has no chip to draw, and it draws no code
    // instead: `academic` is the catalog's vocabulary, not the reader's.
    for (const code of ['expert', 'conversation', 'academic']) {
      expect(within(card).queryByText(code)).toBeNull()
    }
    fireEvent.click(within(card).getByRole('button', { name: /experts.catalog.openExpert/ }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).getByText('experts.catalog.detail.divisionUnspecified')).toBeTruthy()
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'dialog.close' })[0])

    fireEvent.click(view.getByRole('tab', { name: /experts.catalog.view.teams/ }))
    await waitFor(() => { expect(view.container.querySelector('[data-team-card]')).not.toBeNull() })
    expect(view.getAllByText('experts.catalog.detail.divisionUnspecified').length).toBeGreaterThan(0)
    fireEvent.click(view.getByRole('button', { name: 'experts.catalog.openTeam' }))
    const teamDialog = await view.findByRole('dialog')
    expect(within(teamDialog).getByText('experts.catalog.detail.divisionUnspecified')).toBeTruthy()
  })

  it('opens one expert from the shelf or the grid and starts it from the dialog', async () => {
    const onUseExpert = vi.fn()
    const catalog = actions()
    const view = render(
      <ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} onUseExpert={onUseExpert} />,
    )
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })

    // The shelf's link resolves the curated slug against the loaded catalog.
    fireEvent.click(view.getByRole('button', { name: /Code reviewer/ }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).getByText('Reviews a change for correctness.')).toBeTruthy()
    // The dialog names the division the way the chip rail does, not by its code.
    expect(within(dialog).getByText('工程')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'experts.catalog.use' }))
    expect(onUseExpert).toHaveBeenCalledWith(expect.objectContaining({ slug: 'engineering-code-reviewer' }))

    // The grid card opens the same dialog; the card's own action is the summon,
    // so the plain "start" path is the dialog's.
    fireEvent.click(view.getByRole('button', { name: /experts.catalog.openExpert/ }))
    const reopened = await view.findByRole('dialog')
    fireEvent.click(within(reopened).getByRole('button', { name: 'experts.catalog.use' }))
    expect(onUseExpert).toHaveBeenCalledTimes(2)
  })

  it('summons one expert from its card, which replaces the mention hand-off', async () => {
    const onUseExpert = vi.fn()
    const onSummonExpert = vi.fn()
    const catalog = actions()
    const view = render(
      <ExpertsCatalogPage
        actions={catalog}
        locale="zh-CN"
        t={t}
        onUseExpert={onUseExpert}
        onSummonExpert={onSummonExpert}
      />,
    )
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })

    // The card's primary action is the summon: it hands the expert to the
    // owning surface, which pins it to the conversation as a composer chip.
    const card = view.container.querySelector('[data-expert-card]') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.summonExpert' }))
    expect(onSummonExpert).toHaveBeenCalledWith(expect.objectContaining({ slug: 'engineering-code-reviewer' }))
    // Nothing was sent: the reader types the task in the composer. The plain
    // mention hand-off is only the detail dialog's action.
    expect(onUseExpert).not.toHaveBeenCalled()
    expect(view.queryByRole('dialog')).toBeNull()
  })

  it('summons one expert from its detail dialog too', async () => {
    const onSummonExpert = vi.fn()
    const catalog = actions()
    const view = render(
      <ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} onSummonExpert={onSummonExpert} />,
    )
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })

    fireEvent.click(view.getByRole('button', { name: /experts.catalog.openExpert/ }))
    const dialog = await view.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'experts.catalog.summon' }))
    expect(onSummonExpert).toHaveBeenCalledWith(expect.objectContaining({ slug: 'engineering-code-reviewer' }))
    expect(view.queryByRole('dialog')).toBeNull()
  })
  it('starts one team from its card and from the dialog', async () => {
    const onUseTeam = vi.fn()
    const catalog = actions()
    const view = render(
      <ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} onUseTeam={onUseTeam} />,
    )
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })
    fireEvent.click(view.getByRole('tab', { name: /experts.catalog.view.teams/ }))
    await waitFor(() => { expect(view.container.querySelector('[data-team-card]')).not.toBeNull() })

    fireEvent.click(view.getByRole('button', { name: 'experts.catalog.useTeam' }))
    expect(onUseTeam).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-product' }))

    fireEvent.click(view.getByRole('button', { name: 'experts.catalog.openTeam' }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).getByText('scope')).toBeTruthy()
    // A team's dialog states the shared constraints and the delivery
    // requirement, because the team runtime prompt is built from them.
    expect(within(dialog).getByText('Review only; report gaps instead of editing.')).toBeTruthy()
    expect(within(dialog).getByText('One reviewed plan.')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'experts.catalog.useTeam' }))
    expect(onUseTeam).toHaveBeenCalledTimes(2)
  })

  it('asks for a sign-in when the catalog is rejected for lack of a credential', async () => {
    const onAuthRequired = vi.fn()
    const rejected = {
      listDivisions: vi.fn(async () => { throw new Error('app-api and backend-api requests require Authorization: Bearer <auth_token>') }),
      listExperts: vi.fn(async () => pages([])),
      listTeams: vi.fn(async () => pages([])),
      listCollections: vi.fn(async () => pages([])),
    } as unknown as ExpertsCatalogActions
    const view = render(
      <ExpertsCatalogPage actions={rejected} locale="zh-CN" t={t} onAuthRequired={onAuthRequired} />,
    )
    await waitFor(() => { expect(onAuthRequired).toHaveBeenCalledTimes(1) })
    // The gateway's credential sentence never reaches the reader as a failure.
    expect(view.queryByText(/require Authorization: Bearer/)).toBeNull()
    expect(view.queryByRole('alert')).toBeNull()
  })

  it('keeps the loading skeleton while the expert roster is still pending after other lists resolve', async () => {
    const catalog = actions()
    const pendingExperts = deferred<ExpertsPageData<ExpertRecord>>()
    catalog.listExperts = vi.fn(() => pendingExperts.promise)
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)

    // Divisions can land before the roster; that must not be mistaken for an
    // empty catalog or an empty query result.
    await waitFor(() => { expect(view.getByText('工程')).toBeTruthy() })
    expect(view.getByRole('status', { name: 'experts.catalog.loading' })).toBeTruthy()
    expect(view.queryByText('experts.catalog.empty.title')).toBeNull()
    expect(view.queryByText('experts.catalog.empty.notInitialized.title')).toBeNull()

    await act(async () => {
      pendingExperts.resolve(pages([expert()]))
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-expert-card]')).not.toBeNull()
    })
    expect(view.queryByRole('status', { name: 'experts.catalog.loading' })).toBeNull()
  })

  it('reports a failed load and retries it', async () => {
    const listDivisions = vi.fn(async () => { throw new Error('gateway down') })
    const failing = {
      listDivisions,
      listExperts: vi.fn(async () => pages([])),
      listTeams: vi.fn(async () => pages([])),
      listCollections: vi.fn(async () => pages([])),
    } as unknown as ExpertsCatalogActions
    const view = render(<ExpertsCatalogPage actions={failing} locale="zh-CN" t={t} />)
    const alert = await view.findByRole('alert')
    expect(within(alert).getByText('gateway down')).toBeTruthy()
    fireEvent.click(within(alert).getByRole('button', { name: 'experts.catalog.retry' }))
    await waitFor(() => { expect(listDivisions).toHaveBeenCalledTimes(2) })
  })

  it('names an uninitialized catalog instead of a failed filter', async () => {
    const listDivisions = vi.fn(async () => pages([]))
    const catalog = {
      ...actions({ divisions: [], experts: [], teams: [], collections: [] }),
      listDivisions,
    }
    const view = render(<ExpertsCatalogPage actions={catalog} locale="zh-CN" t={t} />)
    // No divisions and no experts is an initialization state, not "no match":
    // the copy points at initialization and offers a retry.
    await view.findByText('experts.catalog.empty.notInitialized.title')
    expect(view.getByText('experts.catalog.empty.notInitialized.detail')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'experts.catalog.retry' }))
    await waitFor(() => { expect(listDivisions).toHaveBeenCalledTimes(2) })
  })

  it('offers to clear the filters when nothing matches', async () => {
    const onClearSearch = vi.fn()
    const catalog = actions()
    const view = render(
      <ExpertsCatalogPage
        actions={catalog}
        locale="zh-CN"
        t={t}
        searchQuery="nothing-matches-this"
        onClearSearch={onClearSearch}
      />,
    )
    await view.findByText('experts.catalog.empty.title')
    fireEvent.click(view.getByRole('button', { name: 'experts.catalog.clearFilters' }))
    expect(onClearSearch).toHaveBeenCalledTimes(1)
  })
})

describe('ExpertsCatalogPage curated shelf', () => {
  const SHELF = 'experts.catalog.collections.label'
  const RIGHT = 'experts.catalog.collections.scrollRight'
  const LEFT = 'experts.catalog.collections.scrollLeft'

  async function renderShelf(collections = shelfCollections()) {
    const view = render(
      <ExpertsCatalogPage actions={actions({ collections })} locale="zh-CN" t={t} />,
    )
    await waitFor(() => { expect(view.container.querySelectorAll('[data-cover]').length).toBe(collections.length) })
    return view
  }

  it('lays every collection out in one row instead of squeezing them all on screen', async () => {
    const view = await renderShelf()
    const shelf = view.getByRole('group', { name: SHELF })
    // One row: every card is a direct child of the shelf, so the row itself is
    // what overflows and scrolls.
    expect(shelf.querySelectorAll(':scope > [data-cover]').length).toBe(8)
    // The curated experts still open their expert: every collection repeats
    // the one curated link, and any of them resolves the slug.
    fireEvent.click(view.getAllByRole('button', { name: /Code reviewer/ })[0]!)
    expect((await view.findByRole('dialog')).textContent).toContain('Reviews a change for correctness.')
  })

  it('keeps three shortcuts on the card and opens the complete expert list from the card', async () => {
    const experts = [0, 1, 2, 3].map(index => expert({
      slug: `collection-expert-${index}`,
      agentId: `agent.collection-expert-${index}`,
      name: `Collection expert ${index}`,
      nameEn: `Collection expert ${index}`,
      description: `Helps with task ${index}.`,
      descriptionEn: `Helps with task ${index}.`,
    }))
    const curated = collection({
      name: '电商运营',
      nameEn: 'E-commerce',
      description: '店铺与直播',
      descriptionEn: 'Storefronts and live selling',
      experts: experts.map((row, index) => ({
        expertSlug: row.slug,
        expertAgentId: row.agentId,
        label: `Curated expert ${index}`,
        labelEn: `Curated expert ${index}`,
      })),
    })
    const view = render(
      <ExpertsCatalogPage
        actions={actions({ experts, collections: [curated] })}
        locale="zh-CN"
        t={t}
      />,
    )
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })
    const card = view.container.querySelector('[data-collection-card="collection-ecommerce"]') as HTMLElement

    // The shelf card is a three-entry preview; the dialog is the full list.
    expect(within(card).getAllByRole('listitem')).toHaveLength(3)
    expect(within(card).getByText('Curated expert 2')).toBeTruthy()
    expect(within(card).queryByText('Curated expert 3')).toBeNull()

    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.collections.open' }))
    const dialog = await view.findByRole('dialog')
    expect(dialog.getAttribute('aria-label')).toBe('电商运营')
    expect(within(dialog).getByText('店铺与直播')).toBeTruthy()
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(4)
    expect(within(dialog).getByText('Curated expert 3')).toBeTruthy()
    expect(within(dialog).queryByText('Collection expert 3')).toBeNull()
    expect(within(dialog).queryByText('Helps with task 3.')).toBeNull()

    // A listed expert opens the same detail dialog as a grid or shelf entry.
    const row = dialog.querySelector('[data-collection-expert="collection-expert-3"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'experts.catalog.openExpert' }))
    await waitFor(() => {
      expect(view.getByRole('dialog').getAttribute('aria-label')).toBe('Curated expert 3')
    })
    expect(view.getByRole('dialog').textContent).toContain('Helps with task 3.')
    expect(view.getByRole('dialog').textContent).toContain('工程')
  })

  it('keeps collection labels in the active language when roster records are not localized', async () => {
    const rosterExpert = expert({
      slug: 'marketing-ecommerce-operator',
      agentId: 'agent.expert.marketing-ecommerce-operator',
      name: 'China E-commerce Operations Specialist',
      nameEn: 'China E-commerce Operations Specialist',
      description: 'Full-funnel e-commerce operator for Taobao, Tmall and JD.com.',
      descriptionEn: 'Full-funnel e-commerce operator for Taobao, Tmall and JD.com.',
    })
    const curated = collection({
      name: '电商运营',
      nameEn: 'E-commerce Operations',
      description: '精选电商运营专家',
      descriptionEn: 'Curated e-commerce operators',
      experts: [{
        expertSlug: rosterExpert.slug,
        expertAgentId: rosterExpert.agentId,
        label: '电商运营专家',
        labelEn: 'E-commerce Operations Specialist',
      }],
    })
    const view = render(
      <ExpertsCatalogPage
        actions={actions({ experts: [rosterExpert], collections: [curated] })}
        locale="zh-CN"
        t={t}
      />,
    )
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })
    const card = view.container.querySelector('[data-collection-card="collection-ecommerce"]') as HTMLElement

    // The shortcut already uses the curated Chinese label; its detail title must
    // use that same label instead of the untranslated roster name.
    fireEvent.click(within(card).getByRole('button', { name: '电商运营专家' }))
    expect((await view.findByRole('dialog')).getAttribute('aria-label')).toBe('电商运营专家')
    fireEvent.click(view.getAllByRole('button', { name: 'dialog.close' })[0]!)

    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.collections.open' }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).getByText('电商运营专家')).toBeTruthy()
    expect(within(dialog).queryByText(rosterExpert.name)).toBeNull()
    expect(within(dialog).queryByText(rosterExpert.description)).toBeNull()

    const row = dialog.querySelector('[data-collection-expert="marketing-ecommerce-operator"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'experts.catalog.openExpert' }))
    await waitFor(() => {
      expect(view.getByRole('dialog').getAttribute('aria-label')).toBe('电商运营专家')
    })
  })

  it('resolves raw agent-id collection labels through the loaded roster', async () => {
    const hi = expert({
      slug: 'hi-0d2cf95e74634a62',
      agentId: 'agent.expert.hi-0d2cf95e74634a62',
      name: '专家测hi是',
      nameEn: '专家测hi是',
      description: '专家描述',
      descriptionEn: '专家描述',
    })
    // A custom expert whose manifest has no slug: only the managed-agent id
    // connects the collection row to its roster record.
    const local = expert({
      slug: '',
      agentId: 'agent.expert.expert-4abd800f45f64609',
      name: '本地专家',
      nameEn: '本地专家',
      description: '本地描述',
      descriptionEn: '本地描述',
    })
    const curated = collection({
      name: '精选测试',
      nameEn: 'Featured test',
      experts: [
        {
          expertSlug: hi.slug,
          expertAgentId: hi.agentId,
          label: hi.agentId,
          labelEn: hi.agentId,
        },
        {
          expertSlug: '',
          expertAgentId: local.agentId,
          label: local.agentId,
          labelEn: local.agentId,
        },
      ],
    })
    const onSummonExpert = vi.fn()
    const view = render(
      <ExpertsCatalogPage
        actions={actions({ experts: [hi, local], collections: [curated] })}
        locale="zh-CN"
        t={t}
        onSummonExpert={onSummonExpert}
      />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-collection-card="collection-ecommerce"]')).not.toBeNull()
    })
    const card = view.container.querySelector('[data-collection-card="collection-ecommerce"]') as HTMLElement
    expect(within(card).getByText('专家测hi是')).toBeTruthy()
    expect(within(card).getByText('本地专家')).toBeTruthy()
    expect(card.textContent).not.toContain('agent.expert.')

    // A shelf shortcut opens the expert under the resolved roster name.
    fireEvent.click(within(card).getByRole('button', { name: '专家测hi是' }))
    expect((await view.findByRole('dialog')).getAttribute('aria-label')).toBe('专家测hi是')
    fireEvent.click(view.getAllByRole('button', { name: 'dialog.close' })[0]!)

    // The complete collection dialog resolves both names and keeps the
    // agent-id-only member actionable.
    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.collections.open' }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).getByText('专家测hi是')).toBeTruthy()
    expect(within(dialog).getByText('本地专家')).toBeTruthy()
    expect(dialog.textContent).not.toContain('agent.expert.')
    const row = dialog.querySelector(`[data-collection-expert="${local.agentId}"]`) as HTMLElement
    expect(row).not.toBeNull()
    const open = within(row).getByRole('button', { name: 'experts.catalog.openExpert' }) as HTMLButtonElement
    expect(open.disabled).toBe(false)
    fireEvent.click(open)
    await waitFor(() => {
      expect(view.getByRole('dialog').getAttribute('aria-label')).toBe('本地专家')
    })
    fireEvent.click(view.getAllByRole('button', { name: 'dialog.close' })[0]!)

    // Summoning recovers the missing slug from the agent id as well.
    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.collections.open' }))
    const nextDialog = await view.findByRole('dialog')
    const summonRow = nextDialog.querySelector(`[data-collection-expert="${local.agentId}"]`) as HTMLElement
    fireEvent.click(within(summonRow).getByRole('button', { name: 'experts.catalog.summonExpert' }))
    expect(onSummonExpert).toHaveBeenCalledWith(expect.objectContaining({
      slug: 'expert-4abd800f45f64609',
      agentId: local.agentId,
      name: '本地专家',
    }))
  })

  it('summons a listed expert directly from the collection dialog', async () => {
    const onSummonExpert = vi.fn()
    const listed = collection({
      experts: ['First expert', 'Second expert'].map((label, index) => ({
        expertSlug: index === 0 ? 'first-expert' : 'second-expert',
        expertAgentId: `agent.${index === 0 ? 'first' : 'second'}-expert`,
        label,
        labelEn: label,
      })),
    })
    const view = render(
      <ExpertsCatalogPage
        actions={actions({
          experts: [
            expert({ slug: 'first-expert', name: 'First expert', nameEn: 'First expert' }),
            expert({ slug: 'second-expert', name: 'Second expert', nameEn: 'Second expert' }),
          ],
          collections: [listed],
        })}
        locale="zh-CN"
        t={t}
        onSummonExpert={onSummonExpert}
      />,
    )
    await waitFor(() => { expect(view.container.querySelector('[data-expert-card]')).not.toBeNull() })
    const card = view.container.querySelector('[data-collection-card="collection-ecommerce"]') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.collections.open' }))
    const dialog = await view.findByRole('dialog')
    const row = dialog.querySelector('[data-collection-expert="second-expert"]') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'experts.catalog.summonExpert' }))

    expect(onSummonExpert).toHaveBeenCalledWith(expect.objectContaining({ slug: 'second-expert' }))
    expect(view.queryByRole('dialog')).toBeNull()
  })

  it('summons a curated entry from its list label when the roster has not resolved it', async () => {
    const onSummonExpert = vi.fn()
    const view = render(
      <ExpertsCatalogPage
        actions={actions({ experts: [], collections: [collection()] })}
        locale="zh-CN"
        t={t}
        onSummonExpert={onSummonExpert}
      />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-collection-card="collection-ecommerce"]')).not.toBeNull()
    })
    const card = view.container.querySelector('[data-collection-card="collection-ecommerce"]') as HTMLElement
    fireEvent.click(within(card).getByRole('button', { name: 'experts.catalog.collections.open' }))
    const dialog = await view.findByRole('dialog')
    const row = dialog.querySelector('[data-collection-expert="engineering-code-reviewer"]') as HTMLElement
    expect(within(row).getByText('Code reviewer')).toBeTruthy()
    expect(
      (within(row).getByRole('button', { name: 'experts.catalog.openExpert' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    fireEvent.click(within(row).getByRole('button', { name: 'experts.catalog.summonExpert' }))

    expect(onSummonExpert).toHaveBeenCalledWith(expect.objectContaining({
      slug: 'engineering-code-reviewer',
      name: 'Code reviewer',
    }))
  })

  it('spells the whole collection name on its cover instead of one character', async () => {
    const view = await renderShelf()
    const shelf = view.getByRole('group', { name: SHELF })
    // Every cover states its collection's own name, so the artwork says what
    // the card is about; a name too wide for the card truncates in CSS.
    const covers = [...shelf.querySelectorAll('[data-cover] > span:first-child')]
    expect(covers.length).toBe(8)
    for (const cover of covers) {
      expect(cover.textContent).toBeTruthy()
      expect((cover.textContent ?? '').length).toBeGreaterThan(1)
    }
    expect(covers[0]!.textContent).toBe('场景 0')
  })

  it('announces the overflow once, and pages one screen of cards per arrow click', async () => {
    const view = await renderShelf()
    const shelf = view.getByRole('group', { name: SHELF })
    // jsdom reports no overflow, so no arrow renders yet.
    expect(view.queryByLabelText(RIGHT)).toBeNull()
    const { scrollBy, restore } = stubShelf(shelf, { scrollWidth: 400, clientWidth: 200 })
    fireEvent.scroll(shelf)
    // Same-edges scroll takes the memoized-state path.
    fireEvent.scroll(shelf)
    expect(view.queryByLabelText(LEFT)).toBeNull()

    // clientWidth 200 with a 112px pitch shows one card: the page is one card.
    fireEvent.click(view.getByLabelText(RIGHT))
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 112, behavior: 'smooth' })
    fireEvent.scroll(shelf)
    // Still 76px of cards to reveal (the end is one gap short of 400), so the
    // right arrow stays offered while the left one leads back.
    expect(view.getByLabelText(RIGHT)).toBeTruthy()
    expect(view.getByLabelText(LEFT)).toBeTruthy()
    fireEvent.click(view.getByLabelText(RIGHT))
    fireEvent.scroll(shelf)
    // The far edge keeps only the arrow that leads back.
    expect(view.queryByLabelText(RIGHT)).toBeNull()
    fireEvent.click(view.getByLabelText(LEFT))
    expect(scrollBy).toHaveBeenLastCalledWith({ left: -112, behavior: 'smooth' })
    fireEvent.scroll(shelf)
    // 88px back in, both directions are still open.
    expect(view.getByLabelText(RIGHT)).toBeTruthy()
    fireEvent.click(view.getByLabelText(LEFT))
    fireEvent.scroll(shelf)
    // Back at the start: nothing leads further back.
    expect(view.queryByLabelText(LEFT)).toBeNull()
    restore()
  })

  it('pages by every card the screen shows at a wide window', async () => {
    const view = await renderShelf()
    const shelf = view.getByRole('group', { name: SHELF })
    // Six 112px cards fit 672 + the 12px gap of a seventh: (680 + 12) / 112.
    const { scrollBy, restore } = stubShelf(shelf, { scrollWidth: 1200, clientWidth: 680 })
    fireEvent.scroll(shelf)
    fireEvent.click(view.getByLabelText(RIGHT))
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 6 * 112, behavior: 'smooth' })
    restore()
  })

  it('shows both arrows mid-scroll and re-measures when the shelf itself resizes', async () => {
    const view = await renderShelf()
    const shelf = view.getByRole('group', { name: SHELF })
    const { setScrollLeft, restore } = stubShelf(shelf, { scrollWidth: 400, clientWidth: 200 })
    setScrollLeft(100)
    // The component observes the shelf element, not the window: a panel resize
    // reaches it through the ResizeObserver callback.
    await waitFor(() => { expect(observers.at(-1)?.observed).toContain(shelf) })
    act(() => { observers.at(-1)!.callback([], undefined as never) })
    expect(view.getByLabelText(LEFT)).toBeTruthy()
    expect(view.getByLabelText(RIGHT)).toBeTruthy()
    // A size change that makes the row fit again withdraws both arrows.
    stubShelf(shelf, { scrollWidth: 200, clientWidth: 200 })
    act(() => { observers.at(-1)!.callback([], undefined as never) })
    await waitFor(() => {
      expect(view.queryByLabelText(LEFT)).toBeNull()
      expect(view.queryByLabelText(RIGHT)).toBeNull()
    })
    restore()
  })

  it('mounts both edge bands always, and keeps them inert until nothing is left that way', async () => {
    const view = await renderShelf()
    const bands = view.container.querySelectorAll('[data-experts-collections] [data-edge]')
    // Both bands are mounted before any geometry is known, so the shelf can
    // fade either end in without inserting an element under the pointer.
    expect(bands.length).toBe(2)
    expect([...bands].map(band => band.getAttribute('aria-hidden'))).toEqual(['true', 'true'])
    const shelf = view.getByRole('group', { name: SHELF })
    const { restore } = stubShelf(shelf, { scrollWidth: 400, clientWidth: 200 })
    fireEvent.scroll(shelf)
    // The start of the row offers nothing back, so only the right band is live.
    expect([...bands].map(band => band.getAttribute('aria-hidden'))).toEqual(['true', null])
    restore()
  })

  it('pages instantly under a reduced-motion preference', async () => {    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true }) as MediaQueryList))
    const view = await renderShelf()
    const shelf = view.getByRole('group', { name: SHELF })
    const { scrollBy, restore } = stubShelf(shelf, { scrollWidth: 400, clientWidth: 200 })
    fireEvent.scroll(shelf)
    fireEvent.click(view.getByLabelText(RIGHT))
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 112, behavior: 'auto' })
    restore()
  })

  it('keeps the shelf usable when ResizeObserver is unavailable', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const view = await renderShelf()
    const shelf = view.getByRole('group', { name: SHELF })
    const { restore } = stubShelf(shelf, { scrollWidth: 400, clientWidth: 200 })
    fireEvent.scroll(shelf)
    expect(view.getByLabelText(RIGHT)).toBeTruthy()
    restore()
  })

  it('pans on a trackpad swipe, clamped to one card, and leaves a vertical wheel to the page', async () => {
    const view = await renderShelf()
    const shelf = view.getByRole('group', { name: SHELF })
    const { scrollBy, restore } = stubShelf(shelf, { scrollWidth: 400, clientWidth: 200 })

    // A two-finger trackpad swipe: mostly horizontal, consumed so the page
    // behind it does not scroll at the same time.
    expect(fireEvent.wheel(shelf, { deltaX: 40, deltaY: 2 })).toBe(false)
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 40, behavior: 'auto' })
    // A fast flick stops at the card it started on rather than jumping the row.
    expect(fireEvent.wheel(shelf, { deltaX: -500, deltaY: -4 })).toBe(false)
    expect(scrollBy).toHaveBeenLastCalledWith({ left: -100, behavior: 'auto' })
    // A horizontal-only device axis, and Firefox notch lines normalized to
    // pixels.
    expect(fireEvent.wheel(shelf, { deltaX: 2, deltaY: 0, deltaMode: WheelEvent.DOM_DELTA_LINE })).toBe(false)
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 32, behavior: 'auto' })
    // A mostly vertical swipe keeps the page's own scroll.
    expect(fireEvent.wheel(shelf, { deltaX: 6, deltaY: 40 })).toBe(true)
    // A plain mouse-wheel notch, which the browser turns into the row's native
    // horizontal scroll: the shelf does not double-apply it.
    expect(fireEvent.wheel(shelf, { deltaX: 0, deltaY: 100 })).toBe(true)
    expect(scrollBy).toHaveBeenCalledTimes(3)
    restore()
  })
})
