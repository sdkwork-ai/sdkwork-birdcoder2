/**
 * `composerCapabilities` namespace dictionaries: the three composer capability
 * rows, their popupSelect search copy, MCP and knowledge base row details, and
 * the text an MCP or skill pick inserts into the draft.
 *
 * The inserted sentences address the model, but they are also ordinary draft
 * text the user can edit, so they follow the active UI language like every
 * other string here. Skill picks insert the `/name` gesture instead of copy:
 * the Host recognizes that gesture and injects the instruction body.
 */

import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** The capability rows' labels, picker copy, and inserted directive text. */
    composerCapabilities: ComposerCapabilitiesKey
  }
}

/** Dictionary namespace owned by this plugin. */
export const NS = 'composerCapabilities'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'label.skills': '技能',
  'label.mcp': 'MCP',
  'label.knowledge': '知识库',
  'label.file.drive': '网盘文件',
  'label.file.knowledge': '知识库文件',
  'description.skills': '选一条技能，把它的调用插入本轮输入',
  'description.mcp': '关联一个 MCP 服务器，让本轮使用它的工具',
  'description.knowledge': '选择本会话用于 RAG 检索的知识库；可多选，也可选择全部知识',
  'description.file.drive': '从网盘选择一个文件加入当前会话',
  'description.file.knowledge': '从知识库选择一个文档，作为 Markdown 文件加入当前会话',
  'search.placeholder': '搜索{topic}…',
  'search.empty.skills': '没有可用的技能',
  'search.empty.mcp': '还没有连接 MCP 服务器',
  'search.empty.knowledge': '没有可用的知识库',
  'search.empty.driveFile': '网盘中暂无可用文件',
  'search.empty.knowledgeFile': '知识库中暂无可用文档',
  'search.noResults': '没有匹配项',
  'search.loadFailed': '目录加载失败，请重试',
  'knowledge.error.signedOut': '请先登录 SDKWork 后再选择知识库',
  'knowledge.error.unauthorized': '登录已失效，请重新登录 SDKWork 后重试',
  'knowledge.error.networkOffline': '网络不可用，请检查网络连接后重试',
  'knowledge.error.serviceUnavailable': 'SDKWork 知识库服务暂不可用，请稍后重试',
  'mcp.state.connected': '已连接 · {count} 个工具',
  'mcp.state.connecting': '正在连接',
  'mcp.state.reconnecting': '正在重连',
  'mcp.state.credentials': '等待凭据',
  'mcp.state.authorization': '等待授权',
  'mcp.state.closed': '未连接',
  'mcp.state.disabled': '已停用',
  'mcp.state.failed': '不可用',
  'mcp.detail.prefix': '工具前缀 {prefix}',
  'knowledge.group.team': '团队知识库',
  'knowledge.group.personal': '个人知识库',
  'knowledge.detail.documents': '{count} 个文档',
  'knowledge.option.all': '全部知识',
  'knowledge.detail.all': '检索你可以访问的全部知识库',
  'insert.mcp': '请使用 MCP 服务器「{name}」的工具（{prefix}）来完成这条输入。',
  'notice.knowledgeUnavailable': '知识库暂不可用，无法关联',
  'notice.fileSourceUnavailable': '文件来源暂不可用，无法添加',
  'notice.fileAddFailed': '文件添加失败，请重试',
  'notice.fileEmpty': '该知识库文档没有可添加的内容',
  'notice.sessionUnavailable': '当前会话已关闭，无法插入',
  'notice.composerBusy': '正在发送，暂时无法插入内容',
} satisfies Record<string, string>

/** The capability namespace key union. */
export type ComposerCapabilitiesKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'label.skills': 'Skill',
  'label.mcp': 'MCP',
  'label.knowledge': 'Knowledge',
  'label.file.drive': 'Drive file',
  'label.file.knowledge': 'Knowledge file',
  'description.skills': 'Pick a skill and insert its invocation into this message',
  'description.mcp': 'Link an MCP server so this message uses its tools',
  'description.knowledge': 'Choose the knowledge bases this conversation uses for RAG retrieval; select several or all knowledge',
  'description.file.drive': 'Pick a file from Drive and add it to this conversation',
  'description.file.knowledge': 'Pick a knowledge document and add it as a Markdown file',
  'search.placeholder': 'Search {topic}…',
  'search.empty.skills': 'No skills available',
  'search.empty.mcp': 'No MCP server is connected yet',
  'search.empty.knowledge': 'No knowledge base available',
  'search.empty.driveFile': 'No Drive files available',
  'search.empty.knowledgeFile': 'No knowledge documents available',
  'search.noResults': 'No match',
  'search.loadFailed': 'Catalog loading failed; try again',
  'knowledge.error.signedOut': 'Sign in to SDKWork before choosing a knowledge base',
  'knowledge.error.unauthorized': 'Sign-in expired; sign in to SDKWork again and retry',
  'knowledge.error.networkOffline': 'The network is unavailable; check your connection and retry',
  'knowledge.error.serviceUnavailable': 'The SDKWork Knowledge Base service is unavailable; try again later',
  'mcp.state.connected': 'Connected · {count} tools',
  'mcp.state.connecting': 'Connecting',
  'mcp.state.reconnecting': 'Reconnecting',
  'mcp.state.credentials': 'Waiting for credentials',
  'mcp.state.authorization': 'Waiting for authorization',
  'mcp.state.closed': 'Disconnected',
  'mcp.state.disabled': 'Disabled',
  'mcp.state.failed': 'Unavailable',
  'mcp.detail.prefix': 'Tool prefix {prefix}',
  'knowledge.group.team': 'Team knowledge bases',
  'knowledge.group.personal': 'Personal knowledge bases',
  'knowledge.detail.documents': '{count} documents',
  'knowledge.option.all': 'All knowledge',
  'knowledge.detail.all': 'Search every knowledge base you can access',
  'insert.mcp': 'Use the tools of MCP server "{name}" ({prefix}) for this message.',
  'notice.knowledgeUnavailable': 'The knowledge base is unavailable and cannot be linked',
  'notice.fileSourceUnavailable': 'This file source is unavailable; nothing was added',
  'notice.fileAddFailed': 'Could not add the file; try again',
  'notice.fileEmpty': 'This knowledge document has no content to add',
  'notice.sessionUnavailable': 'This conversation is closed; nothing was inserted',
  'notice.composerBusy': 'A message is being sent; try again in a moment',
} satisfies Record<ComposerCapabilitiesKey, string>
