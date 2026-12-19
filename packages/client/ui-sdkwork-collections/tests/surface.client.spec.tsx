// @vitest-environment jsdom
/**
 * Collections surface rendering: the page draws its three columns and the
 * composer entry stays absent until the user enables it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'

// Testing Library auto-cleanup needs a global afterEach, which this suite does
// not enable; render every case into a fresh container instead.
afterEach(() => { cleanup() })

import { ComposerEntry } from '../src/client/ComposerEntry.tsx'
import { CollectionsPage } from '../src/client/CollectionsPage.tsx'
import { SaveMessageAction } from '../src/client/SaveMessageAction.tsx'
import type { CollectionsSnapshot, CollectionsStore } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import { createCollectionsStore } from '../src/client/store.ts'
import type { CollectionItemView, CollectionsPort } from '../src/client/collectionsPort.ts'

/** Creation action stub for the dialog the page owns. */
const create = async (): Promise<void> => {}

/**
 * Read one dictionary entry.
 * @param key - dictionary key.
 * @returns the English copy.
 */
const t = (key: keyof typeof en): string => en[key]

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
    openId: undefined,
    savedIds: new Set<string>(),
    showInComposer: false,
    notice: undefined,
    ...overrides,
  }
}

describe('collections page', () => {
  it('shows the empty state when nothing is collected', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot()} actions={actions} create={create} t={t} />,
    )

    expect(view.getByText(en.empty)).toBeTruthy()
    expect(view.getByRole('listbox')).toBeTruthy()
    expect(view.getByRole('searchbox')).toBeTruthy()
  })

  it('renders the category rail with every kind', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(<CollectionsPage snapshot={snapshot()} actions={actions} create={create} t={t} />)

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
        t={t}
      />,
    )

    // Both the list row and the detail pane carry the title and the captured
    // excerpt, so the pane's own copy is asserted through its metadata row.
    expect(view.getAllByText('Kept prompt').length).toBeGreaterThanOrEqual(1)
    expect(view.getAllByText('the captured body').length).toBeGreaterThanOrEqual(1)
    expect(view.getByText(en.sourceConversation)).toBeTruthy()
  })

  it('shows the retry action when a load failed', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot({ page: 1, error: 'boom' })} actions={actions} create={create} t={t} />,
    )

    expect(view.getByRole('button', { name: en.retry })).toBeTruthy()
  })
})

describe('inline editing', () => {
  it('enters edit mode on a double click and cancels with Escape', async () => {
    const { view } = await mountOpenItem([item()])

    fireEvent.doubleClick(view.getByText('the captured body', { selector: 'pre' }))
    const body = view.getByRole('textbox', { name: en.fieldText })
    expect((body as HTMLTextAreaElement).value).toBe('the captured body')

    fireEvent.keyDown(body, { key: 'Escape' })

    expect(view.queryByRole('textbox', { name: en.fieldText })).toBeNull()
    expect(view.getByText('the captured body', { selector: 'pre' })).toBeTruthy()
  })

  it('saves the edited title and body from the Edit control', async () => {
    const { view, store } = await mountOpenItem([item()])

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    const title = view.getByRole('textbox', { name: en.fieldTitle })
    const body = view.getByRole('textbox', { name: en.fieldText })
    // Ordinary keys inside the fields change nothing; only the named gestures
    // save or cancel.
    fireEvent.keyDown(title, { key: 'a' })
    fireEvent.keyDown(body, { key: 'a' })
    fireEvent.change(title, { target: { value: 'Retitled' } })
    fireEvent.change(body, { target: { value: 'Edited body' } })
    fireEvent.click(view.getByRole('button', { name: en.editSave }))

    await waitFor(() => {
      expect(view.queryByRole('textbox', { name: en.fieldText })).toBeNull()
    })
    expect(store.getSnapshot().items[0]).toMatchObject({
      title: 'Retitled',
      textContent: 'Edited body',
      version: 2,
    })
    expect(view.getByText('Edited body', { selector: 'pre' })).toBeTruthy()
  })

  it('keeps the draft and reports a failed save', async () => {
    const { view } = await mountOpenItem([item()], {
      update: async () => { throw new Error('version conflict') },
    })

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    fireEvent.change(view.getByRole('textbox', { name: en.fieldText }), {
      target: { value: 'Still here' },
    })
    fireEvent.click(view.getByRole('button', { name: en.editSave }))

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe('version conflict')
    expect((view.getByRole('textbox', { name: en.fieldText }) as HTMLTextAreaElement).value)
      .toBe('Still here')
  })

  it('falls back to the localized failure when the cause carries no message', async () => {
    const { view } = await mountOpenItem([item()], {
      update: async () => { throw new Error('') },
    })

    fireEvent.click(view.getByRole('button', { name: en.edit }))
    fireEvent.click(view.getByRole('button', { name: en.editSave }))

    const alert = await waitFor(() => view.getByRole('alert'))
    expect(alert.textContent).toBe(en.editFailed)
  })

  it('reports a non-error rejection with the localized failure', async () => {
    const { view } = await mountOpenItem([item()], {
      update: async () => { throw 'boom' },
    })

    fireEvent.click(view.getByRole('button', { name: en.edit }))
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
    expect(view.getByText('second body', { selector: 'pre' })).toBeTruthy()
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
    fireEvent.doubleClick(view.getByText('link body', { selector: 'pre' }))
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
    const body = view.getByRole('textbox', { name: en.fieldText })
    expect((body as HTMLTextAreaElement).value).toBe('')

    fireEvent.click(view.getByRole('button', { name: en.cancel }))
    expect(view.queryByRole('textbox', { name: en.fieldText })).toBeNull()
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
})

describe('new collection dialog', () => {
  it('spans the list column instead of sitting in a corner', () => {
    const actions = createCollectionsStore({ port: fakePort() }).actions
    const view = render(
      <CollectionsPage snapshot={snapshot()} actions={actions} create={create} t={t} />,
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
      <CollectionsPage snapshot={snapshot()} actions={actions} create={createItem} t={t} />,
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
  return {
    id: 'clc_1',
    kind: 'prompt',
    title: 'Kept prompt',
    textContent: 'the captured body',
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
  return {
    list: async () => ({ items: [...seed], page: 1, pageSize: 20, hasMore: false }),
    create: reject,
    retrieve: reject,
    listTags: async () => [],
    update: async (collectionId, patch) => {
      const current = seed.find(entry => entry.id === collectionId)
      if (current === undefined) throw new Error('missing')
      return {
        ...current,
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.textContent === undefined ? {} : { textContent: patch.textContent }),
        ...(patch.tags === undefined ? {} : { tags: patch.tags }),
        version: current.version + 1,
      }
    },
    remove: reject,
    check: async () => new Set<string>(),
    ...overrides,
  }
}

/**
 * Render the page against a live store, as the mode page does in the app.
 * @param props - the store and copy seat.
 * @returns the rendered page.
 */
function LivePage({ store, t }: { store: CollectionsStore; t: (key: keyof typeof en) => string }) {
  const live = useSyncExternalStore(
    listener => store.subscribe(listener),
    () => store.getSnapshot(),
  )
  return <CollectionsPage snapshot={live} actions={store.actions} create={create} t={t} />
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
