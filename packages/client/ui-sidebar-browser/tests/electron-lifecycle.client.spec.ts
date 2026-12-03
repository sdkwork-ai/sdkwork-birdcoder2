// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopBrowserReservation } from '../src/types.ts'
import { electronFixture } from './electron-harness.client.ts'

const target = { kind: 'https' as const, url: 'https://example.test/', title: 'Example' }
const fixtures: ReturnType<typeof electronFixture>[] = []
function fixture() {
  const h = electronFixture()
  fixtures.push(h)
  return h
}
afterEach(async () => {
  for (const h of fixtures.splice(0)) await h.dispose()
  vi.restoreAllMocks()
})

it('waits for a mounted container and observes native history, titles and new-tab requests', async () => {
  const h = fixture()
  h.frame.goBack()
  h.frame.goForward()
  h.frame.reload()
  h.frame.loadUrl(target)
  expect(h.bridge.acquire).not.toHaveBeenCalled()
  h.mount()
  const guest = await h.guest()
  expect(guest.element.getAttribute('name')).toBe(h.reservation.lease)
  expect(guest.element.getAttribute('partition')).toBe(h.reservation.partition)
  expect(guest.element.getAttribute('src')).toBe(`about:blank#${h.reservation.lease}`)
  guest.emit('dom-ready')
  expect(guest.loadURL).toHaveBeenCalledWith(target.url)
  guest.state.url = target.url
  guest.state.title = 'Title'
  guest.state.back = true
  guest.state.forward = true
  guest.emit('did-navigate')
  expect(guest.clearHistory).toHaveBeenCalledOnce()
  expect(h.frame.getSnapshot()).toMatchObject({ address: 'observed', target: { ...target, title: 'Title' } })
  expect(guest.element.getAttribute('aria-label')).toBe('Title')
  const writes = h.persist.mock.calls.length
  guest.emit('page-title-updated')
  expect(h.persist).toHaveBeenCalledTimes(writes)
  h.frame.loadUrl(target)
  h.frame.goBack()
  h.frame.goForward()
  expect(guest.reload).toHaveBeenCalledOnce()
  expect(guest.goBack).toHaveBeenCalledOnce()
  expect(guest.goForward).toHaveBeenCalledOnce()
  guest.state.url = `${target.url}next`
  guest.emit('did-navigate-in-page', { isMainFrame: false })
  expect(h.frame.getSnapshot().target?.url).toBe(target.url)
  guest.emit('did-navigate-in-page', { isMainFrame: true })
  guest.state.title = ''
  guest.state.loading = false
  guest.emit('page-title-updated')
  guest.emit('did-stop-loading')
  expect(h.frame.getSnapshot()).toMatchObject({ loading: false, target: { url: guest.state.url, title: 'example.test' } })
  const open = h.bridge.onOpenRequested.mock.calls[0][1]
  open('https://new.example/')
  expect(h.openRequested).toHaveBeenCalledOnce()
  await h.frame.dispose()
  open('https://late.example/')
  guest.emit('did-navigate')
  h.frame.loadUrl(target)
  h.frame.reload()
  h.frame.goBack()
  expect(h.openRequested).toHaveBeenCalledOnce()
  expect(h.opens.size).toBe(0)
  expect(h.bridge.release).toHaveBeenCalledExactlyOnceWith(h.reservation.lease)
})

it('releases an acquisition that finishes after attachment cancellation', async () => {
  const h = fixture()
  const pending = Promise.withResolvers<DesktopBrowserReservation>()
  h.bridge.acquire.mockReturnValueOnce(pending.promise)
  const unmount = h.mount()
  h.frame.loadUrl(target)
  try {
    await vi.waitFor(() => { expect(h.bridge.acquire).toHaveBeenCalledOnce() })
    unmount()
    const disposed = h.frame.dispose()
    expect(h.frame.dispose()).toBe(disposed)
    pending.resolve(h.reservation)
    await disposed
    expect(h.guests).toHaveLength(0)
    expect(h.bridge.release).toHaveBeenCalledExactlyOnceWith(h.reservation.lease)
  } finally {
    pending.resolve(h.reservation)
  }
})

