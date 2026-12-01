// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayoutStore } from '../src/client/stores.ts'
import type { MainPanelId, PanelActions } from '../src/client/service.ts'

beforeEach(() => { vi.stubGlobal('innerWidth', 1920) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('createLayoutStore', () => {
  it('starts with the default sidebar and no right panel preference', () => {
    const { store } = createLayoutStore().create()
    expect(store.getSnapshot()).toEqual({
      panelInfo: { activePanelId: null, selectedEntryId: null },
      layoutInfo: {
        sidebar: 280,
        viewportWidth: 1920,
        narrowExpanded: false,
        mode: 'code',
        panelMode: undefined,
        rightbar: null,
        rightbarShown: false,
        rightbarTrack: false,
        rightbarFullscreen: false,
        rightbarInstant: false,
      },
    })
  })

  it('creates independent instances without browser persistence', () => {
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const a = createLayoutStore().create()
    const b = createLayoutStore().create()
    a.actions.setSidebar(400)
    a.actions.openRightbar(true, false)
    expect(b.store.getSnapshot().layoutInfo.sidebar).toBe(280)
    expect(b.store.getSnapshot().layoutInfo.rightbar).toBeNull()
    expect(write).not.toHaveBeenCalled()
  })

  it('clamps the sidebar to 264–420px', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(1)
    expect(store.getSnapshot().layoutInfo.sidebar).toBe(264)
    actions.setSidebar(9999)
    expect(store.getSnapshot().layoutInfo.sidebar).toBe(420)
  })

  it('toggles the wide sidebar between closed and default width', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(400)
    actions.toggleSidebar()
    expect(store.getSnapshot().layoutInfo.sidebar).toBe(0)
    actions.toggleSidebar()
    expect(store.getSnapshot().layoutInfo.sidebar).toBe(280)
  })

  it('keeps the sidebar preference while toggling its narrow override', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(400)
    actions.setViewportWidth(980)
    actions.toggleSidebar()
    expect(store.getSnapshot().layoutInfo).toMatchObject({ sidebar: 400, viewportWidth: 980, narrowExpanded: true })
    actions.toggleSidebar()
    expect(store.getSnapshot().layoutInfo).toMatchObject({ sidebar: 400, narrowExpanded: false })
  })

  it('clears the manual override only when crossing 1024px', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setViewportWidth(980)
    actions.toggleSidebar()
    actions.setViewportWidth(980)
    actions.setViewportWidth(1023)
    expect(store.getSnapshot().layoutInfo.narrowExpanded).toBe(true)
    actions.setViewportWidth(1024)
    expect(store.getSnapshot().layoutInfo.narrowExpanded).toBe(false)
    actions.setViewportWidth(980)
    expect(store.getSnapshot().layoutInfo.narrowExpanded).toBe(false)
  })
})

