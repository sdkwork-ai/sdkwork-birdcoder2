/**
 * Knowledge Base catalog provided to composer surfaces as `ctx.knowledgeBases`.
 *
 * The SDKWork Knowledge Base application owns both halves of the capability,
 * and this package only binds its host ports to them:
 *
 * - `knowledgeSelectionService.getBases()` is the application's own selection
 *   projection — the same one that lists the knowledge bases a user can attach
 *   to an agent profile — so the composer picker offers exactly those.
 * - the configured generated app client's `knowledge.retrievals.create`
 *   returns the passages one query pulls out of selected knowledge spaces.
 *
 * Both enter through {@link KnowledgeBaseCatalogDeps} so the catalog stays a
 * pure mapping that tests drive without the SDKWork runtime. Listing keeps the
 * application's order and drops entries without an id, a name, or a renderable
 * group. Retrieval keeps the first {@link KNOWLEDGE_TOP_K} hits and drops blank
 * titles and contents, so a caller can paste every excerpt into composer text
 * without re-bounding it.
 */

import {
  createKnowledgeRagSelectionStore,
  type KnowledgeRagSelectionStore,
} from './knowledgeRagSelection.ts'
import {
  listAllKnowledgeSpaces,
  normalizeKnowledgeSpaceMode,
  type KnowledgeSpaceMode,
  type KnowledgeSpacesApi,
  type KnowledgeSpaceWire,
} from './knowledgeSpaces.ts'

/** Group a knowledge base belongs to, in the application's presentation order. */
export type KnowledgeBaseKind = 'team' | 'personal'

/** One selectable knowledge base. */
export interface KnowledgeBaseSummary {
  /** Knowledge space id the retrieval API addresses. */
  readonly id: string
  /** Knowledge space title as the application displays it. */
  readonly name: string
  /** Group heading the row renders under. */
  readonly kind: KnowledgeBaseKind
  /** Indexed documents, when the application reports a count. */
  readonly documentCount?: number
  /** How the space answers content queries, when the app API reports it. */
  readonly knowledgeMode?: KnowledgeSpaceMode
}

/** One retrieved passage, already reduced to the fields composer text uses. */
export interface KnowledgeExcerpt {
  /** Document title the passage came from. */
  readonly title: string
  /** Passage text. */
  readonly content: string
}

/** One ready knowledge document the composer can attach as a file. */
export interface KnowledgeDocumentSummary {
  /** Knowledge document id. */
  readonly id: string
  /** Document title as the application displays it. */
  readonly title: string
  /** Owning knowledge space id. */
  readonly spaceId: string
  /** Owning knowledge space title, when the catalog resolves it. */
  readonly spaceName?: string
  /** Whether the owning space is personal or shared with the team. */
  readonly spaceKind?: KnowledgeBaseKind
  /** Declared MIME type, when the application reports one. */
  readonly mimeType?: string
}

/** One knowledge document's Markdown body. */
export interface KnowledgeDocumentContent {
  readonly id: string
  readonly title: string
  readonly markdown: string
}

/** One knowledge base entry as the application's selection projection reports it. */
export interface KnowledgeBaseRecord {
  readonly id?: string
  readonly name?: string
  readonly type?: string
  readonly count?: number
  readonly knowledgeMode?: KnowledgeSpaceMode
}

/** One retrieval hit, reduced to the fields this catalog reads. */
export interface KnowledgeRetrievalHitLike {
  readonly title?: string
  readonly content?: string
}

/** Request body the generated retrieval endpoint accepts. */
export interface KnowledgeRetrievalRequestLike {
  readonly query: string
  readonly bindings: {
    readonly spaceId: string
    readonly priority: number
    readonly topK: number
  }[]
  readonly topK: number
  readonly includeCitations: boolean
  readonly includeTrace: boolean
}

/** Result frame the generated retrieval endpoint returns. */
export interface KnowledgeRetrievalResultLike {
  readonly hits?: readonly KnowledgeRetrievalHitLike[]
}

/** One knowledge document as the generated list/retrieve endpoints report it. */
export interface KnowledgeDocumentLike {
  readonly id: string
  readonly title: string
  readonly spaceId: string
  readonly contentState?: string
  readonly mimeType?: string | null
}

/** Generated page frame for knowledge document listing. */
export interface KnowledgeDocumentPageLike {
  readonly items: readonly KnowledgeDocumentLike[]
  readonly pageInfo?: {
    readonly nextCursor?: string | null
    readonly hasMore?: boolean
  }
}

/**
 * Structural face of the generated Knowledge Base app client this package
 * calls. The generated client satisfies it; tests supply a fake.
 */
