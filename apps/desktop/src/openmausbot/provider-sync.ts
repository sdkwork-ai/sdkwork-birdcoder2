/**
 * This product's model routes, mirrored into the embedded application.
 *
 * The product's routes are its own composition (`composition.ts`): the relay it
 * ships, plus every provider a person adds — including through the Models page,
 * which edits the profile patch. The application takes a provider from its own
 * configuration, so each OpenAI-chat route becomes one instance: same name, same
 * base URL, the same credential variable name, and the route's own model list.
 * A route the application cannot speak (Anthropic Messages, Google, Responses) is
 * reported rather than half-mirrored, because a wrong protocol fails every turn.
 *
 * Instances this module writes carry the brand's prefix, so a route that
 * disappears from the composition disappears here too, while anything the person
 * configured in the application itself is left alone.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readComposedProviders, type ComposedProvider } from './composition.ts'
import type { BotBrandProfile } from './profile.ts'

/** The protocol the application's `openai-compat` driver speaks. */
const MIRRORED_PROTOCOL = 'openai-completions'

/** Instance id this module gives one mirrored route. */
export function mirroredInstanceId(profile: BotBrandProfile, providerId: string): string {
  return `${profile.key}-${providerId}`
}

/**
 * The instances one composition implies, keyed by instance id.
 * @param profile - the brand whose prefix named them.
 * @param routes - every route the composition declares.
 * @param report - diagnostics sink for a route this application cannot speak.
 * @returns the instances to write.
 */
export function providerInstances(
  profile: BotBrandProfile,
  routes: Record<string, ComposedProvider>,
  report: (message: string) => void,
): Record<string, Record<string, unknown>> {
  const instances: Record<string, Record<string, unknown>> = {}
  for (const route of Object.values(routes)) {
    // The relay route is the brand's own provider; it is written with the brand
    // name and its session-token fallback, not mirrored like the others.
    if (route.id === profile.key) continue
    if (route.baseURL === '') continue
    if (route.api !== MIRRORED_PROTOCOL) {
      report(`openmausbot: ${route.id} speaks ${route.api}, which the embedded application cannot drive; not mirrored`)
      continue
    }
    instances[mirroredInstanceId(profile, route.id)] = {
      driver: 'openai-compat',
      displayName: route.displayName,
      icon: { kind: 'custom', dataUrl: profile.iconDataUrl },
      access: 'api',
      config: {
        url: route.baseURL,
        // The route's own variable name: the shell resolves the same reference,
        // so an environment-provided key reaches the application unchanged.
        ...(route.apiKeyEnv === '' ? {} : { apiKeyEnv: route.apiKeyEnv }),
        managedModels: [...route.models],
      },
    }
  }
  return instances
}

/**
 * Bring the application's provider list in line with the composition.
 *
 * Runs before the server starts, beside the brand seeding: the application reads
 * its instances at boot. A previous run's mirrored instances are replaced or
 * dropped, and everything else in the file is kept.
 * @param options - data directory, brand, composition layers, and diagnostics.
 * @returns what changed, for the log.
 */
export function syncComposedProviders(options: {
  readonly dataDirectory: string
  readonly profile: BotBrandProfile
  readonly files: readonly string[]
  readonly report: (message: string) => void
}): { readonly written: readonly string[]; readonly dropped: readonly string[] } {
  const routes = readComposedProviders(options.files, options.report)
  const wanted = providerInstances(options.profile, routes, options.report)
  const file = join(options.dataDirectory, 'config.json')
  let config: Record<string, unknown> = {}
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        options.report('openmausbot: the configuration is not an object; routes were not mirrored')
        return { written: [], dropped: [] }
      }
      config = parsed as Record<string, unknown>
    } catch (error) {
      options.report(`openmausbot: left config.json alone (${error instanceof Error ? error.message : String(error)})`)
      return { written: [], dropped: [] }
    }
  }
  const existing = config.instances
  const instances: Record<string, unknown> = existing !== null && typeof existing === 'object' && !Array.isArray(existing)
    ? { ...(existing as Record<string, unknown>) }
    : {}
  const prefix = `${options.profile.key}-`
  const dropped: string[] = []
  for (const id of Object.keys(instances)) {
    // The agent row is this module's too, and belongs to the brand seeding.
    if (!id.startsWith(prefix) || id === `${options.profile.key}-agent`) continue
    if (wanted[id] === undefined) dropped.push(id)
  }
  const written: string[] = []
  const next: Record<string, unknown> = {}
  for (const [id, value] of Object.entries(instances)) {
    if (!dropped.includes(id)) next[id] = value
  }
  for (const [id, instance] of Object.entries(wanted)) {
    const current = instances[id]
    if (current !== undefined && JSON.stringify(current) === JSON.stringify(instance)) continue
    next[id] = { ...(current !== null && typeof current === 'object' ? current : {}), ...instance }
    written.push(id)
  }
  if (written.length === 0 && dropped.length === 0) return { written, dropped }
  config.instances = next
  mkdirSync(options.dataDirectory, { recursive: true })
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  return { written, dropped }
}
