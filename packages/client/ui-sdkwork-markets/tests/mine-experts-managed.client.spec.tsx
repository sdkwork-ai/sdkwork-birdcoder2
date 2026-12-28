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

const agents: ManagedAgentRecord[] = [
  {
    agentId: 'agent.expert.research-analyst',
    displayName: '研究分析师',
    description: '分析研究证据',
    status: 'active',
    manifest: {
      agent_kind: 'conversation',
      runtime: { family: 'rig', engine: 'rig' },
      expert: { slug: 'research-analyst', division_code: 'research' },
    },
    managementProfile: { systemPrompt: '你是研究分析师。' },
  },
  {
    agentId: 'agent.pc.local-coder.abc123',
    displayName: '本地编码助手',
    description: '在本地引擎中运行',
    status: 'draft',
    manifest: {
      agent_kind: 'local-execution',
      runtime: { family: 'harness', engine: 'codex', protocol: 'harness.agent.runtime.v1' },
      distribution: {
        kind: 'archive',
        format: 'zip',
        archiveRef: 'archive.sdkwork.codex-cli',
        version: '1.0.0',
        entrypoint: 'codex/manifest.json',
      },
    },
    managementProfile: {},
  },
  {
    agentId: 'agent.pc.disabled.abc',
    displayName: '停用智能体',
    status: 'disabled',
    manifest: { agent_kind: 'conversation' },
  },
]

afterEach(() => { cleanup() })

describe('MineExpertsPage managed agents', () => {
  it('lists valid conversation and local agents and summons the chosen one', async () => {
    const onSummon = vi.fn<(agent: SummonableManagedAgent) => void>()
    const actions = {
      listMyAgents: vi.fn(async () => ({ items: agents, pageInfo: { hasMore: false } })),
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={onSummon} />,
    )
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-managed-agent]').length).toBe(2)
    })
    const conversation = view.container.querySelector('[data-managed-agent="agent.expert.research-analyst"]') as HTMLElement
    expect(conversation.getAttribute('data-managed-agent')).toBe('agent.expert.research-analyst')
    expect(conversation.textContent).toContain('研究分析师')
    expect(conversation.textContent).toContain('mine.experts.kind.conversation')
    expect(view.container.querySelector('[data-managed-agent="agent.pc.disabled.abc"]')).toBeNull()
    const local = view.container.querySelector('[data-managed-agent="agent.pc.local-coder.abc123"]') as HTMLElement
    expect(local.textContent).toContain('mine.experts.kind.local-execution')
    expect(local.textContent).toContain('codex')

    fireEvent.click(view.getByRole('button', { name: 'mine.experts.summonAria(研究分析师)' }))
    expect(onSummon).toHaveBeenCalledTimes(1)
    expect(onSummon.mock.calls[0]![0]).toMatchObject({
      slug: 'research-analyst',
      agentId: 'agent.expert.research-analyst',
      agentKind: 'conversation',
    })
  })

  it('follows pageInfo.hasMore past a batch the server capped below the requested size', async () => {
    const listMyAgents = vi.fn()
      .mockResolvedValueOnce({
        items: [agents[0]],
        pageInfo: { hasMore: true, totalItems: '2' },
      })
      .mockResolvedValueOnce({
        items: [agents[1]],
        pageInfo: { hasMore: false, totalItems: '2' },
      })
    const view = render(
      <MineExpertsPage
        t={t}
        dispatchPrompt={vi.fn()}
        onBack={vi.fn()}
        actions={{ listMyAgents }}
        onSummon={vi.fn()}
      />,
    )
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-managed-agent]').length).toBe(2)
    })
    expect(listMyAgents).toHaveBeenCalledTimes(2)
    expect(listMyAgents.mock.calls[1]![0]).toMatchObject({ page: 2 })
    expect(view.container.querySelector('[data-managed-agent="agent.pc.local-coder.abc123"]')).not.toBeNull()
  })

  it('filters the roster by the header search field', async () => {
    const actions = {
      listMyAgents: vi.fn(async () => ({ items: agents })),
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={vi.fn()} />,
    )
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-managed-agent]').length).toBe(2)
    })
    const search = view.getByRole('searchbox', { name: 'mine.experts.search' }) as HTMLInputElement
    fireEvent.change(search, { target: { value: '本地' } })
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-managed-agent]').length).toBe(1)
    })
    expect(view.container.querySelector('[data-managed-agent="agent.pc.local-coder.abc123"]')).not.toBeNull()
  })

  it('shows the load failure with a retry control', async () => {
    const actions = {
      listMyAgents: vi.fn()
        .mockRejectedValueOnce(new Error('gateway down'))
        .mockResolvedValueOnce({ items: [agents[0]] }),
    }
    const view = render(
      <MineExpertsPage t={t} dispatchPrompt={vi.fn()} onBack={vi.fn()} actions={actions} onSummon={vi.fn()} />,
    )
    await waitFor(() => {
      expect(view.container.querySelector('[data-mine-experts-error]')).not.toBeNull()
    })
    expect(view.container.querySelector('[data-mine-experts-error]')!.textContent)
      .toContain('mine.experts.loadFailed(gateway down)')
    fireEvent.click(view.getByRole('button', { name: 'mine.experts.retry' }))
    await waitFor(() => {
      expect(view.container.querySelectorAll('[data-managed-agent]').length).toBe(1)
    })
  })
})
