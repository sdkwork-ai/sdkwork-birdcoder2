/**
 * Composer chip showing the knowledge scope a conversation carries.
 *
 * The selection is owned by the Knowledge Base plugin's per-Session store; this
 * component only renders the live snapshot and clears the scope when clicked.
 * It sits in the composer's left control row, so the user always sees which
 * knowledge bases the next RAG retrieval will search.
 */
import type { ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IconDatabaseOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { KnowledgeRagSelectionSnapshot } from './knowledgeRagSelection.ts'
import css from './KnowledgeRagChip.module.css'

/** The observable source and clear callback the chip needs. */
export interface KnowledgeRagChipInjected {
  /** Reserved reactive compartment: the renderer binds `useKnowledgeRag`. */
  hooks: {
    /** Observable source over the per-Session knowledge selection. */
    knowledgeRag: {
      getSnapshot(): KnowledgeRagSelectionSnapshot
      subscribe(listener: () => void): () => void
    }
  }
  /** Clear the knowledge scope of one conversation. */
  clear: (sessionId: string) => void
}

/** Full props of the composer chip. */
export type KnowledgeRagChipProps =
  PropsRuntime<'conversation.input.left'>
  & PropsLocale<'knowledge'>
  & InjectFace<KnowledgeRagChipInjected>

/**
 * Render the knowledge-scope chip for one conversation.
 * @param props - session scope, live selection hook, clear callback, and copy.
 * @returns the chip, or null while no knowledge scope is attached.
 */
export function KnowledgeRagChip({ sessionId, useKnowledgeRag, clear, t }: KnowledgeRagChipProps): ReactNode {
  const selection = useKnowledgeRag(snapshot => snapshot.bySession[sessionId])
  if (selection === undefined) return null
  const label = selection.mode === 'all'
    ? t('rag.chip.all')
    : t('rag.chip.spaces', {
      names: selection.spaces.map(space => space.name).join(t('rag.chip.separator')),
    })
  return (
    <Tooltip label={t('rag.chip.remove')} side="top">
      <button
        type="button"
        className={css.chip}
        data-knowledge-rag-chip=""
        aria-label={`${label} — ${t('rag.chip.remove')}`}
        onClick={() => { clear(sessionId) }}
      >
        <IconDatabaseOutlineRegular size={14} className={css.icon} />
        <span className={css.label}>{label}</span>
        <span className={css.close} aria-hidden="true">×</span>
      </button>
    </Tooltip>
  )
}
