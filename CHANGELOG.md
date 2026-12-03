# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。「上游变更」按该 tag 内的实际提交归纳并注明来源（上游发布该版 Release notes 时以其正文为准并核对仓库落点）；「BirdCoder 本次更新」记录 fork 在该版本上的自有变更（SDKWork 组件、品牌、打包与部署等），不受上游发布节奏影响。

## 0.2.3-alpha.3（fork 同步 2026-11-28）

本版本把 `deepseek-ai/deepseek-harness` `master` 的 **0.2.3-alpha.3 发布工作线**完整合入 fork。上游从上一合并基底 `dsh-v0.2.3-alpha.2`（`4b399c39a6`）推进到 `841f76d3c5`（`Merge pull request #9462 ... worktree-release-dsh-0.2.3-alpha.3`），相对基底新增 **1150 个提交（其中 934 个非 merge 功能/修复提交）、6033 个文件变更**（+249458 / −32204）。合并保留真实双亲 merge commit（`dbc0e79e07`，双亲 `e137551bfb` + `841f76d3c5`），上游 1150 个提交记录、commit message 与代码注释逐字随合并进入仓库（`git rev-list HEAD..upstream/master = 0`）。合入后另有一次 `fix(merge)` 修复三方并集在 6 个 JSON 清单里的分隔符与重复键问题（`854f8c4952`）。

### 上游变更（deepseek-harness 0.2.3-alpha.3）

以下按该工作线内的实际提交归纳，并逐项核对仓库落点；上游尚未为 tip 打独立 release tag（当前 `git describe` 为 `dsh-v0.2.3-alpha.2-1150-g841f76d3c5`），故按提交正文归纳而非 Release notes 正文。

#### 会话、Sidechat 与 SQLite 存储

* **Sidechat / 会话来源分类**：side conversation 记录 `parentSession` 来源，消费者按 origin 分类（`feat(session): record a side conversation's source as parentSession`）；侧边会话在 UI 中隐藏并按来源区分（`feat(sidechat): record side origin and hide side conversations`）；`/side` 在最近完成的 Turn 处分叉，与普通 fork 一致（`feat(sidechat): fork /side at the latest completed Turn`）。
* **SQLite 会话事件改为行式存储**（`feat(session)!: store SQLite events as rows with derived tables`，破坏性变更）：配套提供派生表；`feat(session): archive idle SQLite Sessions and add on-demand store compaction` 增加空闲会话归档与按需压缩。
* **收件箱认领恢复**（`feat(agent-loop): recover inbox claims before step start`）：步骤开始前恢复未完成的 inbox 认领，避免并发丢任务。
* **待办提醒**：提醒智能体核对过期任务列表（`feat(todo): remind agents to reconcile stale task lists`）。

#### 客户端插件加载与 /client 子路径

* **动态插件加载**：三个 Client 包改为立即动态插件加载（`feat(client): load three Client packages as immediately dynamic plugins`），构建期 `<request>/client` 交由模块表处理（`feat(client): leave <request>/client to the module table at build time`），并发布动态 bundle 的依赖样式资源（`feat(client): publish dependency stylesheet assets from dynamic bundles`）、加载包内 chunk 依赖（`feat(client): load package-local chunk dependencies`）。
* **`/client` 子路径导出**：三个 Client 包暴露 `/client` 子路径（`feat(client): expose the /client subpath of three Client packages`）；脚本侧在包根复用 `./client` 类型时强制要求 `/client`（`feat(scripts): require /client where the package root reuses ./client types`）。
* **SlotMap 合并**：脚本在两种 `ui-slots` 模块名下都能读取 SlotMap 合并结果（`feat(scripts): read SlotMap merges under both ui-slots module names`）。

#### 审阅（Forge）与工作树

* 审阅页支持从活动行打开单个提交的变更、默认以会话自身 HEAD 对比其它分支、按分支/worktree 展示其它分支并保留本地改动行（`feat(forge)` 系列）；本地改动视图支持 stage/unstage/restore 文件（`#9166`）并显示相关会话的 checkout。
* 子智能体默认模型可在 Plugins 页选择（`feat(subagent): choose a default Subagent model on the Plugins page`）。

