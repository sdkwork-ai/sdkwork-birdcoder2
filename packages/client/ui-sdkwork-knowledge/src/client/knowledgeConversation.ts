/**
 * Conversation bridge for knowledge authoring and media publishing.
 *
 * The Host tools `sdkwork_knowledge_write` and `sdkwork_content_publish`
 * forward one `sdkwork-knowledge/request` each. The request runs here because
 * writing an article and publishing it need the generated Knowledge Base app
 * client bound to the signed-in IAM session, which never leaves this browser
 * client. The executor answers with the article identity or the platform
 * receipt; the Host only formats it.
 *
 * The capability matrix below is the one place that states which content each
 * media accepts. Only the WeChat Official Account adapter exists in the
 * Knowledge Base app API today; every other platform is reported as
 * `account-required` instead of being published through a guessed workflow.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-knowledge/knowledge-conversation
 */
import type {
  MediaPlatform,
  SdkworkKnowledgeArticle,
  SdkworkKnowledgeCitation,
  SdkworkKnowledgeOkfAnswer,
  SdkworkKnowledgeRequestEvent,
  SdkworkKnowledgeResult,
  SdkworkKnowledgeSearchHit,
  SdkworkKnowledgeSpace,
  SdkworkMediaAccount,
  SdkworkMediaArticle,
} from '@deepseek-ai/dsh-tool-sdkwork-knowledge/types'
import type { KnowledgeBaseRecord } from './knowledgeCatalog.ts'
import type { KnowledgeRagSelection } from './knowledgeRagSelection.ts'
import {
  mapBounded,
  resolveKnowledgeSpaceModes,
  type KnowledgeSpacesApi,
  type KnowledgeSpaceMode,
} from './knowledgeSpaces.ts'

/**
 * The request as the Client receives it. The Host side types `agent` as the
 * routing Agent; the forwarded-event carrier projects that identity to the
 * resolved Client Context, and this executor never reads it.
 */
export type KnowledgeConversationRequest = Omit<SdkworkKnowledgeRequestEvent, 'agent'>

/** Display label per platform, used by an availability message. */
const PLATFORM_LABELS: Readonly<Record<MediaPlatform, string>> = {
  'wechat-official-account': 'WeChat Official Account',
  'toutiao': 'Toutiao',
  'douyin': 'Douyin',
  'xiaohongshu': 'Xiaohongshu',
  'facebook': 'Facebook',
  'twitter': 'Twitter / X',
}

/** One citation row the generated retrieval endpoint returns. */
export interface KnowledgeRetrievalCitationLike {
  readonly documentId?: string
  readonly documentVersionId?: string | null
  readonly chunkId?: string | null
  readonly title?: string
  readonly sourceUri?: string | null
  readonly locator?: string | null
  readonly score?: number | null
}

/** One passage the generated retrieval endpoint returns. */
export interface KnowledgeRetrievalHitLike {
  readonly chunkId?: string
  readonly documentId?: string
  readonly documentVersionId?: string | null
  readonly spaceId?: string
  readonly title?: string
  readonly content?: string
  readonly score?: number | null
  readonly rank?: number
  readonly tokenCount?: number | null
  readonly retrievalMethod?: string
  readonly citation?: KnowledgeRetrievalCitationLike | null
}

/** Result frame of the generated retrieval endpoint. */
export interface KnowledgeRetrievalResultLike {
  readonly retrievalId?: string
  readonly hits?: readonly KnowledgeRetrievalHitLike[]
}

/** Generated-client face this executor borrows; the generated client satisfies it. */
export interface KnowledgeConversationClient {
  knowledge: {
    retrievals: {
      create(body: {
        query: string
        bindings: { spaceId: string; priority: number; topK: number }[]
        topK: number
        includeCitations: boolean
        includeTrace: boolean
      }): Promise<KnowledgeRetrievalResultLike>
    }
    /** Space catalog with knowledge modes; absent only in older fakes. */
    readonly spaces?: KnowledgeSpacesApi
    ingests: {
      create(body: {
        spaceId: string
        title: string
        payloadMarkdown?: string
        idempotencyKey: string
      }): Promise<IngestionJobLike>
      retrieve(ingestId: string): Promise<IngestionJobLike>
    }
    documents: {
      list(params: {
        spaceId: string
        cursor?: string
        pageSize?: number
      }): Promise<{
        items: KnowledgeDocumentLike[]
        pageInfo?: { hasMore?: boolean; nextCursor?: string | null }
      }>
      retrieve(documentId: string): Promise<KnowledgeDocumentLike>
      content: {
        list(documentId: string): Promise<{ contentMarkdown: string }>
      }
      update(documentId: string, body: {
        spaceId: string
        title: string
        visibility?: string
      }): Promise<KnowledgeDocumentLike>
    }
    okf: {
      concepts: {
        update(body: {
          spaceId: string
          conceptId: string
          markdown: string
          publish: boolean
        }): Promise<{ conceptId: string; title: string; updatedAt?: string }>
      }
      /** OKF-bundle question API; absent only in older fakes. */
      readonly queries?: {
        create(body: { spaceId: string; query: string }): Promise<{
          answerMarkdown?: string
          traceId?: string | null
        }>
      }
    }
    wechat: {
      officialAccounts: {
        list(): Promise<{ items: WechatAccountLike[] }>
      }
      articles: {
        publish(body: WechatPublishBody): Promise<WechatOperationLike>
        preview(body: WechatPreviewBody): Promise<WechatOperationLike>
      }
    }
  }
}

