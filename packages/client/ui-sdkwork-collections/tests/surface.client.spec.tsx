// @vitest-environment jsdom
/**
 * Collections surface rendering: the page draws its three columns and the
 * composer entry stays absent until the user enables it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'

// Testing Library auto-cleanup needs a global afterEach, which this suite does
// not enable; render every case into a fresh container instead.
beforeEach(() => { globalThis.localStorage.clear() })
afterEach(() => { cleanup() })

import { ComposerEntry } from '../src/client/ComposerEntry.tsx'
import { CollectionsPage, type CollectionsPageProps } from '../src/client/CollectionsPage.tsx'
import { SaveMessageAction } from '../src/client/SaveMessageAction.tsx'
import type { CollectionsSnapshot, CollectionsStore } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import { createCollectionsStore } from '../src/client/store.ts'
import type {
  CollectionItemView,
  CollectionsPort,
  CreateCollectionItemInput,
  ListCollectionItemsQuery,
} from '../src/client/collectionsPort.ts'
import type { RenderFactorySlot, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WorkspaceSessionPickerInput } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'

/** Creation action stub for the dialog the page owns. */
const create = async (): Promise<void> => {}

/** New-task stub for mounts that do not exercise the header action. */
const noopNewTask = (): void => {}

/** Existing-session hand-off stub for mounts that do not exercise the dialog. */
const noopOpenSessionWithPrompt = (): void => {}

/** Factory renderer stub for mounts that do not open the send dialog. */
const noopRenderFactorySlot: RenderFactorySlot = () => null

/**
 * Read one dictionary entry.
 * @param key - dictionary key.
 * @returns the English copy.
 */
const t = (key: keyof typeof en): string => en[key]

/**
 * Selector hook that always reads one fixed snapshot.
 * @param value - snapshot handed to the selector.
 * @returns a selector hook over that snapshot.
 */
function selectorHook<T>(value: T): SnapshotSelectorHook<T> {
  return <S,>(selector: (state: T) => S): S => selector(value)
}

/** Empty Session list snapshot. */
function emptySessionState(): SessionListState {
  return {
    ids: [],
    byId: {},
    phase: 'ready',
    projectionsBySession: {},
  }
}

/** Empty Workspace list snapshot. */
function emptyWorkspaceState(): WorkspaceSnapshot {
  return {
    items: [],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    state: 'idle',
    phase: 'ready',
    error: null,
  }
}

/** Default Session hook for page mounts without Session data. */
const useEmptySessions = selectorHook(emptySessionState())

/** Default Workspace hook for page mounts without Workspace data. */
const useEmptyWorkspaces = selectorHook(emptyWorkspaceState())

/** Props shared by every page mount that does not exercise a header action. */
const basePageProps: Pick<
  CollectionsPageProps,
  'startNewTask' | 'openSessionWithPrompt' | 'useSessions' | 'useWorkspaces' | 'renderFactorySlot'
> = {
  startNewTask: noopNewTask,
  openSessionWithPrompt: noopOpenSessionWithPrompt,
  useSessions: useEmptySessions,
  useWorkspaces: useEmptyWorkspaces,
  renderFactorySlot: noopRenderFactorySlot,
}

/**
 * Build one Session list row.
 * @param id - Session id.
 * @param displayTitle - visible title.
 * @param overrides - fields to replace.
 * @returns the summary row.
 */
function sessionSummary(
  id: string,
  displayTitle: string,
  overrides: Partial<SessionSummary> = {},
): SessionSummary {
  return {
    id: id as SessionId,
    displayTitle,
    running: false,
    blank: false,
    updatedAt: 1_700_000_000_000,
    retainedBy: {},
    ...overrides,
  }
}

/**
 * Build a snapshot with the given overrides.
 * @param overrides - fields to replace.
 * @returns the snapshot.
 */
function snapshot(overrides: Partial<CollectionsSnapshot> = {}): CollectionsSnapshot {
  return {
    items: [],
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
    promptVersions: undefined,
    promptVersionsLoading: false,
    promptVersionsError: undefined,
    ...overrides,
  }
}

describe('collections page', () => {
  it('shows the empty state when nothing is collected', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot()} actions={actions} create={create} {...basePageProps} t={t} />,
    )

    expect(view.getByText(en.empty)).toBeTruthy()
    expect(view.getByRole('listbox')).toBeTruthy()
    expect(view.getByRole('searchbox')).toBeTruthy()
  })

  it('renders the category rail with every kind', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot()} actions={actions} create={create} {...basePageProps} t={t} />,
    )

    const rail = view.getByRole('navigation', { name: en.kinds })
    // The rail's own title used to repeat the leading facet, so "All" appeared
    // twice above the list. Exactly one all-collections entry remains.
    expect(within(rail).getAllByText(en.all)).toHaveLength(1)
    for (const label of [en.all, en.recent, en.kindPrompt, en.kindLink, en.kindImage, en.kindDocument]) {
      expect(within(rail).getByRole('button', { name: label })).toBeTruthy()
    }
  })

  it('renders the detail pane for the open item', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage
        snapshot={snapshot({
          page: 1,
          openId: 'clc_1',
          items: [{
            id: 'clc_1',
            kind: 'prompt',
            title: 'Kept prompt',
            textContent: 'the captured body',
            tags: [],
            source: 'conversation',
            version: 1,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          }],
        })}
        actions={actions}
        create={create}
        {...basePageProps}
        t={t}
      />,
    )

    // Both the list row and the detail pane carry the title and the captured
    // excerpt, so the pane's own copy is asserted through its metadata row.
    expect(view.getAllByText('Kept prompt').length).toBeGreaterThanOrEqual(1)
    expect(view.getAllByText('the captured body').length).toBeGreaterThanOrEqual(1)
    expect(view.getByText(en.sourceConversation)).toBeTruthy()
  })

  it('keeps metadata, tags, version and the edit hint on one row above the content', async () => {
    const { view } = await mountOpenItem([item({ tags: ['react'] })])

    const info = view.container.querySelector('[data-collections-detail-info]')
    expect(info).toBeTruthy()
    for (const text of [en.kindPrompt, en.tags, en.version, en.editHint]) {
      expect(info?.textContent).toContain(text)
    }
    expect(info?.contains(view.getByText('the captured body', { selector: 'p' }))).toBe(false)
  })

  it('renders the captured Markdown in the detail pane', async () => {
    const { view } = await mountOpenItem([item({
      textContent: '# Heading\n\n- first\n- second\n\n**strong** and `code`',
    })])

    const detail = view.getByRole('heading', { name: 'Heading' })
    expect(detail.tagName).toBe('H1')
    expect(view.getAllByRole('listitem').map(entry => entry.textContent)).toEqual(['first', 'second'])
    expect(view.getByText('strong', { selector: 'strong' })).toBeTruthy()
    expect(view.getByText('code', { selector: 'code' })).toBeTruthy()
  })

  it('shows the retry action when a load failed', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot({ page: 1, error: 'boom' })} actions={actions} create={create} {...basePageProps} t={t} />,
    )

    expect(view.getByRole('button', { name: en.retry })).toBeTruthy()
  })
})

