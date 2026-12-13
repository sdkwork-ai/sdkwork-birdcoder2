# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-rc.1（2026-12-13）

本版把 `deepseek-ai/deepseek-harness` 的 **0.3.0-rc.1 发布工作线**以真实 merge commit（非 squash，上游提交信息与注释原样保留）合入 fork，基底 `741a7ae1a5`（`dsh-v0.3.0-alpha.1`）→ 上游 tip `bb6cdc3826`（`dsh-v0.3.0-rc.1`），共 **21 提交 / 693 文件 / +3437 −3736**；根 `package.json` 随上游对齐到 `0.3.0-rc.1`，六个平台桌面产物、两套容器镜像与 Compose/K8s 部署包按 tag `birdcoder-v0.3.0-rc.1` 一并发布。

### 上游同步要点

* **移除 `@deepseek-ai/dsh-client-ui-rewind`（`3b13fbfb3b`，breaking）**：整包与 `apps/web/tests/rewind.e2e.ts` 随上游删除，升级指南落在 `docs/upgrade-guide/v0.3.0-alpha.1/client-ui-rewind-removed/`。`tsconfig*`、cordis 配置与源码中已无任何引用。
* **CUA 偏好拆分与操作动画开关（`d73cdb6d19`）**：`experimental/cua` 把偏好分出独立一层，面板新增「操作动画」开关并打磨设置文案；`api-catalog` 随服务面更新。
* **CUA 动画收敛（`56f9741c46`、`23bdbd78c1`）**：回合结束后窗口边框与虚拟指针淡出；移除窗口轮询、简化反馈行为（`cua-animations`、Windows `Win32.cs` / `WindowFeedback.cs`、macOS `WindowFeedback.swift`）。
* **桌面自动更新后终止 CUA helper（`75dacaaed4`）**：`cua-windows` 引入 Windows Job 对象（新增 `native/entry/SharedJob.cs`），辅助程序新增 `--host-pid`；更新换代后旧 helper 不再滞留占用安装目录。
* **app-cast 预览窗口按会话记忆关闭（`64d71e4d83` + `de88f43e78` / `0e1a18acf7` / `2e9570062f`）**：Host 侧在内存里记住被关闭的预览窗口（会话作用域），wire 上去掉 `visit` 字段、重试 RPC 简化。
* **会话面板活动项动作槽（`0d2c7cba36`）**：`ui-subagent` 新增 `SubagentRowActions.tsx` 与 `subagent.activity-item.actions` 槽位，恢复「在侧栏打开 subagent」。
* **插件排序（`876cd78c6d`）**：Experimental 插件列表把 Computer use 排在最前；`bbe35c3c63` 删掉冗余排序测试并修正 Linux web 快照。
* **CUA 系统输入提示（`44006be365`）**：设置文案与文档明确「系统级输入被用户自己关闭后需在设置里重新开启」。
* **vendor 版本族（`07e65ec072`）**：cordis 4.2.0、cosmokit 1.10.0、element 0.3.1、im/core 5.0.1、schemastery 3.20.0、timer 1.3.0 等 18 项；**发布（`b0b57bb6ac`）** 全族推进到 `0.3.0-rc.1`。

### fork 侧保留与适配

* **CUA native 合并口径**：`Program.cs` 保留 fork 的 `--stop-shared-server` 与**可选** `--runtime-key`（stop 模式凭自身可执行字节识别服务，`Required` 会把退出路径拦死），同时接收上游 `--host-pid`；`SharedRuntime.cs` 取上游 `StartSharedService`（`CREATE_BREAKAWAY_FROM_JOB` + 命名 Job 承担生命周期），但工作目录仍固定为 fork 的 `SharedDirectory()`——服务比宿主活得久，Windows 安装器靠重命名整目录替换应用，工作目录落进安装树就会让升级失败。
* **品牌与图标不被覆盖**：`apps/web/public/favicon.png` 及派生图标（`apps/desktop/build/icon.*`、installer brand、`welcome-bird`）、`BirdLogo` / `BirdWordmark` / `LoginPanel` / `boot-brand` 全部保留 fork 版。
* **SDKWork 能力面完整**：`packages/client/ui-sdkwork-*`、`api/sdkwork-*`、`host/sdkwork-*`、`bundle/sdkwork-*`、`dsh-birdcoder-account`、`dsh-tool-sdkwork-*` 无一被删除或改写；31 个删除项全部落在被移除的 `client-ui-rewind` 包与它的 e2e。
* **版本族一次对齐**：85 个 fork-only 成员（上游无对应文件、永不冲突）由旧版本写到 `0.3.0-rc.1`，避免 `DshFamily.verifyVersions` 在打包前否决整条发布。
* **生成物按合并后源码重算**：`gen-doc-graphs`（7 篇）、`gen-cordis-api`、`gen-client-catalog`、`verify-translation-pairing --write` 全部重跑，fork 行仍在（capability-seams 28 处、module-graph 185 处、config-catalog 142 处）。

### 依赖与打包口径

* **本地相对路径 / 发布 git 依赖**：本地工作区继续用 `../sdkwork-*` 相对路径成员；发布 lane 按 `scripts/sdkwork-sources.manifest.json` + `agent.workflow.json` 双记录钉住的 git 提交克隆同一批兄弟仓——两条记录本轮一起前移到 **44 个兄弟仓各自已推送的 `origin/main`**，CI 因此构建与本地验证完全一致的代码。
* **子模块前移到最新**：`plugins/dsh-better-sidebar` 由 `v0.34.0-alpha.4`（`168ac344`）前移到 `0.35.1`（`54db4a80`），其 `engines.dsh` 从 `>=0.2.3-alpha.4 <0.3.0` 收紧为 `>=0.3.0-rc.1 <0.4.0`，与宿主 rc.1 对齐；`ds-harness-remote`、`dsh-ui-usage-billing`、`sdkwork-OpenMausBot` 已在各自 `origin/main` 最新提交上。
* **锁文件按新清单重算**：`pnpm-lock.yaml` 手工重录 `plugins/dsh-better-sidebar` importer 块（该插件移除了 `yaml` 依赖与 `./client/api` 子路径导出、DSH 基线升到 rc.1），不重写 catalogs，`pnpm install --frozen-lockfile` 通过。

### 已知遗留（不影响本版发布）

* `verify-npm-install-layout` 的 `MAX_RESOLUTION_WORK_UNITS` 预算需在 fork 包集上重测；`verify-plugin-entry-exports` / `verify-export-jsdoc` / `verify-doc-budgets` / `verify-md-wrap` 属 fork 既有债务。
* 根 `package.json` 存在既有重复 JSON 键（后写生效），清理需逐键确定生效值，属独立任务。
