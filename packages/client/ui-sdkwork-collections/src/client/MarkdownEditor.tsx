/**
 * Rich-text Markdown editor shared by the new-collection dialog and the
 * inline item editor. The document is edited as formatted text through Tiptap
 * and serialized back to Markdown on every change, so stored content stays
 * Markdown for the detail renderer.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { Markdown, type MarkdownStorage } from 'tiptap-markdown'
import clsx from 'clsx'

import type { CollectionsKey } from './locales.ts'
import css from './MarkdownEditor.module.css'

/** Props rendered by the Markdown editor. */
export interface MarkdownEditorProps {
  /** Current Markdown source. */
  value: string
  /** Called with the serialized Markdown after every edit. */
  onChange: (value: string) => void
  /** Accessible name of the editable document. */
  ariaLabel: string
  /** Placeholder shown while the document is empty. */
  placeholder?: string
  /** Localized copy seat for the formatting toolbar. */
  t: (key: CollectionsKey) => string
  /** Escape-area callback, used by the inline editor to cancel. */
  onEscape?: () => void
  /** Use the taller body needed by the detail-pane editor. */
  tall?: boolean
}

/** Toolbar glyph identifiers drawn by the local icon set. */
type ToolbarGlyph =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulletList'
  | 'orderedList'
  | 'blockquote'
  | 'codeBlock'
  | 'horizontalRule'
  | 'link'
  | 'undo'
  | 'redo'

/**
 * Read the Markdown serialization of the current editor document.
 * @param editor - Tiptap editor instance.
 * @returns serialized Markdown.
 */
function markdownOf(editor: Editor): string {
  const storage = editor.storage as { markdown?: MarkdownStorage }
  return storage.markdown?.getMarkdown() ?? ''
}

/**
 * Draw one toolbar glyph.
 * @param props - glyph identity and stroke width.
 * @returns the inline SVG glyph.
 */
function ToolbarIcon({ kind }: { kind: ToolbarGlyph }): ReactNode {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {kind === 'bold' && (
        <>
          <path d="M6 4h4.5a3 3 0 0 1 0 6H6z" />
          <path d="M6 10h5a3 3 0 0 1 0 6H6z" />
        </>
      )}
      {kind === 'italic' && (
        <>
          <path d="M9 4h5M6 16h5M12 4l-4 12" />
        </>
      )}
      {kind === 'strike' && (
        <>
          <path d="M4 10h12" />
          <path d="M7 6.5c.4-1.4 1.7-2.2 3.3-2.2 1.8 0 3 1 3 2.4" />
          <path d="M13 13.5c-.4 1.4-1.7 2.2-3.3 2.2-1.8 0-3-1-3-2.4" />
        </>
      )}
      {kind === 'code' && <path d="m7.5 6-4 4 4 4M12.5 6l4 4-4 4" />}
      {kind === 'heading1' && <path d="M4 4v12M10 4v12M4 10h6M15 7l2-2v11" />}
      {kind === 'heading2' && (
        <>
          <path d="M3 4v12M8.5 4v12M3 10h5.5" />
          <path d="M12.5 7c.4-1.3 1.4-2.1 2.7-2.1 1.5 0 2.6 1 2.6 2.4 0 1.8-2.3 3.1-5.2 8.7h5.5" />
        </>
      )}
      {kind === 'heading3' && (
        <>
          <path d="M3 4v12M8.5 4v12M3 10h5.5" />
          <path d="M12.6 5h4.3l-2.4 3.8c1.7 0 2.8 1 2.8 2.5 0 1.7-1.3 2.9-3.1 2.9-1.1 0-2.1-.4-2.8-1.1" />
        </>
      )}
      {kind === 'bulletList' && (
        <>
          <circle cx="4.5" cy="5" r="1" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="10" r="1" fill="currentColor" stroke="none" />
          <circle cx="4.5" cy="15" r="1" fill="currentColor" stroke="none" />
          <path d="M8.5 5h7M8.5 10h7M8.5 15h7" />
        </>
      )}
      {kind === 'orderedList' && (
        <>
          <path d="M3.5 5h1v4M3 9h2.2M3.2 12.5c.4-.6 2.2-.8 2.2.7 0 1-2.2 1.6-2.2 2.6h2.3" />
          <path d="M8.5 5h7M8.5 10h7M8.5 15h7" />
        </>
      )}
      {kind === 'blockquote' && (
        <path d="M4 6h5v5H6c0 1.5-.7 2.4-2 3M11 6h5v5h-3c0 1.5-.7 2.4-2 3" />
      )}
      {kind === 'codeBlock' && (
        <>
          <rect x="3" y="4" width="14" height="12" rx="2" />
          <path d="m8 8-2 2 2 2M12 8l2 2-2 2" />
        </>
      )}
      {kind === 'horizontalRule' && (
        <>
          <path d="M3 10h14" />
          <path d="M6 6h.01M14 14h.01" />
        </>
      )}
      {kind === 'link' && (
        <path d="M8.5 11.5a3 3 0 0 0 4.24 0l2.83-2.83a3 3 0 0 0-4.24-4.24L10 5.67M11.5 8.5a3 3 0 0 0-4.24 0L4.43 11.33a3 3 0 0 0 4.24 4.24L10 14.33" />
      )}
      {kind === 'undo' && <path d="M8 5 5 8l3 3M5 8h7a4 4 0 0 1 4 4v1" />}
      {kind === 'redo' && <path d="m12 5 3 3-3 3M15 8h-7a4 4 0 0 0-4 4v1" />}
    </svg>
  )
}

