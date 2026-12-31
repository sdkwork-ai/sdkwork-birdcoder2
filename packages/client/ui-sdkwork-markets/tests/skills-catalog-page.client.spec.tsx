// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import {
  type PageInfo,
  type SkillArtifactRecord,
  type SkillArtifactsPageData,
  type SkillCategoryRecord,
  type SkillCategoriesPageData,
  type SkillInstallationRecord,
  type SkillInstallationsPageData,
  type SkillRecord,
  type SkillsPageData,
} from '@sdkwork/skills-app-sdk'
import {
  SkillsCatalogPage,
  type SkillsCatalogActions,
  type SkillsCatalogPageProps,
} from '../src/client/SkillsCatalogPage.tsx'

// The Host installer routes are mocked: the page only speaks their JSON
// contract, and these cases assert which call each gesture makes. The two
// address-picking helpers keep the real routing, so a test sees which route the
// page chose rather than only that it called something.
const installer = vi.hoisted(() => {
  const setEnabled = vi.fn()
  const setEnabledById = vi.fn()
  const uninstall = vi.fn(async () => ({ removed: true }))
  const uninstallDirectory = vi.fn(async () => ({ removed: true }))
  return { setEnabled, setEnabledById, uninstall, uninstallDirectory }
})

vi.mock('../src/client/skillsInstaller.ts', () => ({
  SkillInstallerError: class SkillInstallerError extends Error {
    constructor(readonly code: string, message: string) {
      super(message)
      this.name = 'SkillInstallerError'
    }
  },
  listInstalledSkills: vi.fn(async () => []),
  installSkill: vi.fn(),
  uninstallSkill: installer.uninstall,
  setSkillEnabled: installer.setEnabled,
  setSkillEnabledById: installer.setEnabledById,
  setInstalledSkillEnabled: vi.fn(async (
    entry: { packageKey: string; id: string },
    enabled: boolean,
  ) => entry.packageKey === ''
    ? installer.setEnabledById(entry.id, enabled)
    : installer.setEnabled(entry.packageKey, enabled)),
  uninstallInstalledSkill: vi.fn(async (entry: { packageKey: string; id: string }) => entry.packageKey === ''
    ? installer.uninstallDirectory(entry.id)
    : installer.uninstall(entry.packageKey)),
  fetchSkillDetail: vi.fn(),
  importSkillPackage: vi.fn(),
  listFavorites: vi.fn(async () => []),
  setFavorite: vi.fn(async () => []),
  fetchCategoryCounts: vi.fn(async () => ({})),
  uninstallSkillDirectory: installer.uninstallDirectory,
  fetchSkillFile: vi.fn(async (target: { packageKey?: string; id?: string }, path?: string) => ({
    path: path ?? 'SKILL.md',
    text: '---\nname: demo\ndescription: d\n---\n# Demo body\n',
    truncated: false,
  })),
}))

import {
  fetchCategoryCounts,
  fetchSkillDetail,
  installSkill as installLocalSkill,
  importSkillPackage,
  listInstalledSkills,
  listFavorites,
  setFavorite,
  setSkillEnabled,
  uninstallSkill,
  uninstallSkillDirectory,
  fetchSkillFile,
} from '../src/client/skillsInstaller.ts'

const listInstalled = vi.mocked(listInstalledSkills)
const installLocal = vi.mocked(installLocalSkill)
const importSkillPackageMock = vi.mocked(importSkillPackage)
const fetchDetail = vi.mocked(fetchSkillDetail)
const uninstallLocal = vi.mocked(uninstallSkill)
const setEnabled = vi.mocked(setSkillEnabled)
const listFavoritesMock = vi.mocked(listFavorites)
const setFavoriteMock = vi.mocked(setFavorite)
const categoryCounts = vi.mocked(fetchCategoryCounts)
const uninstallDirectory = vi.mocked(uninstallSkillDirectory)
const readSkillFile = vi.mocked(fetchSkillFile)

const t: SkillsCatalogPageProps['t'] = (key, params) =>
  key === 'skills.catalog.versionValue' ? `v${String(params?.version ?? '')}` : key

// The catalog follows `hasMore` until it turns false, so every response must
// report its own page; a fixed `page: 1, hasMore: true` never terminates.
function pageInfo(page = 1, totalPages = 1): PageInfo {
  return { mode: 'offset', page, pageSize: 48, totalPages, hasMore: page < totalPages }
}

function skillsPage(items: SkillRecord[], totalPages = 1, page = 1): SkillsPageData {
  return { items, pageInfo: pageInfo(page, totalPages) }
}

function categoriesPage(items: SkillCategoryRecord[]): SkillCategoriesPageData {
  return { items, pageInfo: pageInfo() }
}

function installationsPage(items: SkillInstallationRecord[]): SkillInstallationsPageData {
  return { items, pageInfo: pageInfo() }
}

function artifactsPage(items: SkillArtifactRecord[], totalPages = 1, page = 1): SkillArtifactsPageData {
  return { items, pageInfo: pageInfo(page, totalPages) }
}

/**
 * A page the server filled to the requested size, which is what keeps the
 * catalog paging. A partial page ends the list by design: the short page is
 * the fact the server cannot get wrong.
 * @returns one full catalog page.
 */
function fullPage(): SkillRecord[] {
  return Array.from({ length: 48 }, (_, index) => skill({
    id: `skill-${index}`,
    name: `Skill ${index}`,
    packageId: `package-${index}`,
  }))
}

