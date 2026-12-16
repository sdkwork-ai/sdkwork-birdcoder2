// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { SkillhubInstalledSkill } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import { InstalledSkillsView, type InstalledSkillItem } from '../src/client/InstalledSkillsView.tsx'
import type { MarketsKey } from '../src/client/locales.ts'

/**
 * The templates the assertions read, so a placeholder becomes the fact the
 * reader sees instead of the raw key. Every other key renders verbatim.
 */
const TEMPLATES: Partial<Record<MarketsKey, string>> = {
  'skills.installed.titleCount': 'Installed skills ({count})',
  'skills.installed.selected': '{count} selected',
  'skills.installed.selectRow': 'Select {name}',
  'skills.installed.noMatch': 'No installed skill matches "{query}"',
  'skills.installed.groupLabel': '{label} ({count})',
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
    packageKey: 'skillhub.demo/alpha',
    version: '1.0.0',
    enabled: true,
    directory: '/skills/alpha',
    files: 3,
    bytes: 100,
    installedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

/** One row model, with the catalog reading the page supplies. */
function item(overrides: Partial<InstalledSkillItem> = {}): InstalledSkillItem {
  const entry = overrides.entry ?? installed()
  return {
    entry,
    name: entry.slug,
    summary: undefined,
    fromMarket: entry.packageKey !== '',
    ...overrides,
  }
}

function view(overrides: Partial<Parameters<typeof InstalledSkillsView>[0]> = {}) {
  const props = {
    items: [item()],
    t,
    onSetEnabled: vi.fn<(entries: readonly SkillhubInstalledSkill[], enabled: boolean) => void>(),
    onUninstall: vi.fn<(entries: readonly SkillhubInstalledSkill[]) => void>(),
    onBack: vi.fn(),
    onPublish: vi.fn(),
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

/** Open one row's hover/focus menu by its install id. */
function openRowMenu(container: HTMLElement, id: string): HTMLElement {
  const row = container.querySelector(`[data-installed-skill="${id}"]`)
  if (!(row instanceof HTMLElement)) throw new Error(`installed row ${id} is missing`)
  fireEvent.click(within(row).getByRole('button', { name: 'skills.installed.more' }))
  const menu = document.body.querySelector('[role="menu"]')
  if (!(menu instanceof HTMLElement)) throw new Error('the row menu did not open')
  return menu
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('InstalledSkillsView', () => {
  it('lists what is installed, grouped and counted by where the files came from', () => {
    const { container, getByText } = view({
      items: [
        item({ entry: installed({ id: 'demo--alpha', slug: 'alpha' }), name: 'Alpha' }),
        item({
          entry: installed({ id: 'local--picked', slug: 'picked', packageKey: '', version: '' }),
          name: 'picked',
          fromMarket: false,
        }),
      ],
    })
    expect(rows(container)).toHaveLength(2)
    // A local package is not a lesser row: it groups under its own origin
    // rather than disappearing or pretending to be a market record.
    expect(getByText('skills.installed.group.market (1)')).toBeTruthy()
    expect(getByText('skills.installed.group.local (1)')).toBeTruthy()
    expect(getByText('picked')).toBeTruthy()
    // The count belongs to the title, as on the market's own header.
    expect(container.textContent).toContain('Installed skills (2)')
  })

  it('puts user-defined skills above market skills', () => {
    const { container, getAllByRole } = view({
      items: [
        item({ entry: installed({ id: 'demo--alpha', slug: 'alpha' }), name: 'Alpha', fromMarket: true }),
        item({
          entry: installed({ id: 'local--picked', slug: 'picked', packageKey: '', version: '' }),
          name: 'picked',
          fromMarket: false,
        }),
      ],
    })
    expect(getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual([
      'skills.installed.group.local (1)',
      'skills.installed.group.market (1)',
    ])
    expect(rows(container).map(row => row.getAttribute('data-installed-skill'))).toEqual([
      'local--picked',
      'demo--alpha',
    ])
  })

  it('draws the catalog name, the package badge, and the one-line description', () => {
    const { container } = view({
      items: [item({ name: 'AI 开工前全自动自检技能', summary: '开工前先自检，避免误报。', fromMarket: true })],
    })
    const row = rows(container)[0]!
    expect(within(row).getByText('AI 开工前全自动自检技能')).toBeTruthy()
    expect(within(row).getByText('开工前先自检，避免误报。')).toBeTruthy()
    expect(within(row).getByText('skills.installed.bundleBadge')).toBeTruthy()
  })

  it('draws a local import without a package badge and without inventing a description', () => {
    const { container } = view({
      items: [item({ entry: installed({ id: 'local--picked', packageKey: '' }), name: 'picked', fromMarket: false })],
    })
    const row = rows(container)[0]!
    expect(within(row).queryByText('skills.installed.bundleBadge')).toBeNull()
    // An absent description draws nothing: the tile and the name are the row.
    expect(within(row).getByText('picked')).toBeTruthy()
  })

  it('states enabled and disabled rows honestly', () => {
    const { container } = view({
      items: [
        item({ entry: installed({ id: 'demo--alpha', enabled: true }) }),
        item({ entry: installed({ id: 'demo--beta', slug: 'beta', enabled: false }) }),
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

  it('offers the row actions from the hover menu and routes each one', () => {
    const onTrySkill = vi.fn()
    const onEditSkill = vi.fn()
    const onOpenFolder = vi.fn()
    const demo = item({
      entry: installed({ id: 'demo--alpha', slug: 'alpha', packageKey: 'skillhub.demo/alpha' }),
      name: 'Alpha',
    })
    const { container, props } = view({ items: [demo], onTrySkill, onEditSkill, onOpenFolder })

    let menu = openRowMenu(container, 'demo--alpha')
    for (const label of [
      'skills.installed.action.chat',
      'skills.installed.action.edit',
      'skills.installed.action.pin',
      'skills.installed.action.folder',
      'skills.installed.action.share',
      'skills.installed.action.uninstall',
    ]) {
      expect(within(menu).getByRole('menuitem', { name: label })).toBeTruthy()
    }

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'skills.installed.action.chat' }))
    expect(onTrySkill).toHaveBeenCalledWith(demo)

    menu = openRowMenu(container, 'demo--alpha')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'skills.installed.action.edit' }))
    expect(onEditSkill).toHaveBeenCalledWith(demo)

    menu = openRowMenu(container, 'demo--alpha')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'skills.installed.action.folder' }))
    expect(onOpenFolder).toHaveBeenCalledWith(demo)

    menu = openRowMenu(container, 'demo--alpha')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'skills.installed.action.uninstall' }))
    expect(props.onUninstall).toHaveBeenCalledWith([demo.entry])
  })

  it('pins a row first within its group and persists the order', () => {
    const alpha = item({ entry: installed({ id: 'demo--alpha', slug: 'alpha' }), name: 'Alpha' })
    const beta = item({ entry: installed({ id: 'demo--beta', slug: 'beta' }), name: 'Beta' })
    const first = view({ items: [alpha, beta] })
    expect(rows(first.container).map(row => row.getAttribute('data-installed-skill'))).toEqual([
      'demo--alpha',
      'demo--beta',
    ])

    let menu = openRowMenu(first.container, 'demo--beta')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'skills.installed.action.pin' }))
    expect(rows(first.container).map(row => row.getAttribute('data-installed-skill'))).toEqual([
      'demo--beta',
      'demo--alpha',
    ])

    // The pin belongs to the installed row rather than this mount.
    first.unmount()
    const second = view({ items: [alpha, beta] })
    expect(rows(second.container).map(row => row.getAttribute('data-installed-skill'))).toEqual([
      'demo--beta',
      'demo--alpha',
    ])

    menu = openRowMenu(second.container, 'demo--beta')
    expect(within(menu).getByRole('menuitem', { name: 'skills.installed.action.unpin' })).toBeTruthy()
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'skills.installed.action.unpin' }))
    expect(rows(second.container).map(row => row.getAttribute('data-installed-skill'))).toEqual([
      'demo--alpha',
      'demo--beta',
    ])
  })

  it('shares a market install by copying its stable reference', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const demo = item({
      entry: installed({ id: 'demo--alpha', slug: 'alpha', packageKey: 'skillhub.demo/alpha' }),
      name: 'Alpha',
    })
    const { container } = view({ items: [demo] })
    const menu = openRowMenu(container, 'demo--alpha')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'skills.installed.action.share' }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('Alpha (skillhub.demo/alpha)')
    })
    expect(screen.getByRole('status').textContent).toBe('skills.catalog.sheet.shared')
  })

  it('searches the installed list by name and by contiguous description text', () => {
    const { container, getByRole } = view({
      items: [
        item({ entry: installed({ id: 'demo--alpha', slug: 'alpha' }), name: 'Alpha' }),
        item({ entry: installed({ id: 'demo--beta', slug: 'beta' }), name: 'Beta', summary: '自动化自检' }),
      ],
    })
    fireEvent.change(getByRole('searchbox'), { target: { value: 'bet' } })
    expect(rows(container)).toHaveLength(1)
    expect(rows(container)[0]?.getAttribute('data-installed-skill')).toBe('demo--beta')

    fireEvent.change(getByRole('searchbox'), { target: { value: '自检' } })
    expect(rows(container)).toHaveLength(1)
    expect(rows(container)[0]?.getAttribute('data-installed-skill')).toBe('demo--beta')

    fireEvent.change(getByRole('searchbox'), { target: { value: 'nothing matches' } })
    expect(rows(container)).toHaveLength(0)
  })

  it('opens the publish flow from the header', () => {
    const { getByRole, props } = view()
    fireEvent.click(getByRole('button', { name: 'skills.installed.publish' }))
    expect(props.onPublish).toHaveBeenCalledTimes(1)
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
      items: [
        item({ entry: installed({ id: 'demo--alpha', slug: 'alpha', enabled: false }) }),
        item({ entry: installed({ id: 'demo--beta', slug: 'beta', enabled: false }) }),
        item({ entry: installed({ id: 'demo--gamma', slug: 'gamma', enabled: false }) }),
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
      items: [
        item({ entry: installed({ id: 'demo--alpha', slug: 'alpha' }) }),
        item({ entry: installed({ id: 'demo--beta', slug: 'beta' }) }),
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
      items: [
        item({ entry: installed({ id: 'demo--alpha' }) }),
        item({ entry: installed({ id: 'demo--beta', slug: 'beta' }) }),
      ],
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
    const { rerender, getByRole, container } = render(
      <InstalledSkillsView
        items={[item({ entry: installed({ id: 'demo--alpha' }) }), item({ entry: installed({ id: 'demo--beta', slug: 'beta' }) })]}
        t={t}
        onSetEnabled={vi.fn()}
        onUninstall={vi.fn()}
        onBack={vi.fn()}
        onPublish={vi.fn()}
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
        items={[item({ entry: installed({ id: 'demo--alpha' }) })]}
        t={t}
        onSetEnabled={vi.fn()}
        onUninstall={vi.fn()}
        onBack={vi.fn()}
        onPublish={vi.fn()}
        busy={false}
        pendingIds={[]}
      />,
    )
    expect(container.textContent).toContain('1 selected')
    expect(container.textContent).not.toContain('2 selected')
  })

  it('offers the way back and the way to the market when nothing is installed', () => {
    const { getByRole, props } = view({ items: [] })
    fireEvent.click(getByRole('button', { name: 'skills.installed.back' }))
    expect(props.onBack).toHaveBeenCalledTimes(1)
    fireEvent.click(getByRole('button', { name: 'skills.installed.browse' }))
    expect(props.onBack).toHaveBeenCalledTimes(2)
    // Nothing to batch over, so the mode cannot be entered.
    expect((getByRole('button', { name: 'skills.installed.batch' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
