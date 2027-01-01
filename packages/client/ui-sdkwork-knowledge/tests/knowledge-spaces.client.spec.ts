// @vitest-environment node
/**
 * Backend-aligned knowledge space helpers: the mode default direction, cursor
 * pagination over the app API catalog, bounded per-space mode lookup, and the
 * safe-failure fallback when a read fails.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  listAllKnowledgeSpaces,
  mapBounded,
  normalizeKnowledgeSpaceMode,
  resolveKnowledgeSpaceModes,
  type KnowledgeSpacePage,
  type KnowledgeSpacesApi,
} from '../src/client/knowledgeSpaces.ts'

describe('normalizeKnowledgeSpaceMode', () => {
  it('keeps the known modes and defaults everything else to okf_bundle', () => {
    expect(normalizeKnowledgeSpaceMode('rag')).toBe('rag')
    expect(normalizeKnowledgeSpaceMode('external')).toBe('external')
    expect(normalizeKnowledgeSpaceMode('okf_bundle')).toBe('okf_bundle')
    expect(normalizeKnowledgeSpaceMode(undefined)).toBe('okf_bundle')
    expect(normalizeKnowledgeSpaceMode(null)).toBe('okf_bundle')
    expect(normalizeKnowledgeSpaceMode('RAG')).toBe('okf_bundle')
    expect(normalizeKnowledgeSpaceMode('unknown')).toBe('okf_bundle')
  })
})

describe('listAllKnowledgeSpaces', () => {
  it('follows cursors, trims ids, deduplicates, and drops unaddressable rows', async () => {
    const pages: Record<string, KnowledgeSpacePage> = {
      '': {
        items: [
          { id: ' 11 ', name: 'Handbook', knowledgeMode: 'rag' },
          { id: '0', name: 'Zero placeholder' },
          { id: '', name: 'Blank id' },
          { id: '22', name: 'Playbook', knowledgeMode: 'okf_bundle' },
        ],
        pageInfo: { hasMore: true, nextCursor: 'page-2' },
      },
      'page-2': {
        items: [
          { id: '11', name: 'Duplicate' },
          { id: '33', name: 'External', knowledgeMode: 'external' },
        ],
        pageInfo: { hasMore: false, nextCursor: 'page-3' },
      },
    }
    const list = vi.fn(async (params?: { cursor?: string }) => pages[params?.cursor ?? '']!)
    const api: KnowledgeSpacesApi = { list }

    await expect(listAllKnowledgeSpaces(api)).resolves.toEqual([
      { id: '11', name: 'Handbook', knowledgeMode: 'rag' },
      { id: '22', name: 'Playbook', knowledgeMode: 'okf_bundle' },
      { id: '33', name: 'External', knowledgeMode: 'external' },
    ])
    expect(list).toHaveBeenCalledTimes(2)
    expect(list).toHaveBeenLastCalledWith({ pageSize: 200, cursor: 'page-2' }, undefined)
  })

  it('stops when a cursor repeats or hasMore is false', async () => {
    const repeated = vi.fn()
      .mockResolvedValueOnce({ items: [{ id: '1' }], pageInfo: { hasMore: true, nextCursor: 'same' } })
      .mockResolvedValueOnce({ items: [{ id: '2' }], pageInfo: { hasMore: true, nextCursor: 'same' } })
    await expect(listAllKnowledgeSpaces({ list: repeated })).resolves.toEqual([{ id: '1' }, { id: '2' }])
    expect(repeated).toHaveBeenCalledTimes(2)

    const hardStop = vi.fn()
      .mockResolvedValueOnce({ items: [{ id: '1' }], pageInfo: { hasMore: false, nextCursor: 'unused' } })
    await expect(listAllKnowledgeSpaces({ list: hardStop })).resolves.toEqual([{ id: '1' }])
    expect(hardStop).toHaveBeenCalledTimes(1)

    const noPageInfo = vi.fn().mockResolvedValueOnce({ items: [{ id: '1' }] })
    await expect(listAllKnowledgeSpaces({ list: noPageInfo })).resolves.toEqual([{ id: '1' }])
    expect(noPageInfo).toHaveBeenCalledTimes(1)
  })

  it('treats a client without a spaces list as an empty catalog', async () => {
    await expect(listAllKnowledgeSpaces({})).resolves.toEqual([])
  })

  it('forwards the signal and propagates an abort before or during a read', async () => {
    const preAborted = new AbortController()
    preAborted.abort()
    const list = vi.fn(async () => ({ items: [] }))
    await expect(listAllKnowledgeSpaces({ list }, preAborted.signal)).rejects.toThrow()
    expect(list).not.toHaveBeenCalled()

    const controller = new AbortController()
    const abortingList = vi.fn(async () => {
      controller.abort()
      return { items: [] }
    })
    await expect(listAllKnowledgeSpaces({ list: abortingList }, controller.signal)).rejects.toThrow()
  })
})

describe('mapBounded', () => {
  it('preserves input order and bounds concurrency', async () => {
    let active = 0
    let peak = 0
    const results = await mapBounded([5, 1, 4, 2, 3], 2, async (value) => {
      active += 1
      peak = Math.max(peak, active)
      await Promise.resolve()
      await Promise.resolve()
      active -= 1
      return value * 10
    })
    expect(results).toEqual([50, 10, 40, 20, 30])
    expect(peak).toBeLessThanOrEqual(2)
    expect(peak).toBe(2)
  })

  it('returns an empty list without running anything', async () => {
    const run = vi.fn()
    await expect(mapBounded([], 4, run)).resolves.toEqual([])
    expect(run).not.toHaveBeenCalled()
  })
})

describe('resolveKnowledgeSpaceModes', () => {
  it('reads every requested mode from one catalog pass', async () => {
    const retrieve = vi.fn()
    const api: KnowledgeSpacesApi = {
      list: async () => ({
        items: [
          { id: '7', knowledgeMode: 'rag' },
          { id: '8', knowledgeMode: 'okf_bundle' },
          { id: '9', knowledgeMode: 'external' },
          { id: '10' },
        ],
      }),
      retrieve,
    }
    const modes = await resolveKnowledgeSpaceModes(api, ['7', '8', '9', '10', '99'])
    expect(Object.fromEntries(modes)).toEqual({
      7: 'rag',
      8: 'okf_bundle',
      9: 'external',
      10: 'okf_bundle',
      99: 'okf_bundle',
    })
    expect(retrieve).toHaveBeenCalledTimes(1)
    expect(retrieve).toHaveBeenCalledWith('99', undefined)
  })

  it('treats a legacy client with no spaces API as all RAG', async () => {
    const modes = await resolveKnowledgeSpaceModes(undefined, ['7', '8'])
    expect(Object.fromEntries(modes)).toEqual({ 7: 'rag', 8: 'rag' })

    const emptyApi: KnowledgeSpacesApi = {}
    const legacy = await resolveKnowledgeSpaceModes(emptyApi, ['7'])
    expect(Object.fromEntries(legacy)).toEqual({ 7: 'rag' })
  })

  it('resolves ids missing from the list with bounded retrieve lookups and defaults failures', async () => {
    const retrieve = vi.fn(async (spaceId: string) => {
      if (spaceId === 'bad') throw new Error('read failed')
      return { id: spaceId, knowledgeMode: spaceId === '8' ? 'rag' : 'external' }
    })
    const api: KnowledgeSpacesApi = {
      list: async () => ({ items: [] }),
      retrieve,
    }
    const modes = await resolveKnowledgeSpaceModes(api, ['7', '8', 'bad'])
    expect(Object.fromEntries(modes)).toEqual({
      7: 'external',
      8: 'rag',
      bad: 'okf_bundle',
    })
    expect(retrieve).toHaveBeenCalledTimes(3)
  })

  it('falls back to per-space reads when the list call fails', async () => {
    const retrieve = vi.fn(async (spaceId: string) => ({ id: spaceId, knowledgeMode: 'rag' }))
    const api: KnowledgeSpacesApi = {
      list: async () => { throw new Error('list unavailable') },
      retrieve,
    }
    const modes = await resolveKnowledgeSpaceModes(api, ['7'])
    expect(Object.fromEntries(modes)).toEqual({ 7: 'rag' })
    expect(retrieve).toHaveBeenCalledWith('7', undefined)
  })

  it('defaults to okf_bundle when neither the list nor retrieve can resolve an id', async () => {
    const api: KnowledgeSpacesApi = {
      list: async () => { throw new Error('list unavailable') },
    }
    const modes = await resolveKnowledgeSpaceModes(api, ['7'])
    expect(Object.fromEntries(modes)).toEqual({ 7: 'okf_bundle' })
  })

  it('caps concurrent per-space lookups at 4', async () => {
    let active = 0
    let peak = 0
    const ids = Array.from({ length: 11 }, (_, index) => String(index + 1))
    const api: KnowledgeSpacesApi = {
      list: async () => ({ items: [] }),
      retrieve: async (spaceId: string) => {
        active += 1
        peak = Math.max(peak, active)
        await Promise.resolve()
        await Promise.resolve()
        active -= 1
        return { id: spaceId, knowledgeMode: 'rag' }
      },
    }
    const modes = await resolveKnowledgeSpaceModes(api, ids)
    expect(modes.size).toBe(ids.length)
    expect(peak).toBeLessThanOrEqual(4)
    expect(peak).toBe(4)
  })

  it('rethrows an abort raised during the list or a retrieve', async () => {
    const listController = new AbortController()
    const abortingList: KnowledgeSpacesApi = {
      list: async () => {
        listController.abort()
        throw new Error('aborted')
      },
      retrieve: async () => ({ knowledgeMode: 'rag' }),
    }
    await expect(resolveKnowledgeSpaceModes(abortingList, ['7'], listController.signal)).rejects.toThrow('aborted')

    const retrieveController = new AbortController()
    const abortingRetrieve: KnowledgeSpacesApi = {
      list: async () => ({ items: [] }),
      retrieve: async () => {
        retrieveController.abort()
        throw new Error('aborted during retrieve')
      },
    }
    await expect(resolveKnowledgeSpaceModes(abortingRetrieve, ['7'], retrieveController.signal))
      .rejects.toThrow('aborted during retrieve')
  })

  it('ignores blank, zero, and duplicate ids and skips the catalog when none remain', async () => {
    const list = vi.fn(async () => ({ items: [] }))
    const modes = await resolveKnowledgeSpaceModes({ list }, ['  ', '0', ''])
    expect(modes.size).toBe(0)
    expect(list).not.toHaveBeenCalled()
  })

  it('uses list rows only for the requested ids', async () => {
    const retrieve = vi.fn()
    const api: KnowledgeSpacesApi = {
      list: async () => ({
        items: [
          { id: '7', knowledgeMode: 'rag' },
          { id: '8', knowledgeMode: 'rag' },
        ],
      }),
      retrieve,
    }
    const modes = await resolveKnowledgeSpaceModes(api, ['7'])
    expect(Object.fromEntries(modes)).toEqual({ 7: 'rag' })
  })
})
