/** Register the HTTP(S) Browser tab type in the right Sidebar. */
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import { BrowserBody, type BrowserBodyProps } from './view/BrowserBody.tsx'
import { BrowserTitle } from './view/BrowserTitle.tsx'
import { createBrowserControllers } from './browser/BrowserController.ts'
import type { BrowserInjected } from './browser/BrowserController.ts'
import { browserPageFactory } from './carrier.ts'
import { createElectronPage } from './electron/pages.ts'
import type { DesktopBrowserBridge } from '../types.ts'
import { browserWorkspace } from './electron/workspace.ts'
import type { BrowserPageFactory } from './browser/BrowserPage.ts'
import { BROWSER_ID, BROWSER_KIND, browserDefinition } from './definition.tsx'
import { en, ja, es, fr, de, ru, pt, zh } from './locales.ts'
import { createBrowserStore } from './browser/store.ts'
import type { GuidePins } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-sdkwork-app-modes/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { BrowserRailEntry, type BrowserRailEntryInjected } from './mode/RailEntry.tsx'
import { BrowserPage as BrowserModePage, type BrowserPageProps } from './mode/BrowserPage.tsx'
import { readLocalStorage, readSearchEnginePreference } from './preferences.ts'

export type { BrowserBodyProps } from './view/BrowserBody.tsx'
export type { BrowserChromeState, BrowserControllerState, BrowserInjected, BrowserMountRequest, BrowserPanel } from './browser/BrowserController.ts'
export type { BrowserFindState, BrowserFrame, BrowserFrameControls, BrowserFrameState, BrowserGuestNotice, BrowserLoadError, BrowserSandboxControl } from './browser/BrowserFrame.ts'
export type { BrowserPage, BrowserPageFactory, BrowserPageOptions } from './browser/BrowserPage.ts'
export type { BrowserPresentation } from './view/BrowserPresentation.ts'
export type { BrowserFailure, BrowserHistoryEntry, BrowserNavigationStatus, BrowserTabState } from './browser/BrowserPersistence.ts'
export type { BrowserBookmark } from './browser/bookmarks.ts'
export type { BrowserHistoryEntry as BrowserVisit } from './browser/history.ts'
export type { BrowserOpenPage, BrowserState } from './browser/store.ts'
export type { BrowserAddressFailure, BrowserAddressResult, BrowserSearchEngine, BrowserTarget } from './browser/url.ts'
export type { SidebarBrowserKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    /** Optional initial Browser URL. */
    browser: { readonly url?: string }
  }
}

/**
 * Guide cards this type leaves off the start page until the reader pins one.
 * Only the provider's OWN card is listed: the host's card of the same kind
 * (the one the product shipped before this plugin) keeps its pin state, so an
 * existing reader still finds a Browser door on the start page.
 */
const DEFAULT_UNPINNED: readonly string[] = [`${BROWSER_ID}:${BROWSER_KIND}`]

/**
 * The workspace the mode page is scoped to, read from the live workspace list.
 * The mode page has no Session, so the first workspace of the current list is
 * the reader's default target; before one is picked there is no workspace and
 * the page falls back to its page-wide storage key.
 * @param ctx - the client context.
 * @returns the workspace path when one is known.
 */
function workspacePathOf(ctx: Context): { readonly workspacePath?: string } {
  const workspaces = ctx.get('workspaces') as { list?: { getSnapshot(): { readonly items?: readonly { readonly path?: string }[] } } } | undefined
  const path = workspaces?.list?.getSnapshot().items?.[0]?.path
  return path === undefined ? {} : { workspacePath: path }
}

/** The app-mode id the rail entry and the mode page are keyed by. */
const BROWSER_MODE = 'browser' as const

/** Required Browser services. */
export const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']