describe('inline editing', () => {
  it('enters edit mode on a double click and cancels with Escape', async () => {
    const { view } = await mountOpenItem([item()])

    fireEvent.doubleClick(view.getByText('the captured body', { selector: 'p' }))
    const body = await view.findByRole('textbox', { name: en.fieldText }, { timeout: 5000 })
    expect(body.textContent).toBe('the captured body')

    fireEvent.keyDown(body, { key: 'Escape' })

    await waitFor(() => {
      expect(view.queryByRole('textbox', { name: en.fieldText })).toBeNull()
    })
    expect(view.getByText('the captured body', { selector: 'p' })).toBeTruthy()
  })

  it('saves the edited title and body from the Edit control', async () => {
    const { view, store } = await mountOpenItem([item()])

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    const title = view.getByRole('textbox', { name: en.fieldTitle })
    const body = await view.findByRole('textbox', { name: en.fieldText }, { timeout: 5000 })
    // Ordinary keys inside the fields change nothing; only the named gestures
    // save or cancel.
    fireEvent.keyDown(title, { key: 'a' })
    fireEvent.keyDown(body, { key: 'a' })
    fireEvent.change(title, { target: { value: 'Retitled' } })
    const paragraph = body.querySelector('p')
    expect(paragraph).toBeTruthy()
    paragraph!.textContent = 'Edited body'
    fireEvent.input(body)
    await settleEditor()
    fireEvent.click(view.getByRole('button', { name: en.editSave }))

    await waitFor(() => {
      expect(view.queryByRole('textbox', { name: en.fieldText })).toBeNull()
    })
    expect(store.getSnapshot().items[0]).toMatchObject({
      title: 'Retitled',
      textContent: 'Edited body',
      version: 2,
    })
    expect(view.getByText('Edited body', { selector: 'p' })).toBeTruthy()
  })

  it('keeps the draft and reports a failed save', async () => {
    const { view } = await mountOpenItem([item()], {
      update: async () => { throw new Error('version conflict') },
    })

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    const body = await view.findByRole('textbox', { name: en.fieldText }, { timeout: 5000 })
    const paragraph = body.querySelector('p')
    expect(paragraph).toBeTruthy()
    paragraph!.textContent = 'Still here'
    fireEvent.input(body)
    await settleEditor()
    fireEvent.click(view.getByRole('button', { name: en.editSave }))

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe('version conflict')
    expect(view.getByRole('textbox', { name: en.fieldText }).textContent).toBe('Still here')
  })

  it('falls back to the localized failure when the cause carries no message', async () => {
    const { view } = await mountOpenItem([item()], {
      update: async () => { throw new Error('') },
    })

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    await view.findByRole('textbox', { name: en.fieldText }, { timeout: 5000 })
    fireEvent.click(view.getByRole('button', { name: en.editSave }))

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe(en.editFailed)
  })

  it('creates a new prompt version and switches between saved versions', async () => {
    const { view, store } = await mountOpenItem([item({ textContent: 'First prompt' })])
    const switcher = await view.findByRole('button', { name: en.versionSwitcher })
    expect(switcher.textContent).toContain('v1')

    fireEvent.click(view.getByRole('button', { name: en.newVersion }))
    const title = view.getByRole('textbox', { name: en.fieldTitle })
    expect((title as HTMLInputElement).value).toBe('Kept prompt')
    const body = await view.findByRole('textbox', { name: en.fieldText }, { timeout: 5000 })
    const paragraph = body.querySelector('p')
    expect(paragraph).toBeTruthy()
    paragraph!.textContent = 'Second prompt'
    fireEvent.input(body)
    await settleEditor()
    fireEvent.click(view.getByRole('button', { name: en.saveNewVersion }))

    await waitFor(() => {
      expect(view.getByRole('button', { name: en.versionSwitcher }).textContent).toContain('v2')
    })
    expect(store.getSnapshot().promptVersions?.map(version => version.versionNumber)).toEqual([2, 1])
    expect(store.getSnapshot().items[0]?.textContent).toBe('Second prompt')
    expect(store.getSnapshot().items[0]?.activePromptVersionNumber).toBe(2)
    expect(view.getByText('Second prompt', { selector: 'p' })).toBeTruthy()

    fireEvent.click(view.getByRole('button', { name: en.versionSwitcher }))
    const items = view.getAllByRole('menuitem')
    const firstVersion = items.find(entry => entry.textContent?.includes(`${en.version} 1`))
    expect(firstVersion).toBeTruthy()
    fireEvent.click(firstVersion!)

    await waitFor(() => {
      expect(view.getByRole('button', { name: en.versionSwitcher }).textContent).toContain('v1')
    })
    expect(store.getSnapshot().items[0]?.activePromptVersionNumber).toBe(1)
    expect(store.getSnapshot().items[0]?.textContent).toBe('First prompt')
    expect(view.getByText('First prompt', { selector: 'p' })).toBeTruthy()
  })

  it('reports a failed version switch without changing the shown body', async () => {
    const port = itemPort([item({ textContent: 'First prompt' })])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    store.actions.open('clc_1')
    await vi.waitFor(() => { expect(store.getSnapshot().promptVersions).toHaveLength(1) })
    await store.actions.createPromptVersion('clc_1', { title: 'Kept prompt', textContent: 'Second prompt' })
    port.activatePromptVersion = async () => { throw new Error('switch failed') }
    const view = render(<LivePage store={store} t={t} />)

    fireEvent.click(await view.findByRole('button', { name: en.versionSwitcher }))
    const firstVersion = view.getAllByRole('menuitem')
      .find(entry => entry.textContent?.includes(`${en.version} 1`))
    expect(firstVersion).toBeTruthy()
    fireEvent.click(firstVersion!)

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe('switch failed')
    expect(view.getByText('Second prompt', { selector: 'p' })).toBeTruthy()
    expect(store.getSnapshot().items[0]?.activePromptVersionNumber).toBe(2)
  })

  it('offers no version controls for non-prompt items', async () => {
    const link = item({
      id: 'clc_link',
      kind: 'link',
      title: 'Example',
      textContent: undefined,
      url: 'https://example.com',
    })
    const { view } = await mountOpenItem([link])

    expect(view.queryByRole('button', { name: en.newVersion })).toBeNull()
    expect(view.queryByRole('button', { name: en.versionSwitcher })).toBeNull()
  })

  it('reports a failed version list and retries it on demand', async () => {
    const port = itemPort([item({ textContent: 'First prompt' })])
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
    const view = render(<LivePage store={store} t={t} />)

    expect(await view.findByText(en.versionLoadFailed)).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: en.retry }))

    const switcher = await view.findByRole('button', { name: en.versionSwitcher })
    expect(switcher.textContent).toContain('v1')
    expect(store.getSnapshot().promptVersionsError).toBeUndefined()
  })

  it('reports a non-error rejection with the localized failure', async () => {
    const { view } = await mountOpenItem([item()], {
      update: async () => { throw 'boom' },
    })

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    await view.findByRole('textbox', { name: en.fieldText }, { timeout: 5000 })
    fireEvent.click(view.getByRole('button', { name: en.editSave }))

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe(en.editFailed)
  })

  it('saves on Enter and ignores a second Enter while the request is in flight', async () => {
    let resolveUpdate: ((value: CollectionItemView) => void) | undefined
    const pending = new Promise<CollectionItemView>((resolve) => { resolveUpdate = resolve })
    const update = vi.fn(() => pending)
    const { view } = await mountOpenItem([item()], { update })

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    const title = view.getByRole('textbox', { name: en.fieldTitle })
    fireEvent.keyDown(title, { key: 'Enter' })

    await waitFor(() => { expect(view.getByRole('button', { name: en.editSaving })).toBeTruthy() })
    fireEvent.keyDown(title, { key: 'Enter' })
    expect(update).toHaveBeenCalledTimes(1)
    // Escape does not abandon a draft while its write is in flight.
    fireEvent.keyDown(title, { key: 'Escape' })
    expect(view.getByRole('textbox', { name: en.fieldTitle })).toBeTruthy()

    resolveUpdate?.(item({ version: 2 }))
    await waitFor(() => {
      expect(view.queryByRole('textbox', { name: en.fieldTitle })).toBeNull()
    })
  })

  it('opens the editor when a text row is double-clicked', async () => {
    const store = createCollectionsStore({ port: itemPort([item()]) })
    await store.actions.reload()
    const view = render(<LivePage store={store} t={t} />)

    fireEvent.doubleClick(view.getByRole('option'))

    expect((view.getByRole('textbox', { name: en.fieldTitle }) as HTMLInputElement).value)
      .toBe('Kept prompt')
  })

  it('ends the edit session when another row is selected', async () => {
    const first = item()
    const second = item({ id: 'clc_2', title: 'Second prompt', textContent: 'second body' })
    const store = createCollectionsStore({ port: itemPort([first, second]) })
    await store.actions.reload()
    store.actions.open(first.id)
    const view = render(<LivePage store={store} t={t} />)

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    // Selecting the row already being edited keeps the draft, so a stray click
    // on the row does not throw away what the user typed.
    fireEvent.click(view.getAllByRole('option')[0]!)
    expect(view.getByRole('textbox', { name: en.fieldTitle })).toBeTruthy()

    fireEvent.click(view.getAllByRole('option')[1]!)
    expect(view.queryByRole('textbox', { name: en.fieldTitle })).toBeNull()
    expect(view.getByText('second body', { selector: 'p' })).toBeTruthy()
  })

  it('offers no editor for a link item', async () => {
    const link = item({
      id: 'clc_link',
      kind: 'link',
      title: 'Example',
      textContent: 'link body',
      url: 'https://example.com',
    })
    const { view } = await mountOpenItem([link])

    expect(view.queryByRole('button', { name: en.edit })).toBeNull()
    fireEvent.click(view.getByRole('option'))
    fireEvent.doubleClick(view.getByText('link body', { selector: 'p' }))
    fireEvent.doubleClick(view.getByRole('option'))

    expect(view.queryByRole('textbox', { name: en.fieldTitle })).toBeNull()
  })

  it('edits an untitled document that has no body yet and cancels it', async () => {
    const document = item({
      id: 'clc_doc',
      kind: 'document',
      title: '',
      textContent: undefined,
      source: 'manual',
    })
    const { view } = await mountOpenItem([document])
    expect(view.getAllByText(en.untitled).length).toBeGreaterThanOrEqual(1)
    expect(view.queryByRole('button', { name: en.copy })).toBeNull()

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    const body = await view.findByRole('textbox', { name: en.fieldText }, { timeout: 5000 })
    expect(body.textContent).toBe('')

    fireEvent.click(view.getByRole('button', { name: en.cancel }))
    await waitFor(() => {
      expect(view.queryByRole('textbox', { name: en.fieldText })).toBeNull()
    })
  })
})

