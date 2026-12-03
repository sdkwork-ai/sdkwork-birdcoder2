/**
 * The Browser mode page: a full-width browser in the frame's center column.
 *
 * The page renders the SAME chrome as the right Sidebar's Browser tab
 * (`BrowserBody`): address parsing, bookmarks, history, find, zoom and the
 * overflow actions behave identically in both places, because there is one
 * implementation and two surfaces. What differs is the surface grid — a mode
 * page IS the core column, so this page owns its single browser page instead
 * of sitting inside a conversation's tabs.
 *
 * Bookmark and history lists are keyed by the page's own workspace identity (or
 * a page-wide key before a workspace is picked), so one workspace's saved pages
 * point at the same sites from either surface.
 */
import { useCallback, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createBrowserControllers } from '../browser/BrowserController.ts'
import { createBrowserStore } from '../browser/store.ts'
import { createElectronPage } from '../electron/pages.ts'
import { browserPageFactory } from '../carrier.ts'
import { readLocalStorage, readSearchEnginePreference } from '../preferences.ts'
import type { BrowserBodyProps } from '../view/BrowserBody.tsx'
import { BrowserBody } from '../view/BrowserBody.tsx'
import type { DesktopBrowserBridge } from '../../types.ts'
import css from './BrowserPage.module.css'

/** The browser page's own tab id; the mode renders exactly one browser. */
const PAGE_TAB = 'browser-mode' as BrowserBodyProps['sessionId']

/** The page-wide storage key used before a workspace is picked. */
const PAGE_SCOPE = 'mode'

/** The page's own pane and surface ids, as the tab contract expects. */
const PAGE_PANE = 'browser-mode-pane'
const PAGE_SURFACE = 'sidebar://browser-mode'

/** The page's lifetime; one per page, aborted when the page unmounts. */
const PAGE_SIGNAL = new AbortController().signal

/** Composed props for the Browser mode page. */
export interface BrowserPageProps {
  /** The locale seat, bound to the browser namespace. */
  readonly t: BrowserBodyProps['t']
  /** The workspace this page belongs to, when the frame knows one. */
  readonly workspacePath?: string
}

/** The window's Electron browser carrier, when this shell has one. */
function desktopBridge(): DesktopBrowserBridge | undefined {
  const carrier = (globalThis as typeof globalThis & {
    dshDesktop?: { readonly protocolVersion: number; readonly browser?: DesktopBrowserBridge }
  }).dshDesktop
  return carrier?.protocolVersion === 1 ? carrier.browser : undefined
}

/**
 * One keyed observable projected into React state.
 * @param source - the controller's observable for this page, or undefined while absent.
 * @returns the current snapshot, or undefined while there is no source.
 */
function useSource<T>(source: HostObservable<T> | undefined): T | undefined {
  const subscribe = useCallback((listener: () => void) => source?.subscribe(listener) ?? (() => {}), [source])
  const getSnapshot = useCallback(() => source?.getSnapshot(), [source])
  return useSyncExternalStore(subscribe, getSnapshot)
}

/**
 * The page's tab record, as the chrome's owner props expect it.
 * @param t - the locale seat for the fallback title.
 * @param host - the page's store and controller set.
 * @param scope - the workspace key the page is scoped to.
 * @returns the tab record, stable for this page.
 */
function pageTab(
  t: BrowserBodyProps['t'],
  host: { readonly tabId: BrowserBodyProps['sessionId'] } & ReturnType<typeof controllersFor>,
  scope: string,
) {
  return {
    id: host.tabId,
    kind: 'browser',
    title: t('type.label'),
    contentId: host.tabId,
    visible: true,
    signal: PAGE_SIGNAL,
    navigation: { address: `${PAGE_SURFACE}/${scope}`, params: undefined, revision: 0 },
    actions: {
      bindCommands: () => () => {},
      openResource: () => {},
      // A page that asks for another tab lands in this page's single slot: a
      // mode page has no strip to open a second browser in.
      openTab: (_kind: string, options?: { readonly params?: unknown }) => {
        const url = (options?.params as { readonly url?: string } | undefined)?.url
        if (url !== undefined) host.controllers.loadUrl(host.tabId as unknown as Parameters<typeof host.controllers.loadUrl>[0], url)
      },
      close: () => {},
    },
  }
}

/**
 * Build the page's store and controller set.
 * @param bridge - the shell's guest carrier, when it has one.
 * @param scope - the workspace key this page is scoped to.
 * @returns the store, the controller set, and the page's tab id.
 */
function controllersFor(bridge: DesktopBrowserBridge | undefined, scope: string) {
  const store = createBrowserStore().create(`browser-mode:${scope}`)
  const controllers = createBrowserControllers(
    store.actions,
    options => bridge === undefined
      ? browserPageFactory(options)
      : createElectronPage({
        ...options,
        searchEngine: () => readSearchEnginePreference(readLocalStorage()),
      }, bridge, () => Promise.resolve(`workspace:${scope}`)),
    () => false,
  )
  return { store, controllers, tabId: PAGE_TAB }
}

/**
 * Render the Browser mode page.
 * @param props - the locale seat and the page's workspace identity.
 * @returns the full browser chrome.
 */
export function BrowserPage({ t, workspacePath }: BrowserPageProps): ReactNode {
  const scope = workspacePath ?? PAGE_SCOPE
  // One store and controller set for THIS page: the browser IS the page, so
  // nothing here is shared with a conversation's sidebar tabs.
  const host = useMemo(
    () => controllersFor(desktopBridge(), scope),
    [scope],
  )
  const tab = useMemo(() => pageTab(t, host, scope), [host, scope, t])
  const subscribeStore = useCallback((listener: () => void) => host.store.subscribe(listener), [host])
  const readStore = useCallback(() => host.store.getSnapshot(), [host])
  const storeState = useSyncExternalStore(subscribeStore, readStore)

  const useTabInfo = useCallback(() => ({
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: PAGE_PANE, isFloating: false },
    tab,
  }), [tab])
  const useStore = useCallback(
    <S,>(select: (value: typeof storeState) => S): S => select(storeState),
    [storeState],
  )
  const useBrowserState = useCallback(
    (key: string) => useSource(host.controllers.keyedHooks.browserState(key)),
    [host],
  )
  const useBrowserChrome = useCallback(
    (key: string) => useSource(host.controllers.keyedHooks.browserChrome(key)),
    [host],
  )

  // The chrome takes the sidebar tab's composed props. A mode page has no
  // slot seat to derive them from, so they are assembled here from the same
  // shares: the tab record, the store's writer, and this page's controllers.
  const props = {
    ...host.controllers,
    surface: 'mode' as const,
    useTabInfo,
    useStore,
    actions: host.store.actions,
    t,
    useBrowserState,
    useBrowserChrome,
  } as unknown as BrowserBodyProps

  return (
    <div className={css.page} data-mode-page="browser">
      <BrowserBody {...props} />
    </div>
  )
}
