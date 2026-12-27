/**
 * The Bot panel's view is a native overlay: whoever opened it must also be the
 * one to close it. These cases pin the two ways the shell lost that ownership —
 * a close that arrives while the first open is still starting, and a document
 * that goes away under an attached view.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  blockStart: false,
  releaseStart: undefined as (() => void) | undefined,
  listeners: new Map<string, ((details?: unknown) => void)[]>(),
  onceListeners: new Map<string, (() => void)[]>(),
  viewOpen: vi.fn(async () => {}),
  viewClose: vi.fn(),
  viewHide: vi.fn(),
  viewBounds: vi.fn(),
  viewVisible: vi.fn(),
  ensureStarted: vi.fn(async () => {
    if (state.blockStart) {
      await new Promise<void>((resolve) => { state.releaseStart = resolve })
    }
    return 'http://127.0.0.1:4321'
  }),
  serverPost: vi.fn(() => true),
}))

const page = {
  id: 7,
  on: (event: string, listener: (details?: unknown) => void) => {
    state.listeners.set(event, [...(state.listeners.get(event) ?? []), listener])
    return page
  },
  once: (event: string, listener: () => void) => {
    state.onceListeners.set(event, [...(state.onceListeners.get(event) ?? []), listener])
    return page
  },
}

vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.0-test',
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings: () => {},
  },
}))

vi.mock('../src/openmausbot/view.ts', () => ({
  OpenMausBotView: class {
    async open() { await state.viewOpen() }
    setBounds(bounds: unknown) { state.viewBounds(bounds) }
    setVisible(visible: boolean) { state.viewVisible(visible) }
    send() {}
    async capture() { return 'data:image/jpeg;base64,' }
    hide() { state.viewHide() }
    close() { state.viewClose() }
    dispose() { state.viewClose() }
    get visible() { return true }
  },
}))

vi.mock('../src/openmausbot/server.ts', () => ({
  OpenMausBotServer: class {
    ensureStarted = state.ensureStarted
    token = 'owner-token'
    post = state.serverPost
    stop() {}
    dispose() {}
  },
}))

vi.mock('../src/openmausbot/seed.ts', () => ({ seedBirdCoderProvider: async () => {} }))
vi.mock('../src/openmausbot/provider-sync.ts', () => ({ syncComposedProviders: () => ({ written: [], dropped: [] }) }))
vi.mock('../src/openmausbot/bot-settings.ts', () => ({ useOwnBrowserForLocalBots: () => {} }))
vi.mock('../src/openmausbot/obg-bridge.ts', () => ({ registerDesktopBridge: () => {} }))
vi.mock('../src/openmausbot/credentials.ts', () => ({
  clearProviderKeys: () => 0,
  instanceForSlot: () => undefined,
  saveProviderKey: () => false,
}))
vi.mock('../src/openmausbot/notices.ts', () => ({
  markNoticeSeen: () => ({ seen: [], shownToday: false }),
  markNoticeShown: () => false,
  readNoticeState: () => ({ seen: [], shownToday: false }),
}))
vi.mock('../src/openmausbot/always-on.ts', () => ({
  resumeAlwaysOn: () => {},
  setAlwaysOn: async () => ({ on: false, updates: 'none' }),
  state: () => ({ on: false, updates: 'none' }),
}))
vi.mock('../src/openmausbot/updater-host.ts', () => ({ readUpdatePreferences: () => ({ automatic: false }) }))
vi.mock('../src/openmausbot/updater-bridge.ts', () => ({ registerUpdaterBridge: () => {} }))
vi.mock('../src/openmausbot/cua.ts', () => ({
  LOCAL_COMPUTER_GRANT: 'openmausbot:local-computer',
  startLocalComputer: async () => ({ available: false, reason: 'test' }),
  stopLocalComputer: async () => {},
}))

const { OpenMausBotRuntime } = await import('../src/openmausbot/index.ts')

const created: string[] = []

/**
 * Create the throwaway application tree the runtime resolves.
 * @returns the directory holding the payload.
 */
function payload(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-omb-lifetime-'))
  created.push(root)
  const resources = join(root, 'runtime', 'openmausbot')
  mkdirSync(join(resources, 'server'), { recursive: true })
  mkdirSync(join(resources, 'ui'), { recursive: true })
  writeFileSync(join(resources, 'server', 'desktop-entry.mjs'), '')
  return resources
}

