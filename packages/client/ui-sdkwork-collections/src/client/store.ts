/**
 * Collections view store.
 *
 * Holds the surfaces' shared viewing state (active kind, query, loaded items,
 * the open item, and the composer-entry preference) and is the only mutation
 * API those surfaces call. Remote items are fetched through the injected
 * {@link CollectionsPort}; the store never builds a request itself.
 *
 * Module-level handles are forbidden by the client rules, so the store is a
 * factory: `apply` creates exactly one handle per plugin fiber.
 */
import type {
  CollectionKind,
  CollectionItemView,
  CollectionTagCountView,
  CollectionsPort,
} from './collectionsPort.ts'
import { normalizeTagToken, normalizeTagTokens } from './tagModel.ts'

/** Active category facet in the left column. */
export type CollectionFacet = 'all' | 'recent' | CollectionKind

/** The store's read snapshot. */
export interface CollectionsSnapshot {
  /** Items currently loaded, newest capture first. */
  items: readonly CollectionItemView[]
  /** Active category facet. */
  facet: CollectionFacet
  /** Free-text query. */
  query: string
  /** Active tag filter; listed items must carry every selected tag. */
  selectedTags: readonly string[]
  /** The caller's tags with usage counts, for filtering and picking. */
  availableTags: readonly CollectionTagCountView[]
  /** Whether a first page is in flight. */
  loading: boolean
  /** Whether a further page is being appended. */
  loadingMore: boolean
  /** Whether a further page exists. */
  hasMore: boolean
  /** One-based page already loaded. */
  page: number
  /** Load failure text, when the last load failed. */
  error: string | undefined
  /**
   * Append failure text, kept apart from `error` so a failed next page keeps
   * the rows already on screen and offers a retry in the list footer.
   */
  loadMoreError: string | undefined
  /** Currently open item id. */
  openId: string | undefined
  /** Ids saved during this session, so the message action can paint saved state. */
  savedIds: ReadonlySet<string>
  /** Whether the composer add-menu entry is enabled; off by default. */
  showInComposer: boolean
  /**
   * Transient feedback shown by the surface, cleared when the next action
   * settles. It exists so a save failure has somewhere to land that is not the
   * control's own tooltip.
   */
  notice: CollectionsNotice | undefined
}

/** A transient surface notice; seq restarts the banner on every show. */
export interface CollectionsNotice {
  /** Whether the notice reports a failure or a success. */
  kind: 'error' | 'success'
  /** Resolved banner copy. */
  text: string
  /** Monotonic display identity. */
  seq: number
}

/** Declared actions — the complete mutation API. */
export interface CollectionsActions {
  /** Switch the category facet and reload. */
  setFacet(facet: CollectionFacet): Promise<void>
  /** Replace the query and reload. */
  setQuery(query: string): Promise<void>
  /** Replace the active tag filter and reload. */
  setSelectedTags(tags: readonly string[]): Promise<void>
  /** Add one tag to the filter, or remove it when already selected. */
  toggleTag(tag: string): Promise<void>
  /** Drop every active tag filter and reload. */
  clearTags(): Promise<void>
  /** Load the first page for the current facet and query. */
  reload(): Promise<void>
  /** Append the next page. */
  loadMore(): Promise<void>
  /** Open one item in the detail pane. */
  open(itemId: string | undefined): void
  /**
   * Save inline edits to one loaded item's title and body.
   *
   * The patch is sent with the item's loaded version, so a concurrent change
   * on another device fails instead of being overwritten.
   * @param itemId - item being edited.
   * @param patch - replacement title and body.
   * @returns the stored item after the update.
   */
  updateItem(itemId: string, patch: UpdateItemPatch): Promise<CollectionItemView>
  /**
   * Duplicate one loaded item as a new capture and open the copy.
   *
   * The copy carries the item's kind, title, payload and tags, but none of
   * its source ids: the service answers a repeated `sourceMessageId` with
   * the item already stored, so forwarding them would hand back the
   * original instead of a new row.
   * @param itemId - item being duplicated.
   * @returns the stored copy.
   */
  duplicateItem(itemId: string): Promise<CollectionItemView>
  /** Remove one item and drop it from the list. */
  remove(itemId: string): Promise<void>
  /** Capture a message as a prompt collection; returns the stored item. */
  saveMessage(input: SaveMessageInput): Promise<CollectionItemView>
  /**
   * Capture an item of any supported kind from the collections page.
   *
   * The message action can only produce prompts; this entry is what makes
   * links, files, images, videos and documents collectible.
   * @param input - the capture payload for the chosen kind.
   * @returns the stored item.
   */
  createItem(input: CreateItemInput): Promise<CollectionItemView>
  /** Report whether one source message is already collected. */
  isMessageSaved(sourceMessageId: string): Promise<boolean>
  /** Enable or disable the composer add-menu entry. */
  setShowInComposer(enabled: boolean): void
  /** Show a transient notice; a fresh `seq` restarts its display. */
  notify(notice: { kind: 'error' | 'success'; text: string }): void
  /** Clear the current notice. */
  dismissNotice(): void
}

