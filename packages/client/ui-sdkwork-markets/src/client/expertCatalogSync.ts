/**
 * Fetch the SDKWork Agents expert catalog and push it into the built-in expert
 * market's Host overlay.
 *
 * The market page owns the SDKWork gateway binding (environment + IAM session +
 * generated App SDK client), while the expert market plugin owns the roster and
 * the model-facing tools. This module is the glue: it reads the catalog through
 * the generated `@sdkwork/agents-app-sdk` client and calls the plugin's
 * `sdkworkExperts` Remote methods (`syncSdkworkCatalog`, `syncSdkworkPersonas`).
 *
 * Failure is non-fatal by design: the caller logs it and the plugin keeps its
 * bundled roster as the offline fallback.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/expertCatalogSync
 */

import {
  asManagedAgentRecord,
  mergeManagedAgentsIntoCatalog,
  toSummonableManagedAgent,
  type ManagedAgentKind,
  type ManagedAgentRecord,
  type SummonableManagedAgent,
} from './managedAgents.ts'
import { marketErrorMessage } from './marketErrors.ts'

/** One page response of the generated App SDK list methods. */
export interface ExpertCatalogPage<T> {
  items: readonly T[]
  pageInfo?: { hasMore?: boolean; totalItems?: string }
}

/** The generated App SDK slice this module reads. */
export interface ExpertCatalogSdkClient {
  ai: {
    experts: {
      divisions: { list(params?: { page?: number; pageSize?: number }): Promise<ExpertCatalogPage<ExpertCatalogDivision>> }
      list(params?: { page?: number; pageSize?: number }): Promise<ExpertCatalogPage<ExpertCatalogExpert>>
    }
    expertTeams: {
      list(params?: { page?: number; pageSize?: number; locale?: ExpertCatalogLocale }): Promise<ExpertCatalogPage<ExpertCatalogTeam>>
    }
    expertPersonas: {
      list(params?: { page?: number; pageSize?: number; locale?: ExpertCatalogLocale }): Promise<ExpertCatalogPage<ExpertCatalogPersona>>
    }
    /** Managed agents created in `sdkwork-agents` (conversation and local). */
    agents?: {
      list?(params?: {
        page?: number
        pageSize?: number
        scope?: 'mine' | 'market' | 'public' | 'published' | 'workspace'
      }): Promise<{
        items: readonly unknown[]
        pageInfo?: { hasMore?: boolean; totalItems?: string }
      }>
      retrieve?(agentId: string): Promise<unknown>
    }
  }
}

export type ExpertCatalogLocale = 'zh-CN' | 'en-US'

/** One expert division as served by the Agents App API. */
export interface ExpertCatalogDivision {
  code: string
  name: string
  nameEn: string
  sortOrder: number
  expertCount: number
}

/** One expert summary as served by the Agents App API. */
export interface ExpertCatalogExpert {
  slug: string
  agentId: string
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  emoji: string
  divisionCode: string
  tags: string[]
}

/** One expert team as served by the Agents App API (already localized). */
export interface ExpertCatalogTeam {
  teamId: string
  divisionCode?: string | null
  name: string
  description: string
  tags: string[]
  goal: string
  /** The team's shared constraints; the catalog authors them in one language. */
  constraints: string
  deliveryRequirements: string
  examples: string[]
  coordinatorMode: 'template' | 'custom'
  coordinatorTemplateId: 'general' | 'product' | 'technical' | 'content' | 'data' | 'research'
  /** A custom coordinator's prompt; empty for a template coordinator. */
  coordinatorPrompt: string
  locale: ExpertCatalogLocale
  members: { expertSlug: string; expertAgentId?: string; duty: string; instructions: string }[]
}

/** One expert persona row as served by the Agents App API. */
export interface ExpertCatalogPersona {
  expertSlug: string
  agentId: string
  locale: ExpertCatalogLocale
  persona: string
  contentSha256: string
}