/** Register the Browser type, localized guide entry, body, and title. */
export function apply(ctx: Context): void {
  const namespace = 'sidebarBrowser'
  const t = ctx.locale.bind(namespace)
  ctx.inject(['shortcuts'], (ctx) => {
    ctx.effect(() => ctx.shortcuts.register({
      id: 'browser.new' as ShortcutCommandId, label: () => t('guide.title'), aliases: ['browser', 'new browser tab'],
      defaults: {
        'desktop:macos': { code: 'KeyT', modifiers: ['primary'] },
        'desktop:windows': { code: 'KeyT', modifiers: ['primary'] },
        'desktop:linux': { code: 'KeyT', modifiers: ['primary'] },
        'web:macos': { code: 'KeyT', modifiers: ['primary', 'alt'] },
        'web:windows': { code: 'KeyT', modifiers: ['primary', 'alt'] },
      },
      // Each tab plugin owns its command's availability, localized refusal, and tab kind.
      /* jscpd:ignore-start */
      regions: ['page', 'editable', 'terminal'], modals: [],
      resolve: ({ target: element }) => {
        const target = ctx.sidebarRight.commandTarget(element)
        if (target === undefined) return { status: 'blocked', reason: t('shortcut.noSession') }
        return { status: 'handled', run: () => { ctx.sidebarRight.openTabFromTarget('browser', target) } }
      },
      /* jscpd:ignore-end */
    }), 'ui-sidebar-browser: shortcut')
  })
  const store = createBrowserStore()
  const openTabs = ctx.sidebarRight.openTabs
  const carrier = (globalThis as typeof globalThis & {
    dshDesktop?: { readonly protocolVersion: number; readonly browser?: DesktopBrowserBridge }
  }).dshDesktop
  const desktop = carrier?.protocolVersion === 1 ? carrier.browser : undefined
  ctx.effect(() => ctx.locale.register(namespace, { zh, en, ja, es, fr, de, ru, pt }), 'ui-sidebar-browser.copy')
  ctx.effect(() => ctx.sidebarRightTabs.register({ ...browserDefinition(t), keepMounted: desktop !== undefined }), 'ui-sidebar-browser.type')
  // The Browser is OFF the "+ / start page" list until the reader asks for it:
  // opening a site from a conversation link still works, but the product's
  // first-run surface stays task-focused. The guide's own More menu turns the
  // card back on, and `DEFAULT_UNPINNED` records the choice only once.
  ctx.effect(() => {
    const pins = ctx.get('sidebarRightGuidePins') as GuidePins | undefined
    if (pins === undefined) return () => {}
    pins.settleDefaults(DEFAULT_UNPINNED)
    return () => {}
  }, 'ui-sidebar-browser: default-off guide card')
  /**
   * Install the page seats for one carrier. The Session-scoped controllers map
   * is shared between the seat and the notice path, so a main-process notice
   * reaches the page that owns its guest.
   */
  const installFrames = (scope: Context, factory: (sessionId: BrowserBodyProps['sessionId']) => BrowserPageFactory): void => {
    const controllers = new Map<BrowserBodyProps['sessionId'], BrowserInjected>()
    scope.effect(() => async () => {
      const pending = [...controllers.values()].map(controller => controller.dispose())
      controllers.clear()
      await Promise.all(pending)
    }, 'ui-sidebar-browser.frames')
    scope.effect(() => scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name: 'sidebar.right.pane.tab', key: BROWSER_ID, locale: namespace, store,
      inject: (sessionId, actions) => {
        const existing = controllers.get(sessionId)
        if (existing !== undefined) {
          existing.rebind(actions)
          return existing
        }
        const controller = createBrowserControllers(actions, factory(sessionId), tabId =>
          openTabs.getSnapshot().some(tab => tab.sessionId === sessionId && tab.tabId === tabId))
        controllers.set(sessionId, controller)
        return controller
      },
    }, BrowserBody)), 'ui-sidebar-browser.body')
  }
  if (desktop === undefined) {
    // No Electron shell: the host streams a real Chromium page. Registration
    // stays synchronous; a deployment without an engine reports that through
    // the page's own error state.
    installFrames(ctx, () => browserPageFactory)
  } else {
    // The address bar resolves free text with the reader's own engine choice,
    // read at submit time so a change reaches the next search.
    ctx.inject(['workspaces'], (scope) => {
      installFrames(scope, sessionId => options => createElectronPage({
        ...options,
        searchEngine: () => readSearchEnginePreference(readLocalStorage()),
      }, desktop, signal => browserWorkspace(scope.workspaces.list, sessionId, signal)))
    })
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: BROWSER_ID, store,
  }, BrowserTitle)), 'ui-sidebar-browser.title')
  // The Browser MODE: one icon in the left mode rail (off the rail until the
  // reader ticks it in 自定义模式栏) and its page in the center column. The
  // page reuses this package's chrome, so the two surfaces cannot drift.
  ctx.effect(() => ctx.slots.inject('mode.rail.entry', () => ctx.slots.register({
    name: 'mode.rail.entry',
    key: BROWSER_MODE,
    locale: namespace,
    inject: (): BrowserRailEntryInjected => ({ mode: BROWSER_MODE }),
  }, BrowserRailEntry)), 'ui-sidebar-browser: mode rail entry')
  ctx.effect(() => ctx.slots.inject('mode.page', () => ctx.slots.register({
    name: 'mode.page',
    key: BROWSER_MODE,
    locale: namespace,
    inject: (): BrowserPageProps => ({ t, ...workspacePathOf(ctx) }),
  }, BrowserModePage)), 'ui-sidebar-browser: mode page')
}
