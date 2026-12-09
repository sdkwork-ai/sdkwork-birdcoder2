# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.2.3-alpha.4（fork 同步 2026-12-06）

本版本把 `deepseek-ai/deepseek-harness` master 的 **0.2.3-alpha.4 发布工作线**以真实 merge commit（非 squash，上游提交信息与注释原样保留）合入 fork：基底 `841f76d3c5`（`dsh-v0.2.3-alpha.3`）→ 上游 tip `da0d984253`，共 **737 提交 / 4005 文件 / +141102 −30538**。129 个冲突全部人工解析（fork-first），合并后冲突标记 0、未解决路径 0。根 `package.json` 版本随上游对齐到 `0.2.3-alpha.4`。

### 上游同步要点

* **Session 存储拆分**：`packages/core/session` 拆成 `session-data` + `session-store`（locale 与投影面随迁），新增 `packages/session/session-data-persisted`；客户端会话状态仍由投影驱动。
* **模型目录归位**：`ModelCatalog` 等类型从 `api/session-controller` 迁入 `api/settings-controller`；fork 的 `requiresSignIn`（FORK DIVERGENCE）连同其行为一并恢复——未登录时经 `documentedModels` 展示文档化模型，且该组不计入 `routableProviders`（原 `session-controller/src/catalog.ts` 随拆分删除，回归时发现只搬了类型、没搬逻辑，已补回并把对应用例迁入 settings-controller 测试）。
* **新增包与能力**：`packages/client/ui-react`（客户端渲染收敛）、`packages/boot/remote-config`（远程配置源）、`packages/api/workspace-files`（工作区文件 API，吸收原 `session-open-workspace-path` 用例）、`packages/fs/fs-env`、`packages/util/bwrap`、`packages/util/file-operations`、`packages/experimental/tool-environment`（工具远程执行与 `environmentMode`）、`packages/experimental/session-auto-resume`。
* **IM 连接器一族**：`experimental/im-connector` 及 `im-connector-lark` / `im-connector-qq` / `im-telegram-store`，客户端侧 `client-ui-im-connector`、`client-ui-environment`。
* **目录选择器重构**：`ui-directory-picker-browse` / `-native` 两条 chooser 重排，原 desktop-picker 用例并入 `client-flow.client.spec.tsx`。
* **CUA**：新增 `cuaInputPreference` 配置与 `verify-windows-cua-helper` 打包期校验，`dsh-cua-windows/native/bin` 进 asar 排除；配套 `cua-helper-package-{windows,macos}.yml` 工作流。
* **LLM 适配**：`@earendil-works/pi-ai` 升到 `^1.8.0`（`onResponse` 钩子与 `onPayload` 并存）。
* **发布链路**：`release.yml` 采用 `--stage-dsh-docs`（PR 预览走 `build:artifacts --profile official --stage-dsh-docs`）。
* **UI 槽位**：新增 `conversation.chat.user-actions` 与 turn-error 修复槽（`turn-error.*`）。
* **测试面改名**：多个 `.client.spec.ts` 按实际执行面改为 `.host.spec.ts`（如 `spill-policy-terminal`、`node-plugin`、`file-references`）。

### fork 侧保留与适配