/** The expert summary shape the plugin's overlay accepts. */
export interface ExpertCatalogSyncExpert {
  slug: string
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  emoji: string
  division: string
  divisionZh: string
  custom: boolean
  /** Managed agent id in `sdkwork-agents`, when the expert is one. */
  agentId?: string
  /** Delivery shape of the managed agent (`conversation` hosts remotely). */
  agentKind?: ManagedAgentKind
  /** Harness engine of a local-execution agent. */
  runtimeEngine?: string
  /** Where the row came from: the seeded expert catalog or a managed agent. */
  source?: 'catalog' | 'agent'
}

/** The team shape the plugin's overlay accepts (one display language). */
export interface ExpertCatalogSyncTeam {
  id: string
  name: string
  description: string
  tags: string[]
  goal: string
  constraints: string
  deliveryRequirements: string
  members: { expertSlug: string; duty: string; instructions: string }[]
  examples: string[]
  coordinatorMode: 'template' | 'custom'
  coordinatorTemplateId: 'general' | 'product' | 'technical' | 'content' | 'data' | 'research'
  coordinatorTemplateVersion: 1
  coordinatorPrompt: string
}

/** The plugin's `sdkworkExperts` Remote surface this module calls. */
export interface ExpertCatalogSyncRemote {
  syncSdkworkCatalog(payload: {
    experts: ExpertCatalogSyncExpert[]
    teams: ExpertCatalogSyncTeam[]
  }): Promise<{ ok: true; value: { experts: number; teams: number } } | { ok: false; error: unknown }>
  syncSdkworkPersonas(payload: {
    locale: ExpertCatalogLocale
    personas: { slug: string; text: string }[]
  }): Promise<{ ok: true; value: { count: number } } | { ok: false; error: unknown }>
}

/** What one successful sync delivered. */
export interface ExpertCatalogSyncSummary {
  experts: number
  teams: number
  personas: number
}

const DEFAULT_PAGE_SIZE = 200
const MAX_PAGES = 50

/**
 * Read every page of one list method.
 * @param fetchPage - the generated list method.
 * @param pageSize - page size to request.
 * @returns the concatenated items.
 */
async function readAllPages<T>(
  fetchPage: (page: number, pageSize: number) => Promise<ExpertCatalogPage<T>>,
  pageSize: number,
): Promise<T[]> {
  const items: T[] = []
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await fetchPage(page, pageSize)
    const batch = response.items ?? []
    items.push(...batch)
    // An empty page ends pagination even if a server leaves hasMore set; it
    // also guards against a contradictory response repeating page 1.
    if (batch.length === 0) break
    // The App API clamps `pageSize` to its own maximum and answers the real
    // paging state. Reading until a short batch would stop after page 1 (20 of
    // 410 experts), so follow `hasMore` whenever the response reports it and
    // keep the short-batch rule only as the unwrapped-response fallback.
    const hasMore = response.pageInfo?.hasMore
    if (hasMore !== undefined) {
      if (!hasMore) break
      continue
    }
    if (batch.length < pageSize) break
  }
  return items
}

/**
 * Read every page of the managed agents visible to the caller.
 *
 * Both the caller's own agents (`scope: 'mine'`) and the active public market
 * (`scope: 'market'`) are read: a custom agent created in the console is mine,
 * while a shared expert published by an operator is market-visible. Rows are
 * deduplicated by agent id. A deployment whose agents list endpoint predates
 * the `scope` parameter still answers the default owner scope, so a failed
 * market read degrades to the own list alone rather than failing the catalog.
 */
