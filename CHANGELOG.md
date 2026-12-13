# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-alpha.1（fork 同步 2026-12-12）

本版本把 `deepseek-ai/deepseek-harness` master 的 **0.3.0-alpha.1 发布工作线**以真实 merge commit（非 squash，上游提交信息与注释原样保留）合入 fork：基底 `da0d984253`（`dsh-v0.2.3-alpha.4`）→ 上游 tip `741a7ae1a5`，共 **744 提交 / 3763 文件 / +156644 −34699**。101 个冲突全部人工解析（fork-first），合并后冲突标记 0、未解决路径 0。根 `package.json` 版本随上游对齐到 `0.3.0-alpha.1`，`pnpm-lock.yaml` 以合并后的清单经 `pnpm install --lockfile-only` 重算。

### 上游同步要点

* **`environment` → `exec-host` 一族改名**：`packages/experimental/environment*` 整体改名为 `exec-host` / `exec-host-local` / `exec-host-ssh` / `exec-host-ssh-config`，并新增远程执行能力——独立于执行的**文件复制**（带进度上报、返回远端路径）、SSH 主机上的 Node 与 ripgrep 引导、按需 daemon 传输；`dsh-tool-exec-host` 让模型可查询并切换执行主机，`b4d79b15ec` 把宿主视图下沉到技能菜单与 CLI 路径。根 `package.json` 的 devDependencies 随之换成 `dsh-exec-host*`，`dsh-tool-environment` 由 `dsh-tool-exec-host` 取代。
* **Device Hub 与设备登录**：新增 `packages/host/device-hub`（设备身份、已认证存在性与设备目录）、`packages/client/ui-device-info`（按需读取页面浏览器与设备信息）、`packages/telemetry/host-environment`（反馈上传附带执行环境事实）；浏览器登录接入 Device Hub（`ebc989b996`），Web 设置新增设备管理（`8926247915`）。
* **Side conversation（sidechat）一族**：右栏入口与 `Mod+Alt+S` 快捷键、浮动选区「Side conversation」动作、标题本地化、把侧栏回复引用回主草稿、运行/等待状态点、自动归档未使用会话、`sidechat:policy` 系统提示段、继承目标隔离。
* **Computer Use（CUA）**：新增 `packages/experimental/app-cast` 采集 helper（打包期 `windows:app-cast-helper` 阶段构建并在运行时校验）、`packages/experimental/cua-animations`（窗口边框、入场动画与虚拟指针）、会话岛展示活动应用、`launchApp` 计数与 60 秒运行记录跨轮次保留、审批弹窗记住选择与持久拒绝列表、`computer-use` 技能化行为规则。
* **会话与面板**：`sessionPanelActivities` 驱动的活动分区渲染、`conversation.chat.user-actions` 槽位、sidechat 与后台任务在 Session 岛的统一图标与描边。
* **新增包**：`bundle/sdk-preset`（挂载 Web 端 agent 预设的 SDK 画像）、`context/latest-reminder`（持久化的逐轮用户元数据）、`context/working-directory-context`（从 `working-directory` 拆出的上下文面）、`experimental/client-ui-rewind`、`experimental/client-ui-slot-inspector`（开发者工具的 Slots 标签页）。
* **连接器页面**：profile 未持有的连接器现在先在**本标签自己的页面**上展示（图标、标题、未安装、简介、功能预览与安装按钮），安装后再进入连接器详情页。
* **LLM 与协议**：`@earendil-works/pi-ai` 升到 `^1.9.0`（`patches/` 随之换名）；`dsh-session-reference` 纳入客户端内联白名单。
* **CLI/桌面**：`apps/desktop/cli/dsh` 增加 Linux 可执行路径分支；`preparedElectronExecutable` 统一三平台 Electron 定位；`windows:app-cast-helper` 与 `verifyAppCastHelper` 进入打包校验链。

### fork 侧保留与适配

