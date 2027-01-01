---
description: "Knowledge Base app-mode plugin: the knowledge rail entry, center-column page, and SDKWork host adapter that mounts the SDKWork Knowledge Base PC application."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-knowledge

[English](README.md) | 中文

## 概述


知识库应用模式插件负责 `knowledge` 模式栏条目、中心列页面、SDKWork 宿主适配器，以及供其他浏览器界面读取的 `ctx.knowledgeBases` 目录。它还拥有会话级 RAG 知识范围：输入框选择器写入它，输入框胶囊展示并清除它，`sdkwork_knowledge_search` 的浏览器端从它检索并返回文件引用。模式栏条目调用 layout store 既有的 `setMode('knowledge')` 动作；AppFrame 随后分发 keyed 的 `mode.page` 席位，本包在其中挂载 SDKWork 知识库 PC 应用。切回代码模式会恢复会话界面，无需 URL 路由或持久化模式状态。

## 目录

- [运行要求](#runtime-requirements)
- [知识库目录](#knowledge-base-catalog)
- [会话知识范围](#conversation-knowledge-scope)
- [浏览器 bundle](#browser-bundle)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="runtime-requirements"></a>
## 运行要求

插件依赖 `ctx.env`、`ctx.iam` 与 `ctx.locale`。它在注册页面前配置自身的 SDKWork 宿主适配器。当前环境提供 API 基础 URL 与可选静态访问令牌；已配置的静态令牌优先于 IAM 会话凭据。适配器会在首次知识操作（目录列举、文档访问或转发的工具调用）之前初始化宿主托管的 SDKWork 应用运行时，因此即使知识库页面从未打开，应用的选择投影与共享 API 注册表也已可用；身份或环境变化会重建该运行时及其会话绑定。环境变化还会重建生成的 Knowledgebase 与 Drive 客户端并重新挂载 SDKWork 视图，IAM 与语言变化则通过 SDKWork 订阅传播，无需重新挂载。

SDKWork 导航运行在隔离的内存路由中，因此知识库内部导航不会修改 BirdCoder 的浏览器 URL。

<a id="knowledge-base-catalog"></a>
## 知识库目录

应用本插件后会提供 `ctx.knowledgeBases`，浏览器界面复用这份能力，而不是直接与 SDKWork 通信。`list` 会在需要时初始化宿主托管的应用运行时，并读取应用 API 的 `knowledge.spaces.list` 全部页面作为权威目录：只保留 active 状态的空间，把 public/team/enterprise 范围映射到团队分组、其余范围映射到个人分组，并归一化每个空间的 `knowledgeMode`（`rag`、`okf_bundle` 或 `external`，未知值默认为 `okf_bundle`）。当后端列表返回空时，才回退到应用自己的选择投影（`knowledgeSelectionService.getBases`），以保证全新或离线账号仍能看到由分组管理的空间；投影中的占位零计数会被省略，不会当成事实展示。`retrieve(query, spaceIds, signal)` 调用生成应用客户端的 `knowledge.retrievals.create`，返回最靠前的若干片段，丢弃空标题与空内容，并在五段处停止。

该服务在每次调用时读取当前环境与 IAM 状态，因此重新登录或切换环境后下一次请求即可生效，无需重新挂载。列举与检索都遵守调用方的中止信号。

<a id="conversation-knowledge-scope"></a>
## 会话知识范围

`ctx.knowledgeBases.rag` 为每个会话保存一个知识范围：要么是全部知识范围，要么是一组有序的 `{id, name}` 空间。输入框的「知识库」选择器可切换某个空间或「全部知识」行，并在持续点击时保持打开；`conversation.input.left` 胶囊展示实时范围并可一键清除。该 store 以带版本的 `dsh.knowledgeRagSelection.v1` 浏览器本地键持久化，保留最近触碰的 100 个会话（每次触碰会把该会话移到最新位置），并在使用前校验恢复的条目。切换登录账号时会清空已保存的范围，避免一个租户的空间 id 被另一个账号使用；启动恢复与同身份令牌刷新则保留浏览器里已保存的选择。

Host 的 `sdkwork_knowledge_search` 工具与每回合自动 RAG 预步骤都会携带调用会话 id 转发 `retrieval.search`。浏览器按优先级解析目标空间：显式 `spaceIds`，其次 `all: true`，最后是会话已关联范围（全部可访问空间或已选空间），并在查询前读取每个空间的知识模式。RAG 空间发往 `knowledge.retrievals.create`：全部知识检索每次请求至多 16 个 bindings，合并各批后按分数排序、按 chunk id 去重，并最多返回 `topK` 个片段；每个保留下来的片段都带有引用（`title`、`documentId`、`sourceUri`、`locator`、`score`），因此每个回合都会说明依据了哪些文件。OKF-bundle 空间通过 `knowledge.okf.queries.create` 以 4 的并发上限查询，并在 `okfAnswers` 中返回按空间归属的答案，而不是编造引用；external 空间不会被直接查询，并会记录在 `warnings` 中，若范围内只有 external 空间则以 `UNSUPPORTED_KNOWLEDGE_MODE` 失败。既无关联范围也无显式目标时报告 `NO_KNOWLEDGE_SCOPE`，不会检索无关知识库。自动路径在每个用户请求前以 `topK: 5` 调用转发链路，Host 追加一条带上限、同时携带片段与 OKF 答案的 `knowledge-rag` 上下文消息；范围缺失或检索失败/超时不会改变该回合。

浏览器还注册 `sdkwork_knowledge_search` 会话卡片（`tool.call.toolview`）。它从 `meta.knowledgeSearch` 渲染去重后的引用文件——标题、文档 id、空间、来源与片段计数——以及 OKF 答案归属（空间名称或 id、可选追踪 id）与部分降级警告，不解析模型文本，也不保留片段正文或答案正文。只返回 OKF 答案的检索会显示为已完成而非空状态，标题栏会拼接引用文件数与 OKF 答案数。

<a id="browser-bundle"></a>
## 浏览器 bundle

客户端插件只发射一个 `client.js` 闭包，因为 BirdCoder 客户端模块 loader 不发布任意同级分片。其 bundle 构建会编译 SDKWork Tailwind 样式表、只注入一次 SDKWork CSS、以 Blob URL 提供 PDF.js worker，并把路由与 i18n 上下文包解析到同一个物理实例。声明发射跳过对兄弟 SDKWork 实现的严格检查；`tsconfig.tests.json` 使用单一 React 类型身份检查被消费的源码闭包。

## 运行时不变量

不发布运行时不变量伴随检查；模式状态保存在布局 store 的声明动作集合中，入口/页面注册遵循 rail shell 的 keyed 分发；store/模式一致性直接由本包的客户端行为规格测试覆盖。

## Model Experience

无，因为插件渲染面向人的浏览器应用，其目录只向浏览器调用方返回知识库与片段；是否把这些草稿文本发送出去由用户决定。

#### KV Cache effect

无；SDKWork HTTP 请求属于独立的浏览器流量，不会改变 Harness 的模型提供方请求。

## Known Limitations and Deferred Work

- **兄弟源码要求** —— 从源码安装或重新构建浏览器闭包需要 `../sdkwork-knowledgebase` workspace 检出及其生成的 Knowledgebase 与 Drive 客户端。
- **单文件负载** —— 完整 SDKWork 应用、编译后样式与 PDF worker 位于同一个客户端插件闭包中，因此 Knowledge 插件的初始下载量高于分片应用。
- **优先读取后端目录，选择投影作为回退** —— 目录读取应用 API 的 `/knowledge/spaces` 列表，仅在后端列表返回空时才回退到应用的选择投影（`knowledgeSelectionService.getBases`）；两者都不可用的部署会得到空目录。
- **external 空间不会被直接查询** —— `knowledgeMode` 为 `external` 的空间会被跳过并记录在 `warnings` 中；只选择 external 空间时会以 `UNSUPPORTED_KNOWLEDGE_MODE` 失败，而不会发起查询。
- **知识范围是浏览器偏好** —— 另一个浏览器配置默认没有关联范围；在用户重新选择知识库或「全部知识」之前，对话会报告 `NO_KNOWLEDGE_SCOPE`。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

bundle 构建以 Blob URL 提供 PDF.js worker，并把路由与 i18n 上下文包解析到同一个物理实例——重复这些包会重新引入隐蔽的挂载问题。本地安装需要 `../sdkwork-knowledgebase` 兄弟 checkout；单文件 `client.js` 闭包源于 BirdCoder 客户端模块 loader 不发布任意同级分片。

</details>
