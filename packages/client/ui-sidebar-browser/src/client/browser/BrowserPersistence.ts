/** Existing browser-local navigation records, independent from live frame state. */
import type { BrowserAddressFailure, BrowserTarget } from './url.ts'

/** One retained address. */
export type BrowserHistoryEntry = BrowserTarget

/** Observability recorded for a controlled navigation. */
export type BrowserNavigationStatus =
  | { readonly status: 'empty' }
  | { readonly status: 'loading'; readonly revision: number }
  | { readonly status: 'known'; readonly revision: number }
  | { readonly status: 'unknown'; readonly revision: number }

/** Address refusal carried by existing browser-local records. */
export type BrowserFailure = { readonly kind: 'address'; readonly reason: BrowserAddressFailure }

/** Serializable record; providers retain the history they can restore. */
export interface BrowserTabState {
  readonly entries: readonly BrowserHistoryEntry[]
  readonly index: number
  readonly request: { readonly revision: number; readonly target: BrowserTarget } | undefined
  readonly navigation: BrowserNavigationStatus
  readonly failure: BrowserFailure | undefined
  /** Last page zoom in percent; absent means the browser default (100). */
  readonly zoomPercent?: number
  /** Address-bar query history, most recent first. */
  readonly suggestions?: readonly string[]
}

/** Upper bound on one tab's address-bar suggestion history. */
export const MAX_ADDRESS_SUGGESTIONS = 20

/**
 * Remember one typed address-bar value.
 * @param list - the current suggestion list.
 * @param input - what the user submitted.
 * @returns the new list, most recent first, deduplicated and bounded.
 */
export function rememberSuggestion(list: readonly string[] | undefined, input: string): string[] {
  const value = input.trim().slice(0, 2048)
  if (value === '') return [...(list ?? [])]
  return [value, ...(list ?? []).filter(entry => entry !== value)].slice(0, MAX_ADDRESS_SUGGESTIONS)
}

/**
 * Read the selected address from a saved navigation record.
 * @param state - saved navigation.
 * @returns its last selected address, if any.
 */
export function currentBrowserTarget(state: BrowserTabState | undefined): BrowserTarget | undefined {
  return state === undefined || state.index < 0 ? undefined : state.entries[state.index]
}

/**
 * Checkpoint an observed address without serializing native history.
 * @param target - current address.
 * @param revision - navigation generation.
 * @returns an address-only checkpoint.
 */
export function browserAddressCheckpoint(target: BrowserTarget, revision: number): BrowserTabState {
  return { entries: [target], index: 0, request: { target, revision },
    navigation: { status: 'known', revision }, failure: undefined }
}
