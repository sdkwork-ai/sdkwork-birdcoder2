/** Native webview events controlled by each test; presentation and navigation stay real. */
import { vi } from 'vitest'
import type {
  DesktopBrowserBridge, DesktopBrowserLeaseId, DesktopBrowserReservation, DesktopBrowserShortcut,
} from '../src/types.ts'
import type { BrowserTabState } from '../src/client/browser/BrowserPersistence.ts'
import { createElectronPage } from '../src/client/electron/pages.ts'
import { ElectronWebviewPresentation } from '../src/client/electron/ElectronWebviewPresentation.ts'

let sequence = 0

/**
 * @param initial - saved navigation the page restores.
 * @param options - the chrome's consumer for chords pressed inside the page.
 * @returns one isolated, explicitly mounted page with native operations replaced by spies.
 */
export function electronFixture(initial?: BrowserTabState,
  options: { readonly shortcut?: (command: DesktopBrowserShortcut) => void } = {}) {
  const opens = new Set<(url: string) => void>()
  const favicons = new Set<(url: string) => void>()
  const shortcuts = new Set<(command: DesktopBrowserShortcut) => void>()
  const reservation: DesktopBrowserReservation = { lease: `lease-${++sequence}` as DesktopBrowserLeaseId, partition: 'partition' }
  const bridge = {
    acquire: vi.fn(async (_workspace: string) => reservation),
    release: vi.fn(async (_lease: DesktopBrowserLeaseId) => {}),
    onOpenRequested: vi.fn((_lease: DesktopBrowserLeaseId, listener: (url: string) => void) => {
      opens.add(listener)
      return () => { opens.delete(listener) }
    }),
    onFavicon: vi.fn((_lease: DesktopBrowserLeaseId, listener: (url: string) => void) => {
      favicons.add(listener)
      return () => { favicons.delete(listener) }
    }),
    history: vi.fn(async (_lease: DesktopBrowserLeaseId) => ({
      entries: [{ url: 'https://first.example/', title: 'First' }, { url: 'https://second.example/', title: 'Second' }],
      active: 1,
    })),
    goToHistoryEntry: vi.fn(async (_lease: DesktopBrowserLeaseId, _index: number) => {}),
    onShortcut: vi.fn((_lease: DesktopBrowserLeaseId, listener: (command: DesktopBrowserShortcut) => void) => {
      shortcuts.add(listener)
      return () => { shortcuts.delete(listener) }
    }),
  } satisfies DesktopBrowserBridge
  const workspace = vi.fn(async (_signal: AbortSignal) => 'cwd:/workspace')
  const persist = vi.fn()
  const openRequested = vi.fn()
  const page = createElectronPage({
    initial, persist, openRequested,
    ...options.shortcut === undefined ? {} : { shortcut: options.shortcut },
  }, bridge, workspace)
  const presentation = page.presentation
  if (!(presentation instanceof ElectronWebviewPresentation)) throw new Error('expected the Electron presentation')
  const create = presentation.createElement.bind(presentation)
  const guests: ReturnType<typeof prepareGuest>[] = []
  function prepareGuest(approved: DesktopBrowserReservation) {
    const element = create(approved)
    const state = { url: 'about:blank', title: '', loading: true, back: false, forward: false, ready: false }
    // Electron refuses the guest-only commands until the tag is attached and
    // `dom-ready` fired, so the fixture refuses them too.
    const requireReady = (): void => {
      if (!state.ready) {
        throw new Error('The WebView must be attached to the DOM and the dom-ready event emitted before this method can be called.')
      }
    }
    const methods = {
      loadURL: vi.fn(async (_url: string) => {}), getURL: vi.fn(() => state.url), getTitle: vi.fn(() => state.title),
      canGoBack: () => state.back, canGoForward: () => state.forward, clearHistory: vi.fn(),
      goBack: vi.fn(), goForward: vi.fn(), reload: vi.fn(), isLoading: () => state.loading,
      setZoomFactor: vi.fn((_factor: number) => { requireReady() }),
      setAudioMuted: vi.fn((_muted: boolean) => { requireReady() }),
    }
    Object.assign(element, methods)
    const emit = (type: string, fields: object = {}): void => {
      if (type === 'dom-ready') state.ready = true
      element.dispatchEvent(Object.assign(new Event(type), fields))
    }
    return { element, state, emit, ...methods }
  }
  const createElement = vi.spyOn(presentation, 'createElement').mockImplementation((approved) => {
    const guest = prepareGuest(approved)
    guests.push(guest)
    return guest.element
  })
  const host = document.createElement('div')
  host.id = `electron-fixture-${sequence}`
  document.body.append(host)
  // Every Electron frame builds its chrome controls; `undefined` is the shape of
  // a carrier that has none, and this fixture is never one of those. Narrowing
  // once here keeps each spec on the actual object instead of `?.` chains.
  const frame = page.frame
  const controls = frame.controls
  if (controls === undefined) throw new Error('electron fixture: the frame exposes no chrome controls')
  return {
    ...page,
    frame: Object.assign(frame, { controls }),
    presentation, bridge, workspace, persist, openRequested, opens, favicons, shortcuts, guests, host, reservation,
    mount: () => presentation.mount(host.id),
    async guest() {
      await vi.waitFor(() => { expectGuest() })
      return guests.at(-1)!
    },
    async dispose() {
      await page.frame.dispose()
      createElement.mockRestore()
      host.remove()
    },
  }
  function expectGuest(): void {
    if (host.firstElementChild === null || guests.length === 0) throw new Error('guest has not attached')
  }
}