describe('app-mode rail state', () => {
  it('starts in the code mode with no code-surface overlay', () => {
    const store = createLayoutStore()
    const state = store.create().getSnapshot()
    expect(state.layoutInfo.mode).toBe('code')
    expect(state.layoutInfo.panelMode).toBeUndefined()
  })

  it('setMode switches the rail selection, clears the overlay, and returns the main panel to the Conversation', () => {
    const store = createLayoutStore()
    const state = store.create()
    state.actions.selectPanel('panel-a' as MainPanelId)
    state.actions.setPanelMode({ id: 'sdkwork-markets', mode: 'markets' })
    expect(state.getSnapshot().layoutInfo.panelMode).toBe('markets')
    expect(state.getSnapshot().panelInfo.activePanelId).toBe('panel-a')
    state.actions.setMode('video')
    expect(state.getSnapshot().layoutInfo.mode).toBe('video')
    expect(state.getSnapshot().layoutInfo.panelMode).toBeUndefined()
    expect(state.getSnapshot().panelInfo.activePanelId).toBeNull()
  })

  it('setPanelMode toggles the overlay without touching the rail selection', () => {
    const store = createLayoutStore()
    const state = store.create()
    state.actions.setPanelMode({ id: 'sdkwork-markets', mode: 'markets' })
    expect(state.getSnapshot().layoutInfo.mode).toBe('code')
    expect(state.getSnapshot().layoutInfo.panelMode).toBe('markets')
    state.actions.setPanelMode(undefined)
    expect(state.getSnapshot().layoutInfo.panelMode).toBeUndefined()
  })

  it('records the sidebar entry that opened the overlay, and forgets it on close', () => {
    const state = createLayoutStore().create()
    state.actions.setPanelMode({ id: 'sdkwork-markets', mode: 'markets' })
    expect(state.getSnapshot().layoutInfo).toMatchObject({ mode: 'code', panelMode: 'markets' })
    expect(state.getSnapshot().panelInfo.selectedEntryId).toBe('sdkwork-markets')
    state.actions.setPanelMode(undefined)
    expect(state.getSnapshot().layoutInfo.panelMode).toBeUndefined()
    expect(state.getSnapshot().panelInfo.selectedEntryId).toBeNull()
  })

  it('selects a sidebar entry by showing its page in the center column', () => {
    const store = createLayoutStore()
    const state = store.create()
    state.actions.setMode('token-plan')
    state.actions.selectPanelSource({ id: 'sdkwork-automation', mode: 'automation' })
    // The press must put the entry's own keyed page in the column; the rail
    // returns to Code, which is where a sidebar-launched module lives.
    expect(state.getSnapshot().layoutInfo).toMatchObject({ mode: 'code', panelMode: 'automation' })
    expect(state.getSnapshot().panelInfo).toEqual({ activePanelId: null, selectedEntryId: 'sdkwork-automation' })
    state.actions.selectPanelSource(null)
    expect(state.getSnapshot().panelInfo.selectedEntryId).toBeNull()
    expect(state.getSnapshot().layoutInfo.panelMode).toBeUndefined()
  })

  it.each([
    ['a rail mode', (actions: PanelActions) => { actions.setMode('video') }],
    ['a main panel', (actions: PanelActions) => { actions.selectPanel('panel-a' as MainPanelId) }],
    ['the Conversation', (actions: PanelActions) => { actions.selectPanel(null) }],
  ])('drops the selected sidebar entry when %s takes the center column', (_label, take) => {
    const state = createLayoutStore().create()
    state.actions.selectPanelSource({ id: 'sdkwork-markets', mode: 'markets' })
    expect(state.getSnapshot().layoutInfo.panelMode).toBe('markets')
    take(state.actions)
    expect(state.getSnapshot().panelInfo.selectedEntryId).toBeNull()
    expect(state.getSnapshot().layoutInfo.panelMode).toBeUndefined()
  })

  it('returns the rail to Code when a main panel is selected from a mode page', () => {
    const store = createLayoutStore()
    const state = store.create()
    state.actions.setMode('token-plan')
    state.actions.selectPanel('message-center' as MainPanelId)
    expect(state.getSnapshot().panelInfo).toEqual({ activePanelId: 'message-center', selectedEntryId: null })
    expect(state.getSnapshot().layoutInfo.mode).toBe('code')
  })

  it('keeps the active mode page when no main panel is selected', () => {
    const store = createLayoutStore()
    const state = store.create()
    state.actions.setMode('token-plan')
    state.actions.selectPanel(null)
    expect(state.getSnapshot().layoutInfo.mode).toBe('token-plan')
  })

  it('returns the rail to Code when a code-surface overlay opens from a mode page', () => {
    const store = createLayoutStore()
    const state = store.create()
    state.actions.setMode('appstore')
    state.actions.setPanelMode({ id: 'sdkwork-markets', mode: 'markets' })
    expect(state.getSnapshot().layoutInfo).toMatchObject({ mode: 'code', panelMode: 'markets' })
  })

  it('dismisses an open code-surface overlay whenever a main panel is selected', () => {
    const store = createLayoutStore()
    const state = store.create()
    for (const panelId of ['panel-a' as MainPanelId, null]) {
      state.actions.setPanelMode({ id: 'sdkwork-markets', mode: 'markets' })
      state.actions.selectPanel(panelId)
      expect(state.getSnapshot().layoutInfo.panelMode).toBeUndefined()
      expect(state.getSnapshot().panelInfo.activePanelId).toBe(panelId)
      expect(state.getSnapshot().layoutInfo.mode).toBe('code')
    }
  })
})

