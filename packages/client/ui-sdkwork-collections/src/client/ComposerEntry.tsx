/**
 * Composer add-menu entry for Collections.
 *
 * The entry is **hidden until enabled**: a user who never opened the
 * Collections settings page sees no extra control in the composer, and the
 * switch on that page is what makes this component render. The entry itself
 * switches the frame to the Collections mode rather than adding a second
 * capture path, so saving a message keeps one home — the message action.
 */
import type { ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'

import { CollectionsPageGlyph } from './glyph.tsx'
import type { CollectionsSnapshot } from './store.ts'
import type { CollectionsKey } from './locales.ts'
import css from './ComposerEntry.module.css'

/** Injected face the entry reads and calls. */
export interface ComposerEntryInjected {
  /** Reserved reactive compartment: the renderer binds `useCollections`. */
  hooks: {
    /** Observable source over the plugin store snapshot. */
    collections: {
      getSnapshot(): CollectionsSnapshot
      subscribe(listener: () => void): () => void
    }
  }
  /** Open the Collections mode page. */
  open: () => void
}

/** Props rendered by the composer entry. */
export interface ComposerEntryProps {
  /** Live store snapshot; the entry hides itself while disabled. */
  /** Selector hook over the plugin store snapshot. */
  useCollections: <T>(selector: (snapshot: CollectionsSnapshot) => T) => T
  /** Open the Collections mode page. */
  open: () => void
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/**
 * Render the composer add-menu entry.
 * @param props - live snapshot, open callback and localized copy.
 * @returns the entry element, or `null` while the entry is disabled.
 */
export function ComposerEntry({ useCollections, open, t }: ComposerEntryProps): ReactNode {
  const snapshot = useCollections(state => state)
  // Hidden by default: the shipped state contributes nothing to the composer.
  if (!snapshot.showInComposer) return null

  const label = t('composerEntry')
  return (
    <Tooltip label={label} side="top">
      <button
        type="button"
        className={css.entry}
        aria-label={label}
        onClick={open}
      >
        <CollectionsPageGlyph size={16} active={false} />
      </button>
    </Tooltip>
  )
}
