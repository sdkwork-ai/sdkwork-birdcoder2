import { describe, expect, it, vi } from 'vitest'
import {
  createKnowledgeBaseCatalog,
  KNOWLEDGE_TOP_K,
  listKnowledgeBaseRecords,
  type KnowledgeBaseAppClient,
  type KnowledgeBaseRecord,
} from '../src/client/knowledgeCatalog.ts'
import type { KnowledgeSpacePage } from '../src/client/knowledgeSpaces.ts'

/** Fake generated client recording every retrieval request. */
function client(hits: readonly { title?: string; content?: string }[] = []) {
  const create = vi.fn(async () => ({ hits }))
  const value: KnowledgeBaseAppClient = { knowledge: { retrievals: { create } } }
  return { value, create }
}

const records: readonly KnowledgeBaseRecord[] = [
  { id: '11', name: 'Team Handbook', type: 'team', count: 12 },
  { id: '0', name: 'Broken zero id', type: 'team' },
  { id: ' 22 ', name: '  Personal Notes  ', type: 'personal' },
  { id: '33', name: '', type: 'team' },
  { id: '', name: 'No id', type: 'team' },
  { id: '44', name: 'Unknown group', type: 'circle' },
  { id: '55', name: 'Negative count', type: 'personal', count: -1 },
  { id: '66', name: 'Non numeric count', type: 'team', count: Number.NaN },
  { id: '77', name: 'Placeholder count', type: 'team', count: 0 },
]

describe('knowledge base catalog listing', () => {
  it('keeps selectable rows in application order and drops unusable entries', async () => {
    const catalog = createKnowledgeBaseCatalog({
      listBases: async () => records,
      client: () => client().value,
    })
    await expect(catalog.list(new AbortController().signal)).resolves.toEqual([
      { id: '11', name: 'Team Handbook', kind: 'team', documentCount: 12 },
      { id: '22', name: 'Personal Notes', kind: 'personal' },
      { id: '55', name: 'Negative count', kind: 'personal' },
      { id: '66', name: 'Non numeric count', kind: 'team' },
      { id: '77', name: 'Placeholder count', kind: 'team' },
    ])
  })

  it('preserves a knowledge mode reported by the selection projection', async () => {
    const catalog = createKnowledgeBaseCatalog({
      listBases: async () => [
        { id: '11', name: 'Handbook', type: 'team', knowledgeMode: 'rag' },
        { id: '12', name: 'Playbook', type: 'team', knowledgeMode: 'okf_bundle' },
      ],
      client: () => client().value,
    })
    await expect(catalog.list(new AbortController().signal)).resolves.toEqual([
      { id: '11', name: 'Handbook', kind: 'team', knowledgeMode: 'rag' },
      { id: '12', name: 'Playbook', kind: 'team', knowledgeMode: 'okf_bundle' },
    ])
  })

  it('rejects without waiting when the caller already aborted', async () => {
    const listBases = vi.fn(async () => records)
    const catalog = createKnowledgeBaseCatalog({ listBases, client: () => client().value })
    const controller = new AbortController()
    controller.abort()
    await expect(catalog.list(controller.signal)).rejects.toThrow()
    expect(listBases).not.toHaveBeenCalled()
  })

  it('rejects when the caller aborts while the projection is loading', async () => {
    const controller = new AbortController()
    const catalog = createKnowledgeBaseCatalog({
      listBases: async () => {
        controller.abort()
        return records
      },
      client: () => client().value,
    })
    await expect(catalog.list(controller.signal)).rejects.toThrow()
  })
})

