// @vitest-environment jsdom
/**
 * Collections store semantics: capture, listing, filtering, deletion and the
 * composer-entry default. The remote port is a fake so the spec asserts the
 * store's own behavior rather than the generated client's transport.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createCollectionsStore,
  type CollectionsActions,
  type CollectionsStore,
} from '../src/client/store.ts'
import type {
  CollectionItemPage,
  CollectionItemView,
  CollectionTagCountView,
  CollectionsPort,
  CreateCollectionItemInput,
  ListCollectionItemsQuery,
  PromptVersion,
  PromptVersionSummary as PromptVersionSummaryView,
} from '../src/client/collectionsPort.ts'

/**
 * Build one stored item.
 * @param overrides - fields to replace.
 * @returns the item view.
 */
function item(overrides: Partial<CollectionItemView> = {}): CollectionItemView {
  const kind = overrides.kind ?? 'prompt'
  return {
    id: 'clc_1',
    kind,
    title: 'Summarize the diff',
    textContent: 'Summarize the diff',
    ...(kind === 'prompt' ? { activePromptVersionNumber: 1 } : {}),
    tags: [],
    source: 'manual',
    version: 1,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  }
}

/**
 * Build a fake port over an in-memory item list.
 * @param seed - items the port already holds.
 * @returns the fake port and the call log.
 */
