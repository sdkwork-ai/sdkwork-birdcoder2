/**
 * SDKWork Skills artifacts: stable catalogue identity and install-order policy.
 *
 * An artifact is one immutable release with a source descriptor. A package can
 * carry several artifacts for the same version (a Drive ZIP and a Git checkout,
 * for example), so installation orders every published candidate and lets the
 * caller fall back along that list. The browser still asks the Host to
 * materialize each source; this module owns only the pure selection rules.
 */
import type { SkillArtifactRecord, SkillRecord } from '@sdkwork/skills-app-sdk'

/**
 * The Skills App API also emits uploaded ZIP artifacts; the generated client
 * this checkout links predates that union member, so the local surface states
 * it explicitly.
 */
export interface SkillArtifactUploadSource {
  readonly kind: 'upload'
  readonly storageKey: string
  readonly checksumSha256: string
  readonly sizeBytes?: string | null
}

/** A Skills artifact source with the upload ZIP member included. */
export type SkillCatalogSource = SkillArtifactRecord['source'] | SkillArtifactUploadSource

/** One artifact with the complete source union. */
export type SkillCatalogArtifact = Omit<SkillArtifactRecord, 'source'> & {
  readonly source: SkillCatalogSource
}

/** Compare two version labels segment by segment (`1.0.10` > `1.0.9`). */
export function compareVersionLabels(left: string, right: string): number {
  const split = (value: string): number[] => value.split(/[.+-]/u).map((part) => {
    const numeric = Number.parseInt(part, 10)
    return Number.isNaN(numeric) ? 0 : numeric
  })
  const a = split(left)
  const b = split(right)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0)
    if (difference !== 0) return difference
  }
  return left.localeCompare(right)
}

/** The stable local-ledger identity of one SDKWork Skills marketplace record. */
export function skillCatalogKey(
  skill: Pick<SkillRecord, 'id' | 'packageId'>,
): string {
  const packageId = skill.packageId.trim()
  return `sdkwork-skills:${packageId === '' ? skill.id : packageId}`
}

/** ZIP-first fallback order across the source kinds the installer supports. */
const SOURCE_PRIORITY: Readonly<Record<SkillCatalogSource['kind'], number>> = {
  upload: 0,
  drive_file: 1,
  git: 2,
  drive_directory: 3,
}

/**
 * Order the published artifacts for one marketplace record.
 *
 * The exact catalogue revision wins when present, then the newest label, and
 * for the same release the ZIP-backed sources lead Git, which leads a Drive
 * folder. Every returned item is a candidate: the caller tries them in order
 * and may continue past a source whose download or validation fails.
 * @param artifacts - all artifacts listed for the package.
 * @param version - the skill record's published version label.
 * @returns the ordered candidates; empty when nothing is published.
 */
export function orderInstallableArtifacts(
  artifacts: readonly SkillCatalogArtifact[],
  version: string,
): readonly SkillCatalogArtifact[] {
  const published = artifacts.filter(artifact => artifact.status === 'published')
  const wanted = version.trim()
  return published.slice().sort((left, right) => {
    const leftExact = wanted !== '' && left.versionLabel === wanted
    const rightExact = wanted !== '' && right.versionLabel === wanted
    if (leftExact !== rightExact) return leftExact ? -1 : 1
    const byVersion = compareVersionLabels(right.versionLabel, left.versionLabel)
    if (byVersion !== 0) return byVersion
    return SOURCE_PRIORITY[left.source.kind] - SOURCE_PRIORITY[right.source.kind]
  })
}
