/**
 * Host-side SDKWork catalog overlay.
 *
 * The expert data plane (331 experts, 22 divisions, 5 teams, per-locale
 * personas) is authored in `sdkwork-specs` and served by `sdkwork-agents`. The
 * DSH host cannot authenticate to that App API on its own, so the browser half
 * (through the market page's SDKWork gateway binding) fetches the catalog and
 * pushes it here over the `sdkworkExperts` Remote namespace. This module owns
 * that overlay:
 *
 * - an ingested expert list replaces the bundled roster for the library and the
 *   model-facing tools;
 * - ingested teams replace the bundled built-in teams;
 * - ingested personas take precedence over the bundled persona assets;
 * - when nothing has been ingested, every reader falls back to the bundled
 *   assets, so a deployment without the Agents service keeps working.
 *
 * Ingestion validates every row against the contracts this package serves
 * models and renders, and keeps the rows that satisfy them. The catalog is
 * authored upstream (`sdkwork-specs`) and drifts from these bounds on its own
 * schedule: rejecting the whole payload over one over-long team description
 * would also discard the experts and personas in the same sync, which is a far
 * worse outcome than serving the rest of the catalog without that team.
 *
 * The overlay is process-local state owned by this plugin instance (no module
 * singleton); it is cleared when the plugin unloads and re-ingested when the
 * browser half reconnects.
 */
import type { ExpertSummary } from './expert-contract.js'
import { expertSummarySchema } from './expert-contract.js'
import { teamFieldsSchema, type ExpertTeam } from './team-contract.js'
import { z } from 'zod'

/** Service key the overlay is published under for the Remote host service. */
export const SDKWORK_CATALOG_SYNC_SERVICE = 'agencySdkworkCatalogSync'

/**
 * One catalog team id: `team-` plus the slug the catalog authored, hyphens
 * included (`team-academic-evidence-writing`). A person-authored team id is
 * narrower (`teamFieldsSchema.id`, `team-<word>` or `team-custom-<uuid>`), and
 * the bundled teams use the narrow form, so the catalog rule lives here rather
 * than widening the contract a person's own teams are saved under.
 */
const CATALOG_TEAM_ID = /^team-[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** One team row the overlay accepts: the team fields, the catalog's id, and a custom coordinator's own prompt. */
const catalogTeamSchema = teamFieldsSchema
  .extend({ id: z.string().regex(CATALOG_TEAM_ID) })
  .refine(team => team.coordinatorMode !== 'custom' || team.coordinatorPrompt.trim().length > 0)

/** One team as delivered by the browser half (the team id is required). */
export type SdkworkTeamInput = z.output<typeof catalogTeamSchema>

/** One persona body as delivered by the browser half. */
export interface SdkworkPersonaInput {
  readonly slug: string
  readonly text: string
}

/** The overlay readers and writers the plugin composes. */
export interface SdkworkCatalogSync {
  /**
   * Replace the expert overlay with the rows that satisfy the contract; returns
   * the accepted count. The wire delivers untyped rows, so this row parse is the
   * enforcement point.
   */
  ingestExperts(experts: readonly unknown[]): number
  /** Replace the team overlay with the rows that satisfy the contract; returns the accepted count. */
  ingestTeams(teams: readonly unknown[]): number
  /** Replace one locale's persona overlay; returns the accepted count. */
  ingestPersonas(locale: string, personas: readonly SdkworkPersonaInput[]): number
  /** The ingested experts, or an empty list when none were ingested. */
  experts(): ExpertSummary[]
  /** The ingested teams, or an empty list when none were ingested. */
  teams(): ExpertTeam[]
  /** The ingested persona for a slug and locale (zh-CN fallback), if any. */
  persona(slug: string, locale: string): string | undefined
  /** How many experts, teams and persona bodies the overlay currently holds. */
  stats(): { experts: number; teams: number; personas: number }
}

/** Normalize a plugin locale id (`zh`, `zh-CN`, `en`, `en-US`) to a persona locale. */
function personaKey(locale: string): string {
  return locale.toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN'
}

/**
 * Create one plugin instance's catalog overlay.
 * @returns the overlay readers and writers.
 */
export function createSdkworkCatalogSync(): SdkworkCatalogSync {
  let experts: ExpertSummary[] = []
  let teams: ExpertTeam[] = []
  const personas = new Map<string, Map<string, string>>()

  return {
    ingestExperts(next) {
      const parsed: ExpertSummary[] = []
      for (const expert of next) {
        const result = expertSummarySchema.safeParse(expert)
        if (result.success) parsed.push(result.data)
      }
      experts = parsed
      return parsed.length
    },
    ingestTeams(next) {
      const parsed: ExpertTeam[] = []
      for (const input of next) {
        if (typeof input !== 'object' || input === null || Array.isArray(input)) continue
        const row = input as Record<string, unknown>
        if (typeof row.id !== 'string' || row.id.trim() === '') continue
        const result = catalogTeamSchema.safeParse({ ...row, builtin: true })
        if (result.success) parsed.push({ ...result.data, builtin: true })
      }
      teams = parsed
      return parsed.length
    },
    ingestPersonas(locale, next) {
      const key = personaKey(locale)
      const bucket = new Map<string, string>()
      for (const persona of next) {
        if (persona.slug.trim() === '' || persona.text.trim() === '') continue
        bucket.set(persona.slug, persona.text)
      }
      personas.set(key, bucket)
      return bucket.size
    },
    experts() {
      return [...experts]
    },
    teams() {
      return [...teams]
    },
    persona(slug, locale) {
      const key = personaKey(locale)
      return personas.get(key)?.get(slug)
        ?? personas.get(key === 'en-US' ? 'zh-CN' : 'en-US')?.get(slug)
    },
    stats() {
      let count = 0
      for (const bucket of personas.values()) count += bucket.size
      return { experts: experts.length, teams: teams.length, personas: count }
    },
  }
}