#### MCP、连接器与多模态

* Connectors 标签把自定义 MCP server 行按连接器行样式绘制，并在动作插槽提供「Add MCP server」（`feat(client-ui-connectors)` 两条）；`mcp-manager` 把受管 server 声明为 servers 字典旁的独立行。
* **帧转发预览**：新增 frame forwarding 共享纹理接口与传输（`feat(desktop): add shared texture interface and transport`）、视频帧转发（`feat(frame-forwarding): video-frame forwarding support`，`#8440`）、实验性 Office 预览 bundle（`#8441`）。
* **CUA**：PTC 模式推荐联动 Settings Agent 预设，Windows 权限面板告警与引导重做，应用同意按权限属性匹配；沙箱接受更弱的 `sandbox_permissions` 请求作为 no-op。

#### 桌面与发布

* 桌面设置迁移到 v1、未解锁频道锁定 stable 并发送 feed 头；桌面发布器把目标频道与打包频道解耦（`feat(desktop-publisher)`）。
* CLI 源码启动内存耗尽时留下 heap 诊断（`feat(cli): leave heap diagnostics`）；DeepSeek 推理请求头标记子代理与直接父会话（`feat(llm)`，`#9298`）。
* `/client` 类型面与 vendor、脚本检查工具随上述结构同步（`feat(scripts)` 系列）。

### BirdCoder 本次更新（fork 自有）

本版本 fork 侧在合并前提交了一整批 SDKWork 一方能力（`e137551bfb` 及其前序 6 个提交），并在合并中按 fork-first 全部保留：

* **MCP Connector 一方化**（`feat(sdkwork): migrate MCP connector ...`）：`plugins/dsh-mcp-connector` 迁移为 `plugins/sdkwork-mcp-connector`，接入 SDKWork 云连接器目录（`sdkwork-catalog` / `fetchSdkworkCatalogEntries`），host 注入服务、面板页与消息协议一并随包发布；上游侧的 MCP 增强（受管 server 独立行、Connectors 动作插槽）在合并后并存。
* **一方 SkillHub 安装能力**：新增 `packages/host/sdkwork-skillhub`（安装器、路由、共享契约、双语 README 与测试），把云端技能安装收进 fork 自有 host 包。
* **专家与技能目录页**：`ui-sdkwork-markets` 新增 `ExpertsCatalogPage`、`SkillsCatalogPage`、`expertUsage`、`skillsInstaller`，专家市场改为一方目录；`MarketsPage` 的搜索改由页头统一持有（header-owned search），插件面板、连接器主题与安装 toast 对齐；旧的 `ExpertMarketSurface` / `expertMarketPanel` 探针随之退役。
* **桌面多开发实例**：`feat(desktop): add per-lane development instances ...` 为各开发通道提供独立实例，并打磨市场页与移动端连接体验。
* **类型与门禁维护**：`tsconfig.base.json` / `tsconfig.host.json` / `tsconfig.client.ts` 与 workspace、lockfile 随新包同步；`client-runtime` 包清单与装配名册测试对齐。
* **助理插件移除、OpenMausBot 入场**：按产品要求把助理（助理 / Assistant）的第三方 persona-bot 插件 `sdkwork-deepseekbot` 整体移除——子模块、它在 cordis 组合里的三行、它的 workspace 依赖与成员、其产物构建及 `postinstall`／`build:artifacts` 门、维护命令、验收测试，以及测试运行时为它桥接的两条 boot 期远程默认响应一并删除；发布侧把 `release:pack:assistant` 收敛为 `release:pack:fork-plugins`（只打包 registry 不服务版本的 `dsh-ui-usage-billing`、`sdkwork-mcp-connector`）。新的 `plugins/sdkwork-OpenMausBot` 是 `milind-soni/OpenMausBot` 的逐字 fork——独立 Electron 桌面应用、DSH 的 ACP 消费方而非插件，因此只固定 gitlink、不挂载任何行，并因自带 `pnpm-workspace.yaml` 与 `packageManager` 固定版本而从本工作区显式排除（`!plugins/sdkwork-OpenMausBot`），Desktop 打包器同样跳过。原 `packages/client/ui-sdkwork-assistant` 更名为 `ui-sdkwork-bot`（目录、npm 包名、cordis 行 id、包内文件与符号、locale 命名空间、host 侧 mode id `assistant` → `bot` 与「助理」→「Bot」）后不再只是导航：它自己注册 `bot` 主面板，以 iframe 内嵌 OpenMausBot 的 Web 宿主界面（端口 8799/18799/28799 依次探测），模式栏与侧栏布局保持不变、仅内容区切换；已存模式栏布局里的旧 `assistant` id 失效并回退默认顺序。决策与回归条件见 [Agent Note](.agents/notes/implemented/simplification/2026-12-02-openmausbot-replaces-the-persona-bot-plugin.md)。

