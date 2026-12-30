/**
 * BirdCoder host adapter for the SDKWork Collections App API.
 *
 * The adapter owns generated client construction and maps the shared
 * ui-sdkwork-env and ui-sdkwork-iam services onto the port the collection UI
 * consumes. Every remote call goes through this one seam, so the surface
 * never builds an HTTP request or an auth header itself
 * (`APP_SDK_INTEGRATION_SPEC.md` §9).
 */
import {
  createClient,
  type CollectionItem as SdkCollectionItem,
  type PromptVersionMutationData,
  type PromptVersionSummary as SdkPromptVersionSummary,
  type SdkworkAppClient,
} from '@sdkwork/collections-app-sdk'
import type { AuthTokenManager } from '@sdkwork/sdk-common'

/** One collection kind as the service defines it. */
export type CollectionKind = 'prompt' | 'link' | 'file' | 'image' | 'video' | 'document'

/** One stored collection item, normalized for the UI. */
export interface CollectionItemView {
  /** Stable item id. */
  id: string
  /** Item kind. */
  kind: CollectionKind
  /** Display title. */
  title: string
  /** Captured text payload, for prompt and document items. */
  textContent?: string
  /** Active prompt version number, present for prompt items. */
  activePromptVersionNumber?: number
  /** Target URL, for link items. */
  url?: string
  /** Drive node reference, for binary kinds. */
  driveNodeId?: string
  /** Drive space owning the node. */
  driveSpaceId?: string
  /** MIME type when the service knows it. */
  mimeType?: string
  /** Payload size in bytes. */
  sizeBytes?: number
  /** Origin label recorded at capture time. */
  source: string
  /** Conversation the item came from. */
  sourceConversationId?: string
  /** Source message id. */
  sourceMessageId?: string
  /** User-assigned grouping tags (normalized by the service). */
  tags: string[]
  /** Optimistic-concurrency version. */
  version: number
  /** Capture instant in epoch milliseconds. */
  createdAt: number
  /** Last mutation instant in epoch milliseconds. */
  updatedAt: number
}

/** One tag and how many of the caller's items carry it. */
export interface CollectionTagCountView {
  /** Normalized tag token. */
  tag: string
  /** Active items carrying the tag. */
  count: number
}

/** Page of collection items plus availability. */
export interface CollectionItemPage {
  /** Items on this page, newest capture first. */
  items: CollectionItemView[]
  /** One-based page number served. */
  page: number
  /** Page size served. */
  pageSize: number
  /** Whether a further page exists. */
  hasMore: boolean
}

/** Capture request forwarded to the service. */
export interface CreateCollectionItemInput {
  /** Item kind. */
  kind: CollectionKind
  /** Display title; blank derives one from the payload. */
  title?: string
  /** Captured text payload. */
  textContent?: string
  /** Target URL for link items. */
  url?: string
  /** Drive node reference for binary kinds. */
  driveNodeId?: string
  /** Drive space owning the node. */
  driveSpaceId?: string
  /** MIME type when known. */
  mimeType?: string
  /** Payload size in bytes. */
  sizeBytes?: number
  /** Origin label, such as `conversation` or `manual`. */
  source: string
  /** Conversation the item came from. */
  sourceConversationId?: string
  /** Source message id, which makes a repeat capture idempotent. */
  sourceMessageId?: string
  /** User-assigned grouping tags, normalized by the service. */
  tags?: string[]
}

/** List query forwarded to the service. */
export interface ListCollectionItemsQuery {
  /** Optional kind filter. */
  kind?: CollectionKind
  /** Optional tag filter; listed items must carry every tag. */
  tags?: string[]
  /** Optional free-text query. */
  q?: string
  /** One-based page number. */
  page?: number
  /** Page size. */
  pageSize?: number
}

/** One saved prompt version summary without its body. */
export interface PromptVersionSummary {
  /** Monotonic version number within the prompt item. */
  versionNumber: number
  /** Creation instant in epoch milliseconds. */
  createdAt: number
  /** Last content mutation instant in epoch milliseconds. */
  updatedAt: number
}

/** One complete saved prompt version snapshot. */
export interface PromptVersion {
  /** Monotonic version number within the prompt item. */
  versionNumber: number
  /** Markdown body captured by this version. */
  textContent: string
  /** Creation instant in epoch milliseconds. */
  createdAt: number
  /** Last content mutation instant in epoch milliseconds. */
  updatedAt: number
}

