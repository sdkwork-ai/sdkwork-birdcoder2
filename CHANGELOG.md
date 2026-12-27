# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.4.0-rc.1（2026-12-27）

本版把上游 `deepseek-ai/deepseek-harness` 从 `0.4.0-alpha.1`（`e018ed8b99`）同步到 `0.4.0-rc.1`（`a27af8b272`，`dsh-v0.4.0-rc.1`，累计 281 个上游提交，完整保留上游提交历史、提交消息与注释），并在其上保留全部 SDKWork / BirdCoder 扩展能力：`ui-sdkwork-*` 客户端组件、`sdkwork-*` Host/Bundle 包、内置插件、IAM/OEM 品牌清单、BirdCoder 图标与标语、桌面端打包与发布车道均不受合并影响。全部 release 成员版本统一为 `0.4.0-rc.1`。

### 上游同步要点（`e018ed8b99` → `a27af8b272`，281 个提交）

* **会话全文搜索**：新增 `session-search` 契约与 `session-search-sqlite` FTS5 索引，支持标题、正文、思考与工具调用内容搜索；`session/searchStream` 流式分页取代一元 `session/search`，侧栏搜索结果支持悬停卡片、短语/整词/邻近词排序、同步重试暂停与高亮摘要；模型搜索工具统一走 `ctx.sessionSearch`。
* **辅助模型配置**：`@deepseek-ai/dsh-auxiliary-model` 可按任务为标题、翻译、时间线与自动审查选择模型与推理档位（沿用上游 0.4.0 系列配置与升级指南，与上游完全一致）。
* **会话删除与持久化**：新增会话删除注册表（`workspace/session-deleting`、`workspace/session-stop`、`workspace/session-deleted`），持久化新增 `persistenceId`、`capabilities`、`reserveDeletion` 与合并式 `session-persistence/flush` 通知；`session-persistence-jsonl` 读取头改用 `zstdDecompressSync`。
* **压缩（compaction）**：压缩线不再扣除输出上限，窗口剩一成或 32,768 token 时开始压缩；到达压缩线时不再修剪工具结果，直接生成摘要并完整保留工具调用；摘要请求在与最新路由请求同路由时沿用 `reasoningEffort`。
* **客户端命令与输入**：拆分 `client/commands` 服务定义与 `ui-commands` UI 提供方，抽出 `input-trigger` 引擎与菜单；支持候选刷新、自定义引用图标与 `/` 子菜单；侧栏支持后台标签页与侧栏外拖放；设置页支持插件打开指定分区；Team 模式记忆沿用至新会话。
* **Forge 与工作区**：`ForgeService` 拆分为 `status`、`actions`、`code`、`review`、`discussion`、`viewer` 六个领域子服务并统一 `ForgeError`；`workspace-files` 按显式 `hostId` 路由文件与目录操作；工作区支持多本地目录与默认环境。
* **CUA 与 PTC**：CUA 操作说明改为按需经 `cua` 技能渐进披露，支持程序扩展注册与 Windows 按显示器 DPI 的鼠标消息；PTC 运行时统一收敛到 `scoped-repl` 执行模式，系统提示词按工具分节列出 `tools.<name>` 签名。
* **Cordis 与编译器**：迁移 `std:timer`，同步上游 Fiber `signal` / `task()` 与任务卸载等待；TypeScript 7.1 成为默认编译器、TypeScript 6 作为 legacy 回退；强化 Client/Host 类型面隔离与 Cordis Context 声明门禁。
* **性能与样式作用域**：限制窗口宽度、滚动条、焦点环与间距规则的影响范围，新增 sibling selector 样式隔离门禁与按操作统计 restyle 的 benchmark；`ui-code-viewer` 懒加载 CodeMirror 语言包；新增 `typert` API map 声明与调用点导出、PR 预览发布 API map。
* **桌面与 CI**：Windows `app-cast` helper 构建/签名/打包、原生 ARM64 打包签名与更新、Linux 终端命令安装/修复/移除与跨平台 CI 校验；CI master 失败作业自动重试 2 次；打包 smoke 可移植性与凭据诊断改进；移除欢迎通知中写死的 `0.2` 版本号；vendored 家族发布 `0.4.0-rc.1`（cordis 4.3.0、cosmokit 1.11.0 等 19 个包）。
* **Agent、Session 与 IM**：`agents.create` 与 `AgentFactory.start` 取代 `AgentLoop.create`，`agent/request-finish` 取代 `agent/request-error`；Session fork API 统一分支会话创建、修复崩溃轮次，新增按工作区删除全部会话的 API；IM 渠道支持 Thread-as-Chat 与统一消息投递；侧栏文件预览改用 CodeMirror，粘贴/长文件滚动与文件内搜索更流畅；`pi-ai` 升级至 1.11.0。
* **破坏性变更与升级指南**：移除一元 `session/search` 端点、`AgentLoop.create`、`agentCarrier`、`parentAgentOptionsForDelegation`、`workflow`/`Ralph` 工具、`agent-tool-presentation` 与子智能体结构化输出协议；Cordis 关联服务键分隔符改为 `:` 且 `ctx.on()`/`ctx.once()` 仅接受 `EventOptions` 对象；`MessageSourceMap` 合并声明来源改为 `@deepseek-ai/dsh-llm/types`；新增 `v0.4.0-alpha.2` Upgrade Guides（std-timer、compaction-pressure-line、session-stop、ptc-scoped-repl）与配套迁移说明。

