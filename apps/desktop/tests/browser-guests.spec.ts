import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'

// The guest module only owns session policy and the window events it binds; the
// native session below stands in for the partition it would configure.
vi.mock('electron', () => ({
  app: { isPackaged: true },
  session: { fromPartition: () => ({
    setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(), on: vi.fn(), webRequest: { onBeforeRequest: vi.fn() },
  }) },
}))

const { DesktopBrowserGuests, guestShortcut } = await import('../src/browser-guests.ts')
const { DESKTOP_IPC } = await import('../src/ipc.ts')

/**
 * Build one attached guest, the way the application document attaches it.
 * @returns the owner window contents, the guest, and the lease they share.
 */
function fixture(pageMenu?: ReturnType<typeof vi.fn>) {
  const owner = Object.assign(new EventEmitter(), { send: vi.fn(), isDestroyed: () => false })
  const window = { webContents: owner }
  const guests = new DesktopBrowserGuests(() => undefined, pageMenu as never)
  guests.bind(window as never, () => () => {})
  const reservation = guests.acquire(owner as never, 'workspace:test')
  const navigation = {
    getAllEntries: () => [{ url: 'https://a.example/', title: 'A' }, { url: 'https://b.example/', title: 'B' }],
    getActiveIndex: () => 1,
    goToIndex: vi.fn(),
    canGoBack: () => true,
    canGoForward: () => false,
    goBack: vi.fn(),
    goForward: vi.fn(),
  }
  const guest = new EventEmitter() as EventEmitter & {
    getURL(): string
    setWindowOpenHandler(value: unknown): void
    isDestroyed(): boolean
    close(): void
  }
  Object.assign(guest, {
    getURL: () => `about:blank#${reservation.lease}`,
    setWindowOpenHandler: vi.fn(),
    isDestroyed: () => false,
    navigationHistory: navigation,
    close: () => { guest.emit('destroyed') },
  })
  const attach = (): void => {
    const event = { preventDefault: vi.fn() }
    owner.emit('will-attach-webview', event, {}, { src: guest.getURL(), partition: reservation.partition })
    expect(event.preventDefault).not.toHaveBeenCalled()
    owner.emit('did-attach-webview', {}, guest)
    guest.emit('dom-ready')
  }
  return { owner, guest, reservation, guests, attach, navigation }
}

it('forwards the attached guest’s own icon and refuses anything else', () => {
  const f = fixture()
  // An unattached guest has no lease, so nothing may be attributed to the page.
  f.guest.emit('page-favicon-updated', {}, ['https://cdn.test/early.png'])
  expect(f.owner.send).not.toHaveBeenCalled()
  f.attach()
  f.guest.emit('page-favicon-updated', {}, ['https://cdn.test/icon.png'])
  expect(f.owner.send).toHaveBeenCalledWith(DESKTOP_IPC.browserFavicon,
    { lease: f.reservation.lease, url: 'https://cdn.test/icon.png' })
  f.owner.send.mockClear()
  f.guest.emit('page-favicon-updated', {}, ['javascript:alert(1)'])
  f.guest.emit('page-favicon-updated', {}, [])
  f.guest.emit('page-favicon-updated', {}, [42])
  expect(f.owner.send).not.toHaveBeenCalled()
})

it('stops reporting an icon once the lease is released', async () => {
  const f = fixture()
  f.attach()
  await f.guests.release(f.owner as never, f.reservation.lease)
  f.owner.send.mockClear()
  f.guest.emit('page-favicon-updated', {}, ['https://cdn.test/late.png'])
  expect(f.owner.send).not.toHaveBeenCalled()
})

it('reads the guest’s own history and shows one of its entries', () => {
  const f = fixture()
  f.attach()
  const request = { lease: f.reservation.lease }
  expect(f.guests.history(f.owner as never, request)).toEqual({
    entries: [{ url: 'https://a.example/', title: 'A' }, { url: 'https://b.example/', title: 'B' }],
    active: 1,
  })
  f.guests.goToHistoryEntry(f.owner as never, { ...request, index: 0 })
  expect(f.navigation.goToIndex).toHaveBeenCalledWith(0)
  // A request outside the page's own history, or one that is not an index,
  // is refused instead of reaching the guest.
  f.guests.goToHistoryEntry(f.owner as never, { ...request, index: 9 })
  f.guests.goToHistoryEntry(f.owner as never, { ...request, index: '1' })
  expect(f.navigation.goToIndex).toHaveBeenCalledOnce()
})

