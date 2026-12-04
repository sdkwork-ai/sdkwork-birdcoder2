/**
 * The shell side of the desktop bridge (`preload-ogb.ts`).
 *
 * Each handler here corresponds to one path the page calls through `window.ogb`,
 * and only implemented paths are exposed. Anything the integration cannot do is
 * left out of the bridge, which the page reads as "not on this host" and hides —
 * so a missing capability is never a broken control.
 */
import { basename } from 'node:path'
import { homedir } from 'node:os'
import {
  app,
  clipboard,
  dialog,
  ipcMain,
  Notification as DesktopNotification,
  shell,
  systemPreferences,
  type BrowserWindow,
} from 'electron'

/** Options the shell supplies when it registers the bridge. */
export interface DesktopBridgeOptions {
  /** The window file dialogs and permission prompts belong to. */
  readonly owner: () => BrowserWindow | undefined
  /** Whether this computer is currently granted to the embedded server. */
  readonly thisComputer?: () => boolean
  /** Turn this computer on for the embedded server; resolves to its status. */
  readonly enableThisComputer?: () => Promise<unknown>
  /** Turn this computer off for the embedded server. */
  readonly disableThisComputer?: () => Promise<void>
  /** The page's own URL, when it asks to be opened in a window of its own. */
  readonly ownPage?: () => string | undefined
  /** Hands over the chat link waiting for the page, once. */
  readonly takeChatLink?: () => string | null
  /** The always-on home switch, when the shell drives one. */
  readonly alwaysOn?: {
    state(): { on: boolean; updates: string }
    set(on: boolean): Promise<{ on: boolean; updates: string }>
  }
  /** The notice record this shell keeps, when it keeps one. */
  readonly notices?: {
    state(): { seen: readonly string[]; shownToday: boolean }
    seen(id: string): { seen: readonly string[]; shownToday: boolean }
    /** Marks today's first showing; answers whether this call was the first. */
    shown(): boolean
  }
  /** Called when the person opens a notification the page asked the shell to show. */
  readonly notifyOpened?: (note: Record<string, unknown>) => void
  /** Save one provider key the page received; resolves when it is stored. */
  readonly saveKey?: (slot: string, value: string) => boolean
  /** Forget every saved provider key. */
  readonly resetKeys?: () => number
}

/**
 * Register the bridge's channels.
 * @param options - the owner window getter.
 * @returns a disposer that removes every channel.
 */