### 合并保真与注意事项

* 保真审计（`upstream-merge-fidelity-audit.mjs`，探针树 `b373047dcb`：双亲 `e137551bfb` + `841f76d3c5`）：上游单边改动文件 5444 个，`DROPPED = 0`、`STILL-UPSTREAM = 0`；上游文件缺失 27 项经逐条回查 `e137551bfb` 确认同为 fork 既有有意偏离（CI 四件套、whale 图标与 SVG、PWA 图标集、`render-app-icons.ts`、`app-icons.spec.ts`、`website/public/{favicon.svg,wordmark.svg}`、`scripts/release/publish.*`、postmortem 0003、`apps/desktop/.env.*.example`、`apps/desktop/cli/dsh*`）；冲突标记 0、unmerged 0；上游删除的 16 个 `installed-update` 脚本按 fork 发布流保留。
* **回归验证（第二轮，打包前全量对齐）**：
  * **并集重复清零**：AST 扫描全仓 10,558 个 `.ts/.tsx`，捕获并修正 5 类重复——跨 `import` 声明的重复绑定 4 个文件（`ui-model-selection/src/client/index.ts` 的 `TranslateNS`/`IconDataOutlineRegular`/`ModelDirectoryState`，`ui-renderer`、`ui-settings-account`、`ui-sidebar` 三个 spec 的 vitest/testing-library/ui-slots 绑定）、`ui-conversation/src/client/index.ts` 导出清单里重复的三个 header Props、`apps/desktop/scripts/electron-builder-config.mjs` 里重复的 `dshDesktopUpdateChannel` 键（保留上游 `resolveDesktopUpdateChannel` 语义）、`apps/desktop/electron-builder.config.d.mts` 重复的 `artifactName` 成员、`ui-model-selection/tests/browser-plugin.client.spec.ts` 里被并集留下又覆盖的三组桩键（`setProjected`/`address`/`setGroups`，`addressed` 已是 `Map` 而旧桩用 `Set.add`，属真实运行期缺陷）。剩余 18 处为重载签名与 class/namespace 声明合并，合法。
  * **生成物门禁全绿**：19 个 `verify-*`（tsconfig paths、cli help、cordis 三套目录、workflow guest、tool catalog、plugin packages、dependency catalog、doc graphs、persistence catalog、session format、third-party notices、official bundle、provider data、skill package、config catalog、client catalog、module graph）由红转绿；`docs/config-catalog*` 重生成时补回此前缺失的 fork 包章节（`ui-sdkwork-experts`、`ui-sdkwork-message-center`），并消掉 `llm-pi-ai` 的重复 `source` 行。
  * **fork 偏离写进门禁**：`gen-doc-graphs.ts` 服务角色表删掉 fork 已移除的 `ctx.sessions`、补上 `apiProxy` 与 7 个 SDKWork 服务（oem、app-build、git、scaffold-install 及其 controller）；`gen-cordis-inspect-catalog.ts` 的客户端服务白名单改为 fork 实例真实暴露的方法（`sessions`：`refresh`/`refreshSubagents`/`search`/`fork`/`scope`/`binding`；`slots` 去掉以属性形式存在的 `registerFactory`；`workspaces` 无 `unarchiveSession`），并由此重生成 `api-catalog.ts`；`gen-third-party-notices.ts` 把已移除的一方插件包记为一方包、把 `@resvg/resvg-js`（MPL-2.0，未修改分发）登记为已复核的 fork 运行时依赖——`THIRD_PARTY_NOTICES.md` 因此补入 171 条此前缺失的浏览器运行时依赖（radix-ui、monaco、olm、noble 等）。
  * **磁盘与清单**：删除上游改名后遗留的三个孤儿构建目录（`packages/core/tool-executor-native`、`packages/core/tool-executor-ptc`、`packages/document/tool-office`，只剩 `lib/`，会成为 `verify-tool-catalog` 的假缺失）；`tsconfig.base.json` 补 `@deepseek-ai/dsh-client-ui-sdkwork-mobile-connect` 与其 `/client` 的手写别名；`pnpm-lock.yaml` 的 `ui-workspace` importer 与清单对齐（`react` 回到 `devDependencies`、按 override 记 `19.2.8`），`pnpm install --frozen-lockfile` 通过。
