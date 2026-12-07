// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import type { SkillhubInstalledSkill } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import { InstalledSkillsView } from '../src/client/InstalledSkillsView.tsx'
import type { MarketsKey } from '../src/client/locales.ts'

/**
 * The templates the assertions read, so a placeholder becomes the fact the
 * reader sees instead of the raw key. Every other key renders verbatim.
 */
const TEMPLATES: Partial<Record<MarketsKey, string>> = {
  'skills.installed.selected': '{count} selected',
  'skills.installed.summary': '{enabled} of {total} enabled',
  'skills.installed.selectRow': 'Select {name}',
  'skills.installed.noMatch': 'No installed skill matches "{query}"',
}

/** The test translate seat. */
const t = (key: MarketsKey, params?: Record<string, unknown>): string => {
  const template = TEMPLATES[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => {
    const value = params[name]
    return value === undefined ? `{${name}}` : typeof value === 'string' ? value : JSON.stringify(value)
  })
}

function installed(overrides: Partial<SkillhubInstalledSkill> = {}): SkillhubInstalledSkill {
  return {
    id: 'demo--alpha',
    namespace: 'demo',
    slug: 'alpha',
    packageKey: 'skillhub.demo.alpha',
    version: '1.0.0',
    enabled: true,
    directory: '/skills/alpha',
    files: 3,
    bytes: 100,
    installedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function view(overrides: Partial<Parameters<typeof InstalledSkillsView>[0]> = {}) {
  const props = {
    entries: [installed()],
    t,
    onSetEnabled: vi.fn<(entries: readonly SkillhubInstalledSkill[], enabled: boolean) => void>(),
    onUninstall: vi.fn<(entries: readonly SkillhubInstalledSkill[]) => void>(),
    onBack: vi.fn(),
    busy: false,
    pendingIds: [] as readonly string[],
    ...overrides,
  }
  return { props, ...render(<InstalledSkillsView {...props} />) }
}

/** Every row the view drew. */
function rows(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll('[data-installed-skill]')) as HTMLElement[]
}

afterEach(() => { cleanup() })

describe('InstalledSkillsView', () => {
  it('lists what is installed, grouped by where the files came from', () => {
    const { container, getByText } = view({
      entries: [
        installed({ id: 'demo--alpha', slug: 'alpha' }),
        installed({ id: 'local--picked', slug: 'picked', packageKey: '', version: '' }),
      ],
    })
    expect(rows(container)).toHaveLength(2)
    // A local package is not a lesser row: it groups under its own origin
    // rather than disappearing or pretending to be a market record.
    expect(getByText('skills.installed.group.market')).toBeTruthy()
    expect(getByText('skills.installed.group.local')).toBeTruthy()
    expect(getByText('picked')).toBeTruthy()
  })

  it('states enabled and disabled rows honestly', () => {
    const { container } = view({
      entries: [
        installed({ id: 'demo--alpha', enabled: true }),
        installed({ id: 'demo--beta', slug: 'beta', enabled: false }),
      ],
    })
    const [alpha, beta] = rows(container)
    expect(alpha?.getAttribute('data-enabled')).toBe('on')
    expect(beta?.getAttribute('data-enabled')).toBe('off')
  })

  it('toggles one row through its switch', () => {
    const { container, props } = view()
    const switchButton = within(rows(container)[0]!).getByRole('switch')
    fireEvent.click(switchButton)
    expect(props.onSetEnabled).toHaveBeenCalledTimes(1)
    expect(props.onSetEnabled).toHaveBeenCalledWith([expect.objectContaining({ id: 'demo--alpha' })], false)
  })

  it('searches the installed list by name and directory', () => {
    const { container, getByRole } = view({
      entries: [
        installed({ id: 'demo--alpha', slug: 'alpha' }),
        installed({ id: 'demo--beta', slug: 'beta' }),
      ],
    })
    fireEvent.change(getByRole('searchbox'), { target: { value: 'bet' } })
    expect(rows(container)).toHaveLength(1)
    expect(rows(container)[0]?.getAttribute('data-installed-skill')).toBe('demo--beta')

    fireEvent.change(getByRole('searchbox'), { target: { value: 'nothing matches' } })
    expect(rows(container)).toHaveLength(0)
  })

  it('hides the batch bar until batch mode is entered', () => {
    const { container, getByRole, queryByRole } = view()
    expect(container.querySelector('[data-installed-batch-bar]')).toBeNull()
    fireEvent.click(getByRole('button', { name: 'skills.installed.batch' }))
    expect(container.querySelector('[data-installed-batch-bar]')).not.toBeNull()
    expect(queryByRole('button', { name: 'skills.installed.batch' })).toBeNull()
    expect(getByRole('button', { name: 'skills.installed.batchExit' })).toBeTruthy()
  })

  it('batch-enables only the rows that were ticked', () => {
    const { container, getByRole, props } = view({
      entries: [
        installed({ id: 'demo--alpha', slug: 'alpha', enabled: false }),
        installed({ id: 'demo--beta', slug: 'beta', enabled: false }),
        installed({ id: 'demo--gamma', slug: 'gamma', enabled: false }),
      ],
    })
    fireEvent.click(getByRole('button', { name: 'skills.installed.batch' }))
    fireEvent.click(getByRole('checkbox', { name: 'Select alpha' }))

    // The three verbs act on the selection, never on the whole list.
    fireEvent.click(getByRole('button', { name: 'skills.catalog.enable' }))
    expect(props.onSetEnabled).toHaveBeenCalledTimes(1)
    expect(props.onSetEnabled).toHaveBeenCalledWith([expect.objectContaining({ id: 'demo--alpha' })], true)
    // A finished batch clears the selection, so the next one starts clean.
    expect(container.textContent).toContain('0 selected')
  })

  it('batch-disables every visible row through select-all', () => {
    const onSetEnabled = vi.fn<(entries: readonly SkillhubInstalledSkill[], enabled: boolean) => void>()
    const { getByRole } = view({
      onSetEnabled,
      entries: [
        installed({ id: 'demo--alpha', slug: 'alpha' }),
        installed({ id: 'demo--beta', slug: 'beta' }),
      ],
    })
    fireEvent.click(getByRole('button', { name: 'skills.installed.batch' }))
    fireEvent.click(getByRole('checkbox', { name: 'skills.installed.selectAll' }))
    fireEvent.click(getByRole('button', { name: 'skills.catalog.disable' }))
    expect(onSetEnabled).toHaveBeenCalledTimes(1)
    const [entries, enabled] = onSetEnabled.mock.calls[0]!
    expect(entries.map(entry => entry.id)).toEqual(['demo--alpha', 'demo--beta'])
    expect(enabled).toBe(false)
  })

  it('arms the batch uninstall before anything is removed', () => {
    const { getByRole, props } = view()
    fireEvent.click(getByRole('button', { name: 'skills.installed.batch' }))
    fireEvent.click(getByRole('checkbox', { name: 'skills.installed.selectAll' }))

    // First press only arms: a batch uninstall is destructive and must not run
    // on one stray click.
    fireEvent.click(getByRole('button', { name: 'skills.catalog.uninstall' }))
    expect(props.onUninstall).not.toHaveBeenCalled()
    expect(getByRole('button', { name: 'skills.catalog.confirmUninstall' })).toBeTruthy()

    fireEvent.click(getByRole('button', { name: 'skills.catalog.confirmUninstall' }))
    expect(props.onUninstall).toHaveBeenCalledTimes(1)
    expect(props.onUninstall).toHaveBeenCalledWith([expect.objectContaining({ id: 'demo--alpha' })])
  })

  it('disables the batch verbs with an empty selection', () => {
    const { getByRole } = view({
      entries: [installed({ id: 'demo--alpha' }), installed({ id: 'demo--beta', slug: 'beta' })],
    })
    fireEvent.click(getByRole('button', { name: 'skills.installed.batch' }))
    expect((getByRole('button', { name: 'skills.catalog.enable' }) as HTMLButtonElement).disabled).toBe(true)
    expect((getByRole('button', { name: 'skills.catalog.disable' }) as HTMLButtonElement).disabled).toBe(true)
    expect((getByRole('button', { name: 'skills.catalog.uninstall' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('inerts the per-row switch while a batch is being composed', () => {
    const { container, getByRole } = view()
    fireEvent.click(getByRole('button', { name: 'skills.installed.batch' }))
    // One press must never mean both "choose" and "toggle".
    expect((within(rows(container)[0]!).getByRole('switch') as HTMLButtonElement).disabled).toBe(true)
  })

  it('drops a selection whose row left the list', () => {
    const entries = [installed({ id: 'demo--alpha' }), installed({ id: 'demo--beta', slug: 'beta' })]
    const { rerender, getByRole, container } = render(
      <InstalledSkillsView
        entries={entries}
        t={t}
        onSetEnabled={vi.fn()}
        onUninstall={vi.fn()}
        onBack={vi.fn()}
        busy={false}
        pendingIds={[]}
      />,
    )
    fireEvent.click(getByRole('button', { name: 'skills.installed.batch' }))
    fireEvent.click(getByRole('checkbox', { name: 'skills.installed.selectAll' }))
    expect(container.textContent).toContain('2 selected')

    // The other surface removed one row; the selection must not address it.
    rerender(
      <InstalledSkillsView
        entries={[installed({ id: 'demo--alpha' })]}
        t={t}
        onSetEnabled={vi.fn()}
        onUninstall={vi.fn()}
        onBack={vi.fn()}
        busy={false}
        pendingIds={[]}
      />,
    )
    expect(container.textContent).toContain('1 selected')
    expect(container.textContent).not.toContain('2 selected')
  })

  it('offers the way back and the way to the market when nothing is installed', () => {
    const { getByRole, props } = view({ entries: [] })
    fireEvent.click(getByRole('button', { name: 'skills.installed.back' }))
    expect(props.onBack).toHaveBeenCalledTimes(1)
    fireEvent.click(getByRole('button', { name: 'skills.installed.browse' }))
    expect(props.onBack).toHaveBeenCalledTimes(2)
    // Nothing to batch over, so the mode cannot be entered.
    expect((getByRole('button', { name: 'skills.installed.batch' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
