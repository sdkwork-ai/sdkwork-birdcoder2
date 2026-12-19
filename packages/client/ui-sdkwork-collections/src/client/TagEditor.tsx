/**
 * Tag editor shared by the new-item dialog, the inline item editor and the
 * detail pane's tag-only editor.
 *
 * Typing a new name and pressing Enter (or comma) creates that tag; an exact
 * match against an existing tag reuses its spelling, and the arrow keys walk
 * the suggestion list so a tag can be picked from the caller's known tags
 * without leaving the keyboard. Suggestions and the field live in one
 * anchored popover, so scrolling ancestors never crop the list.
 */
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { clsx } from 'clsx'
import { MenuSurface, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'

import type { CollectionTagCountView } from './collectionsPort.ts'
import type { CollectionsKey } from './locales.ts'
import {
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_ITEM,
  normalizeTagToken,
  tagLength,
} from './tagModel.ts'
import { CollectionsAddIcon, CollectionsCloseIcon } from './icons.tsx'
import css from './TagEditor.module.css'

/** Existing-tag suggestions shown before the user types anything. */
const SUGGESTION_LIMIT = 8

/** Props rendered by the tag editor. */
export interface TagEditorProps {
  /** Currently assigned tags. */
  value: readonly string[]
  /** Change callback with the next complete tag set. */
  onChange: (tags: string[]) => void
  /** The caller's existing tags with usage counts. */
  suggestions: readonly CollectionTagCountView[]
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
  /** Focus the text field on mount, for an editor opened explicitly for tags. */
  autoFocus?: boolean
}

/** One entry in the suggestion list. */
interface TagOption {
  /** Whether the row commits a new tag or adds an existing one. */
  kind: 'existing' | 'create'
  /** Normalized tag token to add. */
  tag: string
  /** Active items carrying the tag; absent for a new tag. */
  count?: number
}

/**
 * Render the tag editor.
 * @param props - value, change callback, existing-tag suggestions and copy.
 * @returns the editor field with its anchored suggestion popover.
 */
export function TagEditor({
  value,
  onChange,
  suggestions,
  t,
  autoFocus = false,
}: TagEditorProps): ReactNode {
  const [draft, setDraft] = useState('')
  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState<number | undefined>(undefined)
  const [notice, setNotice] = useState<CollectionsKey | undefined>(undefined)
  const fieldRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const rawId = useId()
  const baseId = rawId.replace(/[^\w-]/g, '')
  const listboxId = `${baseId}-listbox`
  const hintId = `${baseId}-hint`
  const anchorName = `--dsh-tag-field-${baseId}`

  const draftKey = normalizeTagToken(draft)
  const selectedKeys = new Set(value.map(normalizeTagToken))
  const draftTooLong = tagLength(draftKey) > MAX_TAG_LENGTH
  const duplicate = draftKey !== '' && selectedKeys.has(draftKey)
  const atLimit = value.length >= MAX_TAGS_PER_ITEM

  const availableSuggestions = suggestions.filter(
    entry => !selectedKeys.has(normalizeTagToken(entry.tag)),
  )
  const matching = draftKey === ''
    ? availableSuggestions
    : availableSuggestions.filter(
      entry => normalizeTagToken(entry.tag).includes(draftKey),
    )
  const ranked = draftKey === ''
    ? matching
    : [
      ...matching.filter(entry => normalizeTagToken(entry.tag).startsWith(draftKey)),
      ...matching.filter(entry => !normalizeTagToken(entry.tag).startsWith(draftKey)),
    ]
  const visible = draftKey === '' ? ranked.slice(0, SUGGESTION_LIMIT) : ranked
  const exact = draftKey === ''
    ? undefined
    : ranked.find(entry => normalizeTagToken(entry.tag) === draftKey)
  const canCreate = !atLimit && !draftTooLong && !duplicate
    && draftKey !== '' && exact === undefined
  const options: TagOption[] = [
    ...visible.map(entry => ({ kind: 'existing' as const, tag: entry.tag, count: entry.count })),
    ...(canCreate ? [{ kind: 'create' as const, tag: draftKey }] : []),
  ]
  const showPanel = open && !atLimit && !draftTooLong && !duplicate && options.length > 0
  const hintKey: CollectionsKey | undefined = draftTooLong
    ? 'tagTooLong'
    : duplicate
      ? 'tagDuplicate'
      : notice ?? (atLimit && draftKey !== '' ? 'tagLimit' : undefined)
  const optionId = (index: number): string => `${baseId}-option-${index}`
  const activeOption = highlighted === undefined ? undefined : options[highlighted]

  /** Close the suggestion popover and forget its keyboard position. */
  const closePanel = (): void => {
    setOpen(false)
    setHighlighted(undefined)
  }

  useDismissOnOutsidePointer(fieldRef, open, (next) => {
    if (!next) closePanel()
  }, panelRef)

  /**
   * Add one tag, applying the same limits and normalization as the service.
   * @param raw - an existing suggestion or the draft text.
   */
  const addTag = (raw: string): void => {
    const token = normalizeTagToken(raw)
    if (token === '') return
    if (tagLength(token) > MAX_TAG_LENGTH) {
      setNotice('tagTooLong')
      return
    }
    if (selectedKeys.has(token)) {
      setNotice('tagDuplicate')
      return
    }
    if (atLimit) {
      setNotice('tagLimit')
      return
    }
    onChange([...value, token])
    setDraft('')
    setHighlighted(undefined)
    setNotice(value.length + 1 >= MAX_TAGS_PER_ITEM ? 'tagLimit' : undefined)
    setOpen(true)
  }

  /**
   * Remove one assigned tag.
   * @param tag - tag to drop.
   */
  const removeTag = (tag: string): void => {
    onChange(value.filter(selected => selected !== tag))
    setNotice(undefined)
    setHighlighted(undefined)
  }

  /** Commit the highlighted row, an exact existing match, or the typed token. */
  const commitDraft = (): void => {
    if (activeOption !== undefined) {
      addTag(activeOption.tag)
      return
    }
    if (exact !== undefined) {
      addTag(exact.tag)
      return
    }
    if (duplicate) {
      setNotice('tagDuplicate')
      return
    }
    if (draftTooLong) {
      setNotice('tagTooLong')
      return
    }
    if (atLimit) {
      setNotice('tagLimit')
      return
    }
    addTag(draftKey)
  }

  /**
   * Enter/comma commits, arrows move through the suggestions, Backspace on an
   * empty draft removes the last tag, and Escape only closes the popover.
   * @param event - the key event from the draft input.
   */
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // Enter that confirms an IME composition belongs to the input method.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault()
      commitDraft()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open) {
        setOpen(true)
        return
      }
      if (!showPanel || options.length === 0) return
      event.preventDefault()
      const next = event.key === 'ArrowDown'
        ? highlighted === undefined ? 0 : (highlighted + 1) % options.length
        : highlighted === undefined ? options.length - 1 : (highlighted - 1 + options.length) % options.length
      setHighlighted(next)
      return
    }
    if (event.key === 'Backspace' && draft === '' && value.length > 0) {
      event.preventDefault()
      removeTag(value[value.length - 1])
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      closePanel()
    }
  }

  return (
    <div
      ref={fieldRef}
      className={css.field}
      style={{ anchorName }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null
        if (fieldRef.current?.contains(next) === true || panelRef.current?.contains(next) === true) return
        closePanel()
      }}
    >
      <div className={css.box}>
        {value.map(tag => (
          <span key={tag} className={css.chip}>
            <span className={css.chipText} title={tag}>{tag}</span>
            <button
              type="button"
              className={css.chipRemove}
              aria-label={`${t('removeTag')}: ${tag}`}
              onClick={() => { removeTag(tag) }}
            >
              <CollectionsCloseIcon size={11} />
            </button>
          </span>
        ))}
        <input
          className={css.input}
          value={draft}
          placeholder={value.length === 0 ? t('tagsPlaceholder') : ''}
          aria-label={t('tags')}
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listboxId : undefined}
          aria-activedescendant={showPanel && activeOption !== undefined
            ? optionId(highlighted as number)
            : undefined}
          aria-invalid={draftTooLong || duplicate || undefined}
          aria-describedby={hintKey === undefined ? undefined : hintId}
          autoFocus={autoFocus}
          onChange={(event) => {
            setDraft(event.currentTarget.value)
            setNotice(undefined)
            setHighlighted(undefined)
            setOpen(true)
          }}
          onFocus={() => { setOpen(true) }}
          onKeyDown={handleKeyDown}
        />
      </div>

      {hintKey !== undefined && (
        <div id={hintId} className={css.hint} role="status">{t(hintKey)}</div>
      )}

      {showPanel && createPortal(
        <MenuSurface
          ref={panelRef}
          compact
          className={css.suggestions}
          style={{ positionAnchor: anchorName }}
        >
          <div id={listboxId} role="listbox" aria-label={t('tags')} className={css.options}>
            {options.map((option, index) => (
              <button
                key={`${option.kind}-${option.tag}`}
                id={optionId(index)}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={highlighted === index}
                className={clsx(
                  css.option,
                  highlighted === index && css.optionActive,
                  option.kind === 'create' && css.optionCreate,
                )}
                onMouseDown={(event) => { event.preventDefault() }}
                onMouseEnter={() => { setHighlighted(index) }}
                onClick={() => { addTag(option.tag) }}
              >
                {option.kind === 'create' && (
                  <span className={css.optionIcon} aria-hidden="true">
                    <CollectionsAddIcon size={12} />
                  </span>
                )}
                <span className={css.optionName} title={option.tag}>
                  {option.kind === 'create' ? `${t('createTag')}: ${option.tag}` : option.tag}
                </span>
                {option.count !== undefined && (
                  <span className={css.optionCount}>{option.count}</span>
                )}
              </button>
            ))}
          </div>
        </MenuSurface>,
        document.body,
      )}
    </div>
  )
}