/**
 * Build a runtime plus the IPC handlers it registers, with a fake product page.
 * @returns the panel handlers, the sender event, and an event dispatcher.
 */
function harness() {
  const root = payload()
  const userData = mkdtempSync(join(tmpdir(), 'dsh-omb-user-'))
  created.push(userData)
  const runtime = new OpenMausBotRuntime({
    packaged: true,
    resourcesPath: join(root, 'never-read'),
    userData,
    environment: {
      DSH_DESKTOP_OPENMAUSBOT_RESOURCES: root,
      DSH_DESKTOP_OPENMAUSBOT_DATA: join(userData, 'data'),
    },
    owner: () => undefined,
  })
  const handlers = new Map<string, (...args: never[]) => unknown>()
  const ipcMain = {
    handle: (channel: string, handler: (...args: never[]) => unknown) => { handlers.set(channel, handler) },
    removeHandler: (channel: string) => { handlers.delete(channel) },
  }
  runtime.registerIpc(ipcMain as unknown as IpcMain, () => ({ id: 1 }) as never)
  const event = { sender: page } as unknown as IpcMainInvokeEvent
  return {
    event,
    dataDirectory: join(userData, 'data'),
    open: handlers.get('dsh-bot:open') as unknown as (event: IpcMainInvokeEvent, bounds: unknown, token: unknown) => Promise<{ url: string }>,
    close: handlers.get('dsh-bot:close') as unknown as (event: IpcMainInvokeEvent) => void,
    dispatch: (name: string) => {
      for (const listener of state.listeners.get(name) ?? []) listener({ isMainFrame: true, isSameDocument: false })
    },
  }
}

afterEach(() => {
  vi.clearAllMocks()
  state.blockStart = false
  state.releaseStart = undefined
  state.listeners.clear()
  state.onceListeners.clear()
  while (created.length > 0) rmSync(created.pop() as string, { recursive: true, force: true })
})

describe('Bot panel ownership', () => {
  it('hides the panel when it is closed while its open is still starting the server', async () => {
    state.blockStart = true
    const { open, close, event } = harness()
    const opening = open(event, { x: 0, y: 0, width: 10, height: 10 }, undefined)
    await vi.waitFor(() => { expect(state.ensureStarted).toHaveBeenCalled() })
    close(event)
    state.releaseStart?.()
    await expect(opening).rejects.toThrow('closed while it opened')
    expect(state.viewOpen).not.toHaveBeenCalled()
    // Closing conceals; the view is only destroyed when the shell quits or the page
    // process dies, so coming back shows the same conversation.
    expect(state.viewHide).toHaveBeenCalled()
    expect(state.viewClose).not.toHaveBeenCalled()
  })

  it('hides an attached view when the page navigates to a new document', async () => {
    const { open, event, dispatch } = harness()
    await expect(open(event, { x: 0, y: 0, width: 10, height: 10 }, undefined)).resolves.toEqual({ url: 'http://127.0.0.1:4321' })
    expect(state.viewOpen).toHaveBeenCalled()
    // A same-document route change keeps its document, and so keeps the view.
    for (const listener of state.listeners.get('did-start-navigation') ?? []) {
      listener({ isMainFrame: true, isSameDocument: true })
    }
    expect(state.viewHide).not.toHaveBeenCalled()
    dispatch('did-start-navigation')
    expect(state.viewHide).toHaveBeenCalled()
    expect(state.viewClose).not.toHaveBeenCalled()
  })

  it('hides an attached view when the page process is gone', async () => {
    const { open, event, dispatch } = harness()
    await open(event, { x: 0, y: 0, width: 10, height: 10 }, undefined)
    dispatch('render-process-gone')
    expect(state.viewHide).toHaveBeenCalled()
    expect(state.viewClose).not.toHaveBeenCalled()
  })

  it('creates the data directory before seeding on a first run', async () => {
    const { open, event, dataDirectory } = harness()
    expect(existsSync(dataDirectory)).toBe(false)
    await expect(open(event, { x: 0, y: 0, width: 10, height: 10 }, undefined))
      .resolves.toEqual({ url: 'http://127.0.0.1:4321' })
    expect(existsSync(dataDirectory)).toBe(true)
  })
})