* **品牌与登录面不被覆盖**：`apps/web/public/favicon.png` 及由其派生的图标、`BirdLogo` / `BirdWordmark` / `LoginPanel` / `boot-brand` 全部保留 fork 版；上游 `FishLogo`、`EmptyHero` 等上游路径维持上游实现，不混入 fork 品牌。
* **冲突解决 fork-first**：SDKWORK 自有文件取 fork，上游专有文件取上游，双方都改的文件按两方行为并集——例如 `WelcomePage.tsx`（fork 的 `entryActions`/`keyActions`/`accountActions` + 上游 `dismissExpiry`）、`apps/desktop/src/main.ts`（fork 的 `readDesktopDistribution`/`createUpdateConfigSource` + 上游 `defaultChannel`/`DesktopUpdateSettings`）、`packages/llm/llm-pi-ai/src/adapter.ts`（fork `onPayload` + 上游 `onResponse`）。
* **槽位并存**：`conversation.chat.user.trailing`（fork）与 `conversation.chat.user-actions`（上游）同时注册，`MessageItem` 的 `renderSlot` 收敛为两槽位交叉类型。
* **CI 保持 fork 重组**：`ci-windows.yml` / `ci-python.yml` / `release-publish.yml` / `release-vendor-publish.yml` 仍删除（作业已并入 `ci.yml` / `release.yml`），`release.yml` 保留 fork 的 `SDKWORK_DEPLOY_APPLICATION_ID` 并接受上游 `--stage-dsh-docs`。
* **fork 能力面未受影响**：`packages/client/ui-sdkwork-*`、`packages/host/sdkwork-*`、`apps/desktop` 的 IAM preload、OpenMausBot 桥、模型价格分组、技能目录、`ui-sdkwork-workspace-row-menus` 与 `ui-sdkwork-access-token` 组合行均在合并后保留。
* **依赖基线**：`pnpm-lock.yaml` 以 fork 侧为解析基线后经 `pnpm install --lockfile-only` 重算，`../sdkwork-*` 相对路径与 `workspace:*` 链路保留（release 仍走 `sdkwork-sources.manifest.json` + `agent.workflow.json` 双 pin 的 git 依赖）。
* **生成物先取一侧**：`slot-catalog.ts`、`api-catalog.ts`、`docs/module-graph*`、`docs/config-catalog*`、`docs/persistence-catalog*`、`THIRD_PARTY_NOTICES.md` 的冲突先取上游侧，避免手工并集，随后按合并后源码重生成。

### 合并后回归修复（2026-12-06）

* **模型目录 `requiresSignIn` 行为**：见上「模型目录归位」——类型面补齐后发现逻辑缺失，已按拆分前 `catalog.ts` 的语义恢复，并把「文档化模型作为登录预览」用例从 session-controller 迁至 `packages/api/settings-controller/tests/models.host.spec.ts`。
* **测试框架单例**：`vitest.config.ts` 的 vendored 框架单例表补入 `@deepseek-ai/cordis-plugin-loader`。pnpm 扁平 hoist 里同时存在 loader 1.1.0 副本，app-boot 引导取到旧副本时 `validateOptions` / `EntryValidationError` 在运行时为 `undefined`，表现为 `test: plugin tree failed to load: validateOptions is not a function`。合并后 app-boot 新增了这些导出（1.2.0-alpha.3），别名表此前未覆盖该包。
* **fork 自有 apiproxy 测试迁移**：`packages/host/apiproxy/tests` 的 58 处会话创建点全部改走 `createLiveSession(ctx, { id, ... })`，31 处挂载点补 `MemorySessionDataService`；`Session` / `SessionStore` 改为从 `@deepseek-ai/dsh-session-store` 取值导入。顺带修正测试组合：`AgentRegistry` 前必须已挂 `SessionProjectionRegistry`（否则 `agents` 服务不出现、`SessionTitleService` 恒 pending）、`ctx.tools.setRoot(new NativeToolRegistry())`（`@deepseek-ai/dsh-tools/pipeline`）、prompt `provider`/`model` 变量按 session 投影注入、`ApiProxy` 的 `assemble({ session })` 入参。19 个测试文件全部通过。
* **生成物重生成**：`docs/tool-catalog.md` 与工具清单快照按合并后源码重生成，补入 fork 自有的 `sdkwork_content_publish` / `sdkwork_deploy_app` / `sdkwork_knowledge_write`。

### 合并保真复查（2026-12-06，第二轮）

冲突标记与「上游改动丢失」两类审计都已归零，但这两类判据看不到第三种损坏：**双方都改了同一个文件、解析时整份取了上游，fork 的改动被静默丢掉**（HEAD 恰好等于上游 blob，[A]/[C] 都不报）。新增 `.workbuddy/tmp/fork-side-loss-audit.mjs`（判据：`fork父 ≠ merge-base` 且 `fork父 ≠ 上游` 且 `HEAD == 上游`）扫出 23 个文件，逐项复核后修复 4 类：

