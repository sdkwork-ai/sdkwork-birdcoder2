/** Persisted Browser tab snapshots shared by the body and title slots. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { BrowserTabState } from './BrowserPersistence.ts'

/** One open Browser page, as the panel's own tab strip lists it. */
export interface BrowserOpenPage {
  readonly tabId: TabId
  /** The chip's text: the page title the last observation recorded. */
  readonly title: string
  /** The page's saved address, so a chip can reopen it. */
  readonly url?: string
}

/** All Browser tabs in one Session-scoped store. */
export interface BrowserState {
  byTab: Record<TabId, BrowserTabState>
  /** Open Browser pages in this Session, in strip order (others are appended by the strip). */
  openTabs?: BrowserOpenPage[]
}

type BrowserActions = {
  replace: (draft: BrowserState, tabId: TabId, state: BrowserTabState) => void
  forget: (draft: BrowserState, tabId: TabId) => void
  welcome: (draft: BrowserState, tabId: TabId) => void
}

/**
 * Declare the Session-scoped Browser persistence store.
 * @returns a fresh store handle for Slot registration.
 */
export function createBrowserStore(): EngineStoreHandle<BrowserState, BrowserActions> {
  return defineStore({
    init: (): BrowserState => ({ byTab: {}, openTabs: [] }),
    persist: 'dsh.sidebar-browser.v1',
    actions: {
      replace: (draft, tabId: TabId, state: BrowserTabState) => {
        draft.byTab[tabId] = state
        // A page announcing itself joins the strip; the panel body calls this
        // once on mount so the strip lists exactly the pages that ever opened.
        // An empty record (a page that opened nothing yet) has no chip title.
        const [target] = state.index < 0 ? [] : [state.entries[state.index]]
        if (target === undefined) return
        const pages = draft.openTabs ?? []
        const existing = pages.find(page => page.tabId === tabId)
        draft.openTabs = existing === undefined
          ? [...pages, { tabId, title: target.title, url: target.url }]
          : pages.map(page => page.tabId === tabId ? { ...page, title: target.title, url: target.url } : page)
      },
      welcome: (draft, tabId: TabId) => {
        const pages = draft.openTabs ?? []
        if (pages.some(page => page.tabId === tabId)) return
        draft.openTabs = [...pages, { tabId, title: '' }]
      },
      forget: (draft, tabId: TabId) => {
        const byTab: BrowserState['byTab'] = {}
        for (const [id, state] of Object.entries(draft.byTab) as [TabId, BrowserTabState][]) {
          if (id !== tabId) byTab[id] = state
        }
        draft.byTab = byTab
        draft.openTabs = (draft.openTabs ?? []).filter(page => page.tabId !== tabId)
      },
    },
  })
}

/** Browser store handle shared by body and title registrations. */
export type BrowserStore = ReturnType<typeof createBrowserStore>
