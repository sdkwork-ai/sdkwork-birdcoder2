/**
 * Transient Collections feedback, presented through the shared Toast
 * primitive's portal and timing.
 *
 * A failed save reports here and disappears on its own; the control's own
 * tooltip keeps naming the action it performs, so hovering never re-reads as
 * an error.
 */
import type { ReactNode } from 'react'
import { IconWarningOutlineRegular, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'

import type { CollectionsNotice, CollectionsSnapshot } from './store.ts'
import type { CollectionsKey } from './locales.ts'

/** Injected face the notice host reads and calls. */
export interface CollectionsNoticeInjected {
  /** Reserved reactive compartment: the renderer binds `useCollections`. */
  hooks: {
    /** Observable source over the plugin store snapshot. */
    collections: {
      getSnapshot(): CollectionsSnapshot
      subscribe(listener: () => void): () => void
    }
  }
  /** Clear the current notice once the banner has faded. */
  dismiss(): void
}

/** Props rendered by the notice host. */
export interface CollectionsNoticeHostProps {
  /** Selector hook over the plugin store snapshot. */
  useCollections: <T>(selector: (snapshot: CollectionsSnapshot) => T) => T
  /** Clear the current notice once the banner has faded. */
  dismiss: () => void
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/**
 * Render the current notice, if any.
 * @param props - live snapshot, dismissal and localized copy.
 * @returns the banner, or `null` when no notice is showing.
 */
export function CollectionsNoticeHost({
  useCollections,
  dismiss,
  t,
}: CollectionsNoticeHostProps): ReactNode {
  const notice: CollectionsNotice | undefined = useCollections(state => state.notice)
  if (notice === undefined) return null

  // A fresh `seq` remounts the banner, restarting the hold-and-fade cycle. The
  // failure names its cause and offers the detail for copying, because a
  // banner that only says "failed" leaves nobody able to act on it.
  if (notice.kind === 'success') {
    return <Toast key={notice.seq} text={notice.text} tone="success" onDone={dismiss} />
  }
  return (
    <Toast
      key={notice.seq}
      text={notice.text}
      icon={<IconWarningOutlineRegular size={18} />}
      holdMs={6000}
      actions={[{
        label: t('noticeCopy'),
        onPress: () => { void copyDiagnostic(notice.text) },
      }]}
      onDone={dismiss}
    />
  )
}

/**
 * Copy a failure's diagnostic text to the clipboard.
 *
 * A toast that only says "failed" leaves the user and the maintainer with no
 * path forward; copying the detail is the one gesture that turns it actionable.
 * @param text - the banner's text, copied verbatim.
 */
async function copyDiagnostic(text: string): Promise<void> {
  try {
    await globalThis.navigator.clipboard.writeText(text)
  } catch (_error) {
    // Clipboard access can be denied; the banner's own text stays readable.
  }
}
