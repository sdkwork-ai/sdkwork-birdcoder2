/**
 * Collections page: a three-column browsing surface modelled on the WeChat
 * favorites layout — a category rail, an item list, and a detail pane.
 *
 * The component receives everything through props (owner data, store snapshot,
 * actions and the `t` seat); it never reaches for ctx or subscribes itself.
 */
import { useState, type ReactNode } from 'react'
import { clsx } from 'clsx'

import type { CollectionItemView } from './collectionsPort.ts'
import type { CollectionFacet, CollectionsActions, CollectionsSnapshot, CreateItemInput } from './store.ts'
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
}: {
  item: CollectionItemView
  t: (key: CollectionsKey) => string
  onRemove: () => void
}): ReactNode {
  const kindCopy = KIND_LABEL[item.kind] ?? UNKNOWN_KIND_KEY
  return (
    <div className={css.detail}>
      <div className={css.detailHead}>
        <div className={css.detailTitle}>{item.title === '' ? t('untitled') : item.title}</div>
        <button type="button" className={css.detailRemove} onClick={onRemove}>
          {t('delete')}
        </button>
      </div>
      <div className={css.detailMeta}>
        <span>{t(kindCopy)}</span>
        <span>{formatCapturedAt(item.createdAt)}</span>
        <span>{item.source === 'conversation' ? t('sourceConversation') : t('sourceManual')}</span>
      </div>
      {item.textContent !== undefined && (
        <pre className={css.detailText}>{item.textContent}</pre>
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
 * Render the collections page.
 * @param props - snapshot, actions and localized copy.
 * @returns the page element.
 */
export function CollectionsPage({ snapshot, actions, create, t }: CollectionsPageProps): ReactNode {
  const openItem = snapshot.items.find(item => item.id === snapshot.openId)
  const [composing, setComposing] = useState(false)

  return (
    <div className={css.page}>
      <nav className={css.rail} aria-label={t('kinds')}>
        <div className={css.railGroupTitle}>{t('all')}</div>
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
              onClick={() => { actions.open(item.id) }}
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
          : (
            <CollectionDetail
              item={openItem}
              t={t}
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
          onClose={() => { setComposing(false) }}
          t={t}
        />
      )}
    </div>
  )
}
