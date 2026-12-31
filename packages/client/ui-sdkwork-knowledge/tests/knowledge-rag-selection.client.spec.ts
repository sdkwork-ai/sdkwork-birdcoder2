import { describe, expect, it, vi } from 'vitest'
import {
  createKnowledgeRagSelectionStore,
  KNOWLEDGE_RAG_SELECTION_STORAGE_KEY,
  type KnowledgeRagStorage,
} from '../src/client/knowledgeRagSelection.ts'

/** In-memory storage face that records the written document. */
function memoryStorage(initial: string | null = null): KnowledgeRagStorage & { read(): string | null } {
  let value = initial
  return {
    getItem: () => value,
    setItem: (_key, next) => { value = next },
    read: () => value,
  }
}

describe('knowledge RAG selection store', () => {
  it('toggles one or several spaces and clears when the last one is removed', () => {
    const store = createKnowledgeRagSelectionStore({ storage: null })
    store.toggleSpace('s-1', { id: '7', name: 'Product' })
    expect(store.get('s-1')).toEqual({ mode: 'spaces', spaces: [{ id: '7', name: 'Product' }] })
    store.toggleSpace('s-1', { id: '8', name: 'Handbook' })
    expect(store.get('s-1')).toEqual({
      mode: 'spaces',
      spaces: [{ id: '7', name: 'Product' }, { id: '8', name: 'Handbook' }],
    })
    store.toggleSpace('s-1', { id: '7', name: 'Product' })
    expect(store.get('s-1')).toEqual({ mode: 'spaces', spaces: [{ id: '8', name: 'Handbook' }] })
    store.toggleSpace('s-1', { id: '8', name: 'Handbook' })
    expect(store.get('s-1')).toBeUndefined()
  })

  it('switches between all-knowledge and specific spaces', () => {
    const store = createKnowledgeRagSelectionStore({ storage: null })
    store.toggleAll('s-1')
    expect(store.get('s-1')).toEqual({ mode: 'all' })
    store.toggleSpace('s-1', { id: '7', name: 'Product' })
    expect(store.get('s-1')).toEqual({ mode: 'spaces', spaces: [{ id: '7', name: 'Product' }] })
    store.toggleAll('s-1')
    expect(store.get('s-1')).toEqual({ mode: 'all' })
    store.toggleAll('s-1')
    expect(store.get('s-1')).toBeUndefined()
  })

  it('keeps selections separate per Session and clears only the requested one', () => {
    const store = createKnowledgeRagSelectionStore({ storage: null })
    store.toggleAll('s-1')
    store.toggleSpace('s-2', { id: '7', name: 'Product' })
    expect(store.get('s-1')).toEqual({ mode: 'all' })
    expect(store.get('s-2')).toEqual({ mode: 'spaces', spaces: [{ id: '7', name: 'Product' }] })
    store.clear('s-1')
    expect(store.get('s-1')).toBeUndefined()
    expect(store.get('s-2')).toEqual({ mode: 'spaces', spaces: [{ id: '7', name: 'Product' }] })
    store.clear()
    expect(store.getSnapshot().bySession).toEqual({})
  })

  it('publishes immutable snapshots and removes listeners on dispose', () => {
    const store = createKnowledgeRagSelectionStore({ storage: null })
    const before = store.getSnapshot()
    const listener = vi.fn()
    const off = store.subscribe(listener)
    store.toggleAll('s-1')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot()).not.toBe(before)
    expect(Object.isFrozen(store.getSnapshot().bySession)).toBe(true)
    off()
    store.toggleAll('s-1')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('persists and rehydrates selections under the versioned key', () => {
    const storage = memoryStorage()
    const store = createKnowledgeRagSelectionStore({ storage })
    store.toggleSpace('s-1', { id: '7', name: 'Product' })
    expect(storage.getItem(KNOWLEDGE_RAG_SELECTION_STORAGE_KEY)).not.toBeNull()

    const restored = createKnowledgeRagSelectionStore({ storage })
    expect(restored.get('s-1')).toEqual({ mode: 'spaces', spaces: [{ id: '7', name: 'Product' }] })
  })

  it('drops corrupt documents and unaddressable persisted entries', () => {
    expect(createKnowledgeRagSelectionStore({ storage: memoryStorage('{not json') }).getSnapshot().bySession).toEqual({})
    const storage = memoryStorage(JSON.stringify({
      bySession: {
        's-1': { mode: 'spaces', spaces: [{ id: '0', name: 'Zero' }, { id: ' 7 ', name: ' Product ' }, { id: '7', name: 'Duplicate' }] },
        's-2': { mode: 'spaces', spaces: [] },
        's-3': { mode: 'all' },
        's-4': { mode: 'unknown' },
      },
    }))
    const store = createKnowledgeRagSelectionStore({ storage })
    expect(store.getSnapshot().bySession).toEqual({
      's-1': { mode: 'spaces', spaces: [{ id: '7', name: 'Product' }] },
      's-3': { mode: 'all' },
    })
  })

  it('ignores the unaddressable zero id and blank names fall back to the id', () => {
    const store = createKnowledgeRagSelectionStore({ storage: null })
    store.toggleSpace('s-1', { id: '0', name: 'Zero' })
    store.toggleSpace('s-1', { id: '7', name: '  ' })
    expect(store.get('s-1')).toEqual({ mode: 'spaces', spaces: [{ id: '7', name: '7' }] })
  })

  it('keeps the most recently touched conversations when pruning storage', () => {
    const storage = memoryStorage()
    const store = createKnowledgeRagSelectionStore({ storage })
    for (let index = 0; index < 100; index += 1) {
      store.toggleSpace(`s-${String(index)}`, { id: String(index + 1), name: `Base ${String(index)}` })
    }
    // Touching the oldest Session moves it to the newest position.
    store.toggleSpace('s-0', { id: '101', name: 'New base' })
    store.toggleSpace('s-100', { id: '102', name: 'Fresh base' })

    const restored = createKnowledgeRagSelectionStore({ storage })
    expect(restored.get('s-0')).toEqual({
      mode: 'spaces',
      spaces: [{ id: '1', name: 'Base 0' }, { id: '101', name: 'New base' }],
    })
    expect(restored.get('s-1')).toBeUndefined()
    expect(restored.get('s-100')).toEqual({
      mode: 'spaces',
      spaces: [{ id: '102', name: 'Fresh base' }],
    })
  })
})
