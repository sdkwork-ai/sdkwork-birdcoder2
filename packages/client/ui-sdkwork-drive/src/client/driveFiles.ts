/**
 * Drive file catalog for the composer's remote-file picker.
 *
 * The SDKWork Drive app is the source of truth for which nodes a signed-in
 * user can read. Its generated app client lists readable files across spaces
 * through the same search endpoint the Drive PC surface uses, and a selected
 * node is fetched through the signed download URL before it enters the normal
 * composer upload path as a browser File.
 */
import type { DriveNode, DriveSpace } from '@sdkwork/drive-app-sdk'

/** One Drive file a picker can offer. */
export interface DriveFileSummary {
  /** Drive node id addressed by the download client. */
  readonly id: string
  /** Original node name, used as the attachment name. */
  readonly name: string
  /** Owning Drive space id. */
  readonly spaceId: string
  /** Owning space display name when the spaces list reports it. */
  readonly spaceName?: string
  /** MIME type reported by Drive, when present. */
  readonly contentType?: string
  /** Byte length as a decimal string, when Drive reports it. */
  readonly contentLength?: string
  /** Drive space kind; personal spaces feed the "My Drive" picker tab. */
  readonly spaceType?: DriveNode['spaceType']
  /** Normalized file extension without the leading dot, when reported. */
  readonly fileExtension?: string
  /** Last modification timestamp reported by Drive. */
  readonly updatedAt?: string
}

/** The file source service registered as `ctx.driveFiles`. */
export interface DriveFileCatalog {
  /**
   * List readable Drive files, newest first, across the user's spaces.
   * @param signal - cancels the catalog requests.
   * @returns selectable file rows.
   */
  list(signal: AbortSignal): Promise<readonly DriveFileSummary[]>
  /**
   * Download one Drive file into the browser File shape the composer accepts.
   * @param fileId - Drive node id.
   * @param signal - optional cancellation for the metadata and byte requests.
   * @returns the downloaded file.
   */
  download(fileId: string, signal?: AbortSignal): Promise<File>
}

/** Injected Drive capabilities behind the catalog. */
export interface DriveFileCatalogDeps {
  /** @returns the generated Drive app client bound to the active host. */
  client(): DriveFileCatalogClient
}

/** The part of the generated Drive client this catalog calls. */
export interface DriveFileCatalogClient {
  readonly drive: {
    readonly search: {
      list(
        params: { readonly q?: string; readonly spaceId?: string; readonly pageSize?: string; readonly cursor?: string },
        options?: { readonly signal?: AbortSignal },
      ): Promise<{
        readonly items: readonly DriveNode[]
        readonly pageInfo?: { readonly nextCursor?: string | null; readonly hasMore?: boolean }
      }>
    }
    readonly spaces: {
      list(
        params?: { readonly pageSize?: number; readonly cursor?: string },
        options?: { readonly signal?: AbortSignal },
      ): Promise<{ readonly items?: readonly DriveSpace[] }>
    }
    readonly nodes: {
      retrieve(nodeId: string, options?: { readonly signal?: AbortSignal }): Promise<DriveNode>
      readonly downloadUrls: {
        retrieve(
          nodeId: string,
          params?: { readonly requestedTtlSeconds?: number },
          options?: { readonly signal?: AbortSignal },
        ): Promise<{ readonly downloadUrl: string; readonly signedSourceUrl?: string }>
      }
    }
  }
}

const SEARCH_PAGE_SIZE = '200'
const SPACE_PAGE_SIZE = 100
/** Bound the picker preload: five pages still covers a large personal drive. */
const MAX_SEARCH_PAGES = 5

function requestOptions(signal: AbortSignal | undefined): { signal: AbortSignal } | undefined {
  return signal === undefined ? undefined : { signal }
}

