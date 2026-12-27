/**
 * Collections "send to session" dialog: stages the current prompt and lets
 * the reader choose an existing Session in the reusable Workspace/Session
 * picker (the same tree and selection treatment as the sidebar browser).
 *
 * Selecting a Session only marks the destination. The dialog's Send control
 * closes the dialog and hands the prompt to that Session's composer; the
 * message is not submitted. A failed hand-off keeps the dialog open with the
 * chosen target intact.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RenderFactorySlot, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: loads the `workspace.sessionPicker` Factory declaration.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'

import type { CollectionsKey } from './locales.ts'
import css from './SendToSessionDialog.module.css'

/** Props rendered by the send-to-session dialog. */
export interface SendToSessionDialogProps {
  /** Open the chosen Session with the staged prompt in its composer. */
  onOpenSession: (sessionId: SessionId) => void
  /** Close the dialog. */
  onClose: () => void
  /** Selector hook over the live Session list. */
  useSessions: SnapshotSelectorHook<SessionListState>
  /** Selector hook over the live Workspace list. */
  useWorkspaces: SnapshotSelectorHook<WorkspaceSnapshot>
  /** Framework Factory renderer for the reusable Workspace/Session picker. */
  renderFactorySlot: RenderFactorySlot
  /** Localized copy seat. */
  t: (key: CollectionsKey) => string
}

/**
 * Pick the Session the dialog starts with: the main-view Session while it is
 * a real, unarchived conversation.
 * @param sessions - live Session list snapshot.
 * @param archivedSessionIds - archived Sessions, not valid destinations.
 * @returns the initial selected Session, if any.
 */
function initialSession(
  sessions: SessionListState,
  archivedSessionIds: readonly SessionId[],
): SessionId | undefined {
  const current = Object.values(sessions.byId)
    .find(summary => (summary.retainedBy.mainView ?? 0) > 0)
  if (current === undefined || current.blank || archivedSessionIds.includes(current.id)) return undefined
  return current.id
}

/**
 * Render the send-to-session dialog.
 * @param props - open and close callbacks, list hooks, factory renderer and copy seat.
 * @returns the modal element.
 */
export function SendToSessionDialog({
  onOpenSession,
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
  const [error, setError] = useState<string | undefined>(undefined)

  /** Record one picker choice and clear the prior hand-off failure. */
  const pickSession = useCallback((sessionId: SessionId): void => {
    setSelectedSessionId(sessionId)
    setError(undefined)
  }, [])

  /** Hand the prompt to the chosen Session; a failure keeps the dialog open. */
  const submit = (): void => {
    if (selectedSessionId === undefined) return
    setError(undefined)
    try {
      onOpenSession(selectedSessionId)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== '' ? cause.message : t('sendToSessionFailed'))
    }
  }

  return (
    <Modal
      className={css.dialog}
      contentClassName={css.dialogContent}
      open
      title={t('sendToSessionTitle')}
      description={t('sendToSessionHint')}
      closeLabel={t('cancel')}
      onClose={onClose}
      footer={(
        <div className={css.actions}>
          <button type="button" className={css.secondary} onClick={onClose}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className={css.primary}
            disabled={selectedSessionId === undefined}
            onClick={submit}
          >
            {t('sendToSessionConfirm')}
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