async function readManagedAgents(
  client: ExpertCatalogSdkClient,
  pageSize: number,
): Promise<ManagedAgentRecord[]> {
  const list = client.ai.agents?.list
  if (typeof list !== 'function') return []
  const read = async (scope?: 'mine' | 'market'): Promise<ManagedAgentRecord[]> => {
    const rows = await readAllPages<unknown>(
      page => list.call(client.ai.agents, {
        page,
        pageSize,
        ...(scope === undefined ? {} : { scope }),
      }),
      pageSize,
    )
    const records: ManagedAgentRecord[] = []
    for (const row of rows) {
      const record = asManagedAgentRecord(row)
      if (record !== undefined && record.agentId !== '') records.push(record)
    }
    return records
  }
  let own: ManagedAgentRecord[] = []
  try {
    own = await read('mine')
  } catch {
    try {
      // A deployment whose list endpoint predates the `scope` parameter
      // rejects it and serves the caller's own agents for an unscoped read.
      own = await read()
    } catch {
      own = []
    }
  }
  let market: ManagedAgentRecord[] = []
  try {
    market = await read('market')
  } catch {
    market = []
  }
  const byId = new Map<string, ManagedAgentRecord>()
  for (const record of [...own, ...market]) {
    const id = record.agentId.trim()
    if (id === '' || byId.has(id)) continue
    byId.set(id, record)
  }
  return [...byId.values()]
}

/** Unwrap a Remote result or throw its error. */
function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(marketErrorMessage(result.error, 'Remote call failed.'))
  return result.value
}

/**
 * Read the expert catalog from SDKWork Agents and push it into the plugin.
 * @param options - the App SDK client, the plugin Remote, and the sync locale.
 * @returns the delivered counts.
 */