/** Payload for capturing an item from the collections page. */
export interface CreateItemInput {
  /** Item kind. */
  kind: CollectionKind
  /** Display title; blank derives one from the payload. */
  title?: string
  /** Captured text, for prompt and document kinds. */
  textContent?: string
  /** Target URL, for link kinds. */
  url?: string
  /** Drive node reference, for binary kinds. */
  driveNodeId?: string
  /** Drive space owning that node. */
  driveSpaceId?: string
  /** MIME type when known. */
  mimeType?: string
  /** Payload size in bytes when known. */
  sizeBytes?: number
  /** User-assigned grouping tags. */
  tags?: string[]
}

/** Editable fields of a collection item. */
export interface UpdateItemPatch {
  /** Replacement title; an empty title reads as untitled. */
  title: string
  /** Replacement body text; omitted for kinds that store no text. */
  textContent?: string
  /** Replacement tag set; an empty list clears every tag. */
  tags?: string[]
}

/** Payload for capturing a conversation message. */
export interface SaveMessageInput {
  /** Message text captured verbatim. */
  text: string
  /** Message id; makes a repeat capture idempotent. */
  sourceMessageId: string
  /** Conversation the message belongs to. */
  sourceConversationId?: string
  /** Optional title; blank derives one from the text. */
  title?: string
}

/** Store handle consumed by the surfaces. */
export interface CollectionsStore {
  /** @returns the current snapshot; the reference is stable between changes. */
  getSnapshot(): CollectionsSnapshot
  /** Subscribe to snapshot changes. @returns the disposer. */
  subscribe(listener: () => void): () => void
  /** The complete mutation API. */
  readonly actions: CollectionsActions
}

/** Page size the list requests. */
const PAGE_SIZE = 20

/** Preference key for the composer entry, persisted across restarts. */
const COMPOSER_PREF_KEY = 'dsh.ui-sdkwork-collections.composer-entry'

/**
 * Read the persisted composer-entry preference.
 *
 * The entry is **hidden by default**: only an explicit stored `true` shows it,
 * so a fresh profile and a corrupt value both stay hidden.
 * @returns whether the composer entry is enabled.
 */
function readComposerPreference(): boolean {
  try {
    return globalThis.localStorage.getItem(COMPOSER_PREF_KEY) === 'true'
  } catch {
    // Storage can be unavailable in a locked-down profile; the safe answer is
    // the default, which is hidden.
    return false
  }
}

/**
 * Persist the composer-entry preference.
 * @param enabled - whether the entry is enabled.
 */
function writeComposerPreference(enabled: boolean): void {
  try {
    globalThis.localStorage.setItem(COMPOSER_PREF_KEY, enabled ? 'true' : 'false')
  } catch {
    // A failed write leaves the in-memory value authoritative for this session.
  }
}

/**
 * Build a Collections store over one port.
 * @param options - injected remote capability.
 * @returns the store handle.
 */
