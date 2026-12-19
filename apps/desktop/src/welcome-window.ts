import type { SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
/** Native welcome window and its presentation-only renderer. */

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, ipcMain, shell, type BrowserWindowConstructorOptions, type IpcMainInvokeEvent } from 'electron'
import { resolveWindowIcon } from './app-icon.ts'
import { resolveRuntimeBrand } from './brand.ts'
import type { DesktopLocale } from './locale.ts'
import { DESKTOP_DEFAULT_BRAND } from './locale.ts'
import { WELCOME_IPC, type WelcomeOperations } from './welcome-api.ts'
import {
  isWelcomeFooterHref,
  SHIPPED_WELCOME_LINKS,
  welcomeLinkDestinations,
  type WelcomeLinkDestinations,
} from './welcome-links.ts'

/**
 * Project one destination set onto the preload's argv channel.
 * @param destinations - the deployment's links.
 * @returns the encoded argument, or undefined for the shipped destinations.
 */
function welcomeLinksArgument(destinations: WelcomeLinkDestinations): string | undefined {
  // The shipped set stays implicit: the preload already ships those defaults,
  // and a default build keeps the exact argument list it always had.
  if (destinations.privacy === SHIPPED_WELCOME_LINKS.privacy
    && destinations.terms === SHIPPED_WELCOME_LINKS.terms
    && destinations.docs === SHIPPED_WELCOME_LINKS.docs) return undefined
  return `--dsh-welcome-links=${encodeURIComponent(JSON.stringify(destinations))}`
}

/**
 * Resolve the fixed-size welcome window's native material and controls.
 * @param platform - operating system hosting Electron.
 * @param locale - shell-owned localized copy.
 * @param iamSignIn - offer the workspace's IAM login instead of the account flow.
 * @param showApiKeyEntry - offer the API-key fallback next to Sign in.
 * @param continueAvailable - offer the quiet "continue without signing in" action.
 * @param destinations - the deployment's product links; shipped defaults when omitted.
 * @returns sandboxed window options with a locale-only preload.
 */
export function welcomeWindowOptions(
  platform: NodeJS.Platform,
  locale: DesktopLocale,
  iamSignIn = false,
  showApiKeyEntry = false,
  continueAvailable = false,
  destinations: WelcomeLinkDestinations = SHIPPED_WELCOME_LINKS,
): BrowserWindowConstructorOptions {
  const linksArgument = welcomeLinksArgument(destinations)
  return {
    width: 600,
    height: 700,
    useContentSize: true,
    center: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    title: locale.messages.welcomeTitle,
    backgroundColor: platform === 'darwin' || platform === 'win32' ? '#00000000' : '#FFFFFF',
    ...(platform === 'linux' ? { frame: false, autoHideMenuBar: true } : {}),
    ...(platform === 'darwin' ? {
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 21, y: 21 },
      vibrancy: 'menu',
      visualEffectState: 'active',
    } as const : {}),
    ...(platform === 'win32' ? {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#0F1115', height: 42 },
      backgroundMaterial: 'acrylic',
    } as const : {}),
    webPreferences: {
      preload: fileURLToPath(new URL('./preload-welcome.cjs', import.meta.url)),
      // The preload cannot read the OEM profile itself (sandboxed, no Node
      // built-ins), so a non-default brand rides the same argv channel the
      // locale already uses. The default brand adds no argument.
      additionalArguments: [
        `--dsh-welcome-locale=${locale.id}`,
        ...locale.brand === DESKTOP_DEFAULT_BRAND ? [] : [`--dsh-welcome-brand=${locale.brand}`],
        ...iamSignIn ? ['--dsh-welcome-iam-signin=1'] : [],
        ...showApiKeyEntry ? ['--dsh-welcome-api-key=1'] : [],
        ...continueAvailable ? ['--dsh-welcome-continue=1'] : [],
        // The preload cannot read the brand manifest, so a deployment whose
        // links differ from the shipped pages rides the same argv channel.
        ...(linksArgument === undefined ? [] : [linksArgument]),
      ],
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  }
}

let disposeActiveHandlers: (() => void) | undefined

/**
 * Open the process's sole welcome window with desktop-owned operations.
 * Replaces IPC ownership immediately; the caller closes the previous native window.
 * @param locale - shell-owned localized copy.
 * @param operations - credential write and this-launch-only skip actions.
 * @param iamSignIn - offer the workspace's IAM login instead of the account flow.
 * @param showApiKeyEntry - offer the API-key fallback next to Sign in.
 * @param continueAvailable - offer the quiet "continue without signing in" action.
 * @returns the visible window; a failed load destroys it before rejecting.
 */