/** One ingestion job row the executor polls. */
export interface IngestionJobLike {
  id: string
  state: string
  errorMessage?: string | null
}

/** One knowledge document row the executor reads back. */
export interface KnowledgeDocumentLike {
  id: string
  title: string
  spaceId: string
  contentState?: string
}

/** One configured WeChat official account. */
export interface WechatAccountLike {
  id: string
  name: string
  type?: string
  description?: string
  group?: string
}

/** Publish body the Knowledge Base WeChat endpoint accepts. */
export interface WechatPublishBody {
  accountIds: string[]
  articles: {
    id: string
    title: string
    author: string
    content: string
    cover: string
    abstract?: string
  }[]
  sendNotification?: boolean
}

/** Preview body the Knowledge Base WeChat endpoint accepts. */
export interface WechatPreviewBody {
  accountId: string
  wechatIds: string[]
  articles: WechatPublishBody['articles']
}

/** Publish or preview result the endpoint returns. */
export interface WechatOperationLike {
  accepted: boolean
  status: string
}

/** Capabilities the executor reads from the host adapter. */
export interface KnowledgeConversationPorts {
  /** Whether an IAM user session is present. */
  isSignedIn(): boolean
  /** The application's own selectable-space projection. */
  listBases(): Promise<readonly KnowledgeBaseRecord[]>
  /** The generated app client for the active environment and tokens. */
  client(): KnowledgeConversationClient
  /** Resolve the knowledge scope the user attached to one conversation. */
  selection?(sessionId: string | undefined): KnowledgeRagSelection | undefined
  /** Delay between ingestion polls; tests inject an immediate one. */
  sleep?(ms: number): Promise<void>
}

/** Polling budget for one ingestion job. */
const INGEST_ATTEMPTS = 30

/** Delay between ingestion polls. */
const INGEST_POLL_MS = 1_000

/**
 * Execute one relayed knowledge or media operation.
 * @param ports - signed-in state, space listing and the app client.
 * @param request - the operation the Host relayed.
 * @returns the article identity or media receipt, or the reported failure.
 */
export async function runKnowledgeConversation(
  ports: KnowledgeConversationPorts,
  request: KnowledgeConversationRequest,
): Promise<SdkworkKnowledgeResult> {
  if (!ports.isSignedIn()) {
    return failed(request.action, 'signedOut', 'SIGNED_OUT', 'Sign in to SDKWork in this app first; the account this app is signed in to owns the knowledge base write and the media account configuration.')
  }
  try {
    switch (request.action) {
      case 'retrieval.search':
        return await searchKnowledge(ports, request)
      case 'spaces.list':
        return { ok: true, status: 'ok', action: request.action, spaces: await listSpaces(ports) }
      case 'articles.list':
        return {
          ok: true,
          status: 'ok',
          action: request.action,
          articles: await listArticles(ports, requireSpace(request.spaceId)),
        }
      case 'articles.read':
        return {
          ok: true,
          status: 'ok',
          action: request.action,
          article: await readArticle(ports, request),
        }
      case 'articles.create':
        return {
          ok: true,
          status: 'ok',
          action: request.action,
          article: await createArticle(ports, request),
        }
      case 'concepts.upsert':
        return {
          ok: true,
          status: 'ok',
          action: request.action,
          article: await upsertConcept(ports, request),
        }
      case 'media.accounts':
        return {
          ok: true,
          status: 'ok',
          action: request.action,
          accounts: await listAccounts(ports, request),
        }
      case 'media.publish':
        return {
          ok: true,
          status: 'ok',
          action: request.action,
          receipt: await publish(ports, request),
        }
      case 'media.preview':
        return {
          ok: true,
          status: 'ok',
          action: request.action,
          receipt: await preview(ports, request),
        }
      case 'media.capabilities':
        // The Host answers capabilities from the shared matrix and never relays
        // this action; receiving it here is a peer mismatch, not a user error.
        return failed(request.action, 'unavailable', 'HOST_LOCAL_ACTION', 'The Host answers media capabilities; the Client does not execute this action.')
      default: {
        const action: never = request.action
        return failed(action, 'validate', 'UNKNOWN_ACTION', `The client does not implement ${String(action)}.`)
      }
    }
  } catch (error) {
    return failureFrom(request.action, error)
  }
}

