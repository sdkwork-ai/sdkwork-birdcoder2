// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MineExpertsPage } from '../src/client/MineExpertsPage.tsx'
import type { ManagedAgentRecord, SummonableManagedAgent } from '../src/client/managedAgents.ts'

vi.mock('../src/client/expertsHost.tsx', () => ({
  useExpertsCreateConfigured: () => false,
  ExpertsCreateDialog: () => <div data-experts-dialog="" />,
  ExpertsCreateEditor: () => <div data-experts-editor="" />,
}))

const t = ((key: string, params?: Record<string, unknown>) => (
  params === undefined ? key : `${key}(${Object.values(params).join(',')})`
)) as Parameters<typeof MineExpertsPage>[0]['t']

function localAgent(version: string): ManagedAgentRecord {
  return {
    agentId: 'agent.expert.local-reviewer',
    displayName: '本地合同审查专家',
    description: '在本地检查合同风险',
    status: 'active',
    manifest: {
      agent_kind: 'local-execution',
      runtime: { family: 'harness', engine: 'openclaw', protocol: 'harness.agent.runtime.v1' },
      expert: { slug: 'local-reviewer', division_code: 'legal' },
      distribution: {
        kind: 'archive',
        format: 'zip',
        driveUri: 'drive://spaces/space-1/nodes/node-1',
        fileName: 'local-reviewer.zip',
        sizeBytes: '2048',
        checksum: 'a'.repeat(64),
        version,
        entrypoint: 'openclaw/manifest.json',
        installMode: 'extract',
      },
    },
    managementProfile: { executionRoute: 'host' },
  }
}

afterEach(() => { cleanup() })

