# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.2.3-alpha.4（fork 同步 2026-12-06）

本版本把 `deepseek-ai/deepseek-harness` master 的 **0.2.3-alpha.4 发布工作线**以真实 merge commit（非 squash，上游提交信息与注释原样保留）合入 fork：基底 `841f76d3c5`（`dsh-v0.2.3-alpha.3`）→ 上游 tip `da0d984253`，共 **737 提交 / 4005 文件 / +141102 −30538**。129 个冲突全部人工解析（fork-first），合并后冲突标记 0、未解决路径 0。根 `package.json` 版本随上游对齐到 `0.2.3-alpha.4`。

### 上游同步要点

* **Session 存储拆分**：`packages/core/session` 拆成 `session-data` + `session-store`（locale 与投影面随迁），新增 `packages/session/session-data-persisted`；客户端会话状态仍由投影驱动。
* **模型目录归位**：`ModelCatalog` 等类型从 `api/session-controller` 迁入 `api/settings-controller`；fork 的 `requiresSignIn`（FORK DIVERGENCE）随之补进新名字的 `ModelProviderGroup`。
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

### 已知待收口

* **生成物**：`gen-config-catalog` 报 4 处 config 参数类型不是具名引用（`packages/bundle/web-app`、`host/frontend-static`、`shell/shell-env`、`test-support/llm-replay`）；`gen-persistence-catalog` 报 20 处事件重复声明——`src/*.d.ts` 镜像与同名 `.ts` 并存，需按上游规则收敛其一。
* **文档**：`docs/capability-seams.zh.md` 比英文侧少 8 行表格（`ctx.apiProxy`、`ctx.oem`、`ctx.sdkworkAppBuild*`/`sdkworkGit*`/`sdkworkScaffoldInstall*`），`gen-doc-graphs` 的拼接未覆盖该区域，需补译后重录 `docs/capability-seams.i18n.yaml`。
* **类型面与测试面**：`typecheck` 两面、`plugins/*` gitlink 前移与 `dsh web` 启动验收在合并提交后单独收口；本版本以「代码合入优先」交付，编译/测试错误按后续小步修。