it('does not acquire a guest when Workspace resolution finishes after disposal', async () => {
  const h = fixture()
  const pending = Promise.withResolvers<string>()
  h.workspace.mockReturnValueOnce(pending.promise)
  h.mount()
  h.frame.loadUrl(target)
  try {
    const disposed = h.frame.dispose()
    pending.resolve('cwd:/late')
    await disposed
    expect(h.bridge.acquire).not.toHaveBeenCalled()
    h.mount()
    expect(h.guests).toHaveLength(0)
  } finally {
    pending.resolve('cwd:/late')
  }
})

it('recreates the guest after physical remount or crash without resolving Workspace again', async () => {
  const h = fixture()
  const unmount = h.mount()
  h.frame.loadUrl(target)
  const first = await h.guest()
  first.emit('dom-ready')
  unmount()
  h.mount()
  const second = await h.guest()
  expect(second.element).not.toBe(first.element)
  expect(h.workspace).toHaveBeenCalledOnce()
  second.emit('dom-ready')
  expect(second.loadURL).toHaveBeenCalledWith(target.url)
  second.emit('render-process-gone')
  expect(h.frame.getSnapshot().error).toBeDefined()
  h.frame.reload()
  const third = await h.guest()
  third.emit('dom-ready')
  expect(third.loadURL).toHaveBeenCalledWith(target.url)
  expect(h.frame.getSnapshot().error).toBeUndefined()
  third.emit('destroyed')
  expect(h.frame.getSnapshot().error).toBeDefined()
})

it('contains acquisition, native command and release failures and keeps retry available', async () => {  const h = fixture()
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.bridge.acquire.mockRejectedValueOnce(new Error('acquire failed'))
  h.mount()
  h.frame.loadUrl(target)
  await vi.waitFor(() => { expect(h.frame.getSnapshot().error).toBeDefined() })
  h.frame.reload()
  const guest = await h.guest()
  guest.emit('dom-ready')
  guest.state.url = target.url
  guest.emit('did-navigate')
  guest.reload.mockImplementationOnce(() => { throw new Error('command failed') })
  h.frame.reload()
  expect(h.frame.getSnapshot().error).toBeDefined()
  h.frame.reload()
  expect(h.frame.getSnapshot().error).toBeUndefined()
  // A native read that throws on a live page is not a browser failure: a real
  // site can settle while the guest tears down, and the reader must keep the
  // page instead of losing it to a phantom error.
  guest.getURL.mockImplementationOnce(() => { throw new Error('observation failed') })
  guest.emit('did-navigate')
  expect(h.frame.getSnapshot().error).toBeUndefined()
  expect(h.frame.getSnapshot().target?.url).toBe(target.url)
  h.bridge.release.mockRejectedValueOnce(new Error('release failed'))
  await h.frame.dispose()
  expect(error.mock.calls.some(call => call[0] === 'Desktop browser guest release failed')).toBe(true)
})

it('keeps the page when a guest event handler itself throws', async () => {
  const h = fixture()
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.mount()
  h.frame.loadUrl(target)
  const guest = await h.guest()
  guest.state.url = target.url
  guest.emit('dom-ready')
  // A live site settles in combinations the carrier does not control: a
  // listener that throws must be reported, and the loaded page must survive.
  guest.emit('did-navigate')
  const loaded = h.frame.getSnapshot()
  expect(loaded.target?.url).toBe(target.url)
  const failing = ['did-navigate-in-page', 'did-stop-loading', 'page-title-updated', 'did-navigate']
  for (const name of failing) {
    guest.getTitle.mockImplementationOnce(() => { throw new Error('throw inside the observer') })
    guest.emit(name, { isMainFrame: true })
  }
  expect(h.frame.getSnapshot().error).toBeUndefined()
  expect(h.frame.getSnapshot().target?.url).toBe(target.url)
  // The page survived; the observer's failure is reported, never fatal.
  expect(h.frame.getSnapshot().loading).toBe(true)
  expect(error.mock.calls.every(call => String(call[0]).startsWith('Desktop browser'))).toBe(true)
  await h.frame.dispose()
})