/** @returns the selectable spaces in application order. */
async function listSpaces(ports: KnowledgeConversationPorts): Promise<SdkworkKnowledgeSpace[]> {
  const entries = await ports.listBases()
  const spaces: SdkworkKnowledgeSpace[] = []
  for (const entry of entries) {
    const id = entry.id?.trim() ?? ''
    const name = entry.name?.trim() ?? ''
    if (id === '' || id === '0' || name === '') continue
    if (entry.type !== 'team' && entry.type !== 'personal') continue
    spaces.push({
      id,
      name,
      kind: entry.type,
      ...(typeof entry.count === 'number' && entry.count > 0 ? { documentCount: entry.count } : {}),
    })
  }
  return spaces
}

/** @returns the articles one space holds. */
async function listArticles(
  ports: KnowledgeConversationPorts,
  spaceId: string,
): Promise<SdkworkKnowledgeArticle[]> {
  const listing = await ports.client().knowledge.documents.list({ spaceId, pageSize: 100 })
  return listing.items.map(document => ({
    documentId: document.id,
    title: document.title,
    spaceId: document.spaceId,
    ...(document.contentState === undefined ? {} : { state: document.contentState }),
  }))
}

/**
 * Read one document and its Markdown body.
 * @param ports - executor ports.
 * @param request - the relayed read request.
 * @returns the document identity and its Markdown.
 */
async function readArticle(
  ports: KnowledgeConversationPorts,
  request: KnowledgeConversationRequest,
): Promise<SdkworkKnowledgeArticle> {
  const documentId = requireText(request.documentId, 'documentId')
  const client = ports.client()
  const document = await client.knowledge.documents.retrieve(documentId)
  const content = await client.knowledge.documents.content.list(documentId)
  return {
    documentId: document.id,
    title: document.title,
    spaceId: document.spaceId,
    ...(document.contentState === undefined ? {} : { state: document.contentState }),
    markdown: content.contentMarkdown,
  }
}

/**
 * Ingest a Markdown article as a new document and read it back.
 * @param ports - executor ports.
 * @param request - the relayed create request.
 * @returns the created article identity; a still-running ingest reports its job state.
 */
async function createArticle(
  ports: KnowledgeConversationPorts,
  request: KnowledgeConversationRequest,
): Promise<SdkworkKnowledgeArticle> {
  const spaceId = requireSpace(request.spaceId)
  const title = requireText(request.title, 'title')
  const markdown = requireText(request.markdown, 'markdown')
  const client = ports.client()
  const job = await client.knowledge.ingests.create({
    spaceId,
    title,
    payloadMarkdown: markdown,
    idempotencyKey: articleIdempotencyKey(spaceId, title),
  })
  const sleep = ports.sleep
  const pause = sleep === undefined
    ? undefined
    : (ms: number) => sleep(ms).then(() => undefined)
  const settled = await waitForIngest(client, job, pause)
  if (settled.state === 'failed' || settled.state === 'cancelled') {
    throw new ConversationFailure(
      'ingest',
      `INGEST_${settled.state.toUpperCase()}`,
      settled.errorMessage ?? `The knowledge base ingestion ended as ${settled.state}.`,
    )
  }
  if (settled.state !== 'succeeded') {
    return { title, spaceId, state: settled.state }
  }
  const document = await findDocument(client, spaceId, title)
  if (document !== undefined && request.visibility !== undefined) {
    await client.knowledge.documents.update(document.id, {
      spaceId,
      title,
      visibility: request.visibility,
    })
  }
  return {
    ...(document === undefined ? {} : { documentId: document.id }),
    title,
    spaceId,
    state: document?.contentState ?? 'succeeded',
  }
}

/**
 * Create or update one wiki concept page.
 * @param ports - executor ports.
 * @param request - the relayed upsert request.
 * @returns the concept identity.
 */
async function upsertConcept(
  ports: KnowledgeConversationPorts,
  request: KnowledgeConversationRequest,
): Promise<SdkworkKnowledgeArticle> {
  const spaceId = requireSpace(request.spaceId)
  const title = requireText(request.title, 'title')
  const markdown = requireText(request.markdown, 'markdown')
  const conceptId = request.conceptId?.trim() === '' || request.conceptId === undefined
    ? conceptIdForTitle(title)
    : request.conceptId.trim()
  const summary = await ports.client().knowledge.okf.concepts.update({
    spaceId,
    conceptId,
    markdown,
    publish: request.publishConcept ?? false,
  })
  return {
    conceptId: summary.conceptId,
    title: summary.title,
    spaceId,
    state: request.publishConcept === true ? 'published' : 'draft',
    ...(summary.updatedAt === undefined ? {} : { updatedAt: summary.updatedAt }),
  }
}