* **品牌与图标不被覆盖**：`apps/web/public/favicon.png` 及派生图标、`BirdLogo` / `BirdWordmark` / `LoginPanel` / `boot-brand`、`apps/desktop/cli/birdcoder`（含 `@BRAND_*` 环境注入）全部保留 fork 版；`apps/desktop/cli/dsh` 保持 fork 的删除意图，仅把上游新增的 Linux 分支并入 `birdcoder` 启动器（`Linux) executable="$resources/../birdcoder"`）。
* **六目标桌面发布不变**：`package-target.ts`、`desktop-build-paths.{mjs,d.mts}`、`desktop-upload-plan.ts`、`electron-builder-config.mjs`、`electron-builder.config.d.mts`、`smoke-packaged-runtime.ts` 取 fork 侧，`DESKTOP_TARGET_NAMES` 仍是 `mac-arm64 / mac-x64 / win-x64 / win-arm64 / linux-x64 / linux-arm64`，`DSH_DESKTOP_BUILD_ROOT` 与 `WINDOWS_PATH_LIMIT` 深度校验保留；`desktopTargetPlatform` 的类型面放宽为六目标条件类型，`desktop-upload-plan` 补入 `linux-x64` 条目以对齐上游扩到四目标的 `DesktopAutoUpdateTarget`。上游新增的 `unpackedDesktopPaths`、`preparedElectronExecutable` 助手照收。`prepare-runtime.ts` 以上游版为底、再并回 fork 的两个阶段（见「合并后校正」）。
* **Linux 打包与 OEM 策略**：`desktop-package-environment.mjs` 保留 fork 的 `packaging/<platform>.env` 布局（ENVIRONMENT_SPEC 5.1.7），并补 `linux.env` 与上游的 `PUBLIC_SETTING` 判定；`main.ts` 的 `policyPlatform`（Linux 无策略线上身份）与 `deepseek-account` 的 `applicationOrigins` + 四参 `platformOrigin` 保留，同时接受上游的 `'linux'` 平台与 `allowLoopbackHttp` 字段。
* **SDKWork 能力面**：`packages/client/ui-sdkwork-*`、`packages/host/sdkwork-*`、`dsh-birdcoder-account`、`dsh-tool-sdkwork-*`、`ui-sdkwork-*` 槽位与组合行全部保留；`bundle/base`、`bundle/web-app` 的依赖表按并集处理（`dsh-sdkwork-oem` + `dsh-working-directory-context`，`ui-sdkwork-sidebar` 等 + `dsh-deepseek-chat-import`）。
* **CI 保持 fork 重组**：`.github/workflows/ci-windows.yml` 维持删除（作业在 `ci.yml`），`scripts/ci-workflow.spec.ts` 取 fork 侧以匹配 fork 的工作流集合。
* **冲突解决策略**：SDKWORK 自有文件取 fork，上游专有文件取上游，双方都改的文件按两方行为并集——例如 `apps/desktop/scripts/dev.ts`（fork 的 native 包就地构建 + 上游 app-cast helper 构建）、`prepare-dsh.ts`（fork 的 native-system 校验 + 上游 `verifyAppCastHelper` / `buildCuaAnimator`）、`ui-layout/stores.ts`（fork 的 `mode`/`panelMode` + 上游持久化 `rightbar`）、`HoverCard.tsx`（fork 的 `width` + 上游 `side`/`gap`/`surface`）、`client-ui-connectors`（取上游重写后的连接器页面：安装进度改为行内 `useState`、安装与打开动作走页面回调，语义覆盖 fork 原先的 store 侧 `installing` 面）、`client/tsdown.client.ts`（fork 的内联白名单含 `host-apiproxy` + 上游 `session-reference`）。
* **包迁移跟随上游**：`deepseek-chat-import` 从 `packages/experimental/` 迁到 `packages/account/`，fork 在 `ImportSessions.tsx` 的 `workspace.picker` FORK DIVERGENCE 注释一并搬入新位置；`ui-jobs` 的 `JobsSection` 由上游 `JobActivityViews` 取代（fork 在该文件只有一处等价书写差异）。

### 合并后校正（fork 面复原）

合并提交落地后先跑保真审计：上游独有改动 3447 个文件里 `DROPPED`（HEAD 退回 merge-base）**0**，合并提交内冲突标记 **0**、未解决索引条目 **0**，`HEAD..upstream/master` 为空（上游无未合入提交）。但「双方都改、却整份取了上游」的文件有 24 个，`fork-side-loss-audit` 把其中丢失的 fork 改动逐条列出；逐个回查后分三类收口：