* BirdCoder 品牌在合并后复核：`Brand.tsx` 仍渲染 `BirdLogo` / `BirdWordmark`，官方名称槽未回退上游 `BrandWordmark`；`EmptyHero` 保留静态鸟标；`WelcomePage` 与 `SignInDialog` 仍渲染共享 `LoginPanel`；启动页 `createBootBrand()` 保持在位——图标、标语与登录面全部采用当前仓库版本。
* SDKWork 自有包、connector、skillhub、专家/技能市场、desktop carrier/app、fork tsconfig 引用与打包/CI 配置均取 fork 行为，上游新增功能在其旁并集；生成物与 lockfile 取 fork 侧内容。
* 三方并集在 6 个 JSON 清单（根 `package.json`、`apps/desktop-host/package.json`、`packages/bundle/web-app/package.json`、`packages/api/gateway/tsconfig.client.json`、`packages/test-support/client-runtime/package.json`、`.oxlintrc.json`）产生过缺分隔符与重复键，已由 `fix(merge)` 修复并通过 JSON 解析校验；后续编译/测试面的潜在问题按约定在合并完成后单独处理。
* 回归检查发现并集策略在 30 个源码文件里留下重复声明与语法破坏，已用真正的三方合并（`git merge-file --diff3`）逐块重建：保留 fork 定制（`FORK DIVERGENCE`、SDKWork、React 19 类型写法）的同时补回上游新增标识符（如 `sidebarAnimating`、`createDocumentPortal` 等）；全仓 14828 个源码文件复验 0 语法错误，品牌资产与登录面字节完整。

### 发布与打包修复

* **版本族对齐**：上游把 dsh 一方包推进到 `0.2.3-alpha.3`，fork 自有 92 个包仍停在 `alpha.2`，会让 `verifyReleaseVersions` 拒绝单一 tag 发布；已全部对齐到 `0.2.3-alpha.3`（505 个非 private 成员同版本，0 偏差）。
* **submodule 前移**：`plugins/dsh-im`（v5.10.0 → v5.11.0，8 提交）与 `plugins/dsh-better-sidebar`（→ v0.34.0-alpha.1，69 提交，含「适配 DSH 0.2.3-alpha.3 的 `/client` 入口」；发布前又前移到 v0.34.0-alpha.2，见下）更新到各自远端分支最新；其余三个已最新不动。
* **依赖规范**：本地保持 `pnpm-workspace.yaml` 的 `../sdkwork-*` 相对路径与 `workspace:*`，release 仍按 `sdkwork-sources.manifest.json` + `agent.workflow.json` 双 pin 的 git 仓库依赖 checkout（40 个 pin 双记录 0 偏差），遵循 sdkwork-specs。本地 sibling 比 pin 新造成的 `verify-sdkwork-dependencies` 提示不在打包 lane 路径上，未前移未验证的 pin。

