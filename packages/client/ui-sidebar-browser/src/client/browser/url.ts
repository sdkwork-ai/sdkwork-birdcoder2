/** Address parsing for the Sidebar browser's HTTP(S) allowlist. */

/** Maximum accepted address length; this bounds persisted navigation state. */
export const MAX_BROWSER_URL_LENGTH = 16 * 1024

/** A normalized Browser navigation target. */
export type BrowserTarget =
  | { readonly kind: 'https'; readonly url: string; readonly title: string }
  | { readonly kind: 'http'; readonly url: string; readonly title: string }

/** Why an address was refused before navigation. */
export type BrowserAddressFailure = 'empty' | 'invalid' | 'protocol' | 'credentials' | 'application-origin'

/** What the address bar resolved its input to. */
export type BrowserAddressResolution =
  | { readonly kind: 'url'; readonly target: BrowserTarget }
  | { readonly kind: 'search'; readonly url: string }

/** Result of parsing an address-bar value. */
export type BrowserAddressResult =
  | { readonly ok: true; readonly target: BrowserTarget }
  | { readonly ok: false; readonly reason: BrowserAddressFailure }

/** The search engine the address bar uses for non-address input. */
export interface BrowserSearchEngine {
  /** Stable identity of the choice the user made. */
  readonly id: string
  /** The query template; `%s` is replaced with the encoded query. */
  readonly template: string
}

/** DuckDuckGo: the default that sends no profile to a provider by itself. */
export const DEFAULT_SEARCH_ENGINE: BrowserSearchEngine = {
  id: 'duckduckgo',
  template: 'https://duckduckgo.com/?q=%s',
}

/**
 * The search engines the address bar offers. A user preference names one of
 * these ids; an unknown id falls back to {@link DEFAULT_SEARCH_ENGINE}.
 */
export const BROWSER_SEARCH_ENGINES: readonly BrowserSearchEngine[] = [
  DEFAULT_SEARCH_ENGINE,
  { id: 'google', template: 'https://www.google.com/search?q=%s' },
  { id: 'bing', template: 'https://www.bing.com/search?q=%s' },
  { id: 'baidu', template: 'https://www.baidu.com/s?wd=%s' },
]

/**
 * Resolve a search-engine id to its template.
 * @param id - a persisted preference value.
 * @returns the matching engine, or the default when the id is unknown.
 */
export function searchEngineOf(id: string | undefined): BrowserSearchEngine {
  return BROWSER_SEARCH_ENGINES.find(engine => engine.id === id) ?? DEFAULT_SEARCH_ENGINE
}

/** A single token that only reads as an address: `example.com`, `example.com:8080/path`, IPs. */
const LOOKS_LIKE_HOST = /^(?:[^\s/?#@]+\.[^\s/?#@]+|\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?)(?:[/?#]|$)/u
/** `localhost` with an optional port, and a lone IPv6 bracket form. */
const LOOKS_LIKE_LOOPBACK = /^localhost(?::\d{1,5})?(?:[/?#]|$)/iu
const LOOKS_LIKE_IPV6 = /^\[[0-9a-f:]+\](?::\d{1,5})?(?:[/?#]|$)/iu

/**
 * Whether an input names a host rather than words to search for. Chrome's rule
 * is the model: a single token with a dot (or an IP, or `localhost`) is an
 * address, while anything with a space is a query.
 */
function looksLikeAddress(input: string): boolean {
  if (/\s/u.test(input)) return false
  return LOOKS_LIKE_HOST.test(input) || LOOKS_LIKE_LOOPBACK.test(input) || LOOKS_LIKE_IPV6.test(input)
}

/**
 * Parse one address-bar value into the fixed protocol allowlist.
 * @param input - user or typed-open input.
 * @param applicationOrigin - current DSH document origin, blocked for HTTPS.
 * @returns a canonical target or the refusal reason.
 */
export function parseBrowserAddress(input: string, applicationOrigin?: string): BrowserAddressResult {
  const trimmed = input.trim()
  if (trimmed === '') return { ok: false, reason: 'empty' }
  if (trimmed.length > MAX_BROWSER_URL_LENGTH) return { ok: false, reason: 'invalid' }
  const explicitScheme = /^[A-Za-z][A-Za-z\d+.-]*:(?!\d+(?:[/?#]|$))/u.test(trimmed)
  if (!explicitScheme && !looksLikeAddress(trimmed)) return { ok: false, reason: 'invalid' }
  const candidate = explicitScheme ? trimmed : `https://${trimmed}`
  let url: URL
  try { url = new URL(candidate) } catch { return { ok: false, reason: 'invalid' } }
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'credentials' }
  if (url.protocol === 'https:' || url.protocol === 'http:') {
    if (applicationOrigin !== undefined && applicationOrigin !== 'null') {
      try {
        if (url.origin === new URL(applicationOrigin).origin) return { ok: false, reason: 'application-origin' }
      } catch (_invalidApplicationOrigin) {
        // An unavailable application origin cannot grant access to a target.
      }
    }
    return { ok: true, target: { kind: url.protocol === 'https:' ? 'https' : 'http', url: url.href, title: url.hostname } }
  }
  return { ok: false, reason: 'protocol' }
}

/**
 * Resolve address-bar input the way a real browser does: an address when the
 * value names one, otherwise a web search.
 * @param input - what the user typed.
 * @param engines - search engine id preference and the query template.
 * @param applicationOrigin - current DSH document origin, blocked for HTTP(S).
 * @returns the navigation the input stands for, or why it could not resolve.
 */
export function resolveBrowserAddress(
  input: string,
  engine: BrowserSearchEngine,
  applicationOrigin?: string,
): BrowserAddressResolution | { readonly kind: 'failure'; readonly reason: BrowserAddressFailure } {
  const parsed = parseBrowserAddress(input, applicationOrigin)
  if (parsed.ok) return { kind: 'url', target: parsed.target }
  if (parsed.reason !== 'invalid' && parsed.reason !== 'empty') return { kind: 'failure', reason: parsed.reason }
  const query = input.trim()
  if (query === '') return { kind: 'failure', reason: 'empty' }
  const url = engine.template.replace('%s', encodeURIComponent(query))
  return { kind: 'search', url }
}