* **真实 fork 能力丢失，已复原**：
  * `apps/desktop/scripts/prepare-runtime.ts`——以上游版为底，加回 `download:electron` 的有界重试（4 次、20s 递增退避；linux lane 的 `fetch failed` 不再直接打断整轮打包）与 `prepare:openmausbot` 阶段（由 `DSH_DESKTOP_OPENMAUSBOT_APP` 供给已构建 payload，否则按 pin 就地构建，`..._BUILD=0` 才显式跳过）。少了这个阶段，产出的安装包不含任何 Bot 应用，运行时只会报 `openmausbot: this build carries no application`。
  * `packages/client/ui-sidebar-documentpreview/tests/document-preview-license-bundle.client.spec.ts`——加回 fork 的 Windows 兼容：`pack` 输出兼容 pnpm 单对象与 npm 单元素数组两种形状，`tar` 在 Windows 上加 `--force-local`、tarball 路径转正斜杠（GNU tar 会把 `C:` 当远程主机）。
  * `packages/client/ui-plugin-manager/tests/browser-plugin.client.spec.tsx`——`panelInfo` 快照补回 fork `PanelInfo` 必需的 `selectedEntryId: null`（含 `selectPanel` 回调）。
* **上游重写已覆盖同一能力，取上游并逐条确认等价**：
  * `client-ui-connectors`：store、两个 spec 与 `mount.ts` 的无障碍面随上游（`hooks: { connectors, locale }`、`listBundles({ names })`、「正在安装…」收进页面行内 `useState`、安装与打开走 `PluginTabProps` 回调）。但 `ConnectorsTab` 的 props 保留 fork 的**可选回调 + `showPages`** 形态——上游把它写成 `PropsRuntime<'plugins.tab'>`（回调必填），而 fork 的 Markets 页把同一个组件画进自己的 `connectors.builtin` 座位，那里没有 Plugins 页可提供这些回调；缺省动作现在落到空实现，`showPages: false` 时行打开动作只走 Installed 页、不开 tab 自有页面。`browser-plugin.client.spec.ts` 的一处 `face.connectors` 改回 `face.hooks.connectors`。
  * `ShellBroker.cs`：上游删除该文件，但 fork 的「服务进程工作目录不得落在安装目录」契约由改写的 `SharedRuntime` 承接——`Process.Start(new ProcessStartInfo { WorkingDirectory = SharedDirectory(), … })` 与同一段注释仍在。
  * `QuestionComposer.tsx` 及 `ui-agent-preset` / `ui-user-questions` / `ui-sidebar-documentpreview` 的 spec：fork 侧差异只是去掉 `!` / `as` 断言，而这些区域已被上游整段重写（`submittedAnswer`、`answerBlockText`、追加草稿、面板选中态），按「纯断言 token 差异可取上游」处理；`text-preview.client.spec.tsx` 顶部那行 `WORKSPACE-PATH:allow-fixture` 注记没有回录（仓库内找不到该规则的实现，纯注释）。
  * `JobsSection.tsx` / 旧路径 `deepseek-chat-import` / `client-ui-environment` 等：上游删除或改名，审计确认无 `STILL-UPSTREAM` 残留。
* **手工合并残留（编译/类型检查抓出，已修）**——另有一类损坏不表现为「整份取上游」，而是两侧内容被拼在一起、各自都不完整：
  * `apps/desktop/scripts/package-target.ts`：`TARGETS` 里 `linux-x64` 重复出现（TS1117），删去误留的一行；上游把 `localMacOSPackageEnvironment` 改名为 `localUnsignedPackageEnvironment`，调用点与说明同步改名。
  * `apps/desktop/scripts/native-package-builds.mjs`：合并取了上游的精简版，fork 的 `dsh.native` 整条构建/校验链（`nativePackageBuildAt`、`nativePackageBuilds`、`buildNativePackage`、`buildNativePackages`、`verifyNativePackages`、`nativeDeclaration`）随上游删除一起消失；恢复 fork 版并并入上游新增的 Linux ELF64 架构判定（`matchingArchitecture`）。
  * `apps/desktop/scripts/dev.ts`：去掉上游带进来的未使用 `prepareDevelopmentState` 导入——fork 开发线的 home/userData 由 `selectDevelopmentHome` + `development-sdkwork-env` 自行派生。
  * `apps/desktop/scripts/desktop-upload-plan.ts`：按上游重构补回导出的 `validateDesktopUploadFiles`，`createDesktopUploadPlan` 改为调用它；同时接收上游的 Linux 分支（`desktopUpdatePayloadFilename`、AppImage 单文件产物、`delete metadata.packages`、test-nightly 约束）。目标表仍是 fork 的 `DesktopAutoUpdateTarget` 四项目。
  * `apps/desktop/scripts/retain-desktop-ci.ts`：删掉与本地实现重名的 `desktopReleasesRoot` 导入（`archive-desktop-ci.ts`、`publish-desktop-ci.ts` 与 `tests/retain-desktop-ci.spec.ts` 都按本地函数签名调用），Linux lane 通过 `validateDesktopUploadFiles` 校验并用 `verifyCopies` 复查副本。
  * `packages/host/apiproxy/src/api-proxy.ts`：上游删掉了投影注册表的 `restore` 折叠面与缓存服务的 `cachedSnapshot`，fork 的列表列与 detached 历史尾两处随之改到 `getProjectionsFromCache`（与 Host 自己的 `history/controller.ts` 一致），语义仍为「零日志加载、失败只降级」。