### 发布前收口修复

打包前按「本地 Windows 打包 → tag 发布」顺序又做了三轮取证，修复项如下（每项均在当前 tag 内有效）：

* **上游断言回补**：新增的 `cosmetic-diff-audit` 发现 fork 历史（`cc2b8fcf6d`）在 **152 个文件**里抹掉了上游的 `as` / `!` / `=== true`——这类差异不删行、只删 token，行级审计看不见。全部按上游原样恢复（643 行）；其中 `=== true` 是真实语义变更（`state.visibleByIndex[i] === true` 被抹成直接赋值后缺项得 `undefined` 而非 `false`，`ui-chat` 的 Turn rail 投影因此少发变更通知）。
* **客户端测试运行时补齐 bundle 形态**：`packages/test-support/client-runtime` 此前无法为 bundle 形式的一方可卸载插件解析 `/client`，导致所有 `createClientTest({roster: webApp})` 的 spec 在 `start()` 前挂死。补依赖声明与 lockfile importer 行、让模块表同时接受裸名与 `<pkg>/client` 两种拼写、`require` 改为「种子优先 → 已注册 roster 行 → 按需惰性物化」，并为已移除的助理插件与专家插件补 boot 期 RPC 默认响应（`agencyAgents/getTeams` 保留，助理插件的两条随其移除而删除）。
* **市场登录门**：`ui-sdkwork-markets` 的技能目录与专家目录页签出统一登录门，未登录时渲染共享 `LoginPanel` 入口而不请求云端目录，登录态经 `marketsAuth` 会话传递；相应测试与读屏文案同步。
* **依赖清单完整性**：`sdkwork-id`（cargo-only 兄弟仓）补入 `scripts/sdkwork-sources.manifest.json` 的 `rustRepositories` 与 `agent.workflow.json` 的 `dependencies`，两份 pin 指向同一提交；`check-dependency-list-completeness`、`verify-sdkwork-dependencies` 均通过，release 的 Dependency layout 不再报未登记依赖。
* **会话部署登录面补齐**：`ui-sdkwork-deploy` 的会话部署流程在会话被拒时调用 `host.startSignIn?.()`，但 `DeployHost` 类上没有该方法，实际永远是 `undefined` ——被拒后不会弹出登录面。`DeployHost` 现委托 IAM 控制器实现 `startSignIn()`（宿主没有登录面时是空操作），`deploy-conversation` 的测试桩随之通过类型门禁。
* **Office 版本钉子测试收窄**：`apps/desktop/tests/office-kit-version.spec.ts` 用 `host[0].version` 读唯一一条 pin，`noUncheckedIndexedAccess` 下这是可选索引读（TS2532），会让客户端测试类型面整面红；改为先收窄到局部常量并显式判空。
* **侧栏插件再前移**：`plugins/dsh-better-sidebar` 从 `v0.34.0-alpha.1` 前移到 `v0.34.0-alpha.2`（`6e2d7f6d`，13 个提交：侧边对话接入官方引擎、Clues 的 Windows CI 修复），其新增的 `@deepseek-ai/dsh-util-file-drag` 在本仓 `pnpm-lock.yaml` 里落为 workspace 链接（`packages/util/file-drag`）。其余子模块（`dsh-im`、`dsh-skill-market`、`dsh-ui-usage-billing`、`sdkwork-deepseekbot`）已是最新。
* **兄弟仓 pin 前移**：39 个 `sdkwork-*` 兄弟仓的 pin 落后于各自已推送的 `origin/main`，而 `pnpm-lock.yaml` 记的是本地 checkout 解析出的 specifier——CI 克隆 pin 后 `pnpm install --frozen-lockfile` 直接报 `ERR_PNPM_OUTDATED_LOCKFILE`（`sdkwork-agents` 的 `@sdkwork/agents-pc-agent-authoring` 已在 pin 之后从包清单移除）。按同步流程把 43 个 pin 全部前移到已推送 HEAD，`scripts/sdkwork-sources.manifest.json` 与 `agent.workflow.json` 两份记录 0 偏差，release 克隆的代码自此与本地验证的代码一致。
* **MCP 连接器构建的闭包解析**：`scripts/build-sdkwork-mcp-connector.mjs` 只按 pnpm 链接解析 `@sdkwork/*` 闭包，runner 上链接形态不同时构建门禁直接失败（`the @sdkwork closure does not resolve from this checkout`，`build:official` 因此整条红）。现在先按模块解析（bundler 实际内联的那份），解析不到再退回 `pnpm-workspace.yaml` 的成员目录——本地缺链接也能构建出同样的字节；失败信息会点名未解析的包与已搜索目录。
* **专家包的依赖分类**：`ui-sdkwork-experts` 把宿主运行时导出当普通依赖导入，被 `verify-package-dependencies` 判为未分类（`@deepseek-ai/dsh-session#SessionId`、`@deepseek-ai/dsh-system-prompt#PERSONA_PREFIX_SECTION`）。会话 id 改用 duplicate-safe 的 `@deepseek-ai/dsh-brand` 的 `brandString`，人设段名改为本包常量（值同宿主 `PERSONA_PREFIX_SECTION`），并把非 Cordis 的重复 peer 声明收敛为 dev/依赖声明（仅 `@deepseek-ai/dsh-tools` 保持 peer+dev）。
* **App SDK 生成子路径内联源码**：`plugins/sdkwork-mcp-connector` 原先让 `@sdkwork/mcp-app-sdk/generated` 指向兄弟仓的 `generated/server-openapi/dist`，而该目录被兄弟仓 `.gitignore` 排除——干净检出（CI）没有这份产物，`build:official` 的 `sdkwork-catalog.js still imports @sdkwork/*` 门禁因此红。构建脚本现在探测 `<sdk>/generated/server-openapi/src/index.ts`（committed TS 源）并经 `DSH_SDKWORK_MCP_SDK_GENERATED_SOURCE` 交给 tsdown 别名，产物含真实代码而非外部 import。
* **插件输入集补齐 `@xmanrui/dsh-im`**：`plugins/dsh-im` 子模块已前移到 v5.11.0，而 npm 上仍只到 5.10.0；`packages/bundle/web-app` 的 `workspace:*` 在打包后写成 `5.11.0`，`release:verify-packed-install` 安装 tarball 时向 registry 请求该版本即报 `ETARGET`。按仓库既有的「registry 不服务该版本就打进输入集」模式（`@kenz1117/dsh-ui-usage-billing`、`@sdkwork/dsh-mcp-connector` 同处），把它并入 `pack-assistant-plugin` 的 `FORK_PLUGINS`，验证不再依赖一个尚未发布的 registry 版本。

