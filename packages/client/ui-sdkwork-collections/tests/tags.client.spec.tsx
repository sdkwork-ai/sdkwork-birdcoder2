// @vitest-environment jsdom
/**
 * Tag grouping behavior: the search-side filter menu, tag chips, and the
 * shared picker used while creating or editing an item.
 */
import { useState, useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { CollectionsPage } from '../src/client/CollectionsPage.tsx'
import { TagEditor } from '../src/client/TagEditor.tsx'
import type { RenderFactorySlot, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'

/** New-task stub for mounts that do not exercise the header action. */
const noopNewTask = (): void => {}

/** Existing-session hand-off stub for mounts that do not exercise the dialog. */
const noopOpenSessionWithPrompt = (): void => {}

/**
 * Selector hook that always reads one fixed snapshot.
 * @param value - snapshot handed to the selector.
 * @returns a selector hook over that snapshot.
 */
function selectorHook<T>(value: T): SnapshotSelectorHook<T> {
  return <S,>(selector: (state: T) => S): S => selector(value)
}

const emptySessions: SessionListState = {
  ids: [],
  byId: {},
  phase: 'ready',
  projectionsBySession: {},
}

const emptyWorkspaces: WorkspaceSnapshot = {
  items: [],
  archivedSessionIds: [],
  pinnedSessionIds: [],
  state: 'idle',
  phase: 'ready',
  error: null,
}

/** Factory renderer stub for mounts that never open the send dialog. */
const noopRenderFactorySlot: RenderFactorySlot = () => null

/** Props shared by tag page mounts that do not exercise the header actions. */
const basePageProps = {
  startNewTask: noopNewTask,
  openSessionWithPrompt: noopOpenSessionWithPrompt,
  useSessions: selectorHook(emptySessions),
  useWorkspaces: selectorHook(emptyWorkspaces),
  renderFactorySlot: noopRenderFactorySlot,
}
import { createCollectionsStore, type CollectionsStore } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import type { CreateItemInput } from '../src/client/store.ts'
import type {
  CollectionItemView,
  CollectionTagCountView,
  CollectionsPort,
  ListCollectionItemsQuery,
} from '../src/client/collectionsPort.ts'

afterEach(() => { cleanup() })

/**
 * Read one dictionary entry.
 * @param key - dictionary key.
 * @returns the English copy.
 */
const t = (key: keyof typeof en): string => en[key]

/**
 * Build one stored collection item.
 * @param overrides - fields to replace.
 * @returns the item view.
 */
function item(overrides: Partial<CollectionItemView> = {}): CollectionItemView {
  return {
    id: 'clc_1',
    kind: 'prompt',
    title: 'Kept prompt',
    textContent: 'the captured body',
    tags: [],
    source: 'manual',
    version: 1,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  }
}

/**
 * Build an in-memory port for UI specs.
 * @param seed - items the port already holds.
 * @param overrides - calls to replace.
 * @returns the port.
 */
function makePort(
  seed: readonly CollectionItemView[] = [],
  overrides: Partial<CollectionsPort> = {},
): CollectionsPort {
  let items = [...seed]
  const reject = async (): Promise<never> => { throw new Error('unused') }
  return {
    list: async (query: ListCollectionItemsQuery) => ({
      items: items.filter(candidate =>
        (query.kind === undefined || candidate.kind === query.kind)
        && (query.tags === undefined || query.tags.every(tag => candidate.tags.includes(tag)))),
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 20,
      hasMore: false,
    }),
    listTags: async (): Promise<CollectionTagCountView[]> => {
      const counts = new Map<string, number>()
      for (const entry of items) {
        for (const tag of entry.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
      return [...counts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((left, right) => right.count - left.count || left.tag.localeCompare(right.tag))
    },
    create: reject,
    retrieve: reject,
    listPromptVersions: async () => ({ items: [], page: 1, pageSize: 200, hasMore: false }),
    retrievePromptVersion: reject,
    createPromptVersion: reject,
    activatePromptVersion: reject,
    update: async (collectionId, patch) => {
      const current = items.find(entry => entry.id === collectionId)
      if (current === undefined) throw new Error('missing')
      const updated: CollectionItemView = {
        ...current,
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.textContent === undefined ? {} : { textContent: patch.textContent }),
        ...(patch.tags === undefined ? {} : { tags: [...patch.tags] }),
        version: current.version + 1,
        updatedAt: current.updatedAt + 1_000,
      }
      items = items.map(entry => (entry.id === collectionId ? updated : entry))
      return updated
    },
    remove: async (collectionId) => {
      items = items.filter(entry => entry.id !== collectionId)
    },
    check: async () => new Set<string>(),
    ...overrides,
  }
}

/** Minimal live page connected to one store. */
function LivePage({ store }: { store: CollectionsStore }) {
  const snapshot = useSyncExternalStore(
    listener => store.subscribe(listener),
    () => store.getSnapshot(),
  )
  return (
    <CollectionsPage
      snapshot={snapshot}
      actions={store.actions}
      create={async () => {}}
      {...basePageProps}
      t={t}
    />
  )
}

/**
 * Render one open item against a live store.
 * @param seed - items the store holds.
 * @param overrides - port calls to replace.
 * @returns the rendered view and the store.
 */
async function mountOpenItem(
  seed: readonly CollectionItemView[],
  overrides: Partial<CollectionsPort> = {},
): Promise<{ view: ReturnType<typeof render>; store: CollectionsStore }> {
  const store = createCollectionsStore({ port: makePort(seed, overrides) })
  await store.actions.reload()
  store.actions.open(seed[0]?.id ?? '')
  const view = render(<LivePage store={store} />)
  return { view, store }
}

/** Controlled host proving the editor reports complete tag sets. */
function StatefulEditor({
  initial,
  suggestions,
  onChange,
}: {
  initial: string[]
  suggestions: readonly CollectionTagCountView[]
  onChange: (tags: string[]) => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <TagEditor
      value={value}
      suggestions={suggestions}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
      t={t}
    />
  )
}

describe('tag filter popover', () => {
  it('sits after search, searches the catalog, toggles tags and clears them', () => {
    const actions = createCollectionsStore({ port: makePort() }).actions
    const toggleTag = vi.spyOn(actions, 'toggleTag').mockResolvedValue()
    const clearTags = vi.spyOn(actions, 'clearTags').mockResolvedValue()
    render(
      <CollectionsPage
        snapshot={{
          items: [],
          facet: 'all',
          query: '',
          selectedTags: ['ai'],
          availableTags: [
            { tag: 'react', count: 3 },
            { tag: 'ai', count: 1 },
          ],
          loading: false,
          loadingMore: false,
          hasMore: false,
          page: 1,
          error: undefined,
          loadMoreError: undefined,
          openId: undefined,
          savedIds: new Set<string>(),
          showInComposer: false,
          notice: undefined,
        }}
        actions={actions}
        create={async () => {}}
        {...basePageProps}
        t={t}
      />,
    )

    const trigger = screen.getByRole('button', { name: /Filter by tag/ })
    const search = screen.getByRole('searchbox', { name: en.searchPlaceholder })
    expect(search.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(trigger)
    const tagSearch = screen.getByRole('searchbox', { name: en.tagSearchPlaceholder })
    expect(screen.getByRole('menuitem', { name: /react/ })).toBeTruthy()
    fireEvent.change(tagSearch, { target: { value: 'RE' } })
    expect(screen.queryByRole('menuitem', { name: /ai/ })).toBeNull()

    fireEvent.click(screen.getByRole('menuitem', { name: /react/ }))
    expect(toggleTag).toHaveBeenCalledWith('react')
    fireEvent.click(screen.getByRole('menuitem', { name: en.clearFilters }))
    expect(clearTags).toHaveBeenCalledTimes(1)
  })

  it('shows active filter chips with per-tag removal and a clear action', () => {
    const actions = createCollectionsStore({ port: makePort() }).actions
    const toggleTag = vi.spyOn(actions, 'toggleTag').mockResolvedValue()
    const clearTags = vi.spyOn(actions, 'clearTags').mockResolvedValue()
    render(
      <CollectionsPage
        snapshot={{
          items: [],
          facet: 'all',
          query: '',
          selectedTags: ['react', 'ai'],
          availableTags: [
            { tag: 'react', count: 2 },
            { tag: 'ai', count: 1 },
          ],
          loading: false,
          loadingMore: false,
          hasMore: false,
          page: 1,
          error: undefined,
          loadMoreError: undefined,
          openId: undefined,
          savedIds: new Set<string>(),
          showInComposer: false,
          notice: undefined,
        }}
        actions={actions}
        create={async () => {}}
        {...basePageProps}
        t={t}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: `${en.removeTag}: react` }))
    expect(toggleTag).toHaveBeenCalledWith('react')
    fireEvent.click(screen.getByRole('button', { name: en.clearFilters }))
    expect(clearTags).toHaveBeenCalledTimes(1)
    expect(screen.getByText(en.emptyFiltered)).toBeTruthy()
  })

  it('reports when the tag search has no matches', () => {
    const actions = createCollectionsStore({ port: makePort() }).actions
    render(
      <CollectionsPage
        snapshot={{
          items: [],
          facet: 'all',
          query: '',
          selectedTags: [],
          availableTags: [{ tag: 'react', count: 2 }],
          loading: false,
          loadingMore: false,
          hasMore: false,
          page: 1,
          error: undefined,
          loadMoreError: undefined,
          openId: undefined,
          savedIds: new Set<string>(),
          showInComposer: false,
          notice: undefined,
        }}
        actions={actions}
        create={async () => {}}
        {...basePageProps}
        t={t}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Filter by tag/ }))
    fireEvent.change(screen.getByRole('searchbox', { name: en.tagSearchPlaceholder }), {
      target: { value: 'missing' },
    })
    expect(screen.getByText(en.noMatchingTags)).toBeTruthy()
  })

  it('shows tags on a row and caps the visible set with an overflow count', () => {
    const actions = createCollectionsStore({ port: makePort() }).actions
    render(
      <CollectionsPage
        snapshot={{
          items: [item({ tags: ['react', 'ai', 'design', 'extra'] })],
          facet: 'all',
          query: '',
          selectedTags: [],
          availableTags: [],
          loading: false,
          loadingMore: false,
          hasMore: false,
          page: 1,
          error: undefined,
          loadMoreError: undefined,
          openId: undefined,
          savedIds: new Set<string>(),
          showInComposer: false,
          notice: undefined,
        }}
        actions={actions}
        create={async () => {}}
        {...basePageProps}
        t={t}
      />,
    )

    expect(screen.getByText('react')).toBeTruthy()
    expect(screen.getByText('design')).toBeTruthy()
    expect(screen.getByText('+1')).toBeTruthy()
  })
})

describe('tag editor', () => {
  it('picks an existing tag from the keyboard and canonicalizes its casing', () => {
    const onChange = vi.fn()
    render(
      <StatefulEditor
        initial={[]}
        suggestions={[{ tag: 'react', count: 3 }, { tag: 'ai', count: 1 }]}
        onChange={onChange}
      />,
    )
    const input = screen.getByRole('combobox', { name: en.tags })
    fireEvent.focus(input)

    expect(screen.getByRole('option', { name: /react/ })).toBeTruthy()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /react/ }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /ai/ }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onChange).toHaveBeenLastCalledWith(['ai'])
    expect(screen.getByText('ai')).toBeTruthy()
  })

  it('reuses an exact match instead of creating a casing duplicate', () => {
    const onChange = vi.fn()
    render(
      <StatefulEditor
        initial={[]}
        suggestions={[{ tag: 'react', count: 3 }]}
        onChange={onChange}
      />,
    )
    const input = screen.getByRole('combobox', { name: en.tags })
    fireEvent.change(input, { target: { value: 'REACT' } })
    expect(screen.queryByRole('option', { name: /Create tag/ })).toBeNull()
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onChange).toHaveBeenLastCalledWith(['react'])
  })

  it('creates a normalized tag and explains a duplicate', () => {
    const onChange = vi.fn()
    render(<StatefulEditor initial={[]} suggestions={[]} onChange={onChange} />)
    const input = screen.getByRole('combobox', { name: en.tags })
    fireEvent.change(input, { target: { value: '  New Tag  ' } })
    fireEvent.click(screen.getByRole('option', { name: `${en.createTag}: new tag` }))

    expect(onChange).toHaveBeenLastCalledWith(['new tag'])
    expect(screen.getByText('new tag')).toBeTruthy()

    fireEvent.change(input, { target: { value: 'NEW TAG' } })
    expect(screen.getByText(en.tagDuplicate)).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('rejects an overlong tag and a tag beyond the item limit', () => {
    const overlong = vi.fn()
    const first = render(<StatefulEditor initial={[]} suggestions={[]} onChange={overlong} />)
    const firstInput = screen.getByRole('combobox', { name: en.tags })
    fireEvent.change(firstInput, { target: { value: 'x'.repeat(33) } })
    expect(screen.getByText(en.tagTooLong)).toBeTruthy()
    fireEvent.keyDown(firstInput, { key: 'Enter' })
    expect(overlong).not.toHaveBeenCalled()
    first.unmount()

    render(
      <StatefulEditor
        initial={Array.from({ length: 20 }, (_, index) => `tag-${index}`)}
        suggestions={[]}
        onChange={vi.fn()}
      />,
    )
    const secondInput = screen.getByRole('combobox', { name: en.tags })
    fireEvent.change(secondInput, { target: { value: 'overflow' } })
    expect(screen.getByText(en.tagLimit)).toBeTruthy()
  })

  it('removes chips with the keyboard and the chip action', () => {
    const onChange = vi.fn()
    render(<StatefulEditor initial={['one', 'two']} suggestions={[]} onChange={onChange} />)
    const input = screen.getByRole('combobox', { name: en.tags })
    fireEvent.keyDown(input, { key: 'Backspace' })
    expect(onChange).toHaveBeenLastCalledWith(['one'])

    fireEvent.click(screen.getByRole('button', { name: `${en.removeTag}: one` }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })
})

describe('tag assignment on collections', () => {
  it('collects tags while creating a new entry', async () => {
    const calls: CreateItemInput[] = []
    const create = async (input: CreateItemInput): Promise<void> => { calls.push(input) }
    const actions = createCollectionsStore({ port: makePort() }).actions
    render(
      <CollectionsPage
        snapshot={{
          items: [],
          facet: 'all',
          query: '',
          selectedTags: [],
          availableTags: [{ tag: 'existing', count: 2 }],
          loading: false,
          loadingMore: false,
          hasMore: false,
          page: 1,
          error: undefined,
          loadMoreError: undefined,
          openId: undefined,
          savedIds: new Set<string>(),
          showInComposer: false,
          notice: undefined,
        }}
        actions={actions}
        create={create}
        {...basePageProps}
        t={t}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: en.addEntry }))
    const dialog = screen.getByRole('dialog')
    const urlInput = within(dialog).getByPlaceholderText(en.fieldUrlHint)
    fireEvent.change(urlInput, { target: { value: 'https://example.com/doc' } })
    const input = within(dialog).getByRole('combobox', { name: en.tags })
    fireEvent.focus(input)
    expect(screen.getByRole('option', { name: /existing/ })).toBeTruthy()
    fireEvent.change(input, { target: { value: 'work' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(within(dialog).getByText('work')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: en.create }))

    await waitFor(() => { expect(calls).toHaveLength(1) })
    expect(calls[0]).toMatchObject({
      kind: 'link',
      url: 'https://example.com/doc',
      tags: ['work'],
    })
  })

  it('saves tag edits alongside the inline content edit', async () => {
    const { store } = await mountOpenItem([item({ tags: ['old'] })])
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    const input = screen.getByRole('combobox', { name: en.tags })
    fireEvent.change(input, { target: { value: 'work' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: en.editSave }))

    await waitFor(() => {
      expect(store.getSnapshot().items[0]?.tags).toEqual(['old', 'work'])
    })
  })

  it('edits tags for a link without opening the text editor', async () => {
    const link = item({
      id: 'clc_link',
      kind: 'link',
      title: 'Example',
      textContent: undefined,
      url: 'https://example.com',
      tags: [],
    })
    const { store } = await mountOpenItem([link], {
      listTags: async () => [{ tag: 'work', count: 2 }],
    })
    fireEvent.click(screen.getByRole('button', { name: en.setTags }))
    const input = screen.getByRole('combobox', { name: en.tags })
    fireEvent.focus(input)
    fireEvent.click(screen.getByRole('option', { name: /work/ }))
    fireEvent.click(screen.getByRole('button', { name: en.done }))

    await waitFor(() => {
      expect(store.getSnapshot().items[0]?.tags).toEqual(['work'])
    })
    expect(screen.getAllByText('work').length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByRole('combobox', { name: en.tags })).toBeNull()
  })
})