describe('detail header', () => {
  it('copies the open item body', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard(writeText)
    try {
      const { view } = await mountOpenItem([item()])

      fireEvent.click(view.getByRole('button', { name: en.copy }))

      await waitFor(() => {
        expect(view.getByRole('button', { name: en.copied })).toBeTruthy()
      })
      expect(writeText).toHaveBeenCalledWith('the captured body')
    } finally {
      restoreClipboard()
    }
  })

  it('copies a link address instead of its excerpt', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard(writeText)
    try {
      const link = item({
        kind: 'link',
        title: 'Example',
        textContent: 'link body',
        url: 'https://example.com',
      })
      const { view } = await mountOpenItem([link])

      fireEvent.click(view.getByRole('button', { name: en.copy }))

      await waitFor(() => { expect(writeText).toHaveBeenCalledWith('https://example.com') })
    } finally {
      restoreClipboard()
    }
  })

  it('offers no copy control for an item without text or address', async () => {
    const file = item({
      kind: 'file',
      title: 'report.pdf',
      textContent: undefined,
      driveNodeId: 'node_1',
      mimeType: 'application/pdf',
    })
    const { view } = await mountOpenItem([file])

    expect(view.queryByRole('button', { name: en.copy })).toBeNull()
    // A binary item has nothing to copy or edit, but it can still duplicate.
    expect(view.getByRole('button', { name: en.duplicate })).toBeTruthy()
  })

  it('keeps the label when the clipboard refuses the write', async () => {
    const writeText = vi.fn(async () => { throw new Error('denied') })
    stubClipboard(writeText)
    try {
      const { view } = await mountOpenItem([item()])

      fireEvent.click(view.getByRole('button', { name: en.copy }))

      await waitFor(() => { expect(writeText).toHaveBeenCalled() })
      expect(view.getByRole('button', { name: en.copy })).toBeTruthy()
      expect(view.queryByRole('button', { name: en.copied })).toBeNull()
    } finally {
      restoreClipboard()
    }
  })

  it('duplicates the open item and opens the copy', async () => {
    const createDuplicate = vi.fn(async (input: CreateCollectionItemInput) => item({
      id: 'clc_2',
      kind: input.kind,
      title: input.title ?? '',
      textContent: input.textContent,
      tags: input.tags ?? [],
      source: 'manual',
    }))
    const { view, store } = await mountOpenItem(
      [item({ sourceConversationId: 'conv-1', sourceMessageId: 'msg-1' })],
      { create: createDuplicate },
    )

    fireEvent.click(view.getByRole('button', { name: en.duplicate }))

    await waitFor(() => { expect(store.getSnapshot().openId).toBe('clc_2') })
    expect(createDuplicate).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'prompt',
      source: 'manual',
      title: 'Kept prompt',
      textContent: 'the captured body',
    }))
    // The source ids must not ride along: the service would answer a repeated
    // source message with the original item instead of storing the copy.
    expect(createDuplicate.mock.calls[0]?.[0]).not.toHaveProperty('sourceMessageId')
    expect(createDuplicate.mock.calls[0]?.[0]).not.toHaveProperty('sourceConversationId')
    expect(store.getSnapshot().items).toHaveLength(2)
    expect(view.getByText(en.sourceManual)).toBeTruthy()
  })

  it('ignores a second duplicate click while the capture is in flight', async () => {
    let resolveCreate: ((value: CollectionItemView) => void) | undefined
    const pending = new Promise<CollectionItemView>((resolve) => { resolveCreate = resolve })
    const createDuplicate = vi.fn(() => pending)
    const { view, store } = await mountOpenItem([item()], { create: createDuplicate })

    fireEvent.click(view.getByRole('button', { name: en.duplicate }))
    const busy = await waitFor(() => view.getByRole('button', { name: en.duplicating }))
    fireEvent.click(busy)

    // A duplicate is not idempotent, so the repeat click must not store again.
    expect(createDuplicate).toHaveBeenCalledTimes(1)

    resolveCreate?.(item({ id: 'clc_2', source: 'manual' }))
    await waitFor(() => { expect(store.getSnapshot().openId).toBe('clc_2') })
  })

  it('keeps the original item and reports a failed duplicate', async () => {
    const { view, store } = await mountOpenItem([item()], {
      create: async () => { throw new Error('network down') },
    })

    fireEvent.click(view.getByRole('button', { name: en.duplicate }))

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe('network down')
    expect(store.getSnapshot().openId).toBe('clc_1')
    expect(store.getSnapshot().items).toHaveLength(1)
    expect(view.getByRole('button', { name: en.duplicate })).toBeTruthy()
  })

  it('falls back to the localized failure when the duplicate cause carries no message', async () => {
    const { view } = await mountOpenItem([item()], {
      create: async () => { throw new Error('') },
    })

    fireEvent.click(view.getByRole('button', { name: en.duplicate }))

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe(en.duplicateFailed)
  })

  it('reports a non-error duplicate rejection with the localized failure', async () => {
    const { view } = await mountOpenItem([item()], {
      create: async () => { throw 'boom' },
    })

    fireEvent.click(view.getByRole('button', { name: en.duplicate }))

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe(en.duplicateFailed)
  })
})

