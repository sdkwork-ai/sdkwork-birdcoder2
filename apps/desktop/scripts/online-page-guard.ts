/**
 * Prove the page an online-debug lane serves was built for the production tier.
 *
 * `desktop:prod` forces the production SDKWork identity and gateway on the
 * Electron child, but the renderer's endpoints come from the built page: the
 * Web build bakes `window.__DSH_SDKWORK_ENV__` and the browser never re-reads
 * the launch environment. A stale development build, or a build whose mode
 * selected the development tier, therefore serves a page that calls the
 * development gateway while the Host talks to production — the exact confusion
 * a "local debugging against the online environment" lane must not have.
 *
 * This module reads that baked global and refuses a page that is not the
 * production tier or not the production gateway, naming both values so the
 * operator rebuilds instead of silently debugging against `api-dev`.
 * @module apps/desktop/scripts/online-page-guard
 */

/** Browser global the Web build injects its SDKWork deployment into. */
export const BAKED_SDKWORK_ENV_GLOBAL = '__DSH_SDKWORK_ENV__'

/** Tier the online debug lane must serve. */
export const ONLINE_PAGE_ENVIRONMENT = 'production'

/** Facts read from one built page. */
export interface BakedSdkworkPage {
  /** Tier the page bakes (`environment`). */
  readonly environment: string | undefined
  /** Gateway origin the baked tier calls, when the page carries one. */
  readonly apiBaseUrl: string | undefined
}

/** Arguments of {@link assertOnlinePageBakesProduction}. */
export interface OnlinePageGuardOptions {
  /** Contents of the built `index.html`. */
  readonly html: string
  /** Gateway origin the lane resolved for this launch (`https://api.birdcoder.com`). */
  readonly expectedGateway: string
  /** Page path used in the diagnostic; defaults to `apps/web/dist/index.html`. */
  readonly pagePath?: string
}

/** Strip a trailing slash so an origin comparison ignores it. */
function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/u, '')
}

/**
 * Locate and parse the `window.__DSH_SDKWORK_ENV__` assignment in a built page.
 * The object is a JSON literal the build wrote into an inline script, so the
 * scan counts braces outside string literals rather than trusting a fixed
 * suffix.
 * @param html - built page contents.
 * @returns the parsed global, or `undefined` when the page carries none.
 * @throws When the assignment exists but is not a JSON object.
 */
export function readBakedSdkworkPage(html: string): BakedSdkworkPage | undefined {
  const marker = html.indexOf(`${BAKED_SDKWORK_ENV_GLOBAL}=`)
  if (marker < 0) return undefined
  const start = html.indexOf('{', marker)
  if (start < 0) throw new Error(`desktop development: ${BAKED_SDKWORK_ENV_GLOBAL} carries no object`)
  let depth = 0
  let inString = false
  let escaped = false
  let end = -1
  for (let index = start; index < html.length; index += 1) {
    const character = html[index]
    if (inString) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === '"') inString = false
      continue
    }
    if (character === '"') inString = true
    else if (character === '{') depth += 1
    else if (character === '}') {
      depth -= 1
      if (depth === 0) {
        end = index + 1
        break
      }
    }
  }
  if (end < 0) throw new Error(`desktop development: ${BAKED_SDKWORK_ENV_GLOBAL} is not a complete object`)
  let parsed: unknown
  try {
    parsed = JSON.parse(html.slice(start, end))
  } catch (error) {
    throw new Error(`desktop development: ${BAKED_SDKWORK_ENV_GLOBAL} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`desktop development: ${BAKED_SDKWORK_ENV_GLOBAL} is not a JSON object`)
  }
  const record = parsed as Record<string, unknown>
  const environment = typeof record.environment === 'string' ? record.environment : undefined
  const active = environment === undefined ? undefined : record[environment]
  const profileBase = active !== null && typeof active === 'object' && !Array.isArray(active)
    ? (active as Record<string, unknown>).apiBaseUrl
    : undefined
  const apiBaseUrl = typeof profileBase === 'string'
    ? profileBase
    : typeof record.apiBaseUrl === 'string' ? record.apiBaseUrl : undefined
  return { environment, apiBaseUrl }
}

/**
 * Refuse a page the online lane must not serve.
 * @param options - built page, the lane's resolved gateway, and a diagnostic path.
 * @returns the baked page when it is the production tier on the production gateway.
 * @throws When the page bakes another tier, another gateway, or no global at all.
 */
export function assertOnlinePageBakesProduction(options: OnlinePageGuardOptions): BakedSdkworkPage {
  const pagePath = options.pagePath ?? 'apps/web/dist/index.html'
  const page = readBakedSdkworkPage(options.html)
  if (page === undefined) {
    throw new Error(
      `desktop development: ${pagePath} carries no ${BAKED_SDKWORK_ENV_GLOBAL}; the online lane guides `
      + `every request to ${options.expectedGateway}, so rebuild without --skip-build`,
    )
  }
  if (page.environment !== ONLINE_PAGE_ENVIRONMENT) {
    throw new Error(
      `desktop development: ${pagePath} was built for the ${page.environment ?? '<unknown>'} tier `
      + `(${page.apiBaseUrl ?? '<no gateway>'}), not ${ONLINE_PAGE_ENVIRONMENT} `
      + `(${options.expectedGateway}); rebuild without --skip-build so local debugging talks to the online environment`,
    )
  }
  const baked = page.apiBaseUrl === undefined ? '' : normalizeOrigin(page.apiBaseUrl)
  const expected = normalizeOrigin(options.expectedGateway)
  if (baked !== expected) {
    throw new Error(
      `desktop development: ${pagePath} bakes the ${ONLINE_PAGE_ENVIRONMENT} gateway ${page.apiBaseUrl ?? '<none>'}, `
      + `not ${options.expectedGateway}; rebuild without --skip-build`,
    )
  }
  return page
}
