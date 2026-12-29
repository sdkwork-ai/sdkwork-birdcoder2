/**
 * Local expert package version state and automatic update synchronization.
 *
 * The Host owns the extracted package versions and active pointer. The market
 * owns the client side: comparing each managed local-execution expert's
 * published archive with the installed versions and auto-installing a newer
 * version whenever catalog sync or the My-experts page observes one.
 *
 * Explicit version switches (rollback pins) survive auto-sync because the Host
 * records the last published version it synced; auto-sync only moves forward
 * when a newer published version appears.
 *
 * @module @deepseek-ai/dsh-client-ui-sdkwork-markets/localExpertPackage
 */

import {
  compareLocalExpertPackageVersions,
  directArchiveUrl,
  hasDownloadableLocalPackage,
  localPackageDriveUri,
  type ManagedAgentLocalPackage,
  type SummonableManagedAgent,
} from './managedAgents.ts'
import { marketErrorMessage } from './marketErrors.ts'

/** Installed versions of one local expert package on this machine. */
export interface MineExpertsLocalPackageState {
  readonly agentId: string
  readonly slug: string
  readonly engine: string
  readonly activeVersion: string | null
  readonly lastSyncedVersion?: string | null
  readonly versions: readonly {
    readonly version: string
    readonly engine: string
    readonly entrypoint: string
    readonly installedAt: string
    readonly checksum?: string
    readonly files: number
    readonly bytes: number
  }[]
}

/** Install descriptor accepted by the Host local-package Remote. */
export interface LocalExpertPackageInstallDescriptor {
  readonly agentId: string
  readonly slug: string
  readonly engine: string
  readonly version: string
  readonly entrypoint: string
  readonly fileName: string
  readonly archiveUrl: string
  readonly checksum?: string
  readonly sizeBytes?: number
}

/** Request to switch one installed local package to another extracted version. */
export interface LocalExpertPackageActivation {
  readonly agentId: string
  readonly slug: string
  readonly version: string
}

/** Remote result envelope returned by the Host `sdkworkExperts` namespace. */
export type LocalExpertPackageRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error?: unknown }

/** The Host package Remote slice the market consumes. */
export interface LocalExpertPackagesRemote {
  listLocalExpertPackages?(): Promise<LocalExpertPackageRemoteResult<{
    readonly packages: readonly MineExpertsLocalPackageState[]
  }>>
  installLocalExpertPackage?(descriptor: LocalExpertPackageInstallDescriptor): Promise<LocalExpertPackageRemoteResult<{
    readonly package: MineExpertsLocalPackageState
    readonly installedVersion: string
    readonly reused: boolean
  }>>
  activateLocalExpertPackage?(activation: LocalExpertPackageActivation): Promise<LocalExpertPackageRemoteResult<
    MineExpertsLocalPackageState
  >>
}

/** Why a published local package differs from its installed active version. */
export type LocalExpertPackageSyncReason = 'newer-version' | 'changed-archive'

/** One installed local package whose published archive should be synced. */
export interface LocalExpertPackageUpdateCandidate {
  readonly agent: SummonableManagedAgent
  readonly agentId: string
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly previousVersion: string
  readonly reason: LocalExpertPackageSyncReason
}

/** One package auto-sync success. */
export interface LocalExpertPackageSyncUpdate {
  readonly agentId: string
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly previousVersion: string
  readonly reason: LocalExpertPackageSyncReason
}

/** One package auto-sync failure; the previous active version stays in place. */
export interface LocalExpertPackageSyncFailure {
  readonly agentId: string
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly reason: string
}

/** Result of one automatic package sync pass. */
export interface LocalExpertPackageSyncSummary {
  readonly updated: readonly LocalExpertPackageSyncUpdate[]
  readonly failed: readonly LocalExpertPackageSyncFailure[]
}

/** Build the Host install descriptor for one local expert from its resolved archive URL. */
export function buildLocalExpertPackageDescriptor(
  agent: SummonableManagedAgent,
  archiveUrl: string,
): LocalExpertPackageInstallDescriptor {
  const localPackage: ManagedAgentLocalPackage | undefined = agent.localPackage
  if (localPackage === undefined || localPackage.entrypoint === '') {
    throw new Error('该专家尚未上传可下载的本地安装包')
  }
  const version = localPackage.version.trim() === '' ? '1.0.0' : localPackage.version.trim()
  return {
    agentId: agent.agentId,
    slug: agent.slug,
    engine: agent.runtimeEngine?.trim() ?? 'openclaw',
    version,
    entrypoint: localPackage.entrypoint,
    fileName: localPackage.fileName ?? `${agent.slug}-${version}.zip`,
    archiveUrl,
    ...(localPackage.checksum === undefined ? {} : { checksum: localPackage.checksum }),
    ...(localPackage.sizeBytes === undefined ? {} : { sizeBytes: localPackage.sizeBytes }),
  }
}

/**
 * Decide which installed local expert packages need an automatic update.
 *
 * Only already-installed packages participate: a first install stays an
 * explicit user action. An installed package updates when the published
 * version is newer and has not already been synced (so an explicit rollback
 * pin holds until another version lands), or when the same version's archive
 * checksum changed. A published downgrade is not applied automatically.
 */