### 生成物与文档门禁收口（合并后完成）

* **生成物按合并后源码重跑**：`gen-cordis-catalog` 先补登记 `SERVICE_WALK_EXEMPTIONS.sdkworkTokenManager`（`packages/client/ui-sdkwork-iam/src/client/index.ts` 的浏览器全局 `AuthTokenManager`，由该包 README 持有），解除唯一一条 partition violation；再逐条重跑 `gen-cordis-catalog` / `gen-cordis-api` / `gen-client-catalog` / `gen-cordis-inspect-catalog` / `gen-config-catalog` / `gen-persistence-catalog` / `gen-module-graph` / `gen-doc-graphs` / `gen-tool-catalog` / `gen-third-party-notices` 全部通过。
* **此前提交的生成物丢掉了整个 fork 面**：合并时这些文件整份取了上游，`slot-catalog.ts` 与 `config-catalog.*` 里 `sdkwork` 行数为 0。重跑后 `slot-catalog.ts` 恢复 170 条 fork 槽位、`config-catalog.*` 恢复 142 处 fork 包记录（含 fork 独有的 `@deepseek-ai/dsh-birdcoder-account`），同时保留上游新增的 `dsh-exec-host` 一族与 `sdk-preset` 等条目——两侧并集由生成器从源码重算，不再依赖手工挑选。
* **`gen-tool-catalog` 的阻塞是构建残留，不是源码缺失**：上游删除了 `packages/experimental/tool-environment`，但未跟踪的 `lib/` 与 `node_modules/` 留在磁盘上，生成器的 `packages/*/tool-*` 完备性断言因此报「tool package(s) not in the boot manifest」。该目录已整体移到 `.workbuddy/tmp/orphan-build-residue/tool-environment-2026-12-12`（未删除），生成器随即通过，`docs/tool-catalog.*` 内容本已是最新、无改动。
* **双语配对**：1899 对全量校验一致；`ui-sdkwork-bot/README.i18n.yaml` 在补锚点后按 `--write` 重录该一对，再次全量校验通过。
* **文档链接门禁**：修掉两处悬空链接——`packages/client/AGENTS.md` 指向根 `AGENTS.md` 一个从不存在的章节，改指真正持有该契约的 `2026-12-07-sdkwork-token-manager-wiring` 记录；`packages/client/ui-sdkwork-bot/README.zh.md` 的目录用英文 slug 但正文是中文标题，按仓库既有写法（`ui-sdkwork-about` 等）给三个标题补 `<a id>` 显式锚点。剩余 6 条 `verify-md-links` 报警是合并前既有且属有意为之：4 条是上游 `.agents/notes` 引用 fork 主动删除的上游 CI workflow（`ci-python.yml`、`ci-windows.yml`、`release-publish.yml`、`release-vendor-publish.yml`，均登记在锚点 `deleted` 清单里），2 条是下面那条 `ctx.sessions` 章节缺失导致的锚点悬空。

### 合并后修复（第二轮：以 CI 静态门禁为探针的缺陷排查）

`pnpm run check:ci:static` 一次跑出 40 项失败。逐项回溯「是不是这次合并带来的」之后，真正属于合并引入、会影响产品与打包的 7 处已全部修掉：

