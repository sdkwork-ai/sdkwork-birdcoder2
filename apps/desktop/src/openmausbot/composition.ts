/**
 * This product's model routes, as its own composition states them.
 *
 * The runtime provider list lives in the `llm-pi-ai` row's `providers` config.
 * The shipped bundle declares the relay, and every provider a person adds — the
 * Models settings page included — is written into the active profile's
 * `cordis.patch.yml` as a patch entry for that same row
 * (`packages/settings/settings`: forms edit Cordis profile patches). Reading
 * those patch layers is therefore reading the product's real route set, without
 * touching the running Host and without reading a credential.
 */
import { existsSync, readFileSync } from 'node:fs'
import { load } from 'js-yaml'

/** One route the composition declares. */
export interface ComposedProvider {
  /** Route key; also the provider id the Host registers. */
  readonly id: string
  /** Name selectors show. */
  readonly displayName: string
  /** Base URL the route's requests go to. */
  readonly baseURL: string
  /** Environment variable naming the route's credential. */
  readonly apiKeyEnv: string
  /** Wire protocol the route speaks (`openai-completions`, `anthropic-messages`, …). */
  readonly api: string
  /** Model ids the route serves, in the profile's order. */
  readonly models: readonly string[]
}

/** The loader row whose config carries the routes. */
const LLM_ROW_ID = 'llm-pi-ai'

/**
 * Read the routes a set of composition layers declares.
 *
 * Layers are applied in the order given, so a later file's value for one field
 * wins — the same precedence the loader itself applies.
 * @param files - composition layers, typically the shipped bundle then the profile patch.
 * @param report - diagnostics sink for a file that cannot be read.
 * @returns every declared route, keyed by id.
 */
export function readComposedProviders(
  files: readonly string[],
  report: (message: string) => void,
): Record<string, ComposedProvider> {
  const routes: Record<string, ComposedProvider> = {}
  for (const file of files) {
    if (!existsSync(file)) continue
    let entries: unknown
    try {
      entries = load(readFileSync(file, 'utf8'))
    } catch (error) {
      report(`openmausbot: could not read ${file} (${error instanceof Error ? error.message : String(error)})`)
      continue
    }
    for (const entry of asArray(entries)) {
      if (entry === null || typeof entry !== 'object') continue
      if ((entry as { id?: unknown }).id !== LLM_ROW_ID) continue
      const config = (entry as { config?: unknown }).config
      if (config === null || typeof config !== 'object') continue
      const providers = (config as { providers?: unknown }).providers
      if (providers === null || typeof providers !== 'object' || Array.isArray(providers)) continue
      for (const [id, raw] of Object.entries(providers as Record<string, unknown>)) {
        const route = readRoute(id, raw)
        if (route !== undefined) routes[id] = route
      }
    }
  }
  return routes
}

/** Read one route's fields, defaulting the ones a patch may omit. */
function readRoute(id: string, raw: unknown): ComposedProvider | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const fields = raw as Record<string, unknown>
  const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
  const models = Array.isArray(fields.models)
    ? fields.models
      .map(model => (model !== null && typeof model === 'object' ? (model as { id?: unknown }).id : undefined))
      .filter((model): model is string => typeof model === 'string' && model !== '')
    : []
  return {
    id,
    displayName: text(fields.displayName) ?? id,
    baseURL: text(fields.baseURL) ?? '',
    apiKeyEnv: text(fields.apiKeyEnv) ?? '',
    api: text(fields.api) ?? 'openai-completions',
    models,
  }
}

/** A YAML document that is either the patch array or a bare object. */
function asArray(value: unknown): readonly unknown[] {
  if (Array.isArray(value)) return value
  return value === null || value === undefined ? [] : [value]
}
