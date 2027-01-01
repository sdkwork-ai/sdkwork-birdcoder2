/**
 * Backend-aligned Knowledge Base space catalog helpers shared by the composer
 * catalog and the conversation bridge.
 *
 * The SDKWork Knowledge Base app API reports each space's `knowledgeMode`:
 * `rag` spaces answer `POST /knowledge/retrievals`, `okf_bundle` spaces answer
 * `POST /knowledge/okf/queries`, and `external` spaces delegate to a provider
 * engine this client cannot call directly. The gateway rejects a retrieval that
 * binds any non-RAG space with `rag_retrieval_mode_required`, so callers must
 * partition targets by mode before sending a request.
 */

/** How one knowledge space answers content queries. */
export type KnowledgeSpaceMode = 'rag' | 'okf_bundle' | 'external'

/** One knowledge space row as the app API reports it. */
export interface KnowledgeSpaceWire {
  readonly id?: string
  readonly name?: string
  readonly scope?: string | null
  readonly status?: string | null
  readonly knowledgeMode?: string | null
}

/** One page returned by `knowledge.spaces.list`. */
export interface KnowledgeSpacePage {
  readonly items?: readonly KnowledgeSpaceWire[]
  readonly pageInfo?: {
    readonly hasMore?: boolean
    readonly nextCursor?: string | null
  }
}

/** Structural face of the generated `knowledge.spaces` API. */
export interface KnowledgeSpacesApi {
  list?(
    params?: { readonly cursor?: string; readonly pageSize?: number },
    options?: { readonly signal?: AbortSignal },
  ): Promise<KnowledgeSpacePage>
  retrieve?(
    spaceId: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<KnowledgeSpaceWire>
}

/** Maximum space-list pages one catalog call follows. */
const MAX_SPACE_LIST_PAGES = 50

/** Maximum concurrent mode lookups for spaces missing from the list page. */
const MODE_LOOKUP_CONCURRENCY = 4

/**
 * Normalize the gateway's knowledge-mode label. The contract default for a
 * missing or unrecognized value is `okf_bundle`, the safe direction that never
 * sends a non-RAG space to the RAG-only retrieval endpoint.
 * @param value - raw `knowledgeMode` field from the app API.
 * @returns the normalized mode.
 */
export function normalizeKnowledgeSpaceMode(value: unknown): KnowledgeSpaceMode {
  if (value === 'rag' || value === 'external') return value
  return 'okf_bundle'
}

/**
 * Read every page of `knowledge.spaces.list`, deduplicated by id.
 * @param api - the generated spaces API face.
 * @param signal - cancels the paginated reads.
 * @returns the space rows in API order.
 */
export async function listAllKnowledgeSpaces(
  api: KnowledgeSpacesApi,
  signal?: AbortSignal,
): Promise<KnowledgeSpaceWire[]> {
  if (typeof api.list !== 'function') return []
  const items: KnowledgeSpaceWire[] = []
  const seenIds = new Set<string>()
  const seenCursors = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < MAX_SPACE_LIST_PAGES; page += 1) {
    signal?.throwIfAborted()
    // Call as a method so generated class APIs keep their `this` receiver.
    const listing = await api.list({
      pageSize: 200,
      ...(cursor === undefined ? {} : { cursor }),
    }, signal === undefined ? undefined : { signal })
    signal?.throwIfAborted()
    for (const item of listing.items ?? []) {
      const id = item.id?.trim() ?? ''
      if (id === '' || id === '0' || seenIds.has(id)) continue
      seenIds.add(id)
      items.push({ ...item, id })
    }
    const info = listing.pageInfo
    const next = info?.nextCursor
    if (info?.hasMore === false || next === null || next === undefined || next === '' || next === cursor || seenCursors.has(next)) {
      break
    }
    seenCursors.add(next)
    cursor = next
  }
  return items
}

/**
 * Run a bounded number of async lookups without an unbounded Promise.all.
 * @param entries - input values.
 * @param limit - maximum concurrent operations.
 * @param run - lookup for one entry.
 * @returns results in input order.
 */
export async function mapBounded<Entry, Result>(
  entries: readonly Entry[],
  limit: number,
  run: (entry: Entry) => Promise<Result>,
): Promise<Result[]> {
  const results = new Array<Result>(entries.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, entries.length) }, async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= entries.length) return
      results[index] = await run(entries[index] as Entry)
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * Resolve the knowledge mode of each requested space id.
 *
 * The list endpoint already carries `knowledgeMode` for every listed space, so
 * this reads the catalog once and only falls back to per-space retrieve for an
 * id the list did not expose. A failed mode read answers the contract default
 * (`okf_bundle`), mirroring the SDKWork app's safe-failure direction. Clients
 * without a spaces API predate knowledge modes and treated every space as RAG.
 * @param api - generated spaces API face, when the client exposes one.
 * @param spaceIds - requested space ids.
 * @param signal - cancels list and retrieve calls.
 * @returns mode per requested id.
 */
export async function resolveKnowledgeSpaceModes(
  api: KnowledgeSpacesApi | undefined,
  spaceIds: readonly string[],
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, KnowledgeSpaceMode>> {
  const unique = [...new Set(spaceIds.map(id => id.trim()).filter(id => id !== '' && id !== '0'))]
  const modes = new Map<string, KnowledgeSpaceMode>()
  if (unique.length === 0) return modes
  if (api === undefined) {
    for (const id of unique) modes.set(id, 'rag')
    return modes
  }
  const hasList = typeof api.list === 'function'
  const hasRetrieve = typeof api.retrieve === 'function'
  if (!hasList && !hasRetrieve) {
    for (const id of unique) modes.set(id, 'rag')
    return modes
  }
  if (hasList) {
    try {
      const listed = await listAllKnowledgeSpaces(api, signal)
      for (const item of listed) {
        const id = item.id?.trim() ?? ''
        if (id !== '' && unique.includes(id)) modes.set(id, normalizeKnowledgeSpaceMode(item.knowledgeMode))
      }
    } catch (error) {
      if (signal?.aborted === true) throw error
      // Fall through to per-space reads when the list call fails.
    }
  }
  const missing = unique.filter(id => !modes.has(id))
  if (missing.length === 0) return modes
  if (!hasRetrieve) {
    for (const id of missing) modes.set(id, 'okf_bundle')
    return modes
  }
  const retrieved = await mapBounded(missing, MODE_LOOKUP_CONCURRENCY, async (id) => {
    try {
      const space = await api.retrieve?.(id, signal === undefined ? undefined : { signal })
      return { id, mode: normalizeKnowledgeSpaceMode(space?.knowledgeMode) }
    } catch (error) {
      if (signal?.aborted === true) throw error
      return { id, mode: 'okf_bundle' as const }
    }
  })
  for (const entry of retrieved) modes.set(entry.id, entry.mode)
  return modes
}