describe('prompt task actions', () => {
  /**
   * Build Session and Workspace snapshots for the send-to-session dialog.
   * @param current - current Session id, or undefined when none is selected.
   * @returns a list whose current Session is a real, unarchived conversation.
   */
  function sendFixture(selected?: SessionId): { sessions: SessionListState; workspaces: WorkspaceSnapshot } {
    const sid = (id: string): SessionId => id as SessionId
    const archived = sid('s-archived')
    const other = sid('s-other')
    const selectedId = selected ?? sid('s-b1')
    return {
      sessions: {
        ids: [selectedId, other, archived],
        byId: {
          [selectedId]: sessionSummary(selectedId, 'Current task', { retainedBy: { mainView: 1 } }),
          [other]: sessionSummary('s-other', 'Other task'),
          [archived]: sessionSummary('s-archived', 'Archived task'),
        },
        phase: 'ready',
        projectionsBySession: {},
      },
      workspaces: {
        items: [],
        archivedSessionIds: [archived],
        pinnedSessionIds: [],
        state: 'idle',
        phase: 'ready',
        error: null,
      },
    }
  }

  it('offers new task and send to session only for prompts', async () => {
    const link = await mountOpenItem([item({
      id: 'clc_link',
      kind: 'link',
      title: 'A link',
      textContent: undefined,
      url: 'https://example.com',
    })])
    expect(link.view.queryByRole('button', { name: en.actionNewTask })).toBeNull()
    expect(link.view.queryByRole('button', { name: en.actionSendToSession })).toBeNull()
    link.view.unmount()

    const prompt = await mountOpenItem([item()])
    expect(prompt.view.getByRole('button', { name: en.actionNewTask })).toBeTruthy()
    expect(prompt.view.getByRole('button', { name: en.actionSendToSession })).toBeTruthy()
  })

  it('starts a new task with the open prompt', async () => {
    const startNewTask = vi.fn()
    const store = createCollectionsStore({ port: itemPort([item()]) })
    await store.actions.reload()
    store.actions.open('clc_1')
    const view = render(
      <CollectionsPage
        snapshot={store.getSnapshot()}
        actions={store.actions}
        create={create}
        startNewTask={startNewTask}
        openSessionWithPrompt={noopOpenSessionWithPrompt}
        useSessions={useEmptySessions}
        useWorkspaces={useEmptyWorkspaces}
        renderFactorySlot={noopRenderFactorySlot}
        t={t}
      />,
    )

    fireEvent.click(view.getByRole('button', { name: en.actionNewTask }))

    expect(startNewTask).toHaveBeenCalledWith('the captured body')
  })

  it('hands the current selection to the reusable workspace picker and opens that Session', async () => {
    const { sessions, workspaces } = sendFixture()
    const openSessionWithPrompt = vi.fn()
    const renderFactorySlot = vi.fn(() => <div data-testid="workspace-picker" />)
    const store = createCollectionsStore({ port: itemPort([item()]) })
    await store.actions.reload()
    store.actions.open('clc_1')
    const view = render(
      <CollectionsPage
        snapshot={store.getSnapshot()}
        actions={store.actions}
        create={create}
        startNewTask={noopNewTask}
        openSessionWithPrompt={openSessionWithPrompt}
        useSessions={selectorHook(sessions)}
        useWorkspaces={selectorHook(workspaces)}
        renderFactorySlot={renderFactorySlot}
        t={t}
      />,
    )

    fireEvent.click(view.getByRole('button', { name: en.actionSendToSession }))
    const dialog = view.getByRole('dialog', { name: en.sendToSessionTitle })

    expect(within(dialog).getByTestId('workspace-picker')).toBeTruthy()
    expect(renderFactorySlot).toHaveBeenCalledWith(
      'workspace.sessionPicker',
      expect.objectContaining({
        selectedSessionId: 's-b1',
      }),
      expect.anything(),
    )
    fireEvent.click(within(dialog).getByRole('button', { name: en.sendToSessionConfirm }))

    expect(openSessionWithPrompt).toHaveBeenCalledWith('s-b1', 'the captured body')
    expect(view.queryByRole('dialog', { name: en.sendToSessionTitle })).toBeNull()
  })

  it('waits for the dialog Send control after picking another Session', async () => {
    const { sessions, workspaces } = sendFixture()
    const openSessionWithPrompt = vi.fn()
    const renderFactorySlot: RenderFactorySlot = (_name, input) => {
      const picker = input as WorkspaceSessionPickerInput
      return (
        <button type="button" onClick={() => { picker.onPickSession('s-other' as SessionId) }}>
          Pick other
        </button>
      )
    }
    const store = createCollectionsStore({ port: itemPort([item()]) })
    await store.actions.reload()
    store.actions.open('clc_1')
    const view = render(
      <CollectionsPage
        snapshot={store.getSnapshot()}
        actions={store.actions}
        create={create}
        startNewTask={noopNewTask}
        openSessionWithPrompt={openSessionWithPrompt}
        useSessions={selectorHook(sessions)}
        useWorkspaces={selectorHook(workspaces)}
        renderFactorySlot={renderFactorySlot}
        t={t}
      />,
    )

    fireEvent.click(view.getByRole('button', { name: en.actionSendToSession }))
    const dialog = view.getByRole('dialog', { name: en.sendToSessionTitle })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pick other' }))

    expect(openSessionWithPrompt).not.toHaveBeenCalled()
    expect(view.getByRole('dialog', { name: en.sendToSessionTitle })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: en.sendToSessionConfirm }))

    expect(openSessionWithPrompt).toHaveBeenCalledWith('s-other', 'the captured body')
    expect(view.queryByRole('dialog', { name: en.sendToSessionTitle })).toBeNull()
  })

  it('disables Send until a session is chosen', async () => {
    const { sessions, workspaces } = sendFixture()
    const openSessionWithPrompt = vi.fn()
    const withoutCurrent: SessionListState = {
      ...sessions,
      byId: Object.fromEntries(
        Object.entries(sessions.byId).map(([id, row]) => [id, { ...row, retainedBy: {} }]),
      ) as SessionListState['byId'],
    }
    const store = createCollectionsStore({ port: itemPort([item()]) })
    await store.actions.reload()
    store.actions.open('clc_1')
    const view = render(
      <CollectionsPage
        snapshot={store.getSnapshot()}
        actions={store.actions}
        create={create}
        startNewTask={noopNewTask}
        openSessionWithPrompt={openSessionWithPrompt}
        useSessions={selectorHook(withoutCurrent)}
        useWorkspaces={selectorHook(workspaces)}
        renderFactorySlot={vi.fn(() => null)}
        t={t}
      />,
    )

    fireEvent.click(view.getByRole('button', { name: en.actionSendToSession }))
    const dialog = view.getByRole('dialog', { name: en.sendToSessionTitle })
    const open = within(dialog).getByRole('button', { name: en.sendToSessionConfirm }) as HTMLButtonElement
    expect(open.disabled).toBe(true)
    expect(openSessionWithPrompt).not.toHaveBeenCalled()
  })

  it('keeps the dialog open and reports a failed hand-off', async () => {
    const { sessions, workspaces } = sendFixture()
    const openSessionWithPrompt = vi.fn(() => { throw new Error('composer is busy') })
    const store = createCollectionsStore({ port: itemPort([item()]) })
    await store.actions.reload()
    store.actions.open('clc_1')
    const view = render(
      <CollectionsPage
        snapshot={store.getSnapshot()}
        actions={store.actions}
        create={create}
        startNewTask={noopNewTask}
        openSessionWithPrompt={openSessionWithPrompt}
        useSessions={selectorHook(sessions)}
        useWorkspaces={selectorHook(workspaces)}
        renderFactorySlot={vi.fn(() => null)}
        t={t}
      />,
    )

    fireEvent.click(view.getByRole('button', { name: en.actionSendToSession }))
    const dialog = view.getByRole('dialog', { name: en.sendToSessionTitle })
    fireEvent.click(within(dialog).getByRole('button', { name: en.sendToSessionConfirm }))

    const alert = await waitFor(() => within(dialog).getByRole('alert'))
    expect(alert.textContent).toBe('composer is busy')
    expect(view.getByRole('dialog', { name: en.sendToSessionTitle })).toBeTruthy()
  })
})