* **90 个 fork 包版本漂移**：上游在发布提交里把 root 升到 `0.3.0-alpha.1`，并要求每个工作区包与其一致（上游 445 个 manifest 全部同版）。fork 自有包（`ui-sdkwork-*`、`host/sdkwork-*`、`client/runtime`、`birdcoder-account` 等）仍停在 `0.2.3-alpha.4`，导致 `check-workspace-constraints` 报 86 条、postinstall 的 peer 校验也连带失败。全部对齐到 root 版本，工作区 0 处不一致。
* **7 个上游已删除包的构建残留目录**：`packages/experimental/{client-ui-environment,deepseek-chat-import,environment,environment-local,environment-ssh,environment-ssh-config}`、`packages/fs/fs-env` 在 git 里已无文件，但磁盘上仍留着 `lib/`、`node_modules/`（合计 223 个文件），`verify-package-paths` 因此把 `packages/<group>/<pkg>` 判定为空包。整目录移到 `.workbuddy/tmp/orphan-build-residue/`（未删除），与上一轮 `tool-environment` 同一处理方式。
* **react 双副本**：上游把客户端清单从 `^18.2.0` 提到 `^19.3.1`，而 fork 的 override 只覆盖了 `^18.2.0` / `19.2.4` / `^19.3.1` 三种 specifier，catalog 里的 `^19.2.8` 无人接管，锁文件同时装出 `react@19.2.8` 与 `react@19.3.1`（`react-dom` 还有 peer 快照钉在 19.3.1），正是 fork 注释里警告的 TS2786 混合类型场景。按 fork 注释自己的约定（「上游升到 19 后跟随」）把 override 与 catalog 统一收敛到 **19.3.1**，`react` / `react-dom` 在锁文件里各只剩一个版本；`@types/react` 仍锁 19.2.18 / 19.2.5。
* **Python SDK 运行时缺 fork 工具**：`python/sdk-runtime` 的 164 个依赖里没有 `dsh-tool-sdkwork-deploy`、`dsh-tool-sdkwork-knowledge`，而 fork 的 cordis preset 把两者都列为插件——打包出的 Python SDK 会静默少两个工具。补入依赖后 `verify-runtime-closure` 报「5 agent presets 与 208 个工作区包构成闭包」。
* **持久化类型变更未登记**：fork 自己的 `f3cdd81ac7` 给持久化的 `model/selection` 加了可选 `name`（供应商侧显示名），但没写 `docs/persistence-changes` 记录，`verify-persistence-changes` 判为「unacknowledged」。用 `scripts/persistence-changes.ts --record 2026-12-12-model-selection-display-name --decision same-version` 生成了双语登记（含 schema 快照），现在 68 个 root 对 41 条历史记录一致。
* **三处类型等价漂移**：上游改了源码类型而文档块没跟进——`LlmAdapter.documentedModels()`（`docs/subsystems/llm-streaming.md`）、`SkillSummary.path` 的语义改成「技能目录或其指令文件」（`docs/subsystems/skills.md`）、`ModelSelection.name`（`docs/subsystems/core.md`）。补齐后 `.zh.md` 孪生块的逐字校验也需同步（配对要求代码块字节一致），645 个块与 52+3 篇文档全部对齐。
* **6 条悬空文档链接**：三篇上游过程记录（`2026-09-09-blacksmith-failover-leg`、`2026-11-27-windows-coverage-verdict`、`2026-12-02-pr-ci-job-concurrency`）各含中英一对，指向 fork 主动删除的 `ci-python.yml` / `ci-windows.yml`。改成等价的行内代码引用并注明「fork 保留单一 `ci.yml`」，链接门禁只剩 `ctx.sessions` 那 2 条。

### 仍属 fork 既有债务（不是这次合并引入，未改）

这些门禁在合并前的 fork 树上同样会红，改动面大、且不属「代码同步」范围，记录在此备查：

