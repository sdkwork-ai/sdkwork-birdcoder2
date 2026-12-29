import { describe, expect, it } from 'vitest'
import type { SkillCatalogArtifact, SkillCatalogSource } from '../src/client/skillArtifacts.ts'
import {
  orderInstallableArtifacts, skillCatalogKey,
} from '../src/client/skillArtifacts.ts'

function artifact(
  id: string,
  source: SkillCatalogSource,
  overrides: Partial<SkillCatalogArtifact> = {},
): SkillCatalogArtifact {
  return {
    id,
    uuid: `uuid-${id}`,
    tenantId: 'tenant',
    packageId: 'package-alpha',
    versionLabel: '1.0.0',
    source,
    invocationKind: 'local-workflow',
    entrypoint: 'SKILL.md',
    inputSchema: {},
    outputSchema: {},
    configSchema: {},
    defaultConfig: {},
    status: 'published',
    capabilityKeys: [],
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  } as SkillCatalogArtifact
}

const zip: SkillCatalogSource = {
  kind: 'drive_file',
  driveUri: 'drive://spaces/space/nodes/node-zip',
  checksumSha256: 'a'.repeat(64),
}
const git: SkillCatalogSource = {
  kind: 'git',
  repositoryUrl: 'https://example.com/skills.git',
  repositoryPath: 'skills/alpha',
}
const directory: SkillCatalogSource = {
  kind: 'drive_directory',
  driveUri: 'drive://spaces/space/nodes/node-dir',
}
const upload: SkillCatalogSource = {
  kind: 'upload',
  storageKey: `${'b'.repeat(64)}.zip`,
  checksumSha256: 'b'.repeat(64),
  sizeBytes: '1024',
}

describe('skill artifact ordering', () => {
  it('tries ZIP sources before Git and a Drive folder for the same release', () => {
    const ordered = orderInstallableArtifacts([
      artifact('directory', directory),
      artifact('git', git),
      artifact('zip', zip),
      artifact('upload', upload),
    ], '1.0.0')
    expect(ordered.map(entry => entry.id)).toEqual(['upload', 'zip', 'git', 'directory'])
  })

  it('leaves drafts and yanked artifacts out of the install path', () => {
    const ordered = orderInstallableArtifacts([
      artifact('draft', git, { status: 'draft' }),
      artifact('yanked', zip, { status: 'yanked' }),
      artifact('published', git),
    ], '1.0.0')
    expect(ordered.map(entry => entry.id)).toEqual(['published'])
  })

  it('prefers the exact catalog revision before a newer label', () => {
    const ordered = orderInstallableArtifacts([
      artifact('newer-git', git, { versionLabel: '2.0.0' }),
      artifact('exact-zip', zip, { versionLabel: '1.0.0' }),
      artifact('exact-git', git, { versionLabel: '1.0.0' }),
    ], '1.0.0')
    expect(ordered.map(entry => entry.id)).toEqual(['exact-zip', 'exact-git', 'newer-git'])
  })

  it('falls back to the newest published label when the catalog revision is not a label', () => {
    const ordered = orderInstallableArtifacts([
      artifact('old', git, { versionLabel: '1.0.9' }),
      artifact('new', zip, { versionLabel: '1.0.10' }),
    ], '1')
    expect(ordered.map(entry => entry.id)).toEqual(['new', 'old'])
  })

  it('derives one stable local catalog key from the package id', () => {
    expect(skillCatalogKey({ id: 'skill-alpha', packageId: 'package-alpha' }))
      .toBe('sdkwork-skills:package-alpha')
    expect(skillCatalogKey({ id: 'skill-alpha', packageId: '  ' }))
      .toBe('sdkwork-skills:skill-alpha')
  })
})
