// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { SkillRecord } from '@sdkwork/skills-app-sdk'
import {
  CATALOG_PAGE_SIZE,
  MAX_CATALOG_PAGES,
  catalogRecordKey,
  classifyCatalogPage,
  mergeCatalogRows,
  readCatalogPage,
} from '../src/client/skillsCatalogPaging.ts'
import { scrollParentOf, supportsAutoPaging, useScrollSentinel } from '../src/client/useScrollSentinel.ts'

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
    tags: [],
    allowedRoleCodes: [],
    version: '1.0.0',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function rows(count: number, prefix = 'skill'): SkillRecord[] {
  return Array.from({ length: count }, (_, index) => skill({ id: `${prefix}-${index}` }))
}

describe('classifyCatalogPage', () => {
  it('stops on a short page even when the server claims more', () => {
    // The server's `hasMore` is `page * page_size < total_items`, which stays
    // true past the end of the catalog. The short page is the fact that wins.
    expect(classifyCatalogPage({ items: rows(3), pageInfo: { hasMore: true } }, 743)).toBe('short-page')
  })

  it('stops on an empty page', () => {
    expect(classifyCatalogPage({ items: [], pageInfo: { hasMore: true } }, 2)).toBe('empty-page')
  })

  it('continues on a full page the server says has a successor', () => {
    expect(classifyCatalogPage({ items: rows(CATALOG_PAGE_SIZE), pageInfo: { hasMore: true } }, 1)).toBe('has-more')
  })

  it('continues on a full page whose metadata says nothing', () => {
    expect(classifyCatalogPage({ items: rows(CATALOG_PAGE_SIZE), pageInfo: {} }, 1)).toBe('has-more')
  })

  it('stops when hasMore is explicitly false', () => {
    expect(classifyCatalogPage({ items: rows(CATALOG_PAGE_SIZE), pageInfo: { hasMore: false } }, 1)).toBe('last-page')
  })

  it('stops on the reported last page', () => {
    expect(classifyCatalogPage({ items: rows(CATALOG_PAGE_SIZE), pageInfo: { totalPages: 3 } }, 3)).toBe('last-page')
  })

  it('uses the page the server reports over the one requested', () => {
    expect(classifyCatalogPage({ items: rows(CATALOG_PAGE_SIZE), pageInfo: { page: 5, totalPages: 5 } }, 1)).toBe('last-page')
  })

  it('caps a walk that never terminates', () => {
    expect(classifyCatalogPage({ items: rows(CATALOG_PAGE_SIZE), pageInfo: { hasMore: true } }, MAX_CATALOG_PAGES)).toBe('page-cap')
  })

  it('honours a caller-supplied page size', () => {
    expect(classifyCatalogPage({ items: rows(10), pageInfo: {} }, 1, 20)).toBe('short-page')
  })
})

describe('catalogRecordKey', () => {
  it('prefers the record id, then the skill key, then the package id', () => {
    expect(catalogRecordKey(skill())).toBe('skill-alpha')
    expect(catalogRecordKey(skill({ id: '', skillKey: 'beta' }))).toBe('beta')
    expect(catalogRecordKey(skill({ id: '', skillKey: '', packageId: 'package-gamma' }))).toBe('package-gamma')
  })
})

describe('mergeCatalogRows', () => {
  it('replaces the list on page 1', () => {
    const merged = mergeCatalogRows([skill({ id: 'stale' })], [skill({ id: 'fresh' })], 1)
    expect(merged.map(catalogRecordKey)).toEqual(['fresh'])
  })

  it('drops repeated identities inside page 1', () => {
    const merged = mergeCatalogRows([], [skill({ id: 'a' }), skill({ id: 'a' }), skill({ id: 'b' })], 1)
    expect(merged.map(catalogRecordKey)).toEqual(['a', 'b'])
  })

  it('appends later pages without moving rows already on screen', () => {
    const current = [skill({ id: 'a' }), skill({ id: 'b' })]
    const merged = mergeCatalogRows(current, [skill({ id: 'c' }), skill({ id: 'd' })], 2)
    expect(merged.map(catalogRecordKey)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('skips rows an offset page repeated from earlier pages', () => {
    const current = [skill({ id: 'a' }), skill({ id: 'b' })]
    const merged = mergeCatalogRows(current, [skill({ id: 'b' }), skill({ id: 'c' })], 2)
    expect(merged.map(catalogRecordKey)).toEqual(['a', 'b', 'c'])
  })

  it('returns the same reference when a page adds nothing', () => {
    const current = [skill({ id: 'a' })]
    expect(mergeCatalogRows(current, [skill({ id: 'a' })], 2)).toBe(current)
  })
})

describe('readCatalogPage', () => {
  it('forwards the requested page and signal', async () => {
    const controller = new AbortController()
    const loadPage = vi.fn(async () => ({ items: [], pageInfo: {} }))
    await readCatalogPage(loadPage, 4, controller.signal)
    expect(loadPage).toHaveBeenCalledWith(4, controller.signal)
  })
})

describe('scrollParentOf', () => {
  it('finds the nearest scrolling ancestor', () => {
    const outer = document.createElement('div')
    outer.style.overflowY = 'auto'
    const inner = document.createElement('div')
    const node = document.createElement('div')
    inner.append(node)
    outer.append(inner)
    document.body.append(outer)
    expect(scrollParentOf(node)).toBe(outer)
  })

  it('returns null when the document scrolls', () => {
    const node = document.createElement('div')
    document.body.append(node)
    expect(scrollParentOf(node)).toBeNull()
  })

  it('returns null for a detached node', () => {
    expect(scrollParentOf(null)).toBeNull()
  })
})

describe('supportsAutoPaging', () => {
  it('reports whether IntersectionObserver exists', () => {
    expect(supportsAutoPaging()).toBe(typeof IntersectionObserver !== 'undefined')
  })
})

describe('useScrollSentinel', () => {
  it('is a hook function', () => {
    expect(typeof useScrollSentinel).toBe('function')
  })
})