/** Page of prompt version summaries. */
export interface PromptVersionPage {
  /** Version summaries on this page, newest first. */
  items: PromptVersionSummary[]
  /** One-based page number served. */
  page: number
  /** Page size served. */
  pageSize: number
  /** Whether a further page exists. */
  hasMore: boolean
}

/** Result of creating or activating a prompt version. */
export interface PromptVersionMutationView {
  /** Updated parent collection item. */
  item: CollectionItemView
  /** Newly created or activated version summary. */
  version: PromptVersionSummary
}

/** Request payload for creating a new prompt version. */
export interface CreatePromptVersionInput {
  /** New Markdown body snapshot. */
  textContent: string
  /** Optional replacement item title saved with the version. */
  title?: string
  /** Optional replacement tag set saved with the version. */
  tags?: string[]
  /** Caller's observed item version for optimistic concurrency. */
  expectedVersion?: number
}

/** Remote collection capability consumed by the surface. */
export interface CollectionsPort {
  /** List the caller's items. */
  list(query: ListCollectionItemsQuery, signal?: AbortSignal): Promise<CollectionItemPage>
  /** Capture one item. */
  create(input: CreateCollectionItemInput, signal?: AbortSignal): Promise<CollectionItemView>
  /** Read one item. */
  retrieve(collectionId: string, signal?: AbortSignal): Promise<CollectionItemView>
  /** Update one item's editable metadata. */
  update(
    collectionId: string,
    patch: {
      title?: string
      textContent?: string
      url?: string
      tags?: string[]
      expectedVersion?: number
    },
    signal?: AbortSignal,
  ): Promise<CollectionItemView>
  /** List one prompt item's saved versions, newest first. */
  listPromptVersions(
    collectionId: string,
    query: { page?: number; pageSize?: number },
    signal?: AbortSignal,
  ): Promise<PromptVersionPage>
  /** Read one complete prompt version snapshot. */
  retrievePromptVersion(
    collectionId: string,
    versionNumber: number,
    signal?: AbortSignal,
  ): Promise<PromptVersion>
  /** Create the next prompt version and activate it. */
  createPromptVersion(
    collectionId: string,
    input: CreatePromptVersionInput,
    signal?: AbortSignal,
  ): Promise<PromptVersionMutationView>
  /** Activate an existing prompt version. */
  activatePromptVersion(
    collectionId: string,
    versionNumber: number,
    input: { expectedVersion?: number },
    signal?: AbortSignal,
  ): Promise<PromptVersionMutationView>
  /** List the caller's tags with usage counts, most used first. */
  listTags(signal?: AbortSignal): Promise<CollectionTagCountView[]>
  /** Remove one item; repeating the call succeeds. */
  remove(collectionId: string, signal?: AbortSignal): Promise<void>
  /** Report which candidate ids are collected. */
  check(collectionIds: readonly string[], signal?: AbortSignal): Promise<Set<string>>
}

/** Environment values consumed by the adapter. */
export interface CollectionsHostEnvironment {
  /** @returns the active SDKWork API gateway origin. */
  apiBaseUrl(): string
  /** @returns the configured static access token, when present. */
  accessToken(): string
  /** Observe profile or active-environment changes. */
  subscribe(listener: () => void): () => void
}

/** Minimal IAM state consumed by the adapter. */
export interface CollectionsHostIam {
  controller: {
    /** @returns the current session, when authenticated. */
    getState(): { session: CollectionsHostSession | null }
    /** Observe login, refresh, and sign-out changes. */
    subscribe(listener: () => void): () => void
  }
}

/** IAM session fields the adapter forwards to the token manager. */
export interface CollectionsHostSession {
  accessToken?: string
  authToken?: string
  refreshToken?: string
  sessionId?: string
}

/**
 * Read a decimal-string `int64` field as a number.
 *
 * The generated SDK keeps `int64` as a string so no identifier is rounded; the
 * UI only ever reads timestamps and sizes, which stay far below the safe
 * integer range for display purposes.
 * @param value - wire value, either a decimal string or already numeric.
 * @returns the numeric value, or `undefined` when absent or unparseable.
 */
