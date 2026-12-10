/**
 * Collections page: a three-column browsing surface modelled on the WeChat
 * favorites layout — a category rail, an item list, and a detail pane.
 *
 * The component receives everything through props (owner data, store snapshot,
 * actions and the `t` seat); it never reaches for ctx or subscribes itself.
 *
 * Prompt and document items carry the user's own text, so the detail pane
 * doubles as an editor: double-clicking the title or the body, or pressing the
 * Edit control, swaps in a form that saves through `actions.updateItem`. The
 * same header copies the open item's content.
 */
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { clsx } from 'clsx'
import { useClipboardCopy } from '@deepseek-ai/dsh-client-ui-primitives/client'

import type { CollectionItemView } from './collectionsPort.ts'
import type {
  CollectionFacet,
  CollectionsActions,
  CollectionsSnapshot,
  CreateItemInput,
  UpdateItemPatch,
} from './store.ts'
import type { CollectionsKey } from './locales.ts'
import { NewItemDialog } from './NewItemDialog.tsx'
import { CollectionsAddIcon } from './icons.tsx'
import css from './CollectionsPage.module.css'

/** Props rendered by the collections page. */
export interface CollectionsPageProps {
  /** Current store snapshot. */
  snapshot: CollectionsSnapshot
  /** Complete mutation API. */
  actions: CollectionsActions
  /** Store creation action for the new-item dialog. */
  create: (input: CreateItemInput) => Promise<void>
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/** Category rail entries in render order. */
const FACETS: readonly { facet: CollectionFacet; copyKey: CollectionsKey }[] = [
  { facet: 'all', copyKey: 'all' },
  { facet: 'recent', copyKey: 'recent' },
  { facet: 'prompt', copyKey: 'kindPrompt' },
  { facet: 'link', copyKey: 'kindLink' },
  { facet: 'file', copyKey: 'kindFile' },
  { facet: 'image', copyKey: 'kindImage' },
  { facet: 'video', copyKey: 'kindVideo' },
  { facet: 'document', copyKey: 'kindDocument' },
]

/** Kinds whose body is the user's own text and can be edited in place. */
const TEXT_KINDS: ReadonlySet<string> = new Set(['prompt', 'document'])

/**
 * Whether the detail pane can edit one item's title and body.
 * @param item - the open item.
 * @returns `true` for the text kinds.
 */
function isTextItem(item: CollectionItemView): boolean {
  return TEXT_KINDS.has(item.kind)
}

/** Kind → localized label key. */
const UNKNOWN_KIND_KEY: CollectionsKey = 'kindUnknown'

/** Kind to localized label key. */
const KIND_LABEL: Record<string, CollectionsKey> = {
  prompt: 'kindPrompt',
  link: 'kindLink',
  file: 'kindFile',
  image: 'kindImage',
  video: 'kindVideo',
  document: 'kindDocument',
}

/**
 * Format a capture instant for the list row.
 * @param millis - epoch milliseconds.
 * @returns a locale-shaped date and time.
 */
function formatCapturedAt(millis: number): string {
  if (!Number.isFinite(millis) || millis <= 0) return ''
  return new Date(millis).toLocaleString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * Draw one list row.
 * @param props - item, selection state, and localized copy.
 * @returns the row element.
 */
function CollectionRow({
  item,
  selected,
  t,
}: {
  item: CollectionItemView
  selected: boolean
  t: (key: CollectionsKey) => string
}): ReactNode {
  const kindCopy = KIND_LABEL[item.kind] ?? UNKNOWN_KIND_KEY
  return (
    <div className={clsx(css.row, selected && css.rowSelected)} data-selected={selected || undefined}>
      <div className={css.rowHead}>
        <span className={css.rowKind}>{t(kindCopy)}</span>
        <span className={css.rowTime}>{formatCapturedAt(item.createdAt)}</span>
      </div>
      <div className={css.rowTitle}>{item.title === '' ? t('untitled') : item.title}</div>
      {item.textContent !== undefined && (
        <div className={css.rowExcerpt}>{firstLine(item.textContent)}</div>
      )}
    </div>
  )
}

/**
 * Take the first non-empty line of a captured payload.
 * @param text - captured text.
 * @returns the trimmed first line.
 */
function firstLine(text: string): string {
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed !== '') return trimmed
  }
  return ''
}

/**
 * Render the detail pane for the open item.
 * @param props - open item and localized copy.
 * @returns the detail element.
 */
