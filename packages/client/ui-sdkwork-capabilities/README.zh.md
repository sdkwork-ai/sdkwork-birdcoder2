---
description: "输入框能力条目：添加专家、把技能或 MCP 指令插入草稿，或选择本会话用于 RAG 的知识范围。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-capabilities

[English](README.md) | 中文

## 概述

在输入框的「添加」区新增四条条目——专家、技能、MCP、知识库：每条都在共享的 popupSelect 面板上打开自己的内容，专家条目打开一份固定的「添加专家」清单并把选择交给专家中心，其余三条分别是本会话可被用户调用的技能、已托管的 MCP 服务器、以及当前登录用户的知识库。技能选中项插入宿主会展开的 `/名称` 手势；MCP 选中项插入指明本轮应使用哪台服务器工具的提示句；知识库选中项不修改草稿，而是切换本会话的 RAG 范围（一个或多个知识库，或「全部知识」）。弹窗、搜索、键盘与焦点行为由 `ui-commands` 负责，本包只决定每条条目的含义。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把本插件与 `ui-commands`、`ui-conversation` 一起挂载，四条条目就会出现在输入框的「添加」区、文件与目标之间，专家排在技能之前，其余场景不受影响。每条条目同时也是一个可输入的指令（`/experts`、`/skills`、`/mcp`、`/knowledge`），因此同一个选择面板既能从输入框的 `+` 按钮打开，也能从 `/` 菜单打开。条目只在持有绑定的普通会话中可用，子智能体会话不提供。

四条条目各自通向一种能力：

- **专家** 打开固定的三条添加项：创建专家（复用专家中心的对话引导创建流程）、专家市场（打开云端专家目录）、我的专家（打开专家花名册，在那里创建与管理专家）。入口由 `ui-sdkwork-markets` 发布的可选服务 `ctx.marketsExperts` 执行；服务未挂载时条目仍然可见，选择后给出本地化的不可用提示，不会静默失败。专家行不改动草稿文本。
- **技能** 通过 `skills/list` 列出本会话可被用户调用的技能，选中后落成 `/名称 ` 手势。宿主的 tool-skill 前置步骤会识别该手势并注入技能正文，因此效果与手动输入技能指令一致；草稿中已经调用某技能时，该行会被标记为当前值。
- **MCP** 列出 `ctx.remote.mcpManager` 报告的每台服务器，带实时状态（已连接工具数、连接中、重连中、等待凭据、已停用、不可用）与 `mcp__服务器__` 工具前缀。选中项插入一句点名该服务器与前缀的提示句，引导本轮使用这些工具；它不会改动服务器配置。
- **知识库** 通过 SDKWork 知识库目录（`ctx.knowledgeBases`，由 `ui-sdkwork-knowledge` 提供）列出「全部知识」与当前登录用户的知识库，按团队与个人分组，并标记已在会话范围中的行。选择器在每次选择后保持打开并重新加载勾选状态，同时提示用户按 Esc 或点击外部完成。选中「全部知识」或某个知识库会切换该会话的范围；连续选择多个知识库组成多库范围，从「全部知识」再选一个具体知识库则收窄为该库。输入框胶囊展示并可清除它，Agent 的 `sdkwork_knowledge_search` 工具检索它。未挂载知识库能力的部署不显示该条目。

技能与 MCP 的插入内容都是普通草稿文本：用户可以修改或删除，且在用户发送消息之前不会进入 Agent。知识库选择不写草稿文本，只更新由 `ui-sdkwork-knowledge` 拥有的会话范围。

### 选择行为

专家面板是一份不随会话变化的固定清单。其余面板每次打开只加载一次选项，搜索只在本地过滤：技能使用标签模糊排序，MCP 与知识库使用标签和详情的子串匹配。目录加载失败时显示可重试的失败文案；被取代的打开（面板关闭或重新打开）返回空列表，而不是暴露中止错误。