describe('new collection dialog', () => {
  it('spans the list column instead of sitting in a corner', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot()} actions={actions} create={create} {...basePageProps} t={t} />,
    )

    // The entry is the first control of the header, ahead of the search field,
    // and carries no width-bounding wrapper of its own.
    const entry = view.getByRole('button', { name: en.addEntry })
    const search = view.getByRole('searchbox')
    expect(entry.parentElement).toBe(search.parentElement?.parentElement)
    expect(entry.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(entry.className).not.toBe('')
    expect(entry.querySelector('svg')).toBeTruthy()

    fireEvent.click(entry)

    const dialog = view.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: en.kindPrompt })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: en.kindLink })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: en.kindFile })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: en.kindImage })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: en.kindVideo })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: en.kindDocument })).toBeTruthy()
  })

  it('captures a link through the dialog', async () => {
    const calls: unknown[] = []
    const createItem = async (input: unknown): Promise<void> => { calls.push(input) }
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot()} actions={actions} create={createItem} {...basePageProps} t={t} />,
    )

    fireEvent.click(view.getByRole('button', { name: en.addEntry }))
    const dialog = view.getByRole('dialog')

    // The link kind is preselected; fill the address and submit.
    const inputs = within(dialog).getAllByRole('textbox')
    const urlInput = inputs.find(input => (input as HTMLInputElement).placeholder === en.fieldUrlHint)
    expect(urlInput).toBeDefined()
    fireEvent.change(urlInput as HTMLElement, { target: { value: 'https://example.com/doc' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en.create }))
    await Promise.resolve()

    expect(calls).toEqual([expect.objectContaining({
      kind: 'link',
      url: 'https://example.com/doc',
    })])
  })

  it('edits a prompt through the Markdown editor and submits its Markdown', async () => {
    const calls: unknown[] = []
    const createItem = async (input: unknown): Promise<void> => { calls.push(input) }
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot()} actions={actions} create={createItem} {...basePageProps} t={t} />,
    )

    fireEvent.click(view.getByRole('button', { name: en.addEntry }))
    const dialog = view.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: en.kindPrompt }))

    const body = await within(dialog).findByRole('textbox', { name: en.fieldText }, { timeout: 5000 })
    const toolbar = within(dialog).getByRole('toolbar', { name: en.markdownToolbar })
    expect(within(toolbar).getByRole('button', { name: en.markdownBold })).toBeTruthy()
    const paragraph = body.querySelector('p')
    expect(paragraph).toBeTruthy()
    paragraph!.textContent = 'Prompt body'
    fireEvent.input(body)
    await settleEditor()
    fireEvent.click(within(dialog).getByRole('button', { name: en.create }))

    await waitFor(() => { expect(calls).toHaveLength(1) })
    expect(calls[0]).toMatchObject({
      kind: 'prompt',
      textContent: 'Prompt body',
    })
  })
})

