/** `knowledge` namespace dictionaries: the rail entry and page copy. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'mode.knowledge': '知识库',
  'mode.knowledge.label': '知识库模式',
  'page.placeholder': '知识库建设中，敬请期待',
  'page.back': '点击左侧「首页」返回工作台',
  'auth.required.title': '登录后使用知识库',
  'auth.required.detail': '知识库需要登录后才能浏览、检索和管理你的内容。',
  'auth.required.action': '登录',
  'rag.chip.all': '全部知识',
  'rag.chip.spaces': '知识库：{names}',
  'rag.chip.separator': '、',
  'rag.chip.remove': '移除本会话的知识库检索范围',
  'search.card.running': '正在检索知识库…',
  'search.card.runningQuery': '正在检索知识库：{query}',
  'search.card.title': '知识库检索',
  'search.card.sources': '{count} 个引用文件',
  'search.card.document': '文档 {id}',
  'search.card.passages': '{count} 段',
  'search.card.empty': '没有检索到匹配的知识库内容',
  'search.card.failed': '知识库检索失败',
  'search.card.query': '检索：{query}',
  'search.card.okfAnswers': '{count} 个 OKF 回答',
  'search.card.okfAnswer': 'OKF 回答',
  'search.card.space': '知识空间 {id}',
  'search.card.trace': '追踪 {traceId}',
  'search.card.warnings': '部分知识空间未完成检索',
} satisfies Record<string, string>

/** The knowledge namespace key union. */
export type KnowledgeKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'mode.knowledge': 'Knowledge',
  'mode.knowledge.label': 'Knowledge mode',
  'page.placeholder': 'The Knowledge Base is under construction.',
  'page.back': 'Click Home in the rail to return to the workbench',
  'auth.required.title': 'Sign in to use Knowledge',
  'auth.required.detail': 'Sign in to browse, search, and manage your knowledge base.',
  'auth.required.action': 'Sign in',
  'rag.chip.all': 'All knowledge',
  'rag.chip.spaces': 'Knowledge: {names}',
  'rag.chip.separator': ', ',
  'rag.chip.remove': 'Remove this conversation\'s knowledge retrieval scope',
  'search.card.running': 'Searching knowledge bases…',
  'search.card.runningQuery': 'Searching knowledge bases: {query}',
  'search.card.title': 'Knowledge search',
  'search.card.sources': '{count} cited files',
  'search.card.document': 'Document {id}',
  'search.card.passages': '{count} passages',
  'search.card.empty': 'No matching knowledge passages were found',
  'search.card.failed': 'Knowledge search failed',
  'search.card.query': 'Query: {query}',
  'search.card.okfAnswers': '{count} OKF answers',
  'search.card.okfAnswer': 'OKF answer',
  'search.card.space': 'Knowledge space {id}',
  'search.card.trace': 'Trace {traceId}',
  'search.card.warnings': 'Partial results',
} satisfies Record<KnowledgeKey, string>