* **fork 自有测试资产被上游版覆盖**（真实回归）：`packages/client/ui-sidebar-browser/tests/electron-harness.client.ts` 整份变成上游版，丢了 fork 的 favicon / 快捷键订阅、`onFavicon`·`history`·`goToHistoryEntry`·`onShortcut` 桥方法、`setZoomFactor`·`setAudioMuted` 的 dom-ready 门禁和 `controls` 收窄，`electron-lifecycle.client.spec.ts` 因此 17 条类型错、11 条运行期断言全红。已恢复 fork 版，11/11 通过。
* **fork 自有用例被删**：`packages/api/gateway/tests/gateway.client.spec.ts` 丢了 2 条「载体 404 → `gateway/invocation-unavailable`，非 404 → `gateway/internal`」用例（`src/client/index.ts` 的 `connectionTransportStatus` 分支因此无覆盖）。已按 fork 原文补回，137/137 通过。
* **fork 的 CI 适配被覆盖**：`scripts/tests/ci-release-selfhosted.spec.ts` 回到上游版后引用 fork 已删除的 `release-publish.yml` / `release-vendor-publish.yml`，15 条 ENOENT 红。按 fork 的删除意图重建（保留上游新增的其他用例），并顺手把 3 处 fork 未同步的断言对齐现状：默认分支 `main`、兄弟仓库克隆 token 从「不得出现 secrets」里显式豁免、dsh build 步接受 `--stage-dsh-docs`。90/90 通过。
* **同类但无需修**：`packages/llm/llm-deepseek/tests/stream.spec.ts`（上游把「截断的工具入参」判据从 max-tokens 改成 `INVALID_TOOL_ARGUMENTS`，fork 旧用例与之冲突，上游版本更严格且已覆盖 provider 自报 max-tokens 场景）；`ui-directory-picker-*` / `ui-open-in-app` / `ui-sidebar-terminal` 5 个用例仅丢了 fork 的「去 `!`」书写（`noUncheckedIndexedAccess: false` 下等价）；`ui-tool` / `ui-user-questions` 的 `tsconfig.json` 丢了 fork 的 `noCheck` 等放宽项，实测两包源码在严格档 `tsc --noEmit` 下已干净，保持上游档位；`api/session-controller/src/catalog.ts` 的 `requiresSignIn` 已迁至 settings-controller 并在上一节恢复；`scripts/compile-referenced-projects.ts` 只丢了一段 fork 注释（8192 MB 已是上游值）。

**生成物「待收口」根因澄清（原判断有误）**：`gen-config-catalog` 的 4 处「config 参数类型不是具名引用」与 `gen-persistence-catalog` 的 20 处「事件重复声明」都不是上游源码问题，而是本机工作区里 **1701 个被 gitignore 的构建残留**（`src/**/*.d.ts` 1183、`*.js` 259、`*.js.map` 259，均有受控 `.ts`/`.tsx` 孪生文件；来自早前某次 tsc 误把 emit 写回 `src/`）。生成器扫到同名 `.d.ts`/`.js` 后按「两份声明」判红。清掉残留后两个生成器直接转为「仅 stale」，按合并后源码重生成：

* `docs/config-catalog.{md,zh.md}`（+715 行，补回 fork 包配置面）、`docs/persistence-catalog.{md,zh.md,i18n.yaml}`、`docs/persistence-schema.json`、`packages/core/session/src/known-event-types.ts`。
* `docs/capability-seams.md` / `docs/event-producer-consumer.{md,zh.md}`（7 份图文档）：补回 `host-apiproxy`/`ctx.apiProxy` 与 4 组 `sdkwork-*` 宿主/Remote 面的节点与连线。中文侧同步：mermaid 块与英文逐字节一致后整块替换，表格按英文顺序重建并补译 8 行（`ctx.apiProxy`、`ctx.oem`、`ctx.sdkworkAppBuild(Controller)`、`ctx.sdkworkGit(Controller)`、`ctx.sdkworkScaffoldInstall(Controller)`），删掉英文侧已移除的 `ctx.sessions` 行，补上 `ctx.webServer` 缺失的桌面载体句、并按语言规则指向 `README.zh.md`；`docs/capability-seams.i18n.yaml` 重录后配对一致。
* 代价：`.workbuddy/tmp/emit-leak-delete.txt` 记录了删除清单（可复跑）；受控的 `src/**/*.d.ts`（无 `.ts` 孪生者）一个未动。