describe('main panel selection', () => {
  const panelA = 'panel-a' as MainPanelId
  const panelB = 'panel-b' as MainPanelId

  it('changes only panelInfo when switching panels and returning to the Conversation', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(400)
    actions.openRightbar(true, true)
    actions.closeRightbar()
    const layoutInfo = store.getSnapshot().layoutInfo
    for (const activePanelId of [panelA, panelB, null]) {
      const previousPanelInfo = store.getSnapshot().panelInfo
      actions.selectPanel(activePanelId)
      expect(store.getSnapshot().panelInfo).toEqual({ activePanelId, selectedEntryId: null })
      expect(store.getSnapshot().panelInfo).not.toBe(previousPanelInfo)
      expect(store.getSnapshot().layoutInfo).toBe(layoutInfo)
    }
  })

  it('keeps the complete snapshot when selecting the current panel again', () => {
    const { store, actions } = createLayoutStore().create()
    actions.selectPanel(panelA)
    const selected = store.getSnapshot()
    actions.selectPanel(panelA)
    expect(store.getSnapshot()).toBe(selected)
    expect(store.getSnapshot().panelInfo.activePanelId).toBe(panelA)
  })

  it('returns to the Conversation only when the selected main registration disappears', () => {
    const { store, actions } = createLayoutStore().create()
    const initial = store.getSnapshot()
    actions.retainMainPanels([])
    expect(store.getSnapshot()).toBe(initial)
    actions.selectPanel(panelA)
    const selected = store.getSnapshot()
    actions.retainMainPanels(['conversation', panelA, panelB])
    expect(store.getSnapshot()).toBe(selected)
    actions.retainMainPanels(['conversation', panelB])
    expect(store.getSnapshot().panelInfo).toEqual({ activePanelId: null, selectedEntryId: null })
    expect(store.getSnapshot().layoutInfo).toBe(selected.layoutInfo)
  })

  it.each(['setSidebar', 'toggleSidebar', 'setViewportWidth', 'setRightbar', 'openRightbar', 'closeRightbar'] as const)(
    'preserves panelInfo identity when %s changes layoutInfo', (action) => {
      const { store, actions } = createLayoutStore().create()
      actions.selectPanel(panelA)
      if (action === 'closeRightbar') actions.openRightbar(true, true)
      const previous = store.getSnapshot()
      switch (action) {
        case 'setSidebar': actions.setSidebar(400); break
        case 'toggleSidebar': actions.toggleSidebar(); break
        case 'setViewportWidth': actions.setViewportWidth(980); break
        case 'setRightbar': actions.setRightbar(500); break
        case 'openRightbar': actions.openRightbar(true, true); break
        case 'closeRightbar': actions.closeRightbar(); break
      }
      expect(store.getSnapshot().panelInfo).toBe(previous.panelInfo)
      expect(store.getSnapshot().layoutInfo).not.toBe(previous.layoutInfo)
    },
  )
})

describe('right panel', () => {
  it('initializes at 45% of the latest frame only on first opening', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setViewportWidth(1000)
    expect(store.getSnapshot().layoutInfo.rightbar).toBeNull()
    actions.openRightbar(true, false)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(450)
    actions.setViewportWidth(2000)
    actions.openRightbar(true, true)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(450)
    actions.closeRightbar()
    actions.openRightbar(true, false)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(450)
  })

  it('keeps track and fullscreen reports independent and clears both on close', () => {
    const { store, actions } = createLayoutStore().create()
    actions.openRightbar(true, false)
    expect(store.getSnapshot().layoutInfo).toMatchObject({ rightbarShown: true, rightbarTrack: true, rightbarFullscreen: false })
    actions.openRightbar(true, true)
    expect(store.getSnapshot().layoutInfo).toMatchObject({ rightbarShown: true, rightbarTrack: true, rightbarFullscreen: true })
    actions.openRightbar(false, true)
    expect(store.getSnapshot().layoutInfo).toMatchObject({ rightbarShown: true, rightbarTrack: false, rightbarFullscreen: true })
    actions.closeRightbar()
    expect(store.getSnapshot().layoutInfo).toMatchObject({ rightbarShown: false, rightbarTrack: false, rightbarFullscreen: false })
  })

  it('keeps dragged px preferences across resize, close, and reopen', () => {
    const { store, actions } = createLayoutStore().create()
    actions.openRightbar(true, false)
    actions.setRightbar(1100)
    actions.setViewportWidth(800)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(1100)
    actions.closeRightbar()
    actions.openRightbar(false, true)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(1100)
  })

  it('clamps drag preferences to 300px and 70% of the current frame', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setViewportWidth(1600)
    actions.setRightbar(9999)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(1120)
    actions.setViewportWidth(1000)
    actions.setRightbar(9999)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(700)
    actions.setRightbar(1)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(300)
  })

  it('retains a minimum normal preference when first opened fullscreen on a phone', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setViewportWidth(320)
    actions.openRightbar(false, true)
    expect(store.getSnapshot().layoutInfo.rightbar).toBe(300)
  })

  it('collapses a manually expanded narrow sidebar on opening, not presentation reports', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(400)
    actions.setViewportWidth(800)
    actions.toggleSidebar()
    actions.openRightbar(true, false)
    expect(store.getSnapshot().layoutInfo).toMatchObject({ sidebar: 400, narrowExpanded: false })
    actions.toggleSidebar()
    actions.openRightbar(true, true)
    expect(store.getSnapshot().layoutInfo.narrowExpanded).toBe(true)
    actions.closeRightbar()
    actions.openRightbar(true, false)
    expect(store.getSnapshot().layoutInfo.narrowExpanded).toBe(false)
  })

  it('keeps the wide sidebar preference and never opens a closed right panel on resize', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setSidebar(420)
    actions.openRightbar(true, false)
    expect(store.getSnapshot().layoutInfo.sidebar).toBe(420)
    actions.closeRightbar()
    actions.setViewportWidth(3000)
    expect(store.getSnapshot().layoutInfo).toMatchObject({ sidebar: 420, rightbarShown: false, rightbarTrack: false })
  })
})