interface ToolbarAction {
  glyph: ToolbarGlyph
  labelKey: CollectionsKey
  active?: boolean
  disabled?: boolean
  run: () => void
}

/**
 * Render the formatting toolbar and Markdown document body.
 * @param props - controlled Markdown value, change callback, copy and options.
 * @returns the editor element.
 */
export function MarkdownEditor({
  value,
  onChange,
  ariaLabel,
  placeholder = '',
  t,
  onEscape,
  tall = false,
}: MarkdownEditorProps): ReactNode {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const lastMarkdown = useRef(value)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkValue, setLinkValue] = useState('')

  const extensions = useMemo(() => [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, autolink: true },
    }),
    Placeholder.configure({ placeholder }),
    Markdown.configure({
      html: false,
      tightLists: true,
      breaks: false,
      linkify: true,
      transformPastedText: true,
      transformCopiedText: true,
    }),
  ], [placeholder])

  const editor = useEditor({
    extensions,
    content: value,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-label': ariaLabel,
        'aria-multiline': 'true',
      },
    },
    onUpdate: ({ editor: current }) => {
      const markdown = markdownOf(current)
      lastMarkdown.current = markdown
      onChangeRef.current(markdown)
    },
  }, [extensions, ariaLabel])

  useEffect(() => {
    if (value === lastMarkdown.current) return
    if (markdownOf(editor) === value) {
      lastMarkdown.current = value
      return
    }
    lastMarkdown.current = value
    editor.commands.setContent(value, { emitUpdate: false })
  }, [editor, value])

  const openLink = (): void => {
    const attributes = editor.getAttributes('link') as { href?: unknown }
    setLinkValue(typeof attributes.href === 'string' ? attributes.href : '')
    setLinkOpen(true)
  }

  const applyLink = (): void => {
    const href = linkValue.trim()
    if (href === '') editor.chain().focus().extendMarkRange('link').unsetLink().run()
    else editor.chain().focus().extendMarkRange('link').setLink({ href }).run()
    setLinkOpen(false)
  }

  const removeLink = (): void => {
    editor.chain().focus().extendMarkRange('link').unsetLink().run()
    setLinkOpen(false)
  }

  const groups: ToolbarAction[][] = [
    [
      { glyph: 'bold', labelKey: 'markdownBold', active: editor.isActive('bold'), run: () => { editor.chain().focus().toggleBold().run() } },
      { glyph: 'italic', labelKey: 'markdownItalic', active: editor.isActive('italic'), run: () => { editor.chain().focus().toggleItalic().run() } },
      { glyph: 'strike', labelKey: 'markdownStrike', active: editor.isActive('strike'), run: () => { editor.chain().focus().toggleStrike().run() } },
      { glyph: 'code', labelKey: 'markdownInlineCode', active: editor.isActive('code'), run: () => { editor.chain().focus().toggleCode().run() } },
    ],
    [
      { glyph: 'heading1', labelKey: 'markdownHeading1', active: editor.isActive('heading', { level: 1 }), run: () => { editor.chain().focus().toggleHeading({ level: 1 }).run() } },
      { glyph: 'heading2', labelKey: 'markdownHeading2', active: editor.isActive('heading', { level: 2 }), run: () => { editor.chain().focus().toggleHeading({ level: 2 }).run() } },
      { glyph: 'heading3', labelKey: 'markdownHeading3', active: editor.isActive('heading', { level: 3 }), run: () => { editor.chain().focus().toggleHeading({ level: 3 }).run() } },
    ],
    [
      { glyph: 'bulletList', labelKey: 'markdownBulletList', active: editor.isActive('bulletList'), run: () => { editor.chain().focus().toggleBulletList().run() } },
      { glyph: 'orderedList', labelKey: 'markdownOrderedList', active: editor.isActive('orderedList'), run: () => { editor.chain().focus().toggleOrderedList().run() } },
      { glyph: 'blockquote', labelKey: 'markdownBlockquote', active: editor.isActive('blockquote'), run: () => { editor.chain().focus().toggleBlockquote().run() } },
      { glyph: 'codeBlock', labelKey: 'markdownCodeBlock', active: editor.isActive('codeBlock'), run: () => { editor.chain().focus().toggleCodeBlock().run() } },
    ],
    [
      { glyph: 'link', labelKey: 'markdownLink', active: editor.isActive('link'), run: openLink },
      { glyph: 'horizontalRule', labelKey: 'markdownHorizontalRule', run: () => { editor.chain().focus().setHorizontalRule().run() } },
    ],
    [
      { glyph: 'undo', labelKey: 'markdownUndo', disabled: !editor.can().chain().focus().undo().run(), run: () => { editor.chain().focus().undo().run() } },
      { glyph: 'redo', labelKey: 'markdownRedo', disabled: !editor.can().chain().focus().redo().run(), run: () => { editor.chain().focus().redo().run() } },
    ],
  ]

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || onEscape === undefined) return
    event.preventDefault()
    onEscape()
  }

  return (
    <div
      className={clsx(css.editor, tall && css.editorTall)}
      data-markdown-editor=""
      onKeyDown={handleKeyDown}
    >
      <div className={css.toolbar} role="toolbar" aria-label={t('markdownToolbar')}>
        {groups.map((group, groupIndex) => (
          <div key={group[0]?.glyph ?? groupIndex} className={css.toolbarGroup}>
            {group.map(action => (
              <button
                key={action.glyph}
                type="button"
                className={clsx(css.toolbarButton, action.active === true && css.toolbarButtonActive)}
                aria-label={t(action.labelKey)}
                aria-pressed={action.active === true ? true : undefined}
                title={t(action.labelKey)}
                disabled={action.disabled === true}
                onClick={action.run}
              >
                <ToolbarIcon kind={action.glyph} />
              </button>
            ))}
          </div>
        ))}
      </div>
      {linkOpen && (
        <div className={css.linkRow}>
          <input
            className={css.linkInput}
            value={linkValue}
            placeholder={t('markdownLinkPlaceholder')}
            aria-label={t('markdownLinkPlaceholder')}
            autoFocus
            onChange={(event) => { setLinkValue(event.currentTarget.value) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                applyLink()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                setLinkOpen(false)
              }
            }}
          />
          <button type="button" className={css.linkButton} onClick={applyLink}>
            {t('markdownLinkApply')}
          </button>
          <button type="button" className={css.linkButton} onClick={removeLink}>
            {t('markdownLinkRemove')}
          </button>
        </div>
      )}
      <EditorContent className={css.content} editor={editor} />
    </div>
  )
}
