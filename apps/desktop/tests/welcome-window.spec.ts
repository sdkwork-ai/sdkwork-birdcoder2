import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveDesktopLocale } from '../src/locale.ts'
import { needsWelcome, WELCOME_IPC } from '../src/welcome-api.ts'

const electron = vi.hoisted(() => ({
  create: vi.fn<(options: unknown) => ReturnType<typeof createWindow>>(),
  root: '/desktop-app',
  handlers: new Map<string, (event: unknown, value?: unknown, attributes?: unknown) => Promise<unknown>>(),
}))
vi.mock('electron', () => ({
  app: { getAppPath: () => electron.root },
  BrowserWindow: vi.fn(function (options: unknown) { return electron.create(options) }),
  ipcMain: {
    handle: (name: string, handler: (event: unknown, value?: unknown, attributes?: unknown) => Promise<unknown>) => {
      if (electron.handlers.has(name)) throw new Error(`duplicate IPC handler: ${name}`)
      electron.handlers.set(name, handler)
    },
    removeHandler: (name: string) => electron.handlers.delete(name),
  },
}))

const { openWelcomeWindow, welcomeWindowOptions } = await import('../src/welcome-window.ts')

function createWindow() {
  return {
    webContents: {
      mainFrame: {},
      setWindowOpenHandler: vi.fn<(handler: () => { action: string }) => void>(),
      on: vi.fn<(name: string, handler: (event: { preventDefault(): void }) => void) => void>(),
    },
    loadFile: vi.fn<(path: string) => Promise<undefined>>().mockResolvedValue(undefined),
    isDestroyed: vi.fn().mockReturnValue(false),
    destroy: vi.fn(),
    show: vi.fn(),
    setMenu: vi.fn<(menu: null) => void>(),
    once: vi.fn<(name: string, callback: () => void) => void>(),
  }
}

beforeEach(() => { electron.create.mockReset(); electron.handlers.clear() })
afterEach(() => { vi.restoreAllMocks() })

const operations = {
  analyticsEnabled: async () => true,
  takeNotice: async () => undefined,
  startSignIn: async () => ({ links: { usageUrl: 'http://localhost/usage', topUpUrl: 'http://localhost/top_up' }, status: 'signed-out' as const, attempt: null }),
  cancelSignIn: async () => ({ links: { usageUrl: 'http://localhost/usage', topUpUrl: 'http://localhost/top_up' }, status: 'signed-out' as const, attempt: null }),
  copySignInLink: async () => undefined,
  saveApiKey: () => Promise.resolve({ ok: true as const }),
  skip: () => Promise.resolve(),
}