describe('composer entry', () => {
  it('renders nothing while the entry is disabled', () => {
    const view = render(
      <ComposerEntry useCollections={selector => selector(snapshot())} open={vi.fn()} t={t} />,
    )
    expect(view.container.innerHTML).toBe('')
  })

  it('renders the entry once enabled and opens collections', () => {
    const open = vi.fn()
    const view = render(
      <ComposerEntry useCollections={selector => selector(snapshot({ showInComposer: true }))} open={open} t={t} />,
    )
    const button = view.getByRole('button', { name: en.composerEntry })
    button.click()
    expect(open).toHaveBeenCalledTimes(1)
  })
})

describe('save message action', () => {
  it('captures the message text when clicked', async () => {
    const save = vi.fn(async () => {})
    const view = render(
      <SaveMessageAction
        useCollections={selector => selector(snapshot())}
        save={save}
        messageId="msg-1"
        text="message body"
        t={t}
      />,
    )

    view.getByRole('button', { name: en.messageAction }).click()
    await Promise.resolve()

    expect(save).toHaveBeenCalledWith({ messageId: 'msg-1', text: 'message body' })
  })

  it('shows the saved state once collected', () => {
    const view = render(
      <SaveMessageAction
        useCollections={selector => selector(snapshot({ savedIds: new Set(['msg-1']) }))}
        save={vi.fn(async () => {})}
        messageId="msg-1"
        text="message body"
        t={t}
      />,
    )

    const button = view.getByRole('button', { name: en.messageActionDone })
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })
})

