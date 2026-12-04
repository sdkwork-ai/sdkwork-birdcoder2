/**
 * The IPC contract between the Bot mode page and the OpenMausBot module.
 *
 * The page never names the application's origin: the module owns discovery, port
 * allocation and the server's lifetime, so `open` answers with the origin it
 * mounted and the page only reports where the view belongs. Keeping the origin
 * out of the page is what lets the module change how the application is started
 * without touching the renderer.
 *
 * Kept free of Node built-ins because the preload half imports it.
 */

/** Channels of the Bot panel bridge. */
export const BOT_PANEL_IPC = {
  open: 'dsh-bot:open',
  bounds: 'dsh-bot:bounds',
  visible: 'dsh-bot:visible',
  capture: 'dsh-bot:capture',
  close: 'dsh-bot:close',
} as const

/** Bounds in desktop content coordinates, supplied by the owning renderer. */
export interface ViewBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** What a successful open answers: the origin the view now shows. */
export interface BotPanelOpened {
  readonly url: string
}

/** Renderer-facing Bot panel controls. */
export interface BotPanelBridge {
  /**
   * Show the application over the given rectangle, starting its server if needed.
   *
   * `sessionToken` is the session the page just established. The shell seeds the
   * application's provider from it, so a first open after sign-in does not depend
   * on the mirrored session file having caught up yet.
   */
  open(bounds: ViewBounds, sessionToken?: string): Promise<BotPanelOpened>
  /** Move the live view onto a new rectangle; a no-op while none is shown. */
  setBounds(bounds: ViewBounds): Promise<void>
  /**
   * Paint or conceal the view without tearing it down.
   *
   * A native view always draws above the page, so any product overlay in the
   * column (a dialog, a rail tooltip, a hover card) would sit behind it; the
   * page conceals the view while one is over the column and restores it after.
   */
  setVisible(visible: boolean): Promise<void>
  /**
   * Capture the view's current frame as a JPEG data URL.
   *
   * The page shows it as a placeholder while the view is concealed, so the
   * application area keeps its last picture under an overlay instead of going
   * blank. Rejects when no view is mounted or the capture came back empty; the
   * page then conceals the view without a placeholder.
   */
  capture(): Promise<string>
  /** Remove the view. Always safe to call; the server keeps running. */
  close(): Promise<void>
}

/**
 * Decode a renderer rectangle before touching a native view.
 * @param value - IPC payload.
 * @returns finite, nonnegative integer coordinates.
 * @throws If a member is missing, negative, or absurdly large.
 */
export function viewBounds(value: unknown): ViewBounds {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid Bot panel bounds')
  const row = value as Record<string, unknown>
  const result: { x: number; y: number; width: number; height: number } = { x: 0, y: 0, width: 0, height: 0 }
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    const size = row[key]
    if (typeof size !== 'number' || !Number.isFinite(size) || size < 0 || size > 100_000) {
      throw new Error('Invalid Bot panel bounds')
    }
    result[key] = Math.round(size)
  }
  return result
}

/**
 * Decode the session token a page hands over with an open.
 *
 * The token is a credential, so only the shape this shell can use crosses the
 * bridge: one bounded line with no whitespace control characters. Anything else is
 * ignored and the module falls back to the mirrored session file.
 * @param value - IPC payload.
 * @returns the token, or undefined when the page sent none this shape accepts.
 */
export function readSessionToken(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const token = value.trim()
  if (token === '' || token.length > 8192) return undefined
  if (/[\u0000-\u001f\u007f]/.test(token)) return undefined
  return token
}
