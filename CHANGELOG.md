# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-rc.1（fork 同步 2026-12-13）

本版本把 `deepseek-ai/deepseek-harness` master 的 **0.3.0-rc.1 发布工作线**以真实 merge commit（非 squash，上游提交信息与代码注释原样保留）合入 fork：基底 `741a7ae1a5`（`dsh-v0.3.0-alpha.1`）→ 上游 tip `bb6cdc3826`（`dsh-v0.3.0-rc.1`），共 **21 提交（15 个非 merge + 6 个 PR merge）/ 693 文件 / +3437 −3736**。7 个冲突人工解析（fork-first），合并后冲突标记 0、未解决索引条目 0，`git rev-list upstream/master ^HEAD` 为空。根 `package.json` 版本随上游对齐到 `0.3.0-rc.1`，`pnpm-lock.yaml` 以合并后的清单重算。

### 上游同步要点

* **移除 `@deepseek-ai/dsh-client-ui-rewind`（`3b13fbfb3b`，breaking）**：`packages/experimental/client-ui-rewind` 整包（源码、locale、README、测试、tsconfig、tsdown）与 `apps/web/tests/rewind.e2e.ts` 随上游删除；升级指南落在 `docs/upgrade-guide/v0.3.0-alpha.1/client-ui-rewind-removed/`（中英 + i18n 锚点）。`tsconfig*`、cordis 配置与源码中已无任何引用。
* **CUA 偏好拆分与操作动画开关（`d73cdb6d19`）**：`experimental/cua` 的插件面把偏好从既有状态里分出独立的一层，面板新增「操作动画」开关并打磨设置文案；`access.spec` / `controller.client.spec` / `panel.client.spec` 与 `apps/web/tests/cua-optin.e2e.ts` 同步，`api-catalog` 随服务面更新。
* **CUA 动画收敛（`56f9741c46`、`23bdbd78c1`）**：回合结束后窗口边框与虚拟指针淡出；同时移除窗口轮询、简化反馈行为（`cua-animations` 的 `src/index.ts`、windows `Win32.cs` / `WindowFeedback.cs` / `OverlayChecks` / `PointerChecks`，macOS `WindowFeedback.swift`）。
* **桌面自动更新后终止 CUA helper（`75dacaaed4`）**：`cua-windows` 引入 Windows Job 对象（新增 `native/entry/SharedJob.cs` 与 `native/tests/SharedJobChecks.cs`），辅助程序新增 `--host-pid`——Windows Host 用它在 Job 上登记自身进程，WSL Host 留 0 由连接器持句柄；`win32-process` 的 ABI 与进程实现同步补字段。更新换代后旧 helper 不再滞留占用安装目录。
* **app-cast 预览窗口按会话记忆关闭（`64d71e4d83` + `de88f43e78` / `0e1a18acf7` / `2e9570062f`）**：Host 侧在内存里记住被关闭的预览窗口（会话作用域），wire 上去掉 `visit` 字段、重试 RPC 简化；JSDoc、README、floating-layer 注记与测试对齐。
* **会话面板活动项动作槽（`0d2c7cba36`）**：`ui-subagent` 新增 `SubagentRowActions.tsx` 与 `subagent.activity-item.actions` 槽位，恢复「在侧栏打开 subagent」；`slot-catalog`、e2e 期望与 README 同步。
* **插件排序（`876cd78c6d`）**：Experimental 插件列表把 Computer use 排在最前，`official-bundles/plugin-manager.ts`、组件快照与 e2e 期望随之更新；`bbe35c3c63` 删掉冗余的排序测试并修正 Linux web 快照。
* **CUA 系统输入提示（`44006be365`）**：设置文案与文档明确「系统级输入被用户自己关闭后，需要在设置里重新开启」，`cua-permissions` e2e 期望同步。
* **vendor 版本族（`07e65ec072`）**：cordis 4.2.0、cosmokit 1.10.0、element 0.3.1、fetch-file 1.0.4、group 1.2.0、hmr 1.2.0、http 1.6.1、im/adapter-lark·adapter-qq·adapter-telegram 4.0.1、im/core 5.0.1、im/element·im/markdown 4.0.1、include 1.2.0、loader 1.2.0、logger-console 1.2.0、schemastery 3.20.0、timer 1.3.0。
* **发布（`b0b57bb6ac`）**：全族版本推进到 `0.3.0-rc.1`。

