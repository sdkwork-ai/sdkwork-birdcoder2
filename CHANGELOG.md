# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-rc.3（2026-12-16）

本版把 `deepseek-ai/deepseek-harness` 的 **0.3.0-rc.3 发布工作线**以真实 merge commit（非 squash，上游提交信息与注释原样保留）合入 fork，基底 `5cbf6b8d61`（`0.3.0-rc.2` 同步点）→ 上游 tip `d87fa15ef2`（`0.3.0-rc.3`，195 个非合并提交），合并提交 `43dde1b453`，1402 文件变更（+28264 −8779）；根 `package.json` 随上游到 `0.3.0-rc.3`，85 个 fork-only 成员版本同步对齐到 `0.3.0-rc.3`。

### 上游同步要点

* **Linux 桌面支持收敛（`6fb30036e1`、`3f68b580dd`、`912de0ee40`、`5d27d65184`、`03e4c42c89`）**：Linux AppImage 获得完整的 CLI 命令管理（安装/修复/移除、路径冲突与占用保护、移动后自动采纳同版本路径 `34079f90eb`）、Windows 与 Linux 共用应用/编辑顶栏菜单、Linux 自绘窗口按钮与全屏隐藏/恢复、Dock/Alt+F4/Ctrl+Q 统一走应用退出、Dock 退出与 Alt+F4 聚焦普通弹窗。Linux 托盘（`88a9917a33`）、深色窗口描边（`248fc7669c`、`6f8d34b1fc`）、欢迎页应用内关于弹窗（`4e46926fb9`）、AppImage 稳定 per-user 软链与桌面身份注册（`9e42110dc4`、`2734b7ab85`）、退出确认改为对可见窗口模态（`a5b4889885`、`8013d24639`）。
* **Linux 菜单与终端编辑（`7dfb4e125c`、`1abe9817ed`、`7c320ef133`）**：Linux 顶栏 Edit 改用原生 Copy 命令，终端聚焦时仅保留 Copy/Paste/Select All 且不向终端注入模拟按键；Linux 欢迎窗口 Ctrl+W 关闭语义与 macOS 菜单声明齐平。
* **插件槽位与 UI 扩展（`daa81220f0`、`11784cf39f`、`e4357e92db`、`1b7cc0b915`、`d7f299cdf8`）**：`ui-workspace` 新增 `sidebar.workspaces.header.action` 槽位；`ui-conversation` 支持插件标记 New Session 工作区控件；目录选择器可由 owner 自定义标题；连接器展示已选 server 数量并支持从 Kimi Code / ZCode 导入 MCP。
* **Session fork 存储语义（`e5d6e6ce96`、`fba0a98ef7`、`f0a1488d07`、`0aca34db6b`、`adc8554c03`）**：Session fork 改为基于父 Session 已存前缀与 continuation 落盘，JSONL 仅在读完父 fork 前缀后采纳子 writer；`session.fork` 与 `sidechat.fork` 共用一个 Host fork；只在已存事件处 fork，拒绝 cut 越过存储上界。
* **CUA / 回答超时 / 动画预览（`6ea9455a3d`、`c79e59dc25`、`25b5e3734a`、`3fb5598b54`、`d7e5df51d4`、`3f179c687d`、`67ccd1c659`、`d65a53f9ef`）**：user-questions 拆分阻塞等待与超时并强化过期竞态；CUA 审批支持可选阻塞超时（默认 30s 自动拒绝）；Computer Use 默认开启并有一次性 composer 首用提示与更新后的内置 skill；app-cast/CUA 预览新增 Windows/macOS 虚拟指针、透明 GPU overlay、后效渲染改为 Client 槽位、动画按单调时钟采样与主题轨迹强调色。
* **Telemetry / IM / 进度反馈（`3c36373959`、`424d1ab3a9`、`f7d9fd6dbd`、`4ed4fe5b48`、`8f52c1c48e` 等）**：`DSH_TELEMETRY_MODE` 统一选择 feedback/product 通道并在 Web 与 Desktop 共享 Host 属性；IM 引入 Thread-as-Chat、统一 `im/resolve-chat`、`im/send-markdown` 与出站发布管线；exec-host SSH 显示连接进度与日志、直接使用目标机 Node/ripgrep；工具多步执行期间共享简短进度。
* **聊天统计与构建/发布（`410402fbc6`、`fbca9f68af`、`f0e484b2ac`、`5039f20c6b`）**：composer 统计改读 Session projections 并清理废弃 token timing；vendor 包统一升级（cordis 4.2.1、cosmokit 1.10.1、element 0.3.2、im/core 5.0.2、schemastery 3.20.1 等）；CI 预览与审批评分展示修正；Windows CUA 输入保持与释放逻辑收敛。
* **其他修复**：macOS app-cast 子窗口与祖先预览复用/隐藏规则、Windows 指针窗口跟随、CUA 过夜与关闭清理；settings-models 推理等级 Off 可编辑；ui-schedule/agent-presets/chat 等文案与行为校准；`ui-chat` 测试与 catalog 快照按新 source 重算。