export function selectLocalExpertPackageUpdates(
  agents: readonly SummonableManagedAgent[],
  packages: readonly MineExpertsLocalPackageState[],
): LocalExpertPackageUpdateCandidate[] {
  const bySlug = new Map<string, MineExpertsLocalPackageState>()
  const byAgentId = new Map<string, MineExpertsLocalPackageState>()
  for (const pkg of packages) {
    if (pkg.slug !== '') bySlug.set(pkg.slug, pkg)
    if (pkg.agentId !== '') byAgentId.set(pkg.agentId, pkg)
  }
  const candidates: LocalExpertPackageUpdateCandidate[] = []
  const seen = new Set<string>()
  for (const agent of agents) {
    if (agent.agentKind !== 'local-execution') continue
    const localPackage = agent.localPackage
    if (localPackage === undefined || !hasDownloadableLocalPackage(localPackage)) continue
    const dedupeKey = agent.agentId.trim() || agent.slug
    if (dedupeKey === '' || seen.has(dedupeKey)) continue
    const installed = byAgentId.get(agent.agentId) ?? bySlug.get(agent.slug)
    if (installed === undefined || installed.activeVersion === null) continue
    const activeVersion = installed.activeVersion
    const publishedVersion = localPackage.version.trim() === '' ? '1.0.0' : localPackage.version.trim()
    if (publishedVersion !== activeVersion) {
      if (compareLocalExpertPackageVersions(publishedVersion, activeVersion) <= 0) continue
      if ((installed.lastSyncedVersion ?? null) === publishedVersion) continue
      seen.add(dedupeKey)
      candidates.push({
        agent,
        agentId: agent.agentId,
        slug: agent.slug,
        name: agent.name,
        version: publishedVersion,
        previousVersion: activeVersion,
        reason: 'newer-version',
      })
      continue
    }
    const active = installed.versions.find(item => item.version === activeVersion)
    if (localPackage.checksum !== undefined && active?.checksum !== localPackage.checksum) {
      seen.add(dedupeKey)
      candidates.push({
        agent,
        agentId: agent.agentId,
        slug: agent.slug,
        name: agent.name,
        version: publishedVersion,
        previousVersion: activeVersion,
        reason: 'changed-archive',
      })
    }
  }
  return candidates
}

/** Options for {@link autoSyncLocalExpertPackages}. */
export interface AutoSyncLocalExpertPackagesOptions {
  readonly remote?: LocalExpertPackagesRemote
  readonly resolveArchiveUrl: (driveUri: string) => Promise<string>
  readonly log?: (message: string, error?: unknown) => void
}

/**
 * Synchronize installed local expert packages with the published versions
 * observed for the supplied managed agents. Per-package failures are recorded
 * while the previous active version stays untouched, and the remaining
 * packages still update.
 */
export async function autoSyncLocalExpertPackages(
  agents: readonly SummonableManagedAgent[],
  options: AutoSyncLocalExpertPackagesOptions,
): Promise<LocalExpertPackageSyncSummary> {
  const remote = options.remote
  if (remote?.listLocalExpertPackages === undefined || remote.installLocalExpertPackage === undefined) {
    return { updated: [], failed: [] }
  }
  const listed = await remote.listLocalExpertPackages()
  if (!listed.ok) {
    throw new Error(marketErrorMessage(listed.error, '无法读取本地专家安装包状态'))
  }
  const candidates = selectLocalExpertPackageUpdates(agents, listed.value.packages)
  const updated: LocalExpertPackageSyncUpdate[] = []
  const failed: LocalExpertPackageSyncFailure[] = []
  for (const candidate of candidates) {
    try {
      const localPackage = candidate.agent.localPackage
      if (localPackage === undefined || !hasDownloadableLocalPackage(localPackage)) {
        throw new Error('该专家尚未上传可下载的本地安装包')
      }
      const driveUri = localPackageDriveUri(localPackage)
      const archiveUrl = driveUri !== undefined
        ? await options.resolveArchiveUrl(driveUri)
        : directArchiveUrl(localPackage.archiveRef)
      if (archiveUrl === undefined) throw new Error('该专家尚未上传可下载的本地安装包')
      const descriptor = buildLocalExpertPackageDescriptor(candidate.agent, archiveUrl)
      const result = await remote.installLocalExpertPackage(descriptor)
      if (!result.ok) throw new Error(marketErrorMessage(result.error, '本地专家安装包更新失败'))
      updated.push({
        agentId: candidate.agentId,
        slug: candidate.slug,
        name: candidate.name,
        version: result.value.installedVersion || candidate.version,
        previousVersion: candidate.previousVersion,
        reason: candidate.reason,
      })
    } catch (error: unknown) {
      const reason = marketErrorMessage(error)
      failed.push({
        agentId: candidate.agentId,
        slug: candidate.slug,
        name: candidate.name,
        version: candidate.version,
        reason: reason === '' ? 'unknown error' : reason,
      })
      options.log?.(`local expert package sync failed for ${candidate.agentId}`, error)
    }
  }
  return { updated, failed }
}
