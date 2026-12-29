/**
 * The cloud expert catalog's "use / summon this expert or team" actions.
 *
 * The catalog page reads the expert roster from the SDKWork Agents App API, but
 * summoning is the built-in expert package's job: an expert must be enabled in
 * that package's own settings before a `@name` mention resolves, and a team
 * must be enabled before `sdkwork_summon_expert_team` knows it. These helpers turn one
 * card click into that enable step plus the mention text the package's
 * composer reference uses, so a conversation started from the market reads
 * exactly like one started from the composer's `@` picker.
 *
 * A summon differs from a plain use in one way: it carries the task the reader
 * wrote in the card's brief dialog. The package's prompt section delegates the
 * named expert as soon as the message already names it, so the brief is what
 * turns a mention into an actual delegated task.
 *
 * The Remote result envelope is the plugin's (`{ ok, value } | { ok, error }`);
 * a refusal is reported to the caller as `enabled: false` rather than thrown,
 * because failing to enable must never stop the conversation from starting.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/expertUsage
 */

import { marketErrorMessage } from './marketErrors.ts'

/**
 * The built-in expert package's `main` panel key. The market page suppresses
 * that panel's sidebar row because the Experts tab is the expert navigation
 * entry; the key is the only string these two packages share, and the bundle
 * acceptance test pins it against both rows.
 */
export const EXPERT_LIBRARY_PANEL_ID = 'sdkwork-experts'

/** The Remote call envelope the `sdkworkExperts` service answers with. */
export interface ExpertRemoteResult<T> {
  ok: boolean
  value?: T
  /** Host/transport error object: `{code, message}`, a RemoteError, or a ProblemDetail. */
  error?: unknown
}

/** One expert team's enablement row as the package reports it. */
export interface ExpertTeamEnablement {
  teams: readonly { id: string }[]
  enabledTeams: readonly string[]
  revision: number
}

/** The `sdkworkExperts` Remote slice these actions call. */
export interface AgencyExpertsRemote {
  getEnabled(): Promise<ExpertRemoteResult<{ enabled: string[]; revision: number }>>
  /** Authoritative catalog read: `enabled` lists only currently available experts. */
  getCatalog?(): Promise<ExpertRemoteResult<{ experts: readonly unknown[]; enabled: string[]; revision: number }>>
  setEnabled(enabled: string[], expectedRevision: number): Promise<ExpertRemoteResult<{ enabled: string[]; revision: number }>>
  getTeams?(): Promise<ExpertRemoteResult<ExpertTeamEnablement>>
  setTeamEnabled?(id: string, enabled: boolean, expectedRevision: number): Promise<ExpertRemoteResult<ExpertTeamEnablement>>
}

/** Unwrap one Remote result, throwing the Host's refusal reason. */
function valueOf<T>(result: ExpertRemoteResult<T> | undefined, fallback: string): T {
  if (result === undefined) throw new Error(fallback)
  if (!result.ok) {
    throw new Error(marketErrorMessage(result.error, fallback))
  }
  if (result.value === undefined) throw new Error(fallback)
  return result.value
}

// Expert and team enablement share the package's revisioned settings store;
// serialize read-modify-write cycles so quick consecutive summons do not
// overwrite each other's revision and fail with a conflict.
let enableQueue: Promise<void> = Promise.resolve()
function serializeEnable<T>(work: () => Promise<T>): Promise<T> {
  const run = enableQueue.then(work, work)
  enableQueue = run.then(() => undefined, () => undefined)
  return run
}

/**
 * Enable one expert in the built-in expert package.
 * @param remote - the `sdkworkExperts` Remote face.
 * @param slug - the catalog expert's stable slug.
 * @returns completion; rejects with the Remote's refusal reason when the
 *   expert cannot be enabled.
 */
export function enableExpert(remote: AgencyExpertsRemote, slug: string): Promise<void> {
  return serializeEnable(async () => {
    // The catalog snapshot filters the stored enabled list against the live
    // roster, so a stale or conflicted old slug cannot block enabling a valid
    // expert. Older plugin builds expose only getEnabled; fall back to it.
    const current = remote.getCatalog === undefined
      ? valueOf(await remote.getEnabled(), '无法读取专家启用状态。')
      : valueOf(await remote.getCatalog(), '无法读取专家名册。')
    if (current.enabled.includes(slug)) return
    const next = valueOf(await remote.setEnabled([...current.enabled, slug], current.revision), '无法保存专家启用状态。')
    if (!next.enabled.includes(slug)) throw new Error('专家启用后仍未出现在名册中。')
  })
}

/**
 * Enable one expert team in the built-in expert package.
 * @param remote - the `sdkworkExperts` Remote face.
 * @param teamId - the catalog team's stable id.
 * @returns completion; rejects with the Remote's refusal reason when the
 *   team cannot be enabled.
 */
export function enableTeam(
  remote: AgencyExpertsRemote,
  teamId: string,
): Promise<void> {
  return serializeEnable(async () => {
    if (remote.getTeams === undefined || remote.setTeamEnabled === undefined) {
      throw new Error('当前专家插件不支持启用专家团，请更新或重新加载插件。')
    }
    const current = valueOf(await remote.getTeams(), '无法读取专家团启用状态。')
    if (current.enabledTeams.includes(teamId)) return
    const next = valueOf(await remote.setTeamEnabled(teamId, true, current.revision), '无法保存专家团启用状态。')
    if (!next.enabledTeams.includes(teamId)) throw new Error('专家团启用后仍未出现在名册中。')
  })
}

/**
 * The mention text for one expert.
 * @param name - the expert's display name.
 * @returns the mention a conversation starts with.
 */
export function expertMention(name: string): string {
  return `@${name.trim().replace(/^@+/, '')}\u00A0`
}

/**
 * The client service the built-in expert package provides for pinning one
 * expert to a conversation. The card's summon action writes the pin; the
 * package renders it as the composer chip and tells the model to delegate.
 *
 * The name is the one string these two packages share for that service, the
 * same way `EXPERT_LIBRARY_PANEL_ID` names the panel.
 */
export const EXPERT_SUMMON_SERVICE = 'agencyExpertSummon'

/** One expert or expert team the market asks the package to pin. */
export interface AgencySummonSelection {
  /** Absent for an expert so the Host applies its expert default. */
  kind?: 'expert' | 'team'
  /** Stable expert slug, or the stable team id for a team. */
  slug: string
  name: string
  /** The expert card's avatar glyph; absent for a team. */
  emoji?: string
}

/** The `agencyExpertSummon` service face this page calls. */
export interface AgencyExpertSummon {
  /**
   * Pin one expert to a conversation.
   * @param sessionId - the conversation the pin belongs to.
   * @param selection - the catalog expert or team's stable id, display name and avatar.
   * @returns completion; rejects with the Host's reason when the pin is refused.
   */
  bind(
    sessionId: string,
    selection: AgencySummonSelection,
  ): Promise<boolean | void>
}
