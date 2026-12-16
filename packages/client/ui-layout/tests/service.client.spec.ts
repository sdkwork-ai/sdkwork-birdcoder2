// @vitest-environment jsdom
import { afterEach, beforeEach } from 'vitest'
import { describe, expect, it, vi } from 'vitest'
import { LayoutController } from '../src/client/service.ts'
import { SIDEBAR_DEFAULT } from '../src/client/columns.ts'
import { createLayoutStore } from '../src/client/stores.ts'
import type { MainPanelId, PanelActions } from '../src/client/service.ts'

beforeEach(() => { vi.stubGlobal('innerWidth', 1920) })
afterEach(() => { vi.unstubAllGlobals() })

function fakePanels(): PanelActions {
  return {
    selectPanel: vi.fn(),
    retainMainPanels: vi.fn(),
    setSidebar: vi.fn(),
    toggleSidebar: vi.fn(),
    setViewportWidth: vi.fn(),
    setRightbar: vi.fn(),
    openRightbar: vi.fn(),
    closeRightbar: vi.fn(),
    setMode: vi.fn(),
    setPanelMode: vi.fn(),
    selectPanelSource: vi.fn(),
  }
}

/** A controller over fakes plus a real store instance, the composition apply() builds. */
function controllerOf(
  panels: PanelActions,
  instance = createLayoutStore().create(),
  hasMainPanel: (id: MainPanelId) => boolean = () => true,
) {
  const panelInfo = {
    getSnapshot: () => instance.getSnapshot().panelInfo,
    subscribe: (listener: () => void) => instance.subscribe(listener),
  }
  return { service: new LayoutController(panels, hasMainPanel, panelInfo), instance }
}

