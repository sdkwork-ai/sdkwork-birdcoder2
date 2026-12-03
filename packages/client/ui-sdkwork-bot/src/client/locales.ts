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
  'view.unavailable': 'Bot 应用未能启动：{reason}',
  'view.unavailableReason': '桌面端未说明原因',
  'view.desktopOnly': 'Bot 页面由桌面版承载：OpenMausBot 是独立应用，只能在 BirdCoder 桌面端内嵌显示。',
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
  'view.unavailable': 'The Bot application could not start: {reason}',
  'view.unavailableReason': 'the desktop build gave no reason',
  'view.desktopOnly': 'The Bot page is hosted by the desktop build: OpenMausBot is a separate application and can only be embedded inside BirdCoder Desktop.',
  'view.retry': 'Try again',
} satisfies Record<BotKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The bot panel's and entries' copy. */
    bot: BotKey
  }
}
