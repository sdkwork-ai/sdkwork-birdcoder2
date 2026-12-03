/**
 * Save-to-collections control rendered before the message copy control.
 *
 * The control is one icon button: an outlined bookmark when the message is not
 * yet collected and a filled one after a successful save. It reports its own
 * progress through `data-action-ongoing`, the marker the chat row reads to keep
 * an otherwise hover-only action visible while it runs.
 */
import { useState, type ReactNode } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'

import { SaveBookmarkGlyph } from './glyph.tsx'
import type { CollectionsSnapshot } from './store.ts'
import type { CollectionsKey } from './locales.ts'
import css from './SaveMessageAction.module.css'

/** Payload the control forwards to the plugin's save action. */
export interface SaveMessagePayload {
  /** Durable message id; makes a repeated save idempotent. */
  messageId: string
  /** Plain text of the message. */
  text: string
  /** Conversation the message belongs to, when known. */
  conversationId?: string
}

/** Injected face the control reads and calls. */
export interface SaveMessageActionInjected {
  /** Reserved reactive compartment: the renderer binds `useCollections`. */
  hooks: {
    /** Observable source over the plugin store snapshot. */
    collections: {
      getSnapshot(): CollectionsSnapshot
      subscribe(listener: () => void): () => void
    }
  }
  /** Capture one message into the caller's collections. */
  save: (payload: SaveMessagePayload) => Promise<void>
}

/** Props rendered by the control. */
export interface SaveMessageActionProps {
  /** Live store snapshot. */
  /** Selector hook over the plugin store snapshot. */
  useCollections: <T>(selector: (snapshot: CollectionsSnapshot) => T) => T
  /** Capture one message into the caller's collections. */
  save: (payload: SaveMessagePayload) => Promise<void>
  /** Durable message id, supplied by the owner seat. */
  messageId: string
  /** Plain text of the message, supplied by the owner seat. */
  text: string
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/**
 * Render the save-to-collections control.
 * @param props - live snapshot, save callback, message identity and copy.
 * @returns the control element.
 */
export function SaveMessageAction({
  useCollections,
  save,
  messageId,
  text,
  t,
}: SaveMessageActionProps): ReactNode {
  const snapshot = useCollections(state => state)
  const saved = snapshot.savedIds.has(messageId)
  const [busy, setBusy] = useState<boolean>(false)
  const [failed, setFailed] = useState<boolean>(false)

  // A failed capture must be visible: the previous implementation swallowed the
  // rejection, so a user saw a click with no outcome and no explanation.
  const label = failed
    ? t('saveFailed')
    : saved ? t('messageActionDone') : t('messageAction')

  return (
    <Tooltip label={label} side="bottom" openOnClick={failed}>
      <button
        type="button"
        className={css.action}
        aria-label={label}
        aria-pressed={saved}
        aria-invalid={failed || undefined}
        data-action-ongoing={busy || undefined}
        data-leading-always=""
        disabled={busy || saved}
        onClick={() => {
          setBusy(true)
          setFailed(false)
          void save({ messageId, text })
            .catch(() => { setFailed(true) })
            .finally(() => { setBusy(false) })
        }}
      >
        <SaveBookmarkGlyph saved={saved} />
      </button>
    </Tooltip>
  )
}