### fork 侧保留与适配

* **CUA native 的合并口径**：`Program.cs` 保留 fork 的 `--stop-shared-server` 与**可选** `--runtime-key`（stop 模式凭自身可执行字节识别服务，不需要 key，`Required` 会把退出路径拦死），同时接收上游的 `--host-pid`；`SharedRuntime.cs` 取上游的 `StartSharedService`（以 `CREATE_BREAKAWAY_FROM_JOB` 起服务，服务生命周期交给命名 Job，`JobName` / `hostProcessId` 交接照收），但**工作目录仍固定为 fork 的 `SharedDirectory()`**——服务比宿主活得久，Windows 安装器靠重命名整目录替换应用，工作目录落在安装树里就会让升级失败（fork 的 12-09 契约）。上游原写 `Path.GetDirectoryName(executable)`，此处按 fork 语义改写。
* **品牌与图标不被覆盖**：`apps/web/public/favicon.png` 及派生图标（`apps/desktop/build/icon.*`、installer brand、welcome-bird）、`BirdLogo` / `BirdWordmark` / `LoginPanel` / `boot-brand` 全部保留 fork 版；本轮上游没有新的 fish 调用点落到 fork 表面。
* **SDKWork 能力面完整**：`packages/client/ui-sdkwork-*`、`packages/api/sdkwork-*`、`packages/host/sdkwork-*`、`bundle/sdkwork-*`、`dsh-birdcoder-account`、`dsh-tool-sdkwork-*` 无一被删除或改写；31 个删除项全部落在被移除的 `client-ui-rewind` 包与它的 e2e，没有 fork 文件被上游删掉。
* **版本族一次对齐**：上游的发布提交只改它自己有的 manifest，fork 独有成员（上游没有对应文件，因此永不冲突）会停在旧版本并被 `DshFamily.verifyVersions` 在打包前一票否决。本次把 **85 个 lagging 成员**（`ui-sdkwork-*`、`host/sdkwork-*`、`api/sdkwork-*`、`bundle/sdkwork-desktop-app`、`client/runtime` 等）全部写到 `0.3.0-rc.1`，工作区 0 处不一致。
* **生成物按合并后源码重算**：`docs/capability-seams.md`、`docs/event-producer-consumer.md|.zh.md`、`docs/module-graph.md|.zh.md` 由 `gen-doc-graphs` 重写（7 篇），fork 行仍在（capability-seams 28 处、event-producer-consumer 8 处、module-graph 185 处 `sdkwork` 记录）；`packages/extensions/cordis-host-runner/src/api-catalog.ts` 由 `gen-cordis-api` 重算；`docs/capability-seams.i18n.yaml` 的配对哈希由 `verify-translation-pairing --write` 重录。四处冲突都靠「生成器重跑」收口，没有手工并集生成物。
* **锁文件**：`pnpm-lock.yaml` 以合并后的清单重算落地（vendor 新版本与 fork 的 workspace 依赖同在），无冲突标记、无 `0.3.0-alpha.1` 残留。

### 合并后待收口（不在本次同步范围）

* **编译与测试未在本次同步内全量跑通**：按「先合并、后修红」执行，`pnpm run typecheck` 与 CI 静态门禁是下一轮的探针；本轮只保证真实 merge commit 落地、上游无未合入提交、冲突标记清零。
* **`plugins/dsh-better-sidebar` 的 pin**：上一版因上游要求 `engines.dsh >= 0.3.0-rc.1` 而把它留在 `v0.34.0-alpha.4`；本版已进入 rc 线，可以单独做一次 pin 升级与验证。
* **历史备注（上一版遗留）**：`docs/subsystems/session.md` 的 `ctx.sessions` 章节需要生成器认识 `scripts/types/**` 的宿主声明；`verify-npm-install-layout` 的 `MAX_RESOLUTION_WORK_UNITS` 预算需在 fork 包集上重测；`verify-plugin-entry-exports` / `verify-export-jsdoc` / `verify-doc-budgets` / `verify-md-wrap` 等属 fork 既有债务。
