# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-rc.2（2026-12-14）

本版把 `deepseek-ai/deepseek-harness` 的 **0.3.0-rc.2 发布工作线**以真实 merge commit（非 squash，上游提交信息与注释原样保留）合入 fork，基底 `bb6cdc3826`（`dsh-v0.3.0-rc.1`）→ 上游 tip `5cbf6b8d61`（`dsh-v0.3.0-rc.2-40`），共 **108 提交 / 4261 文件 / +20119 −55982**（70 个非合并提交 + 38 个 PR 合并）；根 `package.json` 与 85 个 fork-only 成员随上游对齐到 `0.3.0-rc.2`，六个平台桌面产物、两套容器镜像与 Compose/K8s 部署包按 tag `birdcoder-v0.3.0-rc.2` 一并发布。

### 上游同步要点

* **pi-ai 适配器升级到 1.10.0（`3ccebaa518`）**：`llm-pi-ai` 适配器与 OAR 运行时同步升级；图片默认像素预算改为显式 `width`/`height` 上限（`7c4d8b6522`、`31571df33d`），缺尺寸时回落 2000 像素（`3a35a9249d`）；DeepSeek 模型列表仅在内容变化时取数（`3e2bf4b845`）。
* **CUA 移出 experimental、`cua-bundle` 退役（`51a46e1545`、`093b701ed1`、`d439d3696c`、`0685b12dad`）**：`app-cast`、`cua`、`cua-animations`、`cua-macos`、`cua-mcp`、`cua-windows` 由 `packages/experimental/*` 迁到 `packages/computer-use/*`；`@deepseek-ai/dsh-cua-bundle` 整包与其导出配置退役，升级指南落在 `docs/upgrade-guide/v0.3.0-rc.1/cua-bundle-retired/`；`cua-mcp` 改为 profile 模板（`#10320`），cua helper 纳入 npm 发布签名（`#10354`）；动画改为拖动先派发、cooldown 延后到保持或滑动之后（`#10356`），投屏面板复用活动应用与句柄图标（`0022f35f8d`、`c1f72300ae`、`3bbe3f92fa`）。
* **归档笔记整体迁移（`c98fcba5fb`）**：一切 `implemented/` 决策笔记连同双语对侧迁到 `.agents/notes/archived/`，配套 `.i18n.yaml` 哈希记录随迁，冻结清单按新路径重建。
* **退役提交式生成清单（`70896c3252`、`0fc5f3580d`、`20e4a8ec68`）**：`docs/module-graph.md`、`docs/graph-atlas.md`、`docs/event-producer-consumer.md`、`docs/dependency-catalog.json`、`scripts/persistence-source-metadata.ts` 等随发布删除，脚本改为按需生成；`docs/cli-help.md` 保留仍受校验。文档治理同步收紧：一事实一主页、doc ownership 与预算校验、正文去掉源码行号（`6c4f76ddbb`、`1edfb8ea6c`）。
* **agent 测试注册迁入 `agent-loop-testkit`（`f64ef0b8bf`、`9cdde3d782`、`687f19ded1`）**：`register` 移到 testing 子路径并要求运行期 Agent 夹具；同时兼容旧 agents 配置 profile（`fa95a067ea`）。
* **Product Approval 门禁改为 diff 感知（`d1877a5cdc`、`85a2cfc512`、`efd40b6769`、`21d74c64f5`）**：只在真正改动 JS/TS 与包内 CSS 时要求审批，纯注释编辑不触发；生成的 Cordis catalogs、experimental IM 与 exec-host 包列入豁免（`2bf2e71e63`、`a22cedbb8c`、`08fe89801b`）。
* **UI 定位收敛（`ad5240ac19`、`a847ace5f5`、`998dc22957`、`96b4b8941f`、`e6a5eb4771`、`93d10e07da`）**：模型菜单与上下文面板改 `position-area`，模型菜单在 WebKit 上保持跟随 sticky 触发体并有五档 `position-try` 回落，composer 面板同样落到五档回落；会话面板展开活动折叠时保持其余分区折叠。
* **Web 与连接器（`8af1ae3c02`、`611c5f98ce`、`6ec0e8adb3`、`f83d338570`）**：空白主页对已登录账号问候（`#10275`）；MCP 导入跳过页签已持有的 server，重名时点名冲突，文档说明被留下的 server 与 tag 命名口径。
* **其余修复**：`adapter-lark` 保留行内强调两侧的 CommonMark flanking（`8dd370a55f`）；`lsp-stdio` 测试修 Windows managed-range 收尾与工作区清理（`87211941b1`）；`apps/web` 测试 tsconfig 按 `*.client.*` 分区并加校验（`467c8c50ea`、`d1fdada61f`）；快照语料按内容去重并复用唯一性断言（`cd750340a0`、`c635431f15`、`50d13a14ff`）。

