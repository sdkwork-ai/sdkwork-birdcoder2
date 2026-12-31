/**
 * Composer capability contributions: four top-level picker rows plus the
 * Drive and Knowledge Base rows nested under the composer's File submenu.
 *
 * The Experts row opens a fixed roster of expert-adding entries and hands the
 * pick to the expert center. Skills, MCP, and knowledge rows load their catalog
 * when the popup opens and settle the pick into the draft or session scope.
 * The two remote file rows open the shared picker modal, which owns browsing,
 * multi-select, and batch intake.
 */

import type { McpManagedServerView, SkillEntry } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  CommandContribution, PopupSearchLabels, SelectOption,
} from '@deepseek-ai/dsh-client-ui-commands/client'
import type { ClientSessionContext } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { KnowledgeBaseCatalog, KnowledgeRagSelection } from '@deepseek-ai/dsh-client-ui-sdkwork-knowledge/client'
import {
  IconAgentPresetOutlineRegular, IconCordisPluginOutlineRegular, IconDatabaseOutlineRegular,
  IconFolderOpenOutlineRegular, IconSkillOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { knowledgeDocumentCatalog, type FileSourceDeps, type RemoteFileSource } from './fileSources.ts'
import { classifyKnowledgeFailure, type KnowledgeFailureKind } from './knowledgeFailure.ts'
import { mcpInsertion, skillInsertion } from './insertion.ts'
import { ALL_KNOWLEDGE_ID, expertOptions, knowledgeOptions, mcpOptions, skillOptions } from './options.ts'

/**
 * The expert center operations the Experts row hands a settled pick to.
 * Provided at pick time by `ui-sdkwork-markets` as `ctx.marketsExperts`.
 */
export interface ExpertsEntry {
  /** Start a guided create-expert conversation. */
  createExpert(): void
  /** Open the cloud expert catalog on the Experts tab. */
  openMarket(): void
  /** Open the My-experts page, where experts are created and managed. */
  openMine(): void
}

/**
 * Capabilities the rows reach.
 *
 * Every member is a plain callback over the plugin's own services, so the rows
 * stay a pure translation of catalog → popup → draft and tests drive them with
 * fakes.
 */
export interface CapabilityRowDeps extends FileSourceDeps {
  /** Translator of this plugin's dictionary namespace. */
  readonly t: TranslateNS<'composerCapabilities'>
  /**
   * Whether this session may carry a capability pick.
   * @param session - the calling session.
   * @returns false for subagent sessions and sessions without a retained binding.
   */
  available(session: ClientSessionContext): boolean
  /**
   * Resolve the optional expert center service when a pick settles.
   * @returns the service, or undefined when `ui-sdkwork-markets` is not mounted.
   */
  experts(): ExpertsEntry | undefined
  /**
   * Read the session's skill catalog.
   * @param sessionId - session whose effective skill providers decide the catalog.
   * @param signal - cancels the request.
   * @returns the catalog entries.
   */
  loadSkills(sessionId: SessionId, signal: AbortSignal): Promise<readonly SkillEntry[]>
  /** Read the managed MCP servers. @param signal - cancels the stream. @returns one view per server. */
  loadMcpServers(signal: AbortSignal): Promise<readonly McpManagedServerView[]>
  /**
   * Open the shared remote file picker modal for one source.
   * @param source - Drive or Knowledge Base file source.
   * @param sessionId - conversation that receives the selected files.
   */
  openFilePicker(source: RemoteFileSource, sessionId: SessionId): void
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
 * @param hint - optional instruction shown under the search field.
 * @returns the popup shell's search labels.
 */
function searchLabels(
  topic: string,
  empty: string,
  t: TranslateNS<'composerCapabilities'>,
  hint?: string,
): PopupSearchLabels {
  return {
    placeholder: t('search.placeholder', { topic }),
    empty,
    noResults: t('search.noResults'),
    ...(hint === undefined ? {} : { hint }),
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

/** Translation key for one classified knowledge failure. */
const KNOWLEDGE_FAILURE_COPY = {
  signedOut: 'knowledge.error.signedOut',
  unauthorized: 'knowledge.error.unauthorized',
  forbidden: 'knowledge.error.forbidden',
  offline: 'knowledge.error.networkOffline',
  serviceUnavailable: 'knowledge.error.serviceUnavailable',
} as const satisfies Record<KnowledgeFailureKind, string>

/**
 * Localized message for a failed knowledge-base catalog load, classified from
 * the SDKWork error code the deployment reported.
 * @param error - the failure thrown by the catalog read.
 * @param t - namespace translator.
 * @returns a specific message, or undefined for the generic retry copy.
 */
function knowledgeFailureMessage(error: unknown, t: TranslateNS<'composerCapabilities'>): string | undefined {
  const kind = classifyKnowledgeFailure(error)
  return kind === undefined ? undefined : t(KNOWLEDGE_FAILURE_COPY[kind])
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
 * Build the Experts row: a fixed roster of expert-adding entries, each handed
 * to the expert center. The row stays visible even when that service has not
 * mounted yet; a pick made in that state reports a localized refusal instead
 * of silently doing nothing.
 * @param deps - row capabilities.
 * @returns the `experts` contribution.
 */
function expertRow(deps: CapabilityRowDeps): CommandContribution {
  const { t } = deps
  return {
    name: 'experts',
    label: () => t('label.experts'),
    description: () => t('description.experts'),
    icon: IconAgentPresetOutlineRegular,
    available: session => deps.available(session),
    ui: {
      kind: 'popupSelect',
      searchLabels: () => searchLabels(t('label.experts'), t('search.empty.experts'), t),
      options: () => Promise.resolve(expertOptions(t)),
      onSelect: (option) => {
        const experts = deps.experts()
        if (experts === undefined) throw new Error(t('notice.expertsUnavailable'))
        switch (option.id) {
          case 'create': experts.createExpert(); break
          case 'market': experts.openMarket(); break
          case 'mine': experts.openMine(); break
          default: throw new Error(t('notice.expertsUnavailable'))
        }
      },
    },
  }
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
      searchLabels: () => searchLabels(
        t('label.knowledge'),
        t('search.empty.knowledge'),
        t,
        t('search.hint.knowledge'),
      ),
      keepOpen: true,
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
 * Build the Drive file row: open the shared picker modal on the Drive source.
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
      kind: 'action',
      run: (session) => { deps.openFilePicker('drive', session.sessionId) },
    },
  }
}

/**
 * Build the knowledge-file row: open the shared picker modal on the Knowledge
 * Base source.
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
      kind: 'action',
      run: (session) => { deps.openFilePicker('knowledge', session.sessionId) },
    },
  }
}

/**
 * Build the capability rows in composer menu order.
 * @param deps - row capabilities.
 * @returns the four top-level rows and the two File submenu rows.
 */
export function createCapabilityRows(deps: CapabilityRowDeps): readonly CommandContribution[] {
  return [
    expertRow(deps), skillRow(deps), mcpRow(deps), knowledgeRow(deps),
    fileDriveRow(deps), fileKnowledgeRow(deps),
  ]
}