function summaryOf(node: DriveNode, spaceNames: ReadonlyMap<string, string>): DriveFileSummary | undefined {
  if (node.nodeType !== 'file' || node.lifecycleStatus !== 'active') return undefined
  if (node.contentState !== undefined && node.contentState !== 'ready') return undefined
  const name = node.nodeName.trim()
  if (node.id.trim() === '' || name === '') return undefined
  const spaceName = spaceNames.get(node.spaceId)?.trim()
  return {
    id: node.id,
    name,
    spaceId: node.spaceId,
    ...(spaceName === undefined || spaceName === '' ? {} : { spaceName }),
    ...(node.contentType === undefined || node.contentType.trim() === ''
      ? {}
      : { contentType: node.contentType }),
    ...(node.contentLength === undefined ? {} : { contentLength: node.contentLength }),
    ...(node.spaceType === undefined ? {} : { spaceType: node.spaceType }),
    ...(node.fileExtension === undefined || node.fileExtension.trim() === ''
      ? {}
      : { fileExtension: node.fileExtension }),
    ...(node.updatedAt === undefined || node.updatedAt.trim() === ''
      ? {}
      : { updatedAt: node.updatedAt }),
  }
}

/**
 * Build the Drive file catalog over the generated app client.
 * @param deps - Drive client provider.
 * @returns the service registered as `ctx.driveFiles`.
 */
export function createDriveFileCatalog(deps: DriveFileCatalogDeps): DriveFileCatalog {
  return {
    async list(signal: AbortSignal): Promise<readonly DriveFileSummary[]> {
      signal.throwIfAborted()
      const client = deps.client()
      const spacesPromise: Promise<readonly DriveSpace[]> = client.drive.spaces
        .list({ pageSize: SPACE_PAGE_SIZE }, { signal })
        .then(result => result.items ?? [])
        .catch((error: unknown) => {
          if (signal.aborted) throw error
          return []
        })
      const nodes: DriveNode[] = []
      const seenCursors = new Set<string>()
      let cursor: string | undefined
      for (let page = 0; page < MAX_SEARCH_PAGES; page += 1) {
        const listing = await client.drive.search.list({
          q: '',
          pageSize: SEARCH_PAGE_SIZE,
          ...(cursor === undefined ? {} : { cursor }),
        }, { signal })
        signal.throwIfAborted()
        nodes.push(...listing.items)
        const next = listing.pageInfo?.nextCursor
        if (next === null || next === undefined || next === '' || next === cursor || seenCursors.has(next)) break
        if (listing.pageInfo?.hasMore === false) break
        seenCursors.add(next)
        cursor = next
      }
      const spaces = await spacesPromise
      signal.throwIfAborted()
      const spaceNames = new Map(spaces.map(space => [space.id, space.displayName]))
      const seen = new Set<string>()
      const rows: DriveFileSummary[] = []
      for (const node of nodes) {
        const row = summaryOf(node, spaceNames)
        if (row === undefined || seen.has(row.id)) continue
        seen.add(row.id)
        rows.push(row)
      }
      return rows
    },
    async download(fileId: string, signal?: AbortSignal): Promise<File> {
      signal?.throwIfAborted()
      const options = requestOptions(signal)
      const client = deps.client()
      const node = await client.drive.nodes.retrieve(fileId, options)
      signal?.throwIfAborted()
      const grant = await client.drive.nodes.downloadUrls.retrieve(fileId, undefined, options)
      signal?.throwIfAborted()
      const url = grant.signedSourceUrl || grant.downloadUrl
      if (url === '') throw new Error('Drive file has no signed download URL')
      const response = await fetch(url, { method: 'GET', ...(signal === undefined ? {} : { signal }) })
      if (!response.ok) throw new Error(`Drive file download failed with status ${response.status}`)
      const blob = await response.blob()
      const name = node.nodeName.trim() === '' ? 'drive-file' : node.nodeName
      const contentType = node.contentType?.trim() || blob.type || 'application/octet-stream'
      return new File([blob], name, { type: contentType })
    },
  }
}