export async function syncExpertCatalogFromSdkworkAgents(options: {
  client: ExpertCatalogSdkClient
  remote: ExpertCatalogSyncRemote
  locale: ExpertCatalogLocale
  pageSize?: number
  /**
   * Observe the validated local-execution agents from this sync so installed
   * local packages can auto-update to a newly published version.
   */
  syncLocalPackages?: (agents: readonly SummonableManagedAgent[]) => Promise<void> | void
}): Promise<ExpertCatalogSyncSummary> {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE
  const { client, remote } = options

  const divisions = await readAllPages(page => client.ai.experts.divisions.list({ page, pageSize }), pageSize)
  const divisionName = new Map(divisions.map(division => [division.code, division.name]))
  const experts = await readAllPages(page => client.ai.experts.list({ page, pageSize }), pageSize)
  const teams = await readAllPages(
    page => client.ai.expertTeams.list({ page, pageSize, locale: options.locale }),
    pageSize,
  )
  const personasZh = await readAllPages(
    page => client.ai.expertPersonas.list({ page, pageSize, locale: 'zh-CN' }),
    pageSize,
  )
  const personasEn = await readAllPages(
    page => client.ai.expertPersonas.list({ page, pageSize, locale: 'en-US' }),
    pageSize,
  )

  // Managed agents created in `sdkwork-agents` are summonable alongside the
  // seeded expert catalog. Read the caller's own agents and the public market
  // so both private custom experts and shared agents are reachable. An older
  // client without `ai.agents` keeps the seeded catalog alone.
  const managedAgents = typeof client.ai.agents?.list === 'function'
    ? await readManagedAgents(client, pageSize)
    : []

  const localeRows: Record<ExpertCatalogLocale, Map<string, string>> = {
    'zh-CN': new Map(personasZh
      .filter(row => row.expertSlug !== '' && row.persona.trim() !== '')
      .map(row => [row.expertSlug, row.persona])),
    'en-US': new Map(personasEn
      .filter(row => row.expertSlug !== '' && row.persona.trim() !== '')
      .map(row => [row.expertSlug, row.persona])),
  }
  const inputExperts = experts.map(expert => ({
    slug: expert.slug,
    agentId: expert.agentId ?? '',
    // The catalog serves both locales on the same row; each field keeps its own
    // translation and only an empty value falls back to the other locale.
    name: expert.name.trim() === '' ? (expert.nameEn ?? '') : expert.name,
    nameEn: (expert.nameEn ?? '').trim() === '' ? expert.name : expert.nameEn,
    description:
      expert.description.trim() === '' ? (expert.descriptionEn ?? '') : expert.description,
    descriptionEn:
      (expert.descriptionEn ?? '').trim() === '' ? expert.description : expert.descriptionEn,
    emoji: expert.emoji,
    divisionCode: expert.divisionCode,
  }))
  const retrieveAgent = client.ai.agents?.retrieve
  const merged = await mergeManagedAgentsIntoCatalog(
    inputExperts,
    localeRows,
    managedAgents,
    typeof retrieveAgent === 'function'
      ? (agentId: string) => retrieveAgent.call(client.ai.agents, agentId)
      : undefined,
  )

  const syncExperts: ExpertCatalogSyncExpert[] = merged.experts.map(expert => ({
    slug: expert.slug,
    name: expert.name,
    nameEn: expert.nameEn,
    description: expert.description,
    descriptionEn: expert.descriptionEn,
    emoji: expert.emoji,
    division: expert.division,
    divisionZh: divisionName.get(expert.division) ?? expert.division,
    custom: expert.custom,
    ...(expert.agentId === '' ? {} : { agentId: expert.agentId }),
    agentKind: expert.agentKind,
    ...(expert.runtimeEngine === undefined ? {} : { runtimeEngine: expert.runtimeEngine }),
    source: expert.source,
  }))

  const slugByAgentId = new Map<string, string>()
  for (const expert of merged.experts) {
    const agentId = expert.agentId?.trim() ?? ''
    if (agentId !== '') slugByAgentId.set(agentId, expert.slug)
  }
  const syncTeams: ExpertCatalogSyncTeam[] = teams.map(team => ({
    id: team.teamId,
    name: team.name,
    description: team.description,
    tags: team.tags,
    goal: team.goal,
    constraints: team.constraints,
    deliveryRequirements: team.deliveryRequirements,
    members: team.members.map(member => ({
      // The Host overlay may disambiguate a managed agent's slug on collision;
      // resolve the member through its stable agent id so the team still finds
      // the same expert row.
      expertSlug: (member.expertAgentId === undefined
        ? undefined
        : slugByAgentId.get(member.expertAgentId)) ?? member.expertSlug,
      duty: member.duty,
      instructions: member.instructions,
    })),
    examples: team.examples,
    coordinatorMode: team.coordinatorMode,
    coordinatorTemplateId: team.coordinatorTemplateId,
    coordinatorTemplateVersion: 1,
    // A template coordinator's text comes from the package's own template; a
    // custom one carries the catalog's prompt.
    coordinatorPrompt: team.coordinatorPrompt,
  }))

  const delivered = unwrap(await remote.syncSdkworkCatalog({ experts: syncExperts, teams: syncTeams }))

  let personas = 0
  for (const locale of ['zh-CN', 'en-US'] as const) {
    const rows = new Map(localeRows[locale])
    for (const [slug, text] of merged.extraPersonas[locale]) {
      // Merged personas include explicit managed-agent prompts that override
      // the seeded persona for the same slug.
      rows.set(slug, text)
    }
    // Push both locales even when one is empty: the Host replaces that
    // locale's persona map with the payload, so an empty payload clears a
    // prompt removed since the previous sync instead of reviving it.
    const result = await remote.syncSdkworkPersonas({
      locale,
      personas: [...rows.entries()].map(([slug, text]) => ({ slug, text })),
    })
    personas += unwrap(result).count
  }

  const localAgents: SummonableManagedAgent[] = []
  const seenLocalAgents = new Set<string>()
  for (const record of managedAgents) {
    const agent = toSummonableManagedAgent(record)
    if (agent === undefined || agent.agentKind !== 'local-execution' || agent.localPackage === undefined) continue
    if (seenLocalAgents.has(agent.agentId)) continue
    seenLocalAgents.add(agent.agentId)
    localAgents.push(agent)
  }
  await options.syncLocalPackages?.(localAgents)

  // The Host reports what it accepted: a row that violates the DSH contract is
  // skipped there, so the summary must not claim it was delivered.
  return { experts: delivered.experts, teams: delivered.teams, personas }
}
