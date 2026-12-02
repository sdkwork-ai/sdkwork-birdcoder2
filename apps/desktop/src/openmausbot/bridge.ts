/**
 * The IPC contract between the Bot mode page and the OpenMausBot module.
 *
 * The page never names the application's origin: the module owns discovery, port
 * allocation and the server's lifetime, so `open` answers with the origin the
 * page frames and nothing else about how the application was started.
 *
 * Kept free of Node built-ins because the preload half imports it.
 */

/** Channels of the Bot panel bridge. */
export const BOT_PANEL_IPC = {
  open: 'dsh-bot:open',
  close: 'dsh-bot:close',
} as const

/** What a successful open answers: the origin the page frames. */
export interface BotPanelOpened {
  readonly url: string
}

/** Renderer-facing Bot panel controls. */
export interface BotPanelBridge {
  /** Start the application if needed and answer the origin the page frames. */
  open(): Promise<BotPanelOpened>
  /** Release the page's claim on the application. Always safe to call. */
  close(): Promise<void>
}