### fork 侧保留与适配

* **品牌与桌面文案不被覆盖**：`apps/desktop/src/locale.ts` 按语言合并 210 个键——保留 `BirdCoder` / `birdcoder` 品牌（关于、退出确认、托盘菜单、`Manage birdcoder Command…`、`~/.local/bin/birdcoder`），吸收上游新增的 AppImage/命令冲突/移动提示与窗口按钮（最小化/最大化/关闭）键；`README.md` / `README.zh.md` / `.i18n.yaml` 同步更新并重录配对；桌面命令安装、AppImage 注册与启动路径改为传入 `brand.desktop` 身份（`linux-command.ts`、`linux-appimage-entry.ts`、`main.ts`、`command-manager-entry.ts`），上游 `dsh` 默认值仅保留在测试直接调用路径，不再出现在用户可见文案。
* **fork 桌面行为保留**：所有平台 About 仍打开应用内 About 弹窗（`about-command.ts` / `ui-sdkwork-about`）；Windows+Linux 顶栏菜单、`caption-platform.ts` / `usesProductCaption`、托盘图标由 `apps/web/public/favicon.png` 派生的路径不变；桌面测试保留 fork 的 IAM 登录/退出流程用例与 Windows-only 命令入口断言，同时吸收上游 Linux 描边/全屏/命令管理用例；`expected/command-management-*.json` 六个语言/平台快照按合并后的品牌文案重新生成。
* **槽位与布局 API 双向保留**：`ui-workspace` 同时注册 fork 的 `sidebar.workspaces.rowMenus` 与上游的 `sidebar.workspaces.header.action`，`WorkspaceBrowserProps` 两者并存；`ui-layout` 保留 fork 的 `setSidebarVisible` / `setMode` / `openPanel` / `selectPanelSource` / `closePanel`，同时采用上游 `openRightbar(..., instant?)` / `closeRightbar(..., instant?)` 签名；`ui-sidebar-right`、`ui-workspace`、`ui-chat` 测试按合并后签名调整。
* **SDKWork 组件与品牌资产完整**：`packages/client/ui-sdkwork-*`、`packages/host/sdkwork-*`、`packages/bundle/sdkwork-*` 等 fork 包零删除；`BirdLogo` / `BirdWordmark` / `LoginPanel` / `boot-brand`、`EmptyHero` 的 `BirdLogo`、`favicon.png` 派生图标（`generate-icons` / `installer-brand` / `tray-icon`）全部保留；`Browser.module.css` 的 fork dockkit 规则块与上游新版 `.start/.failure/.sandboxWarning` 并存；子模块 `plugins/*` 工作区改动未纳入合并。
* **生成物重算与配对**：按合并后源码重跑 `gen-client-catalog`（`slot-catalog.ts`）、`gen-cordis-catalog`（含 `docs/subsystems/skills(.zh).md` 与 host `api-catalog.ts`）、`gen-cordis-inspect-catalog`（client `api-catalog.ts`）；重录 `apps/desktop/README`、`docs/capability-seams`、`app-boot`、`ui-conversation`、`ui-settings-account`、`client-ui-connectors` 六组双语配对记录。
* **版本族对齐**：451 个随上游到 `0.3.0-rc.3`，85 个 fork-only 成员由 `0.3.0-rc.2` 同步写到 `0.3.0-rc.3`，避免桌面/发布校验不一致。