describe('knowledge base catalog retrieval', () => {
  it('skips the request for a blank query or no selected space', async () => {
    const fake = client()
    const catalog = createKnowledgeBaseCatalog({ listBases: async () => [], client: () => fake.value })
    const signal = new AbortController().signal
    await expect(catalog.retrieve('   ', ['11'], signal)).resolves.toEqual([])
    await expect(catalog.retrieve('how do we deploy?', [], signal)).resolves.toEqual([])
    expect(fake.create).not.toHaveBeenCalled()
  })

  it('maps usable hits, drops blank ones, and bounds the result', async () => {
    const hits = Array.from({ length: KNOWLEDGE_TOP_K + 2 }, (_, index) => ({
      title: `Title ${index}`,
      content: `Content ${index}`,
    }))
    const fake = client([{ title: '  ' }, ...hits])
    const catalog = createKnowledgeBaseCatalog({ listBases: async () => [], client: () => fake.value })
    const signal = new AbortController().signal

    const excerpts = await catalog.retrieve('deploy steps', ['11', '22'], signal)

    expect(excerpts).toHaveLength(KNOWLEDGE_TOP_K)
    expect(excerpts[0]).toEqual({ title: 'Title 0', content: 'Content 0' })
    expect(fake.create).toHaveBeenCalledWith({
      query: 'deploy steps',
      bindings: [
        { spaceId: '11', priority: 0, topK: KNOWLEDGE_TOP_K },
        { spaceId: '22', priority: 0, topK: KNOWLEDGE_TOP_K },
      ],
      topK: KNOWLEDGE_TOP_K,
      includeCitations: true,
      includeTrace: false,
    }, { signal })
  })

  it('tolerates a result frame without hits', async () => {
    const create = vi.fn(async () => ({}))
    const catalog = createKnowledgeBaseCatalog({
      listBases: async () => [],
      client: () => ({ knowledge: { retrievals: { create } } }),
    })
    await expect(catalog.retrieve('anything', ['11'], new AbortController().signal)).resolves.toEqual([])
  })

  it('trims and deduplicates selected space ids before retrieval', async () => {
    const fake = client([{ title: 'Title', content: 'Content' }])
    const catalog = createKnowledgeBaseCatalog({ listBases: async () => [], client: () => fake.value })
    const signal = new AbortController().signal

    await catalog.retrieve('deploy steps', [' 11 ', '22', '11', '  '], signal)

    expect(fake.create).toHaveBeenCalledWith(expect.objectContaining({
      bindings: [
        { spaceId: '11', priority: 0, topK: KNOWLEDGE_TOP_K },
        { spaceId: '22', priority: 0, topK: KNOWLEDGE_TOP_K },
      ],
    }), { signal })
  })

  it('propagates an abort raised while the request is in flight', async () => {
    const controller = new AbortController()
    const create = vi.fn(async () => {
      controller.abort()
      return { hits: [] }
    })
    const catalog = createKnowledgeBaseCatalog({
      listBases: async () => [],
      client: () => ({ knowledge: { retrievals: { create } } }),
    })
    await expect(catalog.retrieve('anything', ['11'], controller.signal)).rejects.toThrow()
  })
})

describe('knowledge base document catalog', () => {
  const bases: readonly KnowledgeBaseRecord[] = [
    { id: '11', name: 'Team Handbook', type: 'team' },
    { id: '22', name: 'Personal Notes', type: 'personal' },
  ]

  it('lists ready documents across spaces and pages with their space names', async () => {
    const list = vi.fn(async ({ spaceId, cursor }: { spaceId: string; cursor?: string }) => {
      if (spaceId === '11' && cursor === undefined) {
        return {
          items: [
            { id: 'd1', title: '  Handbook  ', spaceId, contentState: 'ready', mimeType: 'text/markdown' },
            { id: 'd2', title: 'Draft', spaceId, contentState: 'draft' },
            { id: 'd3', title: ' ', spaceId, contentState: 'ready' },
          ],
          pageInfo: { hasMore: true, nextCursor: 'next-11' },
        }
      }
      if (spaceId === '11') {
        return {
          items: [{ id: 'd1', title: 'Duplicate', spaceId }, { id: 'd4', title: 'Notes', spaceId }],
          pageInfo: { hasMore: false, nextCursor: null },
        }
      }
      return {
        items: [{ id: 'd5', title: 'Private', spaceId, contentState: 'ready', mimeType: null }],
        pageInfo: { hasMore: false },
      }
    })
    const value: KnowledgeBaseAppClient = {
      knowledge: {
        retrievals: { create: vi.fn(async () => ({ hits: [] })) },
        documents: {
          list,
          retrieve: vi.fn(),
          content: { list: vi.fn() },
        },
      },
    }
    const catalog = createKnowledgeBaseCatalog({ listBases: async () => bases, client: () => value })
    const signal = new AbortController().signal

    await expect(catalog.listDocuments(signal)).resolves.toEqual([
      {
        id: 'd1', title: 'Handbook', spaceId: '11', spaceName: 'Team Handbook', spaceKind: 'team',
        mimeType: 'text/markdown',
      },
      { id: 'd4', title: 'Notes', spaceId: '11', spaceName: 'Team Handbook', spaceKind: 'team' },
      { id: 'd5', title: 'Private', spaceId: '22', spaceName: 'Personal Notes', spaceKind: 'personal' },
    ])
    expect(list).toHaveBeenCalledWith({ spaceId: '11', pageSize: 100 }, { signal })
    expect(list).toHaveBeenCalledWith({ spaceId: '11', pageSize: 100, cursor: 'next-11' }, { signal })
    expect(list).toHaveBeenCalledWith({ spaceId: '22', pageSize: 100 }, { signal })
  })

  it('reads a document and its Markdown body', async () => {
    const retrieve = vi.fn(async () => ({
      id: 'd1', title: 'Handbook', spaceId: '11', contentState: 'ready',
    }))
    const list = vi.fn(async () => ({ contentMarkdown: '# Handbook\n\nBody' }))
    const value: KnowledgeBaseAppClient = {
      knowledge: {
        retrievals: { create: vi.fn(async () => ({ hits: [] })) },
        documents: { list: vi.fn(), retrieve, content: { list } },
      },
    }
    const catalog = createKnowledgeBaseCatalog({ listBases: async () => bases, client: () => value })
    const signal = new AbortController().signal

    await expect(catalog.readDocument('d1', signal)).resolves.toEqual({
      id: 'd1', title: 'Handbook', markdown: '# Handbook\n\nBody',
    })
    expect(retrieve).toHaveBeenCalledWith('d1', { signal })
    expect(list).toHaveBeenCalledWith('d1', { signal })
  })

  it('rejects document operations when the generated client has no documents API', async () => {
    const catalog = createKnowledgeBaseCatalog({
      listBases: async () => bases,
      client: () => client().value,
    })
    const signal = new AbortController().signal
    await expect(catalog.listDocuments(signal)).rejects.toThrow('documents API is unavailable')
    await expect(catalog.readDocument('d1', signal)).rejects.toThrow('documents API is unavailable')
  })
})