export interface KnowledgeBaseAppClient {
  readonly knowledge: {
    readonly retrievals: {
      create(
        body: KnowledgeRetrievalRequestLike,
        options?: { readonly signal?: AbortSignal },
      ): Promise<KnowledgeRetrievalResultLike>
    }
    /** Space catalog; absent only in older fakes that expose retrieval alone. */
    readonly spaces?: KnowledgeSpacesApi
    /** Document catalog; absent only in older fakes that expose retrieval alone. */
    readonly documents?: {
      list(
        params: { readonly spaceId: string; readonly pageSize?: number; readonly cursor?: string },
        options?: { readonly signal?: AbortSignal },
      ): Promise<KnowledgeDocumentPageLike>
      retrieve(
        documentId: string,
        options?: { readonly signal?: AbortSignal },
      ): Promise<KnowledgeDocumentLike>
      readonly content: {
        list(
          documentId: string,
          options?: { readonly signal?: AbortSignal },
        ): Promise<{ readonly contentMarkdown: string }>
      }
    }
  }
}

/** Injected capabilities behind the catalog. */
export interface KnowledgeBaseCatalogDeps {
  /**
   * List the knowledge bases the application offers for selection.
   * @param signal - cancels the catalog read.
   * @returns selectable knowledge base records.
   */
  listBases(signal?: AbortSignal): Promise<readonly KnowledgeBaseRecord[]>
  /** @returns the generated app client bound to the active environment and tokens. */
  client(): KnowledgeBaseAppClient
  /** Conversation-scoped RAG selection owner; a private in-memory store when omitted. */
  rag?: KnowledgeRagSelectionStore
}

/** The `ctx.knowledgeBases` service face. */
export interface KnowledgeBaseCatalog {
  /** Per-conversation knowledge scope selected from the composer picker. */
  readonly rag: KnowledgeRagSelectionStore
  /**
   * List the knowledge bases a user can attach to the conversation.
   * @param signal - cancels waiting for the application's selection projection.
   * @returns selectable rows in application order.
   */
  list(signal: AbortSignal): Promise<readonly KnowledgeBaseSummary[]>
  /**
   * Retrieve passages for one query from the given knowledge spaces.
   * @param query - retrieval query.
   * @param spaceIds - knowledge space ids to retrieve from.
   * @param signal - cancels the application request.
   * @returns the first {@link KNOWLEDGE_TOP_K} usable passages.
   */
  retrieve(query: string, spaceIds: readonly string[], signal: AbortSignal): Promise<readonly KnowledgeExcerpt[]>
  /**
   * List ready documents in the knowledge spaces this user can attach.
   * @param signal - cancels the catalog requests.
   * @returns selectable documents in space order.
   */
  listDocuments(signal: AbortSignal): Promise<readonly KnowledgeDocumentSummary[]>
  /**
   * Read one document and its Markdown body.
   * @param documentId - knowledge document id.
   * @param signal - cancels the retrieve and content requests.
   * @returns document identity and Markdown.
   */
  readDocument(documentId: string, signal: AbortSignal): Promise<KnowledgeDocumentContent>
}

/** Passages requested per knowledge space; also the catalog's hard cap. */
export const KNOWLEDGE_TOP_K = 5

/** Map one application entry to a row, or drop it when it cannot be selected. */
function toSummary(record: KnowledgeBaseRecord): KnowledgeBaseSummary | undefined {
  const id = record.id?.trim() ?? ''
  const name = record.name?.trim() ?? ''
  // `0` is the application's placeholder for "no space resolved yet"; it is not
  // an addressable knowledge space, so it never becomes a selectable row.
  if (id === '' || id === '0' || name === '') return undefined
  // The application reports `personal` for private spaces and `team` for both
  // team and public ones; anything else is a newer group this UI cannot label.
  if (record.type !== 'team' && record.type !== 'personal') return undefined
  // The selection projection reports `0` as a placeholder when it has not
  // counted documents; only a positive count is worth showing as a fact.
  const count = typeof record.count === 'number' && record.count > 0 ? record.count : undefined
  return {
    id,
    name,
    kind: record.type,
    ...(count === undefined ? {} : { documentCount: count }),
    ...(record.knowledgeMode === undefined ? {} : { knowledgeMode: record.knowledgeMode }),
  }
}

/**
 * Project one backend space row onto the catalog record vocabulary. Only
 * active spaces with an id and a display name are selectable; `scope` maps
 * public/team/enterprise spaces to the team group and personal or missing scope
 * to the personal group, matching the app API's default scope.
 * @param space - row returned by `knowledge.spaces.list`.
 * @returns the catalog record, or undefined for an unusable row.
 */
function backendSpaceRecord(space: KnowledgeSpaceWire): KnowledgeBaseRecord | undefined {
  const id = space.id?.trim() ?? ''
  const name = space.name?.trim() ?? ''
  if (id === '' || id === '0' || name === '') return undefined
  if (space.status !== undefined && space.status !== null && space.status !== 'active') return undefined
  const type = space.scope === 'team' || space.scope === 'public' || space.scope === 'enterprise'
    ? 'team'
    : 'personal'
  return {
    id,
    name,
    type,
    ...(space.knowledgeMode === undefined || space.knowledgeMode === null
      ? {}
      : { knowledgeMode: normalizeKnowledgeSpaceMode(space.knowledgeMode) }),
  }
}

