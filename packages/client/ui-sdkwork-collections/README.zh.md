# @deepseek-ai/dsh-client-ui-sdkwork-collections

[English](README.md) | 中文

SDKWork 收藏：一个微信式收藏面，用于提示词、链接、文件、图片、视频与文档，由 [`sdkwork-collections`](https://github.com/sdkwork-ai/sdkwork-collections) 服务远端存储。

## 它贡献什么

| 面 | 座位 | 行为 |
| --- | --- | --- |
| 收藏页 | `mode.page`（键 `collections`） | 三栏浏览：分类轨、条目列表、详情面板。 |
| 行内编辑器 | 详情面板的「编辑」控件，或双击标题／正文 | 通过共享的 Markdown 编辑器就地编辑提示词或文档条目的标题与 Markdown 正文，并以载入时的 `version` 经 `collections.update` 保存；详情面板渲染所保存的 Markdown。 |
| 标签筛选 | 搜索框右侧的按钮 | 打开调用者标签的可搜索多选菜单，并显示携带条目的计数。选中的标签在服务端把列表收窄到携带每个标签的条目；活动筛选在搜索框下方以可移除的标签片保持可见。 |
| 标签编辑器 | 新建收藏对话框、行内编辑器与详情面板的标签控件 | 从建议列表添加已有标签，或用 Enter 或逗号创建新标签。键盘与指针选择均支持；标签会去空格、转小写并去重，使大小写变体保持为一组。 |
| 详情头部 | 详情面板的「新建任务」「发送到会话」「复制内容」「创建副本」与「移除」控件 | 对提示词而言，「新建任务」经工作区新建会话流程打开一个输入框已带入该提示词的空白会话；「发送到会话」打开一个对话框，承载 ui-workspace 的可复用 `workspace.sessionPicker` Factory，其 Workspace／Session 树与选中行样式与侧栏浏览器一致。选中会话只在对话框中高亮目标；点击对话框的「发送」后会打开该会话、把提示词追加到输入框并聚焦输入框，不会发送消息，读者可检查后手动发送。其余控件通过共享剪贴板助手复制链接地址或文本条目正文（标签确认一秒），把当前条目复制为一条新收藏并打开副本，并移除当前条目。 |
| 提示词版本 | 提示词条目的详情面板版本选择器与「新建版本」操作 | 提示词在 Collections 服务端维护单调递增的版本快照（`v1`、`v2`……）。「新建版本」打开以当前版本预填的 Markdown 编辑器，并在远端更新成功后才提交新编号快照；版本书单切换当前快照，并以载入时的乐观锁版本更新远端正文，因此并发修改会被拒绝，不会覆盖历史。 |
| 新建收藏对话框 | 页面自带的「新建」控件 | 创建六种类型之一：提示词、链接、文件、图片、视频、文档。提示词与文档正文使用带格式工具栏的共享 Markdown 编辑器；文本字段打开时按需加载编辑器。 |
| 左栏行 | `ctx.sdkworkSidebar.registerPage` | 打开收藏模式。 |
| 消息保存控件 | `conversation.chat.message.leading` | 在已完成的助手轮次上渲染于复制控件**之前**；书签轮廓 → 保存后填充，捕获失败时上报而不是吞掉。 |
| 输入框入口 | `conversation.input.left` | **默认隐藏**；由收藏设置卡启用。 |
| 设置卡 | `settings.section` | 持有输入框入口开关。 |

## 远端存储

每次调用都经过 `CollectionsPort`，由 `RemoteCollectionsPort` 基于 `@sdkwork/collections-app-sdk` 实现。适配器用 `ctx.env` 网关源构造生成的客户端，并通过共享 SDKWork 令牌管理器（`ctx.sdkworkTokenManager`，由 `ui-sdkwork-iam` 保持最新）认证，因此这个面自己从不签发 HTTP 请求或认证头。

服务 API（`/app/v3/api/collections`）暴露 `collections.list`、`collections.create`、`collections.retrieve`、`collections.update`、`collections.delete` 与 `collections.check`。重复同一 `sourceMessageId` 的采集会返回既有条目，因此双击保存是幂等的。创建副本经 `collections.create` 创建且不带来源标识，服务因此存入新行，而不是返回已收藏的原条目。

行内编辑器只限两种文本类型（`prompt` 与 `document`），其正文是用户自己的 Markdown。共享 Markdown 编辑器在每次编辑后序列化回 Markdown，把编辑器运行时保留在懒加载块中，详情面板通过 `MarkdownText` 渲染所保存的 Markdown。它的保存携带 `expectedVersion`，因此另一台设备改过的条目会写入失败，而不是覆盖较新的文本。失败时草稿留在屏幕上，并在旁边上报。

条目列表每页 20 条。最后一行之后的页脚在列表自己的滚动视口内被观察，滚动到底部即自动追加下一页；没有 `IntersectionObserver` 的浏览器仍可使用页脚里的显式「加载更多」控件。切换筛选条件会把列表带回顶部。追加的行按 id 去重，不带来新行的一页会结束分页；追加失败时失败提示留在页脚并提供独立重试，已加载的行保持显示。

## 默认隐藏

输入框入口是唯一默认关闭的面：`readComposerPreference()` 只在存有显式 `'true'` 时返回 `true`，所以全新 profile、损坏的值与不可用的存储都解析为隐藏。用户可在收藏设置卡中开启；选择持久化在 `localStorage` 的 `dsh.ui-sdkwork-collections.composerEntry` 下。

## 安全

服务在每条路由上强制认证与授权：路由器包在平台 `WebFrameworkLayer` 中，因此处理器收到经过校验的 `WebRequestContext` 并调用 `authenticated_actor(&ctx, permission)`。调用方提供的 scope 头**从不**被信任——有测试证明，携带 `x-sdkwork-tenant-id` 之类头但没有 bearer token 的请求会被拒绝。

权限：`collections.items.read`、`collections.items.write`、`collections.items.delete`。

## 模型体验

本包贡献**零个面向模型的表面**：没有工具、没有系统提示段、没有会话事件。保存条目只是向远端服务写入一行；它不给任何提示增加 token，也不改动 KV 缓存。

## 已知限制与后续工作

- **二进制类型只存引用，不存字节。** 文件、图片与视频条目携带在新建对话框中填写的 `driveNodeId` + `driveSpaceId`；Drive 上传流程本身尚未接入该对话框。
- **消息保存控件只覆盖助手轮次。** 用户侧那一行没有等价的 leading 座位，因此保存用户消息要等它被声明。
- **富文本 Markdown 编辑器覆盖 StarterKit 子集。** 标题、强调、链接、引用、列表、代码与分割线可在工具栏中编辑。表格、任务列表与图片在详情面板中渲染，但在使用富文本编辑器编辑文本条目时不会保留。
- **没有后台管理面。** 服务只暴露 `app-api`；运维侧的列表、审计与配额管理尚未实现。
- **跨包门禁失败是既有问题。** `ui-layout`、`ui-sdkwork-sidebar`、`web-app bundle` 与 `ui-sdkwork-experts` 的测试在本包改动前后都会在这个检出上失败。