function fakePort(seed: readonly CollectionItemView[] = []): CollectionsPort & {
  calls: {
    list: ListCollectionItemsQuery[]
    created: CreateCollectionItemInput[]
    updated: {
      collectionId: string
      patch: { title?: string; textContent?: string; tags?: string[]; expectedVersion?: number }
    }[]
    removed: string[]
    listTags: number
    versionsCreated: {
      collectionId: string
      input: { textContent: string; title?: string; tags?: string[]; expectedVersion?: number }
    }[]
    versionsActivated: { collectionId: string; versionNumber: number; expectedVersion?: number }[]
  }
} {
  const calls = {
    list: [] as ListCollectionItemsQuery[],
    created: [] as CreateCollectionItemInput[],
    updated: [] as {
      collectionId: string
      patch: { title?: string; textContent?: string; tags?: string[]; expectedVersion?: number }
    }[],
    removed: [] as string[],
    listTags: 0,
    versionsCreated: [] as {
      collectionId: string
      input: { textContent: string; title?: string; tags?: string[]; expectedVersion?: number }
    }[],
    versionsActivated: [] as { collectionId: string; versionNumber: number; expectedVersion?: number }[],
  }
  let items = [...seed]
  const versions = new Map<string, (PromptVersion & { versionNumber: number })[]>()
  const ensureVersions = (entry: CollectionItemView): (PromptVersion & { versionNumber: number })[] => {
    let list = versions.get(entry.id)
    if (list === undefined) {
      list = [{
        versionNumber: entry.activePromptVersionNumber ?? 1,
        textContent: entry.textContent ?? '',
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      }]
      versions.set(entry.id, list)
    }
    return list
  }
  const versionSummaries = (entry: CollectionItemView): PromptVersionSummaryView[] =>
    ensureVersions(entry)
      .map(version => ({
        versionNumber: version.versionNumber,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
      }))
      .sort((left, right) => right.versionNumber - left.versionNumber)

  const page = (query: ListCollectionItemsQuery): CollectionItemPage => {
    const needle = query.q?.trim().toLowerCase() ?? ''
    return {
      items: items.filter(candidate =>
        (query.kind === undefined || candidate.kind === query.kind)
        && (query.tags === undefined || query.tags.every(tag => candidate.tags.includes(tag)))
        && (needle === ''
          || candidate.title.toLowerCase().includes(needle)
          || (candidate.textContent?.toLowerCase().includes(needle) ?? false))),
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 20,
      hasMore: false,
    }
  }

  return {
    calls,
    list: vi.fn(async (query: ListCollectionItemsQuery) => {
      calls.list.push(query)
      return page(query)
    }),
    create: vi.fn(async (input: CreateCollectionItemInput) => {
      calls.created.push(input)
      // The real service returns the item already stored for a repeated source
      // message, so the fake does the same; a store that assumed a fresh row
      // would then be caught by the duplication cases below.
      const existing = input.sourceMessageId === undefined
        ? undefined
        : items.find(entry => entry.sourceMessageId === input.sourceMessageId)
      if (existing !== undefined) return existing
      const created = item({
        id: `clc_${items.length + 1}`,
        kind: input.kind,
        title: input.title ?? input.textContent ?? '',
        textContent: input.textContent,
        tags: input.tags ?? [],
        source: input.source,
        sourceMessageId: input.sourceMessageId,
      })
      items = [created, ...items]
      return created
    }),
    retrieve: vi.fn(async (collectionId: string) => items.find(entry => entry.id === collectionId) ?? item()),
    update: vi.fn(async (
      collectionId: string,
      patch: { title?: string; textContent?: string; tags?: string[]; expectedVersion?: number },
    ) => {
      calls.updated.push({ collectionId, patch })
      const current = items.find(entry => entry.id === collectionId) ?? item({ id: collectionId })
      const updated = {
        ...current,
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.textContent === undefined ? {} : { textContent: patch.textContent }),
        ...(patch.tags === undefined ? {} : { tags: patch.tags }),
        version: current.version + 1,
        updatedAt: current.updatedAt + 1_000,
      }
      if (updated.kind === 'prompt' && patch.textContent !== undefined) {
        versions.set(collectionId, ensureVersions(current).map(version =>
          version.versionNumber === updated.activePromptVersionNumber
            ? { ...version, textContent: patch.textContent ?? '', updatedAt: updated.updatedAt }
            : version))
      }
      items = items.map(entry => (entry.id === collectionId ? updated : entry))
      return updated
    }),
    listPromptVersions: vi.fn(async (collectionId: string) => {
      const current = items.find(entry => entry.id === collectionId) ?? item({ id: collectionId })
      return { items: versionSummaries(current), page: 1, pageSize: 200, hasMore: false }
    }),
    retrievePromptVersion: vi.fn(async (collectionId: string, versionNumber: number): Promise<PromptVersion> => {
      const current = items.find(entry => entry.id === collectionId) ?? item({ id: collectionId })
      const version = ensureVersions(current).find(entry => entry.versionNumber === versionNumber)
      if (version === undefined) throw new Error('prompt version not found')
      return { ...version }
    }),
    createPromptVersion: vi.fn(async (
      collectionId: string,
      input: { textContent: string; title?: string; tags?: string[]; expectedVersion?: number },
    ) => {
      calls.versionsCreated.push({ collectionId, input })
      const current = items.find(entry => entry.id === collectionId) ?? item({ id: collectionId })
      if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
        throw new Error('version conflict')
      }
      const list = ensureVersions(current)
      const nextNumber = Math.max(...list.map(version => version.versionNumber)) + 1
      const updated = {
        ...current,
        ...(input.title === undefined ? {} : { title: input.title }),
        textContent: input.textContent,
        ...(input.tags === undefined ? {} : { tags: input.tags }),
        activePromptVersionNumber: nextNumber,
        version: current.version + 1,
        updatedAt: current.updatedAt + 1_000,
      }
      const summary = { versionNumber: nextNumber, createdAt: updated.updatedAt, updatedAt: updated.updatedAt }
      versions.set(collectionId, [...list, { ...summary, textContent: input.textContent }])
      items = items.map(entry => (entry.id === collectionId ? updated : entry))
      return { item: updated, version: summary }
    }),
    activatePromptVersion: vi.fn(async (
      collectionId: string,
      versionNumber: number,
      input: { expectedVersion?: number },
    ) => {
      calls.versionsActivated.push({
        collectionId,
        versionNumber,
        ...(input.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion }),
      })
      const current = items.find(entry => entry.id === collectionId) ?? item({ id: collectionId })
      if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
        throw new Error('version conflict')
      }
      const target = ensureVersions(current).find(version => version.versionNumber === versionNumber)
      if (target === undefined) throw new Error('prompt version not found')
      const updated = {
        ...current,
        textContent: target.textContent,
        activePromptVersionNumber: versionNumber,
        version: current.version + 1,
        updatedAt: current.updatedAt + 1_000,
      }
      items = items.map(entry => (entry.id === collectionId ? updated : entry))
      return {
        item: updated,
        version: {
          versionNumber: target.versionNumber,
          createdAt: target.createdAt,
          updatedAt: target.updatedAt,
        },
      }
    }),
    listTags: vi.fn(async (): Promise<CollectionTagCountView[]> => {
      calls.listTags += 1
      const counts = new Map<string, number>()
      for (const entry of items) {
        for (const tag of entry.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
      return [...counts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((left, right) => right.count - left.count || left.tag.localeCompare(right.tag))
    }),
    remove: vi.fn(async (collectionId: string) => {
      calls.removed.push(collectionId)
      items = items.filter(entry => entry.id !== collectionId)
    }),
    check: vi.fn(async (ids: readonly string[]) =>
      new Set(ids.filter(id => items.some(entry => entry.id === id)))),
  }
}

/**
 * Read the store's actions with a narrowed type for assertions.
 * @param store - the store handle.
 * @returns its action surface.
 */
function actionsOf(store: CollectionsStore): CollectionsActions {
  return store.actions
}

describe('collections store', () => {
  beforeEach(() => { globalThis.localStorage.clear() })

  it('starts with the composer entry hidden', () => {
    const store = createCollectionsStore({ port: fakePort() })
    expect(store.getSnapshot().showInComposer).toBe(false)
  })

  it('stays hidden when a corrupt preference is stored', () => {
    globalThis.localStorage.setItem('dsh.ui-sdkwork-collections.composer-entry', 'yes')
    const store = createCollectionsStore({ port: fakePort() })
    expect(store.getSnapshot().showInComposer).toBe(false)
    globalThis.localStorage.clear()
  })

  it('persists the composer entry once enabled', () => {
    globalThis.localStorage.clear()
    const store = createCollectionsStore({ port: fakePort() })
    actionsOf(store).setShowInComposer(true)

    expect(store.getSnapshot().showInComposer).toBe(true)
    expect(globalThis.localStorage.getItem('dsh.ui-sdkwork-collections.composer-entry')).toBe('true')

    // A fresh store over the same profile reads the stored choice.
    const reloaded = createCollectionsStore({ port: fakePort() })
    expect(reloaded.getSnapshot().showInComposer).toBe(true)
    globalThis.localStorage.clear()
  })

  it('loads the first page and records its availability', async () => {
    const store = createCollectionsStore({ port: fakePort([item()]) })
    await store.actions.reload()

    expect(store.getSnapshot().items).toHaveLength(1)
    expect(store.getSnapshot().page).toBe(1)
    expect(store.getSnapshot().loading).toBe(false)
  })

  it('requests the kind a facet implies', async () => {
    const port = fakePort([item(), item({ id: 'clc_2', kind: 'link', title: 'Site' })])
    const store = createCollectionsStore({ port })

    await store.actions.setFacet('link')

    expect(port.calls.list.at(-1)?.kind).toBe('link')
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_2'])
  })

  it('keeps the previous list when a load fails', async () => {
    const port = fakePort([item()])
    port.list = vi.fn(async () => { throw new Error('network down') })
    const store = createCollectionsStore({ port })

    await store.actions.reload()

    expect(store.getSnapshot().error).toBe('network down')
    expect(store.getSnapshot().loading).toBe(false)
  })

  it('captures a message and paints it saved', async () => {
    const port = fakePort()
    const store = createCollectionsStore({ port })

    const created = await store.actions.saveMessage({
      sourceMessageId: 'msg-7',
      text: 'Explain the proposal',
      sourceConversationId: 'conv-1',
    })

    expect(port.calls.created).toEqual([{
      kind: 'prompt',
      source: 'conversation',
      textContent: 'Explain the proposal',
      sourceMessageId: 'msg-7',
      sourceConversationId: 'conv-1',
    }])
    expect(created.sourceMessageId).toBe('msg-7')
    expect(store.getSnapshot().savedIds.has(created.id)).toBe(true)
    expect(store.getSnapshot().items[0]?.id).toBe(created.id)
  })

  it('does not duplicate the row when the same message is saved twice', async () => {
    // A double-clicked save returns the item the server already holds, so the
    // list must keep one row instead of prepending the same item again.
    const port = fakePort()
    const store = createCollectionsStore({ port })

    const first = await store.actions.saveMessage({ sourceMessageId: 'msg-8', text: 'Kept once' })
    const second = await store.actions.saveMessage({ sourceMessageId: 'msg-8', text: 'Kept once' })

    expect(second.id).toBe(first.id)
    expect(store.getSnapshot().items).toHaveLength(1)
    expect(store.getSnapshot().items[0]?.id).toBe(first.id)
  })

  it('collapses a row the list already holds into one entry', async () => {
    // The list was loaded before the capture, so the server answers with an
    // item the store can already see; that row is refreshed in place.
    const existing = item({ id: 'clc_5', sourceMessageId: 'msg-5', version: 2 })
    const port = fakePort([existing])
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    await store.actions.saveMessage({ sourceMessageId: 'msg-5', text: 'Summarize the diff' })

    const ids = store.getSnapshot().items.map(entry => entry.id)
    expect(ids).toEqual(['clc_5'])
    expect(store.getSnapshot().items[0]?.version).toBe(2)
  })

  it('reports an already captured message as saved', async () => {
    const port = fakePort([item({ id: 'clc_9', sourceMessageId: 'msg-9' })])
    const store = createCollectionsStore({ port })

    await expect(store.actions.isMessageSaved('msg-9')).resolves.toBe(true)
    await expect(store.actions.isMessageSaved('msg-missing')).resolves.toBe(false)
  })

  it('drops a removed item from the list and the saved set', async () => {
    const port = fakePort([item({ id: 'clc_1' }), item({ id: 'clc_2' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')

    await store.actions.remove('clc_1')

    expect(port.calls.removed).toEqual(['clc_1'])
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_2'])
    expect(store.getSnapshot().openId).toBeUndefined()
  })

  it('saves an inline edit with the loaded version and refreshes the row', async () => {
    const port = fakePort([item({ id: 'clc_1' }), item({ id: 'clc_2', title: 'Other', version: 3 })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    const updated = await store.actions.updateItem('clc_2', {
      title: 'Retitled',
      textContent: 'New body',
    })

    expect(port.calls.updated).toEqual([{
      collectionId: 'clc_2',
      patch: { title: 'Retitled', textContent: 'New body', expectedVersion: 3 },
    }])
    expect(updated.version).toBe(4)
    expect(store.getSnapshot().items).toHaveLength(2)
    // Only the edited row is replaced; the list keeps the order it had.
    expect(store.getSnapshot().items[0]?.id).toBe('clc_1')
    expect(store.getSnapshot().items[1]).toBe(updated)
  })

  it('updates a title without sending a body', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'Body' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    await store.actions.updateItem('clc_1', { title: 'Only the title' })

    expect(port.calls.updated[0]?.patch).toEqual({ title: 'Only the title', expectedVersion: 1 })
    expect(store.getSnapshot().items[0]?.textContent).toBe('Body')
  })

  it('loads prompt versions on open, creates a version and switches snapshots through the port', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'First body' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')
    await vi.waitFor(() => { expect(store.getSnapshot().promptVersions).toHaveLength(1) })
    expect(store.getSnapshot().promptVersions?.[0]).toMatchObject({
      versionNumber: 1,
      createdAt: 1_700_000_000_000,
    })

    const second = await store.actions.createPromptVersion('clc_1', {
      title: 'Prompt v2',
      textContent: 'Second body',
      tags: ['v2'],
    })
    expect(port.calls.versionsCreated).toEqual([{
      collectionId: 'clc_1',
      input: {
        title: 'Prompt v2',
        textContent: 'Second body',
        tags: ['v2'],
        expectedVersion: 1,
      },
    }])
    expect(second).toMatchObject({
      title: 'Prompt v2',
      textContent: 'Second body',
      activePromptVersionNumber: 2,
      version: 2,
    })
    expect(store.getSnapshot().promptVersions?.map(version => version.versionNumber)).toEqual([2, 1])

    const restored = await store.actions.switchPromptVersion('clc_1', 1)
    expect(port.calls.versionsActivated).toEqual([{
      collectionId: 'clc_1',
      versionNumber: 1,
      expectedVersion: second.version,
    }])
    expect(restored).toMatchObject({
      textContent: 'First body',
      activePromptVersionNumber: 1,
      version: 3,
    })
    expect(store.getSnapshot().promptVersions?.map(version => version.versionNumber)).toEqual([2, 1])

    // Selecting the already-active version does not issue another activation.
    const unchanged = await store.actions.switchPromptVersion('clc_1', 1)
    expect(unchanged).toBe(restored)
    expect(port.calls.versionsActivated).toHaveLength(1)
  })

  it('keeps the active prompt version summary updated after an inline edit', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'First body' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')
    await vi.waitFor(() => { expect(store.getSnapshot().promptVersions).toHaveLength(1) })

    await store.actions.createPromptVersion('clc_1', { title: 'Prompt', textContent: 'Second body' })
    const edited = await store.actions.updateItem('clc_1', {
      title: 'Prompt',
      textContent: 'Second body edited',
    })

    expect(edited.textContent).toBe('Second body edited')
    expect(store.getSnapshot().promptVersions?.map(version => version.versionNumber)).toEqual([2, 1])
    expect(store.getSnapshot().promptVersions?.[0]?.updatedAt).toBe(edited.updatedAt)
  })

  it('keeps the previous prompt version state when creating a version fails remotely', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'First body' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')
    await vi.waitFor(() => { expect(store.getSnapshot().promptVersions).toHaveLength(1) })
    port.createPromptVersion = vi.fn(async () => { throw new Error('conflict') })

    await expect(store.actions.createPromptVersion('clc_1', {
      title: 'Prompt',
      textContent: 'Second body',
    })).rejects.toThrow('conflict')
    expect(store.getSnapshot().items[0]?.activePromptVersionNumber).toBe(1)
    expect(store.getSnapshot().items[0]?.textContent).toBe('First body')
    expect(store.getSnapshot().promptVersions?.map(version => version.versionNumber)).toEqual([1])
  })

  it('offers versions only for prompts and requires a loaded item', async () => {
    const port = fakePort([item({ id: 'clc_link', kind: 'link', url: 'https://example.com' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_link')

    expect(store.getSnapshot().promptVersions).toBeUndefined()
    await expect(store.actions.createPromptVersion('clc_link', { title: 'Link', textContent: 'x' }))
      .rejects.toThrow('only prompts keep versions')
    await expect(store.actions.createPromptVersion('clc_missing', { title: 'Missing' }))
      .rejects.toThrow('no longer loaded')
    await expect(store.actions.switchPromptVersion('clc_link', 1))
      .rejects.toThrow('only prompts keep versions')
    await expect(store.actions.switchPromptVersion('clc_missing', 1))
      .rejects.toThrow('no longer loaded')
  })

  it('rejects switching to a version that is not available', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'First body' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')
    await vi.waitFor(() => { expect(store.getSnapshot().promptVersions).toHaveLength(1) })

    await expect(store.actions.switchPromptVersion('clc_1', 9))
      .rejects.toThrow('prompt version not found')
    expect(store.getSnapshot().items[0]?.activePromptVersionNumber).toBe(1)
  })

  it('clears open prompt versions when the item is removed', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'First body' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')
    await vi.waitFor(() => { expect(store.getSnapshot().promptVersions).toHaveLength(1) })

    await store.actions.remove('clc_1')

    expect(port.calls.removed).toEqual(['clc_1'])
    expect(store.getSnapshot().promptVersions).toBeUndefined()
  })

  it('loads the fresh version list for a duplicated prompt copy', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'Body' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    await store.actions.duplicateItem('clc_1')
    await vi.waitFor(() => { expect(store.getSnapshot().promptVersions).toHaveLength(1) })

    expect(store.getSnapshot().promptVersions?.[0]?.versionNumber).toBe(1)
  })

  it('reports a version-list failure and retries the open prompt history', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'First body' })])
    const listVersions = port.listPromptVersions
    let failOnce = true
    port.listPromptVersions = vi.fn(async (collectionId, query) => {
      if (failOnce) {
        failOnce = false
        throw new Error('network down')
      }
      return listVersions(collectionId, query)
    })
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')
    await vi.waitFor(() => {
      expect(store.getSnapshot().promptVersionsLoading).toBe(false)
      expect(store.getSnapshot().promptVersionsError).toBe('network down')
    })
    expect(store.getSnapshot().promptVersions).toBeUndefined()

    await store.actions.reloadPromptVersions()

    expect(store.getSnapshot().promptVersionsError).toBeUndefined()
    expect(store.getSnapshot().promptVersions).toHaveLength(1)
  })

  it('loads every page of prompt version summaries', async () => {
    const port = fakePort([item({ id: 'clc_1', textContent: 'First body' })])
    const listVersions = vi.fn(async (_collectionId: string, query: { page?: number; pageSize?: number }) => {
      if ((query.page ?? 1) === 1) {
        return {
          items: [
            { versionNumber: 3, createdAt: 3, updatedAt: 3 },
            { versionNumber: 2, createdAt: 2, updatedAt: 2 },
          ],
          page: 1,
          pageSize: query.pageSize ?? 200,
          hasMore: true,
        }
      }
      return {
        items: [{ versionNumber: 1, createdAt: 1, updatedAt: 1 }],
        page: 2,
        pageSize: query.pageSize ?? 200,
        hasMore: false,
      }
    })
    port.listPromptVersions = listVersions
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')
    await vi.waitFor(() => { expect(store.getSnapshot().promptVersions).toHaveLength(3) })

    expect(store.getSnapshot().promptVersions?.map(version => version.versionNumber)).toEqual([3, 2, 1])
    expect(listVersions.mock.calls.map(([, query]) => query)).toEqual([
      { page: 1, pageSize: 200 },
      { page: 2, pageSize: 200 },
    ])
  })

  it('refuses an edit to an item that is no longer loaded', async () => {
    const port = fakePort()
    const store = createCollectionsStore({ port })

    await expect(store.actions.updateItem('clc_missing', { title: 'Lost' }))
      .rejects.toThrow('no longer loaded')
    expect(port.calls.updated).toEqual([])
  })

  it('duplicates a loaded item as a new manual capture without its source ids', async () => {
    // Forwarding `sourceMessageId` would make the service return the item
    // already stored, so the capture must omit both source ids.
    const original = item({
      id: 'clc_1',
      source: 'conversation',
      sourceConversationId: 'conv-1',
      sourceMessageId: 'msg-1',
      tags: ['react'],
    })
    const port = fakePort([original])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')

    const copy = await store.actions.duplicateItem('clc_1')

    expect(port.calls.created).toEqual([{
      kind: 'prompt',
      source: 'manual',
      title: 'Summarize the diff',
      textContent: 'Summarize the diff',
      tags: ['react'],
    }])
    expect(copy.id).not.toBe('clc_1')
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual([copy.id, 'clc_1'])
    expect(store.getSnapshot().openId).toBe(copy.id)
    expect(store.getSnapshot().availableTags).toEqual([{ tag: 'react', count: 2 }])
  })

  it('carries a link address into the duplicate', async () => {
    const link = item({
      id: 'clc_link',
      kind: 'link',
      title: 'Docs',
      textContent: undefined,
      url: 'https://example.com/docs',
    })
    const port = fakePort([link])
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    await store.actions.duplicateItem('clc_link')

    expect(port.calls.created).toEqual([{
      kind: 'link',
      source: 'manual',
      title: 'Docs',
      url: 'https://example.com/docs',
    }])
  })

  it('refuses to duplicate an item that is no longer loaded', async () => {
    const port = fakePort()
    const store = createCollectionsStore({ port })

    await expect(store.actions.duplicateItem('clc_missing'))
      .rejects.toThrow('no longer loaded')
    expect(port.calls.created).toEqual([])
  })

  it('keeps the stored row when the remote update fails', async () => {
    const port = fakePort([item({ id: 'clc_1' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    port.update = vi.fn(async () => { throw new Error('version conflict') })

    await expect(store.actions.updateItem('clc_1', { title: 'Draft' }))
      .rejects.toThrow('version conflict')
    expect(store.getSnapshot().items[0]?.title).toBe('Summarize the diff')
  })

  it('notifies subscribers and keeps snapshot identity stable between changes', async () => {
    const store = createCollectionsStore({ port: fakePort() })
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)

    const before = store.getSnapshot()
    expect(store.getSnapshot()).toBe(before)

    await store.actions.reload()
    expect(listener).toHaveBeenCalled()
    expect(store.getSnapshot()).not.toBe(before)

    unsubscribe()
  })

  it('loads tag counts with usage order and keeps them when a refresh fails', async () => {
    const port = fakePort([
      item({ id: 'clc_1', tags: ['react', 'ai'] }),
      item({ id: 'clc_2', tags: ['react'] }),
    ])
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    expect(store.getSnapshot().availableTags).toEqual([
      { tag: 'react', count: 2 },
      { tag: 'ai', count: 1 },
    ])

    port.listTags = vi.fn(async () => { throw new Error('tags unavailable') })
    await store.actions.reload()
    expect(store.getSnapshot().availableTags).toEqual([
      { tag: 'react', count: 2 },
      { tag: 'ai', count: 1 },
    ])
  })

  it('filters by every normalized selected tag and clears the open item', async () => {
    const port = fakePort([
      item({ id: 'clc_1', tags: ['react', 'ai'] }),
      item({ id: 'clc_2', tags: ['react'] }),
      item({ id: 'clc_3', tags: ['ai'] }),
    ])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')

    await store.actions.setSelectedTags([' React ', 'react', '', 'AI'])

    expect(store.getSnapshot().selectedTags).toEqual(['react', 'ai'])
    expect(port.calls.list.at(-1)?.tags).toEqual(['react', 'ai'])
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_1'])
    expect(store.getSnapshot().openId).toBeUndefined()

    await store.actions.clearTags()
    expect(store.getSnapshot().selectedTags).toEqual([])
    expect(port.calls.list.at(-1)?.tags).toBeUndefined()
    expect(store.getSnapshot().items).toHaveLength(3)
  })

  it('saves normalized tags and drops a row that leaves the active group', async () => {
    const port = fakePort([
      item({ id: 'clc_1', tags: ['react'] }),
      item({ id: 'clc_2', tags: ['ai'] }),
    ])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    await store.actions.toggleTag('react')

    const updated = await store.actions.updateItem('clc_1', {
      title: 'Moved',
      tags: [' Angular ', 'angular'],
    })

    expect(port.calls.updated.at(-1)?.patch.tags).toEqual(['angular'])
    expect(updated.tags).toEqual(['angular'])
    expect(store.getSnapshot().items).toHaveLength(0)
    expect(store.getSnapshot().availableTags).toEqual([
      { tag: 'ai', count: 1 },
      { tag: 'angular', count: 1 },
    ])
  })

  it('creates a tagged item and refreshes the tag catalog before resolving', async () => {
    const port = fakePort()
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    const created = await store.actions.createItem({
      kind: 'link',
      title: 'Docs',
      url: 'https://example.com/docs',
      tags: [' Docs ', 'docs', 'New'],
    })

    expect(port.calls.created[0]?.tags).toEqual(['docs', 'new'])
    expect(store.getSnapshot().items[0]?.id).toBe(created.id)
    expect(store.getSnapshot().availableTags).toEqual([
      { tag: 'docs', count: 1 },
      { tag: 'new', count: 1 },
    ])
  })

  it('ignores a slower response from a superseded filter', async () => {
    const port = fakePort()
    const pending: ((page: CollectionItemPage) => void)[] = []
    port.list = vi.fn((query: ListCollectionItemsQuery) => {
      port.calls.list.push(query)
      return new Promise<CollectionItemPage>((resolve) => { pending.push(resolve) })
    })
    const store = createCollectionsStore({ port })

    const first = store.actions.setSelectedTags(['react'])
    const second = store.actions.toggleTag('ai')
    expect(pending).toHaveLength(2)

    pending[1]?.({
      items: [item({ id: 'clc_latest', tags: ['react', 'ai'] })],
      page: 1,
      pageSize: 20,
      hasMore: false,
    })
    await second
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_latest'])

    pending[0]?.({
      items: [item({ id: 'clc_stale', tags: ['react'] })],
      page: 1,
      pageSize: 20,
      hasMore: false,
    })
    await first

    expect(store.getSnapshot().selectedTags).toEqual(['react', 'ai'])
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_latest'])
    expect(store.getSnapshot().loading).toBe(false)
  })

  it('appends the next page and records the new cursor', async () => {
    const port = fakePort()
    port.list = vi.fn(async (query: ListCollectionItemsQuery): Promise<CollectionItemPage> => {
      port.calls.list.push(query)
      return (query.page ?? 1) === 1
        ? { items: [item({ id: 'clc_1' }), item({ id: 'clc_2' })], page: 1, pageSize: 20, hasMore: true }
        : { items: [item({ id: 'clc_3' })], page: 2, pageSize: 20, hasMore: false }
    })
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    expect(store.getSnapshot().hasMore).toBe(true)
    expect(store.getSnapshot().loadingMore).toBe(false)
    await store.actions.loadMore()

    expect(port.calls.list.at(-1)).toEqual({ page: 2, pageSize: 20 })
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_1', 'clc_2', 'clc_3'])
    expect(store.getSnapshot().page).toBe(2)
    expect(store.getSnapshot().hasMore).toBe(false)
    expect(store.getSnapshot().loadingMore).toBe(false)
    expect(store.getSnapshot().loadMoreError).toBeUndefined()

    // Nothing further remains: a repeated call sends no request.
    await store.actions.loadMore()
    expect(port.calls.list).toHaveLength(2)
  })

  it('coalesces overlapping append calls and skips repeated rows', async () => {
    let releasePage2: ((page: CollectionItemPage) => void) | undefined
    const port = fakePort()
    port.list = vi.fn((query: ListCollectionItemsQuery): Promise<CollectionItemPage> => {
      port.calls.list.push(query)
      if ((query.page ?? 1) === 1) {
        return Promise.resolve({
          items: [item({ id: 'clc_1' }), item({ id: 'clc_2' })],
          page: 1,
          pageSize: 20,
          hasMore: true,
        })
      }
      return new Promise<CollectionItemPage>((resolve) => { releasePage2 = resolve })
    })
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    const first = store.actions.loadMore()
    // The sentinel may observe twice before a render lands; the store must
    // still send one request for that page.
    const second = store.actions.loadMore()
    expect(store.getSnapshot().loadingMore).toBe(true)
    expect(port.calls.list).toHaveLength(2)

    releasePage2?.({
      items: [item({ id: 'clc_2' }), item({ id: 'clc_3' })],
      page: 2,
      pageSize: 20,
      hasMore: true,
    })
    await Promise.all([first, second])

    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_1', 'clc_2', 'clc_3'])
    expect(store.getSnapshot().page).toBe(2)
    expect(store.getSnapshot().hasMore).toBe(true)
    expect(store.getSnapshot().loadingMore).toBe(false)
  })

  it('stops paging when a page brings no new row', async () => {
    const port = fakePort()
    port.list = vi.fn(async (query: ListCollectionItemsQuery): Promise<CollectionItemPage> => {
      port.calls.list.push(query)
      return (query.page ?? 1) === 1
        ? { items: [item({ id: 'clc_1' })], page: 1, pageSize: 20, hasMore: true }
        : { items: [item({ id: 'clc_1' })], page: 2, pageSize: 20, hasMore: true }
    })
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    await store.actions.loadMore()

    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_1'])
    expect(store.getSnapshot().page).toBe(2)
    // The server still claimed a successor, but repeating the same page cannot
    // make progress, so the sentinel must not keep asking.
    expect(store.getSnapshot().hasMore).toBe(false)
  })

  it('reports an append failure beside the loaded rows and retries that page', async () => {
    let failNext = true
    const port = fakePort()
    port.list = vi.fn(async (query: ListCollectionItemsQuery): Promise<CollectionItemPage> => {
      port.calls.list.push(query)
      if ((query.page ?? 1) === 1) {
        return { items: [item({ id: 'clc_1' })], page: 1, pageSize: 20, hasMore: true }
      }
      if (failNext) {
        failNext = false
        throw new Error('network down')
      }
      return { items: [item({ id: 'clc_2' })], page: 2, pageSize: 20, hasMore: false }
    })
    const store = createCollectionsStore({ port })
    await store.actions.reload()

    await store.actions.loadMore()

    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_1'])
    expect(store.getSnapshot().error).toBeUndefined()
    expect(store.getSnapshot().loadMoreError).toBe('network down')
    expect(store.getSnapshot().hasMore).toBe(true)
    expect(store.getSnapshot().loadingMore).toBe(false)

    await store.actions.loadMore()

    expect(port.calls.list.at(-1)?.page).toBe(2)
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_1', 'clc_2'])
    expect(store.getSnapshot().loadMoreError).toBeUndefined()
    expect(store.getSnapshot().hasMore).toBe(false)
  })

  it('clears an append failure when the list is reloaded for another filter', async () => {
    const port = fakePort()
    port.list = vi.fn(async (query: ListCollectionItemsQuery): Promise<CollectionItemPage> => {
      port.calls.list.push(query)
      if ((query.page ?? 1) === 2) throw new Error('network down')
      return {
        items: [item({ id: 'clc_1', kind: query.kind === 'link' ? 'link' : 'prompt' })],
        page: 1,
        pageSize: 20,
        hasMore: true,
      }
    })
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    await store.actions.loadMore()
    expect(store.getSnapshot().loadMoreError).toBe('network down')

    await store.actions.setFacet('link')

    expect(store.getSnapshot().loadMoreError).toBeUndefined()
    expect(store.getSnapshot().hasMore).toBe(true)
  })

  it('discards an append that resolves after a newer filter started', async () => {
    let releaseStale: ((page: CollectionItemPage) => void) | undefined
    const port = fakePort()
    port.list = vi.fn((query: ListCollectionItemsQuery): Promise<CollectionItemPage> => {
      port.calls.list.push(query)
      if (query.kind === 'link') {
        return Promise.resolve({
          items: [item({ id: 'clc_link', kind: 'link' })],
          page: 1,
          pageSize: 20,
          hasMore: false,
        })
      }
      if ((query.page ?? 1) === 1) {
        return Promise.resolve({
          items: [item({ id: 'clc_1' })],
          page: 1,
          pageSize: 20,
          hasMore: true,
        })
      }
      return new Promise<CollectionItemPage>((resolve) => { releaseStale = resolve })
    })
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    const staleAppend = store.actions.loadMore()

    await store.actions.setFacet('link')
    releaseStale?.({
      items: [item({ id: 'clc_stale' })],
      page: 2,
      pageSize: 20,
      hasMore: true,
    })
    await staleAppend

    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_link'])
    expect(store.getSnapshot().page).toBe(1)
    expect(store.getSnapshot().hasMore).toBe(false)
    expect(store.getSnapshot().loading).toBe(false)
    expect(store.getSnapshot().loadingMore).toBe(false)
  })
})
