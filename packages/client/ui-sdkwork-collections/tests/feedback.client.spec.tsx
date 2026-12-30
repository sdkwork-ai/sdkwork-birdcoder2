// @vitest-environment jsdom
/**
 * Save-control feedback: the tooltip keeps naming the action, and a failed
 * capture reports through the store notice that the toast host renders.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'

import { SaveMessageAction } from '../src/client/SaveMessageAction.tsx'
import { createCollectionsStore } from '../src/client/store.ts'
import type { CollectionsSnapshot } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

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
    loadMoreError: undefined,
    openId: undefined,
    savedIds: new Set<string>(),
    showInComposer: false,
    notice: undefined,
    ...overrides,
  }
}

describe('save control feedback', () => {
  it('keeps the tooltip naming the action after a failure', async () => {
    const save = vi.fn(async () => { throw new Error('route missing') })
    const onError = vi.fn()
    const view = render(
      <SaveMessageAction
        useCollections={selector => selector(snapshot())}
        save={save}
        onError={onError}
        messageId="msg-1"
        text="body"
        t={t}
      />,
    )

    fireEvent.click(view.getByRole('button', { name: en.messageAction }))
    await Promise.resolve()
    await Promise.resolve()

    // The control still reads as the action it performs, not as an error.
    expect(view.getByRole('button', { name: en.messageAction })).toBeTruthy()
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('names the saved state once collected', () => {
    const view = render(
      <SaveMessageAction
        useCollections={selector => selector(snapshot({ savedIds: new Set(['msg-1']) }))}
        save={vi.fn(async () => {})}
        messageId="msg-1"
        text="body"
        t={t}
      />,
    )
    expect(view.getByRole('button', { name: en.messageActionDone })).toBeTruthy()
  })
})

describe('collections notice', () => {
  it('starts with no notice and clears on dismiss', () => {
    const store = createCollectionsStore({ port: unreachablePort() })
    expect(store.getSnapshot().notice).toBeUndefined()

    store.actions.notify({ kind: 'error', text: 'boom' })
    expect(store.getSnapshot().notice).toMatchObject({ kind: 'error', text: 'boom', seq: 1 })

    store.actions.dismissNotice()
    expect(store.getSnapshot().notice).toBeUndefined()
  })

  it('restarts the banner for a repeated notice', () => {
    const store = createCollectionsStore({ port: unreachablePort() })
    store.actions.notify({ kind: 'error', text: 'boom' })
    store.actions.notify({ kind: 'error', text: 'boom' })
    expect(store.getSnapshot().notice?.seq).toBe(2)
  })
})

/**
 * Minimal port for specs that never reach the remote surface.
 * @returns a port whose calls reject.
 */
function unreachablePort() {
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
    remove: reject,
    check: reject,
    listTags: reject,
  }
}