* **`verify-plugin-entry-exports` 257 条**、**`verify-export-jsdoc` 1021 条**：fork 自有插件大量从 `src/index.ts` 直出内部符号、且缺导出 JSDoc；上游规则要求插件入口只暴露插件对象。
* **`verify-doc-budgets`**：`AGENTS.md`（10659 词 / 上限 9800）、`docs/AGENTS.md`、`packages/AGENTS.md` 超字数上限；**`verify-md-wrap`** 命中 `.agents/notes` 里的硬换行段落。
* **`verify-default-product-isolation` 剩余条目**：`bundle/web-app` 把实验包 `@deepseek-ai/dsh-client-ui-connectors` 引进默认产品第二层的问题已在第五轮修复（见下）；其余条目要把该包从 `packages/experimental/` 提升为稳定路径，属结构调整。
* **`verify-client-route-resolution` 3 条**：`ui-sdkwork-markets` 两处、fork 自有 `ui-sidebar-browser` 一处的路径常量带前导斜杠。
* **`check-workspace-constraints` 剩余条目**：`ui-sdkwork-experts` 的 `files` 用 `lib/*.js` 而非显式清单、`apps/desktop-host` 多列一条 `cordis.patch.yml`；`dsh-web-app` 依赖实验包的问题已在第五轮修复（见下）。
* **`verify-plugin-locale-metadata` 近百条**：fork 插件没有 `locale/en.json`；**`verify-application-entrypoints` 3 条**：`birdcoder-app-deploy` 的 3 个 `.mjs` 缺少 application/build/test 分类；**`verify-cli-help`** 本机 `dsh acp --help` 因配置里过期 access token 写了诊断信息（环境问题，非代码问题）。

### 发布收口（第三轮：打包链、门禁与 pin）

前三轮只把「能编译、门禁能跑」收干净，真正打 tag 后一轮 6 个桌面 lane 与容器 bundle 全部在 `Install dependencies` 阶段失败，暴露的是发布链本身的缺陷：

* **`vitest.config.ts` 语法损坏**：上游合并把 `testingAliasList` 数组的闭合 `]` 吃掉，后面留了一段 merge 时并进来的死代码 `const testingAliases = {…}`（全仓无引用）。任何 `vitest` 调用都会直接语法错，也就是说合并后的树上单测根本跑不起来，前一轮「测试绿」的结论并未真正成立。补回 `]` 并删掉死常量。
* **消息中心仍用页码分页**：`PAGINATION_SPEC §3` 已改为游标分页，`ui-sdkwork-message-center` 的通知列表还发 `page=1..n`，服务端拒收 `page` 参数，于是除首次加载外每次都退回空收件箱。改为读取并回传 `pageInfo.nextCursor`：`hasMore` 只在服务端同时给出游标时为真，`loadMore` 只投递上次收到的游标、没有则保持不动，追加失败保留旧游标（不越过没读到的页），登出/未配置时清零；transport 在游标为 null 时整条省略该参数。120 个用例覆盖游标往返、`hasMore` 无游标、追加失败重试与空游标省略。
* **`ds-harness-remote` 的 peer 区间不认 0.3 线**：该插件是 gitlink，就地改它 `package.json` 只会让父仓 gitlink 变脏、换机即丢，正确落点是在子模块仓库 `sdkwork-ai/sdkwork-dsh-harness-remote` 提交 `2e674801`——10 个 `@deepseek-ai/dsh-*` peer 各补 `|| >=0.3.0-0 <0.4.0-0`（纯元数据，`dist/` 两件产物按原样跟随）。父仓前移 pin 到该提交并同步 `plugins/README.md` 的 Pin 段，`verify-ds-harness-remote` 恢复通过。
* **SDKWork 兄弟仓 pin 落后于锁文件（本轮打包失败的真因）**：29 个兄弟仓的 manifest pin 停在合并前的提交，而 `pnpm-lock.yaml` 是以本地 checkout（这些 checkout 全部等于各自 `origin/main`）重算的。runner 上 `setup-sdkwork-siblings` 按 pin 克隆后再 `pnpm install --frozen-lockfile`，于是比对出 `ERR_PNPM_OUTDATED_LOCKFILE`（首个报错是 `@sdkwork/mcp-app-sdk` 已从 `sdkwork-agents` 的 `apps` 子模块移除）。把 `scripts/sdkwork-sources.manifest.json` 与 `agent.workflow.json` 的 29 条 ref 双记录一起前移到各仓 `origin/main`：本地相对路径与 release 的 git 仓库依赖两侧看到的是同一批提交，`verify-sdkwork-dependencies`（含 `--online`）与冻结安装均通过。