describe('desktop welcome window', () => {
  it('passes the API-key entry flag to the isolated renderer only when enabled', () => {
    const defaults = welcomeWindowOptions('linux', resolveDesktopLocale('en'))
    expect(defaults.webPreferences?.additionalArguments).not.toContain('--dsh-welcome-api-key=1')
    const enabled = welcomeWindowOptions('linux', resolveDesktopLocale('en'), false, true)
    expect(enabled.webPreferences?.additionalArguments).toContain('--dsh-welcome-api-key=1')
  })

  it('offers the continue-without-signing-in action only when a key keeps the workspace usable', () => {
    const defaults = welcomeWindowOptions('linux', resolveDesktopLocale('en'))
    expect(defaults.webPreferences?.additionalArguments).not.toContain('--dsh-welcome-continue=1')
    const enabled = welcomeWindowOptions('linux', resolveDesktopLocale('en'), false, false, true)
    expect(enabled.webPreferences?.additionalArguments).toContain('--dsh-welcome-continue=1')
  })

  it.each(['darwin', 'win32', 'linux'] as const)('keeps the %s preview fixed-size and sandboxed', (platform) => {
    const options = welcomeWindowOptions(platform, resolveDesktopLocale('zh-CN'))
    expect(options).toMatchObject({
      width: 600, height: 700, useContentSize: true, center: true, show: false,
      resizable: false, maximizable: false, fullscreenable: false,
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        additionalArguments: ['--dsh-welcome-locale=zh-CN'],
      },
    })
    expect(options.webPreferences?.preload).toMatch(/preload-welcome\.cjs$/u)
    if (platform === 'darwin') {
      expect(options.vibrancy).toBe('menu')
      expect(options.visualEffectState).toBe('active')
      expect(options.trafficLightPosition).toEqual({ x: 21, y: 21 })
    } else if (platform === 'win32') {
      expect(options.backgroundMaterial).toBe('acrylic')
      expect(options.titleBarOverlay).toMatchObject({ height: 42 })
    } else {
      expect(options).toMatchObject({ frame: false, autoHideMenuBar: true })
      expect(options.backgroundColor).toBe('#FFFFFF')
      expect(options.vibrancy).toBeUndefined()
      expect(options.backgroundMaterial).toBeUndefined()
    }
  })

  it('carries the product icon on the startup window when the shipped raster exists', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const root = mkdtempSync(join(tmpdir(), 'dsh-welcome-icon-'))
    mkdirSync(join(root, 'build'))
    writeFileSync(join(root, 'build', 'icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const previousRoot = electron.root
    electron.root = root
    try {
      const window = createWindow()
      electron.create.mockReturnValue(window)
      await openWelcomeWindow(resolveDesktopLocale('en'), operations)
      expect(electron.create).toHaveBeenCalledWith(expect.objectContaining({ icon: join(root, 'build', 'icon.png') }))
    } finally {
      electron.root = previousRoot
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reads the footer links from the packaged brand manifest', async () => {
    const resources = mkdtempSync(join(tmpdir(), 'dsh-welcome-resources-'))
    const previousResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    try {
      writeFileSync(join(resources, 'brand.json'), JSON.stringify({
        schemaVersion: 1,
        key: 'acme',
        displayName: 'Acme',
        companyName: 'Acme',
        links: {
          privacy: 'https://acme.example/privacy',
          terms: 'https://acme.example/terms',
          docs: 'https://docs.acme.example',
        },
        home: { dirName: '.acme' },
        desktop: {
          appId: 'com.acme.harness', productName: 'Acme Harness', executableName: 'acme', protocol: 'acme',
          commandName: 'acme', registryKey: 'Acme', updaterCacheDirName: 'acme-updater', artifactPrefix: 'Acme',
          webPort: 20400,
        },
      }))
      Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true, writable: true })
      const window = createWindow()
      electron.create.mockReturnValue(window)
      await openWelcomeWindow(resolveDesktopLocale('en'), operations)
      const options = electron.create.mock.calls.at(-1)![0] as { webPreferences?: { additionalArguments?: string[] } }
      const argument = options.webPreferences?.additionalArguments?.find(value => value.startsWith('--dsh-welcome-links='))
      expect(argument).toBeDefined()
      expect(JSON.parse(decodeURIComponent(argument!.slice('--dsh-welcome-links='.length)))).toEqual({
        privacy: 'https://acme.example/privacy',
        terms: 'https://acme.example/terms',
        docs: 'https://docs.acme.example',
      })
    } finally {
      if (previousResourcesPath === undefined) Reflect.deleteProperty(process, 'resourcesPath')
      else Object.defineProperty(process, 'resourcesPath', previousResourcesPath)
      rmSync(resources, { recursive: true, force: true })
    }
  })

  it('opens with the shipped brand when no packaged or checkout manifest is readable', async () => {
    const resources = mkdtempSync(join(tmpdir(), 'dsh-welcome-empty-'))
    const previousResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    const previousConfig = process.env.DSH_BRAND_CONFIG
    try {
      process.env.DSH_BRAND_CONFIG = join(resources, 'missing-brand.json')
      Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true, writable: true })
      const window = createWindow()
      electron.create.mockReturnValue(window)
      await openWelcomeWindow(resolveDesktopLocale('en'), operations)
      expect(window.show).toHaveBeenCalledOnce()
    } finally {
      if (previousConfig === undefined) delete process.env.DSH_BRAND_CONFIG
      else process.env.DSH_BRAND_CONFIG = previousConfig
      if (previousResourcesPath === undefined) Reflect.deleteProperty(process, 'resourcesPath')
      else Object.defineProperty(process, 'resourcesPath', previousResourcesPath)
      rmSync(resources, { recursive: true, force: true })
    }
  })

  it.each(['darwin', 'win32', 'linux'] as const)('removes the shared menu bar from the framed window only on linux (%s)', async (platform) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)
    const window = createWindow()
    electron.create.mockReturnValue(window)
    await openWelcomeWindow(resolveDesktopLocale('en'), operations)
    if (platform === 'linux') expect(window.setMenu).toHaveBeenCalledExactlyOnceWith(null)
    else expect(window.setMenu).not.toHaveBeenCalled()
  })

  it('waits for its local document and blocks renderer navigation', async () => {
    const window = createWindow()
    const loaded = Promise.withResolvers<undefined>()
    window.loadFile.mockReturnValue(loaded.promise)
    electron.create.mockReturnValue(window)
    const opening = openWelcomeWindow(resolveDesktopLocale('en'), operations)
    expect(window.show).not.toHaveBeenCalled()
    expect(window.loadFile).toHaveBeenCalledWith(join(electron.root, 'renderer', 'welcome.html'))
    expect(window.webContents.setWindowOpenHandler.mock.calls[0]![0]()).toEqual({ action: 'deny' })
    const event = { preventDefault: vi.fn() }
    window.webContents.on.mock.calls[0]![1](event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    loaded.resolve(undefined)
    expect(await opening).toBe(window)
    expect(window.show).toHaveBeenCalledOnce()
  })

  it('destroys a window whose document fails to load', async () => {
    const window = createWindow()
    window.loadFile.mockRejectedValue(new Error('missing welcome document'))
    electron.create.mockReturnValue(window)
    await expect(openWelcomeWindow(resolveDesktopLocale('en'), operations)).rejects.toThrow('missing welcome document')
    expect(window.destroy).toHaveBeenCalledOnce()
    expect(electron.handlers.size).toBe(0)
    expect(window.show).not.toHaveBeenCalled()
  })

  it('does not show a window closed while its document was loading', async () => {
    const window = createWindow()
    window.isDestroyed.mockReturnValue(true)
    electron.create.mockReturnValue(window)
    await openWelcomeWindow(resolveDesktopLocale('en'), operations)
    expect(window.show).not.toHaveBeenCalled()
    expect(window.destroy).not.toHaveBeenCalled()
  })

  it('accepts actions only from its own top frame and removes handlers on close', async () => {
    const window = createWindow()
    electron.create.mockReturnValue(window)
    const saveApiKey = vi.fn(operations.saveApiKey)
    const skip = vi.fn(operations.skip)
    const copySignInLink = vi.fn(operations.copySignInLink)
    const takeNotice = vi.fn(async () => 'session-expired' as const)
    await openWelcomeWindow(resolveDesktopLocale('en'), { ...operations, saveApiKey, skip, copySignInLink, takeNotice })
    const own = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
    const take = electron.handlers.get(WELCOME_IPC.takeNotice)!
    await expect(take({ ...own, senderFrame: {} })).rejects.toThrow('unowned frame')
    expect(takeNotice).not.toHaveBeenCalled()
    expect(await take(own)).toBe('session-expired')
    expect(takeNotice).toHaveBeenCalledOnce()
    const save = electron.handlers.get(WELCOME_IPC.saveApiKey)!
    await expect(save({ sender: {}, senderFrame: {} }, 'sk-test')).rejects.toThrow('unowned frame')
    await expect(save({ ...own, senderFrame: {} }, 'sk-test')).rejects.toThrow('unowned frame')
    expect(await save(own, 'bad key')).toEqual({ ok: false })
    expect(saveApiKey).not.toHaveBeenCalled()
    expect(await save(own, 'sk-test')).toEqual({ ok: true })
    await electron.handlers.get(WELCOME_IPC.skip)!(own)
    expect(skip).toHaveBeenCalledOnce()
    const copy = electron.handlers.get(WELCOME_IPC.copyLink)!
    await expect(copy({ ...own, senderFrame: {} }, 'attempt')).rejects.toThrow('unowned frame')
    await expect(copy(own, 42)).rejects.toThrow('invalid attempt')
    await copy(own, 'attempt')
    expect(copySignInLink).toHaveBeenCalledExactlyOnceWith('attempt')
    window.once.mock.calls[0]![1]()
    expect(electron.handlers.size).toBe(0)
  })

  it('does not show a superseded window when its delayed document finishes loading', async () => {
    const previous = createWindow()
    const current = createWindow()
    const loaded = Promise.withResolvers<undefined>()
    previous.loadFile.mockReturnValue(loaded.promise)
    electron.create.mockReturnValueOnce(previous).mockReturnValueOnce(current)
    const opening = openWelcomeWindow(resolveDesktopLocale('en'), operations)
    await openWelcomeWindow(resolveDesktopLocale('en'), operations)
    loaded.resolve(undefined)
    await opening
    expect(previous.show).not.toHaveBeenCalled()
    expect(current.show).toHaveBeenCalledOnce()
    previous.once.mock.calls[0]![1]()
    current.once.mock.calls[0]![1]()
  })

  it('replaces handlers before the previous native window emits closed', async () => {
    const previous = createWindow()
    const current = createWindow()
    electron.create.mockReturnValueOnce(previous).mockReturnValueOnce(current)
    const previousStart = vi.fn(operations.startSignIn)
    const currentStart = vi.fn(operations.startSignIn)
    await openWelcomeWindow(resolveDesktopLocale('en'), { ...operations, startSignIn: previousStart })
    const previousHandler = electron.handlers.get(WELCOME_IPC.start)!
    const previousSender = { sender: previous.webContents, senderFrame: previous.webContents.mainFrame }
    await openWelcomeWindow(resolveDesktopLocale('en'), { ...operations, startSignIn: currentStart })
    const currentHandler = electron.handlers.get(WELCOME_IPC.start)!
    await expect(previousHandler(previousSender)).rejects.toThrow('unowned frame')
    await expect(currentHandler(previousSender)).rejects.toThrow('unowned frame')
    previous.once.mock.calls[0]![1]()
    expect(electron.handlers.get(WELCOME_IPC.start)).toBe(currentHandler)
    await currentHandler({ sender: current.webContents, senderFrame: current.webContents.mainFrame })
    expect(currentStart).toHaveBeenCalledOnce()
    expect(previousStart).not.toHaveBeenCalled()
    current.once.mock.calls[0]![1]()
    expect(electron.handlers.size).toBe(0)
  })

  it('opens the startup entry and the expiry notice only without either credential', () => {
    expect(needsWelcome({ loggedIn: true, hasApiKey: false })).toBe(false)
    expect(needsWelcome({ loggedIn: false, hasApiKey: false })).toBe(true)
    expect(needsWelcome({ loggedIn: false, hasApiKey: true })).toBe(false)
    expect(needsWelcome({ loggedIn: true, hasApiKey: true })).toBe(false)
  })
})

it('accepts only permitted event fields and reads the current policy over IPC', async () => {
  const window = createWindow()
  electron.create.mockReturnValue(window)
  const analytics = vi.fn(async () => {})
  let enabled = true
  await openWelcomeWindow(resolveDesktopLocale('en'), { ...operations, analytics, analyticsEnabled: async () => enabled })
  const own = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
  const policy = electron.handlers.get(WELCOME_IPC.analyticsEnabled)!
  expect(await policy(own)).toBe(true)
  enabled = false
  expect(await policy(own)).toBe(false)
  const report = electron.handlers.get(WELCOME_IPC.analytics)!
  await report(own, 'auth_page_click', { button_name: 'api-key' })
  expect(analytics).toHaveBeenLastCalledWith('auth_page_click', { button_name: 'api-key' })
  await expect(report(own, 'auth_page_click', { button_name: 'api-key', token: 'private' })).rejects.toThrow('invalid analytics')
  await expect(report(own, 'desktop_app_launch', {})).rejects.toThrow('invalid analytics')
  await expect(report(own, 'auth_page_view', null)).rejects.toThrow('invalid analytics')
  await report(own, 'api_key_save_click', {})
  expect(analytics).toHaveBeenLastCalledWith('api_key_save_click', {})
})