describe('MineExpertsPage local expert packages', () => {
  it('downloads an uninstalled package and reflects the activated version', async () => {
    let activeVersion: string | null = null
    const installLocalExpertPackage = vi.fn(async (_agent: SummonableManagedAgent) => {
      activeVersion = '2.0.0'
      return { installedVersion: '2.0.0' }
    })
    const actions = {
      listMyAgents: vi.fn(async () => ({ items: [localAgent('2.0.0')], pageInfo: { hasMore: false } })),
      listLocalExpertPackages: vi.fn(async () => ({
        packages: activeVersion === null
          ? []
          : [{
            agentId: 'agent.expert.local-reviewer',
            slug: 'local-reviewer',
            engine: 'openclaw',
            activeVersion,
            versions: [{
              version: activeVersion,
              engine: 'openclaw',
              entrypoint: 'openclaw/manifest.json',
              installedAt: '2026-12-28T00:00:00.000Z',
              files: 2,
              bytes: 2048,
            }],
          }],
      })),
      installLocalExpertPackage,
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={vi.fn()} />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-managed-agent="agent.expert.local-reviewer"]')).not.toBeNull()
    })
    const row = view.container.querySelector('[data-managed-agent="agent.expert.local-reviewer"]') as HTMLElement
    expect(row.textContent).toContain('mine.experts.package.version(2.0.0)')
    const download = row.querySelector('[data-local-package-action="download"]') as HTMLButtonElement
    expect(download).not.toBeNull()
    expect(download.disabled).toBe(false)
    fireEvent.click(download)

    await waitFor(() => expect(installLocalExpertPackage).toHaveBeenCalledTimes(1))
    expect(installLocalExpertPackage.mock.calls[0]![0].localPackage).toMatchObject({
      version: '2.0.0',
      driveUri: 'drive://spaces/space-1/nodes/node-1',
      entrypoint: 'openclaw/manifest.json',
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts-package-notice="success"]')).not.toBeNull()
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-local-package-action="installed"]')).not.toBeNull()
    })
    const installed = view.container.querySelector('[data-local-package-action="installed"]') as HTMLButtonElement
    expect(installed.disabled).toBe(true)
    expect(view.container.textContent).toContain('mine.experts.package.active(2.0.0)')
  })

  it('offers an upgrade when the published package version is newer than the installed one', async () => {
    const installLocalExpertPackage = vi.fn(async () => ({ installedVersion: '2.1.0' }))
    const actions = {
      listMyAgents: vi.fn(async () => ({ items: [localAgent('2.1.0')], pageInfo: { hasMore: false } })),
      listLocalExpertPackages: vi.fn(async () => ({
        packages: [{
          agentId: 'agent.expert.local-reviewer',
          slug: 'local-reviewer',
          engine: 'openclaw',
          activeVersion: '1.5.0',
          versions: [{
            version: '1.5.0',
            engine: 'openclaw',
            entrypoint: 'openclaw/manifest.json',
            installedAt: '2026-12-20T00:00:00.000Z',
            files: 2,
            bytes: 1024,
          }],
        }],
      })),
      installLocalExpertPackage,
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={vi.fn()} />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-local-package-action="upgrade"]')).not.toBeNull()
    })
    const upgrade = view.container.querySelector('[data-local-package-action="upgrade"]') as HTMLButtonElement
    expect(upgrade.textContent).toBe('mine.experts.package.upgrade')
    fireEvent.click(upgrade)
    await waitFor(() => expect(installLocalExpertPackage).toHaveBeenCalledTimes(1))
  })

  it('reports a failed package download without claiming the version changed', async () => {
    const actions = {
      listMyAgents: vi.fn(async () => ({ items: [localAgent('2.0.0')], pageInfo: { hasMore: false } })),
      listLocalExpertPackages: vi.fn(async () => ({ packages: [] })),
      installLocalExpertPackage: vi.fn(async () => { throw new Error('checksum mismatch') }),
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={vi.fn()} />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-local-package-action="download"]')).not.toBeNull()
    })
    fireEvent.click(view.container.querySelector('[data-local-package-action="download"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts-package-notice="error"]')).not.toBeNull()
    })
    expect(view.container.querySelector('[data-mine-experts-package-notice="error"]')!.textContent)
      .toContain('mine.experts.package.failed(本地合同审查专家,checksum mismatch)')
    expect(view.container.querySelector('[data-local-package-action="download"]')).not.toBeNull()
  })

  it('lists installed package versions and switches the active version', async () => {
    let activeVersion = '2.0.0'
    const packageState = () => ({
      agentId: 'agent.expert.local-reviewer',
      slug: 'local-reviewer',
      engine: 'openclaw',
      activeVersion,
      lastSyncedVersion: '2.0.0',
      versions: [
        {
          version: '2.0.0',
          engine: 'openclaw',
          entrypoint: 'openclaw/manifest.json',
          installedAt: '2026-12-28T00:00:00.000Z',
          checksum: 'a'.repeat(64),
          files: 2,
          bytes: 2048,
        },
        {
          version: '1.0.0',
          engine: 'openclaw',
          entrypoint: 'openclaw/manifest.json',
          installedAt: '2026-12-20T00:00:00.000Z',
          checksum: 'b'.repeat(64),
          files: 2,
          bytes: 1024,
        },
      ],
    })
    const activateLocalExpertPackage = vi.fn(async (_agent: SummonableManagedAgent, version: string) => {
      activeVersion = version
      return { activeVersion: version }
    })
    const actions = {
      listMyAgents: vi.fn(async () => ({ items: [localAgent('2.0.0')], pageInfo: { hasMore: false } })),
      listLocalExpertPackages: vi.fn(async () => ({ packages: [packageState()] })),
      activateLocalExpertPackage,
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={vi.fn()} />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-local-package-version-option="1.0.0"]')).not.toBeNull()
    })
    const activeOption = view.container.querySelector('[data-local-package-version-option="2.0.0"]') as HTMLButtonElement
    expect(activeOption.disabled).toBe(true)
    expect(activeOption.getAttribute('data-local-package-version-active')).toBe('true')
    const olderOption = view.container.querySelector('[data-local-package-version-option="1.0.0"]') as HTMLButtonElement
    expect(olderOption.disabled).toBe(false)
    expect(olderOption.textContent).toBe('mine.experts.package.activate(1.0.0)')
    fireEvent.click(olderOption)

    await waitFor(() => expect(activateLocalExpertPackage).toHaveBeenCalledTimes(1))
    expect(activateLocalExpertPackage.mock.calls[0]![1]).toBe('1.0.0')
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts-package-notice="success"]')!.textContent)
        .toBe('mine.experts.package.activated(1.0.0)')
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-local-package-version-option="1.0.0"]')!
        .getAttribute('data-local-package-version-active')).toBe('true')
    })
    expect(view.container.textContent).toContain('mine.experts.package.active(1.0.0)')
  })

  it('auto-syncs a newer published package version and refreshes the active state', async () => {
    let activeVersion = '1.0.0'
    const listLocalExpertPackages = vi.fn(async () => ({
      packages: [{
        agentId: 'agent.expert.local-reviewer',
        slug: 'local-reviewer',
        engine: 'openclaw',
        activeVersion,
        lastSyncedVersion: activeVersion,
        versions: [{
          version: activeVersion,
          engine: 'openclaw',
          entrypoint: 'openclaw/manifest.json',
          installedAt: '2026-12-20T00:00:00.000Z',
          files: 2,
          bytes: 1024,
        }],
      }],
    }))
    const syncLocalExpertPackages = vi.fn(async (_agents: readonly SummonableManagedAgent[]) => {
      activeVersion = '2.0.0'
      return {
        updated: [{
          agentId: 'agent.expert.local-reviewer',
          slug: 'local-reviewer',
          name: '本地合同审查专家',
          version: '2.0.0',
          previousVersion: '1.0.0',
          reason: 'newer-version' as const,
        }],
        failed: [],
      }
    })
    const actions = {
      listMyAgents: vi.fn(async () => ({ items: [localAgent('2.0.0')], pageInfo: { hasMore: false } })),
      listLocalExpertPackages,
      syncLocalExpertPackages,
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={vi.fn()} />,
    )
    await waitFor(() => expect(syncLocalExpertPackages).toHaveBeenCalledTimes(1))
    expect(syncLocalExpertPackages.mock.calls[0]![0].map(agent => agent.agentId))
      .toEqual(['agent.expert.local-reviewer'])
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts-package-notice="success"]')!.textContent)
        .toBe('mine.experts.package.autoSynced(1)')
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-managed-agent="agent.expert.local-reviewer"]')!.textContent)
        .toContain('mine.experts.package.active(2.0.0)')
    })
    expect(view.container.querySelector('[data-local-package-action="installed"]')).not.toBeNull()
  })

  it('reports auto-sync failures while keeping the previous active version available', async () => {
    const actions = {
      listMyAgents: vi.fn(async () => ({ items: [localAgent('2.0.0')], pageInfo: { hasMore: false } })),
      listLocalExpertPackages: vi.fn(async () => ({
        packages: [{
          agentId: 'agent.expert.local-reviewer',
          slug: 'local-reviewer',
          engine: 'openclaw',
          activeVersion: '1.0.0',
          lastSyncedVersion: '1.0.0',
          versions: [{
            version: '1.0.0',
            engine: 'openclaw',
            entrypoint: 'openclaw/manifest.json',
            installedAt: '2026-12-20T00:00:00.000Z',
            files: 2,
            bytes: 1024,
          }],
        }],
      })),
      syncLocalExpertPackages: vi.fn(async () => ({
        updated: [],
        failed: [{
          agentId: 'agent.expert.local-reviewer',
          slug: 'local-reviewer',
          name: '本地合同审查专家',
          version: '2.0.0',
          reason: 'network down',
        }],
      })),
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={vi.fn()} />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts-package-notice="error"]')).not.toBeNull()
    })
    expect(view.container.querySelector('[data-mine-experts-package-notice="error"]')!.textContent)
      .toBe('mine.experts.package.autoSyncFailed(本地合同审查专家: network down)')
    expect(view.container.textContent).toContain('mine.experts.package.active(1.0.0)')
    expect(view.container.querySelector('[data-local-package-action="upgrade"]')).not.toBeNull()
  })
})