function skill(overrides: Partial<SkillRecord> = {}): SkillRecord {
  return {
    id: 'skill-alpha',
    uuid: 'uuid-alpha',
    tenantId: 'tenant',
    organizationId: 'org',
    skillKey: 'skill.alpha',
    packageKey: 'alpha',
    packageId: 'package-alpha',
    name: 'Alpha',
    summary: 'Alpha summary',
    description: 'Alpha description',
    marketStatus: 'published',
    visibility: 'public',
    reviewStatus: 'approved',
    categories: ['design'],
    enabled: true,
    featured: false,
    installCount: '2',
    tags: ['writing'],
    allowedRoleCodes: [],
    version: '1.0.0',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function category(overrides: Partial<SkillCategoryRecord> = {}): SkillCategoryRecord {
  return {
    id: 'category-design',
    uuid: 'uuid-category-design',
    tenantId: 'tenant',
    organizationId: 'org',
    categoryType: 'skill_market',
    code: 'design',
    name: 'Design',
    sortWeight: 10,
    permissionCode: 'skills.read',
    iconRef: null,
    tags: [],
    attributes: {},
    visible: true,
    status: 1,
    version: '1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function installation(overrides: Partial<SkillInstallationRecord> = {}): SkillInstallationRecord {
  return {
    id: 'installation-alpha',
    uuid: 'uuid-installation-alpha',
    tenantId: 'tenant',
    organizationId: 'org',
    subjectKind: 'user',
    subjectId: 'user',
    skillId: 'skill-alpha',
    packageId: 'package-alpha',
    artifactId: 'artifact-alpha',
    installedByUserId: 'user',
    installStatus: 'installed',
    enabled: true,
    config: {},
    version: '1.0.0',
    installedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function artifact(overrides: Partial<SkillArtifactRecord> = {}): SkillArtifactRecord {
  return {
    id: 'artifact-alpha',
    uuid: 'uuid-artifact-alpha',
    tenantId: 'tenant',
    packageId: 'package-alpha',
    versionLabel: '1.0.0',
    source: { kind: 'git', repositoryUrl: 'https://fixture.example/skills.git', repositoryPath: '.' },
    invocationKind: 'local-workflow',
    entrypoint: 'SKILL.md',
    inputSchema: {},
    outputSchema: {},
    configSchema: {},
    defaultConfig: {},
    status: 'published',
    capabilityKeys: [],
    publishedAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function catalogClient() {
  const marketplace = vi.fn<SkillsCatalogActions['listMarketplace']>()
    .mockResolvedValue(skillsPage([skill()]))
  const categories = vi.fn<SkillsCatalogActions['listCategories']>()
    .mockResolvedValue(categoriesPage([category()]))
  const installations = vi.fn<SkillsCatalogActions['listInstallations']>()
    .mockResolvedValue(installationsPage([]))
  const artifacts = vi.fn<SkillsCatalogActions['listArtifacts']>()
    .mockResolvedValue(artifactsPage([artifact()]))
  const createInstallation = vi.fn<SkillsCatalogActions['createInstallation']>()
    .mockResolvedValue(installation())
  const updateInstallation = vi.fn<NonNullable<SkillsCatalogActions['updateInstallation']>>()
    .mockResolvedValue(installation())
  const listFeaturedShelves = vi.fn<NonNullable<SkillsCatalogActions['listFeaturedShelves']>>()
    .mockResolvedValue({ items: [] })
  const actions: SkillsCatalogActions = {
    listMarketplace: marketplace,
    listCategories: categories,
    listInstallations: installations,
    listArtifacts: artifacts,
    createInstallation,
    updateInstallation,
    listFeaturedShelves,
  }
  return { actions, marketplace, categories, installations, artifacts, createInstallation, updateInstallation, listFeaturedShelves }
}

function catalogProps(
  mocks: ReturnType<typeof catalogClient>,
  overrides: Partial<SkillsCatalogPageProps> = {},
): SkillsCatalogPageProps {
  return {
    actions: mocks.actions,
    locale: 'en',
    t,
    onInstalledCountChange: vi.fn(),
    onAdded: vi.fn(),
    onAddFailed: vi.fn(),
    ...overrides,
  }
}

function recommended(view: ReturnType<typeof render>) {
  const section = view.getByRole('heading', { name: 'skills.catalog.recommended' }).closest('section')
  if (section === null) throw new Error('Recommended section is missing')
  return within(section)
}

/**
 * The recommendation grid itself. The paging footer sits inside the same
 * section, so its fallback control reads outside this view.
 * @param view - the rendered catalog.
 * @returns the grid's scoped queries.
 */
function grid(view: ReturnType<typeof render>) {
  const node = view.container.querySelector('[data-skills-grid]')
  if (node === null) throw new Error('Recommendation grid is missing')
  return within(node as HTMLElement)
}

async function waitForCards(view: ReturnType<typeof render>) {
  await waitFor(() => { expect(view.container.querySelector('[data-skill-card]')).not.toBeNull() })
}

/**
 * Every observer this run constructed. The page arms one per settled page, and
 * `trigger()` plays the browser reporting the sentinel as visible, which is
 * what a scroll does to the catalog.
 */
const observers: Array<{ trigger: () => void }> = []

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  observers.length = 0
})

beforeEach(() => {
  observers.length = 0
  // jsdom ships no IntersectionObserver, and the catalog's auto-paging is the
  // behavior under test here; a stub records each observer so a test can make
  // the sentinel visible on demand.
  const observed = observers
  vi.stubGlobal('IntersectionObserver', class {
    private readonly callback: IntersectionObserverCallback
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback
      observed.push({
        trigger: () => {
          this.callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          )
        },
      })
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] { return [] }
  })
  listInstalled.mockReset()
  listInstalled.mockResolvedValue([])
  installLocal.mockReset()
  importSkillPackageMock.mockReset()
  fetchDetail.mockReset()
  uninstallLocal.mockReset()
  uninstallLocal.mockResolvedValue({ removed: true })
  setEnabled.mockReset()
  listFavoritesMock.mockReset()
  listFavoritesMock.mockResolvedValue([])
  setFavoriteMock.mockReset()
  setFavoriteMock.mockImplementation(async (favorite, on) => (on ? [favorite] : []))
  categoryCounts.mockReset()
  categoryCounts.mockResolvedValue({})
  readSkillFile.mockReset()
  readSkillFile.mockResolvedValue({
    path: 'SKILL.md',
    text: '---\nname: demo\ndescription: d\n---\n# Demo body\n',
    truncated: false,
  })
})

/** One local installation as the Host ledger reports it. */
function installedSkill(overrides: Partial<import('@deepseek-ai/dsh-sdkwork-skillhub/shared').SkillhubInstalledSkill> = {}) {
  return {
    id: 'demo--example',
    namespace: 'demo',
    slug: 'example',
    packageKey: 'skillhub.demo/example',
    version: '1.0.0',
    enabled: true,
    directory: '/tmp/skills/demo--example',
    files: 2,
    bytes: 12,
    installedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

/** A mirrored catalog record: it carries its upstream install coordinate as a tag. */
function mirroredSkill(overrides: Partial<SkillRecord> = {}) {
  return skill({
    id: 'skill-demo',
    name: 'Demo',
    packageId: 'package-demo',
    tags: ['office', 'skillhub:demo/example'],
    ...overrides,
  })
}

describe('SkillsCatalogPage', () => {
  it('reads the first page only and hides inactive categories', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(
      skillsPage([skill(), skill({ id: 'skill-beta', name: 'Beta', packageId: 'package-beta' })], 2, 1),
    )
    mocks.categories.mockResolvedValue(categoriesPage([
      category(),
      category({ id: 'hidden', code: 'hidden', name: 'Hidden', visible: false }),
      category({ id: 'disabled', code: 'disabled', name: 'Disabled', status: 0 }),
      category({ id: 'collection', code: 'collection', name: 'Collection', categoryType: 'skills_collection' }),
    ]))

    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    // Paging follows the scroll, not the initial read: one page lands on screen
    // and the sentinel row is what asks for the next one.
    expect(mocks.marketplace).toHaveBeenCalledTimes(1)
    expect(mocks.marketplace).toHaveBeenCalledWith({ page: 1, pageSize: 48 }, expect.anything())
    expect(view.queryByRole('button', { name: 'Hidden' })).toBeNull()
    expect(view.queryByRole('button', { name: 'Disabled' })).toBeNull()
    expect(view.queryByRole('button', { name: 'Collection' })).toBeNull()
    expect(recommended(view).getByRole('button', { name: 'Beta' })).toBeTruthy()
    expect(view.queryByRole('button', { name: 'Gamma' })).toBeNull()
  })

  it('appends the next page when the catalog reports more', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockImplementation(async params => params?.page === 1
      ? skillsPage(fullPage(), 2, 1)
      : skillsPage([skill({ id: 'skill-gamma', name: 'Gamma', packageId: 'package-gamma' })], 2, 2))
    mocks.categories.mockResolvedValue(categoriesPage([
      category(),
      category({ id: 'hidden', code: 'hidden', name: 'Hidden', visible: false }),
    ]))

    // The manual control is the browser without IntersectionObserver: it reads
    // the same page the scroll sentinel would have asked for.
    const observer = globalThis.IntersectionObserver
    vi.stubGlobal('IntersectionObserver', undefined)
    try {
      const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
      await waitForCards(view)
      expect(grid(view).queryByRole('button', { name: 'Gamma' })).toBeNull()

      const more = view.getByRole('button', { name: 'skills.catalog.loadMore' })
      expect(more.closest('[data-skills-sentinel]')).not.toBeNull()
      fireEvent.click(more)
      await waitFor(() => {
        expect(mocks.marketplace).toHaveBeenCalledWith({ page: 2, pageSize: 48 }, expect.anything())
      })
      await waitFor(() => {
        expect(grid(view).getByRole('button', { name: 'Gamma' })).toBeTruthy()
      })
      // Both cards keep their place: the appended page extends the grid.
      expect(grid(view).getByRole('button', { name: 'Skill 0' })).toBeTruthy()
      expect(grid(view).getByRole('button', { name: 'Gamma' })).toBeTruthy()
    } finally {
      vi.stubGlobal('IntersectionObserver', observer)
    }
  })

  it('stops paging on a short page even when the server reports more', async () => {
    const mocks = catalogClient()
    // The reported regression: `hasMore` stays true past the end of the catalog.
    mocks.marketplace.mockResolvedValue({
      items: [skill()],
      pageInfo: { mode: 'offset' as const, pageSize: 48, hasMore: true },
    })
    mocks.categories.mockResolvedValue(categoriesPage([category()]))

    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    expect(view.queryByRole('button', { name: 'skills.catalog.loadMore' })).toBeNull()
    expect(view.queryByText('skills.catalog.loadMoreHint')).toBeNull()
    expect(mocks.marketplace).toHaveBeenCalledTimes(1)
    expect(mocks.categories).toHaveBeenCalledWith({ page: 1, pageSize: 200, categoryType: 'skill_market' }, expect.anything())
  })

  it('pages from the scroll sentinel without an explicit control', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockImplementation(async params => params?.page === 1
      ? skillsPage(fullPage(), 2, 1)
      : skillsPage([skill({ id: 'skill-gamma', name: 'Gamma', packageId: 'package-gamma' })], 2, 2))
    mocks.categories.mockResolvedValue(categoriesPage([category()]))

    // The sentinel row is present but idle: nothing asked for page 2 yet.
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)
    expect(view.queryByRole('button', { name: 'skills.catalog.loadMore' })).toBeNull()
    expect(view.getByText('skills.catalog.loadMoreHint').closest('[data-skills-sentinel]')).not.toBeNull()
    expect(mocks.marketplace).toHaveBeenCalledTimes(1)

    // Every observed intersection asks for the next page; the guard keeps the
    // repeats of one sighting down to a single request.
    for (const observer of observers) observer.trigger()
    await waitFor(() => {
      expect(mocks.marketplace).toHaveBeenCalledWith({ page: 2, pageSize: 48 }, expect.anything())
    })
    await waitFor(() => {
      expect(grid(view).getByRole('button', { name: 'Gamma' })).toBeTruthy()
    })
    expect(mocks.marketplace).toHaveBeenCalledTimes(2)
  })

  it('sends debounced search and category filters to the server', async () => {
    const mocks = catalogClient()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { searchQuery: '' })} />)
    await waitForCards(view)
    mocks.marketplace.mockClear()

    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { searchQuery: '  docs  ' })} />)
    await waitFor(() => {
      expect(mocks.marketplace).toHaveBeenCalledWith({ page: 1, pageSize: 48, q: 'docs' }, expect.anything())
    })

    fireEvent.click(view.getByRole('button', { name: 'Design' }))
    await waitFor(() => {
      expect(mocks.marketplace).toHaveBeenCalledWith(
        { page: 1, pageSize: 48, q: 'docs', categoryCode: 'design' },
        expect.anything(),
      )
    })
  })

  it('shows only the results while a query is active', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(
      skillsPage([skill({ id: 'alpha', name: 'Alpha', featured: true })]),
    )
    listInstalled.mockResolvedValue([
      installedSkill({ id: 'local--picked', slug: 'picked', packageKey: '', version: '' }),
    ])
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { searchQuery: '' })} />)
    await waitForCards(view)
    // Browsing draws the curated shelf; a machine-only install is not duplicated
    // on the catalog home (it belongs to the installed page).
    expect(view.getByRole('heading', { name: 'skills.catalog.featured' })).toBeTruthy()
    expect(view.container.querySelector('[data-local-skill]')).toBeNull()

    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { searchQuery: 'alp' })} />)
    await waitFor(() => {
      expect(view.queryByRole('heading', { name: 'skills.catalog.featured' })).toBeNull()
    })
    // A query answers "where is this skill", so only the results stay: the
    // curated shelf would repeat them.
    expect(view.container.querySelector('[data-local-skill]')).toBeNull()
    expect(recommended(view).getByRole('button', { name: 'Alpha' })).toBeTruthy()

    // Clearing the query brings the browsing aids back.
    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { searchQuery: '' })} />)
    await waitFor(() => {
      expect(view.getByRole('heading', { name: 'skills.catalog.featured' })).toBeTruthy()
    })
    expect(view.container.querySelector('[data-local-skill]')).toBeNull()
  })

  it('sorts by installs and newest with keyboard navigation', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([
      skill({ id: 'alpha', name: 'Alpha', installCount: '2', updatedAt: '2026-01-01T00:00:00Z' }),
      skill({ id: 'beta', name: 'Beta', packageId: 'package-beta', installCount: '10', updatedAt: '2026-03-01T00:00:00Z' }),
      skill({ id: 'gamma', name: 'Gamma', packageId: 'package-gamma', installCount: '5', updatedAt: '2026-02-01T00:00:00Z' }),
    ]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    const cards = () => Array.from(view.container.querySelectorAll(
      '[aria-labelledby="skills-recommended-title"] [data-skill-card]',
    ))
    expect(cards().map(card => card.getAttribute('data-skill-card'))).toEqual(['alpha', 'beta', 'gamma'])

    const comprehensive = view.getByRole('tab', { name: 'skills.catalog.sort.comprehensive' })
    comprehensive.focus()
    fireEvent.keyDown(comprehensive, { key: 'ArrowRight' })
    const installs = view.getByRole('tab', { name: 'skills.catalog.sort.installs' })
    expect(installs.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(installs)
    expect(cards().map(card => card.getAttribute('data-skill-card'))).toEqual(['beta', 'gamma', 'alpha'])

    fireEvent.keyDown(installs, { key: 'End' })
    const newest = view.getByRole('tab', { name: 'skills.catalog.sort.latest' })
    expect(newest.getAttribute('aria-selected')).toBe('true')
    expect(cards().map(card => card.getAttribute('data-skill-card'))).toEqual(['beta', 'gamma', 'alpha'])
  })

  it('joins installations by package id and reports the installed count to the header', async () => {
    const mocks = catalogClient()
    const onInstalledCountChange = vi.fn()
    mocks.marketplace.mockResolvedValue(skillsPage([
      skill(),
      skill({ id: 'skill-beta', name: 'Beta', packageId: 'package-beta' }),
    ]))
    mocks.installations.mockResolvedValue(installationsPage([
      installation({ id: 'installation-alpha-1', skillId: 'another-skill', packageId: 'package-alpha' }),
      installation({ id: 'installation-alpha-2', skillId: 'duplicate-skill', packageId: 'package-alpha' }),
    ]))
    const view = render(
      <SkillsCatalogPage {...catalogProps(mocks, { onInstalledCountChange })} />,
    )
    await waitForCards(view)

    // Both Alpha installation records name the one catalog skill, so the count
    // the header chip shows is one, not two.
    expect(onInstalledCountChange).toHaveBeenLastCalledWith(1)
    expect(recommended(view).getAllByRole('button', { name: 'Alpha' })).toHaveLength(1)
    // The header count is a statement: an installed record and an uninstalled
    // one both stay in the catalog, because the uninstalled one is what a
    // person installs from.
    expect(recommended(view).getByRole('button', { name: 'Beta' })).toBeTruthy()
    expect(recommended(view).getByText('skills.catalog.installed')).toBeTruthy()
    // A cloud-library row cannot be tried or removed from its card: the card
    // states the state and the detail sheet owns the rest.
    expect(recommended(view).queryByRole('button', { name: 'skills.catalog.uninstallAria' })).toBeNull()
    expect(recommended(view).queryByRole('button', { name: 'skills.catalog.tryAria' })).toBeNull()
  })

  it('clears the search from the empty state', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([]))
    const onClearSearch = vi.fn()
    const view = render(
      <SkillsCatalogPage
        {...catalogProps(mocks, {
          onClearSearch,
          searchQuery: 'missing',
        })}
      />,
    )

    await waitFor(() => {
      expect(view.getByRole('heading', { name: 'skills.catalog.emptyTitle' })).toBeTruthy()
    })
    fireEvent.click(view.getByRole('button', { name: 'skills.catalog.clearFilters' }))
    expect(onClearSearch).toHaveBeenCalledTimes(1)
  })


  it('renders a curated collection and adds only the members it owns', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([
      skill({
        id: '9300000000001',
        packageId: '9200000000001',
        packageKey: 'agents-storyboard',
        name: '叙事短片导演分镜',
        featured: false,
      }),
    ]))
    mocks.listFeaturedShelves.mockResolvedValue({
      items: [
        {
          id: '1',
          uuid: 'featured.skills.video-starter',
          shelfCode: 'video-starter',
          scope: 'skill',
          kind: 'collection',
          title: '短视频创作三件套',
          description: '从分镜到成片：三个高频视频技能一次装齐。',
          titleLocales: {},
          descriptionLocales: {},
          sortOrder: 10,
          items: [
            { itemKey: 'agents-storyboard', sortOrder: 10, installWithCollection: true },
            {
              itemKey: 'agents-image-to-film',
              sortOrder: 20,
              installWithCollection: true,
              displayName: '一图成片导演',
              displayDescription: '基于参考图片生成电影短片。',
            },
          ],
        },
      ],
    })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    // A collection contributes its resolved members to the featured row, and
    // each card carries the shelf it came from.
    const featuredSection = view.getByRole('heading', { name: 'skills.catalog.featured' }).closest('section')!
    const cards = featuredSection.querySelectorAll('[data-skill-featured]')
    expect(cards).toHaveLength(1)
    expect(cards[0].textContent).toContain('skills.catalog.collectionBadge')

    mocks.createInstallation.mockClear()
    fireEvent.click(within(featuredSection).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => {
      expect(mocks.createInstallation).toHaveBeenCalledTimes(1)
    })
  })

  it('draws one featured batch and advances it on request', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage(
      Array.from({ length: 7 }, (_, index) => skill({
        id: `featured-${index}`,
        name: `Featured ${index}`,
        packageId: `package-${index}`,
        featured: true,
      })),
    ))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    const featuredSection = view.getByRole('heading', { name: 'skills.catalog.featured' }).closest('section')!
    expect(featuredSection.querySelectorAll('[data-skill-featured]')).toHaveLength(5)
    // The recommendation grid still lists every record.
    expect(recommended(view).getAllByRole('button', { name: /^Featured/ })).toHaveLength(7)

    fireEvent.click(view.getByRole('button', { name: 'skills.catalog.refreshFeatured' }))
    const nextBatch = Array.from(featuredSection.querySelectorAll('[data-skill-featured]'))
      .map(card => card.getAttribute('data-skill-card'))
    expect(nextBatch).toHaveLength(5)
    expect(nextBatch[0]).toBe('featured-5')
    expect(nextBatch[4]).toBe('featured-2')
  })

  it('keeps categories and installed state while a filtered reload is pending', async () => {
    const mocks = catalogClient()
    mocks.installations.mockResolvedValue(installationsPage([installation()]))
    let settleReload: ((value: SkillsPageData) => void) | undefined
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)
    fireEvent.click(recommended(view).getByRole('button', { name: 'Alpha' }))
    const dialog = await view.findByRole('dialog')

    mocks.marketplace.mockReturnValue(new Promise((resolve) => { settleReload = resolve }))
    fireEvent.click(view.getByRole('button', { name: 'Design' }))
    await waitFor(() => { expect(mocks.marketplace).toHaveBeenCalledTimes(2) })

    expect(view.getByRole('button', { name: 'Design' })).toBeTruthy()
    const added = within(dialog).getByRole('button', { name: 'skills.catalog.added' })
    expect(added.hasAttribute('disabled')).toBe(true)
    await act(async () => { settleReload?.(skillsPage([skill()])) })
  })

  it('adds the exact published version once and reflects the cloud installation', async () => {
    const mocks = catalogClient()
    mocks.artifacts.mockImplementation(async (_packageId, params) => params?.page === 1
      ? artifactsPage([artifact({ id: 'wrong-version', versionLabel: '0.9.0' })], 2, 1)
      : artifactsPage([artifact()], 2, 2))
    let settleInstallation: ((value: SkillInstallationRecord) => void) | undefined
    mocks.createInstallation.mockReturnValue(new Promise((resolve) => { settleInstallation = resolve }))
    const onAdded = vi.fn()
    const props = catalogProps(mocks, { onAdded })
    const view = render(<SkillsCatalogPage {...props} />)
    await waitForCards(view)

    const add = recommended(view).getByRole('button', { name: 'skills.catalog.addAria' })
    fireEvent.click(add)
    await waitFor(() => { expect(mocks.createInstallation).toHaveBeenCalledTimes(1) })
    expect(mocks.artifacts).toHaveBeenCalledTimes(2)
    expect(mocks.createInstallation).toHaveBeenCalledTimes(1)
    expect(mocks.artifacts).toHaveBeenCalledTimes(2)
    expect(mocks.createInstallation.mock.calls[0]?.slice(0, 2)).toEqual([
      'package-alpha',
      { artifactId: 'artifact-alpha' },
    ])
    expect(mocks.createInstallation.mock.calls[0]?.[2]?.signal).toBeInstanceOf(AbortSignal)
    expect(add.hasAttribute('disabled')).toBe(true)
    fireEvent.click(add)
    expect(mocks.createInstallation).toHaveBeenCalledTimes(1)

    await act(async () => { settleInstallation?.(installation()) })
    await waitFor(() => { expect(onAdded).toHaveBeenCalledWith('Alpha') })
    expect(view.queryByRole('status')).toBeNull()
    expect(recommended(view).getByText('skills.catalog.installed')).toBeTruthy()
    // The card keeps the state statement; removal waits in the detail sheet.
    expect(recommended(view).queryByRole('button', { name: 'skills.catalog.uninstallAria' })).toBeNull()
  })

  it('falls back to the last published artifact when the newest revision is still a draft', async () => {
    // A marketplace serves the last published package while the next release is
    // in review; refusing to install would leave the skill uninstallable even
    // though a reviewed package exists.
    const mocks = catalogClient()
    mocks.artifacts.mockResolvedValue(artifactsPage([
      artifact({ id: 'old', versionLabel: '0.9.0' }),
      artifact({ id: 'draft', versionLabel: '1.0.0', status: 'draft' }),
    ]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => {
      expect(mocks.createInstallation).toHaveBeenCalledWith(
        'package-alpha',
        { artifactId: 'old' },
        expect.anything(),
      )
    })
  })

  it('reports an add failure and re-enables the action', async () => {
    const mocks = catalogClient()
    mocks.createInstallation.mockRejectedValue(new Error('offline'))
    const onAddFailed = vi.fn()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onAddFailed })} />)
    await waitForCards(view)

    const add = recommended(view).getByRole('button', { name: 'skills.catalog.addAria' })
    fireEvent.click(add)
    await waitFor(() => { expect(onAddFailed).toHaveBeenCalledTimes(1) })
    expect(onAddFailed).toHaveBeenCalledWith('offline')
    expect(view.queryByRole('alert')).toBeNull()
    expect(add.hasAttribute('disabled')).toBe(false)
  })

  it('shows a retry state after an initial load failure', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockRejectedValueOnce(new Error('network down')).mockResolvedValue(skillsPage([skill()]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)

    await waitFor(() => { expect(view.getByRole('alert').textContent).toContain('network down') })
    fireEvent.click(view.getByRole('button', { name: 'skills.catalog.retry' }))
    await waitForCards(view)
    expect(mocks.marketplace).toHaveBeenCalledTimes(2)
  })

  it('asks for a sign-in when the catalog is rejected for lack of a credential', async () => {
    const mocks = catalogClient()
    const onAuthRequired = vi.fn()
    mocks.marketplace.mockRejectedValue(new Error(
      'app-api and backend-api requests require Authorization: Bearer <auth_token>',
    ))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onAuthRequired })} />)

    await waitFor(() => { expect(onAuthRequired).toHaveBeenCalledTimes(1) })
    // The credential sentence is answered by the surface's sign-in face, never
    // rendered as the catalog's own failure copy.
    expect(view.queryByText(/require Authorization: Bearer/)).toBeNull()
  })

  it('installs the newest published artifact when the catalog revision is not the artifact label', async () => {
    // The seed publishes the catalog revision as `1` and the package label as
    // `1.0.0`; an exact-string match used to report "missing artifact" for every
    // seeded skill, so nothing was installable.
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill({ version: '1' })]))
    mocks.artifacts.mockResolvedValue(artifactsPage([artifact()]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => {
      expect(mocks.createInstallation).toHaveBeenCalledWith(
        'package-alpha',
        { artifactId: 'artifact-alpha' },
        expect.anything(),
      )
    })
    expect(view.container.querySelector('[data-install-notice]')).toBeNull()
  })

  it('installs the newest published label, not the first listed one', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill({ version: '1' })]))
    mocks.artifacts.mockResolvedValue(artifactsPage([
      artifact({ id: 'artifact-old', versionLabel: '1.0.0' }),
      artifact({ id: 'artifact-new', versionLabel: '1.10.0' }),
    ]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => {
      expect(mocks.createInstallation).toHaveBeenCalledWith(
        'package-alpha',
        { artifactId: 'artifact-new' },
        expect.anything(),
      )
    })
  })

  it('reports a package with no published artifact as not installable', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill({ version: '1' })]))
    mocks.artifacts.mockResolvedValue(artifactsPage([artifact({ status: 'draft' })]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => {
      expect(view.getByRole('alert').textContent).toContain('skills.catalog.missingArtifact')
    })
    expect(mocks.createInstallation).not.toHaveBeenCalled()
    expect(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }).hasAttribute('disabled')).toBe(false)
  })

  it('installs the chosen artifact locally and records the cloud installation with it', async () => {
    const mocks = catalogClient()
    mocks.artifacts.mockResolvedValue(artifactsPage([
      artifact({ id: 'artifact-git', versionLabel: '1.0.0', source: {
        kind: 'git',
        repositoryUrl: 'https://fixture.example/skills.git',
        repositoryPath: '.',
      } }),
      artifact({ id: 'artifact-zip', versionLabel: '1.0.0', source: {
        kind: 'drive_file',
        driveUri: 'drive://spaces/space/nodes/node-zip',
        checksumSha256: 'a'.repeat(64),
      } }),
    ]))
    const imported = {
      imported: {
        skill: installedSkill({
          id: 'local--alpha',
          packageKey: '',
          catalogKey: 'sdkwork-skills:package-alpha',
          version: '1.0.0',
          files: 1,
          bytes: 10,
        }),
        files: [{ path: 'SKILL.md', size: 10 }],
        name: 'Alpha',
        description: 'Alpha description',
      },
      restartRequired: false,
    }
    const installArtifact = vi.fn<NonNullable<SkillsCatalogActions['installArtifact']>>(async () => imported)
    mocks.actions.installArtifact = installArtifact
    const onAdded = vi.fn()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onAdded })} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => { expect(installArtifact).toHaveBeenCalledTimes(1) })
    // The ZIP-backed artifact leads the Git artifact for the same release.
    expect(installArtifact.mock.calls[0]?.[1]).toMatchObject({ id: 'artifact-zip' })
    await waitFor(() => {
      expect(mocks.createInstallation).toHaveBeenCalledWith(
        'package-alpha',
        { artifactId: 'artifact-zip' },
        expect.anything(),
      )
      expect(onAdded).toHaveBeenCalledWith('Alpha')
    })
    expect(view.container.querySelector('[data-install-notice]')?.textContent)
      .toContain('skills.catalog.installDone')
  })

  it('installs an uploaded ZIP artifact from the Skills catalog and records its installation', async () => {
    const mocks = catalogClient()
    mocks.artifacts.mockResolvedValue(artifactsPage([
      artifact({
        id: 'artifact-upload',
        versionLabel: '1.0.0',
        source: {
          kind: 'upload',
          storageKey: `${'c'.repeat(64)}.zip`,
          checksumSha256: 'c'.repeat(64),
          sizeBytes: '1024',
        },
      }),
    ]))
    const installArtifact = vi.fn<NonNullable<SkillsCatalogActions['installArtifact']>>(async () => ({
      imported: {
        skill: installedSkill({
          id: 'local--alpha',
          packageKey: '',
          catalogKey: 'sdkwork-skills:package-alpha',
          version: '1.0.0',
        }),
        files: [{ path: 'SKILL.md', size: 10 }],
        name: 'Alpha',
        description: 'Alpha description',
      },
      restartRequired: false,
    }))
    mocks.actions.installArtifact = installArtifact
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => { expect(installArtifact).toHaveBeenCalledTimes(1) })
    expect(installArtifact.mock.calls[0]?.[1]).toMatchObject({
      id: 'artifact-upload',
      source: { kind: 'upload' },
    })
    await waitFor(() => {
      expect(mocks.createInstallation).toHaveBeenCalledWith(
        'package-alpha',
        { artifactId: 'artifact-upload' },
        expect.anything(),
      )
    })
  })

  it('updates an existing cloud installation when reinstalling a newer artifact', async () => {
    const mocks = catalogClient()
    mocks.installations.mockResolvedValue(installationsPage([
      installation({ id: 'installation-alpha', artifactId: 'artifact-old', version: '1' }),
    ]))
    mocks.artifacts.mockResolvedValue(artifactsPage([
      artifact({
        id: 'artifact-upload',
        versionLabel: '1.0.0',
        source: {
          kind: 'upload',
          storageKey: `${'c'.repeat(64)}.zip`,
          checksumSha256: 'c'.repeat(64),
          sizeBytes: '1024',
        },
      }),
    ]))
    mocks.updateInstallation.mockResolvedValue(installation({
      id: 'installation-alpha',
      artifactId: 'artifact-upload',
      version: '2',
    }))
    const installArtifact = vi.fn<NonNullable<SkillsCatalogActions['installArtifact']>>(async () => ({
      imported: {
        skill: installedSkill({
          id: 'local--alpha',
          packageKey: '',
          catalogKey: 'sdkwork-skills:package-alpha',
          version: '1.0.0',
        }),
        files: [{ path: 'SKILL.md', size: 10 }],
        name: 'Alpha',
        description: 'Alpha description',
      },
      restartRequired: false,
    }))
    mocks.actions.installArtifact = installArtifact
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => { expect(installArtifact).toHaveBeenCalledTimes(1) })
    await waitFor(() => {
      expect(mocks.updateInstallation).toHaveBeenCalledWith(
        'installation-alpha',
        { expectedVersion: '1', installStatus: 'installed', artifactId: 'artifact-upload' },
        expect.anything(),
      )
    })
    expect(mocks.createInstallation).not.toHaveBeenCalled()
  })

  it('falls back to the next artifact source when the first source cannot install', async () => {
    const mocks = catalogClient()
    mocks.artifacts.mockResolvedValue(artifactsPage([
      artifact({ id: 'artifact-git', versionLabel: '1.0.0', source: {
        kind: 'git',
        repositoryUrl: 'https://fixture.example/skills.git',
        repositoryPath: '.',
      } }),
      artifact({ id: 'artifact-zip', versionLabel: '1.0.0', source: {
        kind: 'drive_file',
        driveUri: 'drive://spaces/space/nodes/node-zip',
        checksumSha256: 'a'.repeat(64),
      } }),
    ]))
    const installArtifact = vi.fn<NonNullable<SkillsCatalogActions['installArtifact']>>()
      .mockRejectedValueOnce(new Error('zip download failed'))
      .mockResolvedValueOnce({
        imported: {
          skill: installedSkill({
            id: 'local--alpha',
            packageKey: '',
            catalogKey: 'sdkwork-skills:package-alpha',
            version: '1.0.0',
          }),
          files: [{ path: 'SKILL.md', size: 10 }],
          name: 'Alpha',
          description: 'Alpha description',
        },
        restartRequired: false,
      })
    mocks.actions.installArtifact = installArtifact
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => { expect(installArtifact).toHaveBeenCalledTimes(2) })
    expect(installArtifact.mock.calls.map(call => call[1]?.id)).toEqual([
      'artifact-zip',
      'artifact-git',
    ])
    await waitFor(() => {
      expect(mocks.createInstallation).toHaveBeenCalledWith(
        'package-alpha',
        { artifactId: 'artifact-git' },
        expect.anything(),
      )
    })
  })

  it('offers local installation for a legacy cloud-only record when an artifact installer is available', async () => {
    const mocks = catalogClient()
    mocks.installations.mockResolvedValue(installationsPage([installation()]))
    const installArtifact = vi.fn<NonNullable<SkillsCatalogActions['installArtifact']>>()
      .mockResolvedValue({
        imported: {
          skill: installedSkill({
            id: 'local--alpha',
            packageKey: '',
            catalogKey: 'sdkwork-skills:package-alpha',
            version: '1.0.0',
          }),
          files: [{ path: 'SKILL.md', size: 10 }],
          name: 'Alpha',
          description: 'Alpha description',
        },
        restartRequired: false,
      })
    mocks.actions.installArtifact = installArtifact
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    // A cloud-only installation record is not a local install: the card offers
    // the local install press again.
    expect(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' })).toBeTruthy()
    expect(recommended(view).queryByText('skills.catalog.installed')).toBeNull()
    fireEvent.click(recommended(view).getByRole('button', { name: 'Alpha' }))
    const dialog = await view.findByRole('dialog')
    const install = within(dialog).getByRole('button', { name: 'skills.catalog.install' })
    expect(install.hasAttribute('disabled')).toBe(false)
    fireEvent.click(install)
    await waitFor(() => { expect(installArtifact).toHaveBeenCalledTimes(1) })
  })

  it('opens skill details with description, version, and tags', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([
      skill({ description: 'Full description', tags: ['writing', 'office'] }),
    ]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Alpha' }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).getByText('Full description')).toBeTruthy()
    // The sheet states the version the way the market shows it.
    expect(within(dialog).getByText('v1.0.0')).toBeTruthy()
    expect(within(dialog).getByText('writing')).toBeTruthy()
    expect(within(dialog).getByText('office')).toBeTruthy()
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'dialog.close' })[0])
    await waitFor(() => { expect(view.queryByRole('dialog')).toBeNull() })
  })

  it('opens the sheet from anywhere on the card, not only from its name', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill({ name: 'Alpha' })]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    // The card's own body — its summary — is a plain element, not a control.
    const card = view.container.querySelector('[data-skill-card]') as HTMLElement
    const summary = card.querySelector('p') as HTMLElement
    fireEvent.click(summary)
    expect(await view.findByRole('dialog')).toBeTruthy()
  })

  it('keeps the card in-card controls from opening the sheet', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill({ name: 'Alpha' })]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    // Starring is a card action of its own: it must not also open the sheet.
    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.favorites.add' }))
    expect(view.queryByRole('dialog')).toBeNull()

    // The install control likewise acts on the card in place.
    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    expect(view.queryByRole('dialog')).toBeNull()
  })

  it('opens a card in the dialog and hands "try it" the record it was opened for', async () => {
    const mocks = catalogClient()
    const onTrySkill = vi.fn()
    mocks.marketplace.mockResolvedValue(skillsPage([
      mirroredSkill({ id: 'skill-beta', name: 'Beta', skillKey: 'beta', packageId: 'package-beta' }),
    ]))
    // "Try it" belongs to a skill this machine has installed and enabled.
    listInstalled.mockResolvedValue([installedSkill()])
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onTrySkill })} />)
    await waitForCards(view)

    // The card opens the detail dialog, which is where "try it" lives.
    fireEvent.click(recommended(view).getByRole('button', { name: 'Beta' }))
    const dialog = await view.findByRole('dialog')
    const tryButton = await within(dialog).findByRole('button', { name: 'skills.catalog.try' })
    expect(tryButton.getAttribute('title')).toBe('skills.catalog.tryHint')

    fireEvent.click(tryButton)
    // The exact record the dialog was showing reaches the surface that owns
    // prompt dispatch — the page composes nothing and invokes nothing itself.
    // The press re-reads the ledger first, so the hand-off settles asynchronously.
    await waitFor(() => { expect(onTrySkill).toHaveBeenCalledTimes(1) })
    // The installed files decide the token: the press reads the SKILL.md the Host
    // holds and hands its identity to the prompt composer.
    expect(onTrySkill).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'skill-beta', skillKey: 'beta' }),
      { name: 'demo', userInvocable: true },
    )
    // Trying closes the dialog: the reader lands in the conversation.
    await waitFor(() => { expect(view.queryByRole('dialog')).toBeNull() })
  })

  it('offers the install instead of "try it" until the skill is on this machine', async () => {
    const mocks = catalogClient()
    const onTrySkill = vi.fn()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onTrySkill })} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    // The conversation could not name a skill the Host has not registered, so the
    // sheet shows the install press and no "try it".
    expect(within(dialog).queryByRole('button', { name: 'skills.catalog.try' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'skills.catalog.install' })).toBeTruthy()
  })

  it('reports a failed try-it preflight instead of leaving a dead draft', async () => {
    const mocks = catalogClient()
    const onTrySkill = vi.fn(async () => false)
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    listInstalled.mockResolvedValue([installedSkill()])
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onTrySkill })} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    fireEvent.click(await within(dialog).findByRole('button', { name: 'skills.catalog.try' }))

    await waitFor(() => { expect(onTrySkill).toHaveBeenCalledTimes(1) })
    await waitFor(() => { expect(view.queryByRole('dialog')).toBeNull() })
    expect(view.getByRole('alert').textContent).toContain('skills.catalog.tryUnavailable')
  })

  it('installs the skill before opening the conversation when the ledger lost it', async () => {
    const mocks = catalogClient()
    const onTrySkill = vi.fn()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    // The sheet rendered from a ledger that still listed the install; the press
    // re-reads it and finds the entry gone.
    listInstalled.mockResolvedValueOnce([installedSkill()]).mockResolvedValue([])
    installLocal.mockResolvedValue({ skill: installedSkill(), restartRequired: false })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onTrySkill })} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    fireEvent.click(await within(dialog).findByRole('button', { name: 'skills.catalog.try' }))

    // The record is installed first, and the conversation is handed the skill
    // only once the Host holds it again.
    await waitFor(() => { expect(installLocal).toHaveBeenCalledWith('skillhub.demo/example') })
    await waitFor(() => {
      expect(onTrySkill).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Demo' }),
        { name: 'demo', userInvocable: true },
      )
    })
    await waitFor(() => { expect(view.queryByRole('dialog')).toBeNull() })
  })

  it('offers "try it" once the install from the sheet lands', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    // The ledger is empty when the sheet opens and lists the install after it.
    listInstalled.mockResolvedValueOnce([]).mockResolvedValue([installedSkill()])
    installLocal.mockResolvedValue({ skill: installedSkill(), restartRequired: false })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onTrySkill: vi.fn() })} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'skills.catalog.try' })).toBeNull()

    fireEvent.click(within(dialog).getByRole('button', { name: 'skills.catalog.install' }))

    // Install → ledger refresh → the press a conversation can honour.
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'skills.catalog.try' })).toBeTruthy()
    })
  })

  it('omits "try it" when the surface supplies no dispatch channel', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill()]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Alpha' }))
    const dialog = await view.findByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'skills.catalog.try' })).toBeNull()
  })

  it('installs a mirrored skill through the Host installer and reflects the ledger', async () => {
    const mocks = catalogClient()
    const onInstalledCountChange = vi.fn()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    listInstalled.mockResolvedValueOnce([]).mockResolvedValue([installedSkill()])
    installLocal.mockResolvedValue({ skill: installedSkill(), restartRequired: true })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onInstalledCountChange })} />)
    await waitForCards(view)

    // The card's add action installs the real skill, not a cloud-library record.
    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => { expect(installLocal).toHaveBeenCalledWith('skillhub.demo/example', undefined) })
    await waitFor(() => {
      expect(recommended(view).getByRole('button', { name: 'skills.catalog.tryAria' })).toBeTruthy()
    })
    await waitFor(() => { expect(onInstalledCountChange).toHaveBeenLastCalledWith(1) })
    expect(view.container.querySelector('[data-install-notice]')!.textContent).toContain('skills.catalog.installDone')
    expect(mocks.createInstallation).not.toHaveBeenCalled()
  })

  it('offers "try it" on an installed card instead of removing it', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    listInstalled.mockResolvedValue([installedSkill()])
    const onTrySkill = vi.fn()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onTrySkill })} />)
    await waitForCards(view)

    // Using the skill is the frequent press; removal left the card entirely.
    const tryButton = recommended(view).getByRole('button', { name: 'skills.catalog.tryAria' })
    // "Try it" starts a conversation, so it carries the shared chat-plus glyph
    // the installed skill page and the new-chat action already use.
    expect(tryButton.querySelector('[data-icon="dsw-icon-new-chat-outline-regular"]')).not.toBeNull()
    expect(tryButton.querySelector('[data-icon="dsw-icon-spark-outline-regular"]')).toBeNull()
    expect(tryButton.hasAttribute('data-skill-try')).toBe(true)
    fireEvent.click(tryButton)
    await waitFor(() => { expect(onTrySkill).toHaveBeenCalledTimes(1) })
    expect(onTrySkill).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Demo' }),
      { name: 'demo', userInvocable: true },
    )
    // The press does not open the sheet: the conversation is the destination.
    expect(view.queryByRole('dialog')).toBeNull()
  })

  it('uninstalls a local install from the detail sheet, two clicks or nothing', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    listInstalled.mockResolvedValue([installedSkill()])
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)
    expect(recommended(view).getByText('skills.catalog.installed')).toBeTruthy()

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'skills.catalog.uninstall' }))
    // The first click only arms the press.
    expect(within(dialog).getByRole('button', { name: 'skills.catalog.confirmUninstall' })).toBeTruthy()
    expect(uninstallLocal).not.toHaveBeenCalled()

    listInstalled.mockResolvedValue([])
    fireEvent.click(within(dialog).getByRole('button', { name: 'skills.catalog.confirmUninstall' }))
    await waitFor(() => { expect(uninstallLocal).toHaveBeenCalledWith('skillhub.demo/example') })
    // The card goes back to its install action.
    await waitFor(() => {
      expect(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' })).toBeTruthy()
    })
  })

  it('ignores a removed cloud installation record when deciding installed state', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill()]))
    mocks.installations.mockResolvedValue(installationsPage([
      installation({ installStatus: 'removed' }),
    ]))
    const onInstalledCountChange = vi.fn()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onInstalledCountChange })} />)
    await waitForCards(view)
    await waitFor(() => { expect(onInstalledCountChange).toHaveBeenLastCalledWith(0) })
    const add = recommended(view).getByRole('button', { name: 'skills.catalog.addAria' })
    expect(add).toBeTruthy()
    fireEvent.click(add)
    await waitFor(() => { expect(mocks.createInstallation).toHaveBeenCalledTimes(1) })
  })

  it('uninstalls a cloud installation from the detail sheet by marking it removed', async () => {
    const mocks = catalogClient()
    mocks.installations.mockResolvedValue(installationsPage([
      installation({ id: 'installation-alpha', skillId: 'skill-alpha', packageId: 'package-alpha', version: '7' }),
    ]))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Alpha' }))
    const dialog = await view.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'skills.catalog.uninstall' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'skills.catalog.confirmUninstall' }))
    await waitFor(() => {
      expect(mocks.updateInstallation).toHaveBeenCalledWith('installation-alpha', {
        expectedVersion: '7',
        installStatus: 'removed',
      })
    })
  })

  it('states a parked local install as disabled and still offers uninstall', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    listInstalled.mockResolvedValue([installedSkill({ enabled: false })])
    setEnabled.mockResolvedValue({ skill: installedSkill({ enabled: true }) })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)
    expect(recommended(view).getByText('skills.catalog.disabledState')).toBeTruthy()
    // A parked install cannot be tried: the conversation would name a skill the
    // runtime does not hold. The sheet and the installed page carry the rest.
    expect(recommended(view).queryByRole('button', { name: 'skills.catalog.tryAria' })).toBeNull()
    expect(recommended(view).queryByRole('button', { name: 'skills.catalog.uninstallAria' })).toBeNull()
    expect(recommended(view).queryByRole('button', { name: 'skills.catalog.enableAria' })).toBeNull()
  })

  it('re-reads the ledger when the page regains focus', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    listInstalled.mockResolvedValueOnce([]).mockResolvedValue([installedSkill()])
    const onInstalledCountChange = vi.fn()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onInstalledCountChange })} />)
    await waitForCards(view)
    // Nothing is installed on mount, so the card offers the install action.
    expect(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' })).toBeTruthy()

    // A CLI install or another tab changed the ledger; focus re-reads it.
    fireEvent.focus(window)
    await waitFor(() => {
      expect(recommended(view).getByText('skills.catalog.installed')).toBeTruthy()
    })
    expect(listInstalled).toHaveBeenCalledTimes(2)
    expect(recommended(view).getByRole('button', { name: 'skills.catalog.tryAria' })).toBeTruthy()
    expect(onInstalledCountChange).toHaveBeenLastCalledWith(1)
  })
  it('loads upstream versions in the drawer and manages the installed skill', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    listInstalled.mockResolvedValue([installedSkill()])
    fetchDetail.mockResolvedValue({
      namespace: 'demo',
      slug: 'example',
      name: 'Demo',
      summary: 'summary',
      version: '2.0.0',
      files: [
        { path: 'SKILL.md', size: 10, sha256: 'a' },
        { path: 'refs/a.md', size: 2, sha256: 'b' },
      ],
      versions: [
        {
          version: '2.0.0',
          changelog: 'new',
          createdAt: '2026-01-01T00:00:00Z',
          security: [{ vendor: 'keen', status: 'benign', statusText: 'safe' }],
        },
        {
          version: '1.0.0',
          changelog: 'old',
          createdAt: '2025-01-01T00:00:00Z',
          security: [],
        },
      ],
    })
    setEnabled.mockResolvedValue({ skill: installedSkill({ enabled: false }) })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    // The sheet opens on the overview, so the version history is not read until
    // the reader asks for it.
    expect(fetchDetail).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('tab', { name: 'skills.catalog.versions' }))
    await waitFor(() => { expect(within(dialog).getByText('skills.catalog.securitySafe')).toBeTruthy() })
    expect(fetchDetail).toHaveBeenCalledWith('skillhub.demo/example')
    expect(within(dialog).getByText('2.0.0')).toBeTruthy()

    // Installed state comes from the Host ledger and is what the drawer manages.
    expect(within(dialog).getByText(/skills\.catalog\.installedVersion/)).toBeTruthy()
    // The switch beside the name is the one enable control.
    fireEvent.click(within(dialog).getByRole('switch'))
    await waitFor(() => { expect(setEnabled).toHaveBeenCalledWith('skillhub.demo/example', false) })
    fireEvent.click(within(dialog).getByRole('button', { name: 'skills.catalog.uninstall' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'skills.catalog.confirmUninstall' }))
    await waitFor(() => { expect(uninstallLocal).toHaveBeenCalledWith('skillhub.demo/example') })
  })

  it('reports an install failure beside the catalog', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    const { SkillInstallerError } = await import('../src/client/skillsInstaller.ts')
    installLocal.mockRejectedValue(new SkillInstallerError('checksum', 'tampered'))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }))
    await waitFor(() => { expect(view.getByRole('alert').textContent).toBe('install.failed') })
    expect(recommended(view).getByRole('button', { name: 'skills.catalog.addAria' }).hasAttribute('disabled')).toBe(false)
  })

  it('keeps a catalogue record, reports the count, and opens the favourites page with its own back control', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([
      skill({ id: 'alpha', name: 'Alpha' }),
      skill({ id: 'beta', name: 'Beta', packageId: 'package-beta' }),
    ]))
    const onFavoriteCountChange = vi.fn()
    const onCloseFavorites = vi.fn()
    const view = render(
      <SkillsCatalogPage
        {...catalogProps(mocks)}
        onFavoriteCountChange={onFavoriteCountChange}
        onCloseFavorites={onCloseFavorites}
      />,
    )
    await waitForCards(view)

    // The star is the record's own toggle, and the press is the Host write:
    // the page renders the answer the Host returns, never a local guess.
    // A card's star names its own record. The recommended grid's cards are
    // keyed by id and ordered by the catalog's default sort, so the first one
    // is the record this case keeps.
    const stars = recommended(view).getAllByRole('button', { name: 'skills.favorites.add' })
    expect(stars).toHaveLength(2)
    fireEvent.click(stars[0] as HTMLElement)
    await waitFor(() => { expect(setFavoriteMock).toHaveBeenCalledTimes(1) })
    expect(setFavoriteMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'alpha', name: 'Alpha' }),
      true,
    )
    // The header chip states how many records are kept, so the page publishes
    // it rather than keeping the number to itself.
    await waitFor(() => { expect(onFavoriteCountChange).toHaveBeenCalledWith(1) })
    await waitFor(() => {
      expect(recommended(view).getByRole('button', { name: 'skills.favorites.remove' })).toBeTruthy()
    })

    // The header opens a page of its own rather than filtering in place. The
    // page carries the return icon, title count and its own search field.
    view.rerender(
      <SkillsCatalogPage
        {...catalogProps(mocks)}
        favoritesOpen
        onCloseFavorites={onCloseFavorites}
      />,
    )
    const favorites = await waitFor(() => {
      const node = view.container.querySelector('[data-favorites-view]')
      expect(node).not.toBeNull()
      return node as HTMLElement
    })
    expect(view.getByRole('heading', { name: 'skills.favorites.titleCount' })).toBeTruthy()
    expect(within(favorites).getByRole('searchbox', { name: 'skills.favorites.search' })).toBeTruthy()
    await waitFor(() => {
      const grid = view.container.querySelector('[data-skills-grid]') as HTMLElement
      expect(within(grid).getByRole('button', { name: 'Alpha' })).toBeTruthy()
      expect(within(grid).queryByRole('button', { name: 'Beta' })).toBeNull()
    })
    fireEvent.change(within(favorites).getByRole('searchbox', { name: 'skills.favorites.search' }), {
      target: { value: 'Beta' },
    })
    expect(view.getByRole('heading', { name: 'skills.favorites.noMatch' })).toBeTruthy()
    fireEvent.click(within(favorites).getByRole('button', { name: 'search.clear' }))
    await waitFor(() => {
      const grid = view.container.querySelector('[data-skills-grid]') as HTMLElement
      expect(within(grid).getByRole('button', { name: 'Alpha' })).toBeTruthy()
    })
    fireEvent.click(within(favorites).getByRole('button', { name: 'skills.favorites.back' }))
    expect(onCloseFavorites).toHaveBeenCalledTimes(1)
  })

  it('reads the unfiltered catalog for favourites and restores the market filter on return', async () => {
    const mocks = catalogClient()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { searchQuery: 'docs' })} />)
    await waitFor(() => {
      expect(mocks.marketplace).toHaveBeenCalledWith(
        { page: 1, pageSize: 48, q: 'docs' },
        expect.anything(),
      )
    })
    mocks.marketplace.mockClear()

    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { searchQuery: 'docs' })} favoritesOpen />)
    await waitFor(() => {
      expect(mocks.marketplace).toHaveBeenCalledWith({ page: 1, pageSize: 48 }, expect.anything())
    })
    mocks.marketplace.mockClear()

    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { searchQuery: 'docs' })} />)
    await waitFor(() => {
      expect(mocks.marketplace).toHaveBeenCalledWith(
        { page: 1, pageSize: 48, q: 'docs' },
        expect.anything(),
      )
    })
  })

  it('shows each category count the Host reports and leaves uncounted chips plain', async () => {
    const mocks = catalogClient()
    mocks.categories.mockResolvedValue(categoriesPage([
      category(),
      category({ id: 'category-ops', code: 'ops', name: 'Ops', sortWeight: 20 }),
    ]))
    categoryCounts.mockResolvedValue({ design: 12 })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    await waitFor(() => {
      expect(view.getByRole('button', { name: /Design/ }).textContent).toBe('Designskills.category.count')
    })
    // A category the Host could not count stays a usable chip with no figure.
    expect(view.getByRole('button', { name: 'Ops' }).textContent).toBe('Ops')
  })

  it('keeps a machine-only package off the catalog homepage but leaves it in the installed page', async () => {
    const mocks = catalogClient()
    listInstalled.mockResolvedValue([installedSkill({
      id: 'local--picked-skill',
      namespace: 'local',
      slug: 'picked-skill',
      packageKey: '',
      version: '',
    })])
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)
    expect(view.container.querySelector('[data-local-skill]')).toBeNull()
    expect(view.container.querySelector('[data-local-grid]')).toBeNull()
    expect(view.queryByRole('heading', { name: 'skills.catalog.localTitle' })).toBeNull()

    // The installed page still manages machine-only packages.
    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: true })} />)
    await view.findByRole('heading', { name: /skills\.installed\.title/u })
    expect(view.container.querySelector('[data-installed-skill="local--picked-skill"]')).not.toBeNull()
  })

  it('draws the installed shelf when its owner opens it and leaves on back', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill()]))
    listInstalled.mockResolvedValue([
      installedSkill({ id: 'demo--alpha', slug: 'alpha', packageKey: 'skillhub.demo.alpha' }),
      installedSkill({ id: 'local--picked', slug: 'picked', packageKey: '', version: '' }),
    ])
    mocks.categories.mockResolvedValue(categoriesPage([category()]))
    const onCloseInstalled = vi.fn()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: false, onCloseInstalled })} />)
    await waitForCards(view)
    expect(view.container.querySelector('[data-installed-skills]')).toBeNull()

    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: true, onCloseInstalled })} />)
    const shelf = await view.findByRole('heading', { name: /skills\.installed\.title/u })
    expect(shelf).toBeTruthy()
    expect(view.container.querySelector('[data-installed-skills]')).not.toBeNull()
    // The catalog is replaced, not stacked: one tab shows one answer.
    expect(view.queryByRole('heading', { name: 'skills.catalog.recommended' })).toBeNull()

    // The back control reports to the owner, which restores the category row:
    // the catalog itself never unmounted, so its rows are still there.
    fireEvent.click(view.getByRole('button', { name: 'skills.installed.back' }))
    expect(onCloseInstalled).toHaveBeenCalledTimes(1)
    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: false, onCloseInstalled })} />)
    await waitFor(() => {
      expect(view.getByRole('heading', { name: 'skills.catalog.recommended' })).toBeTruthy()
    })
  })

  it('opens the import flow from the installed page publish control', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill()]))
    listInstalled.mockResolvedValue([installedSkill()])
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: true })} />)
    await view.findByRole('heading', { name: /skills\.installed\.title/u })
    expect(view.queryByRole('dialog')).toBeNull()

    // Publishing is the installed page's own affordance, not the market add
    // menu's: the dialog belongs to both readings of the tab.
    fireEvent.click(view.getByRole('button', { name: 'skills.installed.publish' }))
    expect(await view.findByRole('dialog')).toBeTruthy()
  })

  it('routes the installed row actions to chat, edit, and the folder opener', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill()]))
    listInstalled.mockResolvedValue([
      installedSkill({ id: 'local--picked', slug: 'picked', packageKey: '', version: '' }),
    ])
    readSkillFile.mockResolvedValue({
      path: 'SKILL.md',
      text: '---\nname: picked-skill\ndescription: Picked from a folder\n---\n',
      truncated: false,
    })
    const onTrySkill = vi.fn()
    const onEditInstalledSkill = vi.fn()
    const onOpenInstalledFolder = vi.fn()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, {
      installedOpen: true,
      onTrySkill,
      onEditInstalledSkill,
      onOpenInstalledFolder,
    })} />)
    await view.findByRole('heading', { name: /skills\.installed\.title/u })
    const row = view.container.querySelector('[data-installed-skill="local--picked"]')
    if (!(row instanceof HTMLElement)) throw new Error('the installed row is missing')

    const openMenu = (): HTMLElement => {
      fireEvent.click(within(row).getByRole('button', { name: 'skills.installed.more' }))
      const menu = document.body.querySelector('[role="menu"]')
      if (!(menu instanceof HTMLElement)) throw new Error('the row menu did not open')
      return menu
    }

    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'skills.installed.action.chat' }))
    await waitFor(() => {
      expect(readSkillFile).toHaveBeenCalledWith({ id: 'local--picked' })
      expect(onTrySkill).toHaveBeenCalledWith(
        { name: 'picked', skillKey: 'picked' },
        { name: 'picked-skill', userInvocable: true },
      )
    })

    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'skills.installed.action.edit' }))
    expect(onEditInstalledSkill).toHaveBeenCalledWith(expect.objectContaining({
      entry: expect.objectContaining({ id: 'local--picked' }),
    }))

    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'skills.installed.action.folder' }))
    expect(onOpenInstalledFolder).toHaveBeenCalledWith(expect.objectContaining({
      entry: expect.objectContaining({ id: 'local--picked' }),
    }))
  })

  it('writes a batch one row at a time and refreshes once', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill()]))
    const entries = [
      installedSkill({ id: 'demo--alpha', slug: 'alpha', packageKey: 'skillhub.demo.alpha', enabled: true }),
      installedSkill({ id: 'demo--beta', slug: 'beta', packageKey: 'skillhub.demo.beta', enabled: true }),
    ]
    listInstalled.mockResolvedValue(entries)
    mocks.categories.mockResolvedValue(categoriesPage([category()]))
    setEnabled.mockResolvedValue({ skill: installedSkill({ enabled: false }) })

    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: false })} />)
    await waitForCards(view)
    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: true })} />)
    const shelf = await view.findByRole('heading', { name: /skills\.installed\.title/u })
    expect(shelf).toBeTruthy()

    fireEvent.click(view.getByRole('button', { name: 'skills.installed.batch' }))
    fireEvent.click(view.getByRole('checkbox', { name: 'skills.installed.selectAll' }))
    setEnabled.mockClear()
    listInstalled.mockClear()
    fireEvent.click(view.getByRole('button', { name: 'skills.catalog.disable' }))

    // One request per row: the Host route addresses a single install.
    await waitFor(() => {
      expect(setEnabled).toHaveBeenCalledWith('skillhub.demo.alpha', false)
      expect(setEnabled).toHaveBeenCalledWith('skillhub.demo.beta', false)
    })
    expect(setEnabled).toHaveBeenCalledTimes(2)
    // The ledger is re-read once, after the batch, not once per row.
    await waitFor(() => { expect(listInstalled).toHaveBeenCalled() })
  })

  it('removes a batch through whichever address each row has', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([skill()]))
    listInstalled.mockResolvedValue([
      installedSkill({ id: 'demo--alpha', slug: 'alpha', packageKey: 'skillhub.demo.alpha' }),
      installedSkill({ id: 'local--picked', slug: 'picked', packageKey: '', version: '' }),
    ])
    mocks.categories.mockResolvedValue(categoriesPage([category()]))

    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: false })} />)
    await waitForCards(view)
    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { installedOpen: true })} />)
    await view.findByRole('heading', { name: /skills\.installed\.title/u })

    fireEvent.click(view.getByRole('button', { name: 'skills.installed.batch' }))
    fireEvent.click(view.getByRole('checkbox', { name: 'skills.installed.selectAll' }))
    fireEvent.click(view.getByRole('button', { name: 'skills.catalog.uninstall' }))
    fireEvent.click(view.getByRole('button', { name: 'skills.catalog.confirmUninstall' }))

    // A catalog install is addressed by its key, a local package by its
    // directory — the same rule the single-row removal already used.
    await waitFor(() => {
      expect(uninstallLocal).toHaveBeenCalledWith('skillhub.demo.alpha')
      expect(uninstallDirectory).toHaveBeenCalledWith('local--picked')
    })
  })

  it('opens the upload dialog on the header request and reports what landed', async () => {
    const mocks = catalogClient()
    const onImported = vi.fn()
    const view = render(<SkillsCatalogPage {...catalogProps(mocks, { onImported, importRequest: 0 })} />)
    await waitForCards(view)
    expect(view.queryByRole('dialog')).toBeNull()

    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { onImported, importRequest: 1 })} />)
    const dialog = await view.findByRole('dialog')
    // The commit control appears only once an archive is in hand; before that
    // the dialog offers the picker alone.
    expect(within(dialog).queryByRole('button', { name: 'dialog.skill.submit' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'skills.import.pickZip' })).toBeTruthy()
    view.rerender(<SkillsCatalogPage {...catalogProps(mocks, { onImported, importRequest: 1 })} />)
    expect(view.getByRole('dialog')).toBeTruthy()

    // A picked archive imports through the Host and reports the result for
    // the transient Toast; the page must not add an inline success notice.
    importSkillPackageMock.mockResolvedValue({
      imported: {
        skill: installedSkill({ slug: 'soe-state-grid', directory: '/tmp/skills/demo--soe-state-grid' }),
        files: [],
        name: 'soe-state-grid',
        description: 'Imported demo',
      },
      restartRequired: false,
    })
    const zipInput = document.body.querySelector('input[data-import-file="zip"]')
    if (!(zipInput instanceof HTMLInputElement)) throw new Error('the zip input is missing')
    fireEvent.change(zipInput, {
      target: { files: [new File(['zip-bytes'], 'soe-state-grid.zip', { type: 'application/zip' })] },
    })
    const submit = await view.findByRole('button', { name: 'dialog.skill.submit' })
    fireEvent.click(submit)
    await waitFor(() => {
      expect(onImported).toHaveBeenCalledWith(expect.objectContaining({ name: 'soe-state-grid' }))
    })
    expect(view.queryByRole('dialog')).toBeNull()
    expect(view.container.querySelector('[data-install-notice]')).toBeNull()
  })

  it('draws the package overview and previews one of its files in the drawer', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    fetchDetail.mockResolvedValue({
      namespace: 'demo',
      slug: 'example',
      name: 'Demo',
      summary: '演示',
      version: '1.0.0',
      files: [
        { path: 'SKILL.md', size: 48, sha256: '' },
        { path: 'scripts/run.mjs', size: 12, sha256: '' },
      ],
      versions: [],
    })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    // The overview is the package's own SKILL.md, frontmatter included: the
    // sheet is the reader's view of the file they are about to install, so it
    // shows what the file actually says rather than a reshaped copy.
    await waitFor(() => {
      expect(dialog.querySelector('[data-skill-overview] pre')?.textContent)
        .toContain('# Demo body')
    })
    // Opening a card reads the overview and nothing else.
    expect(readSkillFile).toHaveBeenCalledWith({ packageKey: 'skillhub.demo/example' })
    expect(fetchDetail).not.toHaveBeenCalled()

    // The file list arrives with the tab that renders it.
    fireEvent.click(within(dialog).getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: /scripts\/run\.mjs/ })).toBeTruthy()
    })

    // One file row opens in place, so the drawer keeps its scroll position.
    fireEvent.click(within(dialog).getByRole('button', { name: /scripts\/run\.mjs/ }))
    await waitFor(() => {
      // A file preview shows the file verbatim, frontmatter included.
      expect(dialog.querySelector('[data-skill-file-preview] pre')?.textContent)
        .toBe('---\nname: demo\ndescription: d\n---\n# Demo body\n')
    })
    expect(readSkillFile).toHaveBeenLastCalledWith(
      { packageKey: 'skillhub.demo/example' },
      'scripts/run.mjs',
    )
  })

  it('reads the upstream detail once for both tabs that render it', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    fetchDetail.mockResolvedValue({
      namespace: 'demo',
      slug: 'example',
      name: 'Demo',
      summary: 'summary',
      version: '2.0.0',
      files: [{ path: 'SKILL.md', size: 10, sha256: 'a' }],
      versions: [{ version: '2.0.0', changelog: '', createdAt: '2026-01-01T00:00:00Z', security: [] }],
    })
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('tab', { name: 'skills.catalog.versions' }))
    await waitFor(() => { expect(within(dialog).getByText('2.0.0')).toBeTruthy() })

    // The file tab reads the same answer, so it asks for nothing more.
    fireEvent.click(within(dialog).getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    await waitFor(() => { expect(within(dialog).getByText('SKILL.md')).toBeTruthy() })
    expect(fetchDetail).toHaveBeenCalledTimes(1)
  })

  it('reports a failed read inside the tab that asked for it', async () => {
    const mocks = catalogClient()
    mocks.marketplace.mockResolvedValue(skillsPage([mirroredSkill()]))
    const { SkillInstallerError } = await import('../src/client/skillsInstaller.ts')
    readSkillFile.mockRejectedValueOnce(new SkillInstallerError('unreachable', 'offline'))
    fetchDetail.mockRejectedValueOnce(new SkillInstallerError('unreachable', 'offline'))
    const view = render(<SkillsCatalogPage {...catalogProps(mocks)} />)
    await waitForCards(view)

    fireEvent.click(recommended(view).getByRole('button', { name: 'Demo' }))
    const dialog = await view.findByRole('dialog')
    await waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe('offline') })

    // The record's facts and rail stay usable: the version tab states its own
    // failure where the reader asked for the list.
    fireEvent.click(within(dialog).getByRole('tab', { name: 'skills.catalog.versions' }))
    await waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe('offline') })
    expect(within(dialog).getByRole('tab', { name: 'skills.catalog.overview' })).toBeTruthy()
  })
})