### 同版本重建（2026-12-02，tag 前移到 `0d6a840ae3`）

本版仍在 `0.2.3-alpha.3` 这个版本号内重建：`birdcoder-v0.2.3-alpha.3` 原指向 `5e89cf370f`，本轮随 14 个新提交与两条打包前收口修复（`5c08276942` 依赖策略、`0d6a840ae3` 类型门禁）前移到 `0d6a840ae3`，六个桌面目标与两个容器镜像全部重打，Release 的 31 个资产按同版本整体替换；`11-30` 那批（专家召唤线 8 提交）仍包含在同版本内，见上一段。

* **Token 套餐团队目录**（5 个提交）：游客可先看到团队套餐卡片、席位步进与合计，账号作用域读取一律跳过，购买交给登录浮层；登录过程目录不再被卸载，所选的套餐与周期在登录后保留；团队标题与个人目录同轴居中，团队卡片行与个人栅格一样钉成三列，不再取决于哪张 Tailwind 表最后安装；恢复目录依赖的 Tailwind 主题层（`--spacing` / `--radius-*`），并用用例钉住入口形态。
* **侧栏浏览器**（3 个提交）：新增书签、集合、历史与模式偏好；新增 CDP 远端界面客户端与 carrier 抽象；加固游客绑定，补 carrier 缺失时的引导，生产 CloudRouter 指向平台源。
* **品牌域名族与 OEM 绑定**（3 个提交）：部署 profile 全面改用品牌域名族与 OEM 绑定（`VITE_SDKWORK_BRAND_NAME` / `OEM` / `PRIMARY_DOMAIN` / `VENDOR_NAME`），平台网关统一指向 `api.birdcoder.com`；各环境层指向平台管理中心并对被关联平台使用通用表述；侧栏补入口选中态，运行时 env 示例对齐 OEM 宿主。
* **新增应用面**：新增 `apps/sdkwork-birdcoder2-h5|pc|pad|mini-program|flutter-mobile` 与 `apps/sdkwork-birdcoder2-common`，各自带 `cloud` / `standalone` × 环境 profile。
* **中继模型目录**：扩展 relay 适配器与生成的模型目录，刷新账号凭据插件及其用例，对齐 bundle patch 元数据。
* **依赖策略修复**：新包 `ui-sidebar-browser` 引用了 `@deepseek-ai/dsh-client-ui-layout`、`@deepseek-ai/dsh-client-ui-sdkwork-app-modes`、`@deepseek-ai/dsh-host-webserver` 却未声明，被 `verify-package-dependencies` 判为违规；三条按「运行时导出 → devDependencies-only」规则补成 `workspace:*`，`pnpm-lock.yaml` 的 importer 块手工同步（不跑全仓 install，避免 catalog 与 peer 后缀噪音）。
* **类型门禁收口**（与上面的清单修复一起提交）：`windowTitle` 字典与 `mode-titles` 补齐新的 `browser` 模式（原来 `titleKeyForMode('browser')` 会取到 `undefined`），并给 `ui-sdkwork-common-app-header`、`ui-sdkwork-env`、`ui-sidebar-browser`、`birdcoder-account`、`llm-pi-ai` 五个测试面补齐新接口要求（`Harness.resetSettings`、`demo` profile 合并、`WebviewElement` 的 `reloadIgnoringCache`/`stop`/`findInPage`/`stopFindInPage`、探针消息的可变副本）；`tsc -b tsconfig.client.tests.json` 与 `pnpm run typecheck` 两面均为 0 错误。
* **submodule 与依赖规范**：四个子模块（`dsh-better-sidebar`、`dsh-skill-market`、`dsh-ui-usage-billing`、`sdkwork-deepseekbot`）均已在各自远端分支最新，无需前移；本地仍走 `pnpm-workspace.yaml` 的 `../sdkwork-*` 相对路径与 `workspace:*`，release 仍按 `sdkwork-sources.manifest.json` + `agent.workflow.json` 双 pin 的 git 仓库依赖 checkout。
* **本地验证**：Windows x64 本地打包通过（`PACKAGE_EXIT=0`，产物 `BirdCoder-0.2.3-alpha.3-win-x64.exe` 约 488 MB / `.zip` 约 486 MB），运行时冒烟含 CLI 离线插件装卸、打包 Office 技能加载与 DOCX/XLSX/PPTX 转换、`dsh web` 启动均通过；`pnpm install --frozen-lockfile`、`build:artifacts`（11 项构件门禁）、`verify-package-dependencies`、`verify:container` 均通过。