### 合并审计

* **上游保真**：`upstream-merge-fidelity-audit` 报上游单边改动 1214 个文件中 1210 个与上游一致，`DROPPED 0`；相对 fork 父提交的 5 个删除均为上游本批自身删除（`STILL-UPSTREAM 0`）；冲突标记与未合并索引均为 0。
* **fork 侧丢失**：`fork-side-loss-audit` 报 4 个文件整取上游——`preload-menu.ts`、`preload-windows.ts`、`preload-windows.client.spec.ts`（fork 侧仅注释/命名与 Windows+Linux 测试适配，行为已由 fork 的 `preload-caption.ts` + `caption-platform.ts` 承接）、`chat-stats.client.spec.tsx`（fork 仅去掉非空断言，上游整文件重写且更严格）——均确认无功能丢失；`merge-removed-export-audit` 报上游移除导出 5 个、陈旧 import 0。
* **遗漏与美化差异**：`merge-omission-audit` 25 个待裁决路径全部落在品牌文案、槽位注释、合并后的槽位文档与 fork 自有 CI 工作流测试（`ci-release-selfhosted.spec.ts` 的 Windows/cua-helper 断言属 fork 已删除工作流口径）；`cosmetic-diff-audit` 仅 3 个文件为纯修饰差异，无 `as`/`!` 语义回退。
* **已知遗留**：本轮以合并完整性与品牌保真为先，暂未运行全量 `typecheck` / 单测 / 桌面六平台打包；合并后出现的类型或快照差异按既有「迭代修复—仅重跑失败 job」流程在后续提交收敛。

### 0.3.0-rc.3 发布修复

* **lockfile 与依赖收敛**：补写 `cua-animations` 的 react/react-dom override 后 specifier（`^19.3.1` → `19.3.1`）；为 `plugins/dsh-better-sidebar` 的精确 `@deepseek-ai/cordis@4.2.0` / `@deepseek-ai/cordis-plugin-include@1.2.0` 声明增加 workspace override（→ 4.2.1 / 1.2.1）并同步 lockfile；`pnpm install --frozen-lockfile` 恢复通过。
* **桌面 locale 完整恢复**：按 8 种语言（en/zh/ja/es/fr/de/ru/pt）重新合并 210 个键，恢复类型定义、`DESKTOP_DEFAULT_BRAND`、`brandMessages` 与 `dictionaries`，并采用上游 `cliCommandShadowed` 新文案与 fork 的 `birdcoder` 品牌替换。
* **typecheck 修复**：`main-startup.spec.ts` 合并 `commandLine` mock（`appendSwitch` + `getSwitchValue`）、恢复 `darwin`/`linux` 参数化菜单用例；`row-menus-plugin.client.spec.tsx` 补齐 `useHeaderActionCount`；`sdkwork-skillhub/routes.spec.ts` 的 zip 返回类型改为 `Uint8Array<ArrayBuffer>` 并标注 fetch mock 参数。
* **OEM 绑定回到 `birdcoder`**：按 `etc/oem/README.md` 重新 materialize `etc/topology/*.env`（10 个）与客户端 env（80 个），`check:oem-binding` 通过；`etc/oem/aidaxuesheng` 作为第二绑定保留。
* **子模块到最新**：`plugins/ds-harness-remote` → `8a3cbce`、`plugins/sdkwork-OpenMausBot` → `5f4e34181`（均为各自 origin 最新）。