### 安装目录占用修复（fork）

Windows 安装器以「整目录换名」替换应用（`$INSTDIR` → `$INSTDIR.old-{GUID}` → 新目录改回 `$INSTDIR`），所以升级要求安装目录里没有进程持有工作目录或打开的文件。12-09 的修复只把共享 Computer Use 服务的启动目录移出了安装树，而没有处理它自身持有的句柄：

* **共享服务的托管程序集一直占着安装目录**：`dsh-cua-windows.exe --shared-server` 按设计跨 Host 存活（最后一次连接后按连接超时闲置，最长十分钟），而 .NET Framework 加载器在整个服务生命周期内保持它从载荷目录加载的每个托管程序集（`CuaProtocol.dll`、`System.CommandLine.dll`、`System.Memory.dll`、附属资源等）的打开句柄；目录树内任一打开的文件都会让上级目录重命名以 Windows 错误 5 失败，所以「工作目录已在 `%LOCALAPPDATA%`」并不足以让升级通过。`NativeServer.Run` 还为了计算身份摘要而整段持有自身可执行文件的读取句柄。
* **退出与更新交接先停服务**：辅助程序新增 `--stop-shared-server`（连接管道、校验服务端运行的是本构建字节、结束进程并等待退出；无可停止对象时成功），桌面外壳在普通退出和安装交接两条路径上、宿主停止之后运行它并等待，安装器随后即可完成重命名。`NativeServer.Run` 计算摘要后立即关闭映像。
* **安装器不再被旧版遗留进程挡住**：替换目录之前，安装器调用 `window-frame.dll` 的新入口 `InstallerStopDirectoryProcesses`，结束可执行文件位于 `$INSTDIR` 内的应用自有进程（应用可执行文件除外，运行中的应用仍让安装停止），并把每个进程写入失败报告携带的操作日志。这样即使占用来自**没有**退出停止逻辑的旧构建，升级也能完成。
* **验证**：重新构建的辅助程序在自身副本中启动后，服务期间上级目录 `MoveFileExW` 返回 5，`--stop-shared-server` 约 0.24 秒退出 0，同一重命名成功；没有服务时再次执行退出 0。`apps/desktop/tests/computer-use-service.spec.ts` 覆盖退出时的调用与超时兜底。
* **A/B 实测**：同一占用者（从目标目录启动的 `cmd.exe` 副本）下，旧版安装脚本十次 `backup: Windows error: 32` 后退出 2；新版退出 0、结束占用者并记录 `stopped: …\holder.exe`。目录冒烟新增 `tree-holder` 用例，`first/upgrade/transient-lock/locked/locked-stage/missing-stage/restore-conflict/broken/cancelled` 全部通过。

### 发布门禁修复（第五轮：npm pack 与 dependency layout）

tag 重发前，`release.yml` 的 `Dependency layout` 与 `Pack npm tarballs` 两个 job 仍红，定位到三类可安全收口的依赖声明缺陷：

* **`dsh-client-ui-connectors` 进了默认产品第二层**：入口 `@deepseek-ai/dsh`（`apps/cli`）已把该实验包作为可选 bundle 直接依赖，第一层由 `OPTIONAL_BUNDLES` 白名单豁免；f3cdd81 又给 `bundle/web-app` 加了同一依赖，使安装后的依赖图从 `dsh → dsh-web-app → dsh-client-ui-connectors` 第二层重新发现它，触发 `verifyInstalledProductIsolation`。`web-app` 源码只通过 `cordis.patch.yml` 按名注入该插件、无静态 import，移除 `web-app/package.json` 的冗余依赖即可，入口仍按名提供插件，功能不变。同步移除 `pnpm-lock.yaml` 对应 importer 条目。
* **`ui-sdkwork-model-price-group` / `ui-sdkwork-search` 缺 devDependencies 声明**：两处 `src/client` 分别 `import type` 了 `@deepseek-ai/dsh-client-runtime/client` 与 `@sdkwork/sdk-common`，`verify-package-dependencies` 要求这类仅类型依赖以 `workspace:*` / `workspace:^` 显式声明在 devDependencies。按同类包约定补齐三者（`dsh-client-runtime` 用 `workspace:*`，`sdk-common` 用 `workspace:^`）并同步锁文件 importer，`verify-package-dependencies` 从 3 violation 降到 0（188 个包匹配发布策略）。
* **app-cast helper 在新 MSVC 下的硬错误**：tag 打包的 Windows lane 在编译窗口采集 helper 时，VS 2026（MSVC 14.52）把 WinRT 头文件间接引入的 `<experimental/coroutine>` 弃用升级成 `error C2338: STL1011`，`cl` 直接失败（12 个 build gate 已全绿，卡在 native helper）。helper 仍以 C++17 为目标，按微软给出的解法在 `app-cast/native/build.mjs` 的 `cl` 参数加 `/D_SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS`，不改上游/SDK 头文件。