function CollectionDetail({
  item,
  t,
  onRemove,
  onEdit,
}: {
  item: CollectionItemView
  t: (key: CollectionsKey) => string
  onRemove: () => void
  onEdit: () => void
}): ReactNode {
  const kindCopy = KIND_LABEL[item.kind] ?? UNKNOWN_KIND_KEY
  const editable = isTextItem(item)
  // A link's address is what the user wants on the clipboard; text kinds copy
  // their body. Binary kinds carry neither, so they offer no copy control.
  const copyText = item.url ?? item.textContent ?? ''
  const { copied, onCopy } = useClipboardCopy(copyText)
  return (
    <div className={css.detail}>
      <div className={css.detailHead}>
        <div
          className={clsx(css.detailTitle, editable && css.detailEditable)}
          onDoubleClick={editable ? onEdit : undefined}
        >
          {item.title === '' ? t('untitled') : item.title}
        </div>
        <div className={css.detailActions}>
          {copyText !== '' && (
            <button type="button" className={css.detailAction} onClick={onCopy}>
              {copied ? t('copied') : t('copy')}
            </button>
          )}
          {editable && (
            <button type="button" className={css.detailAction} onClick={onEdit}>
              {t('edit')}
            </button>
          )}
          <button type="button" className={css.detailAction} onClick={onRemove}>
            {t('delete')}
          </button>
        </div>
      </div>
      <div className={css.detailMeta}>
        <span>{t(kindCopy)}</span>
        <span>{formatCapturedAt(item.createdAt)}</span>
        <span>{item.source === 'conversation' ? t('sourceConversation') : t('sourceManual')}</span>
      </div>
      {editable && <div className={css.editHint}>{t('editHint')}</div>}
      {item.textContent !== undefined && (
        <pre
          className={clsx(css.detailText, editable && css.detailEditable)}
          onDoubleClick={editable ? onEdit : undefined}
        >
          {item.textContent}
        </pre>
      )}
      {item.url !== undefined && (
        <a className={css.detailLink} href={item.url} target="_blank" rel="noreferrer noopener">
          {item.url}
        </a>
      )}
      {item.driveNodeId !== undefined && (
        <div className={css.detailFile}>
          <span>{item.mimeType ?? t(kindCopy)}</span>
        </div>
      )}
    </div>
  )
}

/**
 * Inline editor for the open text item.
 *
 * A successful save is the caller's commit point: it clears the editing state,
 * which unmounts this form. A failure keeps the draft and reports in place so
 * no text is lost.
 * @param props - the edited item, the save callback and localized copy.
 * @returns the editor form.
 */
function CollectionEditor({
  item,
  t,
  save,
  onCancel,
}: {
  item: CollectionItemView
  t: (key: CollectionsKey) => string
  save: (patch: UpdateItemPatch) => Promise<void>
  onCancel: () => void
}): ReactNode {
  const [title, setTitle] = useState(item.title)
  const [body, setBody] = useState(item.textContent ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const submit = async (): Promise<void> => {
    // A second Enter while the request is in flight would write twice.
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await save({ title: title.trim(), textContent: body })
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== '' ? cause.message : t('editFailed'))
    } finally {
      setBusy(false)
    }
  }

  /** Leave the editor; a pending write keeps the draft on screen. */
  const cancel = (): void => {
    if (busy) return
    onCancel()
  }

  /**
   * Handle the keys both fields share.
   * @param event - the key event.
   */
  const handleEscape = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    cancel()
  }

  return (
    <div className={css.detail}>
      <input
        className={css.editTitle}
        aria-label={t('fieldTitle')}
        placeholder={t('fieldTitleHint')}
        value={title}
        autoFocus
        onChange={(event) => { setTitle(event.currentTarget.value) }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            void submit()
            return
          }
          handleEscape(event)
        }}
      />
      <div className={css.detailMeta}>
        <span>{t(KIND_LABEL[item.kind] ?? UNKNOWN_KIND_KEY)}</span>
        <span>{formatCapturedAt(item.createdAt)}</span>
        <span>{item.source === 'conversation' ? t('sourceConversation') : t('sourceManual')}</span>
      </div>
      <textarea
        className={css.editText}
        aria-label={t('fieldText')}
        value={body}
        rows={12}
        onChange={(event) => { setBody(event.currentTarget.value) }}
        onKeyDown={handleEscape}
      />
      {error !== undefined && <div className={css.editError} role="alert">{error}</div>}
      <div className={css.editActions}>
        <button type="button" className={css.editSecondary} disabled={busy} onClick={cancel}>
          {t('cancel')}
        </button>
        <button
          type="button"
          className={css.editPrimary}
          disabled={busy}
          onClick={() => { void submit() }}
        >
          {busy ? t('editSaving') : t('editSave')}
        </button>
      </div>
    </div>
  )
}