describe('knowledge base backend space catalog', () => {
  it('projects active spaces with scope groups and normalized modes across pages', async () => {
    const pages: Record<string, KnowledgeSpacePage> = {
      '': {
        items: [
          { id: ' 11 ', name: ' Handbook ', scope: 'team', status: 'active', knowledgeMode: 'rag' },
          { id: '12', name: 'Playbook', scope: 'public', status: 'active', knowledgeMode: 'okf_bundle' },
          { id: '13', name: 'Shared', scope: 'enterprise', status: 'active' },
          { id: '14', name: 'Private', scope: 'personal', status: 'active', knowledgeMode: 'external' },
          { id: '15', name: 'Default scope', status: null },
          { id: '16', name: 'Archived', scope: 'team', status: 'archived' },
          { id: '17', name: 'Provisioning', scope: 'team', status: 'provisioning' },
          { id: '18', name: 'Deleted', scope: 'team', status: 'deleted' },
          { id: '0', name: 'Zero id', scope: 'team', status: 'active' },
          { id: '19', name: '  ', scope: 'team', status: 'active' },
          { id: '', name: 'No id', scope: 'team', status: 'active' },
        ],
        pageInfo: { hasMore: true, nextCursor: 'page-2' },
      },
      'page-2': {
        items: [
          { id: '11', name: 'Duplicate', scope: 'team', status: 'active' },
          { id: '20', name: 'Unknown mode', scope: 'team', status: 'active', knowledgeMode: 'novel' },
        ],
        pageInfo: { hasMore: false },
      },
    }
    const list = vi.fn(async (params?: { cursor?: string }) => pages[params?.cursor ?? '']!)
    const value: KnowledgeBaseAppClient = {
      knowledge: {
        retrievals: { create: vi.fn(async () => ({ hits: [] })) },
        spaces: { list },
      },
    }
    const signal = new AbortController().signal

    await expect(listKnowledgeBaseRecords(value, signal)).resolves.toEqual([
      { id: '11', name: 'Handbook', type: 'team', knowledgeMode: 'rag' },
      { id: '12', name: 'Playbook', type: 'team', knowledgeMode: 'okf_bundle' },
      { id: '13', name: 'Shared', type: 'team' },
      { id: '14', name: 'Private', type: 'personal', knowledgeMode: 'external' },
      { id: '15', name: 'Default scope', type: 'personal' },
      { id: '20', name: 'Unknown mode', type: 'team', knowledgeMode: 'okf_bundle' },
    ])
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('returns no backend records when the generated client has no spaces API', async () => {
    await expect(listKnowledgeBaseRecords(client().value)).resolves.toEqual([])
  })

  it('propagates an abort raised during the backend catalog read', async () => {
    const controller = new AbortController()
    const value: KnowledgeBaseAppClient = {
      knowledge: {
        retrievals: { create: vi.fn(async () => ({ hits: [] })) },
        spaces: {
          list: async () => {
            controller.abort()
            return { items: [{ id: '11', name: 'Handbook', status: 'active' }] }
          },
        },
      },
    }
    await expect(listKnowledgeBaseRecords(value, controller.signal)).rejects.toThrow()
  })
})
