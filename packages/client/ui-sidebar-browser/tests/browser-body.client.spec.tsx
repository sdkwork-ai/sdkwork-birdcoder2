// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import { createBrowserControllers, type BrowserChromeState, type BrowserControllerState, type BrowserInjected } from '../src/client/browser/BrowserController.ts'
import { createBrowserStore } from '../src/client/browser/store.ts'
import type { BrowserBodyProps } from '../src/client/view/BrowserBody.tsx'
import { BrowserBody } from '../src/client/view/BrowserBody.tsx'
import { WEB_BROWSER_SANDBOX } from '../src/client/view/IframePresentation.ts'
import { createIframePage } from '../src/client/pages.ts'
import { zh } from '../src/client/locales.ts'
import { browserAddressCheckpoint, type BrowserTabState } from '../src/client/browser/BrowserPersistence.ts'
import type { BrowserPageFactory, BrowserPageOptions } from '../src/client/browser/BrowserPage.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { emptyBrowserFrame, type BrowserFrameState } from '../src/client/browser/BrowserFrame.ts'
import { createHistoryList } from '../src/client/browser/collections.ts'

const SESSION = 'session' as SessionId
const TAB = 'tab' as TabId
const messages: Readonly<Record<string, string>> = zh
const lifetimes = new Set<AbortController>()
const controllers: BrowserInjected[] = []
let mountSequence = 0

function hookOf<T>(store: { subscribe(listener: () => void): () => void; getSnapshot(): T }) {
  return function useSelector<S>(select: (state: T) => S): S {
    return select(useSyncExternalStore(
      listener => store.subscribe(listener),
      () => store.getSnapshot(),
    ))
  }
}

const absentState = {
  subscribe: (_listener: () => void): (() => void) => () => {},
  getSnapshot: (): BrowserControllerState | undefined => undefined,
}

const absentChrome = {
  subscribe: (_listener: () => void): (() => void) => () => {},
  getSnapshot: (): BrowserChromeState | undefined => undefined,
}

function mountBrowser(navigation?: { readonly url?: string },
  options: {
    initial?: BrowserTabState
    createPage?: BrowserPageFactory
    refreshShortcut?: ReturnType<BrowserBodyProps['useTabInfo']>['tab']['refreshShortcut']
    surface?: 'mode' | 'sidebar'
  } = {}) {
  const store = createBrowserStore().create(`browser-body-test-${String(++mountSequence)}`)
  if (options.initial !== undefined) store.actions.replace(TAB, options.initial)
  const lifetime = new AbortController()
  lifetimes.add(lifetime)
  const injected = createBrowserControllers(store.actions, options.createPage ?? createIframePage, () => true)
  controllers.push(injected)
  const { keyedHooks, ...commands } = injected
  const tabActions = { bindCommands: vi.fn<ReturnType<BrowserBodyProps['useTabInfo']>['tab']['actions']['bindCommands']>(() => vi.fn()), openResource: vi.fn(), openTab: vi.fn(), close: vi.fn() }
  const props: Pick<BrowserBodyProps, 'sessionId' | 'useTabInfo' | 'useStore' | 'actions' | 't' | 'useBrowserState' | 'useBrowserChrome' | 'surface'>
    & Omit<BrowserInjected, 'keyedHooks'> = {
      sessionId: SESSION,
      surface: options.surface === 'sidebar' ? undefined : 'mode',
      useTabInfo: () => ({
        sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane' as PaneId, isFloating: false },
        tab: {
          id: TAB, kind: 'browser', title: 'Browser', contentId: 'sidebar://browser/1', visible: true,
          navigation: { address: 'sidebar://browser/1', params: navigation, revision: 0 },
          signal: lifetime.signal,
          actions: tabActions, refreshShortcut: options.refreshShortcut,
        },
      }),
      useStore: hookOf(store),
      actions: store.actions,
      t: (key, params) => {
        const template = messages[key] ?? key
        return params === undefined ? template : template.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name]))
      },
      ...commands,
      useBrowserState: (key: string) => {
        const state = keyedHooks.browserState(key) ?? absentState
        return useSyncExternalStore(state.subscribe, state.getSnapshot)
      },
      useBrowserChrome: (key: string) => {
        const state = keyedHooks.browserChrome(key) ?? absentChrome
        return useSyncExternalStore(state.subscribe, state.getSnapshot)
      },
    }
  const renderBody = () => render(<BrowserBody {...props as BrowserBodyProps} />)
  return {
    view: renderBody(), remount: renderBody, store, lifetime, injected, tabActions,
  }
}

