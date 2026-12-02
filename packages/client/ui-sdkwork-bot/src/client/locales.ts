/**
 * The bot rail cell's copy: the product name the fork's rail carries for the
 * persona-bot surface. Both the tooltip and the accessible name read that one
 * word, and the two dictionaries carry it in their own language.
 */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'entry.label': 'Bot',
  'entry.aria': '打开 Bot',
  'view.title': 'Bot',
  'view.probing': '正在连接 Bot 应用…',
  'view.unavailable': '未检测到 Bot 应用。桌面版需随包提供 OpenMausBot（打包变量 DSH_DESKTOP_OPENMAUSBOT_APP），并确认它已启动；浏览器版无法内嵌该桌面应用。',
  'view.retry': '重试',
} satisfies Record<string, string>

/** The `bot` namespace key union. */
export type BotKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'entry.label': 'Bot',
  'entry.aria': 'Open Bot',
  'view.title': 'Bot',
  'view.probing': 'Connecting to the Bot application…',
  'view.unavailable': 'No Bot application answered. A desktop build must ship OpenMausBot (packaging variable DSH_DESKTOP_OPENMAUSBOT_APP) and have it running; a browser build cannot embed that desktop application.',
  'view.retry': 'Try again',
} satisfies Record<BotKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The bot panel's and entries' copy. */
    bot: BotKey
  }
}
