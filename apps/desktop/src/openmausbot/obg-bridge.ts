/**
 * The shell side of the desktop bridge (`preload-ogb.ts`).
 *
 * Each handler here corresponds to one path the page calls through `window.ogb`,
 * and only implemented paths are exposed. Anything the integration cannot do is
 * left out of the bridge, which the page reads as "not on this host" and hides —
 * so a missing capability is never a broken control.
 */
import { basename } from 'node:path'
import {
  clipboard,
  dialog,
  ipcMain,
  shell,
  systemPreferences,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from 'electron'

/** Options the shell supplies when it registers the bridge. */
export interface DesktopBridgeOptions {
  /** The window file dialogs and permission prompts belong to. */
  readonly owner: () => BrowserWindow | undefined
}

/**
 * Register the bridge's channels.
 * @param options - the owner window getter.
 * @returns a disposer that removes every channel.
 */
export function registerDesktopBridge(options: DesktopBridgeOptions): () => void {
  const handlers: Array<[string, (event: IpcMainInvokeEvent, payload?: unknown) => unknown]> = [
    // A page may only claim the capabilities answered here; everything absent is
    // treated as unsupported by the page itself.
    ['desktop:capabilities', () => ({
      desktop: true,
      openExternal: true,
      clipboard: true,
      files: true,
      folderPicker: true,
      fileSave: true,
      microphone: true,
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
  ]
  for (const [channel, handler] of handlers) ipcMain.handle(channel, handler)
  return () => {
    for (const [channel] of handlers) ipcMain.removeHandler(channel)
  }
}
