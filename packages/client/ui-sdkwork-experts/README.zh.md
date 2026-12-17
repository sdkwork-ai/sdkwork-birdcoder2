---
description: "SDKWork 专家市场：内置 410 位专家与 5 个专家团。Host 半边：包内人设库、sdkwork_list_experts/sdkwork_summon_expert/sdkwork_summon_experts 与专家团工具、AI 创建草稿工具、子代理 provider 与 sdkwork-experts 设置命名空间。Browser 半边：带 key 的市场面板（专家画廊、专家团、启停管理）、设置 → 专家页、composer @ 选择器与任务推荐条。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-experts

[English](README.md) | 中文

## Summary

本包就是 SDKWork 专家能力的实现。它随包提供 The Agency 名册的 410 位领域专家与 5 个内置专家团，把专家作为可召唤的专家子代理暴露给模型，并绘制这些专家与专家团的库表面（市场 tab 的云端目录由 `ui-sdkwork-markets` 绘制，读的是同一份 `sdkwork-agents` 目录）：

- **Host 半边** —— 读取包内人设资产（`assets/agency-agents`、`assets/agency-agents-zh`），发布专家库与专家团库，注册 `sdkwork_list_experts`、`sdkwork_summon_expert`、`sdkwork_summon_experts`、`sdkwork_list_expert_teams`、`sdkwork_get_expert_team`、`sdkwork_summon_expert_team` 六个工具，`sdkwork_propose_custom_expert` / `sdkwork_propose_expert_team` 起草工具及其打开编辑器的工具，`## SDKWork expert mode` 提示词分节，会话级的专家召唤绑定及其 `sdkwork-experts:summon` 分节，以及保存已启用名册、自定义专家与自定义专家团的 `sdkwork-experts` 设置命名空间。
- **Browser 半边** —— 注册带 key 的 `sdkwork-experts` `main` 面板（含分类分组的专家画廊、专家团、AI 创建入口与启停管理）、侧边栏行、设置 → 专家页、composer `@` 选择器、任务推荐条，以及位于输入框下方 composer dock 中、带专家卡片头像（或专家团图标）与姓名的召唤专家/专家团 chip。composer 默认不挂任何专家入口：只有召唤之后所选对象才会显示在那里；`AgentsButton` 仍然导出，供需要内嵌选择器的组合使用。
- **Remote 半边** —— `src/remote.ts` 发布 `sdkworkExperts` Typert 命名空间，浏览器半边通过它读取目录、已启用列表、人设与专家团，并通过 `setSummoned` / `getSummoned` 写入与恢复召唤绑定。

本包是一方包。它此前以 `plugins/sdkwork-dsh-agents` 子模块（`@michengai/dsh-agency-agents` 镜像）固定；本包就是该实现交由本仓库构建的版本，其 `lib/` 是本仓构建产物，而不是上游提交的构建产物。

Host 能力面与上游衍生的名册对齐 `@michengai/dsh-agency-agents` `v1.4.5`（2026-12-08）：专家工具、提示词分节、按任务选择模型、原生 Agent Team 路径与创建流程都跟随该版本。SDKWork 编写的教育专家维护在 `sdkwork-specs`，并同步镜像到这里的英文与中文人设目录，因此它们与其余上游专家使用相同的 frontmatter、分区注册与本地目录加载逻辑。市场页、composer chip 与 `@` 选择器是本产品自己的界面，不是上游面板的移植。

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>

## Use this package

把本包作为 `packages/bundle/web-app/cordis.patch.yml` 中的两行挂载：`sdkwork-experts-remote`（`@deepseek-ai/dsh-client-ui-sdkwork-experts/remote`）注册 Typert 命名空间，`sdkwork-experts`（`@deepseek-ai/dsh-client-ui-sdkwork-experts`）以 `config.entryLocation: both` 挂载两个半边。bundle 声明该依赖，`ui-sdkwork-markets` 把注册的 `sdkwork-experts` `main` 面板内嵌为专家 tab 的市场 chip。

本包发布的每个身份都带 `sdkwork` 标记：行 id、设置命名空间、`sdkworkExperts` Typert 命名空间、`sdkwork_*` 工具名、`sdkwork-experts:*` 提示词分节与面板 key。本包与第三方 `@michengai/dsh-agency-agents` 插件是同一功能的不同归属实现，而 Loader 会挂载组合声明的每一行，因此共用身份会让一方的工具、设置区或面板挤掉另一方。安装了该插件的 profile 保留它自己发布的 `agency-agents` 行，两者并排运行。

停用 `sdkwork-experts` 行会一次性移除工具、提示词分节、设置页、composer `@` 选择器、推荐条与面板；市场 tab 随即显示不可用说明。保存在 `$DSH_HOME` 下的已启用名册、自定义专家与自定义专家团在该行恢复后仍然存在。