/** @returns the accounts one platform exposes. */
async function listAccounts(
  ports: KnowledgeConversationPorts,
  request: KnowledgeConversationRequest,
): Promise<SdkworkMediaAccount[]> {
  const platform = request.platform ?? 'wechat-official-account'
  if (platform !== 'wechat-official-account') {
    throw new ConversationFailure(
      'accounts',
      'PLATFORM_NOT_CONFIGURED',
      `${PLATFORM_LABELS[platform]} has no account adapter in this app. Only the WeChat Official Account adapter is available; tell the user what the platform would need instead of publishing.`,
    )
  }
  const accounts = await readWechatAccounts(ports)
  return accounts.map(account => ({
    id: account.id,
    name: account.name,
    platform: 'wechat-official-account',
    ...(account.type === undefined ? {} : { accountType: account.type }),
    ...(account.description === undefined ? {} : { description: account.description }),
    ...(account.group === undefined ? {} : { group: account.group }),
  }))
}

/**
 * Publish the article to every selected account.
 * @param ports - executor ports.
 * @param request - the relayed publish request.
 * @returns the platform receipt.
 */
async function publish(
  ports: KnowledgeConversationPorts,
  request: KnowledgeConversationRequest,
): Promise<NonNullable<SdkworkKnowledgeResult['receipt']>> {
  const platform = requireWechat(request.platform)
  const accountIds = requireIds(request.accountIds, 'accountIds')
  const articles = requireArticles(request)
  const result = await ports.client().knowledge.wechat.articles.publish({
    accountIds,
    articles: articles.map(toWechatArticle),
    sendNotification: request.mode !== 'draft',
  })
  return {
    platform,
    accepted: result.accepted,
    status: result.status,
    mode: request.mode === 'draft' ? 'draft' : 'publish',
    accountIds,
    titles: articles.map(article => article.title),
  }
}

/**
 * Preview the article to the given WeChat recipients.
 * @param ports - executor ports.
 * @param request - the relayed preview request.
 * @returns the platform receipt.
 */
async function preview(
  ports: KnowledgeConversationPorts,
  request: KnowledgeConversationRequest,
): Promise<NonNullable<SdkworkKnowledgeResult['receipt']>> {
  const platform = requireWechat(request.platform)
  const accountIds = requireIds(request.accountIds, 'accountIds')
  const wechatIds = requireIds(request.wechatIds, 'wechatIds')
  const articles = requireArticles(request)
  const [sendingAccountId] = accountIds
  const result = await ports.client().knowledge.wechat.articles.preview({
    accountId: sendingAccountId,
    wechatIds,
    articles: articles.map(toWechatArticle),
  })
  return {
    platform,
    accepted: result.accepted,
    status: result.status,
    mode: 'preview',
    accountIds: [sendingAccountId],
    titles: articles.map(article => article.title),
  }
}

/** Map one relayed article to the WeChat publish payload. */
function toWechatArticle(article: SdkworkMediaArticle): WechatPublishBody['articles'][number] {
  const title = requireText(article.title, 'title')
  return {
    id: `media-${hashKey(title)}`,
    title,
    author: requireText(article.author, 'author'),
    content: requireText(article.contentHtml, 'contentHtml'),
    cover: requireText(article.cover, 'cover'),
    ...(article.summary === undefined || article.summary.trim() === '' ? {} : { abstract: article.summary.trim() }),
  }
}

/** Read the configured official accounts, tolerating an unavailable endpoint. */
async function readWechatAccounts(ports: KnowledgeConversationPorts): Promise<WechatAccountLike[]> {
  const listing = await ports.client().knowledge.wechat.officialAccounts.list()
  return [...listing.items]
}

/** Poll one ingestion job until it settles or the budget runs out. */
async function waitForIngest(
  client: KnowledgeConversationClient,
  job: IngestionJobLike,
  sleep: ((ms: number) => Promise<void>) | undefined,
): Promise<IngestionJobLike> {
  const pause = sleep ?? delay
  let current = job
  for (let attempt = 0; attempt < INGEST_ATTEMPTS; attempt += 1) {
    if (isTerminalIngestState(current.state)) return current
    await pause(INGEST_POLL_MS)
    current = await client.knowledge.ingests.retrieve(current.id)
  }
  return current
}

/** Whether one ingestion state needs no more polling. */
function isTerminalIngestState(state: string): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled'
}

/** Most bindings one SDKWork retrieval request accepts. */
export const MAX_RETRIEVAL_BINDINGS = 16

/** Passages one search returns when the caller did not choose a bound. */
const DEFAULT_SEARCH_TOP_K = 5

/** Hard result bound the tool exposes. */
const MAX_SEARCH_TOP_K = 20

/** One knowledge space a search targets. */
interface SearchTarget {
  readonly id: string
  readonly name: string
}

