// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import type { SkillRecord } from '@sdkwork/skills-app-sdk'
import type { SkillhubDetail, SkillhubVersionInfo } from '@deepseek-ai/dsh-sdkwork-skillhub/shared'
import { SkillDetailSheet } from '../src/client/SkillDetailSheet.tsx'
import type { MarketsKey } from '../src/client/locales.ts'

/** The templates the assertions read, so placeholders become facts. */
const TEMPLATES: Partial<Record<MarketsKey, string>> = {
  'skills.catalog.installedFiles': '{count} files',
  'skills.catalog.installedVersion': 'Version {version}',
  'skills.catalog.versionValue': 'v{version}',
}

/** The test translate seat. */
const t = (key: MarketsKey, params?: Record<string, string>): string => {
  const template = TEMPLATES[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => params[name] ?? `{${name}}`)
}

function skill(overrides: Partial<SkillRecord> = {}): SkillRecord {
  return {
    id: 'skill-1',
    uuid: 'uuid-1',
    tenantId: 'tenant',
    organizationId: 'org',
    skillKey: 'skill.alpha',
    packageKey: 'alpha',
    packageId: 'package-1',
    name: 'Alpha',
    summary: 'Alpha summary',
    description: 'Alpha description',
    marketStatus: 'published',
    visibility: 'public',
    reviewStatus: 'approved',
    categories: [],
    enabled: true,
    featured: false,
    installCount: '62800',
    tags: ['writing'],
    allowedRoleCodes: [],
    version: '1.0.0',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-02-03T00:00:00Z',
    ...overrides,
  }
}

/** One upstream detail payload with the parts the sheet reads. */
function detail(overrides: Partial<SkillhubDetail> = {}): SkillhubDetail {
  return {
    namespace: 'demo',
    slug: 'alpha',
    name: 'Alpha',
    summary: 's',
    version: '2.0.0',
    files: [],
    versions: [],
    ...overrides,
  }
}

/** One published version with its security verdicts. */
function version(label: string, statuses: readonly string[]): SkillhubVersionInfo {
  return {
    version: label,
    changelog: '',
    createdAt: '2026-01-01T00:00:00Z',
    security: statuses.map(status => ({ vendor: 'keen', status, statusText: status })),
  }
}

function view(overrides: Partial<Parameters<typeof SkillDetailSheet>[0]> = {}) {
  const props = {
    skill: skill(),
    t,
    locale: 'en',
    detail: null,
    detailLoading: false,
    detailError: null,
    overview: { text: 'name: Alpha\n\n# Body', truncated: false },
    overviewLoading: false,
    overviewError: null,
    local: undefined,
    installed: false,
    installing: false,
    adding: false,
    source: undefined,
    installNotice: null,
    versions: [],
    files: [],
    installedVersion: undefined,
    onRequestDetail: vi.fn(),
    onPreviewFile: vi.fn(),
    preview: null,
    tags: ['writing'],
    onClose: vi.fn(),
    onSetEnabled: vi.fn(),
    onInstall: vi.fn(),
    canUninstall: true,
    onUninstall: vi.fn(),
    ...overrides,
  }
  return { props, ...render(<SkillDetailSheet {...props} />) }
}

/** The portaled dialog. */
function dialog(): HTMLElement {
  const found = document.body.querySelector('[role="dialog"]')
  if (found === null) throw new Error('the sheet did not open')
  return found as HTMLElement
}

/**
 * The overview search field. It is addressed by its marker rather than its
 * accessible name, because the toggle that opens it carries the same name.
 * @returns the field.
 */
function searchField(): HTMLInputElement {
  const found = document.body.querySelector('[data-sheet-search]')
  if (found === null) throw new Error('the overview search field is missing')
  return found as HTMLInputElement
}

afterEach(() => { cleanup() })