/** jsdom has no IntersectionObserver; this stub lets a test scroll the footer into view. */
class ObserverStub {
  static instances: ObserverStub[] = []
  readonly callback: IntersectionObserverCallback
  readonly options: IntersectionObserverInit | undefined
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.options = options
    ObserverStub.instances.push(this)
  }
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
  takeRecords = (): IntersectionObserverEntry[] => []
  intersect(): void {
    this.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    )
  }
}

describe('auto load more', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    ObserverStub.instances = []
  })

  it('appends the next page when the footer scrolls into view', async () => {
    vi.stubGlobal('IntersectionObserver', ObserverStub)
    const { port, calls } = pagedPort([
      [item()],
      [item({ id: 'clc_2', title: 'Second page item', textContent: 'second body' })],
    ])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    const view = render(<LivePage store={store} t={t} />)

    const observer = ObserverStub.instances[0]
    expect(observer).toBeDefined()
    // The observer roots on the list's own scroll viewport, not the window.
    expect(observer?.options?.root).toBe(view.getByRole('listbox').parentElement)
    expect(calls).toHaveLength(1)

    act(() => { observer?.intersect() })

    await waitFor(() => { expect(view.getByText('Second page item')).toBeTruthy() })
    expect(store.getSnapshot().items.map(entry => entry.id)).toEqual(['clc_1', 'clc_2'])
    expect(calls.map(query => query.page)).toEqual([1, 2])
  })

  it('keeps the loaded rows and waits for a retry after an append failure', async () => {
    vi.stubGlobal('IntersectionObserver', ObserverStub)
    const { port } = pagedPort([
      [item()],
      [item({ id: 'clc_2', title: 'Second page item', textContent: 'second body' })],
    ])
    const baseList = port.list.bind(port)
    let failOnce = true
    const list = vi.fn(async (query: ListCollectionItemsQuery) => {
      if ((query.page ?? 1) === 2 && failOnce) {
        failOnce = false
        throw new Error('network down')
      }
      return baseList(query)
    })
    port.list = list
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    const view = render(<LivePage store={store} t={t} />)

    act(() => { ObserverStub.instances[0]?.intersect() })
    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toContain(en.loadMoreFailed)
    // The first page stays on screen; the failure is reported in the footer.
    expect(view.getByText('Kept prompt')).toBeTruthy()
    expect(view.queryByRole('button', { name: en.loadMore })).toBeNull()
    // No observer is armed while the append waits for the reader's retry.
    expect(ObserverStub.instances).toHaveLength(1)

    fireEvent.click(within(alert).getByRole('button', { name: en.retry }))

    await waitFor(() => { expect(view.getByText('Second page item')).toBeTruthy() })
    expect(view.queryByRole('alert')).toBeNull()
    expect(list.mock.calls.filter(([query]) => query.page === 2)).toHaveLength(2)
    expect(store.getSnapshot().loadMoreError).toBeUndefined()
  })

  it('keeps the explicit load-more button without IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const { port, calls } = pagedPort([
      [item()],
      [item({ id: 'clc_2', title: 'Second page item', textContent: 'second body' })],
    ])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    const view = render(<LivePage store={store} t={t} />)

    const control = view.getByRole('button', { name: en.loadMore })
    expect(view.getByRole('listbox').parentElement?.contains(control)).toBe(true)
    fireEvent.click(control)

    await waitFor(() => { expect(view.getByText('Second page item')).toBeTruthy() })
    expect(calls.map(query => query.page)).toEqual([1, 2])
  })

  it('returns the list to the top when the active filter changes', async () => {
    const { port } = pagedPort([[item()]])
    const store = createCollectionsStore({ port })
    await store.actions.reload()
    const view = render(<LivePage store={store} t={t} />)
    const list = view.getByRole('listbox').parentElement as HTMLDivElement
    list.scrollTop = 240

    fireEvent.click(view.getByRole('button', { name: en.kindLink }))

    await waitFor(() => { expect(list.scrollTop).toBe(0) })
  })
})

/**
 * Minimal port for component specs that never call the remote surface.
 * @returns a port whose calls reject.
 */
function fakePort() {
  const reject = async (): Promise<never> => { throw new Error('unused') }
  return {
    list: reject,
    create: reject,
    retrieve: reject,
    update: reject,
    listPromptVersions: reject,
    retrievePromptVersion: reject,
    createPromptVersion: reject,
    activatePromptVersion: reject,
    listTags: reject,
    remove: reject,
    check: reject,
  }
}

/** Clipboard descriptor the jsdom environment had before any test stubbed it. */
const originalClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

/**
 * Install a stub clipboard for one test.
 * @param writeText - the replacement write implementation.
 */
function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  })
}

/** Put the environment's original clipboard back. */
function restoreClipboard(): void {
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    configurable: true,
    value: originalClipboard?.value,
  })
}

/**
 * Build one stored collection item.
 * @param overrides - fields to replace.
 * @returns the item view.
 */
function item(overrides: Partial<CollectionItemView> = {}): CollectionItemView {
  const kind = overrides.kind ?? 'prompt'
  return {
    id: 'clc_1',
    kind,
    title: 'Kept prompt',
    textContent: 'the captured body',
    ...(kind === 'prompt' ? { activePromptVersionNumber: 1 } : {}),
    tags: [],
    source: 'conversation',
    version: 1,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  }
}

/**
 * Build a port over one in-memory page of items.
 * @param seed - items the port serves.
 * @param overrides - calls to replace, such as a failing update.
 * @returns the port.
 */