### 同版本重建（2026-12-03，tag 前移到本轮 `main` HEAD）

本轮仍在 `0.2.3-alpha.3` 内重建：`birdcoder-v0.2.3-alpha.3` 从 `0d6a840ae3` 前移到本轮提交，六个桌面目标与两个容器镜像全部重打，Release 的 31 个资产按同版本整体替换。上游合并内容与 11-28 那轮一致，本轮只含 fork 自有变更：

* **内嵌浏览器把组合键、右键菜单与历史交回外壳**（`feat(client): give the browser page the chords, menu and history a reader expects`）：焦点落在页面里时，外壳现在接收浏览器组合键（`guestShortcut`：Ctrl/Cmd+L/F/D/H/`+`/`-`/`0`、Alt+←/→、F5、F12、Cmd+Shift+I），并刻意把 Ctrl/Cmd+T/W/R 留给外壳的快捷键注册表（含用户改键），否则改过的绑定在页面里按不到；右键弹出原生页面菜单（后退/前进/重新加载、复制、全选、打印，开发版附检查元素）；主进程推送文档图标、读取并跳转页面自身历史（`browserFavicon` / `browserHistory` / `browserHistoryGo`）；侧栏 chrome 渲染地址栏图标、历史下拉与菜单入口，未就绪的 guest 只记下缩放与静音、等 `dom-ready` 再生效。
* **连接器市场用浏览器的 IAM 会话读目录**（`feat(sdkwork): let the connector market read the catalog with the browser's IAM session`）：framed 页面背后的 Host 进程读不到浏览器的 IAM 会话，而 `app-api` 的 `/app` 路由要求静态访问令牌加 `Authorization: Bearer`。市场页在挂载与登录态变化时经 `setCredentials` 把凭据送进 Host（只存内存，不写设置、日志或目录缓存）；凭据到达即重取一次目录，市场不必等用户手动刷新。
* **运行时补丁范围收窄**（`fix(desktop): stop claiming the usage-billing plugin carries the patched Markdown parsers`）：`mdast-util-gfm-autolink-literal` / `micromark-extension-gfm-autolink-literal` 已不再随 usage-billing 插件进入 runtime payload，补丁范围从 `shared` 收回 `workspace-only`，并删掉只为旧插件存在的 `2.0.1` override。
* **升级指南乱码修复**（`docs(upgrade-guide): restore the mangled copy in the single-owner guide`）：`v0.2.2-rc.1/desktop-profile-single-owner` 英文正文里被替换成 `r` 的字母（`Host` → `Hrst`、`Desktop` → `Desktrp`、`for` → `frr` 等）恢复为原文，配对记录用 `verify-translation-pairing --write` 重录。
* **Bot 工作区与默认模型**（`feat(desktop): keep each lane on its own Bot workspace, and hold DeepSeek Flash as the default`，随本轮同批进 `main`）：开发/预览通道各用自己的 Bot 工作区（`<userData>/openmausbot-data`），打包版继续共享应用的 `~/.openmausbot`，于是 release 与开发通道并排跑不再互相拒绝打开；Bot 页在表面起不来时转述外壳给出的原因，而不是一律猜「数据目录被占用」；中继实例带上本品牌默认模型（`config.model`）并让它领衔模型列表，没有保存过选择的 bot 从 DeepSeek Flash 起步，用户自己选过的模型不受影响。
* **依赖规范与子模块**：四个子模块（`dsh-better-sidebar`、`dsh-skill-market`、`dsh-ui-usage-billing`、`sdkwork-OpenMausBot`）fetch 后各自与远端分支对齐（0 落后，无需前移 gitlink）；本地仍走 `pnpm-workspace.yaml` 的 `../sdkwork-*` 相对路径与 `workspace:*`，release 仍按 `sdkwork-sources.manifest.json` + `agent.workflow.json` 双 pin 的 git 仓库依赖 checkout，符合 sdkwork-specs。

* **本地验证**：`pnpm run typecheck` 两面 0 错误（`build:lib:host` + `tsc -b tsconfig.client.tests.json`），浏览器 chrome 的 110 个客户端用例与连接器的 4 个 `node --test` 全绿；Windows x64 本地打包通过（`PACKAGE_EXIT=0`，`BirdCoder-0.2.3-alpha.3-win-x64.exe` 约 465 MB / `.zip` 约 464 MB），运行时冒烟含打包 Office 技能加载与 DOCX/XLSX/PPTX 转换、`dsh web` 启动。

本文件只保留当前版本一节；往期条目随各自版本的提交留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 就是本节内容。