/** Normalize a selectable base row into a retrieval target. */
function toSearchTarget(entry: { id?: string; name?: string }): SearchTarget | undefined {
  const id = entry.id?.trim() ?? ''
  if (id === '' || id === '0') return undefined
  const name = entry.name?.trim() ?? ''
  return { id, name: name === '' ? id : name }
}

/** Keep the first target per space id. */
function dedupeSearchTargets(targets: readonly SearchTarget[]): SearchTarget[] {
  const seen = new Set<string>()
  const result: SearchTarget[] = []
  for (const target of targets) {
    if (seen.has(target.id)) continue
    seen.add(target.id)
    result.push(target)
  }
  return result
}

/** Resolve every knowledge base the signed-in user can access. */
async function allSearchTargets(ports: KnowledgeConversationPorts): Promise<SearchTarget[]> {
  return dedupeSearchTargets((await ports.listBases())
    .map(toSearchTarget)
    .filter((target): target is SearchTarget => target !== undefined))
}

/** Normalize and bound the number of passages one search returns. */
function normalizeSearchTopK(value: number | undefined): number {
  if (value === undefined) return DEFAULT_SEARCH_TOP_K
  if (!Number.isInteger(value) || value < 1 || value > MAX_SEARCH_TOP_K) {
    throw new ConversationFailure('validate', 'INVALID_ARGS', `topK must be an integer from 1 to ${String(MAX_SEARCH_TOP_K)}`)
  }
  return value
}

