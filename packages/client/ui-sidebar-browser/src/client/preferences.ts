/** Device-local Browser preferences: the address bar's search engine. */
import { BROWSER_SEARCH_ENGINES, DEFAULT_SEARCH_ENGINE, searchEngineOf, type BrowserSearchEngine } from './browser/url.ts'

/**
 * The window's own `localStorage`, or undefined when the shell withholds it
 * (a sandboxed page without same-origin storage).
 * @returns the storage area, when readable.
 */
export function readLocalStorage(): Storage | undefined {
  try { return window.localStorage } catch { return undefined }
}

/** Storage key of the chosen search engine. */
export const SEARCH_ENGINE_STORAGE_KEY = 'dsh.sidebar-browser.search-engine.v1'

/**
 * Read the reader's chosen search engine.
 * @param storage - the window's `localStorage`, or undefined when withheld.
 * @returns the matching engine, or the product default.
 */
export function readSearchEnginePreference(storage: Storage | undefined): BrowserSearchEngine {
  if (storage === undefined) return DEFAULT_SEARCH_ENGINE
  try { return searchEngineOf(storage.getItem(SEARCH_ENGINE_STORAGE_KEY) ?? undefined) }
  catch { return DEFAULT_SEARCH_ENGINE }
}

/**
 * Persist the reader's search engine choice.
 * @param storage - the window's `localStorage`, or undefined when withheld.
 * @param engine - the chosen engine.
 * @returns the engine that is now in force (the default when the write failed).
 */
export function writeSearchEnginePreference(storage: Storage | undefined, engine: string): BrowserSearchEngine {
  const resolved = searchEngineOf(engine)
  try { storage?.setItem(SEARCH_ENGINE_STORAGE_KEY, resolved.id) } catch { /* withheld storage */ }
  return resolved
}

/** The engines the settings surface offers, in menu order. */
export { BROWSER_SEARCH_ENGINES }
