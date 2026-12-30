/**
 * Lazy boundary around the Tiptap Markdown editor so its runtime stays out of
 * the Collections plugin's startup chunk and loads when an editor opens.
 */
import { lazy, Suspense, type ReactNode } from 'react'

import type { MarkdownEditorProps } from './MarkdownEditor.tsx'
import css from './LazyMarkdownEditor.module.css'

const LoadedMarkdownEditor = lazy(async () => ({
  default: (await import('./MarkdownEditor.tsx')).MarkdownEditor,
}))

/**
 * Render the Markdown editor, suspending while its chunk arrives.
 * @param props - Markdown editor props.
 * @returns the deferred editor or a quiet loading block.
 */
export function MarkdownEditor(props: MarkdownEditorProps): ReactNode {
  return (
    <Suspense
      fallback={(
        <div
          className={css.loading}
          role="status"
          aria-busy="true"
          aria-label={props.ariaLabel}
        />
      )}
    >
      <LoadedMarkdownEditor {...props} />
    </Suspense>
  )
}