export function registerDesktopBridge(options: DesktopBridgeOptions): () => void {
  const handlers: Array<[string, (...args: unknown[]) => unknown]> = [
    // A page may only claim the capabilities answered here; everything absent is
    // treated as unsupported by the page itself.
    // The shape the page reads (`electron/capabilities.cjs`). A group this
    // integration does not drive is reported unavailable, never claimed.
    ['desktop:capabilities', () => ({
      remote: false,
      host: {
        platform: process.platform,
        label: process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux',
        session: process.platform === 'win32' ? 'windows' : 'desktop',
        packaged: app.isPackaged,
        homeDir: homedir(),
      },
      appVersion: app.getVersion(),
      windowChrome: 'native',
      windowFrame: true,
      screenPreview: { available: false, interaction: 'none', reasonCode: 'not-integrated' },
      dictation: { available: false, engine: 'none', onDevice: false, reasonCode: 'not-integrated' },
      localComputer: (options.thisComputer?.() ?? false)
        ? { available: true, support: 'supported' }
        : { available: false, support: 'unsupported', reasonCode: 'driver-missing' },
    })],
    ['desktop:open-external', async (_event, url): Promise<void> => {
      const text = typeof url === 'string' ? url.trim() : ''
      if (!/^(?:https?|mailto):/iu.test(text)) return
      await shell.openExternal(text)
    }],
    ['clipboard:write-text', (_event, text): void => {
      if (typeof text === 'string') void clipboard.writeText(text)
    }],
    ['desktop:pick-folder', async (_event, current) => {
      const owner = options.owner()
      const answer = owner === undefined
        ? await dialog.showOpenDialog({ properties: ['openDirectory'] })
        : await dialog.showOpenDialog(owner, {
          properties: ['openDirectory'],
          ...(typeof current === 'string' ? { defaultPath: current } : {}),
        })
      return answer.canceled ? null : answer.filePaths[0] ?? null
    }],
    ['desktop:save-file', async (_event, filePath) => {
      const source = typeof filePath === 'string' ? filePath : ''
      if (source === '') return null
      const owner = options.owner()
      const answer = owner === undefined
        ? await dialog.showSaveDialog({ defaultPath: basename(source) })
        : await dialog.showSaveDialog(owner, { defaultPath: basename(source) })
      return answer.canceled ? null : answer.filePath
    }],
    ['desktop:reveal-file', (_event, filePath) => {
      if (typeof filePath === 'string' && filePath !== '') shell.showItemInFolder(filePath)
    }],
    ['desktop:open-folder', async (_event, folderPath) => {
      if (typeof folderPath === 'string' && folderPath !== '') await shell.openPath(folderPath)
    }],
    ['perm:status', () => ({
      microphone: process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted',
    })],
    ['perm:request-mic', async () => ({
      microphone: await systemPreferences.askForMediaAccess('microphone'),
    })],
    ['perm:open-settings', async () => {
      await shell.openExternal('ms-settings:privacy-microphone')
    }],
    // The person turning "this computer" on or off: the same grant the shell hands
    // over when the panel opens, and its removal.
    ['local-control:status', () => ({
      available: options.thisComputer?.() ?? false,
      support: 'supported',
    })],
    ['local-control:enable', async () => options.enableThisComputer?.() ?? { available: false }],
    ['local-control:disable', async () => { await options.disableThisComputer?.() }],
    ['local-control:retry', async () => options.enableThisComputer?.() ?? { available: false }],
    ['desktop:own-page', () => options.ownPage?.() ?? ''],
    // Notices the desktop shows once: what was seen, and whether today's showing passed.
    // A chat link the shell received (a brand deep link) reaches the page once,
    // through the same channel the page listens on.
    ['chat-link:peek', () => ({ link: options.takeChatLink?.() ?? null })],
    ['always-on-home:state', () => options.alwaysOn?.state() ?? { on: false, updates: 'none' }],
    ['always-on-home:set', async (_event, on) => (options.alwaysOn === undefined
      ? { on: false, updates: 'none' }
      : await options.alwaysOn.set(on === true))],
    ['desktop-notices:state', () => options.notices?.state() ?? { seen: [], shownToday: false }],
    ['desktop-notices:seen', (_event, id) => (options.notices === undefined || typeof id !== 'string'
      ? { ok: false }
      : { ok: true, state: options.notices.seen(id) })],
    ['desktop-notices:shown', () => (options.notices === undefined
      ? { shown: false }
      : { shown: options.notices.shown() })],
    // The page's unread count on the app icon, where the platform shows one.
    // A bot's notification, shown by the shell so its click outlives the page.
    ['desktop-notifications:show', (_event, note) => {
      const record = note !== null && typeof note === 'object' ? note as Record<string, unknown> : {}
      const title = typeof record.title === 'string' ? record.title : ''
      const body = typeof record.body === 'string' ? record.body : ''
      if (title === '') return { shown: false }
      const shown = new DesktopNotification({ title, body })
      shown.on('click', () => { options.notifyOpened?.(record) })
      shown.show()
      return { shown: true }
    }],
    ['desktop:set-unread', (_event, count) => ({
      supported: app.setBadgeCount(typeof count === 'number' ? Math.max(0, Math.trunc(count)) : 0),
    })],
    ['credential:set', (_event, name, value) => ({
      ok: typeof name === 'string' && typeof value === 'string' ? (options.saveKey?.(name, value) ?? false) : false,
    })],
    ['credential-store:unreadable', () => []],
    ['credential-store:reset', () => ({ cleared: options.resetKeys?.() ?? 0 })],
    // The person's own start-at-login switch; Electron owns the platform records.
    ['open-at-login:state', () => ({ openAtLogin: app.getLoginItemSettings().openAtLogin })],
    ['open-at-login:set', (_event, on) => {
      app.setLoginItemSettings({ openAtLogin: on === true })
      return { openAtLogin: app.getLoginItemSettings().openAtLogin }
    }],
  ]
  for (const [channel, handler] of handlers) ipcMain.handle(channel, handler)
  return () => {
    for (const [channel] of handlers) ipcMain.removeHandler(channel)
  }
}
