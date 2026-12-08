/** `appHeader` namespace dictionaries: the module names the host window's title carries. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'mode.bot': 'Bot',
  'mode.chat': '聊天',
  'mode.contacts': '通讯录',
  'mode.work': '工作',
  'mode.pullRequest': 'Pull Request',
  'mode.automation': '定时任务',
  'mode.video': '视频生成',
  'mode.image': '图片生成',
  'mode.document': '文档生成',
  'mode.appstore': '应用商店',
  'mode.knowledge': '知识库',
  'mode.course': '课程',
  'mode.drive': '云盘',
  'mode.collections': '收藏',
  'mode.markets': '专家·技能·插件·连接器',
  'mode.im': 'IM链接器',
  'mode.assets': '资产',
  'mode.browser': '浏览器',
  'mode.search': '搜索',
  'mode.account': '账号',
  'mode.tokenPlan': '会员套餐',
  'mode.demandHall': '需求大厅',
} satisfies Record<string, string>

/** The appHeader namespace key union. */
export type AppHeaderKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'mode.bot': 'Bot',
  'mode.chat': 'Chat',
  'mode.contacts': 'Contacts',
  'mode.work': 'Work',
  'mode.pullRequest': 'Pull Request',
  'mode.automation': 'Scheduled tasks',
  'mode.video': 'Video',
  'mode.image': 'Image',
  'mode.document': 'Document',
  'mode.appstore': 'App Store',
  'mode.knowledge': 'Knowledge Base',
  'mode.course': 'Courses',
  'mode.drive': 'Drive',
  'mode.collections': 'Collections',
  'mode.markets': 'Experts · Skills · Plugins · Connectors',
  'mode.im': 'IM connector',
  'mode.assets': 'Assets',
  'mode.browser': 'Browser',
  'mode.search': 'Search',
  'mode.account': 'Account',
  'mode.tokenPlan': 'Membership plan',
  'mode.demandHall': 'Demand Hall',
} satisfies Record<AppHeaderKey, string>
