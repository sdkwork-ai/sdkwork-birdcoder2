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
 * same header copies the open item's content and duplicates it as a new item.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { clsx } from 'clsx'
import {
  IconChevronDownOutlineRegular,
  MarkdownText,
  Menu,
  Tooltip,
  useClipboardCopy,
  type MarkdownLabels,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RenderFactorySlot, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'

import type { CollectionItemView, CollectionTagCountView, PromptVersionSummary } from './collectionsPort.ts'
import type {
  CollectionFacet,
  CollectionsActions,
  CollectionsSnapshot,
  CreateItemInput,
  UpdateItemPatch,
} from './store.ts'
import type { CollectionsKey } from './locales.ts'
import { NewItemDialog } from './NewItemDialog.tsx'
import { MarkdownEditor } from './LazyMarkdownEditor.tsx'
import { SendToSessionDialog } from './SendToSessionDialog.tsx'
import { TagEditor } from './TagEditor.tsx'
import {
  CollectionsAddIcon,
  CollectionsCloseIcon,
  CollectionsTagIcon,
} from './icons.tsx'
import { normalizeTagToken } from './tagModel.ts'
import { useAutoLoadMore } from './useAutoLoadMore.ts'
import css from './CollectionsPage.module.css'

/** Props rendered by the collections page. */
export interface CollectionsPageProps {
  /** Current store snapshot. */
  snapshot: CollectionsSnapshot
  /** Complete mutation API. */
  actions: CollectionsActions
  /** Store creation action for the new-item dialog. */
  create: (input: CreateItemInput) => Promise<void>
  /** Open a new task with the prompt in the composer. */
  startNewTask: (prompt: string) => void
  /** Open an existing Session with the prompt appended to its composer. */
  openSessionWithPrompt: (sessionId: SessionId, prompt: string) => void
  /** Selector hook over the live Session list. */
  useSessions: SnapshotSelectorHook<SessionListState>
  /** Selector hook over the live Workspace list. */
  useWorkspaces: SnapshotSelectorHook<WorkspaceSnapshot>
  /** Framework Factory renderer for the reusable workspace/session picker. */
  renderFactorySlot: RenderFactorySlot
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
      {item.tags.length > 0 && (
        <div className={css.rowTags}>
          {item.tags.slice(0, 3).map(tag => (
            <span key={tag} className={css.tagChip} title={tag}>{tag}</span>
          ))}
          {item.tags.length > 3 && (
            <span className={css.tagChipMore}>+{item.tags.length - 3}</span>
          )}
        </div>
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
 * Tag filter popover anchored to the button at the right of the search
 * field. Selecting tags narrows the list server-side to items carrying
 * every selected tag; the popover stays open while selecting so several
 * tags can be combined, and closes on outside click or Escape.
 * @param props - tag catalog, active selection, toggle/clear callbacks and copy.
 * @returns the popover anchor and panel.
 */
function TagFilterPopover({
  availableTags,
  selectedTags,
  onToggle,
  onClear,
  t,
}: {
  availableTags: readonly CollectionTagCountView[]
  selectedTags: readonly string[]
  onToggle: (tag: string) => void
  onClear: () => void
  t: (key: CollectionsKey) => string
}): ReactNode {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const needle = normalizeTagToken(filter)
  const visible = availableTags.filter(
    entry => needle === '' || normalizeTagToken(entry.tag).includes(needle),
  )
  const selectedIds = selectedTags.map(tag => `tag:${tag}`)
  const items: MenuEntry[] = availableTags.length === 0
    ? [{ type: 'label', id: 'empty-tags', text: t('noTags') }]
    : visible.map((entry) => {
      const selected = selectedTags.includes(entry.tag)
      return {
        id: `tag:${entry.tag}`,
        label: (
          <span className={css.tagFilterLabel}>
            <span className={css.tagFilterName} title={entry.tag}>{entry.tag}</span>
            <span className={css.tagFilterCount} aria-hidden="true">{entry.count}</span>
            {selected && <span className={css.srOnly}>, {t('selected')}</span>}
          </span>
        ),
      }
    })
  const footer: readonly MenuEntry[] | undefined = selectedTags.length === 0
    ? undefined
    : [{ id: 'clear-filters', label: t('clearFilters') }]

  /** Close the menu and drop its search text for the next opening. */
  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the popover owns this callback.
  const close = (): void => {
    setOpen(false)
    setFilter('')
  }

  /** Toggle one tag, or clear every filter from the footer row. */
  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the popover owns this callback.
  const select = (id: string): void => {
    if (id === 'clear-filters') {
      onClear()
      return
    }
    onToggle(id.slice('tag:'.length))
  }

  return (
    <Menu
      open={open}
      className={css.tagFilterWrap}
      anchor={(
        <Tooltip label={t('tagFilter')} side="bottom" delayMs={400} portal>
          <button
            type="button"
            className={clsx(css.tagFilterBtn, selectedTags.length > 0 && css.tagFilterBtnActive)}
            aria-label={selectedTags.length > 0
              ? `${t('tagFilter')}, ${selectedTags.length} ${t('selected')}`
              : t('tagFilter')}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => {
              if (open) close()
              else {
                setFilter('')
                setOpen(true)
              }
            }}
          >
            <CollectionsTagIcon size={15} />
            {selectedTags.length > 0 && (
              <span className={css.tagFilterBadge} aria-hidden="true">
                {selectedTags.length > 99 ? '99+' : selectedTags.length}
              </span>
            )}
          </button>
        </Tooltip>
      )}
      items={items}
      selectedIds={selectedIds}
      onSelect={select}
      onClose={close}
      footer={footer}
      align="end"
      portal
      maxVisibleRows={8}
      listClassName={css.tagFilterPanel}
      search={availableTags.length === 0
        ? undefined
        : {
          label: t('tagSearchPlaceholder'),
          clearLabel: t('clearTags'),
          value: filter,
          onChange: setFilter,
          emptyMessage: t('noMatchingTags'),
        }}
    />
  )
}

/**
 * Version selector for the open prompt item.
 * @param props - version history, busy state, selection callback and copy.
 * @returns the version trigger menu.
 */
function PromptVersionPicker({
  versions,
  activeVersionNumber,
  busy,
  onSelect,
  t,
}: {
  versions: readonly PromptVersionSummary[]
  activeVersionNumber: number | undefined
  busy: boolean
  onSelect: (versionNumber: number) => void
  t: (key: CollectionsKey) => string
}): ReactNode {
  const [open, setOpen] = useState(false)
  const ordered = [...versions].sort((left, right) => right.versionNumber - left.versionNumber)
  const active = ordered.find(version => version.versionNumber === activeVersionNumber) ?? ordered.at(0)
  if (active === undefined) return null
  const items: MenuEntry[] = ordered.map(version => ({
    id: String(version.versionNumber),
    label: (
      <span className={css.versionOption}>
        <span className={css.versionOptionLabel}>{`${t('version')} ${version.versionNumber}`}</span>
        <span className={css.versionOptionTime}>{formatCapturedAt(version.createdAt)}</span>
      </span>
    ),
  }))
  const toggle = (): void => { setOpen(current => !current) }
  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the picker owns its menu callbacks.
  const close = (): void => { setOpen(false) }
  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the picker owns its menu callbacks.
  const select = (versionId: string): void => {
    close()
    const versionNumber = Number(versionId)
    if (Number.isInteger(versionNumber) && versionNumber > 0) onSelect(versionNumber)
  }
  return (
    <Menu
      open={open}
      className={css.versionWrap}
      anchor={(
        <button
          type="button"
          className={css.versionTrigger}
          aria-label={t('versionSwitcher')}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-busy={busy || undefined}
          title={t('versionSwitcher')}
          disabled={busy}
          onClick={toggle}
        >
          <span>{`${t('versionShortPrefix')}${active.versionNumber}`}</span>
          <IconChevronDownOutlineRegular size={12} />
        </button>
      )}
      items={items}
      selectedIds={[String(active.versionNumber)]}
      onSelect={select}
      onClose={close}
      align="start"
      portal
      listClassName={css.versionPanel}
    />
  )
}

/**
 * Render the detail pane for the open item.
 * @param props - open item and localized copy.
 * @returns the detail element.
 */
function CollectionDetail({
  item,
  availableTags,
  onSaveTags,
  t,
  onRemove,
  onEdit,
  onDuplicate,
  onNewTask,
  onSendToSession,
  promptVersions,
  promptVersionsLoading,
  promptVersionsError,
  onReloadVersions,
  onSwitchVersion,
  onNewVersion,
}: {
  item: CollectionItemView
  availableTags: readonly CollectionTagCountView[]
  onSaveTags: (tags: string[]) => Promise<void>
  t: (key: CollectionsKey) => string
  onRemove: () => void
  onEdit: () => void
  onDuplicate: () => Promise<void>
  onNewTask: () => void
  onSendToSession: () => void
  promptVersions: readonly PromptVersionSummary[] | undefined
  promptVersionsLoading: boolean
  promptVersionsError: string | undefined
  onReloadVersions: () => void
  onSwitchVersion: (versionNumber: number) => Promise<void>
  onNewVersion: () => void
}): ReactNode {
  const kindCopy = KIND_LABEL[item.kind] ?? UNKNOWN_KIND_KEY
  const editable = isTextItem(item)
  // Only a prompt carries text meant to start a task or travel to a Session.
  const hasPrompt = item.kind === 'prompt' && item.textContent !== undefined && item.textContent.trim() !== ''
  // A link's address is what the user wants on the clipboard; text kinds copy
  // their body. Binary kinds carry neither, so they offer no copy control.
  const copyText = item.url ?? item.textContent ?? ''
  const markdownLabels = useMemo((): MarkdownLabels => ({
    code: {
      copyLabel: t('markdownCodeCopy'),
      copiedLabel: t('copied'),
      toolbarLabels: {
        codeLabel: t('markdownCodeBlockTitle'),
        wrapLabel: t('markdownCodeWrap'),
        unwrapLabel: t('markdownCodeUnwrap'),
      },
    },
    footnotes: t('markdownFootnotes'),
  }), [t])
  const { copied, onCopy } = useClipboardCopy(copyText)
  const [tagsOpen, setTagsOpen] = useState(false)
  const [draftTags, setDraftTags] = useState<string[]>(item.tags)
  const [tagsBusy, setTagsBusy] = useState(false)
  const [tagsError, setTagsError] = useState<string | undefined>(undefined)
  const [duplicateBusy, setDuplicateBusy] = useState(false)
  const [duplicateError, setDuplicateError] = useState<string | undefined>(undefined)
  const [versionBusy, setVersionBusy] = useState(false)
  const [versionError, setVersionError] = useState<string | undefined>(undefined)
  const activeVersions = item.kind === 'prompt' ? promptVersions : undefined

  /** Open the tag panel seeded from the item's stored tags. */
  const openTags = (): void => {
    setDraftTags(item.tags)
    setTagsError(undefined)
    setTagsOpen(true)
  }

  /** Save the tag panel; a failure keeps it open with the draft intact. */
  const submitTags = async (): Promise<void> => {
    if (tagsBusy) return
    setTagsBusy(true)
    setTagsError(undefined)
    try {
      await onSaveTags(draftTags)
      setTagsOpen(false)
    } catch (cause) {
      setTagsError(cause instanceof Error && cause.message !== '' ? cause.message : t('editFailed'))
    } finally {
      setTagsBusy(false)
    }
  }

  /**
   * Duplicate the open item; the store opens the copy on success. A second
   * click while the capture is in flight would store a second copy, so the
   * busy guard owns the repeat. A failure keeps the original item on screen
   * and reports beside the header.
   */
  const submitDuplicate = async (): Promise<void> => {
    if (duplicateBusy) return
    setDuplicateBusy(true)
    setDuplicateError(undefined)
    try {
      await onDuplicate()
    } catch (cause) {
      setDuplicateError(cause instanceof Error && cause.message !== '' ? cause.message : t('duplicateFailed'))
    } finally {
      setDuplicateBusy(false)
    }
  }
  /** Switch the active prompt version; a failure keeps the current body. */
  const switchVersion = async (versionNumber: number): Promise<void> => {
    if (versionBusy) return
    setVersionBusy(true)
    setVersionError(undefined)
    try {
      await onSwitchVersion(versionNumber)
    } catch (cause) {
      setVersionError(cause instanceof Error && cause.message !== '' ? cause.message : t('versionSwitchFailed'))
    } finally {
      setVersionBusy(false)
    }
  }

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
          {hasPrompt && (
            <>
              <button type="button" className={css.detailAction} onClick={onNewTask}>
                {t('actionNewTask')}
              </button>
              <button type="button" className={css.detailAction} onClick={onSendToSession}>
                {t('actionSendToSession')}
              </button>
            </>
          )}
          {copyText !== '' && (
            <button type="button" className={css.detailAction} onClick={onCopy}>
              {copied ? t('copied') : t('copy')}
            </button>
          )}
          <button
            type="button"
            className={css.detailAction}
            disabled={duplicateBusy}
            onClick={() => { void submitDuplicate() }}
          >
            {duplicateBusy ? t('duplicating') : t('duplicate')}
          </button>
          {editable && (
            <button type="button" className={css.detailAction} onClick={onEdit}>
              {t('edit')}
            </button>
          )}
          {item.kind === 'prompt' && (
            <button type="button" className={css.detailAction} onClick={onNewVersion}>
              {t('newVersion')}
            </button>
          )}
          <button type="button" className={css.detailAction} onClick={onRemove}>
            {t('delete')}
          </button>
        </div>
      </div>
      {duplicateError !== undefined && <div className={css.editError} role="alert">{duplicateError}</div>}
      <div className={css.detailInfo} data-collections-detail-info="">
        <div className={css.detailMeta}>
          <span>{t(kindCopy)}</span>
          <span>{formatCapturedAt(item.createdAt)}</span>
          <span>{item.source === 'conversation' ? t('sourceConversation') : t('sourceManual')}</span>
        </div>
        <span className={css.detailInfoDivider} aria-hidden="true" />
        <div className={css.detailTags}>
          <span className={css.detailTagsLabel}>{t('tags')}</span>
          {item.tags.map(tag => (
            <span key={tag} className={css.detailTagChip} title={tag}>
              {tag}
            </span>
          ))}
          <button type="button" className={css.detailAction} onClick={openTags}>
            {item.tags.length === 0 ? t('setTags') : t('editTags')}
          </button>
        </div>
        {item.kind === 'prompt' && (
          <>
            <span className={css.detailInfoDivider} aria-hidden="true" />
            <div className={css.detailVersions}>
              <span className={css.detailTagsLabel}>{t('version')}</span>
              {promptVersionsLoading
                ? <span className={css.versionStatus}>{t('versionLoading')}</span>
                : promptVersionsError !== undefined
                  ? (
                    <>
                      <span className={css.versionStatus} title={promptVersionsError}>
                        {t('versionLoadFailed')}
                      </span>
                      <button type="button" className={css.detailAction} onClick={onReloadVersions}>
                        {t('retry')}
                      </button>
                    </>
                  )
                  : activeVersions !== undefined && activeVersions.length > 0 && (
                    <PromptVersionPicker
                      versions={activeVersions}
                      activeVersionNumber={item.activePromptVersionNumber}
                      busy={versionBusy}
                      // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the detail pane owns version switching.
                      onSelect={(versionNumber) => { void switchVersion(versionNumber) }}
                      t={t}
                    />
                  )}
            </div>
          </>
        )}
        {editable && (
          <>
            <span className={css.detailInfoDivider} aria-hidden="true" />
            <div className={css.editHint} title={t('editHint')}>{t('editHint')}</div>
          </>
        )}
      </div>
      {versionError !== undefined && <div className={css.editError} role="alert">{versionError}</div>}
      {tagsOpen && (
        <div className={css.tagEditPanel}>
          <TagEditor
            value={draftTags}
            suggestions={availableTags}
            // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the draft lives in this pane.
            onChange={(next) => { setDraftTags(next) }}
            t={t}
            autoFocus
          />
          {tagsError !== undefined && <div className={css.editError} role="alert">{tagsError}</div>}
          <div className={css.editActions}>
            <button
              type="button"
              className={css.editSecondary}
              disabled={tagsBusy}
              onClick={() => { setTagsOpen(false) }}
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              className={css.editPrimary}
              disabled={tagsBusy}
              onClick={() => { void submitTags() }}
            >
              {tagsBusy ? t('editSaving') : t('done')}
            </button>
          </div>
        </div>
      )}
      {item.textContent !== undefined && (
        <div
          className={clsx(css.detailText, editable && css.detailEditable)}
          onDoubleClick={editable ? onEdit : undefined}
        >
          <MarkdownText text={item.textContent} labels={markdownLabels} />
        </div>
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
  availableTags,
  t,
  save,
  onCancel,
  creatingVersion = false,
}: {
  item: CollectionItemView
  availableTags: readonly CollectionTagCountView[]
  t: (key: CollectionsKey) => string
  save: (patch: UpdateItemPatch) => Promise<void>
  onCancel: () => void
  creatingVersion?: boolean
}): ReactNode {
  const [title, setTitle] = useState(item.title)
  const [body, setBody] = useState(item.textContent ?? '')
  const [tags, setTags] = useState<string[]>(item.tags)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const submit = async (): Promise<void> => {
    // A second Enter while the request is in flight would write twice.
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await save({ title: title.trim(), textContent: body, tags })
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== ''
        ? cause.message
        : t(creatingVersion ? 'versionCreateFailed' : 'editFailed'))
    } finally {
      setBusy(false)
    }
  }

  /** Leave the editor; a pending write keeps the draft on screen. */
  // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the inline editor passes cancel to its Markdown editor.
  const cancel = (): void => {
    if (busy) return
    onCancel()
  }

  /**
   * Handle the title field's Escape key.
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
      <div className={css.fieldBlock}>
        <span className={css.detailTagsLabel}>{t('tags')}</span>
        <TagEditor
          value={tags}
          suggestions={availableTags}
          // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the draft lives in this form.
          onChange={(next) => { setTags(next) }}
          t={t}
        />
      </div>
      <MarkdownEditor
        value={body}
        onChange={setBody}
        ariaLabel={t('fieldText')}
        placeholder={t('fieldTextPlaceholder')}
        t={t}
        onEscape={cancel}
        tall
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
          {busy ? t('editSaving') : creatingVersion ? t('saveNewVersion') : t('editSave')}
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
export function CollectionsPage({
  snapshot,
  actions,
  create,
  startNewTask,
  openSessionWithPrompt,
  useSessions,
  useWorkspaces,
  renderFactorySlot,
  t,
}: CollectionsPageProps): ReactNode {
  const openItem = snapshot.items.find(item => item.id === snapshot.openId)
  const [composing, setComposing] = useState(false)
  /** Prompt text staged for the send-to-session dialog, when it is open. */
  const [sendPrompt, setSendPrompt] = useState<string | undefined>(undefined)
  const filtering = snapshot.query.trim() !== '' || snapshot.selectedTags.length > 0
  /**
   * Item whose detail pane is in edit mode. A row selection that lands on a
   * different item ends the session, so a draft never attaches to the wrong
   * item.
   */
  const [editingId, setEditingId] = useState<string | undefined>(undefined)
  /** Whether the open editor saves its result as a new prompt version. */
  const [editingNewVersion, setEditingNewVersion] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  // A new facet, query or tag selection reads a fresh list from its first
  // page, so the list column returns to the top instead of keeping the old
  // scroll offset and immediately asking for that list's next page.
  const filterKey = `${snapshot.facet}\u0000${snapshot.query}\u0000${snapshot.selectedTags.join('\u0000')}`
  const previousFilterKey = useRef(filterKey)
  useEffect(() => {
    if (previousFilterKey.current === filterKey) return
    previousFilterKey.current = filterKey
    if (listRef.current !== null) listRef.current.scrollTop = 0
  }, [filterKey])
  const loadMore = useCallback((): void => { void actions.loadMore() }, [actions])
  useAutoLoadMore({
    scrollRoot: listRef,
    sentinel: sentinelRef,
    hasMore: snapshot.hasMore,
    loading: snapshot.loading || snapshot.loadingMore,
    failed: snapshot.loadMoreError !== undefined,
    onReach: loadMore,
  })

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
          <div className={css.searchRow}>
            <input
              className={css.search}
              type="search"
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              value={snapshot.query}
              onChange={(event) => { void actions.setQuery(event.currentTarget.value) }}
            />
            <TagFilterPopover
              availableTags={snapshot.availableTags}
              selectedTags={snapshot.selectedTags}
              // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the toggle is the store action.
              onToggle={(tag) => { void actions.toggleTag(tag) }}
              // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the clear is the store action.
              onClear={() => { void actions.clearTags() }}
              t={t}
            />
          </div>
          {snapshot.selectedTags.length > 0 && (
            <div className={css.activeFilters}>
              {snapshot.selectedTags.map(tag => (
                <span key={tag} className={css.activeChip}>
                  <span className={css.activeChipText} title={tag}>{tag}</span>
                  <button
                    type="button"
                    className={css.activeChipRemove}
                    aria-label={`${t('removeTag')}: ${tag}`}
                    onClick={() => { void actions.toggleTag(tag) }}
                  >
                    <CollectionsCloseIcon size={11} />
                  </button>
                </span>
              ))}
              <button
                type="button"
                className={css.clearFiltersBtn}
                onClick={() => { void actions.clearTags() }}
              >
                {t('clearFilters')}
              </button>
            </div>
          )}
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
            <div>{filtering ? t('emptyFiltered') : t('empty')}</div>
            {!filtering && <div className={css.stateHint}>{t('emptyHint')}</div>}
          </div>
        )}

        <div className={css.list} ref={listRef}>
          <div role="listbox" aria-label={t('title')}>
            {snapshot.items.map(item => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={item.id === snapshot.openId}
                className={css.rowButton}
                onClick={() => {
                  actions.open(item.id)
                  if (editingId !== undefined && editingId !== item.id) {
                    setEditingId(undefined)
                    setEditingNewVersion(false)
                  }
                }}
                onDoubleClick={isTextItem(item)
                  ? () => {
                    actions.open(item.id)
                    setEditingId(item.id)
                    setEditingNewVersion(false)
                  }
                  : undefined}
              >
                <CollectionRow item={item} selected={item.id === snapshot.openId} t={t} />
              </button>
            ))}
          </div>

          {/* The footer is the scroll sentinel; its button also serves
              browsers without IntersectionObserver and retries a failed
              append without dropping the rows already on screen. */}
          {snapshot.hasMore && (
            <div
              className={css.loadMoreFooter}
              ref={sentinelRef}
              data-collections-sentinel=""
            >
              {snapshot.loadMoreError === undefined
                ? (
                  <button
                    type="button"
                    className={css.stateAction}
                    disabled={snapshot.loadingMore}
                    aria-busy={snapshot.loadingMore || undefined}
                    onClick={loadMore}
                  >
                    {snapshot.loadingMore ? t('loadingMore') : t('loadMore')}
                  </button>
                )
                : (
                  <div className={css.loadMoreFailure} role="alert">
                    <span>{t('loadMoreFailed')}</span>
                    <button type="button" className={css.stateAction} onClick={loadMore}>
                      {t('retry')}
                    </button>
                  </div>
                )}
            </div>
          )}
        </div>
      </section>

      <section className={css.detailColumn}>
        {openItem === undefined
          ? <div className={css.state}>{t('selectItem')}</div>
          : editingId === openItem.id
            ? (
              <CollectionEditor
                key={`${openItem.id}:${editingNewVersion ? 'new-version' : 'edit'}`}
                item={openItem}
                availableTags={snapshot.availableTags}
                t={t}
                creatingVersion={editingNewVersion}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the save target is the open item.
                save={async (patch) => {
                  if (editingNewVersion) await actions.createPromptVersion(openItem.id, patch)
                  else await actions.updateItem(openItem.id, patch)
                  setEditingId(undefined)
                  setEditingNewVersion(false)
                }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- editor exit belongs to this pane.
                onCancel={() => {
                  setEditingId(undefined)
                  setEditingNewVersion(false)
                }}
              />
            )
            : (
              <CollectionDetail
                key={openItem.id}
                item={openItem}
                availableTags={snapshot.availableTags}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the save target is the open item.
                onSaveTags={async (tags) => {
                  await actions.updateItem(openItem.id, { title: openItem.title, tags })
                }}
                t={t}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the edit target is the open item.
                onEdit={() => {
                  setEditingId(openItem.id)
                  setEditingNewVersion(false)
                }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the new-version target is the open item.
                onNewVersion={() => {
                  setEditingId(openItem.id)
                  setEditingNewVersion(true)
                }}
                promptVersions={snapshot.promptVersions}
                promptVersionsLoading={snapshot.promptVersionsLoading === true}
                promptVersionsError={snapshot.promptVersionsError}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the retry target is the open item.
                onReloadVersions={() => { void actions.reloadPromptVersions() }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the switch target is the open item.
                onSwitchVersion={async (versionNumber) => {
                  await actions.switchPromptVersion(openItem.id, versionNumber)
                }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- removal needs the dialog copy.
                onRemove={() => {
                  if (!globalThis.confirm(t('deleteConfirm'))) return
                  void actions.remove(openItem.id)
                }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the duplicate target is the open item.
                onDuplicate={async () => {
                  await actions.duplicateItem(openItem.id)
                }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the new-task prompt is the open item.
                onNewTask={() => { startNewTask(openItem.textContent ?? '') }}
                // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the dialog stages the open prompt.
                onSendToSession={() => { setSendPrompt(openItem.textContent ?? '') }}
              />
            )}
      </section>

      {composing && (
        <NewItemDialog
          create={create}
          availableTags={snapshot.availableTags}
          // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- closing the sheet is local state.
          onClose={() => { setComposing(false) }}
          t={t}
        />
      )}

      {sendPrompt !== undefined && (
        <SendToSessionDialog
          // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the hand-off target is the staged prompt.
          onOpenSession={(sessionId) => { openSessionWithPrompt(sessionId, sendPrompt) }}
          // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- closing the dialog is local state.
          onClose={() => { setSendPrompt(undefined) }}
          useSessions={useSessions}
          useWorkspaces={useWorkspaces}
          renderFactorySlot={renderFactorySlot}
          t={t}
        />
      )}
    </div>
  )
}