`config.root` 让人设库指向 The Agency 名册的外部检出目录而不是包内资产；`config.divisions` 收窄加载的分类，`config.provider` 选择子代理 provider（默认 `spawn`），`config.maxDepth` 限制专家团嵌套深度。

<a id="understand-the-implementation"></a>

## Understand the implementation

- `src/index.ts` —— Host 半边：解析目录根、遍历 `assets/agency-agents{,-zh}` 下的人设 markdown、在 `sdkwork-experts` 设置命名空间上构建专家库、创建专家团库、召唤绑定注册表与草稿注册表、注册六个召唤/专家团工具与四个 AI 创建工具，并贡献 `## SDKWork expert mode` 与 `sdkwork-experts:summon` 两个提示词分节及 `sdkwork:summoned-expert` 运行时上下文条目。召唤通过 `ctx.subagents` 启动子代理；子代理在 `agent/created` 时收到限定作用域的 `deployment:persona-prefix` 分节与工具黑名单，父会话人设不受影响。
- `src/summon-binding.ts` —— 会话级专家/专家团召唤绑定：有上限、有校验，产出 `sdkwork-experts:summon` 段落，要求模型把该会话中携带任务的消息委派给被召唤的专家或专家团；并产出 `sdkwork:summoned-expert` 身份行，使被召唤对象成为该会话在问候与身份提问上的说话身份。被召唤的专家团在该会话内绕过专家团启用名册门禁，与专家绑定一致。
- `src/expert-library.ts` —— 名册合并：只读的包内专家加设置中保存的自定义专家、已启用列表、重名检测与带修订号校验的写入。
- `src/team-library.ts`、`src/team-contract.ts`、`src/team-engine.ts`、`src/team-runtime.ts` —— 专家团聚合、协调者提示词装配，以及 `subagent` 与 `native` 两种执行引擎，含原生队友注册路径。
- `src/creation-tools.ts`、`src/creation-contract.ts` —— 暂存的 AI 创建草稿（`sdkwork_propose_custom_expert`、`sdkwork_propose_expert_team`）与「先校验后落库」流程；本包不自带确认卡，编辑器工具打开宿主卡片与市场面板里的编辑器。
- `src/remote.ts`、`src/remote-contract.ts` —— `sdkworkExperts` Typert Host 服务与其严格调用描述符：目录、自定义专家 CRUD、已启用列表、人设提示词、专家团 CRUD 与 `setSummoned` / `getSummoned` 召唤绑定。`src/client/remote.ts` 是面板挂载的浏览器侧贡献。
- `src/settings-compat.ts`、`src/settings-memory.ts` —— 设置命名空间兼容层、旧设置导入与本地入口位置状态。
- `src/subagent-registry.ts` —— 重启后重新施加人设作用域与工具黑名单的子代理注册表，带退出时刷盘的受限磁盘记录。
- `src/client/index.ts` —— 浏览器半边：带 key 的 `main` 面板、画廊与分类筛选、专家团表面、编辑器、设置页、侧边栏行、composer `@` 选择器、推荐条，以及在 `conversation.composer.dock` 注册的召唤专家/专家团 chip。
- `src/client/summon-store.ts`、`src/client/summon-chip.tsx` —— 市场写入、chip 展示的召唤绑定：store 只保留 Host 的答复，并串行化同一会话的写入，使连续快速召唤合并而不是互相覆盖（专家可累加，新专家团替换旧专家团）；chip 绘制专家卡片头像或专家团图标与姓名，hover/focus 显示的叉号把所选对象从会话中移除。写入被拒时 store 以 Host 给出的拒绝原因 reject，市场据此弹出 toast。
- `src/client/roster.ts` —— 生成的专家索引（slug、英文名、emoji、分类、中英简介），画廊筛选无需加载每个人设正文。

<a id="model-experience"></a>

## Model Experience

### 专家工具与提示词分节

#### What the model sees

本包注册 `sdkwork_list_experts`、`sdkwork_summon_expert`、`sdkwork_summon_experts`、`sdkwork_list_expert_teams`、`sdkwork_get_expert_team`、`sdkwork_summon_expert_team`，以及 AI 创建草稿工具 `sdkwork_propose_custom_expert`、`sdkwork_propose_expert_team`、`sdkwork_open_custom_expert_editor`、`sdkwork_open_expert_team_editor`。它还贡献 `## SDKWork expert mode` 提示词分节，说明专家名册概念、启用规则、召唤契约与两步创建流程。当用户从市场卡片召唤某位专家或某个专家团后，第二个分节 `sdkwork-experts:summon` 会点名该对象，并规定该会话中携带任务的消息都用 `sdkwork_summon_expert`（绑定多位专家时用 `sdkwork_summon_experts`）委派给专家，或用 `sdkwork_get_expert_team` 后接 `sdkwork_summon_expert_team` 委派给被绑定的专家团。同一段落还确定该会话的说话身份：问候、“你是谁”与其他非任务消息都以被召唤专家的第一人称回答，给出该专家名称与专业方向，不得回答为 DeepSeek Harness 编码智能体或 root agent `lead`，这些消息也不触发召唤。该身份规则同时以 `sdkwork:summoned-expert` 运行时上下文条目与 root agent 身份行并列出现，使「谁在说话」的两处说明落在同一份快照里。被召唤到该会话的专家不受已启用名册门禁限制，因此市场启用写入仍在途中或被拒时召唤依然可用。`sdkwork_list_experts` 只返回按分类分组的名册与简介，不返回人设正文；只有在真正召唤某位专家时才读取其正文（最长 20,000 字符）。