afterEach(async () => {
  cleanup()
  await Promise.all(controllers.splice(0).map(controller => controller.dispose()))
  for (const lifetime of lifetimes) lifetime.abort()
  lifetimes.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('BrowserBody', () => {
  it('displays the effective browser refresh accelerator', () => {
    const mounted = mountBrowser(undefined, { refreshShortcut: { id: 'page.refresh' as never,
      label: 'Refresh', aliases: [], binding: null, keys: ['Ctrl', 'R'], aria: 'Control+R',
      modified: true, conflicts: [], issue: null } })
    expect(mounted.view.getByRole('button', { name: zh.reload }).getAttribute('aria-keyshortcuts')).toBe('Control+R')
  })
  it('shows the saved title and URL without loading until Restore is clicked', async () => {
    const target = { kind: 'https' as const, url: 'https://saved.example/page', title: 'Saved title' }
    const mounted = mountBrowser(undefined, { initial: browserAddressCheckpoint(target, 1) })
    expect(mounted.view.getAllByText(target.title).length).toBeGreaterThan(0)
    expect(mounted.view.getByText(target.url)).toBeDefined()
    expect(mounted.view.container.querySelector('[data-browser-page-chip=active]')?.textContent).toContain(target.title)
    expect(mounted.view.container.querySelector('iframe')).toBeNull()
    expect(mounted.view.getByRole('button', { name: zh.reload })).toHaveProperty('disabled', false)
    fireEvent.click(mounted.view.getByRole('button', { name: zh['restore.action'] }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.src).toBe(target.url) })
    // The strip chip still names the page; only the restore panel goes away.
    expect(mounted.view.queryByRole('button', { name: zh['restore.action'] })).toBeNull()
  })

  it('renders native error details and routes provider open requests through the source tab', () => {
    const state = createSnapshotStore<BrowserFrameState>({ ...emptyBrowserFrame(), error: { code: -105, description: 'DNS failure' } })
    const providers: BrowserPageOptions[] = []
    const mounted = mountBrowser(undefined, { createPage: (options) => {
      providers.push(options)
      return {
        presentation: { mount: () => () => {} },
        frame: { getSnapshot: () => state.getSnapshot(), subscribe: listener => state.subscribe(listener),
          loadUrl: vi.fn(), goBack: vi.fn(), goForward: vi.fn(), reload: vi.fn(), dispose: async () => {} },
      }
    } })
    expect(mounted.view.getByRole('alert').textContent).toContain('DNS failure')
    expect(mounted.view.getByRole('alert').textContent).toContain('-105')
    act(() => { state.set({ ...state.getSnapshot(), error: { code: -105, description: undefined } }) })
    // The failure page repeats the headline; the first alert is the strip.
    expect(mounted.view.container.querySelector('[role=alert]')?.textContent).toContain(zh['load.failed'])
    act(() => { providers[0]!.openRequested('https://new.example/') })
    expect(mounted.tabActions.openTab).toHaveBeenCalledExactlyOnceWith('browser', {
      params: { url: 'https://new.example/' }, revealIfOpened: false,
    })
  })

  it('routes address input to the controller and renders parser failures', async () => {
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'javascript:alert(1)' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.getByRole('alert').textContent).toBe(zh['error.protocol']) })
    expect(mounted.view.container.querySelector('iframe')).toBeNull()
    expect(mounted.view.container.querySelector('iframe')).toBeNull()
    fireEvent.change(input, { target: { value: 'file:///work/index.html' } })
    fireEvent.submit(input.closest('form')!)
    expect(mounted.view.getByRole('alert').textContent).toBe(zh['error.protocol'])
  })

  it('renders HTTPS in the fixed sandbox and follows controller history', async () => {
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'example.com/one' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    expect(input).toHaveProperty('value', 'https://example.com/one')
    let frame = mounted.view.container.querySelector('iframe')!
    expect(frame.getAttribute('src')).toBe('https://example.com/one')
    expect(frame.getAttribute('sandbox')).toBe(WEB_BROWSER_SANDBOX)
    expect(frame.getAttribute('allow')).toBeNull()
    // jsdom does not reflect the iframe referrerPolicy property to its attribute.
    expect(frame.referrerPolicy).toBe('no-referrer')
    const disableSandbox = mounted.view.getByRole('button', { name: zh['sandbox.disable'] })
    const protectedMark = disableSandbox.querySelector('svg path:last-child')?.getAttribute('d')
    fireEvent.click(disableSandbox)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBeNull() })
    expect(mounted.view.getByText(zh['sandbox.warning'])).toBeDefined()
    const enableSandbox = mounted.view.getByRole('button', { name: zh['sandbox.enable'] })
    expect(enableSandbox.querySelector('svg path:last-child')?.getAttribute('d')).not.toBe(protectedMark)
    fireEvent.click(enableSandbox)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBe(WEB_BROWSER_SANDBOX) })
    expect(mounted.view.getByRole('button', { name: zh['sandbox.disable'] }).querySelector('svg path:last-child')?.getAttribute('d')).toBe(protectedMark)

    fireEvent.change(input, { target: { value: 'https://example.com/two' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/two') })
    fireEvent.click(mounted.view.getByRole('button', { name: zh.back }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/one') })
    expect(input).toHaveProperty('value', 'https://example.com/one')
    frame = mounted.view.container.querySelector('iframe')!
    expect(frame.getAttribute('src')).toBe('https://example.com/one')
    expect(mounted.store.getSnapshot().byTab[TAB]?.index).toBe(0)
    fireEvent.click(mounted.view.getByRole('button', { name: zh.forward }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/two') })
    expect(input).toHaveProperty('value', 'https://example.com/two')

    const beforeReload = mounted.store.getSnapshot().byTab[TAB]!.request!.revision
    fireEvent.click(mounted.view.getByRole('button', { name: zh.reload }))
    expect(mounted.store.getSnapshot().byTab[TAB]!.request?.revision).toBe(beforeReload + 1)
    fireEvent.submit(input.closest('form')!)
    expect(mounted.store.getSnapshot().byTab[TAB]!.request?.revision).toBe(beforeReload + 2)
    act(() => { mounted.tabActions.bindCommands.mock.calls.at(-1)![0].refresh!() })
    expect(mounted.store.getSnapshot().byTab[TAB]!.request?.revision).toBe(beforeReload + 3)
  })

  it('marks later frame loads unknown and limits unsafe toolbar actions', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'https://example.com/one' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    fireEvent.change(input, { target: { value: 'https://example.com/two' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/two') })
    const frame = mounted.view.container.querySelector('iframe')!
    const revision = mounted.store.getSnapshot().byTab[TAB]!.request!.revision

    fireEvent.load(frame)
    expect(mounted.store.getSnapshot().byTab[TAB]?.navigation).toEqual({ status: 'known', revision })
    expect(mounted.view.getByRole('button', { name: zh.back })).toHaveProperty('disabled', false)
    fireEvent.load(frame)
    expect(mounted.store.getSnapshot().byTab[TAB]?.navigation).toEqual({ status: 'unknown', revision })
    expect(mounted.view.getByText(zh['address.changed'])).toBeDefined()
    expect(mounted.view.getByRole('button', { name: zh.back })).toHaveProperty('disabled', true)
    expect(mounted.view.getByRole('button', { name: zh.forward })).toHaveProperty('disabled', true)
    // The browser never hands a page to the system browser: that action is
    // gone from the chrome entirely.
    fireEvent.click(mounted.view.getByRole('button', { name: zh.more }))
    expect(mounted.view.queryByRole('menuitem', { name: zh.external })).toBeNull()
    expect(mounted.view.getByRole('button', { name: zh.reload })).toHaveProperty('disabled', false)
    fireEvent.click(mounted.view.getByRole('button', { name: zh.more }))
    expect(open).not.toHaveBeenCalled()

    fireEvent.click(mounted.view.getByRole('button', { name: zh.reload }))
    expect(mounted.store.getSnapshot().byTab[TAB]?.navigation).toEqual({ status: 'loading', revision: revision + 1 })
  })

  it('shows a best-effort iframe error notice until the next controlled load', async () => {
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'https://example.com/one' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    const failedFrame = mounted.view.container.querySelector('iframe')!

    fireEvent.error(failedFrame)
    expect(mounted.injected.keyedHooks.browserState(TAB)?.getSnapshot().frame.error).toBeDefined()
    await waitFor(() => { expect(mounted.view.getByText(zh['load.failed'])).toBeDefined() })
    fireEvent.click(mounted.view.getByRole('button', { name: zh.reload }))
    await waitFor(() => { expect(mounted.view.queryByText(zh['load.failed'])).toBeNull() })
    fireEvent.error(failedFrame)
    expect(mounted.view.queryByText(zh['load.failed'])).toBeNull()
  })

  it('loads loopback under the default sandbox and keeps it across sandbox changes', async () => {
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'http://localhost:5173/' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('http://localhost:5173/') })
    expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBe(WEB_BROWSER_SANDBOX)

    fireEvent.click(mounted.view.getByRole('button', { name: zh['sandbox.disable'] }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBeNull() })
    fireEvent.click(mounted.view.getByRole('button', { name: zh['sandbox.enable'] }))
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('sandbox')).toBe(WEB_BROWSER_SANDBOX) })
    expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('http://localhost:5173/')
  })

  it('consumes an initial typed navigation and keeps every page inside the browser', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const mounted = mountBrowser({ url: 'https://initial.example/path' })
    const input = mounted.view.getByRole('textbox') as HTMLInputElement
    await waitFor(() => { expect(input.value).toBe('https://initial.example/path') })
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    // Nothing in the chrome can send the page to another application.
    fireEvent.click(mounted.view.getByRole('button', { name: zh.more }))
    expect(mounted.view.queryByRole('menuitem', { name: zh.external })).toBeNull()
    expect(open).not.toHaveBeenCalled()
  })

  it('says plainly that this deployment has no browser carrier instead of pretending', () => {
    const state = createSnapshotStore<BrowserFrameState>({ ...emptyBrowserFrame(), unsupported: true })
    const mounted = mountBrowser(undefined, { createPage: () => ({
      presentation: { mount: () => () => {} },
      frame: { getSnapshot: () => state.getSnapshot(), subscribe: listener => state.subscribe(listener),
        loadUrl: vi.fn(), goBack: vi.fn(), goForward: vi.fn(), reload: vi.fn(), dispose: async () => {} },
    }) })
    expect(mounted.view.getByText(zh['carrier.missing'])).toBeDefined()
    expect(mounted.view.getByText(zh['carrier.missing.detail'])).toBeDefined()
  })

  it('keeps a rejected initial URL in the address input for editing', async () => {
    const mounted = mountBrowser({ url: 'file:/work/index.html' })
    const input = mounted.view.getByRole('textbox')
    await waitFor(() => { expect(mounted.view.getByRole('alert').textContent).toBe(zh['error.protocol']) })
    expect(input).toHaveProperty('value', 'file:/work/index.html')
    expect(mounted.view.container.querySelector('iframe')).toBeNull()
  })

  it('reloads the latest controlled URL instead of replaying the initial URL after remount', async () => {
    const mounted = mountBrowser({ url: 'https://initial.example/path' })
    const input = mounted.view.getByRole('textbox')
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://initial.example/path') })
    fireEvent.change(input, { target: { value: 'https://latest.example/path' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://latest.example/path') })

    mounted.view.unmount()
    const remounted = mounted.remount()
    await waitFor(() => { expect(remounted.container.querySelector('iframe')?.getAttribute('src')).toBe('https://latest.example/path') })
    expect(remounted.getByRole('textbox')).toHaveProperty('value', 'https://latest.example/path')
    expect(mounted.store.getSnapshot().byTab[TAB]?.entries.at(-1)?.url).toBe('https://latest.example/path')
  })

  it('opens the start page with a search field and the reader’s frequent sites', async () => {
    createHistoryList('sidebar://browser/1').visit('https://example.com/first', 'Example')
    createHistoryList('sidebar://browser/1').visit('https://docs.example.org/guide', 'Docs')
    const mounted = mountBrowser()
    const search = mounted.view.getByRole('searchbox', { name: zh['address.placeholder'] })
    expect(search.getAttribute('placeholder')).toBe(zh['address.placeholder'])
    expect(mounted.view.getByTitle('https://example.com/first')).toBeDefined()
    // An empty start-page submit puts the caret in the address field instead of loading.
    fireEvent.submit(search.closest('form')!)
    expect(document.activeElement).toBe(mounted.view.getByRole('textbox'))
    fireEvent.change(search, { target: { value: 'example.com/typed' } })
    fireEvent.submit(search.closest('form')!)
    await waitFor(() => {
      expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/typed')
    })
  })

  it('follows a start-page shortcut to its site', async () => {
    createHistoryList('sidebar://browser/1').visit('https://docs.example.org/guide', 'Docs')
    const mounted = mountBrowser()
    fireEvent.click(mounted.view.getByTitle('https://docs.example.org/guide'))
    await waitFor(() => {
      expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://docs.example.org/guide')
    })
  })

  it('shows a visited site’s own icon on the start page and in the history list', async () => {
    const icon = 'https://icon.example/fav.png'
    createHistoryList('sidebar://browser/1').visit('https://icon.example/', 'Icon site', icon)
    const mounted = mountBrowser()
    const tile = mounted.view.getByTitle('https://icon.example/')
    await waitFor(() => { expect(tile.querySelector('img')?.getAttribute('src')).toBe(icon) })
    fireEvent.click(mounted.view.getByRole('button', { name: zh.history }))
    await waitFor(() => {
      expect(mounted.view.getByRole('dialog', { name: zh.history }).querySelector('img')?.getAttribute('src')).toBe(icon)
    })
  })

  it('offers the page history from a right click or a long press of Back', async () => {
    const goTo = vi.fn()
    const calls = { goBack: vi.fn(), goForward: vi.fn() }
    const state = createSnapshotStore<BrowserFrameState>({
      ...emptyBrowserFrame(),
      canGoBack: true,
      canGoForward: true,
      target: { kind: 'https', url: 'https://second.example/', title: 'Second' },
      address: 'observed',
    })
    const mounted = mountBrowser(undefined, { createPage: () => ({
      presentation: { mount: () => () => {} },
      frame: {
        getSnapshot: () => state.getSnapshot(), subscribe: listener => state.subscribe(listener),
        loadUrl: vi.fn(), goBack: calls.goBack, goForward: calls.goForward,
        reload: vi.fn(), dispose: async () => {},
        controls: {
          history: async () => ({
            entries: [{ url: 'https://first.example/', title: 'First' }, { url: 'https://second.example/', title: 'Second' }],
            active: 1,
          }),
          goToHistory: goTo,
        },
      },
    }) })
    fireEvent.contextMenu(mounted.view.getByRole('button', { name: zh.back }))
    const menu = await mounted.view.findByRole('menu', { name: zh.back })
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
    // The menu marks the entry the page currently shows.
    expect(menu.querySelector('[aria-current=page]')?.textContent).toContain('Second')
    fireEvent.click(within(menu).getAllByRole('menuitem')[0]!)
    expect(goTo).toHaveBeenCalledWith(0)
    await waitFor(() => { expect(mounted.view.queryByRole('menu', { name: zh.back })).toBeNull() })

    // A long press opens the same menu, and the click that ends the gesture is
    // not also a navigation.
    vi.useFakeTimers()
    try {
      const back = mounted.view.getByRole('button', { name: zh.back })
      fireEvent.pointerDown(back)
      await act(async () => { vi.advanceTimersByTime(500) })
      expect(mounted.view.getByRole('menu', { name: zh.back })).toBeDefined()
      fireEvent.pointerUp(back)
      fireEvent.click(back)
      expect(calls.goBack).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves the tab strip to the host when the body fills a Sidebar tab', () => {
    const mounted = mountBrowser(undefined, { surface: 'sidebar' })
    // The host's own tab strip already lists this page; a second row of chips
    // would duplicate it in the same column.
    expect(mounted.view.queryByRole('tablist')).toBeNull()
    expect(mounted.view.getByRole('button', { name: zh.back })).toBeDefined()
    expect(mounted.view.getByRole('searchbox', { name: zh['address.placeholder'] })).toBeDefined()
  })

  it('labels the tab with the document icon instead of a placeholder', async () => {
    const state = createSnapshotStore<BrowserFrameState>({
      ...emptyBrowserFrame(),
      target: { kind: 'https', url: 'https://example.com/', title: 'Example' },
      address: 'observed',
      favicon: 'https://example.com/icon.png',
    })
    const mounted = mountBrowser(undefined, { createPage: () => ({
      presentation: { mount: () => () => {} },
      frame: {
        getSnapshot: () => state.getSnapshot(), subscribe: listener => state.subscribe(listener),
        loadUrl: vi.fn(), goBack: vi.fn(), goForward: vi.fn(), reload: vi.fn(), dispose: async () => {},
      },
    }) })
    await waitFor(() => {
      expect(mounted.view.container.querySelector('img')?.getAttribute('src')).toBe('https://example.com/icon.png')
    })
  })

  it('shows the page zoom inside the address field and resets it from there', async () => {
    const state = createSnapshotStore<BrowserFrameState>({
      ...emptyBrowserFrame(),
      target: { kind: 'https', url: 'https://example.com/', title: 'Example' },
      address: 'observed',
    })
    const mounted = mountBrowser(undefined, { createPage: () => ({
      presentation: { mount: () => () => {} },
      frame: {
        getSnapshot: () => state.getSnapshot(), subscribe: listener => state.subscribe(listener),
        loadUrl: vi.fn(), goBack: vi.fn(), goForward: vi.fn(), reload: vi.fn(), dispose: async () => {},
        controls: {
          setZoom: (percent: number) => { state.set({ ...state.getSnapshot(), zoomPercent: percent }) },
          setMuted: vi.fn(),
        },
      },
    }) })
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).toBeNull() })
    act(() => { mounted.injected.zoom(TAB, 1) })
    const badge = await mounted.view.findByRole('button', { name: zh['zoom.reset'] })
    expect(badge.textContent).toBe(zh['zoom.label'].replace('{percent}', '110'))
    fireEvent.click(badge)
    await waitFor(() => { expect(mounted.view.queryByRole('button', { name: zh['zoom.reset'] })).toBeNull() })
  })

  it('follows the desktop browser keyboard grammar', async () => {
    const mounted = mountBrowser()
    const domain = mounted.view.container.querySelector('[data-browser-root]')!
    const input = mounted.view.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'https://example.com/keyboard' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(mounted.view.container.querySelector('iframe')).not.toBeNull() })
    fireEvent.keyDown(domain, { key: 't', ctrlKey: true })
    expect(mounted.tabActions.openTab).toHaveBeenCalledWith('browser', { revealIfOpened: false })
    fireEvent.keyDown(domain, { key: 'w', ctrlKey: true })
    expect(mounted.tabActions.close).toHaveBeenCalledOnce()
    fireEvent.keyDown(domain, { key: 'l', ctrlKey: true })
    expect(document.activeElement).toBe(mounted.view.getByRole('textbox'))
    fireEvent.keyDown(domain, { key: 'h', ctrlKey: true })
    await waitFor(() => { expect(mounted.view.getByRole('dialog', { name: zh.history })).toBeDefined() })
    fireEvent.keyDown(domain, { key: 'Escape' })
    await waitFor(() => { expect(mounted.view.queryByRole('dialog', { name: zh.history })).toBeNull() })
    const before = mounted.store.getSnapshot().byTab[TAB]!.request!.revision
    fireEvent.keyDown(domain, { key: 'F5' })
    expect(mounted.store.getSnapshot().byTab[TAB]!.request?.revision).toBe(before + 1)
    fireEvent.keyDown(domain, { key: 'ArrowLeft', altKey: true })
    fireEvent.keyDown(domain, { key: 'ArrowRight', altKey: true })
    fireEvent.keyDown(domain, { key: 'd', ctrlKey: true })
    fireEvent.keyDown(domain, { key: 'p', ctrlKey: true })
    fireEvent.keyDown(domain, { key: 'F12' })
    fireEvent.keyDown(domain, { key: 'f', ctrlKey: true })
    await waitFor(() => { expect(mounted.view.getByRole('search', { name: zh.find })).toBeDefined() })
    fireEvent.keyDown(domain, { key: 'Escape' })
    await waitFor(() => { expect(mounted.view.queryByRole('search', { name: zh.find })).toBeNull() })
    fireEvent.keyDown(domain, { key: '=', ctrlKey: true })
    fireEvent.keyDown(domain, { key: '-', ctrlKey: true })
    fireEvent.keyDown(domain, { key: '0', ctrlKey: true })
    fireEvent.keyDown(domain, { key: 'i', ctrlKey: true, shiftKey: true })
  })

  it('runs the action each chord pressed inside the page names', async () => {
    let options: BrowserPageOptions | undefined
    const frame = emptyBrowserFrame()
    const mounted = mountBrowser(undefined, { createPage: (pageOptions) => {
      options = pageOptions
      return {
        presentation: { mount: () => () => {} },
        frame: {
          getSnapshot: () => frame, subscribe: () => () => {},
          loadUrl: vi.fn(), goBack: vi.fn(), goForward: vi.fn(), reload: vi.fn(), dispose: async () => {},
        },
      }
    } })
    await waitFor(() => { expect(options).toBeDefined() })
    options?.shortcut?.('new-tab')
    expect(mounted.tabActions.openTab).toHaveBeenCalledWith('browser', { revealIfOpened: false })
    options?.shortcut?.('close-tab')
    expect(mounted.tabActions.close).toHaveBeenCalledOnce()
    options?.shortcut?.('focus-address')
    expect(document.activeElement).toBe(mounted.view.getByRole('textbox'))
    options?.shortcut?.('find')
    await waitFor(() => { expect(mounted.view.getByRole('search', { name: zh.find })).toBeDefined() })
    options?.shortcut?.('history')
    await waitFor(() => { expect(mounted.view.getByRole('dialog', { name: zh.history })).toBeDefined() })
    // Every remaining chord reaches the chrome even on a page with no live
    // document or controls, so a key the browser owns never throws.
    for (const command of ['zoom-in', 'zoom-out', 'zoom-reset', 'back', 'forward', 'bookmark', 'reload', 'devtools'] as const) {
      expect(() => { options?.shortcut?.(command) }).not.toThrow()
    }
  })

  it('walks the address suggestions with the arrow keys and follows Enter', async () => {
    createHistoryList('sidebar://browser/1').visit('https://github.com/', 'GitHub')
    const mounted = mountBrowser()
    const input = mounted.view.getByRole('textbox') as HTMLInputElement
    act(() => { input.focus() })
    fireEvent.change(input, { target: { value: 'git' } })
    const options = await mounted.view.findAllByRole('option')
    expect(options.length).toBeGreaterThanOrEqual(2)
    // The typed value is the first row until the reader moves.
    expect(options[0]?.getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    await waitFor(() => {
      expect(mounted.view.getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true')
    })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    await waitFor(() => {
      expect(mounted.view.getAllByRole('option')[0]?.getAttribute('aria-selected')).toBe('true')
    })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => {
      expect(mounted.view.container.querySelector('iframe')?.getAttribute('src')).toBe('https://github.com/')
    })
    // Following a suggestion closes the list the way a browser does.
    await waitFor(() => { expect(mounted.view.queryByRole('listbox')).toBeNull() })
  })

})
