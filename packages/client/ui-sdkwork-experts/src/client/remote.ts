import type { TeamInput, TeamSnapshot } from '../team-contract.js'
import type { StoredProposal, LatestProposal } from '../creation-tools.js'
/**
 * 手写的 Typert Remote 贡献（等价 generator 的 typert.remote-client 产物）。
 * 本插件的名册、管理及启停方法采用手写贡献，避免依赖 monorepo
 * 专用 generator；严格 descriptor 与 host 共用同一来源，避免两侧契约漂移。
 */
import type { RemoteResult, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { AGENCY_AGENTS_DESCRIPTORS } from '../remote-contract.js'
import type { CatalogSnapshot, CustomExpertInput, ExpertSummary } from '../expert-contract.js'

export interface AgencyTeamsRemote {
  getTeams(): Promise<RemoteResult<TeamSnapshot>>
  saveTeam(team: TeamInput, enabled: boolean, expectedRevision: number): Promise<RemoteResult<TeamSnapshot>>
  setTeamEnabled(id: string, enabled: boolean, expectedRevision: number): Promise<RemoteResult<TeamSnapshot>>
  deleteTeam(id: string, expectedRevision: number): Promise<RemoteResult<TeamSnapshot>>
}
export interface SdkworkCatalogPayload {
  experts: ExpertSummary[]
  teams: (TeamInput & { id: string })[]
}

export interface SdkworkPersonaPayload {
  locale: 'zh-CN' | 'en-US'
  personas: { slug: string; text: string }[]
}

export interface AgencyCatalogRemote {
  getCatalog(): Promise<RemoteResult<CatalogSnapshot>>
  syncSdkworkCatalog(payload: SdkworkCatalogPayload): Promise<RemoteResult<{ experts: number; teams: number }>>
  syncSdkworkPersonas(payload: SdkworkPersonaPayload): Promise<RemoteResult<{ count: number }>>
  getCustomExpert(slug: string): Promise<RemoteResult<CustomExpertInput>>
  saveCustomExpert(expert: CustomExpertInput, enabled: boolean, expectedRevision: number): Promise<RemoteResult<CatalogSnapshot>>
  deleteCustomExpert(slug: string, expectedRevision: number): Promise<RemoteResult<CatalogSnapshot>>
}

export interface AgencyCreationRemote {
  getPendingProposal(id: string): Promise<RemoteResult<StoredProposal | null>>
  getLatestProposal(afterTimestamp: number, sessionId?: string): Promise<RemoteResult<LatestProposal>>
}

/** One expert or team pinned to a conversation by the market's summon action. */
export interface SummonedExpertRecord {
  /** Absent on an expert written before team pins existed. */
  kind?: 'expert' | 'team'
  slug: string
  name: string
  /** The market card's avatar glyph; absent when the pin carried none. */
  emoji?: string
}

/** One conversation's pin, as the Host reports it. */
export interface SummonBindingSnapshotRecord {
  sessionId: string
  experts: SummonedExpertRecord[]
}

export interface AgencySummonRemote {
  setSummoned(sessionId: string, experts: SummonedExpertRecord[]): Promise<RemoteResult<SummonBindingSnapshotRecord>>
  getSummoned(sessionId: string): Promise<RemoteResult<SummonBindingSnapshotRecord>>
}

export interface AgencyAgentsEnabledState {
  readonly enabled: string[]
  readonly revision: number
}

export interface AgencyAgentsPrompt {
  readonly prompt: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteNamespace$sdkworkExperts extends AgencyCatalogRemote, AgencyTeamsRemote, AgencyCreationRemote, AgencySummonRemote {
    getEnabled: () => Promise<RemoteResult<AgencyAgentsEnabledState>>
    setEnabled: (enabled: string[], expectedRevision: number) => Promise<RemoteResult<AgencyAgentsEnabledState>>
    getPrompt: (slug: string, division: string) => Promise<RemoteResult<AgencyAgentsPrompt>>
  }
  interface TypertRemoteMap {
    'sdkworkExperts/getTeams': AgencyTeamsRemote['getTeams']
    'sdkworkExperts/saveTeam': AgencyTeamsRemote['saveTeam']
    'sdkworkExperts/setTeamEnabled': AgencyTeamsRemote['setTeamEnabled']
    'sdkworkExperts/deleteTeam': AgencyTeamsRemote['deleteTeam']
    'sdkworkExperts/getCatalog': AgencyCatalogRemote['getCatalog']
    'sdkworkExperts/syncSdkworkCatalog': AgencyCatalogRemote['syncSdkworkCatalog']
    'sdkworkExperts/syncSdkworkPersonas': AgencyCatalogRemote['syncSdkworkPersonas']
    'sdkworkExperts/getCustomExpert': AgencyCatalogRemote['getCustomExpert']
    'sdkworkExperts/saveCustomExpert': AgencyCatalogRemote['saveCustomExpert']
    'sdkworkExperts/deleteCustomExpert': AgencyCatalogRemote['deleteCustomExpert']
    'sdkworkExperts/getEnabled': () => Promise<RemoteResult<AgencyAgentsEnabledState>>
    'sdkworkExperts/setEnabled': (enabled: string[], expectedRevision: number) => Promise<RemoteResult<AgencyAgentsEnabledState>>
    'sdkworkExperts/getPrompt': (slug: string, division: string) => Promise<RemoteResult<AgencyAgentsPrompt>>
    'sdkworkExperts/getPendingProposal': AgencyCreationRemote['getPendingProposal']
    'sdkworkExperts/getLatestProposal': AgencyCreationRemote['getLatestProposal']
    'sdkworkExperts/setSummoned': AgencySummonRemote['setSummoned']
    'sdkworkExperts/getSummoned': AgencySummonRemote['getSummoned']
  }
  interface TypertRemoteNamespaceMap {
    'sdkworkExperts': TypertRemoteNamespace$sdkworkExperts
  }
}

export const TYPERT_REMOTE: TypertRemoteContribution = {
  package: '@deepseek-ai/dsh-client-ui-sdkwork-experts',
  descriptors: AGENCY_AGENTS_DESCRIPTORS,
}
export default TYPERT_REMOTE
