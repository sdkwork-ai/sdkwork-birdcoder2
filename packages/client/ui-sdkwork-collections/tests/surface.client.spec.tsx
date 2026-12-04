// @vitest-environment jsdom
/**
 * Collections surface rendering: the page draws its three columns and the
 * composer entry stays absent until the user enables it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, within } from '@testing-library/react'

// Testing Library auto-cleanup needs a global afterEach, which this suite does
// not enable; render every case into a fresh container instead.
afterEach(() => { cleanup() })

import { ComposerEntry } from '../src/client/ComposerEntry.tsx'
import { CollectionsPage } from '../src/client/CollectionsPage.tsx'
import { SaveMessageAction } from '../src/client/SaveMessageAction.tsx'
import type { CollectionsSnapshot } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import { createCollectionsStore } from '../src/client/store.ts'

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
    expect(entry.parentElement).toBe(search.parentElement)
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
    remove: reject,
    check: reject,
  }
}