### fork 侧保留与适配

* **品牌与图标不被覆盖**：`apps/web/public/favicon.png` 及派生图标（`apps/desktop/build/icon.*`、installer brand、`welcome-bird`）、`BirdLogo` / `BirdWordmark` / `LoginPanel` / `boot-brand` 全部保留 fork 版；`EmptyHero` 取 fork 的 HeroBrandMark（`BirdLogo`）再套上游 headless `standalone` / `title` 逻辑，hero 头部由槽位渲染而非整段复制。
* **槽位双向合并**：`conversation.hero.modeSwitch`（fork）与 `conversation.hero.headline`（上游，inline）在 `ui-conversation` 的 `slots.ts` / `apply.ts` 同时注册；`ui-settings-account` 同时保留 `QuotaTopUpAction` 与上游 `HeroGreeting`，测试断言两边都在。
* **SDKWork 能力面完整**：`packages/client/ui-sdkwork-*`（64）、`packages/host/sdkwork-*` + `packages/bundle/sdkwork-*`（10）、`dsh-birdcoder-account`、`dsh-tool-sdkwork-*` 无一被删除；合并的 495 个删除项全部是上游自身退役的文件（基线存在、上游 tip 不存在），无 fork 文件误删。测试支撑 `remote-default-responses` 合并 fork 的 `sdkworkExperts/getTeams`、`getCatalog` 与上游 `pluginInventory/list`。
* **三个 tsconfig 聚合按路径合并**：`tsconfig.host.json` / `tsconfig.client.json` / `apps/web/tsconfig.json` 先取上游，再回填 fork 专属且未被 glob 覆盖的已跟踪路径（host include +4、exclude +1、references +32；client references +68），并清掉 `packages/experimental/cua-*/native` 的失效 include，`tsconfig.client.tests.json` 的 references 继续等值镜像 `tsconfig.client.json`。
* **入站链接改指归档路径**：8 篇 fork 保留笔记（PPTX 预览、桌面图标合并稳定性、host API 回落、原生 system payload、Windows CUA 服务占用安装目录、设置菜单 popover、SDKWork 退出与资料页、CI failover runbook）以及 `apps/desktop`、`ui-sdkwork-common-app-header` 的 README，把指向已归档笔记的链接统一改为 `notes/archived/...` 的英文目标（归档目录不在双语配对范围内，两侧必须同址），并重录 27 份配对记录。
* **版本族一次对齐**：85 个上游无对应文件的 fork-only 成员由 `0.3.0-rc.1` 写到 `0.3.0-rc.2`，避免 `DshFamily.verifyVersions` 在打包前否决整条发布。
* **生成物按合并后源码重算**：`gen-tsconfig-paths`、`gen-client-catalog`、`gen-config-catalog`、`gen-persistence-catalog` 全部重跑（`slot-catalog.ts`、`docs/config-catalog.*`、`docs/persistence-catalog.*`、`docs/persistence-schema.json`、`tsconfig.base.json`）。
* **归档清单重封**：`.agents/notes/archived/manifest.json` 按两侧并集重建，3981 条冻结产物按工作树内容重算 sha256，11 个归档双语记录按双方 blob 重算。

### 合并回归审计

推送上后按「fork 能力必须保留、上游本批能力必须对齐」双向逐个比对：以 `bb6cdc3826`（base）/ `646189bbfe`（fork 父）/ `5cbf6b8d61`（上游 tip）三方分类 444 个路径——`MERGED 259`、`LOST-UPSTREAM 5`（逐条裁决为文档/生成物镜像与注释链接，无代码遗漏）、`LOST-FORK 53`、`FORK-EDIT-DRIFT 126`，`merge-omission-audit` 报出的 29 个待裁决路径全部落在生成物与注释，确认无能力缺失；随后逐项收敛合并后暴露的失败与失效引用：

