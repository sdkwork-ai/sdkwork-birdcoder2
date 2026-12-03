/**
 * BirdCoder host adapter for the SDKWork Collections App API.
 *
 * The adapter owns generated client construction and maps the shared
 * ui-sdkwork-env and ui-sdkwork-iam services onto the port the collection UI
 * consumes. Every remote call goes through this one seam, so the surface
 * never builds an HTTP request or an auth header itself
 * (`APP_SDK_INTEGRATION_SPEC.md` §9).
 */
import { createClient, type SdkworkAppClient } from '@sdkwork/collections-app-sdk'
import type { AuthTokenManager } from '@sdkwork/sdk-common'
import {
  getSdkworkGlobalTokenManager,
  syncSdkworkGlobalTokenManager,
} from '@deepseek-ai/dsh-client-ui-sdkwork-iam/sdkwork-global-token-manager'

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
  /** Optimistic-concurrency version. */
  version: number
  /** Capture instant in epoch milliseconds. */
  createdAt: number
  /** Last mutation instant in epoch milliseconds. */
  updatedAt: number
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
}

/** List query forwarded to the service. */
export interface ListCollectionItemsQuery {
  /** Optional kind filter. */
  kind?: CollectionKind
  /** Optional free-text query. */
  q?: string
  /** One-based page number. */
  page?: number
  /** Page size. */
  pageSize?: number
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
    patch: { title?: string; textContent?: string; url?: string; expectedVersion?: number },
    signal?: AbortSignal,
  ): Promise<CollectionItemView>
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
function toItemView(record: Record<string, unknown>): CollectionItemView {
  /** Read a field as a string, tolerating an absent or non-string value. */
  const readString = (key: string, fallback: string): string => {
    const value = record[key]
    return typeof value === 'string' ? value : fallback
  }
  return {
    id: readString('id', ''),
    kind: readString('kind', 'prompt') as CollectionKind,
    title: readString('title', ''),
    textContent: typeof record.textContent === 'string' ? record.textContent : undefined,
    url: typeof record.url === 'string' ? record.url : undefined,
    driveNodeId: typeof record.driveNodeId === 'string' ? record.driveNodeId : undefined,
    driveSpaceId: typeof record.driveSpaceId === 'string' ? record.driveSpaceId : undefined,
    mimeType: typeof record.mimeType === 'string' ? record.mimeType : undefined,
    sizeBytes: readInt64(record.sizeBytes),
    source: readString('source', 'manual'),
    sourceConversationId:
      typeof record.sourceConversationId === 'string' ? record.sourceConversationId : undefined,
    sourceMessageId:
      typeof record.sourceMessageId === 'string' ? record.sourceMessageId : undefined,
    version: readInt64(record.version) ?? 1,
    createdAt: readInt64(record.createdAt) ?? 0,
    updatedAt: readInt64(record.updatedAt) ?? 0,
  }
}

/** SDKWork-backed Collections port. */
export class RemoteCollectionsPort implements CollectionsPort {
  private client: SdkworkAppClient | undefined
  private clientBaseUrl: string | undefined

  /**
   * @param env - active SDKWork deployment environment.
   * @param iam - active IAM session provider feeding the shared token manager.
   */
  constructor(
    private readonly env: CollectionsHostEnvironment,
    private readonly iam: CollectionsHostIam,
  ) {}

  /** Build or reuse the generated Collections client. */
  private readClient(): SdkworkAppClient {
    const baseUrl = this.env.apiBaseUrl().trim()
    if (baseUrl === '') {
      throw new Error('ui-sdkwork-collections: the SDKWork base URL is not configured')
    }
    syncSdkworkGlobalTokenManager(
      this.iam.controller.getState().session,
      this.env.accessToken(),
    )
    if (this.client === undefined || this.clientBaseUrl !== baseUrl) {
      this.clientBaseUrl = baseUrl
      this.client = createClient({
        authMode: 'dual-token',
        baseUrl,
        tokenManager: globalTokenManager(),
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
        ...(query.q === undefined || query.q === '' ? {} : { q: query.q }),
        ...(query.page === undefined ? {} : { page: query.page }),
        ...(query.pageSize === undefined ? {} : { pageSize: query.pageSize }),
      },
      signal === undefined ? undefined : { signal },
    )
    const data = response as unknown as {
      items?: Record<string, unknown>[]
      pageInfo?: { page?: number; pageSize?: number; hasMore?: boolean }
    }
    return {
      items: (data.items ?? []).map(toItemView),
      page: data.pageInfo?.page ?? query.page ?? 1,
      pageSize: data.pageInfo?.pageSize ?? query.pageSize ?? 20,
      hasMore: data.pageInfo?.hasMore === true,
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
      },
      signal === undefined ? undefined : { signal },
    )
    return toItemView(record as unknown as Record<string, unknown>)
  }

  async retrieve(collectionId: string, signal?: AbortSignal): Promise<CollectionItemView> {
    const client = this.readClient()
    const record = await client.collection.retrieve(
      collectionId,
      signal === undefined ? undefined : { signal },
    )
    return toItemView(record as unknown as Record<string, unknown>)
  }

  async update(
    collectionId: string,
    patch: { title?: string; textContent?: string; url?: string; expectedVersion?: number },
    signal?: AbortSignal,
  ): Promise<CollectionItemView> {
    const client = this.readClient()
    const record = await client.collection.update(
      collectionId,
      {
        ...(patch.title === undefined ? {} : { title: patch.title }),
        ...(patch.textContent === undefined ? {} : { textContent: patch.textContent }),
        ...(patch.url === undefined ? {} : { url: patch.url }),
        ...(patch.expectedVersion === undefined
          ? {}
          : { expectedVersion: String(patch.expectedVersion) }),
      },
      signal === undefined ? undefined : { signal },
    )
    return toItemView(record as unknown as Record<string, unknown>)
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
    const collected = (data as unknown as { collectedIds?: string[] }).collectedIds ?? []
    return new Set(collected)
  }
}

/** Read the shared SDKWork token manager the generated client authenticates with. */
function globalTokenManager(): AuthTokenManager {
  // The IAM package publishes one session-wide manager; re-reading it on each
  // client construction keeps a signed-in token swap from pinning the old one.
  return getSdkworkGlobalTokenManager()
}