### 合并后待收口

* **`docs/subsystems/session.md` 缺 `ctx.sessions` 章节**：fork 为解决 Client/Host 类型遮蔽，把 Host 的 `sessions: SessionStore` 声明从 `packages/core/session/src/index.ts` 移到了 `scripts/types/dsh-session-host-context`（客户端基座用 `types` 覆盖，Host 程序才加载它）。生成器的服务走查只扫 `packages/*/*/src/**`，因此看不到这条声明，`SessionStore` 章节与 `<a id="ctxsessions--sessionstore">` 锚点一并消失，正文里的交叉引用成了悬空链接（上游同页有该章节）。收口需要让生成器认识 `scripts/types/**` 的宿主声明（或为它提供一条可渲染的登记），属生成器改造，不在本次同步范围。
* **测试基线**：`scripts/verify-npm-install-layout.ts` 的 `MAX_RESOLUTION_WORK_UNITS` 保留 fork 预算（fork 包数更多），上游把测量值降到 `1_762_475`，需在 fork 的包集上重新测量；`apps/desktop/tests/prepare-runtime-patches.spec.ts` 的 `workspaceOnly` 计数随上游新增 `electron-updater` 补丁需复测。

### 重发校正（2026-12-13：镜像同步、专家身份与 int64 线格式）

首个 tag 运行（`ec1498a0`，run `49079625341`）的 6 个桌面 lane、2 个容器镜像与 Release 发布全部通过，31 个资产已上线；唯一红项是随后派发的 ModelScope 镜像同步。此后 main 追加 5 个提交，本次重发把它们一并纳入：

* **ModelScope 镜像同步 `ERR_PNPM_OUTDATED_LOCKFILE`**：`modelscope-sync.yml` 以 `submodules: false` 检出，`plugins/ds-harness-remote` 目录是空的，而锁文件登记了该 importer，`--frozen-lockfile` 因此判定「The lockfile records importers["plugins/ds-harness-remote"], but that project's directory has no package.json」。改为 `submodules: recursive` 并复用 `setup-sdkwork-siblings`，runner 与本地看到同一批 workspace 成员。
* **召唤专家以专家身份作答**：summon pin 现在同时接管 prompt 段与 runtime-context 快照的会话身份，「你是谁」类问题由被固定的专家回答，不再回落到根 agent lead。
* **int64/LONG 跨 JSON 边界一律十进制字符串（`API_SPEC §13.6`，v1）**：`AGENTS.md` 新增 `SDKWORK-INT64-WIRE-STANDARD` 块——OpenAPI 的 `int64` 必须是 `type: string` + `format: int64` + 十进制 `pattern` + `x-sdkwork-int64-string: true`，`type: integer, format: int64` 视为契约违规（生成的 TypeScript SDK 会产出 `number`，前端在 2^53 之后静默丢位，后端无法补救）。app SDK 的 `after` 游标参数已按此重生成。
* **`dsh-mcp-client` 范围放宽到 `^0.4`**：`plugins/sdkwork-mcp-connector` 的依赖声明与锁文件同步更新。
* **子模块 pin**：`ds-harness-remote` → `b70eb91e`、`sdkwork-OpenMausBot` → `5de107f4`，两者本轮都只含 int64 标准文档提交（前者 `AGENTS.md` 42 行、后者同类注记），不改变任何打包产物。`dsh-better-sidebar` 保持在 `v0.34.0-alpha.4`——上游 `0.35.1` 的 `engines.dsh` 与全部 peer 都要求 `>=0.3.0-rc.1`，与本次 `0.3.0-alpha.1` 线不兼容，升级须随 rc 线单独验证。
