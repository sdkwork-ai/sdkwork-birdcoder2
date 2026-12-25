/**
 * The three composer capability contributions.
 *
 * Each row is one `ctx.commandUi` contribution in the composer's Add section:
 * it loads its own catalog when the popup opens, maps it to popupSelect rows
 * (options.ts), and settles the pick into the draft (insertion.ts). The
 * contribution shell owns the picker search, keyboard, and focus behavior;
 * this module owns only what the row means.
 */

import type { McpManagedServerView, SkillEntry } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  CommandContribution, PopupSearchLabels, SelectOption,
} from '@deepseek-ai/dsh-client-ui-commands/client'
import type { ClientSessionContext } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { DriveFileCatalog } from '@deepseek-ai/dsh-client-ui-sdkwork-drive/client'
import type { KnowledgeBaseCatalog, KnowledgeRagSelection } from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'
import {
  IconCordisPluginOutlineRegular, IconDatabaseOutlineRegular, IconFolderOpenOutlineRegular,
  IconSkillOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { mcpInsertion, skillInsertion } from './insertion.ts'
import {
  ALL_KNOWLEDGE_ID, driveFileOptions, knowledgeDocumentOptions, knowledgeOptions, mcpOptions, skillOptions,
} from './options.ts'

/**
 * Capabilities the rows reach.
 *
 * Every member is a plain callback over the plugin's own services, so the rows
 * stay a pure translation of catalog → popup → draft and tests drive them with
 * fakes.
 */
export interface CapabilityRowDeps {
  /** Translator of this plugin's dictionary namespace. */
  readonly t: TranslateNS<'composerCapabilities'>
  /**
   * Whether this session may carry a capability pick.
   * @param session - the calling session.
   * @returns false for subagent sessions and sessions without a retained binding.
   */
  available(session: ClientSessionContext): boolean
  /**
   * Read the session's skill catalog.
   * @param sessionId - session whose effective skill providers decide the catalog.
   * @param signal - cancels the request.
   * @returns the catalog entries.
   */
  loadSkills(sessionId: SessionId, signal: AbortSignal): Promise<readonly SkillEntry[]>
  /** Read the managed MCP servers. @param signal - cancels the stream. @returns one view per server. */
  loadMcpServers(signal: AbortSignal): Promise<readonly McpManagedServerView[]>
  /** @returns the knowledge base catalog, or undefined when the deployment has no Knowledge Base. */
  knowledgeBases(): KnowledgeBaseCatalog | undefined
  /** @returns the Drive file catalog, or undefined when SDKWork Drive is unavailable. */
  driveFiles(): DriveFileCatalog | undefined
  /**
   * Add downloaded or generated browser files to the target Session's draft.
   * @param sessionId - target session.
   * @param files - files to upload or reference through the composer pipeline.
   * @returns localized refusal text when the draft rejects the batch, else null.
   */
  addFiles(sessionId: SessionId, files: readonly File[]): string | null
  /** @param sessionId - session whose draft is read. @returns the current draft text. */
  readDraft(sessionId: SessionId): string
  /**
   * Append one paragraph of capability text to the session's draft.
   * @param sessionId - target session.
   * @param text - plain text to append.
   */
  appendDraft(sessionId: SessionId, text: string): void
}

/**
 * Search copy for one row.
 * @param topic - localized row label used inside the placeholder.
 * @param empty - copy for an empty catalog.
 * @param t - namespace translator.
 * @returns the popup shell's search labels.
 */
function searchLabels(topic: string, empty: string, t: TranslateNS<'composerCapabilities'>): PopupSearchLabels {
  return {
    placeholder: t('search.placeholder', { topic }),
    empty,
    noResults: t('search.noResults'),
  }
}

/**
 * Load one catalog and map it to rows, translating any failure into the row's
 * retryable local copy. A superseded menu (aborted signal) reports no rows
 * instead of surfacing the abort.
 * @param load - catalog read.
 * @param map - row projection.
 * @param signal - the opening's cancellation signal.
 * @param t - namespace translator.
 * @param describeFailure - optional localized cause-specific message; the
 *   generic retry copy is used when it returns undefined.
 * @returns the rows, or an empty list for an aborted opening.
 */
async function loadRows<Value>(
  load: (signal: AbortSignal) => Promise<Value>,
  map: (value: Value) => readonly SelectOption[],
  signal: AbortSignal,
  t: TranslateNS<'composerCapabilities'>,
  describeFailure?: (error: unknown) => string | undefined,
): Promise<readonly SelectOption[]> {
  try {
    const value = await load(signal)
    if (signal.aborted) return []
    return map(value)
  } catch (error) {
    if (signal.aborted) return []
    console.error('[composer-capabilities] catalog load failed:', error)
    throw new Error(describeFailure?.(error) ?? t('search.loadFailed'), { cause: error })
  }
}

/** One error's classification fields, read structurally from the SDKWork error shapes. */
interface CatalogFailureSignal {
  readonly code?: string
  readonly status?: number
}

/**
 * Find the knowledge-base failure code or HTTP status inside an error and its
 * wrappers. KnowledgebaseAppError exposes `code` and `httpStatus` directly;
 * generated-SDK problem details can sit under `problem`, `body`, `data`,
 * `error`, or `response.data` with a numeric `status`.
 * @param error - the value a catalog read rejected with.
 * @returns the first code/status pair found, or an empty object.
 */
function catalogFailureSignal(error: unknown): CatalogFailureSignal {
  const pending: unknown[] = [error]
  const seen = new Set<unknown>()
  while (pending.length > 0 && seen.size < 8) {
    const value = pending.shift()
    if (typeof value !== 'object' || value === null || seen.has(value)) continue
    seen.add(value)
    const record = value as Record<string, unknown>
    const rawCode = record.code
    const code = typeof rawCode === 'string' ? rawCode : typeof rawCode === 'number' ? String(rawCode) : undefined
    const rawStatus = record.httpStatus ?? record.status
    const status = typeof rawStatus === 'number'
      ? rawStatus
      : typeof rawStatus === 'string' && /^\d{3}$/u.test(rawStatus) ? Number(rawStatus) : undefined
    if (code !== undefined || status !== undefined) {
      return {
        ...(code === undefined ? {} : { code }),
        ...(status === undefined ? {} : { status }),
      }
    }
    for (const key of ['cause', 'problem', 'body', 'data', 'error', 'response']) {
      const nested = record[key]
      if (typeof nested === 'object' && nested !== null) pending.push(nested)
    }
  }
  return {}
}

/**
 * Localized message for a failed knowledge-base catalog load, classified from
 * the SDKWork error code the deployment reported.
 * @param error - the failure thrown by the catalog read.
 * @param t - namespace translator.
 * @returns a specific message, or undefined for the generic retry copy.
 */
function knowledgeFailureMessage(error: unknown, t: TranslateNS<'composerCapabilities'>): string | undefined {
  const { code, status } = catalogFailureSignal(error)
  if (code === 'runtime.tenantMissing') return t('knowledge.error.signedOut')
  if (code === 'http.unauthorized' || status === 401) return t('knowledge.error.unauthorized')
  if (code === 'network.offline') return t('knowledge.error.networkOffline')
  if (code?.startsWith('api.unavailable') === true || (status !== undefined && status >= 500)) {
    return t('knowledge.error.serviceUnavailable')
  }
  return undefined
}

/**
 * Read the conversation's knowledge scope from a catalog that may predate the
 * RAG selection store (a Knowledge client built before this one). A missing
 * store reads as "no selection" instead of failing the whole catalog listing.
 * @param catalog - the Knowledge Base catalog service.
 * @param sessionId - conversation id whose scope is read.
 * @returns the selected scope, or undefined when the store is unavailable.
 */
export function readKnowledgeSelection(
  catalog: KnowledgeBaseCatalog,
  sessionId: string,
): KnowledgeRagSelection | undefined {
  const rag: Partial<KnowledgeBaseCatalog['rag']> | undefined = catalog.rag
  if (rag === undefined || typeof rag.get !== 'function') return undefined
  return rag.get(sessionId)
}

/**
 * Build the skill row: pick a user-invocable skill and insert its `/name`
 * gesture, which the Host expands into the skill's instructions.
 * @param deps - row capabilities.
 * @returns the `skills` contribution.
 */
function skillRow(deps: CapabilityRowDeps): CommandContribution {
  const { t } = deps
  return {
    name: 'skills',
    label: () => t('label.skills'),
    description: () => t('description.skills'),
    icon: IconSkillOutlineRegular,
    available: session => deps.available(session),
    ui: {
      kind: 'popupSelect',
      searchLabels: () => searchLabels(t('label.skills'), t('search.empty.skills'), t),
      options: (session, signal) => loadRows(
        catalogSignal => deps.loadSkills(session.sessionId, catalogSignal),
        skills => skillOptions(skills, deps.readDraft(session.sessionId)),
        signal,
        t,
      ),
      onSelect: (option, session) => { deps.appendDraft(session.sessionId, skillInsertion(option.id)) },
    },
  }
}

/**
 * Build the MCP row: pick a managed server and state which server's tools this
 * message is meant to use.
 * @param deps - row capabilities.
 * @returns the `mcp` contribution.
 */
function mcpRow(deps: CapabilityRowDeps): CommandContribution {
  const { t } = deps
  return {
    name: 'mcp',
    label: () => t('label.mcp'),
    description: () => t('description.mcp'),
    icon: IconCordisPluginOutlineRegular,
    available: session => deps.available(session),
    ui: {
      kind: 'popupSelect',
      searchLabels: () => searchLabels(t('label.mcp'), t('search.empty.mcp'), t),
      options: (_session, signal) => loadRows(
        catalogSignal => deps.loadMcpServers(catalogSignal),
        servers => mcpOptions(servers, t),
        signal,
        t,
      ),
      onSelect: (option, session) => { deps.appendDraft(session.sessionId, mcpInsertion(option.id, t)) },
    },
  }
}

/**
 * Build the knowledge base row: choose the knowledge bases the conversation
 * uses for RAG retrieval. Picking a row toggles it in the Session's scope;
 * picking 全部知识 selects every accessible base instead. The agent's
 * `sdkwork_knowledge_search` tool searches exactly this scope.
 * @param deps - row capabilities.
 * @returns the `knowledge` contribution.
 */
function knowledgeRow(deps: CapabilityRowDeps): CommandContribution {
  const { t } = deps
  return {
    name: 'knowledge',
    label: () => t('label.knowledge'),
    description: () => t('description.knowledge'),
    icon: IconDatabaseOutlineRegular,
    available: session => deps.available(session) && deps.knowledgeBases() !== undefined,
    ui: {
      kind: 'popupSelect',
      searchLabels: () => searchLabels(t('label.knowledge'), t('search.empty.knowledge'), t),
      options: (session, signal) => {
        const catalog = deps.knowledgeBases()
        if (catalog === undefined) return Promise.reject(new Error(t('notice.knowledgeUnavailable')))
        return loadRows(
          catalogSignal => catalog.list(catalogSignal),
          bases => knowledgeOptions(bases, readKnowledgeSelection(catalog, session.sessionId), t),
          signal,
          t,
          error => knowledgeFailureMessage(error, t),
        )
      },
      onSelect: async (option, session) => {
        const catalog = deps.knowledgeBases()
        if (catalog === undefined) throw new Error(t('notice.knowledgeUnavailable'))
        const rag: Partial<KnowledgeBaseCatalog['rag']> | undefined = catalog.rag
        if (rag === undefined || typeof rag.toggleAll !== 'function' || typeof rag.toggleSpace !== 'function') {
          throw new Error(t('notice.knowledgeUnavailable'))
        }
        if (option.id === ALL_KNOWLEDGE_ID) rag.toggleAll(session.sessionId)
        else rag.toggleSpace(session.sessionId, { id: option.id, name: option.label })
      },
    },
  }
}

/**
 * Resolve the knowledge catalog only when it also exposes the document
 * catalog used by the knowledge-file source.
 * @param deps - row capabilities.
 * @returns the catalog, or undefined for a catalog without document access.
 */
function knowledgeDocumentCatalog(deps: CapabilityRowDeps): KnowledgeBaseCatalog | undefined {
  const catalog = deps.knowledgeBases()
  return catalog !== undefined
    && typeof catalog.listDocuments === 'function'
    && typeof catalog.readDocument === 'function'
    ? catalog
    : undefined
}

/**
 * Turn a knowledge document title into a safe Markdown attachment name.
 * @param title - document title reported by the knowledge application.
 * @returns a non-empty file name with a single `.md` suffix.
 */
function knowledgeDocumentFileName(title: string): string {
  const sanitized = title
    .replace(/[<>:"/\\|?*\u0000-\u001F]/gu, '_')
    .replace(/[. ]+$/u, '')
    .trim()
  const name = sanitized.slice(0, 120).replace(/[. ]+$/u, '') || 'knowledge-document'
  return /\.md$/iu.test(name) ? name : `${name}.md`
}

/**
 * Build the Drive file row: choose one readable Drive file and add it to the
 * current conversation through the normal composer attachment pipeline.
 * @param deps - row capabilities.
 * @returns the `file.drive` contribution.
 */
function fileDriveRow(deps: CapabilityRowDeps): CommandContribution {
  const { t } = deps
  return {
    name: 'file.drive',
    parent: 'file',
    parentOrder: 1,
    label: () => t('label.file.drive'),
    description: () => t('description.file.drive'),
    icon: IconFolderOpenOutlineRegular,
    available: session => deps.available(session) && deps.driveFiles() !== undefined,
    ui: {
      kind: 'popupSelect',
      searchLabels: () => searchLabels(t('label.file.drive'), t('search.empty.driveFile'), t),
      options: (_session, signal) => {
        const catalog = deps.driveFiles()
        if (catalog === undefined) return Promise.reject(new Error(t('notice.fileSourceUnavailable')))
        return loadRows(
          catalogSignal => catalog.list(catalogSignal),
          files => driveFileOptions(files),
          signal,
          t,
        )
      },
      onSelect: async (option, session) => {
        const catalog = deps.driveFiles()
        if (catalog === undefined) throw new Error(t('notice.fileSourceUnavailable'))
        let file: File
        try {
          file = await catalog.download(option.id)
        } catch (error) {
          throw new Error(t('notice.fileAddFailed'), { cause: error })
        }
        const refusal = deps.addFiles(session.sessionId, [file])
        if (refusal !== null) throw new Error(refusal)
      },
    },
  }
}

/**
 * Build the knowledge-file row: choose one ready knowledge document, convert
 * its Markdown into a browser file, and add that file to the current draft.
 * @param deps - row capabilities.
 * @returns the `file.knowledge` contribution.
 */
function fileKnowledgeRow(deps: CapabilityRowDeps): CommandContribution {
  const { t } = deps
  return {
    name: 'file.knowledge',
    parent: 'file',
    parentOrder: 2,
    label: () => t('label.file.knowledge'),
    description: () => t('description.file.knowledge'),
    icon: IconDatabaseOutlineRegular,
    available: session => deps.available(session) && knowledgeDocumentCatalog(deps) !== undefined,
    ui: {
      kind: 'popupSelect',
      searchLabels: () => searchLabels(t('label.file.knowledge'), t('search.empty.knowledgeFile'), t),
      options: (_session, signal) => {
        const catalog = knowledgeDocumentCatalog(deps)
        if (catalog === undefined) return Promise.reject(new Error(t('notice.fileSourceUnavailable')))
        return loadRows(
          catalogSignal => catalog.listDocuments(catalogSignal),
          documents => knowledgeDocumentOptions(documents),
          signal,
          t,
          error => knowledgeFailureMessage(error, t),
        )
      },
      onSelect: async (option, session) => {
        const catalog = knowledgeDocumentCatalog(deps)
        if (catalog === undefined) throw new Error(t('notice.fileSourceUnavailable'))
        let document: Awaited<ReturnType<KnowledgeBaseCatalog['readDocument']>>
        try {
          document = await catalog.readDocument(option.id, new AbortController().signal)
        } catch (error) {
          throw new Error(t('notice.fileAddFailed'), { cause: error })
        }
        if (document.markdown.trim() === '') throw new Error(t('notice.fileEmpty'))
        const file = new File([document.markdown], knowledgeDocumentFileName(document.title || option.label), {
          type: 'text/markdown;charset=utf-8',
        })
        const refusal = deps.addFiles(session.sessionId, [file])
        if (refusal !== null) throw new Error(refusal)
      },
    },
  }
}

/**
 * Build the capability rows in composer menu order.
 * @param deps - row capabilities.
 * @returns the three top-level rows and the two File submenu rows.
 */
export function createCapabilityRows(deps: CapabilityRowDeps): readonly CommandContribution[] {
  return [skillRow(deps), mcpRow(deps), knowledgeRow(deps), fileDriveRow(deps), fileKnowledgeRow(deps)]
}
