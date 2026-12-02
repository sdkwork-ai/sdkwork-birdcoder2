/**
 * The bot surface this package owns.
 *
 * OpenMausBot is a separate application with its own HTTP server, so the panel
 * embeds its web UI in a frame instead of loading it as a module: a module would
 * need `window.ogb`, whose IPC belongs to OpenMausBot's own main process and
 * cannot be served from this shell. Its renderer runs in a documented `web` host
 * mode when that bridge is absent (`app-host-context.ts`), which is exactly what
 * a frame provides — desktop-only capabilities stay hidden there.
 */
import type { AppModeId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'

/** Main-panel key this package registers and both entries select. */
export const BOT_PANEL_ID = 'bot' as MainPanelId

/**
 * The rail cell's vocabulary key. The frame never switches to this mode: the
 * cell is a navigation cell in the mode group, and its selection follows the
 * main-panel selection instead (see `ModeRailEntryOwnerProps`).
 */
export const BOT_MODE: AppModeId = 'bot'
