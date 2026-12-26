/**
 * Collections "send to session" dialog: stages the current prompt and lets
 * the reader choose an existing Session in the reusable Workspace/Session
 * picker (the same tree and selection treatment as the sidebar browser).
 *
 * The dialog owns the chosen Session and the send action; a failed send
 * stays in the dialog with the chosen target intact, and a successful send
 * closes it.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RenderFactorySlot, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: loads the `workspace.sessionPicker` Factory declaration.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {
  SessionId,
  SessionListState,
  WorkspaceListState,
} from '@deepseek-ai/dsh-client-runtime/client'

import type { CollectionsKey } from './locales.ts'
import css from './SendToSessionDialog.module.css'

/** Props rendered by the send-to-session dialog. */
export interface SendToSessionDialogProps {
  /** Queue the prompt into the chosen Session. */
  onSend: (sessionId: SessionId) => Promise<void>
  /** Close the dialog. */
  onClose: () => void
  /** Selector hook over the live Session list. */
  useSessions: SnapshotSelectorHook<SessionListState>
  /** Selector hook over the live Workspace list. */
  useWorkspaces: SnapshotSelectorHook<WorkspaceListState>
  /** Framework Factory renderer for the reusable Workspace/Session picker. */
  renderFactorySlot: RenderFactorySlot
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/**
 * Pick the Session the dialog starts with: the current Session while it is a
 * real, unarchived conversation.
 * @param sessions - live Session list snapshot.
 * @param archivedSessionIds - archived Sessions, not valid delivery targets.
 * @returns the initial selected Session, if any.
 */
function initialSession(
  sessions: SessionListState,
  archivedSessionIds: readonly SessionId[],
): SessionId | undefined {
  const current = sessions.current
  if (current === undefined) return undefined
  const summary = sessions.byId[current]
  if (summary.blank || archivedSessionIds.includes(current)) return undefined
  return current
}

/**
 * Render the send-to-session dialog.
 * @param props - send and close callbacks, list hooks, factory renderer and copy seat.
 * @returns the modal element.
 */
export function SendToSessionDialog({
  onSend,
  onClose,
  useSessions,
  useWorkspaces,
  renderFactorySlot,
  t,
}: SendToSessionDialogProps): ReactNode {
  const sessions = useSessions(state => state)
  const archivedSessionIds = useWorkspaces(state => state.archivedSessionIds)
  const [selectedSessionId, setSelectedSessionId] = useState<SessionId | undefined>(
    () => initialSession(sessions, archivedSessionIds),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  /** Record one picker choice and clear the prior send failure. */
  const pickSession = useCallback((sessionId: SessionId): void => {
    setSelectedSessionId(sessionId)
    setError(undefined)
  }, [])

  /** Queue the prompt into the chosen Session; a failure keeps the dialog open. */
  const submit = async (): Promise<void> => {
    if (busy || selectedSessionId === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      await onSend(selectedSessionId)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== '' ? cause.message : t('sendToSessionFailed'))
    } finally {
      setBusy(false)
    }
  }

  /** Ignore a close request while a send is in flight. */
  const close = useCallback((): void => {
    if (!busy) onClose()
  }, [busy, onClose])

  return (
    <Modal
      className={css.dialog}
      contentClassName={css.dialogContent}
      open
      title={t('sendToSessionTitle')}
      description={t('sendToSessionHint')}
      closeLabel={t('cancel')}
      onClose={close}
      footer={(
        <div className={css.actions}>
          <button type="button" className={css.secondary} disabled={busy} onClick={close}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className={css.primary}
            disabled={busy || selectedSessionId === undefined}
            onClick={() => { void submit() }}
          >
            {busy ? t('sendToSessionSending') : t('sendToSessionConfirm')}
          </button>
        </div>
      )}
    >
      <div className={css.browserFrame}>
        {renderFactorySlot(
          'workspace.sessionPicker',
          { selectedSessionId, onPickSession: pickSession },
          { fallback: <div className={css.pickerFallback}>{t('sendToSessionEmpty')}</div> },
        )}
      </div>
      {error !== undefined && <div className={css.error} role="alert">{error}</div>}
    </Modal>
  )
}
