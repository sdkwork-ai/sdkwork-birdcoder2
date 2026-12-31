---
description: "浏览 SDKWork 数据库中的插件与技能目录、搜索本地化记录、经 Host 插件管理器安装已发布的插件制品，并管理本地已安装插件。Markets 的四个 tab 连接专家、技能、插件与连接器。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-markets

[English](README.md) | 中文

## 概述

从侧边栏打开 Markets，可以浏览 SDKWork Plugins 目录、经 Host 插件管理器安装目录记录给出的目标，或管理本地已安装的插件。一级 tab 按专家、技能、插件、连接器的顺序排列，页面默认落在专家；四个 tab 各自只有一个视图：专家目录、技能目录、插件目录、连接器面板。

## 目录

- [运行要求](#runtime-requirements)
- [浏览器 bundle](#browser-bundle)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="runtime-requirements"></a>
## 运行要求

keyed 页面使用生成的 SDKWork Plugins App SDK 与 Skills App SDK，并沿用当前网关、语言和共享 IAM token manager。只有 Host 持有应用凭据时才显示远程目录，否则会打开本应用的登录界面。插件目录返回插件制品描述，本包会把 Git 和云盘来源转换成标准插件管理规格，再启动 Host 安装弹窗。技能目录直接从 Skills API 读取市场记录、分类、云端安装记录与包制品。本插件还声明 `slots`、`locale`、`layout`、`sessions`、`workspaces`、`env`、`iam` 和 `theme`。插件创建提示与技能操作通过 sessions 和 workspaces 服务运行。fork 侧边栏注册表仍是可选服务，用于在本页面显示 SkillHub 和 MCP connector 面板时隐藏重复的行。

<a id="browser-bundle"></a>
## 浏览器 bundle

客户端插件只发射一个 `client.js` 闭包，样式为自包含的 CSS modules，字形为内联 SVG。专家目录使用生成的 Agents App SDK，连接器 tab 内嵌 SDKWork MCP 连接器插件自己的面板页，远程专家创建流程嵌入 SDKWork Agents 的创建界面，因此 bundle 会内联这些兄弟检出的源码（加入 workspace 的 `../sdkwork-*` 成员；见仓库的 `pnpm-workspace.yaml`），本地安装也需要这些检出位于本仓库旁边。技能云端目录直接使用生成的 Skills API 客户端，不嵌入 App Store 的技能页。

## 运行时不变量

不发布运行时不变量伴随检查；模式状态保存在布局 store 的声明动作集合中，入口/页面注册遵循 keyed 分发；store/模式一致性直接由本包的客户端行为规格测试覆盖。

## 理解实现

页面在 SDKWork Plugins 目录周围保留插件导航和本地管理视图。目录通过生成的 App SDK 读取插件与分类记录，显示本地化字段，并经现有 Host 安装器安装目录记录给出的目标。添加操作打开来源表单，创建操作仍将提示词派发到新会话。专家、技能与连接器都不再有「云端目录 / 市场」子标签：每个 tab 就是一个目录或一个面板。专家 tab 的「我的专家」页面使用 SDKWork Agents 创建流程处理远程专家，并用引导提示处理本地和个人虚拟机专家。专家、技能和连接器等 SDKWork 云端视图在缺少应用凭据时显示本应用的登录界面。

输入框的「专家」条目（`ui-sdkwork-capabilities`）通过 `expertsEntry.ts` 构建的可选 `ctx.marketsExperts` 服务触达这些流程。`createExpert` 把本地化的本地专家引导提示词派发到新会话；`openMarket` 与 `openMine` 打开市场面板并发布一个落点请求，由页面确认后应用：专家 tab 上的云端目录，或独占整列的「我的专家」页面。落点是发布值而不是事件，因此在市场栏关闭时做出的选择，也会在它打开时落地。

技能云端目录由 BirdCoder 自己实现，直接读取 Skills API。它展示精选栏、推荐卡片、API 分类、使用量排序、最新排序、收藏页与详情对话框。搜索框、收藏入口、已安装数量与添加入口位于页头：收藏入口与已安装数量都会打开独占整列的独立页面，目录把这两个入口 chip 显示的计数发布出去，并在五列推荐网格之上绘制一行五张的精选卡片；策展合集把成员展开成卡片，每张带合集徽标。搜索时只显示结果网格：精选栏是浏览辅助，在查询生效期间让位。搜索和分类由服务端过滤，客户端在加载完所有结果页后排序。已安装数量是进入已安装技能页的入口，收藏入口是进入收藏页的入口：打开任一页面期间分类行及其工具让位，该页的返回控件恢复它们，并保留目录原有的查询与分类状态。

每张卡片都写明安装状态：已安装的记录显示「已安装」（或「已停用」）胶囊，添加动作换成卸载动作；第一次点击把卡片置为确认态，第二次才真正卸载，短暂计时后自动解除。镜像的 SkillHub 记录通过 Host 安装器安装——真实下载文件、校验 checksum、写入 `$DSH_HOME/skills` 并注册为运行时技能——卸载时删除目录与台账行。SDKWork Skills 记录通过 Host 安装器把一份已发布制品安装到本机：上传的 ZIP、Drive 文件、Drive 目录或 Git 仓库路径；ZIP 来源优先于 Git，校验或下载失败时会继续尝试下一份已发布制品。本机安装成功后才创建所选制品的安装记录，本地台账行记录其目录身份；卸载同时删除本地目录与云端安装记录。只有云端记录、没有本地文件的旧记录会重新提供本地安装动作。启用/停用留在详情对话框。添加成功、本地导入成功（连同「已立即生效」提示）与一般添加失败使用应用级 Toast，离开技能 tab 后仍能看到反馈；制品版本缺失与目录加载失败保留在页面内。

插件 tab 承载 SDKWork Plugins 目录。生成的 App SDK 从 SDKWork Plugins 后端数据库读取分类与插件记录。精选卡片和热门列表使用记录中的本地化标题、描述、图标、使用量、制品来源与安装目标。安装把记录的目标交给本包的 Host 适配器：解析云盘下载 URL、验证压缩包校验和，并打开现有插件管理器安装弹窗。同一个适配器把 Host bundle 列表关联回卡片，已安装的记录会显示已安装版本、在目录有更新的注册表版本时提供更新，并可卸载。Host 确认安装、更新或卸载后，适配器把这次变更连同当时使用的目录快照写入后端，使每台设备保留一条持久的安装记录；Host 失败或取消时不写入，写库被拒绝时与 Host 结果分开报告。管理打开独占整列的插件管理页：共享分类头让位，页面自己的头部带返回控件、标题与计数、搜索、官方/已安装视图切换、安装与刷新操作及添加菜单；返回控件回到 SDKWork 插件目录。目录保留搜索、分类筛选和操作行为，本包把它的工具栏放入主分类行，并应用紧凑的页面密度。Host 未开放插件管理、另一个安装正在运行，或记录没有发布安装目标时，目录操作会禁用并说明原因。本包仍替换上游插件页，声明原有七个插件配置 slot，并提供 `pluginNavigation` 服务。SkillHub、专家市场与 MCP 连接器继续内嵌各自的独立面板，并隐藏重复的侧边栏入口。

## Model Experience

无，因为插件不添加提示词内容、工具或会话事件；插件创建与技能操作只把用户撰写的文本作为一次普通的排队文本轮提交。

#### KV Cache effect

无；两条流程除了提交的提示词文本外不产生提供方可缓存的额外内容。

## Known Limitations and Deferred Work

- **空面板** —— 专家视图在 SDKWork 目录有内容前保留 App Store 自己的空状态或建设提示。技能云端目录有明确的加载、失败、重试与筛选无结果状态。连接器 tab 不再内嵌 App Store 的 MCP 页：它的整页就是 MCP 连接器插件自己的面板，货架数据由 `sdkwork-mcp` 应用提供。
- **空的专家花名册** —— 在专家目录 store 落地并供给数据前，「我的专家」页面在空花名册上渲染计数角标与按来源的空状态文案；刚创建的专家出现在 Agents 编辑器里，但尚未进入本花名册。
- **对话执行的创建入口** —— 创建插件与添加市场通过合成提示词执行，因为它们要写文件；失败在会话内呈现，而非页面内。从来源安装插件是直接操作：它运行插件管理器的安装流水线，并在安装弹窗中报告进度。远程专家创建流程是例外：它完全在页面内经嵌入的 Agents 创建界面运行。
- **压缩包与云盘安装属于 Host** —— 页面只传递标准规格，从不下包；下载、解包、限额与 `.plugin-manager/sources` 缓存归 profile 的插件管理器所有。
- **远程专家由网关决定** —— 创建流程的第一步要经 Agents app API 持久化智能体，所以环境服务携带网关之前远程行为禁用；未登录用户在传输闸口遇到登录浮层。
- **插件页交互** —— SDKWork Marketplace 自己管理目录搜索与分类筛选。本包把目录工具栏放入主分类行，并应用紧凑的页面密度。管理打开独占整列的已安装插件页，该页自带返回控件、标题、搜索与官方/已安装切换；添加打开来源安装器。Host 报告成功后，安装、更新与卸载才按设备同步到后端；数据库保存当时的完整目录快照，因此目录记录日后消失时，仍能用已存快照把该插件记为已更新或已移除。技能添加菜单始终提供市场安装入口，因为市场就是本页自己的目录。
- **SDKWork 目录鉴权** —— Marketplace 需要应用 Access-Token 才能调用 SDKWork Plugins App API。Host 在 IAM 会话或静态环境 token 可用前显示共享登录界面。
- **技能市场就是本页自己** —— 技能 tab 不再内嵌第三方面板：目录、带计数的分类导轨、排序、收藏、详情抽屉（版本历史与安全报告）以及全部安装流程都由 `SkillsCatalogPage` 绘制，本地安装、技能包导入、收藏架、分类计数、上游代理与运行时注册由 `@deepseek-ai/dsh-sdkwork-skillhub` 的 `/sdkwork-skillhub/api/*` 路由承担，二者是先后关系，不再共享任何 panel key。第三方 `@montersy123/dsh-skill-market` 子模块已从本仓库移除。安装后的技能落在 `$DSH_HOME/skills/<namespace>--<slug>`，以 `skillhub` provider 注册到运行时技能注册表；设置 → 技能页按该 provider 归组并管理其启用状态。
- **已安装页面管理本地集合** —— 表头的已安装数量是陈述，也是进入已安装技能页的入口，而不是筛选：把目录收窄只会藏起用户要安装的记录。该页列出 Host 台账里的每一项安装，带每行的启用开关、批量启用/停用/卸载工具、自己的搜索，以及市场添加菜单所开的同一个本地导入流程。用户自定义分组排在来自市场分组之上。悬停或聚焦一行会显示操作菜单：去对话把技能草稿带入新会话，编辑向新会话发送指明已安装目录的编辑请求，置顶/取消置顶把该行移到所在分组最前并持久化到浏览器存储，打开文件夹把该目录交给 Host 桌面打开，分享复制技能的稳定标识，卸载移除该行。技能 tab 发布这个计数，因此表头与该页永远不会互相矛盾。
- **收藏是独占整列的独立页面** —— 表头的收藏入口打开独立页面，而不是在目录中原地筛选。该页带返回图标、计数标题、自己的搜索与已收藏的技能卡片；返回后恢复技能页头以及目录的查询与分类状态。
- **MCP 连接器是自带的一方插件** —— 连接器目录、OAuth/API Key 与 `mcpServers` 授权、受管的 `@deepseek-ai/dsh-mcp-client` 条目、作用域、治理规则、工具工作台与诊断都属于 `@sdkwork/dsh-mcp-connector`：它是本仓库的一方插件（`plugins/sdkwork-mcp-connector`，提交 `lib/` 与 `ui/` 产物），由 web-app bundle patch 挂载。连接器货架自己不再随包发布，也不再从公共 CDN registry 拉取：插件 Host 半边用 `sdkwork-mcp` 应用的生成 App SDK（`@sdkwork/mcp-app-sdk`）从该应用的数据库读取目录，凭据取自 `ui-sdkwork-env` 的部署环境设置。本页面只把该插件 Host 半边提供的面板页整页内嵌（连接器 tab 就是这一页，没有额外的「云端目录」子标签），把插件自己的侧边栏行声明为已内嵌，并回答页面的两个宿主问题（工作空间作用域与示例 Prompt 会话）；它不重写连接器的任何部分。面板自己的工具栏——已安装 / 工具两个视图（带计数）、搜索框与刷新——由本页的表头行承载，通过帧协议下发给面板并把面板上报的视图与计数显示成 chip。表头的「添加连接器」下拉由 `@deepseek-ai/dsh-client-ui-connectors` 贡献到本页的 `connectors.add` 座位：悬停或点击后显示「添加 MCP 服务器」与「导入 MCP 服务器」，分别打开该包上游的添加服务器与导入弹窗，并在官方连接器分类和已安装连接器页表头中保持可见。点击「已安装」会打开独立的全栏已安装连接器页，顶部为返回图标与计数标题（与技能的已安装页一致）；返回即回到连接器市场，因此市场不再单独占一个 chip。导轨的第二项（紧跟「全部」）是本页自己的**官方连接器**分类：选中它时用 `@deepseek-ai/dsh-client-ui-connectors` 画进 `connectors.builtin` 的官方连接器列表替换内嵌页，让市场的搜索、视图 chip 与刷新让位，同时保留顶部的添加下拉；其余 chip 都是面板上报的分类，选中后以 `mcp-connector:host-category` 发回面板，面板在该模式下隐藏自己的表头，整个 tab 因此只有一行 chrome 加一条导轨。连接器不再注册自己的页面——没有 `main` 面板、没有侧边栏行——所以本页通过询问 Host 路由（`ping`）得知面板是否挂载，而不是观察注册。两个包共享这些字符串——`mcp-connector` 面板 key、`/mcp-connector/ui/` 页面路径、`ping` 探针方法，以及帧消息名——bundle 验收用例（`packages/bundle/web-app/tests/built-in-mcp-connector.spec.ts`）针对已发布产物把它们全部钉住，并钉住「目录来自 sdkwork-mcp SDK、没有随包目录」。连接器更新随本仓库发布。
- **专家 tab 就是一个云端目录** —— SDKWork Agents 的专家目录是这个 tab 唯一的视图：精选场景货架、专家 / 专家团切换、综合 / 最热 / 最新排序胶囊、分类 chip 导轨与卡片网格，全部来自 Agents App API（`GET /app/v3/api/ai/expert_divisions`、`/experts`、`/expert_teams`、`/expert_collections`）。每张精选场景卡片默认预览前三个专家：点击单个专家快捷项直接打开该专家详情，点击卡片则打开列出场景全部专家的弹窗，列表中的专家同样可打开详情，并可直接召唤。当目录列表接口在两条语言字段中返回相同英文时，专家卡片、详情弹窗和分类 chip 会回退到内置的双语分类与专家翻译，避免中文界面显示英文；接口返回了真正不同的双语字段时仍优先使用接口值。一个专家就是一受管 agent，专家团是多个专家，因此两类共用一个页面和一条筛选导轨。该 tab 不再拆成「云端目录」与「专家市场」两个子标签：`ExpertsCatalogPage` 自己绘制两类内容，内置专家包（`@deepseek-ai/dsh-client-ui-sdkwork-experts`）保留目录无法承担的职责——`@` 选择器、六个召唤工具、专家团引擎与它的设置页。本页面因此把该包的侧边栏行声明为已内嵌，专家 tab 成为专家的导航入口；面板 key（`sdkwork-experts`）仍是两个包唯一共享的字符串，`packages/bundle/web-app/tests/built-in-expert-market.spec.ts` 把它与两行组合一起钉住。卡片动作经该包的 `sdkworkExperts` Remote 执行：**召唤**（专家卡片的主操作与专家团卡片的操作）会启用专家或专家团、打开会话、聚焦输入框，并把所选对象绑定到该会话：该包把这条绑定显示为 composer 工具行内、权限控件右侧的 chip，并把该会话中携带任务的消息委派给该专家或专家团，于是用户就在自己一贯输入任务的地方输入任务。专家详情弹窗仍保留「立即体验」作为旧的引用交接方式。本页面同时保留目录数据面的触发：把名册、专家团与两种语言的人格推入该 Remote 覆盖层，使该包的工具与选择器与 tab 展示同一份目录。
- **卡片召唤依赖专家包在载** —— 市场只请求该包把所选对象绑定到会话；chip、绑定的生命周期与负责委派的提示词段落都归该包所有。缺少绑定服务、启用被拒、打开会话失败或绑定被拒时，市场都会弹出带原因的 toast；卡片不再静默退回发送一条引用消息，也不会宣称一条无人拥有的绑定。
- **上游页面是回退而非并存** —— fork 组合在本行运行期间隐藏 `ui-plugin-manager`，本行关闭后自动恢复，因此插件表面永远不会渲染两次；手工同时启用两行按设计是加载失败，而不是出现两个插件页。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

提示词派发负责插件创建与技能引导操作。它调用 `ctx.layout.setMode('code')`，通过 workspaces runtime 启动会话，等待新会话成为当前会话，再将合成提示词作为排队文本轮发送。

插件来源表单和 SDKWork Marketplace 共用 `@deepseek-ai/dsh-plugin-manager/source` 校验。生成的 Plugins App SDK 提供目录记录；Host 适配器把 Git 或 Drive 制品描述转换成安装规格，通过同一个 store 和安装弹窗执行。Drive 文件记录携带 SHA-256 校验和，由压缩包安装器验证。

远程专家创建流程运行在 `expertsHost.tsx`——每个 SDKWork 界面包各自持有的会话/端口适配模板：它把 Agents、Memory、Voice、Skills、Knowledgebase、Drive 六个生成客户端绑定到活动网关与 IAM 会话（未登录时请求在登录闸口等待），随环境变化重建，并向创建入口上报网关就绪状态。能力包的创建界面（基础信息对话框与编辑器）按需代码分割加载；知识选择适配器在该界面加载时绑定，因为它的状态住在能力包自己的模块注册表里。

连接器 tab 的框架协议属于 SDKWork MCP 连接器插件而非本包：页面向其父框架索取工作空间作用域（`mcp-connector:workspace-context-request`，加载时与每次请求时都会回答），并要求它把示例 Prompt 打开成一个会话（`mcp-connector:start-session`，以 `mcp-connector:start-session-result` 应答）。`mcpConnectorPanel.ts` 持有这些消息名与面板 key，`connectorBridge.ts` 把本应用的工作区/会话快照映射成作用域——当前会话所在的 Workspace，否则最近使用的那一个，否则唯一列出的那一个——并把交接委托给 `uiWorkspace.startSession(workspaceId, { prompt, whenDraftExists: 'replace' })`，按每次交接解析，因此更晚激活的行仍然有效；这里不创建任何会话。`McpConnectorSurface.tsx` 只接受来自自己这个 iframe、且来源为本应用同源的这两类请求。连接器不注册 `main` 面板，所以注册台账里没有任何东西能宣告它：`mcpConnectorPanel.ts` 向 Host 路由询问——`POST /mcp-connector/api`，`{ method: 'ping' }`，传输层拒绝时（如启动时 Host 生成尚未就绪）以有限延迟重试——只有得到应答后才发布面板；因此被停用的行会保留「暂不可用」提示，而浏览器半区加载失败也不会连带拿走一个本来可用的页面。

被内嵌页面是一份独立文档，因此既不继承本页的样式表也不继承它的配色方案。面板自己的样式表是「先读宿主令牌」的：每一处表面、文字、强调色、圆角与海拔都读 `--dsw-*` 别名并带独立回退（扁平、无边框、无阴影），而 `connectorTheme.ts` 在每次加载与每次主题切换时把这些别名的**宿主计算值**连同解析后的 `color-scheme` 注入面板文档（`--accent` 取 `state-business-primary`，主按钮填充取 `button-primary-fill` + `label-primary-foreground`，主色调取 `state-business-tertiary`），因此应用换主题、换 OEM 品牌或改令牌时面板同步变化，面板不需要第二份配色。`--accent`、`--accent-hover`、`--accent-light` 三个变量名是与已发布产物之间的软契约，与面板 key、框架协议一起由 bundle 验收用例钉住。

主题随应用解析后的模式走，而不是操作系统：注入的 `:root` 声明 `color-scheme`，ifram 元素本身也带同一个 `color-scheme`，深色应用里不会先闪一帧白。

</details>