function itemPort(
  seed: readonly CollectionItemView[],
  overrides: Partial<CollectionsPort> = {},
): CollectionsPort {
  /** Fail a call this fixture does not implement. */
  const reject = async (): Promise<never> => { throw new Error('unused') }
  let items = [...seed]
  const versions = new Map<string, { versionNumber: number; textContent: string; createdAt: number; updatedAt: number }[]>()
  const ensureVersions = (entry: CollectionItemView) => {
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
  return {
    list: async () => ({ items: [...items], page: 1, pageSize: 20, hasMore: false }),
    create: reject,
    retrieve: reject,
    listPromptVersions: async (collectionId) => {
      const current = items.find(entry => entry.id === collectionId)
      if (current === undefined) throw new Error('missing')
      return {
        items: ensureVersions(current)
          .map(version => ({
            versionNumber: version.versionNumber,
            createdAt: version.createdAt,
            updatedAt: version.updatedAt,
          }))
          .sort((left, right) => right.versionNumber - left.versionNumber),
        page: 1,
        pageSize: 200,
        hasMore: false,
      }
    },
    retrievePromptVersion: async (collectionId, versionNumber) => {
      const current = items.find(entry => entry.id === collectionId)
      if (current === undefined) throw new Error('missing')
      const version = ensureVersions(current).find(entry => entry.versionNumber === versionNumber)
      if (version === undefined) throw new Error('prompt version not found')
      return { ...version }
    },
    createPromptVersion: async (collectionId, input) => {
      const current = items.find(entry => entry.id === collectionId)
      if (current === undefined) throw new Error('missing')
      const list = ensureVersions(current)
      const nextNumber = Math.max(...list.map(version => version.versionNumber)) + 1
      const updated: CollectionItemView = {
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
    },
    activatePromptVersion: async (collectionId, versionNumber, input) => {
      const current = items.find(entry => entry.id === collectionId)
      if (current === undefined) throw new Error('missing')
      if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
        throw new Error('version conflict')
      }
      const target = ensureVersions(current).find(entry => entry.versionNumber === versionNumber)
      if (target === undefined) throw new Error('prompt version not found')
      const updated: CollectionItemView = {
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
    },
    listTags: async () => [],
    update: async (collectionId, patch) => {
      const current = items.find(entry => entry.id === collectionId)
      if (current === undefined) throw new Error('missing')
      const updated: CollectionItemView = {
        ...current,
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.textContent === undefined ? {} : { textContent: patch.textContent }),
        ...(patch.tags === undefined ? {} : { tags: patch.tags }),
        version: current.version + 1,
        updatedAt: current.updatedAt + 1_000,
      }
      items = items.map(entry => (entry.id === collectionId ? updated : entry))
      return updated
    },
    remove: reject,
    check: async () => new Set<string>(),
    ...overrides,
  }
}

/**
 * Build a port that serves fixed pages, so the sentinel can advance the cursor.
 * @param pages - one item array per page; pages before the last report more.
 * @returns the port and its list-call log.
 */
function pagedPort(pages: readonly (readonly CollectionItemView[])[]): {
  port: CollectionsPort
  calls: ListCollectionItemsQuery[]
} {
  const calls: ListCollectionItemsQuery[] = []
  const port = itemPort([])
  port.list = vi.fn(async (query: ListCollectionItemsQuery) => {
    calls.push(query)
    const index = (query.page ?? 1) - 1
    return {
      items: [...(pages[index] ?? [])],
      page: index + 1,
      pageSize: 20,
      hasMore: index < pages.length - 1,
    }
  })
  return { port, calls }
}

/** Let ProseMirror's DOM observer flush a simulated edit into React state. */
async function settleEditor(): Promise<void> {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

/**
 * Render the page against a live store, as the mode page does in the app.
 * @param props - the store and copy seat.
 * @returns the rendered page.
 */
interface LivePageProps {
  store: CollectionsStore
  t: (key: keyof typeof en) => string
  startNewTask?: (prompt: string) => void
  openSessionWithPrompt?: (sessionId: SessionId, prompt: string) => void
  useSessions?: SnapshotSelectorHook<SessionListState>
  useWorkspaces?: SnapshotSelectorHook<WorkspaceSnapshot>
  renderFactorySlot?: RenderFactorySlot
}

/**
 * Render the page against a live store, as the mode page does in the app.
 * @param props - the store, copy seat and optional action overrides.
 * @returns the rendered page.
 */
function LivePage({
  store,
  t: translate,
  startNewTask = noopNewTask,
  openSessionWithPrompt = noopOpenSessionWithPrompt,
  useSessions = useEmptySessions,
  useWorkspaces = useEmptyWorkspaces,
  renderFactorySlot = noopRenderFactorySlot,
}: LivePageProps) {
  const live = useSyncExternalStore(
    listener => store.subscribe(listener),
    () => store.getSnapshot(),
  )
  return (
    <CollectionsPage
      snapshot={live}
      actions={store.actions}
      create={create}
      startNewTask={startNewTask}
      openSessionWithPrompt={openSessionWithPrompt}
      useSessions={useSessions}
      useWorkspaces={useWorkspaces}
      renderFactorySlot={renderFactorySlot}
      t={translate}
    />
  )
}

/**
 * Load one item into a live store and open it.
 * @param seed - items the store lists.
 * @param overrides - port calls to replace.
 * @returns the rendered view and the store behind it.
 */
async function mountOpenItem(
  seed: readonly CollectionItemView[],
  overrides: Partial<CollectionsPort> = {},
): Promise<{ view: ReturnType<typeof render>; store: CollectionsStore }> {
  const store = createCollectionsStore({ port: itemPort(seed, overrides) })
  await store.actions.reload()
  store.actions.open(seed[0]?.id ?? '')
  const view = render(<LivePage store={store} t={t} />)
  return { view, store }
}