describe('right panel instant geometry', () => {
  it.each([true, false])('closes fullscreen with track=%s in one instant update and retains repeated close reports', (track) => {
    const { store, actions } = createLayoutStore().create()
    actions.openRightbar(track, true)
    actions.closeRightbar()
    expect(store.getSnapshot().layoutInfo).toMatchObject({
      rightbarShown: false, rightbarTrack: false, rightbarFullscreen: false, rightbarInstant: true,
    })
    const closed = store.getSnapshot()
    actions.closeRightbar()
    expect(store.getSnapshot()).toBe(closed)
  })

  it('restores the normal track instantly, retaining the marker on an identical report', () => {
    const { store, actions } = createLayoutStore().create()
    actions.openRightbar(true, true)
    actions.openRightbar(true, false)
    expect(store.getSnapshot().layoutInfo).toMatchObject({
      rightbarShown: true, rightbarTrack: true, rightbarFullscreen: false, rightbarInstant: true,
    })
    const restored = store.getSnapshot()
    actions.openRightbar(true, false)
    expect(store.getSnapshot()).toBe(restored)
    actions.openRightbar(false, false)
    expect(store.getSnapshot().layoutInfo.rightbarInstant).toBe(false)
  })

  it('allows a normal close to animate, including after restoring from fullscreen', () => {
    const { store, actions } = createLayoutStore().create()
    actions.openRightbar(true, false)
    actions.closeRightbar()
    expect(store.getSnapshot().layoutInfo.rightbarInstant).toBe(false)
    actions.openRightbar(true, true)
    actions.openRightbar(true, false)
    expect(store.getSnapshot().layoutInfo.rightbarInstant).toBe(true)
    actions.closeRightbar()
    expect(store.getSnapshot().layoutInfo).toMatchObject({ rightbarTrack: false, rightbarInstant: false })
  })

  it.each(['setSidebar', 'toggleSidebar', 'setRightbar', 'setViewportWidth'] as const)('clears instant geometry on %s', (action) => {
    const { store, actions } = createLayoutStore().create()
    actions.openRightbar(true, true)
    actions.closeRightbar()
    expect(store.getSnapshot().layoutInfo.rightbarInstant).toBe(true)
    if (action === 'toggleSidebar') actions.toggleSidebar()
    else actions[action](action === 'setViewportWidth' ? 1800 : 350)
    expect(store.getSnapshot().layoutInfo.rightbarInstant).toBe(false)
    actions.closeRightbar()
    expect(store.getSnapshot().layoutInfo.rightbarInstant).toBe(false)
  })

  it('does not let an unchanged frame measurement reset the fullscreen-exit marker', () => {
    const { store, actions } = createLayoutStore().create()
    actions.openRightbar(true, true)
    actions.closeRightbar()
    const closed = store.getSnapshot()
    actions.setViewportWidth(closed.layoutInfo.viewportWidth)
    expect(store.getSnapshot()).toBe(closed)
  })

  it.each([true, false])('clears the exit marker on a fresh opening with fullscreen=%s', (fullscreen) => {
    const { store, actions } = createLayoutStore().create()
    actions.openRightbar(true, true)
    actions.closeRightbar()
    actions.openRightbar(true, fullscreen)
    expect(store.getSnapshot().layoutInfo).toMatchObject({ rightbarShown: true, rightbarFullscreen: fullscreen, rightbarInstant: false })
  })
})

describe('drawer navigation', () => {
  it.each(['plugins' as MainPanelId, null])('closes the narrow drawer on navigation to %s', (panel) => {
    const { store, actions } = createLayoutStore().create()
    actions.setViewportWidth(390)
    actions.toggleSidebar()
    actions.selectPanel(panel)
    expect(store.getSnapshot().layoutInfo.narrowExpanded).toBe(false)
  })

  it('keeps a tablet sidebar open when navigating', () => {
    const { store, actions } = createLayoutStore().create()
    actions.setViewportWidth(768)
    actions.toggleSidebar()
    actions.selectPanel(null)
    expect(store.getSnapshot().layoutInfo.narrowExpanded).toBe(true)
  })
})