function readInt64(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * Normalize a generated item record into the UI shape.
 * @param record - item as the generated SDK returns it.
 * @returns the normalized view.
 */
function toItemView(record: SdkCollectionItem): CollectionItemView {
  return {
    id: record.id,
    kind: record.kind,
    title: record.title,
    textContent: record.textContent,
    activePromptVersionNumber: readInt64(record.activePromptVersionNumber),
    url: record.url,
    driveNodeId: record.driveNodeId,
    driveSpaceId: record.driveSpaceId,
    mimeType: record.mimeType,
    sizeBytes: readInt64(record.sizeBytes),
    source: record.source,
    sourceConversationId: record.sourceConversationId,
    sourceMessageId: record.sourceMessageId,
    tags: record.tags ?? [],
    version: readInt64(record.version) ?? 1,
    createdAt: readInt64(record.createdAt) ?? 0,
    updatedAt: readInt64(record.updatedAt) ?? 0,
  }
}

/**
 * Normalize one generated prompt version summary.
 * @param record - summary returned by the service.
 * @returns the UI summary.
 */
function toPromptVersionSummary(record: SdkPromptVersionSummary): PromptVersionSummary {
  return {
    versionNumber: readInt64(record.versionNumber) ?? 0,
    createdAt: readInt64(record.createdAt) ?? 0,
    updatedAt: readInt64(record.updatedAt) ?? 0,
  }
}

/**
 * Normalize one generated prompt version mutation payload.
 * @param payload - item and version summary returned by the service.
 * @returns the UI mutation view.
 */
function toPromptVersionMutation(payload: PromptVersionMutationData): PromptVersionMutationView {
  return {
    item: toItemView(payload.item),
    version: toPromptVersionSummary(payload.version),
  }
}

/** SDKWork-backed Collections port. */
export class RemoteCollectionsPort implements CollectionsPort {
  private client: SdkworkAppClient | undefined
  private clientBaseUrl: string | undefined

  /**
   * @param env - active SDKWork deployment environment.
   * @param iam - active IAM session provider.
   * @param tokenManager - the shared credential transport, from `ctx.sdkworkTokenManager`.
   */
  constructor(
    private readonly env: CollectionsHostEnvironment,
    private readonly iam: CollectionsHostIam,
    private readonly tokenManager: AuthTokenManager,
  ) {}

  /** Build or reuse the generated Collections client. */
  private readClient(): SdkworkAppClient {
    const baseUrl = this.env.apiBaseUrl().trim()
    if (baseUrl === '') {
      throw new Error('ui-sdkwork-collections: the SDKWork base URL is not configured')
    }
    if (this.client === undefined || this.clientBaseUrl !== baseUrl) {
      this.clientBaseUrl = baseUrl
      this.client = createClient({
        authMode: 'dual-token',
        baseUrl,
        tokenManager: this.tokenManager,
      })
    }
    return this.client
  }

  async list(
    query: ListCollectionItemsQuery,
    signal?: AbortSignal,
  ): Promise<CollectionItemPage> {
    const client = this.readClient()
    const response = await client.collection.list(
      {
        ...(query.kind === undefined ? {} : { kind: query.kind }),
        ...(query.tags === undefined || query.tags.length === 0 ? {} : { tag: [...query.tags] }),
        ...(query.q === undefined || query.q === '' ? {} : { q: query.q }),
        ...(query.page === undefined ? {} : { page: query.page }),
        ...(query.pageSize === undefined ? {} : { pageSize: query.pageSize }),
      },
      signal === undefined ? undefined : { signal },
    )
    return {
      items: response.items.map(toItemView),
      page: response.pageInfo.page ?? query.page ?? 1,
      pageSize: response.pageInfo.pageSize ?? query.pageSize ?? 20,
      hasMore: response.pageInfo.hasMore === true,
    }
  }

  async create(
    input: CreateCollectionItemInput,
    signal?: AbortSignal,
  ): Promise<CollectionItemView> {
    const client = this.readClient()
    const record = await client.collection.create(
      {
        kind: input.kind,
        source: input.source,
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.textContent === undefined ? {} : { textContent: input.textContent }),
        ...(input.url === undefined ? {} : { url: input.url }),
        ...(input.driveNodeId === undefined ? {} : { driveNodeId: input.driveNodeId }),
        ...(input.driveSpaceId === undefined ? {} : { driveSpaceId: input.driveSpaceId }),
        ...(input.mimeType === undefined ? {} : { mimeType: input.mimeType }),
        ...(input.sizeBytes === undefined ? {} : { sizeBytes: String(input.sizeBytes) }),
        ...(input.sourceConversationId === undefined
          ? {}
          : { sourceConversationId: input.sourceConversationId }),
        ...(input.sourceMessageId === undefined
          ? {}
          : { sourceMessageId: input.sourceMessageId }),
        ...(input.tags === undefined || input.tags.length === 0 ? {} : { tags: [...input.tags] }),
      },
      signal === undefined ? undefined : { signal },
    )
    return toItemView(record)
  }

  async retrieve(collectionId: string, signal?: AbortSignal): Promise<CollectionItemView> {
    const client = this.readClient()
    const record = await client.collection.retrieve(
      collectionId,
      signal === undefined ? undefined : { signal },
    )
    return toItemView(record)
  }

  async update(
    collectionId: string,
    patch: {
      title?: string
      textContent?: string
      url?: string
      tags?: string[]
      expectedVersion?: number
    },
    signal?: AbortSignal,
  ): Promise<CollectionItemView> {
    const client = this.readClient()
    const record = await client.collection.update(
      collectionId,
      {
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.textContent === undefined ? {} : { textContent: patch.textContent }),
        ...(patch.url === undefined ? {} : { url: patch.url }),
        ...(patch.tags === undefined ? {} : { tags: [...patch.tags] }),
        ...(patch.expectedVersion === undefined
          ? {}
          : { expectedVersion: String(patch.expectedVersion) }),
      },
      signal === undefined ? undefined : { signal },
    )
    return toItemView(record)
  }

  async listPromptVersions(
    collectionId: string,
    query: { page?: number; pageSize?: number },
    signal?: AbortSignal,
  ): Promise<PromptVersionPage> {
    const client = this.readClient()
    const data = await client.collection.versions.list(
      collectionId,
      {
        ...(query.page === undefined ? {} : { page: query.page }),
        ...(query.pageSize === undefined ? {} : { pageSize: query.pageSize }),
      },
      signal === undefined ? undefined : { signal },
    )
    return {
      items: data.items.map(toPromptVersionSummary),
      page: data.pageInfo.page ?? query.page ?? 1,
      pageSize: data.pageInfo.pageSize ?? query.pageSize ?? 20,
      hasMore: data.pageInfo.hasMore === true,
    }
  }

  async retrievePromptVersion(
    collectionId: string,
    versionNumber: number,
    signal?: AbortSignal,
  ): Promise<PromptVersion> {
    const client = this.readClient()
    const data = await client.collection.versions.retrieve(
      collectionId,
      String(versionNumber),
      signal === undefined ? undefined : { signal },
    )
    return {
      versionNumber: readInt64(data.version.versionNumber) ?? versionNumber,
      textContent: data.version.textContent,
      createdAt: readInt64(data.version.createdAt) ?? 0,
      updatedAt: readInt64(data.version.updatedAt) ?? 0,
    }
  }

  async createPromptVersion(
    collectionId: string,
    input: CreatePromptVersionInput,
    signal?: AbortSignal,
  ): Promise<PromptVersionMutationView> {
    const client = this.readClient()
    const data = await client.collection.versions.create(
      collectionId,
      {
        textContent: input.textContent,
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.tags === undefined ? {} : { tags: [...input.tags] }),
        ...(input.expectedVersion === undefined
          ? {}
          : { expectedVersion: String(input.expectedVersion) }),
      },
      signal === undefined ? undefined : { signal },
    )
    return toPromptVersionMutation(data)
  }

  async activatePromptVersion(
    collectionId: string,
    versionNumber: number,
    input: { expectedVersion?: number },
    signal?: AbortSignal,
  ): Promise<PromptVersionMutationView> {
    const client = this.readClient()
    const data = await client.collection.versions.activate(
      collectionId,
      String(versionNumber),
      {
        ...(input.expectedVersion === undefined
          ? {}
          : { expectedVersion: String(input.expectedVersion) }),
      },
      signal === undefined ? undefined : { signal },
    )
    return toPromptVersionMutation(data)
  }

  async listTags(signal?: AbortSignal): Promise<CollectionTagCountView[]> {
    const client = this.readClient()
    const data = await client.collection.tags.list(
      signal === undefined ? undefined : { signal },
    )
    return data.tags.flatMap((record) => {
      const tag = record.tag
      return tag === ''
        ? []
        : [{ tag, count: readInt64(record.count) ?? 0 }]
    })
  }

  async remove(collectionId: string, signal?: AbortSignal): Promise<void> {
    const client = this.readClient()
    await client.collection.delete(collectionId, signal === undefined ? undefined : { signal })
  }

  async check(
    collectionIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<Set<string>> {
    if (collectionIds.length === 0) return new Set()
    const client = this.readClient()
    const data = await client.collection.check(
      { collectionIds: [...collectionIds] },
      signal === undefined ? undefined : { signal },
    )
    return new Set(data.collectedIds)
  }
}
