/**
 * Conversation card for a `sdkwork_knowledge_search` result.
 *
 * The tool's presentation metadata carries the distinct cited files, their
 * document ids, and provenance, so the card never parses the model-facing text
 * and always tells the user which files grounded the turn. The model still
 * names those files in its answer; this card is the deterministic record.
 */
import type { ReactNode } from 'react'
import type { KnowledgeSearchMeta } from '@deepseek-ai/dsh-tool-sdkwork-knowledge'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './KnowledgeSearchCard.module.css'

/** Props of the registered `sdkwork_knowledge_search` tool view. */
export type KnowledgeSearchCardProps = ToolCallViewProps & PropsLocale<'knowledge'>

/**
 * Read the recorded search summary from tool presentation metadata.
 * @param meta - the tool result's presentation metadata.
 * @returns the search summary, or undefined for a missing or older payload.
 */
export function readKnowledgeSearchMeta(meta: unknown): KnowledgeSearchMeta | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined
  const value = (meta as { knowledgeSearch?: unknown }).knowledgeSearch
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.query !== 'string' || !Array.isArray(record.sources)) return undefined
  if (!record.sources.every((source: unknown) => (
    typeof source === 'object' && source !== null
    && typeof (source as { documentId?: unknown }).documentId === 'string'
    && typeof (source as { title?: unknown }).title === 'string'
    && typeof (source as { spaceId?: unknown }).spaceId === 'string'
  ))) return undefined
  if (record.okfAnswers !== undefined) {
    if (!Array.isArray(record.okfAnswers)) return undefined
    if (!record.okfAnswers.every((answer: unknown) => (
      typeof answer === 'object' && answer !== null
      && typeof (answer as { spaceId?: unknown }).spaceId === 'string'
      && ((answer as { spaceName?: unknown }).spaceName === undefined
        || typeof (answer as { spaceName?: unknown }).spaceName === 'string')
      && ((answer as { traceId?: unknown }).traceId === undefined
        || typeof (answer as { traceId?: unknown }).traceId === 'string')
    ))) return undefined
  }
  if (record.warnings !== undefined) {
    if (!Array.isArray(record.warnings) || !record.warnings.every((warning: unknown) => typeof warning === 'string')) {
      return undefined
    }
  }
  if (record.error !== undefined && (typeof record.error !== 'object' || record.error === null)) return undefined
  return value as KnowledgeSearchMeta
}

/** A search call that has not settled yet. */
function RunningCard({ label }: { label: string }): ReactNode {
  return (
    <div className={css.running} data-tool="sdkwork_knowledge_search" data-state="running">
      <StateDot state="ongoing" size={14} />
      <span>{label}</span>
    </div>
  )
}

/** A completed search that found no usable passage. */
function EmptyCard({ query, title, label }: { query: string; title: string; label: string }): ReactNode {
  return (
    <section className={css.card} data-tool="sdkwork_knowledge_search" data-state="empty" aria-label={title}>
      <header className={css.header}>
        <StateDot state="done" size={14} />
        <span className={css.title}>{title}</span>
      </header>
      {query !== '' && <div className={css.query}>{query}</div>}
      <div className={css.empty}>{label}</div>
    </section>
  )
}

/** A reported retrieval failure. */
function FailureCard({ title, message }: { title: string; message: string }): ReactNode {
  return (
    <div className={css.failure} data-tool="sdkwork_knowledge_search" data-state="error" role="status">
      <StateDot state="error" size={14} />
      <span className={css.failureBody}>
        <span className={css.failureTitle}>{title}</span>
        {message !== '' && <span className={css.failureMessage}>{message}</span>}
      </span>
    </div>
  )
}

/**
 * Render one knowledge-search call.
 * @param props - tool call phase, locale translator and slot runtime.
 * @returns the running row, the cited-file card, or the reported failure.
 */
export function KnowledgeSearchCard(props: KnowledgeSearchCardProps): ReactNode {
  const { t } = props
  if (props.phase === 'preparing') return <RunningCard label={t('search.card.running')} />
  if (props.phase === 'start') {
    const query = props.block.args?.text('query')?.trim() ?? ''
    return <RunningCard label={query === '' ? t('search.card.running') : t('search.card.runningQuery', { query })} />
  }
  const meta = readKnowledgeSearchMeta(props.block.meta)
  if (meta === undefined) {
    const detail = props.block.content
      .map(item => item.type === 'text' ? item.text : '')
      .join('\n')
      .trim()
    return <FailureCard title={t('search.card.failed')} message={detail === '' ? props.block.error?.code ?? '' : detail} />
  }
  if (meta.error !== undefined) {
    return <FailureCard title={t('search.card.failed')} message={meta.error.message ?? meta.error.code ?? ''} />
  }
  const okfAnswers = meta.okfAnswers ?? []
  if (meta.sources.length === 0 && okfAnswers.length === 0) {
    return (
      <EmptyCard
        query={meta.query === '' ? '' : t('search.card.query', { query: meta.query })}
        title={t('search.card.title')}
        label={t('search.card.empty')}
      />
    )
  }
  const counts: string[] = []
  if (meta.sources.length > 0) counts.push(t('search.card.sources', { count: meta.sources.length }))
  if (okfAnswers.length > 0) counts.push(t('search.card.okfAnswers', { count: okfAnswers.length }))
  const warnings = meta.warnings ?? []
  return (
    <section className={css.card} data-tool="sdkwork_knowledge_search" data-state="done" aria-label={t('search.card.title')}>
      <header className={css.header}>
        <StateDot state="done" size={14} />
        <span className={css.title}>{t('search.card.title')}</span>
        <span className={css.count}>{counts.join(' · ')}</span>
      </header>
      {meta.query !== '' && <div className={css.query}>{t('search.card.query', { query: meta.query })}</div>}
      {meta.sources.length > 0 && (
        <ol className={css.sources}>
          {meta.sources.map((source, index) => (
            <li key={`${source.documentId}:${String(index)}`} className={css.source} value={index + 1}>
              <div className={css.sourceTitle}>{source.title}</div>
              <div className={css.sourceDetail}>
                {t('search.card.document', { id: source.documentId })}
                {source.spaceName === undefined || source.spaceName === '' ? '' : ` · ${source.spaceName}`}
                {source.passages > 1 ? ` · ${t('search.card.passages', { count: source.passages })}` : ''}
              </div>
              {(source.sourceUri ?? '') !== '' && <div className={css.provenance}>{source.sourceUri}</div>}
              {(source.locator ?? '') !== '' && <div className={css.provenance}>{source.locator}</div>}
            </li>
          ))}
        </ol>
      )}
      {okfAnswers.length > 0 && (
        <ul className={css.answers}>
          {okfAnswers.map((answer, index) => (
            <li key={`${answer.spaceId}:${String(index)}`} className={css.answer}>
              <div className={css.sourceTitle}>
                {answer.spaceName === undefined || answer.spaceName === ''
                  ? t('search.card.space', { id: answer.spaceId })
                  : answer.spaceName}
              </div>
              <div className={css.sourceDetail}>
                {t('search.card.okfAnswer')}
                {answer.traceId === undefined || answer.traceId === ''
                  ? ''
                  : ` · ${t('search.card.trace', { traceId: answer.traceId })}`}
              </div>
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <div className={css.warnings} role="status">
          <div className={css.warningsTitle}>{t('search.card.warnings')}</div>
          {warnings.map((warning, index) => (
            <div key={`${String(index)}:${warning}`} className={css.warning}>{warning}</div>
          ))}
        </div>
      )}
    </section>
  )
}
