# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.4.1-alpha.2（2027-01-01）

本版把上游 `deepseek-ai/deepseek-harness` 从 `0.4.1-alpha.1`（`c66d0951286d8351e85186dc50d660ae2703ba4c`）同步到 `0.4.1-alpha.2`（`361c7c02f1`，`dsh-v0.4.1-alpha.2`，累计 380 个上游提交，完整保留上游提交历史、提交消息与注释），并在其上保留全部 SDKWork / BirdCoder 扩展能力：`ui-sdkwork-*` 客户端组件、`sdkwork-*` Host/Bundle 包、内置插件、IAM/OEM 品牌清单、BirdCoder 图标与标语、桌面端打包与发布车道均不受合并影响。全部 550 个 release 成员版本统一为 `0.4.1-alpha.2`。

### 上游同步要点（`c66d095128` → `361c7c02f1`，380 个提交）

* **新增功能**：右侧栏代码编辑器支持在预览中编辑 UTF-8 文本（未保存标记、保存中状态、失败提示与外部改动覆盖确认，新增 `workspace-files` 条件写入 `writeBytes`）；永久删除会话贯通 Workspace Controller API、会话菜单（危险项与确认弹窗）、会话所有者清理以及侧栏/搜索/最近视图过滤，关闭未使用的附会话时一并删除；对话输入框支持展开按钮与自适应高度/折叠稳定性；`web_search` 新增图片搜索并默认使用 DeepSeek Search API；聊天与 Markdown 远程图片经由显式 `hostId` 代理，并在执行主机确定前暂缓展示；Cordis 引入 Fiber 生命周期与 `Component` 类型、`ctx.get()` 服务定义位置修正、`ctx.use()` 替换已废弃的 `ctx.plugin()`，vendored Cordis/Cosmokit/Element/HMR/IM 等包升级至 4.3.1-alpha.3 系列。
* **体验优化**：消息气泡按可见文本拟合宽度并保留空白、单次范围测量长文本、画面内折叠批次不再启动行过渡；图片搜索结果与 `read_image` 图片可在折叠/展开的程序调用行内预览；Workspace Changes 复用私有 Git 索引并限定检查路径的 `git add`；移除会话后自动打开该 Workspace 的新会话页面；对话、代码查看器与时间线多轮交互与键盘细节打磨（Windows 下 `Ctrl+Shift+Z` 重做、输入法替换范围、停止归档弹窗描述与按钮可见性）。
* **问题修复**：修复 Windows 输入法选区替换与组合输入、Electron 关闭含 `beforeunload` 确认页面被静默拦截、CUA Windows 激活与 `ctx.use()` 迁移；`session-persistence-jsonl` 在关闭期间开始的 `session/flush` 正确收敛；`session-controller` 仅发布时间线最新一次释放；会话追加先校验候选事件再提交日志；HMR 配置刷新失败事件与根关闭期间的重组中断处理；PTC/CUA 图像结果类型、调度任务类型跨 SDK 共享，以及 Web 端图片搜索源、会话图片附件 id 匹配与纯文本模型图片提示等修复。
* **依赖与工具链**：编辑器 Lexical 升级到 `0.54.0`（补丁文件同步更名 `patches/lexical@0.54.0.patch`）；CI 在 Linux 与 Windows 通过既有作业预发布并复用 pnpm store 缓存；`ui-code-viewer`/`ui-primitives`/`ui-chat`/`ui-conversation` 样式与组件 catalog、日志与持久化文档随源码重新生成。

### 本轮 Fork 合并与保留

* **品牌与自有组件**：完整保留 BirdCoder 图标、标语、`BirdLogo`/`BirdWordmark`/`LoginPanel`、OEM 品牌清单（`birdcoder.com`）与 `apps/web/public/favicon.png` 规范；合并时维护 fork 自有 `ui-sdkwork-*`、`sdkwork-*`、内置插件、模式栏、桌面包与发布脚本。
* **冲突解决**：逐项双向合并全部冲突——桌面 `main.ts` 在保留 fork `usesProductCaption` 条件的同时吸收 `will-prevent-unload`；`vendor/hmr` 与 `boot/hmr` 采用上游 `Component` 事件类型并保留 fork 的 `hmr/config-update-failed` 事件；`HoverCard` 合并 fork `width` 与上游 `above` 偏好；`ui-workspace` 导航合并 fork 文本文件读写与上游 `clearMissingMain`/`leaveMain`；`ui-sidebar-right` 服务注册统一迁移到 `ctx[ClientContext.services].provide()` 并保留 guide pins；`runtime-patch-policy` 采用上游 `lexical@0.54.0` 与 fork 的 Markdown 补丁说明；测试冲突统一采用上游新生命周期的 `await fiber` 与新增断言，同时保留 fork 去掉非空断言与 React 19 类型适配的风格；`ci.yml` 合并上游动态覆盖率分片并将 Windows pnpm store 缓存步骤移植到 fork 的 `windows-*` 任务，继续保留删除 `ci-windows.yml`/`ci-python.yml` 的 fork 决策。
* **会话菜单删除接线**：fork 的 `ui-sdkwork-workspace-row-menus` 会话行菜单补接上游新增的「删除会话」危险项（仅在 Host 会话存储支持删除且访问允许 `workspace/deleteSession` 时显示），回调经 `ui-workspace` 的 `requestSessionDelete` 唤起同一确认弹窗，并同步中英文菜单文案、包文档与 e2e 期望。
* **版本族、依赖与 submodule**：92 个 fork 自有 manifest 与上游成员统一为 `0.4.1-alpha.2`（`verify-version-sync` 550 项全绿）；`pnpm-lock.yaml` 按合并后的 workspace 重新计算；`scripts/sdkwork-sources.manifest.json` 与 `agent.workflow.json` 同步推进全部 44 个 SDKWork sibling pin（41 个 pnpm workspace 兄弟库与 3 个 Rust 兄弟库）到各自远端 `main` 最新提交；`plugins/ds-harness-remote`、`plugins/sdkwork-OpenMausBot` 子模块 gitlink 同步推进到各自 `origin/main` 最新提交（含 OEM 原生身份与 Open Libs 规范对齐），`plugins/dsh-better-sidebar`、`plugins/dsh-ui-usage-billing` 保持远端最新 pin。
* **同步核验**：核对 upstream `dsh-v0.4.1-alpha.2` 变更，确认代码编辑、会话删除、输入框展开、图片搜索与远程图片代理、消息气泡拟合、Cordis Fiber/Component 迁移、Lexical 0.54、Windows IME/CUA 修复等核心能力均已合入；本轮只更新当前版本 changelog，不叠加历史版本条目。
* **Fork 功能补充**：知识库搜索支持 OKF 知识空间答案归属与告警提示（`tool-sdkwork-knowledge` + `ui-sdkwork-knowledge` 卡片渲染、空间列表分页修复及配套测试）；桌面打包 pnpm 改由宿主 Node 24 运行；新增 `pnpm run prod` 云端在线开发部署脚本；仓库与相关子模块同步 Open Libs 集成规范。