本包的三个召唤工具还接受按任务指定模型：`sdkwork_summon_expert` 接受 `provider`、`model` 与 `reasoning_effort`；`sdkwork_summon_experts` 可把它们作为整批默认值并支持逐项覆盖；`sdkwork_summon_expert_team` 接受团队默认值以及 `member_models` 列表。省略这些参数时子代理沿用当前会话模型，这也是提示词分节给出的默认。显式路线只在宿主授权时被接受：provider 必须支持 `agentOptions`，`provider`/`model` 必须成对提供，`reasoning_effort` 需同时提供两者，且该路线必须出现在宿主的子智能体模型选择策略中（策略未开启时只能等于父会话路线）。失败会说明具体原因，不会静默回退。宿主提供 `list_subagent_models` 时，提示词分节会要求模型先查询已授权路线；否则不输出该指引，避免要求没有该工具的宿主去调用它。

#### Token effect

`## SDKWork expert mode` 分节按语言确定、每个会话装配一次，因此保留该行的预设会在每一轮增加固定 token 块。`sdkwork-experts:summon` 在没有召唤绑定时贡献空文本（不占 token），有绑定时只增加一段点名该专家或专家团的短说明；`sdkwork:summoned-expert` 同样在没有绑定时不贡献运行时上下文文本，有绑定时只增加一句话。十个工具声明每轮都会带上各自的 JSON schema（含可选的模型字段）。一次召唤会启动子代理会话，其首个请求以限定作用域的提示词分节携带专家人设，因此人设成本落在子代理上下文，而不是父上下文。

#### KV Cache effect

提示词分节与工具 schema 在给定语言、已启用名册与召唤绑定下保持稳定，因此位于缓存前缀中。改变已启用列表或新增自定义专家的设置写入会改变分节文本与 `sdkwork_list_experts` 结果词汇，从该点起使前缀失效；召唤或移除专家/专家团只改写 `sdkwork-experts:summon` 段落，前缀从该分节起失效。召唤绑定变化还会一次性改写运行时上下文快照，追加一条取代旧值的上下文消息，而所有未召唤会话的快照保持不变。模型指引只在 `list_subagent_models` 对该代理可见时追加，因此宿主获得或失去该工具时分节只移动一次。除此之外，本包不会在会话中途改写 provider 请求。

## Known Limitations and Deferred Work

- **数据面归 `sdkwork-agents` 所有。** 名册、分类、专家团、精选场景与每位专家的展示统计都由 `sdkwork-specs` 初始化、由 `sdkwork-agents` 拥有（每位专家一条受管 agent 记录，另加专家团、人格、展示画像与场景集合表）。Host 半边经 `sdkworkExperts` Remote（`syncSdkworkCatalog`、`syncSdkworkPersonas`）接收市场页推送的目录覆盖：一旦推送，专家、专家团与人格就替换包内名册，包内资产只作离线回退；没有市场页的组合仍读取包内名册。`syncSdkworkCatalog` 的线协议只约束批量规模与"每行是对象"；一行是否满足 DSH 的专家团契约由覆盖层逐行判定——目录在上游编写、会按自己的节奏漂移，越界的那一行被跳过并计入"未接受"，而不是让同一次同步里的专家与人格一起失败。
- **市场 tab 的画廊已不在本包。** 专家 tab 的云端目录（精选场景、专家 / 专家团、分类 chip、综合 / 最热 / 最新排序与卡片网格）由 `ui-sdkwork-markets` 的 `ExpertsCatalogPage` 绘制，读同一份目录；本包保留 `@` 选择器、六个召唤工具、专家团引擎、设置 → 专家页与 `main` 面板。参考设计中的精选集合与使用统计现在由 `sdkwork-agents` 的目录数据提供，因此本包不再需要为它们编造数据。
- **上游运营方链接已中性化。** 设置页的「查看项目/反馈」按钮指向 SDKWork 站点而不是第三方仓库，因为本包是市场的 SDKWork 实现。
- **专家卡封面未生成。** 专家卡使用包内画像池，而不是为每位专家生成美术图。
- **按任务选模型由宿主门禁。** 召唤工具接受模型参数，但部署需在 设置 → 插件 → 子代理 中开启子智能体模型选择并勾选允许的路线；在此之前只接受父会话路线，提示词分节也不会输出路线查询指引。