### 发布前回归收口（2026-12-06）

* **恢复目录选择器浏览器半边**：上游 `directory-picker-auto` 的浏览器入口注册统一 `directory.browser` Factory 并占据工作区三个目录流槽位；fork 的 `sdkwork-directory-picker-auto` 原先只有宿主半边，Loader 行换成 fork 包后三个槽位一直为空。本次在 fork 自有包内补齐浏览器入口、启动广告与宿主注入，保留 SDKWork composed/native 后端选择；整装 roster 3/3 通过，client/host 类型面与双面 bundle 均通过。
* **客户端测试运行时对齐 fork 自注册 Remote**：`ui-sdkwork-experts` 自挂 `sdkworkExperts` namespace，测试代理不得重复提供；同时补齐团队目录和 IAM 凭据默认应答。依赖分类门禁补齐 collections 的 app-modes 声明，并把新浏览器半边所需 React 与 workspace 链接写入 lockfile；183 个包依赖策略通过。
* **测试面类型门禁收敛**：`tsconfig.client.tests.json` 本身是 `noEmit` 检查面，显式关闭继承的 `declaration/declarationMap`，消除对本应只读的 SDKWork 兄弟源码的 TS2883 误报；各包真实声明产物不受影响。干净 HEAD 宿主面与测试面全量通过。
* **发布范围**：四个插件子模块均已核对并更新到各自跟踪分支；`dsh-better-sidebar` 固定到适配 DSH 0.2.3-alpha.4 的 `v0.34.0-alpha.4`，`sdkwork-OpenMausBot` 同步到最新 `origin/main`。dsh release family 的 89 个 fork 自有成员（`apps/*` + `packages/*/*` 的 sdkwork 面）与 `packages/host/sdkwork-oem` 一并补升到 `0.2.3-alpha.4`，消除 `DshFamily.verifyVersions` 的版本一致性红（`release:verify --family dsh` 通过：521 成员 / 521 pack 成员全量对齐 alpha.4）。插件子模块的 dsh 依赖精确 pin 不随动——它们解析自 npm registry 的上游发布包而非 workspace 链接，行为与上一版发布一致。本地开发继续使用 `../sdkwork-*` 相对路径与 `workspace:*`，release 继续使用 manifest/workflow 双 pin 的 git 仓库依赖。
* **发布依赖可复现**：将 pnpm closure 的 SDKWork 固定提交同步到当前已推送的 `origin/main`，并在与 CI 相同的干净 sibling 布局中重算 `pnpm-lock.yaml`；`pnpm install --frozen-lockfile --ignore-scripts`、双 pin 一致性和 release family 版本校验均通过，修复发布 runner 上的 `ERR_PNPM_OUTDATED_LOCKFILE`。Cargo-only 依赖保持原固定提交。
* **桌面打包文档暂存**：根产品构建通过独立的 `build:artifacts:docs` 脚本固定传入 `--stage-dsh-docs`，避免嵌套 npm 参数转发产生多余的 `--`；六个桌面目标在 `pack-local-packages` 前均能生成 `apps/cli/docs`，修复 release tarball 打包失败。

### 已知待收口

* **测试环境限制（非代码缺陷）**：Windows 上未开启开发者模式时 `session-presets` / `media-references` 的 symlink 用例抛 `EPERM`（3 例），Linux/macOS CI 不受影响。
* **待单独完成**：`dsh web` 启动验收。
* **存量双语配对漂移（与本次合并无关，合并前即存在）**：`client/ui-sdkwork-env`、`ui-sdkwork-im`、`ui-sdkwork-model-price-group`、`ui-sdkwork-settings-menu`、`host/sdkwork-oem` 的 `README.i18n.yaml` 与 `.agents/notes/implemented/bug-fix/2026-11-12-pinned-production-bootstrap-token.i18n.yaml` 记录的 section 摘要与实际内容不符，需两侧同步后用 `--write` 重录。