it('ignores superseded and aborted load promises, but publishes an active navigation rejection', async () => {
  const h = fixture()
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.mount()
  h.frame.loadUrl(target)
  const guest = await h.guest()
  const stale = Promise.withResolvers<undefined>()
  guest.loadURL.mockReturnValueOnce(stale.promise)
  guest.emit('dom-ready')
  h.frame.loadUrl({ ...target, url: 'https://example.test/new' })
  stale.reject(new Error('old navigation failed'))
  await expect(stale.promise).rejects.toThrow('old navigation')
  expect(h.frame.getSnapshot().error).toBeUndefined()
  guest.loadURL.mockRejectedValueOnce(Object.assign(new Error('aborted'), { code: 'ERR_ABORTED' }))
  h.frame.loadUrl({ ...target, url: 'https://example.test/cancelled' })
  await Promise.resolve()
  expect(h.frame.getSnapshot().error).toBeUndefined()
  guest.loadURL.mockRejectedValueOnce(new Error('active navigation failed'))
  h.frame.loadUrl(target)
  await vi.waitFor(() => { expect(h.frame.getSnapshot().error).toBeDefined() })
  expect(error).toHaveBeenCalledOnce()
})

it('touches guest-only chrome commands only once the guest is ready', async () => {
  const h = fixture()
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  h.mount()
  h.frame.loadUrl(target)
  // Zoom and mute belong to the chrome, so a reader can set them before the
  // document is ready; Electron refuses both commands on an unattached guest.
  h.frame.controls.setZoom?.(150)
  h.frame.controls.setMuted?.(true)
  const guest = await h.guest()
  // Creating the tag must not reach for a guest-only command: Electron throws
  // before `dom-ready`, and the throw used to fail the tab instead of opening it.
  expect(guest.setZoomFactor).not.toHaveBeenCalled()
  expect(guest.setAudioMuted).not.toHaveBeenCalled()
  // The find panel closes the same way, from a guest that is still attaching.
  expect(() => { h.frame.controls.stopFind?.() }).not.toThrow()
  expect(error).toHaveBeenCalled()
  guest.emit('dom-ready')
  expect(guest.setZoomFactor).toHaveBeenLastCalledWith(1.5)
  expect(guest.setAudioMuted).toHaveBeenLastCalledWith(true)
  expect(h.frame.getSnapshot().zoomPercent).toBe(150)
  // A guest that refuses the command after it was ready costs the zoom change,
  // never the page the reader is looking at.
  guest.setZoomFactor.mockImplementationOnce(() => { throw new Error('guest went away') })
  h.frame.controls.setZoom?.(125)
  expect(h.frame.getSnapshot().zoomPercent).toBe(125)
  expect(h.frame.getSnapshot().error).toBeUndefined()
})

it('carries the document icon and drops it when the next document starts', async () => {
  const h = fixture()
  h.mount()
  h.frame.loadUrl(target)
  const guest = await h.guest()
  guest.emit('dom-ready')
  const deliver = [...h.favicons][0]!
  deliver('https://example.test/icon.png')
  expect(h.frame.getSnapshot().favicon).toBe('https://example.test/icon.png')
  // A new main-frame document brings its own icon; the old one must not label it.
  guest.emit('did-start-navigation', { isMainFrame: true })
  expect(h.frame.getSnapshot().favicon).toBeUndefined()
  guest.emit('did-start-navigation', { isMainFrame: false })
  await h.frame.dispose()
  expect(h.favicons.size).toBe(0)
})

it('reads the guest’s own history and shows one of its entries', async () => {
  const h = fixture()
  h.mount()
  h.frame.loadUrl(target)
  const guest = await h.guest()
  guest.emit('dom-ready')
  const history = await h.frame.controls.history?.()
  expect(history).toEqual({
    entries: [{ url: 'https://first.example/', title: 'First' }, { url: 'https://second.example/', title: 'Second' }],
    active: 1,
  })
  h.frame.controls.goToHistory?.(0)
  expect(h.bridge.goToHistoryEntry).toHaveBeenCalledWith(h.reservation.lease, 0)
})

it('hands a chord pressed inside the page to the chrome', async () => {
  const shortcut = vi.fn()
  const h = electronFixture(undefined, { shortcut })
  fixtures.push(h)
  h.mount()
  h.frame.loadUrl(target)
  const guest = await h.guest()
  guest.emit('dom-ready')
  const deliver = [...h.shortcuts][0]!
  deliver('reload')
  expect(shortcut).toHaveBeenCalledExactlyOnceWith('reload')
  await h.frame.dispose()
  // The subscription belongs to the guest's lifetime, not the page's.
  expect(h.shortcuts.size).toBe(0)
})
