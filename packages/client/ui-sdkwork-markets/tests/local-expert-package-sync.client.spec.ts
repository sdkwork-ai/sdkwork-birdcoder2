import { describe, expect, it, vi } from 'vitest'
import {
  autoSyncLocalExpertPackages,
  selectLocalExpertPackageUpdates,
  type LocalExpertPackagesRemote,
  type MineExpertsLocalPackageState,
} from '../src/client/localExpertPackage.ts'
import { toSummonableManagedAgent, type ManagedAgentRecord, type SummonableManagedAgent } from '../src/client/managedAgents.ts'

function localAgent(slug: string, version: string, overrides: {
    checksum?: string
    driveUri?: string | null
    archiveRef?: string
  } = {}): SummonableManagedAgent {
  const record: ManagedAgentRecord = {
    agentId: `agent.expert.${slug}`,
    displayName: `本地专家 ${slug}`,
    description: '本地运行专家',
    status: 'active',
    manifest: {
      agent_kind: 'local-execution',
      runtime: { family: 'harness', engine: 'openclaw', protocol: 'harness.agent.runtime.v1' },
      expert: { slug, division_code: 'specialized' },
      distribution: {
        kind: 'archive',
        format: 'zip',
        ...(overrides.driveUri === null ? {} : { driveUri: overrides.driveUri ?? `drive://spaces/space-1/nodes/node-${slug}` }),
        ...(overrides.archiveRef === undefined ? {} : { archiveRef: overrides.archiveRef }),
        fileName: `${slug}-${version}.zip`,
        sizeBytes: 2048,
        checksum: overrides.checksum ?? 'a'.repeat(64),
        version,
        entrypoint: 'openclaw/manifest.json',
      },
    },
  }
  const agent = toSummonableManagedAgent(record)
  if (agent === undefined) throw new Error('fixture agent must be valid')
  return agent
}

function installedState(
  slug: string,
  activeVersion: string | null,
  options: {
    lastSyncedVersion?: string | null
    versions?: readonly { version: string; checksum?: string }[]
  } = {},
): MineExpertsLocalPackageState {
  const versions = options.versions ?? (activeVersion === null ? [] : [{ version: activeVersion, checksum: 'a'.repeat(64) }])
  return {
    agentId: `agent.expert.${slug}`,
    slug,
    engine: 'openclaw',
    activeVersion,
    ...(options.lastSyncedVersion === undefined ? {} : { lastSyncedVersion: options.lastSyncedVersion }),
    versions: versions.map(item => ({
      version: item.version,
      engine: 'openclaw',
      entrypoint: 'openclaw/manifest.json',
      installedAt: '2026-12-20T00:00:00.000Z',
      ...(item.checksum === undefined ? {} : { checksum: item.checksum }),
      files: 2,
      bytes: 2048,
    })),
  }
}

describe('selectLocalExpertPackageUpdates', () => {
  it('selects a newer published version for an installed package', () => {
    const agent = localAgent('local-reviewer', '2.0.0')
    const updates = selectLocalExpertPackageUpdates(
      [agent],
      [installedState('local-reviewer', '1.0.0', { lastSyncedVersion: '1.0.0' })],
    )
    expect(updates).toHaveLength(1)
    expect(updates[0]).toMatchObject({
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      version: '2.0.0',
      previousVersion: '1.0.0',
      reason: 'newer-version',
    })
  })

  it('honors an explicit rollback pin until another version is published', () => {
    const pinned = localAgent('local-reviewer', '2.0.0')
    expect(selectLocalExpertPackageUpdates(
      [pinned],
      [installedState('local-reviewer', '1.0.0', { lastSyncedVersion: '2.0.0' })],
    )).toEqual([])

    const next = localAgent('local-reviewer', '2.1.0')
    const updates = selectLocalExpertPackageUpdates(
      [next],
      [installedState('local-reviewer', '1.0.0', { lastSyncedVersion: '2.0.0' })],
    )
    expect(updates.map(item => item.version)).toEqual(['2.1.0'])
  })

  it('selects a republished archive whose checksum changed under the same version', () => {
    const changed = localAgent('local-reviewer', '1.0.0', { checksum: 'b'.repeat(64) })
    const updates = selectLocalExpertPackageUpdates(
      [changed],
      [installedState('local-reviewer', '1.0.0', {
        lastSyncedVersion: '1.0.0',
        versions: [{ version: '1.0.0', checksum: 'a'.repeat(64) }],
      })],
    )
    expect(updates).toHaveLength(1)
    expect(updates[0]?.reason).toBe('changed-archive')

    const same = localAgent('local-reviewer', '1.0.0', { checksum: 'a'.repeat(64) })
    expect(selectLocalExpertPackageUpdates(
      [same],
      [installedState('local-reviewer', '1.0.0', {
        lastSyncedVersion: '1.0.0',
        versions: [{ version: '1.0.0', checksum: 'a'.repeat(64) }],
      })],
    )).toEqual([])
  })

  it('skips first installs, downgrades, and records without a Drive archive', () => {
    const newer = localAgent('local-reviewer', '2.0.0')
    const archivedOlder = localAgent('local-reviewer', '1.0.0')
    expect(selectLocalExpertPackageUpdates([newer], [])).toEqual([])
    expect(selectLocalExpertPackageUpdates(
      [archivedOlder],
      [installedState('local-reviewer', '2.0.0', { lastSyncedVersion: '2.0.0' })],
    )).toEqual([])
    const withDrive = localAgent('local-reviewer', '2.0.0')
    const { driveUri: _driveUri, ...packageWithoutDrive } = withDrive.localPackage!
    const withoutDrive = { ...withDrive, localPackage: packageWithoutDrive }
    expect(selectLocalExpertPackageUpdates(
      [withoutDrive],
      [installedState('local-reviewer', '1.0.0', { lastSyncedVersion: '1.0.0' })],
    )).toEqual([])
  })
})