describe('SkillDetailSheet', () => {
  it('draws the reference anatomy: face, actions, facts, the three tabs, more', () => {
    view()
    const ui = within(dialog())
    // The face: the icon tile plus the name as the heading.
    expect(ui.getByRole('heading', { name: 'Alpha' })).toBeTruthy()
    // The action row, the tab rail, and the state-changing section.
    expect(ui.getByRole('button', { name: 'skills.catalog.sheet.share' })).toBeTruthy()
    expect(ui.getAllByRole('tab').map(element => element.textContent)).toEqual([
      'skills.catalog.overview',
      'skills.catalog.versions',
      'skills.catalog.sheet.tabFiles',
    ])
    expect(ui.getByRole('heading', { name: 'skills.catalog.sheet.more' })).toBeTruthy()
  })

  it('opens on the overview and leaves the other bodies unmounted', () => {
    view({
      detail: detail(),
      versions: [version('2.0.0', ['benign'])],
      files: [{ path: 'SKILL.md', size: 4 }],
    })
    const ui = within(dialog())
    expect(ui.getByRole('tab', { name: 'skills.catalog.overview' }).getAttribute('aria-selected')).toBe('true')
    // The shipped overview is the only body on screen, so the lists the reader
    // has not asked for neither render nor read.
    expect(dialog().querySelector('[data-skill-overview]')).not.toBeNull()
    expect(dialog().querySelector('[data-skill-files]')).toBeNull()
    expect(ui.queryByText('skills.catalog.currentVersion')).toBeNull()
  })

  it('states the four facts with the values it actually has', () => {
    view({ detail: detail({ namespace: 'doubao', version: '1.0.0' }) })
    const ui = within(dialog())
    expect(ui.getByText('v1.0.0')).toBeTruthy()
    expect(ui.getByText('62.8K')).toBeTruthy()
    expect(ui.getByText('02/03/2026')).toBeTruthy()
    expect(ui.getByText('doubao')).toBeTruthy()
    // The labels are the reader's, in the same order.
    expect(ui.getByText('skills.catalog.useCountLabel')).toBeTruthy()
    expect(ui.getByText('skills.catalog.sheet.updated')).toBeTruthy()
    expect(ui.getByText('skills.catalog.sheet.developer')).toBeTruthy()
  })

  it('names the developer from the package coordinate before a tab resolves it', () => {
    // The detail is read on demand, so the fact strip states the namespace the
    // record already carries instead of leaving a dash behind.
    view({ source: 'skillhub.clawhub_pskoett/self-improvement' })
    expect(within(dialog()).getByText('clawhub_pskoett')).toBeTruthy()
    cleanup()

    view({ source: 'skillhub.local' })
    expect(within(dialog()).getByText('—')).toBeTruthy()
  })

  it('shows the shipped SKILL.md verbatim and marks search hits', () => {
    view({ overview: { text: 'name: Alpha\n\n# Body', truncated: true } })
    const ui = within(dialog())
    expect(ui.getByRole('button', { name: 'skills.catalog.sheet.search' })).toBeTruthy()
    fireEvent.click(ui.getByRole('button', { name: 'skills.catalog.sheet.search' }))
    fireEvent.change(searchField(), { target: { value: 'body' } })
    // The reading aid highlights the hit instead of hiding the rest.
    const mark = dialog().querySelector('mark')
    expect(mark?.textContent).toBe('Body')
    // A cut-short document says so under the text it does show.
    expect(ui.getByText('skills.catalog.overviewTruncated')).toBeTruthy()

    // Closing the search drops the query and the field with it.
    fireEvent.click(ui.getByRole('button', { name: 'skills.catalog.sheet.search' }))
    expect(document.body.querySelector('[data-sheet-search]')).toBeNull()
  })

  it('says so when the overview has no match', () => {
    view()
    const ui = within(dialog())
    fireEvent.click(ui.getByRole('button', { name: 'skills.catalog.sheet.search' }))
    fireEvent.change(searchField(), { target: { value: 'nothing here' } })
    expect(ui.getByText('skills.catalog.sheet.noMatch')).toBeTruthy()
    expect(dialog().querySelector('pre')).toBeNull()
  })

  it('reports the overview while it loads, when it fails, and when it is empty', () => {
    view({ overview: null, overviewLoading: true })
    expect(within(dialog()).getByRole('status').textContent).toBe('skills.catalog.detailLoading')
    cleanup()

    view({ overview: null, overviewError: 'upstream is down' })
    expect(within(dialog()).getByRole('alert').textContent).toBe('upstream is down')
    cleanup()

    view({ overview: null })
    expect(within(dialog()).getByText('skills.catalog.noDescription')).toBeTruthy()
  })

  it('asks for the upstream detail only when a version or file tab opens', () => {
    const onRequestDetail = vi.fn()
    view({ onRequestDetail })
    const ui = within(dialog())
    expect(onRequestDetail).not.toHaveBeenCalled()

    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.versions' }))
    expect(onRequestDetail).toHaveBeenCalledTimes(1)
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    expect(onRequestDetail).toHaveBeenCalledTimes(2)
    // Returning to the overview asks for nothing.
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.overview' }))
    expect(onRequestDetail).toHaveBeenCalledTimes(2)
  })

  it('lists the version history with its verdicts and the installed row', () => {
    view({
      detail: detail(),
      versions: [version('2.0.0', ['benign']), version('1.5.0', []), version('1.0.0', ['benign', 'malicious'])],
      installedVersion: '1.5.0',
    })
    const ui = within(dialog())
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.versions' }))
    expect(ui.getByText('2.0.0')).toBeTruthy()
    expect(ui.getByText('skills.catalog.securitySafe')).toBeTruthy()
    expect(ui.getByText('skills.catalog.securityNone')).toBeTruthy()
    expect(ui.getByText('skills.catalog.securityMixed')).toBeTruthy()
    // The version this machine runs states itself; the others offer the install.
    expect(ui.getByText('skills.catalog.currentVersion')).toBeTruthy()
    expect(ui.getAllByRole('button', { name: 'skills.catalog.installVersion' })).toHaveLength(2)
  })

  it('reports the detail while it loads and when it fails, in both reading tabs', () => {
    view({ detailLoading: true })
    let ui = within(dialog())
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.versions' }))
    expect(ui.getByRole('status').textContent).toBe('skills.catalog.detailLoading')
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    expect(ui.getByRole('status').textContent).toBe('skills.catalog.detailLoading')
    cleanup()

    view({ detailError: 'upstream is down' })
    ui = within(dialog())
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.versions' }))
    expect(ui.getByRole('alert').textContent).toBe('upstream is down')
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    expect(ui.getByRole('alert').textContent).toBe('upstream is down')
  })

  it('states an empty history and an empty file list instead of an empty tab', () => {
    view({ detail: detail() })
    const ui = within(dialog())
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.versions' }))
    expect(ui.getByText('skills.catalog.sheet.noVersions')).toBeTruthy()
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    expect(ui.getByText('skills.catalog.sheet.noFiles')).toBeTruthy()
  })

  it('lists the files and previews one in place', () => {
    view({
      files: [{ path: 'SKILL.md', size: 48 }, { path: 'scripts/run.mjs', size: 12 }],
      preview: { from: 'scripts/run.mjs', text: '# run', truncated: true, loading: false },
    })
    const ui = within(dialog())
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    const row = ui.getByRole('button', { name: /scripts\/run\.mjs/ })
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(dialog().querySelector('[data-skill-file-preview] pre')?.textContent).toBe('# run')
    expect(ui.getByText('skills.catalog.fileTruncated')).toBeTruthy()
    // The row states the file's size beside its path.
    expect(ui.getByText('48')).toBeTruthy()
  })

  it('reports a binary preview, and one that is still being read', () => {
    view({
      files: [{ path: 'assets/logo.png', size: 3 }],
      preview: { from: 'assets/logo.png', text: '', truncated: false, loading: false },
    })
    let ui = within(dialog())
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    expect(ui.getByText('skills.catalog.fileBinary')).toBeTruthy()
    cleanup()

    view({
      files: [{ path: 'assets/logo.png', size: 3 }],
      preview: { from: 'assets/logo.png', text: '', truncated: false, loading: true },
    })
    ui = within(dialog())
    fireEvent.click(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }))
    expect(ui.getByText('skills.catalog.detailLoading')).toBeTruthy()
  })

  it('walks the tabs with the arrow, Home, and End keys', () => {
    view()
    const ui = within(dialog())
    const overview = ui.getByRole('tab', { name: 'skills.catalog.overview' })

    fireEvent.keyDown(overview, { key: 'ArrowRight' })
    expect(ui.getByRole('tab', { name: 'skills.catalog.versions' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(ui.getByRole('tab', { name: 'skills.catalog.versions' }), { key: 'ArrowLeft' })
    expect(overview.getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(overview, { key: 'End' })
    expect(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(ui.getByRole('tab', { name: 'skills.catalog.sheet.tabFiles' }), { key: 'Home' })
    expect(overview.getAttribute('aria-selected')).toBe('true')

    // An ordinary key, and a key pressed on the rail itself, leave the choice alone.
    fireEvent.keyDown(overview, { key: 'a' })
    fireEvent.keyDown(ui.getByRole('tablist'), { key: 'Home' })
    expect(overview.getAttribute('aria-selected')).toBe('true')
  })

  it('expands and collapses the intro', () => {
    view()
    const ui = within(dialog())
    const expand = ui.getByRole('button', { name: 'skills.catalog.sheet.expand' })
    expect(expand.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(expand)
    const collapse = ui.getByRole('button', { name: 'skills.catalog.sheet.collapse' })
    expect(collapse.getAttribute('aria-expanded')).toBe('true')
  })

  it('offers the enable switch only for a skill installed here', () => {
    view()
    expect(within(dialog()).queryByRole('switch')).toBeNull()
    cleanup()

    view({
      local: {
        id: 'demo--alpha', namespace: 'demo', slug: 'alpha', packageKey: 'skillhub.demo/alpha',
        version: '1.0.0', enabled: true, directory: '/s', files: 2, bytes: 10, installedAt: '2026-01-01T00:00:00Z',
      },
    })
    const ui = within(dialog())
    expect(ui.getByRole('switch')).toBeTruthy()
    // One control for the state: the switch beside the name, stated in words
    // only by the install line under "more".
    expect(ui.queryByRole('button', { name: 'skills.catalog.disable' })).toBeNull()
    expect(ui.getByText(/skills\.catalog\.enabledState/)).toBeTruthy()
  })

  it('offers "try it" only for a skill this machine has installed and enabled', () => {
    const onTry = vi.fn()
    const installed = {
      id: 'demo--alpha', namespace: 'demo', slug: 'alpha', packageKey: 'skillhub.demo/alpha',
      version: '1.0.0', enabled: true, directory: '/s', files: 2, bytes: 10, installedAt: '2026-01-01T00:00:00Z',
    }
    // A conversation can only use what the Host registered, so an uninstalled or
    // disabled record shows its install instead of the press.
    view({ onTry })
    expect(within(dialog()).queryByRole('button', { name: 'skills.catalog.try' })).toBeNull()
    cleanup()

    view({ onTry, local: { ...installed, enabled: false } })
    expect(within(dialog()).queryByRole('button', { name: 'skills.catalog.try' })).toBeNull()
    cleanup()

    view({ onTry, local: installed })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'skills.catalog.try' }))
    expect(onTry).toHaveBeenCalledTimes(1)
  })

  it('arms the uninstall before it removes anything', () => {
    const onUninstall = vi.fn()
    view({
      onUninstall,
      local: {
        id: 'demo--alpha', namespace: 'demo', slug: 'alpha', packageKey: 'skillhub.demo/alpha',
        version: '1.0.0', enabled: true, directory: '/s', files: 2, bytes: 10, installedAt: '2026-01-01T00:00:00Z',
      },
    })
    const ui = within(dialog())
    fireEvent.click(ui.getByRole('button', { name: 'skills.catalog.uninstall' }))
    expect(onUninstall).not.toHaveBeenCalled()
    fireEvent.click(ui.getByRole('button', { name: 'skills.catalog.confirmUninstall' }))
    expect(onUninstall).toHaveBeenCalledTimes(1)
  })

  it('puts the record id at the bottom of the sheet', () => {
    view()
    expect(within(dialog()).getByText('skill-1')).toBeTruthy()
    expect(within(dialog()).getByText('skills.catalog.sheet.id')).toBeTruthy()
  })

  it('keeps the install presses in the face instead of under "more"', () => {
    view({
      source: 'skillhub.demo/alpha',
      local: {
        id: 'demo--alpha', namespace: 'demo', slug: 'alpha', packageKey: 'skillhub.demo/alpha',
        version: '1.0.0', enabled: true, directory: '/s', files: 2, bytes: 10, installedAt: '2026-01-01T00:00:00Z',
      },
    })
    const ui = within(dialog())
    const more = ui.getByRole('heading', { name: 'skills.catalog.sheet.more' }).closest('section')
    if (more === null) throw new Error('the more section is missing')
    // Reinstalling, disabling and removing are the frequent presses, so the
    // header carries them; "more" keeps only the record's own facts.
    expect(within(more).queryByRole('button', { name: 'skills.catalog.reinstall' })).toBeNull()
    expect(ui.getByRole('button', { name: 'skills.catalog.reinstall' })).toBeTruthy()
    expect(ui.getByRole('button', { name: 'skills.catalog.uninstall' })).toBeTruthy()
  })

  it('draws the removal press only when the page says the record can be removed', () => {
    view({ canUninstall: false })
    // A cloud-library row can be added but not removed by this surface, so the
    // owner withholds the press rather than the sheet drawing a dead one.
    expect(within(dialog()).queryByRole('button', { name: 'skills.catalog.uninstall' })).toBeNull()
  })

  it('closes from the sheet header', () => {
    const { props } = view()
    const close = document.body.querySelector('[aria-label="dialog.close"]')
    if (close === null) throw new Error('the close control is missing')
    fireEvent.click(close)
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })
})