/**
 * List the signed-in user's backend knowledge spaces with their knowledge
 * modes, reading every page of `knowledge.spaces.list`. This is the
 * authentic app-API catalog used before the app's local selection projection.
 * @param client - generated Knowledge Base app client.
 * @param signal - cancels the paginated reads.
 * @returns selectable records in API order.
 */
export async function listKnowledgeBaseRecords(
  client: KnowledgeBaseAppClient,
  signal?: AbortSignal,
): Promise<readonly KnowledgeBaseRecord[]> {
  const spaces = client.knowledge.spaces
  if (spaces === undefined) return []
  const rows: KnowledgeBaseRecord[] = []
  for (const space of await listAllKnowledgeSpaces(spaces, signal)) {
    const record = backendSpaceRecord(space)
    if (record !== undefined) rows.push(record)
  }
  return rows
}

/**
 * Build the catalog over the injected Knowledge Base application capabilities.
 * @param deps - selection listing and retrieval capabilities.
 * @returns the service registered as `ctx.knowledgeBases`.
 */
export function createKnowledgeBaseCatalog(deps: KnowledgeBaseCatalogDeps): KnowledgeBaseCatalog {
  const rag = deps.rag ?? createKnowledgeRagSelectionStore({ storage: null })
  const selectableBases = async (signal: AbortSignal): Promise<readonly KnowledgeBaseSummary[]> => {
    signal.throwIfAborted()
    const entries = await deps.listBases(signal)
    signal.throwIfAborted()
    const bases: KnowledgeBaseSummary[] = []
    for (const entry of entries) {
      const summary = toSummary(entry)
      if (summary !== undefined) bases.push(summary)
    }
    return bases
  }
  return {
    rag,
    async list(signal: AbortSignal): Promise<readonly KnowledgeBaseSummary[]> {
      return selectableBases(signal)
    },
    async retrieve(
      query: string,
      spaceIds: readonly string[],
      signal: AbortSignal,
    ): Promise<readonly KnowledgeExcerpt[]> {
      const trimmed = query.trim()
      const selected = [...new Set(spaceIds.map(spaceId => spaceId.trim()).filter(spaceId => spaceId !== ''))]
      if (trimmed === '' || selected.length === 0) return []
      signal.throwIfAborted()
      const result = await deps.client().knowledge.retrievals.create({
        query: trimmed,
        bindings: selected.map(spaceId => ({ spaceId, priority: 0, topK: KNOWLEDGE_TOP_K })),
        topK: KNOWLEDGE_TOP_K,
        includeCitations: true,
        includeTrace: false,
      }, { signal })
      signal.throwIfAborted()
      const excerpts: KnowledgeExcerpt[] = []
      for (const hit of result.hits ?? []) {
        const title = hit.title?.trim() ?? ''
        const content = hit.content?.trim() ?? ''
        if (title === '' || content === '') continue
        excerpts.push({ title, content })
        if (excerpts.length === KNOWLEDGE_TOP_K) break
      }
      return excerpts
    },
    async listDocuments(signal: AbortSignal): Promise<readonly KnowledgeDocumentSummary[]> {
      const bases = await selectableBases(signal)
      const documents = deps.client().knowledge.documents
      if (documents === undefined) throw new Error('Knowledge Base documents API is unavailable')
      const rows: KnowledgeDocumentSummary[] = []
      const seen = new Set<string>()
      for (const base of bases) {
        let cursor: string | undefined
        const seenCursors = new Set<string>()
        for (let page = 0; page < 5; page += 1) {
          const listing = await documents.list({
            spaceId: base.id,
            pageSize: 100,
            ...(cursor === undefined ? {} : { cursor }),
          }, { signal })
          signal.throwIfAborted()
          for (const document of listing.items) {
            const id = document.id.trim()
            const title = document.title.trim()
            if (id === '' || title === '' || seen.has(id)) continue
            if (document.contentState !== undefined && document.contentState !== 'ready') continue
            seen.add(id)
            rows.push({
              id,
              title,
              spaceId: document.spaceId,
              spaceName: base.name,
              spaceKind: base.kind,
              ...(typeof document.mimeType === 'string' && document.mimeType.trim() !== ''
                ? { mimeType: document.mimeType }
                : {}),
            })
          }
          const next = listing.pageInfo?.nextCursor
          if (next === null || next === undefined || next === '' || next === cursor || seenCursors.has(next)) break
          if (listing.pageInfo?.hasMore === false) break
          seenCursors.add(next)
          cursor = next
        }
      }
      return rows
    },
    async readDocument(documentId: string, signal: AbortSignal): Promise<KnowledgeDocumentContent> {
      const id = documentId.trim()
      if (id === '') throw new Error('Knowledge document id is required')
      signal.throwIfAborted()
      const documents = deps.client().knowledge.documents
      if (documents === undefined) throw new Error('Knowledge Base documents API is unavailable')
      const document = await documents.retrieve(id, { signal })
      signal.throwIfAborted()
      const content = await documents.content.list(id, { signal })
      signal.throwIfAborted()
      return { id: document.id, title: document.title, markdown: content.contentMarkdown }
    },
  }
}