it('answers a page right-click with the shell’s menu, and only for its own guest', () => {
  const pageMenu = vi.fn()
  const f = fixture(pageMenu)
  const params = { x: 12, y: 34, selectionText: '', isEditable: false }
  // Before the guest is bound there is no page this menu belongs to.
  f.guest.emit('context-menu', {}, params)
  expect(pageMenu).not.toHaveBeenCalled()
  f.attach()
  f.guest.emit('context-menu', {}, params)
  expect(pageMenu).toHaveBeenCalledWith(f.guest, f.owner, params)
})

/** @returns one Chromium key event with the browser defaults a page would send. */
function key(fields: { key: string } & Record<string, unknown>): never {
  return {
    type: 'keyDown', isAutoRepeat: false, control: false, meta: false, shift: false, alt: false,
    ...fields,
  } as never
}

it('recognizes only the browser chords a focused page must not swallow', () => {
  expect(guestShortcut(key({ meta: true, key: 'l' }), false)).toBe('focus-address')
  expect(guestShortcut(key({ control: true, key: 'f' }), false)).toBe('find')
  expect(guestShortcut(key({ control: true, key: 'd' }), false)).toBe('bookmark')
  expect(guestShortcut(key({ control: true, key: 'h' }), false)).toBe('history')
  expect(guestShortcut(key({ control: true, key: '=' }), false)).toBe('zoom-in')
  expect(guestShortcut(key({ control: true, key: '+' }), false)).toBe('zoom-in')
  expect(guestShortcut(key({ control: true, key: '-' }), false)).toBe('zoom-out')
  expect(guestShortcut(key({ control: true, key: '0' }), false)).toBe('zoom-reset')
  expect(guestShortcut(key({ key: 'F5' }), false)).toBe('reload')
  expect(guestShortcut(key({ alt: true, key: 'ArrowLeft' }), false)).toBe('back')
  expect(guestShortcut(key({ alt: true, key: 'ArrowRight' }), false)).toBe('forward')
  // The inspector exists only in a development build.
  expect(guestShortcut(key({ key: 'F12' }), false)).toBeUndefined()
  expect(guestShortcut(key({ key: 'F12' }), true)).toBe('devtools')
  expect(guestShortcut(key({ control: true, shift: true, key: 'I' }), false)).toBeUndefined()
  expect(guestShortcut(key({ control: true, shift: true, key: 'I' }), true)).toBe('devtools')
  // Everything else stays the page's: undo, typing, key repeats and key-up.
  expect(guestShortcut(key({ control: true, key: 'z' }), true)).toBeUndefined()
  expect(guestShortcut(key({ key: 'a' }), true)).toBeUndefined()
  expect(guestShortcut(key({ control: true, key: 'r', isAutoRepeat: true }), true)).toBeUndefined()
  expect(guestShortcut(key({ control: true, key: 'r', type: 'keyUp' }), true)).toBeUndefined()
  // Chords the shell's shortcut registry owns stay with it, remaps included.
  expect(guestShortcut(key({ control: true, key: 't' }), true)).toBeUndefined()
  expect(guestShortcut(key({ control: true, key: 'w' }), true)).toBeUndefined()
  expect(guestShortcut(key({ control: true, key: 'r' }), true)).toBeUndefined()
})

it('hands a focused page’s browser chord to the chrome instead of the page', () => {
  const f = fixture()
  f.attach()
  const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true } }
  f.guest.emit('before-input-event', event, key({ control: true, key: 'f' }))
  expect(event.defaultPrevented).toBe(true)
  expect(f.owner.send).toHaveBeenCalledWith(DESKTOP_IPC.browserShortcut,
    { lease: f.reservation.lease, command: 'find' })
  f.owner.send.mockClear()
  const plain = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true } }
  f.guest.emit('before-input-event', plain, key({ key: 'a' }))
  expect(plain.defaultPrevented).toBe(false)
  expect(f.owner.send).not.toHaveBeenCalled()
})