知识库选择器的 `options` 从 `catalog.rag.get(sessionId)` 读取实时范围，因此每次原地刷新和重新打开都会显示当前选择。`onSelect` 对「全部知识」调用 `catalog.rag.toggleAll(sessionId)`，对具体知识库调用 `catalog.rag.toggleSpace(sessionId, { id, name })`；该条目设置 `keepOpen: true`，一次打开即可连续点击组成多库范围。知识库条目在每次可用性检查与打开时惰性解析目录，因此在 `ui-sdkwork-knowledge` 装载前保持隐藏、装载后立即可用。知识库文件选择器会对未登录、登录失效、离线与服务不可用给出与知识库行一致的本地化提示，而不是通用加载失败文案。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

`src/client/rows.ts` 在注入的 {@link CapabilityRowDeps} 之上构造四条 `CommandContribution`：可用性、可选的专家中心服务、目录加载、草稿读取与追加、知识库目录。`src/client/options.ts` 把目录快照映射为选项行（专家是固定清单；技能会过滤掉仅模型可调用的条目，因为这里是面向人的界面；知识库行用 `active` 标记会话范围）。`src/client/insertion.ts` 负责技能与 MCP 的草稿文本。`src/client/index.ts` 把条目接到 `ctx.commandUi`、可选的 `ctx.marketsExperts`、`ctx.remote.skills.list`、`mcpManager/watch` 流（取首帧后立即释放）以及 `ctx.conversation.input`。

技能与 MCP 的草稿追加走 `requestDraftInitialization({ whenDraftExists: 'append' })`：能力文本作为新段落加入，已有的引用芯片保持不变；输入框正在发送时返回本地化的拒绝提示，而不是丢弃这次选择。知识库选择完全不触碰草稿，只修改选择 store。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-commands](../ui-commands/README.zh.md) —— 输入框菜单、popupSelect 面板与贡献契约。
- [ui-conversation](../ui-conversation/README.zh.md) —— 这些条目所追加的草稿状态机。
- [ui-sdkwork-knowledge](../ui-sdkwork-knowledge/README.zh.md) —— SDKWork 知识库目录与检索能力。
- [ui-sdkwork-markets](../ui-sdkwork-markets/README.zh.md) —— `ctx.marketsExperts` 服务与专家页面落点。
- [Client package map](../README.zh.md) —— 相邻的浏览器 UI 包。

-----

<a id="model-experience"></a>
## Model Experience

None, as the rows only insert reviewable text into the unsent draft and never submit, so the user decides what reaches a request.

#### KV Cache effect

None; the package sends no provider request and changes no prompt section. Inserted draft text reaches a request only as part of a user message the user sends, which appends to the conversation and therefore invalidates the cached prefix from that message onward like any other user input.

## Known Limitations and Deferred Work

- **MCP 选择只做引导，不限定范围。** MCP 工具由 `dsh-mcp-client` 全局注册，因此该条目只能告诉模型本轮打算使用哪台服务器的工具；按会话过滤工具需要客户端无法施加的宿主侧限制。
- **专家目录不在本包内。** 「添加专家」目前是三条固定入口，不是一份可检索的专家清单；专家市场与我的专家页面负责目录和花名册。
- **知识库范围是会话状态，不是草稿编辑。** 知识库选择修改由 `ui-sdkwork-knowledge` 拥有的会话 RAG 范围；输入框胶囊展示它，Host 的自动 RAG 预步骤在每个用户问题时用它检索，`sdkwork_knowledge_search` 也可以显式检索它。检索不是编写时的脚注。
- **只有知识库有会话级状态。** 技能与 MCP 仍然按消息插入草稿文本；没有把它们自动沿用到后续轮次的会话级绑定。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

知识库条目在每次可用性检查与打开时惰性解析 `ctx.knowledgeBases`，因为 `ui-sdkwork-knowledge` 可能在本插件之后装载。这样条目在能力出现前保持隐藏、出现后立即可用，同时避免跨插件值导入。专家条目同样在选中时才解析可选的 `ctx.marketsExperts`：服务由 `ui-sdkwork-markets` 提供，本包只依赖一个本地声明的接口；组合里没有该插件时条目仍在，选择时给出本地化的不可用提示。

</details>
