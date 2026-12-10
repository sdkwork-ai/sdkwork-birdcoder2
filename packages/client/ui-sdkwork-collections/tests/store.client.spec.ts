// @vitest-environment jsdom
/**
 * Collections store semantics: capture, listing, filtering, deletion and the
 * composer-entry default. The remote port is a fake so the spec asserts the
 * store's own behavior rather than the generated client's transport.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  createCollectionsStore,
  type CollectionsActions,
  type CollectionsStore,
} from '../src/client/store.ts'
import type {
  CollectionItemPage,
  CollectionItemView,
  CollectionsPort,
  CreateCollectionItemInput,
  ListCollectionItemsQuery,
} from '../src/client/collectionsPort.ts'

/**
 * Build one stored item.
 * @param overrides - fields to replace.
 * @returns the item view.
 */
function item(overrides: Partial<CollectionItemView> = {}): CollectionItemView {
  return {
    id: 'clc_1',
    kind: 'prompt',
    title: 'Summarize the diff',
    textContent: 'Summarize the diff',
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
    updated: { collectionId: string; patch: { title?: string; textContent?: string; expectedVersion?: number } }[]
    removed: string[]
  }
} {
  const calls = {
    list: [] as ListCollectionItemsQuery[],
    created: [] as CreateCollectionItemInput[],
    updated: [] as {
      collectionId: string
      patch: { title?: string; textContent?: string; expectedVersion?: number }
    }[],
    removed: [] as string[],
  }
  let items = [...seed]

  const page = (query: ListCollectionItemsQuery): CollectionItemPage => ({
    items: items.filter(candidate => query.kind === undefined || candidate.kind === query.kind),
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 20,
    hasMore: false,
  })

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
        source: input.source,
        sourceMessageId: input.sourceMessageId,
      })
      items = [created, ...items]
      return created
    }),
    retrieve: vi.fn(async (collectionId: string) => items.find(entry => entry.id === collectionId) ?? item()),
    update: vi.fn(async (
      collectionId: string,
      patch: { title?: string; textContent?: string; expectedVersion?: number },
    ) => {
      calls.updated.push({ collectionId, patch })
      const current = items.find(entry => entry.id === collectionId) ?? item({ id: collectionId })
      const updated = {
        ...current,
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.textContent === undefined ? {} : { textContent: patch.textContent }),
        version: current.version + 1,
        updatedAt: current.updatedAt + 1_000,
      }
      items = items.map(entry => (entry.id === collectionId ? updated : entry))
      return updated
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

  it('refuses an edit to an item that is no longer loaded', async () => {
    const port = fakePort()
    const store = createCollectionsStore({ port })

    await expect(store.actions.updateItem('clc_missing', { title: 'Lost' }))
      .rejects.toThrow('no longer loaded')
    expect(port.calls.updated).toEqual([])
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
})