export function createCollectionsStore(options: { port: CollectionsPort }): CollectionsStore {
  const { port } = options
  let snapshot: CollectionsSnapshot = {
    items: [],
    facet: 'all',
    query: '',
    selectedTags: [],
    availableTags: [],
    loading: false,
    loadingMore: false,
    hasMore: false,
    page: 0,
    error: undefined,
    loadMoreError: undefined,
    openId: undefined,
    savedIds: new Set(),
    showInComposer: readComposerPreference(),
    notice: undefined,
  }
  const listeners = new Set<() => void>()
  /** Monotonic identity so a repeated notice restarts its banner. */
  let noticeSeq = 0
  /** Last-issued list generation; older responses are discarded. */
  let listGeneration = 0
  /** Last-issued tag-count generation; older counts are discarded. */
  let tagsGeneration = 0

  /**
   * Publish a partial snapshot change.
   * @param patch - fields to replace.
   */
  const publish = (patch: Partial<CollectionsSnapshot>): void => {
    snapshot = { ...snapshot, ...patch }
    for (const listener of [...listeners]) listener()
  }

  /**
   * Read the kind filter the active facet implies.
   * @param facet - active facet.
   * @returns the kind to send, or `undefined` for every kind.
   */
  const kindOf = (facet: CollectionFacet): CollectionKind | undefined =>
    facet === 'all' || facet === 'recent' ? undefined : facet

  /**
   * Turn a thrown value into display text.
   * @param error - thrown value.
   * @returns a message safe to show.
   */
  const errorText = (error: unknown): string =>
    error instanceof Error && error.message !== '' ? error.message : 'collections request failed'

  /**
   * Whether a freshly captured item belongs in the currently filtered list.
   * @param item - item just stored.
   * @returns `true` when the facet kind and every selected tag match.
   */
  const matchesFilter = (item: CollectionItemView): boolean => {
    const kind = kindOf(snapshot.facet)
    if (kind !== undefined && kind !== item.kind) return false
    if (!snapshot.selectedTags.every(tag => item.tags.includes(tag))) return false
    const needle = snapshot.query.trim().toLowerCase()
    if (needle === '') return true
    return item.title.toLowerCase().includes(needle)
      || (item.textContent?.toLowerCase().includes(needle) ?? false)
  }

  /**
   * Refresh the caller's tag counts. A failure keeps the previous counts:
   * tag affordances degrade to the last known set instead of failing the
   * whole page, whose own listing already reports load failures.
   */
  const refreshTags = async (): Promise<void> => {
    const generation = ++tagsGeneration
    try {
      const availableTags = await port.listTags()
      if (generation !== tagsGeneration) return
      publish({ availableTags })
    } catch {
      // Counts stay at their last known value; the next reload retries.
    }
  }

  /**
   * Load the first page for the current facet, query and selected tags.
   * @param signal - optional cancellation signal.
   */
  const loadFirstPage = async (signal?: AbortSignal): Promise<void> => {
    const generation = ++listGeneration
    // A new filter makes the previous page cursor meaningless, so the footer
    // disappears and any earlier append failure is cleared before the read.
    publish({
      loading: true,
      loadingMore: false,
      error: undefined,
      loadMoreError: undefined,
      hasMore: false,
    })
    try {
      const page = await port.list(
        {
          ...(kindOf(snapshot.facet) === undefined ? {} : { kind: kindOf(snapshot.facet) }),
          ...(snapshot.selectedTags.length === 0 ? {} : { tags: [...snapshot.selectedTags] }),
          ...(snapshot.query === '' ? {} : { q: snapshot.query }),
          page: 1,
          pageSize: PAGE_SIZE,
        },
        signal,
      )
      if (generation !== listGeneration) return
      publish({
        items: page.items,
        page: 1,
        hasMore: page.hasMore,
        loading: false,
        error: undefined,
        loadMoreError: undefined,
      })
    } catch (error) {
      if (generation !== listGeneration) return
      publish({ loading: false, error: errorText(error) })
    }
  }

  const actions: CollectionsActions = {
    async setFacet(facet) {
      if (snapshot.facet === facet) return
      publish({ facet, openId: undefined })
      await loadFirstPage()
    },

    async setQuery(query) {
      if (snapshot.query === query) return
      publish({ query })
      await loadFirstPage()
    },

    async setSelectedTags(tags) {
      const next = normalizeTagTokens(tags)
      const unchanged =
        next.length === snapshot.selectedTags.length
        && next.every(tag => snapshot.selectedTags.includes(tag))
      if (unchanged) return
      publish({ selectedTags: next, openId: undefined })
      await loadFirstPage()
    },

    async toggleTag(tag) {
      const token = normalizeTagToken(tag)
      if (token === '') return
      const selectedTags = snapshot.selectedTags.includes(token)
        ? snapshot.selectedTags.filter(selected => selected !== token)
        : [...snapshot.selectedTags, token]
      publish({ selectedTags, openId: undefined })
      await loadFirstPage()
    },

    async clearTags() {
      if (snapshot.selectedTags.length === 0) return
      publish({ selectedTags: [], openId: undefined })
      await loadFirstPage()
    },

    async reload() {
      await Promise.all([loadFirstPage(), refreshTags()])
    },

    async loadMore() {
      if (snapshot.loading || snapshot.loadingMore || !snapshot.hasMore) return
      const generation = listGeneration
      const nextPage = snapshot.page + 1
      publish({ loadingMore: true, loadMoreError: undefined })
      try {
        const page = await port.list({
          ...(kindOf(snapshot.facet) === undefined ? {} : { kind: kindOf(snapshot.facet) }),
          ...(snapshot.selectedTags.length === 0 ? {} : { tags: [...snapshot.selectedTags] }),
          ...(snapshot.query === '' ? {} : { q: snapshot.query }),
          page: nextPage,
          pageSize: PAGE_SIZE,
        })
        if (generation !== listGeneration) return
        // Offset paging can repeat rows when items are created or removed while
        // the reader scrolls. Append only ids not already loaded, and stop when
        // a page brings nothing new so the sentinel cannot request it forever.
        const known = new Set(snapshot.items.map(item => item.id))
        const fresh = page.items.filter(item => !known.has(item.id))
        publish({
          items: fresh.length === 0 ? snapshot.items : [...snapshot.items, ...fresh],
          page: nextPage,
          hasMore: page.hasMore && fresh.length > 0,
          loadingMore: false,
          loadMoreError: undefined,
        })
      } catch (error) {
        if (generation !== listGeneration) return
        publish({ loadingMore: false, loadMoreError: errorText(error) })
      }
    },

    open(itemId) {
      publish({ openId: itemId })
    },

    async updateItem(itemId, patch) {
      const current = snapshot.items.find(item => item.id === itemId)
      if (current === undefined) {
        throw new Error('collections: the item is no longer loaded')
      }
      const updated = await port.update(itemId, {
        title: patch.title,
        ...(patch.textContent === undefined ? {} : { textContent: patch.textContent }),
        ...(patch.tags === undefined ? {} : { tags: normalizeTagTokens(patch.tags) }),
        expectedVersion: current.version,
      })
      const visible = matchesFilter(updated)
      publish({
        items: visible
          ? snapshot.items.map(item => (item.id === itemId ? updated : item))
          : snapshot.items.filter(item => item.id !== itemId),
        ...(visible || snapshot.openId !== itemId ? {} : { openId: undefined }),
      })
      await refreshTags()
      return updated
    },

    async duplicateItem(itemId) {
      const current = snapshot.items.find(item => item.id === itemId)
      if (current === undefined) {
        throw new Error('collections: the item is no longer loaded')
      }
      const copy = await port.create({
        kind: current.kind,
        source: 'manual',
        title: current.title,
        ...(current.textContent === undefined ? {} : { textContent: current.textContent }),
        ...(current.url === undefined ? {} : { url: current.url }),
        ...(current.driveNodeId === undefined ? {} : { driveNodeId: current.driveNodeId }),
        ...(current.driveSpaceId === undefined ? {} : { driveSpaceId: current.driveSpaceId }),
        ...(current.mimeType === undefined ? {} : { mimeType: current.mimeType }),
        ...(current.sizeBytes === undefined ? {} : { sizeBytes: current.sizeBytes }),
        ...(current.tags.length === 0 ? {} : { tags: [...current.tags] }),
      })
      const visible = matchesFilter(copy)
      const known = snapshot.items.some(existing => existing.id === copy.id)
      const items = !visible
        ? snapshot.items
        : known
          ? snapshot.items.map(existing => (existing.id === copy.id ? copy : existing))
          : [copy, ...snapshot.items]
      publish({ items, ...(visible ? { openId: copy.id } : {}) })
      await refreshTags()
      return copy
    },

    async remove(itemId) {
      await port.remove(itemId)
      const items = snapshot.items.filter(item => item.id !== itemId)
      const savedIds = new Set(snapshot.savedIds)
      savedIds.delete(itemId)
      publish({
        items,
        savedIds,
        openId: snapshot.openId === itemId ? undefined : snapshot.openId,
      })
      await refreshTags()
    },

    async saveMessage(input) {
      const item = await port.create({
        kind: 'prompt',
        source: 'conversation',
        textContent: input.text,
        sourceMessageId: input.sourceMessageId,
        ...(input.sourceConversationId === undefined
          ? {}
          : { sourceConversationId: input.sourceConversationId }),
        ...(input.title === undefined ? {} : { title: input.title }),
      })
      const savedIds = new Set(snapshot.savedIds)
      savedIds.add(item.id)
      // A capture made while the list shows the matching facet appears at once.
      // Re-saving the same message returns the item already on screen, so the
      // row is replaced in place rather than prepended a second time.
      const known = snapshot.items.some(existing => existing.id === item.id)
      const items = !matchesFilter(item)
        ? snapshot.items
        : known
          ? snapshot.items.map(existing => (existing.id === item.id ? item : existing))
          : [item, ...snapshot.items]
      publish({ savedIds, items })
      return item
    },

    async createItem(input) {
      const item = await port.create({
        kind: input.kind,
        source: 'manual',
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.textContent === undefined ? {} : { textContent: input.textContent }),
        ...(input.url === undefined ? {} : { url: input.url }),
        ...(input.driveNodeId === undefined ? {} : { driveNodeId: input.driveNodeId }),
        ...(input.driveSpaceId === undefined ? {} : { driveSpaceId: input.driveSpaceId }),
        ...(input.mimeType === undefined ? {} : { mimeType: input.mimeType }),
        ...(input.sizeBytes === undefined ? {} : { sizeBytes: input.sizeBytes }),
        ...(input.tags === undefined ? {} : { tags: normalizeTagTokens(input.tags) }),
      })
      const known = snapshot.items.some(existing => existing.id === item.id)
      const visible = matchesFilter(item)
      const items = !visible
        ? snapshot.items
        : known
          ? snapshot.items.map(existing => (existing.id === item.id ? item : existing))
          : [item, ...snapshot.items]
      publish({ items, ...(visible ? { openId: item.id } : {}) })
      await refreshTags()
      return item
    },

    async isMessageSaved(sourceMessageId) {
      const page = await port.list({ page: 1, pageSize: 200 }, undefined)
      const match = page.items.find(item => item.sourceMessageId === sourceMessageId)
      if (match === undefined) return false
      const savedIds = new Set(snapshot.savedIds)
      savedIds.add(match.id)
      publish({ savedIds })
      return true
    },

    setShowInComposer(enabled) {
      writeComposerPreference(enabled)
      publish({ showInComposer: enabled })
    },

    notify(notice) {
      noticeSeq += 1
      publish({ notice: { ...notice, seq: noticeSeq } })
    },

    dismissNotice() {
      if (snapshot.notice === undefined) return
      publish({ notice: undefined })
    },
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    actions,
  }
}
