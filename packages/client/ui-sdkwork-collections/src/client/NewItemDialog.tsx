/**
 * New-collection dialog: the entry that makes all six kinds collectible.
 *
 * The message action can only produce prompts. This dialog is where a user
 * adds a link, a file, an image, a video or a document, or a prompt they did
 * not capture from a message. Binary kinds store a Drive reference, so the
 * dialog asks for the node identity rather than moving bytes.
 */
import { useState, type ReactNode } from 'react'

import type { CollectionKind, CollectionTagCountView } from './collectionsPort.ts'
import type { CreateItemInput } from './store.ts'
import type { CollectionsKey } from './locales.ts'
import { TagEditor } from './TagEditor.tsx'
import { MarkdownEditor } from './LazyMarkdownEditor.tsx'
import css from './NewItemDialog.module.css'
import { clsx } from 'clsx'

/** Props rendered by the dialog. */
export interface NewItemDialogProps {
  /** Store creation action. */
  create: (input: CreateItemInput) => Promise<void>
  /** Close the dialog. */
  onClose: () => void
  /** The caller's existing tags with usage counts. */
  availableTags: readonly CollectionTagCountView[]
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/** The kinds the dialog can create, with their localized labels. */
const KINDS: readonly { kind: CollectionKind; copyKey: CollectionsKey }[] = [
  { kind: 'prompt', copyKey: 'kindPrompt' },
  { kind: 'link', copyKey: 'kindLink' },
  { kind: 'file', copyKey: 'kindFile' },
  { kind: 'image', copyKey: 'kindImage' },
  { kind: 'video', copyKey: 'kindVideo' },
  { kind: 'document', copyKey: 'kindDocument' },
]

/**
 * Whether a kind stores a Drive reference instead of text.
 * @param kind - the chosen kind.
 * @returns `true` for file, image and video.
 */
function needsDriveReference(kind: CollectionKind): boolean {
  return kind === 'file' || kind === 'image' || kind === 'video'
}

/**
 * Render the new-collection dialog.
 * @param props - creation action, close callback and localized copy.
 * @returns the dialog element.
 */
export function NewItemDialog({
  create,
  onClose,
  availableTags,
  t,
}: NewItemDialogProps): ReactNode {
  const [kind, setKind] = useState<CollectionKind>('link')
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const [driveNodeId, setDriveNodeId] = useState('')
  const [driveSpaceId, setDriveSpaceId] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      await create({
        kind,
        ...(title.trim() === '' ? {} : { title: title.trim() }),
        ...(kind === 'link' ? { url: url.trim() } : {}),
        ...(kind === 'prompt' || kind === 'document' ? { textContent: text } : {}),
        ...(needsDriveReference(kind)
          ? { driveNodeId: driveNodeId.trim(), driveSpaceId: driveSpaceId.trim() }
          : {}),
        tags,
      })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== '' ? cause.message : t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={css.overlay} role="dialog" aria-modal="true" aria-label={t('newItem')}>
      <div className={css.sheet}>
        <div className={css.head}>{t('newItem')}</div>

        <div className={css.kindRow}>
          {KINDS.map(entry => (
            <button
              key={entry.kind}
              type="button"
              className={clsx(css.kindChip, kind === entry.kind && css.kindChipActive)}
              aria-pressed={kind === entry.kind}
              onClick={() => { setKind(entry.kind) }}
            >
              {t(entry.copyKey)}
            </button>
          ))}
        </div>

        <label className={css.field}>
          <span className={css.label}>{t('fieldTitle')}</span>
          <input
            className={css.input}
            value={title}
            placeholder={t('fieldTitleHint')}
            onChange={(event) => { setTitle(event.currentTarget.value) }}
          />
        </label>

        {kind === 'link' && (
          <label className={css.field}>
            <span className={css.label}>{t('fieldUrl')}</span>
            <input
              className={css.input}
              value={url}
              placeholder={t('fieldUrlHint')}
              onChange={(event) => { setUrl(event.currentTarget.value) }}
            />
          </label>
        )}

        {(kind === 'prompt' || kind === 'document') && (
          <div className={css.field}>
            <span className={css.label}>{t('fieldText')}</span>
            <MarkdownEditor
              value={text}
              onChange={setText}
              ariaLabel={t('fieldText')}
              placeholder={t('fieldTextPlaceholder')}
              t={t}
            />
          </div>
        )}

        {needsDriveReference(kind) && (
          <>
            <label className={css.field}>
              <span className={css.label}>{t('fieldDriveNode')}</span>
              <input
                className={css.input}
                value={driveNodeId}
                onChange={(event) => { setDriveNodeId(event.currentTarget.value) }}
              />
            </label>
            <label className={css.field}>
              <span className={css.label}>{t('fieldDriveSpace')}</span>
              <input
                className={css.input}
                value={driveSpaceId}
                onChange={(event) => { setDriveSpaceId(event.currentTarget.value) }}
              />
            </label>
          </>
        )}

        <div className={css.field}>
          <span className={css.label}>{t('tags')}</span>
          <TagEditor
            value={tags}
            suggestions={availableTags}
            // oxlint-disable-next-line react-perf/jsx-no-new-function-as-prop -- the draft lives in this dialog.
            onChange={(next) => { setTags(next) }}
            t={t}
          />
        </div>

        {error !== undefined && <div className={css.error} role="alert">{error}</div>}

        <div className={css.actions}>
          <button type="button" className={css.secondary} onClick={onClose}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className={css.primary}
            disabled={busy}
            onClick={() => { void submit() }}
          >
            {busy ? t('saving') : t('create')}
          </button>
        </div>
      </div>
    </div>
  )
}