/** Trim, drop blanks, deduplicate, and reject the unaddressable zero id. */
function normalizeSpaceIds(values: readonly string[]): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const id = value.trim()
    if (id === '' || id === '0' || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

/** One trimmed, non-empty string, or undefined. */
function optionalText(value: string | null | undefined): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** One finite numeric score, or undefined. */
function optionalNumber(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Map one generated retrieval hit to the shared search vocabulary. A hit
 * without a document id, chunk id, or passage text cannot ground an answer and
 * is dropped; every surviving hit carries a citation so no source is anonymous.
 */
function mapSearchHit(
  hit: KnowledgeRetrievalHitLike,
  spaceNames: ReadonlyMap<string, string>,
  position: number,
): SdkworkKnowledgeSearchHit | undefined {
  const documentId = optionalText(hit.documentId)
  const chunkId = optionalText(hit.chunkId)
  const content = hit.content?.trim() ?? ''
  if (documentId === undefined || chunkId === undefined || content === '') return undefined
  const spaceId = optionalText(hit.spaceId) ?? ''
  const spaceName = spaceNames.get(spaceId)
  const raw = hit.citation ?? undefined
  const title = optionalText(hit.title) ?? optionalText(raw?.title) ?? `Document ${documentId}`
  const documentVersionId = optionalText(hit.documentVersionId) ?? optionalText(raw?.documentVersionId)
  const citationScore = optionalNumber(raw?.score) ?? optionalNumber(hit.score)
  const score = optionalNumber(hit.score) ?? citationScore
  const sourceUri = optionalText(raw?.sourceUri)
  const locator = optionalText(raw?.locator)
  const citation: SdkworkKnowledgeCitation = {
    documentId: optionalText(raw?.documentId) ?? documentId,
    title: optionalText(raw?.title) ?? title,
    chunkId,
    ...(documentVersionId === undefined ? {} : { documentVersionId }),
    ...(sourceUri === undefined ? {} : { sourceUri }),
    ...(locator === undefined ? {} : { locator }),
    ...(citationScore === undefined ? {} : { score: citationScore }),
  }
  const retrievalMethod = optionalText(hit.retrievalMethod)
  const tokenCount = optionalNumber(hit.tokenCount)
  return {
    chunkId,
    documentId,
    spaceId,
    title,
    content,
    rank: typeof hit.rank === 'number' && Number.isFinite(hit.rank) ? hit.rank : position,
    citation,
    ...(spaceName === undefined ? {} : { spaceName }),
    ...(documentVersionId === undefined ? {} : { documentVersionId }),
    ...(score === undefined ? {} : { score }),
    ...(tokenCount === undefined ? {} : { tokenCount }),
    ...(retrievalMethod === undefined ? {} : { retrievalMethod }),
  }
}

/** Order merged passages by score, then rank, then identity. */
function rankSearchHits(hits: readonly SdkworkKnowledgeSearchHit[]): SdkworkKnowledgeSearchHit[] {
  return [...hits].sort((left, right) => {
    const leftScore = left.score ?? Number.NEGATIVE_INFINITY
    const rightScore = right.score ?? Number.NEGATIVE_INFINITY
    if (leftScore !== rightScore) return rightScore > leftScore ? 1 : -1
    if (left.rank !== right.rank) return left.rank - right.rank
    return left.documentId.localeCompare(right.documentId) || left.chunkId.localeCompare(right.chunkId)
  })
}

/**
 * Run one knowledge retrieval for the conversation. Explicit `spaceIds` win,
 * `all` searches every accessible space, and otherwise the conversation's
 * attached scope decides. Every target is routed by its space's knowledge mode:
 * RAG spaces are retrieved in bounded batches (at most
 * {@link MAX_RETRIEVAL_BINDINGS} bindings per request) whose hits are merged,
 * deduplicated, and re-ranked into one citation-bearing result; OKF spaces are
 * queried through their own answer endpoint; external spaces are skipped.
 * Partial degradation stays visible through `warnings`.
 */
async function searchKnowledge(
  ports: KnowledgeConversationPorts,
  request: KnowledgeConversationRequest,
): Promise<SdkworkKnowledgeResult> {
  const query = requireText(request.query, 'query')
  const topK = normalizeSearchTopK(request.topK)
  const explicit = normalizeSpaceIds(request.spaceIds ?? [])
  if (request.all === true && explicit.length > 0) {
    throw new ConversationFailure('validate', 'INVALID_ARGS', 'pass either spaceIds or all, not both')
  }
  let targets: SearchTarget[]
  if (explicit.length > 0) {
    let known = new Map<string, string>()
    try {
      known = new Map((await ports.listBases())
        .map(entry => [entry.id?.trim() ?? '', entry.name?.trim() ?? ''] as const)
        .filter(([id]) => id !== '' && id !== '0'))
    } catch {
      // Names refine the result only; an explicit id remains addressable.
    }
    targets = explicit.map(id => ({ id, name: known.get(id) || id }))
  } else if (request.all === true) {
    targets = await allSearchTargets(ports)
  } else {
    const selection = request.sessionId === undefined ? undefined : ports.selection?.(request.sessionId)
    if (selection?.mode === 'all') {
      targets = await allSearchTargets(ports)
    } else if (selection?.mode === 'spaces') {
      targets = dedupeSearchTargets(selection.spaces
        .map(space => ({ id: space.id.trim(), name: space.name.trim() || space.id.trim() }))
        .filter(target => target.id !== '' && target.id !== '0'))
    } else {
      throw new ConversationFailure(
        'retrieval',
        'NO_KNOWLEDGE_SCOPE',
        'No knowledge base is attached to this conversation. Ask the user to attach one from the Knowledge picker in the composer, or pass all: true to search every knowledge base the signed-in user can access.',
      )
    }
  }
  if (targets.length === 0) {
    throw new ConversationFailure('retrieval', 'NO_KNOWLEDGE_SPACES', 'The signed-in user has no accessible knowledge base to search.')
  }
  const spaceNames = new Map(targets.map(target => [target.id, target.name]))
  const client = ports.client()
  const modes = await resolveKnowledgeSpaceModes(
    client.knowledge.spaces,
    targets.map(target => target.id),
  )
  const ragTargets: SearchTarget[] = []
  const okfTargets: SearchTarget[] = []
  const searchedTargets: SearchTarget[] = []
  let skippedExternal = 0
  for (const target of targets) {
    const mode: KnowledgeSpaceMode = modes.get(target.id) ?? 'okf_bundle'
    if (mode === 'rag') {
      ragTargets.push(target)
      searchedTargets.push(target)
    } else if (mode === 'okf_bundle') {
      okfTargets.push(target)
      searchedTargets.push(target)
    } else {
      skippedExternal += 1
    }
  }
  if (searchedTargets.length === 0) {
    throw new ConversationFailure(
      'retrieval',
      'UNSUPPORTED_KNOWLEDGE_MODE',
      'The selected knowledge spaces use an external knowledge engine that this client cannot query directly. Choose a RAG or OKF knowledge space instead.',
    )
  }
  const retrievalIds: string[] = []
  const collected: SdkworkKnowledgeSearchHit[] = []
  let citationsAvailable = false
  // The retrieval endpoint rejects the whole request when any binding is not
  // a RAG space (`rag_retrieval_mode_required`, 40003); OKF spaces answer the
  // OKF query API below instead.
  for (let offset = 0; offset < ragTargets.length; offset += MAX_RETRIEVAL_BINDINGS) {
    const batch = ragTargets.slice(offset, offset + MAX_RETRIEVAL_BINDINGS)
    const result = await client.knowledge.retrievals.create({
      query,
      bindings: batch.map(target => ({ spaceId: target.id, priority: 0, topK })),
      topK,
      includeCitations: true,
      includeTrace: false,
    })
    if (typeof result.retrievalId === 'string' && result.retrievalId !== '') retrievalIds.push(result.retrievalId)
    for (const hit of result.hits ?? []) {
      if (hit.citation !== undefined && hit.citation !== null) citationsAvailable = true
      const mapped = mapSearchHit(hit, spaceNames, collected.length + 1)
      if (mapped !== undefined) collected.push(mapped)
    }
  }
  const okf = await queryOkfSpaces(client, okfTargets, query)
  if (ragTargets.length === 0 && okf.answers.length === 0 && okf.failed > 0) {
    throw new ConversationFailure(
      'retrieval',
      'OKF_QUERY_FAILED',
      'The selected OKF knowledge spaces did not return an answer.',
    )
  }
  const warnings: string[] = []
  if (okf.failed > 0) {
    warnings.push(`OKF knowledge query failed for ${String(okf.failed)} of ${String(okfTargets.length)} selected knowledge space${okfTargets.length === 1 ? '' : 's'}.`)
  }
  if (skippedExternal > 0) {
    warnings.push(`Skipped ${String(skippedExternal)} external knowledge space${skippedExternal === 1 ? '' : 's'} that this client cannot query directly.`)
  }
  const deduped = new Map<string, SdkworkKnowledgeSearchHit>()
  for (const hit of rankSearchHits(collected)) {
    if (!deduped.has(hit.chunkId)) deduped.set(hit.chunkId, hit)
  }
  const hits = [...deduped.values()].slice(0, topK).map((hit, index) => ({ ...hit, rank: index + 1 }))
  return {
    ok: true,
    status: 'ok',
    action: 'retrieval.search',
    ...(retrievalIds.length === 0 ? {} : { retrievalId: retrievalIds[0] }),
    ...(retrievalIds.length === 0 ? {} : { retrievalIds }),
    ...(okf.answers.length === 0 ? {} : { okfAnswers: okf.answers }),
    ...(warnings.length === 0 ? {} : { warnings }),
    targets: searchedTargets.map(target => ({ id: target.id, name: target.name })),
    hits,
    citationsAvailable,
  }
}

/** Maximum concurrent OKF queries issued for one retrieval request. */
const OKF_QUERY_CONCURRENCY = 4

/**
 * Query OKF-bundle spaces through their native query endpoint. OKF answers
 * carry space attribution rather than RAG chunk citations, so they are returned
 * alongside retrieval hits instead of being forced into a fabricated citation.
 * A blank answer or a rejected request counts as a failed target.
 * @param client - generated app client.
 * @param targets - OKF-bundle targets.
 * @param query - retrieval query.
 * @returns answers with non-empty Markdown, and how many queries failed.
 */
async function queryOkfSpaces(
  client: KnowledgeConversationClient,
  targets: readonly SearchTarget[],
  query: string,
): Promise<{ answers: SdkworkKnowledgeOkfAnswer[]; failed: number }> {
  if (targets.length === 0) return { answers: [], failed: 0 }
  const queries = client.knowledge.okf.queries
  if (queries === undefined) return { answers: [], failed: targets.length }
  const results = await mapBounded(targets, OKF_QUERY_CONCURRENCY, async (target) => {
    try {
      const result = await queries.create({ spaceId: target.id, query })
      const answerMarkdown = result.answerMarkdown?.trim() ?? ''
      if (answerMarkdown === '') return { failed: true as const }
      const traceId = optionalText(result.traceId)
      return {
        failed: false as const,
        answer: {
          spaceId: target.id,
          ...(target.name === '' ? {} : { spaceName: target.name }),
          answerMarkdown,
          ...(traceId === undefined ? {} : { traceId }),
        },
      }
    } catch {
      // One failing OKF space degrades to a warning when another target answers.
      return { failed: true as const }
    }
  })
  const answers: SdkworkKnowledgeOkfAnswer[] = []
  let failed = 0
  for (const result of results) {
    if (result.failed) failed += 1
    else answers.push(result.answer)
  }
  return { answers, failed }
}

/** Safety bound on the document pages one lookup follows. */
const MAX_DOCUMENT_LIST_PAGES = 100

/**
 * Find the document the ingestion created, matching on the title it was
 * given. Every page of the space is inspected and the highest numeric id wins,
 * matching the SDKWork Knowledge Base article-writing contract.
 */
async function findDocument(
  client: KnowledgeConversationClient,
  spaceId: string,
  title: string,
): Promise<KnowledgeDocumentLike | undefined> {
  let winner: KnowledgeDocumentLike | undefined
  let cursor: string | undefined
  for (let page = 0; page < MAX_DOCUMENT_LIST_PAGES; page += 1) {
    const listing = await client.knowledge.documents.list({
      spaceId,
      pageSize: 200,
      ...(cursor === undefined ? {} : { cursor }),
    })
    for (const document of listing.items) {
      if (document.title.trim() !== title) continue
      if (winner === undefined || compareNumericIds(document.id, winner.id) > 0) winner = document
    }
    const info = listing.pageInfo
    if (info?.hasMore !== true) return winner
    const next = info.nextCursor
    if (typeof next !== 'string' || next === '' || next === cursor) {
      throw new ConversationFailure('documents', 'INVALID_CURSOR', 'The document-list cursor was invalid.')
    }
    cursor = next
  }
  throw new ConversationFailure('documents', 'DOCUMENT_LIMIT', 'There are more documents than this operation can safely inspect.')
}

/** Order two durable ids as numbers when both are numeric, else as text. */
function compareNumericIds(left: string, right: string): number {
  if (/^\d+$/u.test(left) && /^\d+$/u.test(right)) {
    const difference = BigInt(left) - BigInt(right)
    return difference === 0n ? 0 : difference > 0n ? 1 : -1
  }
  return left.localeCompare(right)
}

/** Stable idempotency key for one article title in one space. */
function articleIdempotencyKey(spaceId: string, title: string): string {
  return `article:${spaceId}:${hashKey(title)}`
}

/** A concept id derived from the title; CJK titles fall back to a stable hash. */
function conceptIdForTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  return slug === '' ? `article-${hashKey(title)}` : slug.slice(0, 64)
}

/** FNV-1a of the input, as 8 lowercase hex characters. */
function hashKey(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** Resolve the delay between ingestion polls. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

/** One reported failure carrying its stage and code. */
class ConversationFailure extends Error {
  constructor(
    readonly stage: SdkworkKnowledgeResult['stage'],
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ConversationFailure'
  }
}

/** Map a thrown value onto one reported failure. */
function failureFrom(action: SdkworkKnowledgeResult['action'], error: unknown): SdkworkKnowledgeResult {
  if (error instanceof ConversationFailure) {
    return failed(action, error.stage ?? 'validate', error.code, error.message)
  }
  const code = typeof error === 'object' && error !== null
    ? stringField(error, 'code') ?? stringField(error, 'name') ?? 'OPERATION_FAILED'
    : 'OPERATION_FAILED'
  const message = error instanceof Error ? error.message : 'the knowledge client failed without a message'
  return failed(action, stageForAction(action), code, message)
}

/** The stage a thrown client failure belongs to, by operation. */
function stageForAction(action: SdkworkKnowledgeResult['action']): NonNullable<SdkworkKnowledgeResult['stage']> {
  switch (action) {
    case 'spaces.list':
      return 'spaces'
    case 'articles.list':
    case 'articles.read':
      return 'documents'
    case 'articles.create':
      return 'ingest'
    case 'concepts.upsert':
      return 'concept'
    case 'media.capabilities':
      return 'accounts'
    case 'media.accounts':
      return 'accounts'
    case 'media.publish':
      return 'publish'
    case 'media.preview':
      return 'preview'
    case 'retrieval.search':
      return 'retrieval'
    default:
      return 'unavailable'
  }
}

/** Read a string field from a thrown value without widening it to unknown. */
function stringField(value: object, key: string): string | undefined {
  if (!(key in value)) return undefined
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' && field.trim() !== '' ? field : undefined
}

/** One reported failure. */
function failed(
  action: SdkworkKnowledgeResult['action'],
  stage: NonNullable<SdkworkKnowledgeResult['stage']>,
  code: string,
  message: string,
): SdkworkKnowledgeResult {
  return { ok: false, status: 'failed', action, stage, code, message }
}

/** Require a non-blank space id. */
function requireSpace(value: string | undefined): string {
  return requireText(value, 'spaceId')
}

/** Require a non-blank text value. */
function requireText(value: string | undefined, field: string): string {
  const trimmed = value?.trim() ?? ''
  if (trimmed === '') throw new ConversationFailure('validate', 'INVALID_ARGS', `${field} must not be empty`)
  return trimmed
}

/** Require at least one non-blank id. */
function requireIds(value: readonly string[] | undefined, field: string): string[] {
  const ids = (value ?? []).map(id => id.trim()).filter(id => id !== '')
  if (ids.length === 0) throw new ConversationFailure('validate', 'INVALID_ARGS', `${field} must name at least one id`)
  return ids
}

/** Require the WeChat platform adapter. */
function requireWechat(platform: MediaPlatform | undefined): MediaPlatform {
  const resolved = platform ?? 'wechat-official-account'
  if (resolved !== 'wechat-official-account') {
    throw new ConversationFailure(
      'publish',
      'PLATFORM_NOT_CONFIGURED',
      `${PLATFORM_LABELS[resolved]} has no publishing adapter in this app. Only the WeChat Official Account adapter is available.`,
    )
  }
  return resolved
}

/** Require the relayed articles. */
function requireArticles(request: KnowledgeConversationRequest): SdkworkMediaArticle[] {
  if (request.articles === undefined || request.articles.length === 0) {
    throw new ConversationFailure('validate', 'INVALID_ARGS', 'articles must carry at least one article')
  }
  return [...request.articles]
}