describe('autoSyncLocalExpertPackages', () => {
  it('installs a saved archiveRef URL when the distribution has no Drive locator', async () => {
    const agent = localAgent('local-reviewer', '2.0.0', {
      driveUri: null,
      archiveRef: 'https://cdn.example.com/reviewer-2.0.0.zip',
    })
    const updates = selectLocalExpertPackageUpdates(
      [agent],
      [installedState('local-reviewer', '1.0.0', { lastSyncedVersion: '1.0.0' })],
    )
    expect(updates).toHaveLength(1)
    const packages = vi.fn(async () => ({
      ok: true as const,
      value: {
        packages: [installedState('local-reviewer', '1.0.0', { lastSyncedVersion: '1.0.0' })],
      },
    }))
    const installLocalExpertPackage = vi.fn(async (descriptor) => ({
      ok: true as const,
      value: {
        package: installedState('local-reviewer', descriptor.version, { lastSyncedVersion: descriptor.version }),
        installedVersion: descriptor.version,
        reused: false,
      },
    }))
    const resolveArchiveUrl = vi.fn()
    const summary = await autoSyncLocalExpertPackages([agent], {
      remote: { listLocalExpertPackages: packages, installLocalExpertPackage },
      resolveArchiveUrl,
    })
    expect(resolveArchiveUrl).not.toHaveBeenCalled()
    expect(installLocalExpertPackage).toHaveBeenCalledWith(expect.objectContaining({
      archiveUrl: 'https://cdn.example.com/reviewer-2.0.0.zip',
      entrypoint: 'openclaw/manifest.json',
    }))
    expect(summary.updated).toHaveLength(1)
  })

  it('resolves the signed archive URL and installs the newer version', async () => {
    let activeVersion = '1.0.0'
    const packages = vi.fn(async () => ({
      ok: true as const,
      value: {
        packages: [installedState('local-reviewer', activeVersion, { lastSyncedVersion: activeVersion })],
      },
    }))
    const installLocalExpertPackage = vi.fn(async (descriptor) => {
      activeVersion = descriptor.version
      return {
        ok: true as const,
        value: {
          package: installedState('local-reviewer', activeVersion, { lastSyncedVersion: activeVersion }),
          installedVersion: descriptor.version,
          reused: false,
        },
      }
    })
    const remote: LocalExpertPackagesRemote = { listLocalExpertPackages: packages, installLocalExpertPackage }
    const resolveArchiveUrl = vi.fn(async () => 'https://drive.example/signed-v2.zip')

    const summary = await autoSyncLocalExpertPackages([localAgent('local-reviewer', '2.0.0')], {
      remote,
      resolveArchiveUrl,
    })

    expect(summary.updated).toEqual([{
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      name: '本地专家 local-reviewer',
      version: '2.0.0',
      previousVersion: '1.0.0',
      reason: 'newer-version',
    }])
    expect(summary.failed).toEqual([])
    expect(resolveArchiveUrl).toHaveBeenCalledWith('drive://spaces/space-1/nodes/node-local-reviewer')
    expect(installLocalExpertPackage).toHaveBeenCalledTimes(1)
    expect(installLocalExpertPackage.mock.calls[0]![0]).toMatchObject({
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      engine: 'openclaw',
      version: '2.0.0',
      entrypoint: 'openclaw/manifest.json',
      fileName: 'local-reviewer-2.0.0.zip',
      archiveUrl: 'https://drive.example/signed-v2.zip',
      checksum: 'a'.repeat(64),
      sizeBytes: 2048,
    })
  })

  it('keeps the previous active version and records a failed update', async () => {
    const state = installedState('local-reviewer', '1.0.0', { lastSyncedVersion: '1.0.0' })
    const remote: LocalExpertPackagesRemote = {
      listLocalExpertPackages: async () => ({ ok: true, value: { packages: [state] } }),
      installLocalExpertPackage: async () => ({ ok: false, error: { message: 'checksum mismatch' } }),
    }
    const log = vi.fn()
    const summary = await autoSyncLocalExpertPackages([localAgent('local-reviewer', '2.0.0')], {
      remote,
      resolveArchiveUrl: async () => 'https://drive.example/signed-v2.zip',
      log,
    })
    expect(summary.updated).toEqual([])
    expect(summary.failed).toEqual([{
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      name: '本地专家 local-reviewer',
      version: '2.0.0',
      reason: 'checksum mismatch',
    }])
    expect(state.activeVersion).toBe('1.0.0')
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('reads a nested ProblemDetail and its field errors as the failed update reason', async () => {
    const state = installedState('local-reviewer', '1.0.0', { lastSyncedVersion: '1.0.0' })
    const remote: LocalExpertPackagesRemote = {
      listLocalExpertPackages: async () => ({ ok: true, value: { packages: [state] } }),
      installLocalExpertPackage: async () => ({
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          problem: {
            status: 422,
            code: 40001,
            title: 'Validation failed',
            detail: 'The package manifest is incomplete.',
            errors: [{ field: 'entrypoint', message: 'is required' }],
          },
        },
      }),
    }
    const summary = await autoSyncLocalExpertPackages([localAgent('local-reviewer', '2.0.0')], {
      remote,
      resolveArchiveUrl: async () => 'https://drive.example/signed-v2.zip',
    })
    expect(summary.updated).toEqual([])
    expect(summary.failed).toEqual([{
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      name: '本地专家 local-reviewer',
      version: '2.0.0',
      reason: 'The package manifest is incomplete. (entrypoint: is required)',
    }])
    expect(state.activeVersion).toBe('1.0.0')
  })

  it('continues updating other packages after one archive fails to resolve', async () => {
    const packages = [
      installedState('first-expert', '1.0.0', { lastSyncedVersion: '1.0.0' }),
      installedState('second-expert', '1.0.0', { lastSyncedVersion: '1.0.0' }),
    ]
    const installed: string[] = []
    const remote: LocalExpertPackagesRemote = {
      listLocalExpertPackages: async () => ({ ok: true, value: { packages } }),
      installLocalExpertPackage: async (descriptor) => {
        installed.push(descriptor.agentId)
        return {
          ok: true,
          value: {
            package: installedState(descriptor.slug, descriptor.version),
            installedVersion: descriptor.version,
            reused: false,
          },
        }
      },
    }
    const summary = await autoSyncLocalExpertPackages(
      [localAgent('first-expert', '2.0.0'), localAgent('second-expert', '2.0.0')],
      {
        remote,
        resolveArchiveUrl: async (driveUri) => {
          if (driveUri.endsWith('node-first-expert')) throw new Error('Drive download URL unavailable')
          return 'https://drive.example/second.zip'
        },
      },
    )
    expect(summary.failed.map(item => item.agentId)).toEqual(['agent.expert.first-expert'])
    expect(summary.updated.map(item => item.agentId)).toEqual(['agent.expert.second-expert'])
    expect(installed).toEqual(['agent.expert.second-expert'])
  })

  it('does nothing when the Host package Remote is not mounted', async () => {
    const summary = await autoSyncLocalExpertPackages([localAgent('local-reviewer', '2.0.0')], {
      resolveArchiveUrl: async () => 'https://drive.example/unused.zip',
    })
    expect(summary).toEqual({ updated: [], failed: [] })
  })
})