describe('LayoutController', () => {
  it('forwards right column transitions to the constructor-supplied actions', () => {
    const panels = fakePanels()
    const service = controllerOf(panels).service

    service.openRightbar(true, false, false)
    service.openRightbar(true, true, false)
    service.openRightbar(false, true, true)
    service.closeRightbar(true)

    expect(panels.openRightbar).toHaveBeenNthCalledWith(1, true, false, false)
    expect(panels.openRightbar).toHaveBeenNthCalledWith(2, true, true, false)
    expect(panels.openRightbar).toHaveBeenNthCalledWith(3, false, true, true)
    expect(panels.closeRightbar).toHaveBeenCalledExactlyOnceWith(true)
    // The drag width stays the frame's own business, never the caller's.
    expect(panels.setRightbar).not.toHaveBeenCalled()
  })

  it('can toggle the sidebar immediately after construction', () => {
    const panels = fakePanels()
    const service = controllerOf(panels).service

    service.toggleSidebar()

    expect(panels.toggleSidebar).toHaveBeenCalledTimes(1)
    expect(panels.setSidebar).not.toHaveBeenCalled()
  })

  it('forwards panel selection and returning to the Conversation without changing geometry', () => {
    const panels = fakePanels()
    const service = controllerOf(panels).service
    const panelId = 'panel-a' as MainPanelId
    service.selectPanel(panelId)
    service.selectPanel(panelId)
    service.selectPanel(null)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(1, panelId)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(2, panelId)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(3, null)
    expect(panels.toggleSidebar).not.toHaveBeenCalled()
    expect(panels.openRightbar).not.toHaveBeenCalled()
    expect(panels.closeRightbar).not.toHaveBeenCalled()
  })

  it('keeps separately constructed controllers bound to their own instances', () => {
    const first = fakePanels()
    const second = fakePanels()
    const firstService = controllerOf(first).service
    const secondService = controllerOf(second).service
    firstService.toggleSidebar()
    expect(first.toggleSidebar).toHaveBeenCalledTimes(1)
    expect(second.toggleSidebar).not.toHaveBeenCalled()
    secondService.closeRightbar()
    expect(first.closeRightbar).not.toHaveBeenCalled()
    expect(second.closeRightbar).toHaveBeenCalledTimes(1)
  })

  it('rejects an absent main entry without changing selection or cancelling pending navigation', () => {
    const panels = fakePanels()
    const present = new Set(['panel-a'])
    const service = controllerOf(panels, undefined, id => present.has(id)).service
    service.selectPanel('panel-a' as MainPanelId)
    const navigation = service.beginNavigation()
    present.delete('panel-a')
    expect(() => { service.selectPanel('panel-a' as MainPanelId) }).toThrow('main panel "panel-a" is not registered')
    expect(panels.selectPanel).toHaveBeenCalledOnce()
    expect(navigation.aborted).toBe(false)
    service.selectPanel(null)
    expect(navigation.aborted).toBe(true)
  })

  it('maps setSidebarVisible onto the persisted preference, the mode actions onto the rail state', () => {
    const panels = fakePanels()
    const service = controllerOf(panels).service

    service.setSidebarVisible(false)
    service.setSidebarVisible(true)
    // Visible maps to the contract default, hidden to the closed preference
    // (the solver's compact rail — the layout's recoverable minimum).
    expect(panels.setSidebar).toHaveBeenNthCalledWith(1, 0)
    expect(panels.setSidebar).toHaveBeenNthCalledWith(2, SIDEBAR_DEFAULT)
    service.setMode('video')
    service.openPanel('markets')
    service.closePanel()
    expect(panels.setMode).toHaveBeenNthCalledWith(1, 'video')
    expect(panels.setPanelMode).toHaveBeenNthCalledWith(1, { id: '', mode: 'markets' })
    expect(panels.setPanelMode).toHaveBeenNthCalledWith(2, undefined)
  })

  it('keeps the calling sidebar entry with the overlay it opens', () => {
    const panels = fakePanels()
    const service = controllerOf(panels).service
    service.openPanel('markets', 'sdkwork-markets')
    expect(panels.setPanelMode).toHaveBeenCalledWith({ id: 'sdkwork-markets', mode: 'markets' })
    // A programmatic open names no entry: the page opens with no row selected.
    service.openPanel('demand-hall')
    expect(panels.setPanelMode).toHaveBeenLastCalledWith({ id: '', mode: 'demand-hall' })
  })

  it('selects a sidebar entry the press came from, and a repeat press writes nothing', () => {
    // The real actions run, so the read-back the de-duplication checks sees
    // the selection the first press committed.
    const instance = createLayoutStore().create()
    const seen: string[] = []
    const panels: PanelActions = {
      ...fakePanels(),
      selectPanelSource: (source) => {
        seen.push(source === null ? 'null' : source.id)
        instance.actions.selectPanelSource(source)
      },
    }
    const controller = controllerOf(panels, instance)
    const service = controller.service
    service.selectPanelSource('sdkwork-automation', 'automation')
    expect(seen).toHaveLength(1)
    expect(instance.getSnapshot().panelInfo.selectedEntryId).toBe('sdkwork-automation')
    // The row's destination is still on screen, so pressing it again keeps the
    // page the user navigated to inside it rather than reloading its home.
    const before = JSON.stringify(instance.getSnapshot().panelInfo)
    service.selectPanelSource('sdkwork-automation', 'automation')
    expect(JSON.stringify(instance.getSnapshot().panelInfo)).toBe(before)
    // Another row takes the selection over.
    service.selectPanelSource('sdkwork-markets', 'markets')
    expect(seen.at(-1)).toBe('sdkwork-markets')
    expect(instance.getSnapshot().panelInfo.selectedEntryId).toBe('sdkwork-markets')
  })

  it('supersedes asynchronous navigation on another request, any valid selection, and disposal', () => {
    const service = controllerOf(fakePanels()).service
    const first = service.beginNavigation()
    const second = service.beginNavigation()
    expect(first.aborted).toBe(true)
    expect(second.aborted).toBe(false)
    service.selectPanel('panel-a' as MainPanelId)
    expect(second.aborted).toBe(true)
    const repeated = service.beginNavigation()
    service.selectPanel('panel-a' as MainPanelId)
    expect(repeated.aborted).toBe(true)
    const pending = service.beginNavigation()
    service.dispose()
    expect(pending.aborted).toBe(true)
    service.dispose()
  })
})
