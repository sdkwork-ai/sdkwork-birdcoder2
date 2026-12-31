/**
 * Per-conversation knowledge scope selected from the composer's 知识库 picker.
 *
 * A selection is either the all-knowledge scope the user can access or an
 * ordered set of knowledge spaces. The browser keeps it per Session because the
 * session's browser half is the only place that holds the signed-in SDKWork
 * credentials the retrieval call needs. The choice is a UI preference, so it is
 * persisted with a versioned browser-local key and survives a reload.
 *
 * The store owns every mutation and publishes one immutable snapshot, so the
 * composer chip and the picker read the same state without importing each
 * other.
 */

/** One knowledge space the user attached to a conversation. */
export interface KnowledgeRagSpace {
  /** Knowledge space id the retrieval API addresses. */
  readonly id: string
  /** Display name the picker showed when the space was selected. */
  readonly name: string
}

/** The retrieval targets a conversation carries. */
export type KnowledgeRagSelection =
  | { readonly mode: 'all' }
  | { readonly mode: 'spaces'; readonly spaces: readonly KnowledgeRagSpace[] }

/** Subject shape the composer chip subscribes to. */
export interface KnowledgeRagSelectionSnapshot {
  /** Selection by Session id; an absent entry means no knowledge scope is attached. */
  readonly bySession: Readonly<Record<string, KnowledgeRagSelection>>
}

/** Minimal browser storage face; tests inject a fake. */
export interface KnowledgeRagStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Selection owner exposed on the Knowledge Base catalog. */
export interface KnowledgeRagSelectionStore {
  /** Stable snapshot of every conversation's selection. */
  getSnapshot(): KnowledgeRagSelectionSnapshot
  /** Observe selection mutations; returns the disposer. */
  subscribe(listener: () => void): () => void
  /** @param sessionId - conversation id, or an absent id for no selection. */
  get(sessionId: string | undefined): KnowledgeRagSelection | undefined
  /** Select all accessible knowledge, or clear it when already selected. */
  toggleAll(sessionId: string): void
  /** Add or remove one knowledge space from the conversation's scope. */
  toggleSpace(sessionId: string, space: KnowledgeRagSpace): void
  /** Clear one conversation's scope, or every scope when no id is given. */
  clear(sessionId?: string): void
}

/** Browser-local key holding the versioned selection document. */
export const KNOWLEDGE_RAG_SELECTION_STORAGE_KEY = 'dsh.knowledgeRagSelection.v1'

/** Keep only the most recently touched conversations in browser storage. */
const MAX_STORED_SESSIONS = 100