* **上游 weighted-approval 工作流用例补齐**：`scripts/ci-workflow.spec.ts` 移植上游的 `readTokenExpression` / `workflowTokenViolations` / `removeWorkflowStep` / `expectApprovalReadSetup` / `expectImplicitDefaultDetected` 五个 helper 与 245 行 `Weighted approval machine` 块（含 `team-token` 断言），替换 fork 的旧块；其中 `keeps required PR verdicts` 与 `retains aggregate diagnostics` 两条回滚为 fork 版并保留 `node-24-web-snapshot`、`typecheck` 的 fork 脚本口径；whitespace 钩子改为「前缀 + helper 之外找最近 checkout」，Python builder 表达式按 `runner.os` 双选择器求值；删除上游已不存在的 `publish-status` 用例。全量 83 条通过。
* **单一 `ci.yml` 事实落到用例**：`ci-python.yml` / `ci-windows.yml` 等上游本批改动的独立工作流 fork 早已删除（发布与 CI 全走 `.github/workflows/ci.yml`），`ci-compatible-selfhosted.spec.ts` 的 `python-sdk` 作业改按合并后的 `ci.yml` 取 `runs-on` 与首个 checkout 参数，`ci-release-selfhosted.spec.ts` 换用上游的「原始 helper 产物与 build-key」断言（校验 `job.outputs` 与 `steps.build-inputs.outputs.build-key`），合计 178 条通过。
* **CUA helper 复用契约对齐 fork 现状**：`scripts/cua-helper/payload.spec.ts` 断言 `release-publish.yml` 与 `release-vendor-publish.yml` 在该 fork 中不存在，且 `release.yml` 不再引用 `cua-helper-package-macos.yml`。
* **发布脚本的 Windows 能力与纯 Node 抓取同时成立**：`scripts/release/process.ts` 的 `attempt` 继续用 `execaSync`（`spawnSync` 在 Windows 无法启动 `npm` / `pnpm` 的 `.cmd` shim，实测 `ENOENT`），但改为首次调用时经 `createRequire` 解析，使只导入 `isEntry` 的 `scripts/cua-helper` 助手仍能在**无 `node_modules` 的纯 Node 目录**里加载（`build-inputs.spec.ts` 的 plain-Node 用例由失败转为通过）。
* **失效引用收尾**：`packages/computer-use/cua-macos/native/README(.zh).md` 把 `Release publish` 链接改指 fork 实际调用方 `dsh-internal-release.yml`；`python/development(.zh).md` 中标为上游专有工作流（本 fork 不发布 npm 包），去掉指向已删除文件的相对链接；两份 `.i18n.yaml` 按新正文重录配对哈希（`verify-translation-pairing`：1502 对全部一致）。

### 依赖与打包口径

* **退役依赖移除**：根 `package.json` 删掉随上游退役的 `@deepseek-ai/dsh-cua-bundle`；`pnpm-lock.yaml` 由合并后的 796 个 workspace 清单重算（不手工并集），fork 的 `../sdkwork-*` 相对路径成员与 `link:` 语义保持不变。
* **目录迁移残渣清理**：`packages/experimental/{app-cast,cua-animations,cua-windows}` 只剩迁移前的 `lib/`、`native/bin`、`node_modules` 构建产物，已移出工作区，避免 pnpm workspace 与 tsc 继续扫到旧路径。
* **发布口径落地**：本地相对路径 / 发布 git 依赖双记录（`scripts/sdkwork-sources.manifest.json` + `agent.workflow.json`）的 38 个 pin 一并前移到各兄弟仓已推送的 `origin/main`（2026-12-14），CI 按 pin 克隆到的清单与锁文件 specifier 重新一致（此前 `sdkwork-core-pc-react` 等在 pin 态仍是 `catalog:`/旧约束，`--frozen-lockfile` 直接失败）；`plugins/*` 子模块按各自分支前移——`ds-harness-remote → 7858621a`、`dsh-better-sidebar → 4306b053`（v0.35.1）、`sdkwork-OpenMausBot → 5ff7e16a`、`dsh-ui-usage-billing → b4aab13`（fork 自有仓，补提交 react 19.3.1 统一后前移），两个子模块里未提交的 react 去重散改由 stash 保存、以 pin 内已推送的同源提交取代。

### 已知遗留（不影响本版发布）

* 暂存 lint 仅余 16 条 unused `oxlint-disable` 警告（0 error）；`verify-md-links`、`verify-doc-budgets`、`verify-npm-install-layout` 等属 fork 既有债务，需单独一轮收敛。
* `pnpm-lock.yaml` 与清单的一致性已按发布布局复验：pin 态 git 依赖树下 `pnpm install --frozen-lockfile` 通过；Windows 安装包由 `release:gitdependencylocal --platform win` 产出后随本版 tag 一同发布。
* 工作区仍有并发会话的 OEM 凭据域改动（`packages/boot/sdkwork-env-bootstrap`、`scripts/bootstrap/bootstrap-app.mjs`）未纳入本次合并。
