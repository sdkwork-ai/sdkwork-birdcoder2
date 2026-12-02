/**
 * The Bot mode this package owns.
 *
 * OpenMausBot is a separate application whose document refuses framing
 * (`frame-ancestors 'none'`), so the mode renders it through the shell's native
 * view instead of an `<iframe>` (see `BotView.tsx`). Because Bot is a rail mode
 * rather than a code-surfaced panel, the frame shows only the mode rail and this
 * page — the workspace sidebar belongs to the code surface and is not rendered.
 */
import type { AppModeId } from '@deepseek-ai/dsh-client-ui-layout/client'

/** Rail mode id this package registers and selects. */
export const BOT_MODE: AppModeId = 'bot'
