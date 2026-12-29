# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.4.1-alpha.1（2026-12-30）

本版把上游 `deepseek-ai/deepseek-harness` 从 `0.4.0-rc.1`（`a27af8b272`）同步到 `0.4.1-alpha.1`（`c66d0951286d8351e85186dc50d660ae2703ba4c`，`dsh-v0.4.1-alpha.1`，累计 356 个上游提交，完整保留上游提交历史、提交消息与注释），并在其上保留全部 SDKWork / BirdCoder 扩展能力：`ui-sdkwork-*` 客户端组件、`sdkwork-*` Host/Bundle 包、内置插件、IAM/OEM 品牌清单、BirdCoder 图标与标语、桌面端打包与发布车道均不受合并影响。全部 549 个 release 成员版本统一为 `0.4.1-alpha.1`。

### 上游同步要点（`a27af8b272` → `c66d095128`，356 个提交）

* **新增功能**：自动权限审查模式升级，提升判断准确性并降低打扰；五种会话模式简化为智能体模式，聊天模式与传统模式可在高级设置中单独开关。
* **体验优化**：对话 Markdown 排版收紧标题/链接/段落间距并改进嵌套列表缩进；对话失败提示改为按错误码显示本地化原因、原始错误收进可展开详情（`failure-copy` 与 `message.failure*` 失败字典）；子智能体支持按提供方选择模型、单独授权父模型并锁定默认项；Computer Use 支持按 Agent 预设维度开关，极简模式默认不提供；侧栏普通文本预览改用代码查看器并支持文件内查找、复制与行号定位。
* **问题修复**：修复空闲且已有保留队列时发送新消息错显为对话气泡；修复低版本会话迁移保留权限预设、沙箱模式与审批策略；修复窄标题栏隐藏会话预设标签与「引用文本」悬浮胶囊被选中；修复 Windows Computer Use 静止窗口误报 `WINDOW_CHANGED`、桌面端后台输入抢占主窗口焦点、Windows 在安装目录内添加工作区缺少二次确认；修复 Linux AppImage `workspace-write` 沙箱子进程启动与 Python SDK Landlock 沙箱。
* **Cordis 与运行时**：Cordis 包名称解析支持 `cordis` 与 `@deepseek-ai/cordis` 重定向到同一模块实例；同步 `ctx.use()` 替代 `ctx.plugin()`、生命周期 `id` / `isLive` / `isReady` / `isDisposed`、`FiberError` 替代 `CordisError`、`ctx.serial()` / `ctx.bail()` 终止判断与 `fiber.signal` 时机调整；Bash 与 PowerShell 共用 `@deepseek-ai/dsh-shell-local` 单次命令生命周期；`writeText` / `writeBytes` 要求显式 `FsWriteOptions` 创建模式，SSH 升级到协议 4；`pi-ai` 适配器与 OAR 运行时升级至 1.12.0。
* **接口与插件**：`deepseekAccount` 分拆通知与聊天记录导出接口；`ctx.agentPresets.recompose()` 改为 `ctx.agentPresets.select(agent, id)`；工具调用界面新增 `tool.call.annotation` 附属位；实验性插件分组添加会话搜索插件。

### 本轮 Fork 合并与保留

* **品牌与自有组件**：保留 BirdCoder 图标、标语、`BirdLogo`/`BirdWordmark`/`LoginPanel`、OEM 品牌清单与 `apps/web/public/favicon.png` 规范；本轮上游删除的 Creator 模式预设与 fork 品牌文案合并时采用上游新会话模式文案，BirdCoder 品牌标识不受影响。
* **冲突解决**：逐项双向合并全部冲突文件——上游删除而 fork 修改的 `ci-windows.yml`、`ci-python.yml`、`release-publish.yml`、`release-vendor-publish.yml` 及两个 `cordis.patch.yml` 按 fork 决策处理；workflow 保留 fork 的 `setup-sdkwork-siblings`、`container-release.yml` 与全部 SDKWork 环境变量，同时吸收上游 `upload-results` 与 `fetch-depth: 1`；`dev.ts` 保留 fork 的 SDKWork 多车道启动与 Windows 本地暂存 Electron 镜像，并集成上游 `prepareDevelopmentElectron` 焦点补丁与 `prepareDevelopmentApp` 的 `arch` 参数；`AppFrame.tsx` 同时保留 fork 的 `mode.page` 模式栏与 React 19 `inert` 布尔写法、上游的 `windowsSidebarWidth` 与 `markCollapsedCaption`；`MessageItem.tsx` 与 `locale.ts` 合并 fork 的凭据修复座位/充值手势与上游的本地化失败文案和折叠详情；`ui-model-selection`、`ConversationRoot.module.css`、`remote-default-responses.ts`、`publish.ts` 与 `ci-workflow.spec.ts` 均取双向并集；`api-catalog.ts`、`slot-catalog.ts`、`pnpm-lock.yaml` 按合并后的源码与上游版本重新生成/对齐。
* **版本族与 submodule**：全部 549 个 released manifest（含 92 个 fork 自有包/应用）统一为 `0.4.1-alpha.1`，`verify-version-sync` 全绿；submodule 与各自远端 `main` 对齐并更新 gitlink。
* **同步核验**：上游 356 个提交的消息与注释保持原样进入合并历史；核对 upstream `dsh-v0.4.1-alpha.1` release notes，核心能力（自动权限审查、会话模式简化、本地化失败详情、子智能体模型选择、Cordis `ctx.use()` 生命周期迁移、`pi-ai` 1.12.0、桌面与 Linux 沙箱修复）均已合入；本轮只更新当前版本 changelog，不叠加历史版本条目。
* **合并后回归补齐**：`deepseek-account` 对齐上游 `bizApiOrigins` / `authorize` / `parseApiResponse` 与 `deepseekAuth` 凭据源，同时补齐 fork OEM hosted `applicationOrigins` 经 TLS 代理回调的路由接受规则（保留上游对不可信 Host 与跨监听器的拒绝），并移除上游清理后遗留的无用字段；重新物化全端 BirdCoder OEM 环境文件与发布打包脚本，同步当前版本 changelog。
