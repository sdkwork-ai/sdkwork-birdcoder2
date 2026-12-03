/** The page menu an embedded browser guest shows on right-click. */
import { app, BrowserWindow, Menu, type MenuItemConstructorOptions, type WebContents } from 'electron'
import type { DesktopMessages } from './locale.ts'

/**
 * Show the guest page's own menu: the navigation a browser offers, the
 * selection actions Chromium reports, and the inspector a development build
 * keeps. A `<webview>` guest renders no default menu of its own, so the shell
 * builds the one the reader expects.
 * @param guest - the attached guest the click landed in.
 * @param owner - the window that owns the guest and hosts the menu.
 * @param params - Chromium's description of the click.
 * @param messages - the shell's current dictionary.
 */
export function showGuestPageMenu(
  guest: WebContents,
  owner: WebContents,
  params: Electron.ContextMenuParams,
  messages: DesktopMessages,
): void {
  const items: MenuItemConstructorOptions[] = [
    {
      label: messages.browserMenuBack,
      enabled: guest.navigationHistory.canGoBack(),
      click: () => { guest.navigationHistory.goBack() },
    },
    {
      label: messages.browserMenuForward,
      enabled: guest.navigationHistory.canGoForward(),
      click: () => { guest.navigationHistory.goForward() },
    },
    { label: messages.browserMenuReload, click: () => { guest.reload() } },
    { type: 'separator' },
  ]
  // Chromium reports the selection the click landed in; an empty one makes a
  // Copy row that can only do nothing.
  if (params.selectionText.trim() !== '') {
    items.push({ label: messages.copy, click: () => { guest.copy() } })
  }
  items.push({ label: messages.selectAll, click: () => { guest.selectAll() } })
  items.push({ type: 'separator' }, { label: messages.browserMenuPrint, click: () => { guest.print() } })
  // A packaged build ships without an inspector, like the rest of the shell's
  // development surfaces.
  if (!app.isPackaged) {
    items.push({ label: messages.browserMenuInspect, click: () => { guest.inspectElement(params.x, params.y) } })
  }
  const menu = Menu.buildFromTemplate(items)
  const window = BrowserWindow.fromWebContents(owner)
  menu.popup(window === null ? {} : { window })
}