export async function openWelcomeWindow(
  locale: DesktopLocale,
  operations: WelcomeOperations,
  iamSignIn = false,
  showApiKeyEntry = false,
  continueAvailable = false,
): Promise<BrowserWindow> {
  // The footer links belong to the deployment: resolve them from the manifest
  // this launch runs as, so an OEM build both renders and admits its own pages.
  const destinations = welcomeLinkDestinations(resolveRuntimeBrand({
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    env: process.env,
  }))
  const options = welcomeWindowOptions(process.platform, locale, iamSignIn, showApiKeyEntry, continueAvailable, destinations)
  // The Welcome window is the first surface a launch shows, so it must carry
  // the product icon itself rather than inherit whatever the host executable
  // happens to draw: an icon-less window falls back to the default Electron
  // mark in the taskbar, and the grouped button follows the newest window.
  const icon = resolveWindowIcon(app.getAppPath())
  const window = new BrowserWindow({
    ...options,
    ...(icon === undefined ? {} : { icon }),
  })
  // FORK DIVERGENCE (AGENTS.md, "Linux desktop runtime"): the Linux Welcome
  // window stays natively framed (its single header is the GTK title bar), but
  // the shared application menu is the caption platforms' hidden
  // accelerator-only menu, which a framed window still draws as an empty menu
  // row. Remove this window's menu bar so no second header appears.
  if (process.platform === 'linux') window.setMenu(null)
  disposeActiveHandlers?.()
  let active = true
  const disposeHandlers = (): void => {
    if (!active) return
    active = false
    for (const channel of [
      WELCOME_IPC.analyticsEnabled, WELCOME_IPC.analytics, WELCOME_IPC.takeNotice, WELCOME_IPC.saveApiKey,
      WELCOME_IPC.skip, WELCOME_IPC.start, WELCOME_IPC.cancel, WELCOME_IPC.copyLink, WELCOME_IPC.iamSignIn,
      WELCOME_IPC.openExternal,
    ]) {
      ipcMain.removeHandler(channel)
    }
    disposeActiveHandlers = undefined
  }
  disposeActiveHandlers = disposeHandlers
  const assertSender = (event: IpcMainInvokeEvent): void => {
    if (!active || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('desktop welcome: rejected action from an unowned frame')
    }
  }
  ipcMain.handle(WELCOME_IPC.analyticsEnabled, (event) => {
    assertSender(event)
    return operations.analyticsEnabled()
  })
  ipcMain.handle(WELCOME_IPC.analytics, async (event, eventName: unknown, attributes: unknown) => {
    assertSender(event)
    if (typeof attributes !== 'object' || attributes === null || Array.isArray(attributes)) throw new Error('desktop welcome: invalid analytics attributes')
    if (eventName === 'auth_page_click' && 'button_name' in attributes && Object.keys(attributes).length === 1
      && (attributes.button_name === 'sign_in' || attributes.button_name === 'api-key')) {
      await operations.analytics?.(eventName, { button_name: attributes.button_name })
    } else if ((eventName === 'auth_page_view' || eventName === 'api_key_save_click') && Object.keys(attributes).length === 0) {
      await operations.analytics?.(eventName, {})
    } else throw new Error('desktop welcome: invalid analytics event')
  })
  ipcMain.handle(WELCOME_IPC.takeNotice, async (event) => { assertSender(event); return operations.takeNotice() })
  ipcMain.handle(WELCOME_IPC.saveApiKey, async (event, value: unknown) => {
    assertSender(event)
    if (typeof value !== 'string' || !/^[\x21-\x7e]+$/.test(value)) return { ok: false }
    return operations.saveApiKey(value)
  })
  ipcMain.handle(WELCOME_IPC.skip, async (event) => {
    assertSender(event)
    await operations.skip()
  })
  ipcMain.handle(WELCOME_IPC.start, async (event) => { assertSender(event); return operations.startSignIn() })
  ipcMain.handle(WELCOME_IPC.cancel, async (event, id: unknown) => {
    assertSender(event)
    if (typeof id !== 'string') throw new Error('desktop welcome: invalid attempt')
    return operations.cancelSignIn(id as SignInAttemptId)
  })
  ipcMain.handle(WELCOME_IPC.copyLink, async (event, id: unknown) => {
    assertSender(event)
    if (typeof id !== 'string') throw new Error('desktop welcome: invalid attempt')
    return operations.copySignInLink(id as SignInAttemptId)
  })
  ipcMain.handle(WELCOME_IPC.iamSignIn, async (event) => {
    assertSender(event)
    if (operations.iamSignIn === undefined) throw new Error('desktop welcome: IAM sign-in is unavailable')
    await operations.iamSignIn()
  })
  // The landing footer is the window's only navigation. The renderer is
  // sandboxed and cannot open anything itself, so the main process opens this
  // deployment's product links and rejects every other destination.
  ipcMain.handle(WELCOME_IPC.openExternal, async (event, href: unknown) => {
    assertSender(event)
    if (typeof href !== 'string' || !isWelcomeFooterHref(href, destinations)) {
      throw new Error('desktop welcome: rejected external link')
    }
    await shell.openExternal(href)
  })
  window.once('closed', disposeHandlers)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => { event.preventDefault() })
  try {
    await window.loadFile(join(app.getAppPath(), 'renderer', 'welcome.html'))
  } catch (error) {
    disposeHandlers()
    if (!window.isDestroyed()) window.destroy()
    throw error
  }
  // Another window can replace ownership while loadFile is in flight.
  if (active && !window.isDestroyed()) {
    window.show()
    void operations.analytics?.('auth_page_view', {})
  }
  return window
}
