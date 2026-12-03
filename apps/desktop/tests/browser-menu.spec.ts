import { expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  template: undefined as unknown,
  popup: vi.fn(),
  packaged: false,
}))

vi.mock('electron', () => ({
  app: { get isPackaged() { return harness.packaged } },
  Menu: {
    buildFromTemplate: (template: unknown) => {
      harness.template = template
      return { popup: harness.popup }
    },
  },
  BrowserWindow: { fromWebContents: vi.fn(() => ({ id: 7 })) },
}))

const { showGuestPageMenu } = await import('../src/browser-menu.ts')
const { en } = await import('../src/locale.ts')

/** @returns the guest controls the menu reads and runs. */
function guest() {
  return {
    navigationHistory: {
      canGoBack: vi.fn(() => true), canGoForward: vi.fn(() => false), goBack: vi.fn(), goForward: vi.fn(),
    },
    reload: vi.fn(), copy: vi.fn(), selectAll: vi.fn(), print: vi.fn(), inspectElement: vi.fn(),
  }
}

type MenuRow = { label?: string; enabled?: boolean; click?: () => void; type?: string }
const rows = (): MenuRow[] => harness.template as MenuRow[]

it('offers navigation, selection, printing and the inspector in a development build', () => {
  harness.packaged = false
  const g = guest()
  showGuestPageMenu(g as never, { id: 1 } as never, { x: 5, y: 6, selectionText: 'picked' } as never, en)
  const labels = rows().map(row => row.label ?? row.type)
  expect(labels).toEqual([en.browserMenuBack, en.browserMenuForward, en.browserMenuReload, 'separator',
    en.copy, en.selectAll, 'separator', en.browserMenuPrint, en.browserMenuInspect])
  // Back is available, forward is not: the menu mirrors the guest's history.
  expect(rows()[0]?.enabled).toBe(true)
  expect(rows()[1]?.enabled).toBe(false)
  for (const row of rows()) row.click?.()
  expect(g.navigationHistory.goBack).toHaveBeenCalledOnce()
  expect(g.navigationHistory.goForward).toHaveBeenCalledOnce()
  expect(g.reload).toHaveBeenCalledOnce()
  expect(g.copy).toHaveBeenCalledOnce()
  expect(g.selectAll).toHaveBeenCalledOnce()
  expect(g.print).toHaveBeenCalledOnce()
  expect(g.inspectElement).toHaveBeenCalledWith(5, 6)
  expect(harness.popup).toHaveBeenCalledOnce()
})

it('drops Copy without a selection and the inspector when packaged', () => {
  harness.packaged = true
  showGuestPageMenu(guest() as never, { id: 1 } as never, { x: 0, y: 0, selectionText: '   ' } as never, en)
  const labels = rows().map(row => row.label ?? row.type)
  expect(labels).not.toContain(en.copy)
  expect(labels).not.toContain(en.browserMenuInspect)
  expect(labels).toContain(en.selectAll)
})
