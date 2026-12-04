/**
 * The desktop bridge the application's page expects (`window.ogb`).
 *
 * The application's own shell exposes ~260 paths on this object
 * (`electron/bridge-contract.json`); the page hides whatever it does not find, so
 * this bridge answers only what the integration actually implements and leaves
 * the rest absent. A path added here must be implemented in `obg-bridge.ts`;
 * claiming one that is not would turn a hidden feature into a broken button.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'

/** Channels this shell answers; each one has a handler in `obg-bridge.ts`. */
const IPC = {
  capabilities: 'desktop:capabilities',
  openExternal: 'desktop:open-external',
  copyText: 'clipboard:write-text',
  pickFolder: 'desktop:pick-folder',
  saveFile: 'desktop:save-file',
  revealFile: 'desktop:reveal-file',
  openFolder: 'desktop:open-folder',
  permStatus: 'perm:status',
  permRequestMic: 'perm:request-mic',
  permOpenSettings: 'perm:open-settings',
  localStatus: 'local-control:status',
  localEnable: 'local-control:enable',
  localDisable: 'local-control:disable',
  localRetry: 'local-control:retry',
  ownPage: 'desktop:own-page',
  setUnread: 'desktop:set-unread',
  chatLinkPeek: 'chat-link:peek',
  alwaysOnState: 'always-on-home:state',
  alwaysOnSet: 'always-on-home:set',
  noticesState: 'desktop-notices:state',
  noticesSeen: 'desktop-notices:seen',
  noticesShown: 'desktop-notices:shown',
  credentialSet: 'credential:set',
  credentialUnreadable: 'credential-store:unreadable',
  credentialReset: 'credential-store:reset',
  openAtLoginState: 'open-at-login:state',
  openAtLoginSet: 'open-at-login:set',
} as const

const bridge = {
  platform: process.platform,
  app: {
    get version(): string {
      const argument = process.argv.find(value => value.startsWith('--dsh-app-version='))
      return argument === undefined ? '' : argument.slice('--dsh-app-version='.length)
    },
    ownPage: (): Promise<string> => ipcRenderer.invoke(IPC.ownPage),
  },
  setCredential: (name: string, value: string, options?: unknown): Promise<unknown> =>
    ipcRenderer.invoke(IPC.credentialSet, name, value, options),
  credentialStore: {
    unreadable: (): Promise<unknown> => ipcRenderer.invoke(IPC.credentialUnreadable),
    reset: (): Promise<unknown> => ipcRenderer.invoke(IPC.credentialReset),
  },
  openAtLogin: {
    state: (): Promise<unknown> => ipcRenderer.invoke(IPC.openAtLoginState),
    set: (on: boolean): Promise<unknown> => ipcRenderer.invoke(IPC.openAtLoginSet, on),
  },
  updater: {
    check: (): Promise<unknown> => ipcRenderer.invoke('update:check'),
    install: (): Promise<unknown> => ipcRenderer.invoke('update:install'),
    setAutomatic: (on: boolean): Promise<unknown> => ipcRenderer.invoke('update:set-automatic', on),
    seen: (version: string): Promise<unknown> => ipcRenderer.invoke('update:seen', version),
    state: (): Promise<unknown> => ipcRenderer.invoke('update:state'),
    onState: (callback: (state: unknown) => void): (() => void) => {
      const listener = (_event: unknown, state: unknown): void => { callback(state) }
      ipcRenderer.on('update:state', listener)
      return () => { ipcRenderer.off('update:state', listener) }
    },
  },
  getCapabilities: (): Promise<unknown> => ipcRenderer.invoke(IPC.capabilities),
  onCapabilitiesChanged: (): (() => void) => () => {},
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke(IPC.openExternal, url),
  copyText: (text: string): Promise<void> => ipcRenderer.invoke(IPC.copyText, text),
  pickFolder: (current?: string): Promise<unknown> => ipcRenderer.invoke(IPC.pickFolder, current),
  saveFile: (filePath: string): Promise<unknown> => ipcRenderer.invoke(IPC.saveFile, filePath),
  revealInFolder: (filePath: string): Promise<void> => ipcRenderer.invoke(IPC.revealFile, filePath),
  openFolder: (folderPath: string): Promise<void> => ipcRenderer.invoke(IPC.openFolder, folderPath),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  setUnreadCount: (count: number): Promise<unknown> => ipcRenderer.invoke(IPC.setUnread, count),
  onChatLink: (callback: (link: string) => void): (() => void) => {
    const listener = (_event: unknown, link: unknown): void => { if (typeof link === 'string') callback(link) }
    ipcRenderer.on('chat-link', listener)
    // A link that arrived before the page listened reaches it now, once.
    void ipcRenderer.invoke(IPC.chatLinkPeek).then((answer: unknown) => {
      const pending = (answer as { link?: unknown } | undefined)?.link
      if (typeof pending === 'string') callback(pending)
    }).catch(() => {})
    return () => { ipcRenderer.off('chat-link', listener) }
  },
  alwaysOnHome: {
    state: (): Promise<unknown> => ipcRenderer.invoke(IPC.alwaysOnState),
    set: (on: boolean): Promise<unknown> => ipcRenderer.invoke(IPC.alwaysOnSet, on),
  },
  desktopNotices: {
    state: (): Promise<unknown> => ipcRenderer.invoke(IPC.noticesState),
    seen: (id: string): Promise<unknown> => ipcRenderer.invoke(IPC.noticesSeen, id),
    shown: (): Promise<unknown> => ipcRenderer.invoke(IPC.noticesShown),
  },
  desktopNotifications: {
    show: (note: unknown): Promise<unknown> => ipcRenderer.invoke('desktop-notifications:show', note),
    onOpen: (callback: (note: unknown) => void): (() => void) => {
      const listener = (_event: unknown, note: unknown): void => { callback(note) }
      ipcRenderer.on('desktop-notifications:open', listener)
      return () => { ipcRenderer.off('desktop-notifications:open', listener) }
    },
  },
  permStatus: (): Promise<unknown> => ipcRenderer.invoke(IPC.permStatus),
  permRequestMic: (): Promise<unknown> => ipcRenderer.invoke(IPC.permRequestMic),
  permOpenSettings: (): Promise<void> => ipcRenderer.invoke(IPC.permOpenSettings),
  localControl: {
    status: (): Promise<unknown> => ipcRenderer.invoke(IPC.localStatus),
    enable: (): Promise<unknown> => ipcRenderer.invoke(IPC.localEnable),
    disable: (): Promise<void> => ipcRenderer.invoke(IPC.localDisable),
    retry: (): Promise<unknown> => ipcRenderer.invoke(IPC.localRetry),
  },
}

contextBridge.exposeInMainWorld('ogb', bridge)