/** Build the store's empty snapshot. */
function emptySnapshot(): KnowledgeRagSelectionSnapshot {
  return { bySession: Object.freeze({}) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Keep only addressable spaces, deduplicated by id, in selection order. */
function normalizeSpaces(value: unknown): KnowledgeRagSpace[] {
  if (!Array.isArray(value)) return []
  const spaces: KnowledgeRagSpace[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (id === '' || id === '0' || seen.has(id)) continue
    const name = typeof entry.name === 'string' ? entry.name.trim() : ''
    seen.add(id)
    spaces.push({ id, name: name === '' ? id : name })
  }
  return spaces
}

/** Read one persisted selection, dropping a shape this version cannot use. */
function normalizeSelection(value: unknown): KnowledgeRagSelection | undefined {
  if (!isRecord(value)) return undefined
  if (value.mode === 'all') return { mode: 'all' }
  if (value.mode !== 'spaces') return undefined
  const spaces = normalizeSpaces(value.spaces)
  return spaces.length === 0 ? undefined : { mode: 'spaces', spaces }
}

/** Read one persisted snapshot; a corrupt or older document yields no selections. */
function normalizeSnapshot(value: unknown): KnowledgeRagSelectionSnapshot {
  if (!isRecord(value) || !isRecord(value.bySession)) return emptySnapshot()
  const bySession: Record<string, KnowledgeRagSelection> = {}
  for (const [sessionId, entry] of Object.entries(value.bySession)) {
    if (sessionId === '') continue
    const selection = normalizeSelection(entry)
    if (selection !== undefined) bySession[sessionId] = selection
  }
  return { bySession }
}

/** The browser's localStorage, when this environment has a usable one. */
function defaultStorage(): KnowledgeRagStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Keep the newest stored conversations only. */
function prune(bySession: Readonly<Record<string, KnowledgeRagSelection>>): Readonly<Record<string, KnowledgeRagSelection>> {
  const entries = Object.entries(bySession)
  return entries.length <= MAX_STORED_SESSIONS
    ? bySession
    : Object.fromEntries(entries.slice(-MAX_STORED_SESSIONS))
}

/**
 * Build one per-Session selection store over an injectable storage face.
 * @param options - storage override and storage key override for tests.
 * @returns the selection owner.
 */
export function createKnowledgeRagSelectionStore(options: {
  storage?: KnowledgeRagStorage | null
  storageKey?: string
} = {}): KnowledgeRagSelectionStore {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const storageKey = options.storageKey ?? KNOWLEDGE_RAG_SELECTION_STORAGE_KEY
  const listeners = new Set<() => void>()
  let snapshot: KnowledgeRagSelectionSnapshot = emptySnapshot()

  if (storage !== null) {
    try {
      const raw = storage.getItem(storageKey)
      if (raw !== null) snapshot = normalizeSnapshot(JSON.parse(raw) as unknown)
    } catch {
      snapshot = emptySnapshot()
    }
  }

  function persist(): void {
    if (storage === null) return
    try {
      storage.setItem(storageKey, JSON.stringify(snapshot))
    } catch {
      // A full or disabled storage keeps the in-memory selection; the
      // conversation still works, only a reload loses the scope.
    }
  }

  function commit(bySession: Readonly<Record<string, KnowledgeRagSelection>>): void {
    snapshot = { bySession: Object.freeze({ ...prune(bySession) }) }
    persist()
    for (const listener of listeners) listener()
  }

  function assign(sessionId: string, selection: KnowledgeRagSelection | undefined): void {
    if (sessionId === '') return
    const bySession: Record<string, KnowledgeRagSelection> = { ...snapshot.bySession }
    // Re-insert the touched Session so insertion order is least-recently-used
    // order and pruning keeps what the user actually worked on most recently.
    Reflect.deleteProperty(bySession, sessionId)
    if (selection !== undefined) bySession[sessionId] = selection
    commit(bySession)
  }

  function getSelection(sessionId: string | undefined): KnowledgeRagSelection | undefined {
    if (sessionId === undefined || sessionId === '') return undefined
    return Object.hasOwn(snapshot.bySession, sessionId) ? snapshot.bySession[sessionId] : undefined
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    get: getSelection,
    toggleAll(sessionId) {
      const current = getSelection(sessionId)
      assign(sessionId, current?.mode === 'all' ? undefined : { mode: 'all' })
    },
    toggleSpace(sessionId, space) {
      const id = space.id.trim()
      if (id === '' || id === '0') return
      const name = space.name.trim() === '' ? id : space.name.trim()
      const current = getSelection(sessionId)
      if (current?.mode === 'all') {
        assign(sessionId, { mode: 'spaces', spaces: [{ id, name }] })
        return
      }
      const spaces = [...(current?.spaces ?? [])]
      const existing = spaces.findIndex(candidate => candidate.id === id)
      if (existing >= 0) spaces.splice(existing, 1)
      else spaces.push({ id, name })
      assign(sessionId, spaces.length === 0 ? undefined : { mode: 'spaces', spaces })
    },
    clear(sessionId) {
      if (sessionId === undefined) {
        commit({})
        return
      }
      assign(sessionId, undefined)
    },
  }
}