### 本轮 Fork 合并与保留

* **品牌与自有组件**：保留 BirdCoder 图标、标语、`BirdLogo`/`BirdWordmark`/`LoginPanel`、OEM 品牌清单与 `apps/web/public/favicon.png` 规范；欢迎通知同步上游「移除写死 0.2 版本号」的改动，同时保留全部 BirdCoder 品牌文案与 `data-composer-session-id` 输入聚焦锚点。
* **冲突解决**：69 个冲突文件逐项双向合并——按 anchor 的 fork 删除决策移除上游带回的 `ci-windows.yml`、`ci-python.yml`、`release-publish.yml`、`release-vendor-publish.yml`（fork 不发布 npm 包且沿用单一 `ci.yml`），并保留 fork 的 `SDKWORK_DEPLOY_APPLICATION_ID` 与 `DSH_SKIP_CUA_HELPER_BUILD`；`ui-workspace` 同时保留 fork 的 `rowMenus` 插件行菜单、可复用 Session 选择器、FlatList 与 `retainedBy` 逻辑以及上游的 `searchRetryMs`/`searchRetryMaxMs`、`useContextMenuOpener` 与搜索重试依赖；`ui-conversation` 保留 fork 的 `conversation/input-accepted` 事件、`sessionsOrUndefined` 容错与输入栏双锚点，并吸收上游 `CommandPopup` 类型；`tsdown.client.ts` 的 `INLINE_SAFE` 取上游 `util-text-secrets` 与 fork 额外入口并集；`tsconfig.base.json` 合并上游 `util-text-*` 路径映射与 fork 手写的 `sdkwork` 别名；`pnpm-lock.yaml` 与 Cordis 目录采用双向并集并保留 `sdkwork-capability/*` 事件。
* **本地功能完整保留**：保留并已推送本轮本地提交（`feat(collections): focus composer and route prompts through workspace session picker`、`feat(ui-sdkwork-collections): confirm prompt hand-off with Send and expand session picker`），`ui-sdkwork-collections` 的 Send 确认与会话选择器扩展全部 intact；`scripts/AGENTS.md` 保留 SDKWORK 租户身份标准；`packages/client/ui-input-trigger` 保留 React 19 依赖与悬停子菜单测试并吸收上游候选刷新测试。
* **版本族与 submodule**：全部 546 个 released manifest（含 6 个此前停留在 `0.3.0-alpha.1`/`0.1.0` 的 fork 自有应用与技能包）统一为 `0.4.0-rc.1`，`verify-version-sync` 全绿；`plugins/dsh-better-sidebar` gitlink 前移至远端 `main` 最新 `3ac8ed81`，其余 3 个 submodule 已与各自远端 `main` 一致。
* **同步后本地修复**：清理已废弃的 `dsh-market` 历史债务并补充防回归校验（保留 `ui-sdkwork-markets` 的目录来源兼容）；修复桌面端嵌入 Bot 首次启动时 `config.json.tmp` 因数据目录尚未创建而报 `ENOENT` 的问题，在 open handler、seed 与 provider 镜像三处确保目录存在并补齐首次运行单测；选择 .NET 10 SDK 构建 CUA Windows helper。
* **同步前本地功能补齐（`19ffdf7663`，已推送）**：`ui-sdkwork-iam` 补齐 Membership App SDK 类型、账户模式页与登出流程；`ui-sdkwork-experts` / `ui-sdkwork-markets` 补齐本地专家包、提示词模板、托管智能体、专家创作与插件市场客户端；`ui-sdkwork-profile`、`ui-sdkwork-settings-menu`、`client-ui-connectors` 补齐个人资料、设置菜单与连接器新增菜单；`sdkwork-mcp-connector` 按登录会话隔离目录缓存并在凭据切换/登出时清理旧作用域状态；`pnpm-lock.yaml` 同步 `@sdkwork/membership-app-sdk` workspace 入口。
* **同步核验**：上游 281 个提交的消息与注释保持原样进入合并历史；核对 upstream `dsh-v0.4.0-rc.1` release notes，核心能力（全文搜索、辅助模型配置、会话删除、压缩线、Forge 拆分、Agent/Session 与 IM 演进、CUA 技能渐进披露、PTC scoped-repl、Cordis/TS 7.1）均已合入；上游同步锚点推进到 `a27af8b272` / `dsh-v0.4.0-rc.1`（合并提交 `9d731e77cc`），7 处 fork 自有上游文件差异已登记 `modifiedByFork`，`sync-upstream.sh verify` 全 PASS；本轮只更新当前版本 changelog，不叠加历史版本条目。