/**
 * Render the collections page.
 * @param props - snapshot, actions and localized copy.
 * @returns the page element.
 */
export function CollectionsPage({ snapshot, actions, create, t }: CollectionsPageProps): ReactNode {
  const openItem = snapshot.items.find(item => item.id === snapshot.openId)
  const [composing, setComposing] = useState(false)
  /**
   * Item whose detail pane is in edit mode. A row selection that lands on a
   * different item ends the session, so a draft never attaches to the wrong
   * item.
   */
  const [editingId, setEditingId] = useState<string | undefined>(undefined)

  return (
    <div className={css.page}>
      <nav className={css.rail} aria-label={t('kinds')}>
        {FACETS.map(entry => (
          <button
            key={entry.facet}
            type="button"
            className={clsx(css.railRow, snapshot.facet === entry.facet && css.railRowActive)}
            aria-current={snapshot.facet === entry.facet || undefined}
            onClick={() => { void actions.setFacet(entry.facet) }}
          >
            {t(entry.copyKey)}
          </button>
        ))}
      </nav>

      <section className={css.listColumn}>
        <div className={css.listHeader}>
          <button
            type="button"
            className={css.newItem}
            onClick={() => { setComposing(true) }}
          >
            <span className={css.newItemIcon} aria-hidden="true">
              <CollectionsAddIcon size={14} />
            </span>
            {t('addEntry')}
          </button>
          <input
            className={css.search}
            type="search"
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            value={snapshot.query}
            onChange={(event) => { void actions.setQuery(event.currentTarget.value) }}
          />
        </div>

        {snapshot.loading && <div className={css.state}>{t('loading')}</div>}

        {!snapshot.loading && snapshot.error !== undefined && (
          <div className={css.state}>
            <div>{t('loadFailed')}</div>
            <button type="button" className={css.stateAction} onClick={() => { void actions.reload() }}>
              {t('retry')}
            </button>
          </div>
        )}

        {!snapshot.loading && snapshot.error === undefined && snapshot.items.length === 0 && (
          <div className={css.state}>
            <div>{t('empty')}</div>
            <div className={css.stateHint}>{t('emptyHint')}</div>
          </div>
        )}

        <div className={css.list} role="listbox" aria-label={t('title')}>
          {snapshot.items.map(item => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={item.id === snapshot.openId}
              className={css.rowButton}
              onClick={() => {
                actions.open(item.id)
                if (editingId !== undefined && editingId !== item.id) setEditingId(undefined)
              }}
              onDoubleClick={isTextItem(item)
                ? () => {
                  actions.open(item.id)
                  setEditingId(item.id)
                }
                : undefined}
            >
              <CollectionRow item={item} selected={item.id === snapshot.openId} t={t} />
            </button>
          ))}
        </div>

        {snapshot.hasMore && (
          <button
            type="button"
            className={css.stateAction}
            disabled={snapshot.loadingMore}
            onClick={() => { void actions.loadMore() }}
          >
            {t('loadMore')}
          </button>
        )}
      </section>

      <section className={css.detailColumn}>
        {openItem === undefined
          ? <div className={css.state}>{t('selectItem')}</div>
          : editingId === openItem.id
            ? (
              <CollectionEditor
                key={openItem.id}
                item={openItem}
                t={t}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the save target is the open item.
                save={async (patch) => {
                  await actions.updateItem(openItem.id, patch)
                  setEditingId(undefined)
                }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- editor exit belongs to this pane.
                onCancel={() => { setEditingId(undefined) }}
              />
            )
            : (
              <CollectionDetail
                item={openItem}
                t={t}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the edit target is the open item.
                onEdit={() => { setEditingId(openItem.id) }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- removal needs the dialog copy.
                onRemove={() => {
                  if (!globalThis.confirm(t('deleteConfirm'))) return
                  void actions.remove(openItem.id)
                }}
              />
            )}
      </section>

      {composing && (
        <NewItemDialog
          create={create}
          // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- closing the sheet is local state.
          onClose={() => { setComposing(false) }}
          t={t}
        />
      )}
    </div>
  )
}
