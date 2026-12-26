# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.4.0-alpha.1（2026-12-24）

本版把上游 `deepseek-ai/deepseek-harness` 从 `0.3.0-rc.4`（`9e7a095561`）同步到 `0.4.0-alpha.1`（`e018ed8b99`，`dsh-v0.4.0-alpha.1`，累计 593 个上游提交，完整保留上游提交历史、提交消息与注释），并在其上保留全部 SDKWork / BirdCoder 扩展能力：`ui-sdkwork-*` 客户端组件、`sdkwork-*` Host/Bundle 包、内置插件、IAM/OEM 品牌清单、BirdCoder 图标与标语、桌面端打包与发布车道均不受合并影响。全部 release 成员版本统一为 `0.4.0-alpha.1`。

### 上游同步要点

* **LLM 与辅助模型**：`llm-pi-ai` 升级到 pi-ai 1.11.0；`llm-deepseek` 在 finish 块记录响应标识与请求/链路标识；辅助模型支持在 profile YAML 中配置共享与按任务的模型，并新增自动路由预览、按任务隔离的 Loader 行与待定检查共享；标题/翻译等辅助任务默认保持最低 effort。
* **压缩（compaction）**：检查点改为替换全部已应答历史并引用近期对话，新增 `quotePosition`、`includeFailedToolCalls` 与按单次调用指定预算；摘要请求放不下时缩小后重试、连续失败后暂停；引用块按文本记录工具调用与结果并移到摘要之后。
* **会话与 Agent Loop**：新增 `agent.wake`、`session/resumeQueue` 与队列恢复动作（InputBar 主继续按钮）；`agent/request-finish` 载荷重构并抽出 `RequestFinishPayload`；会话持久化跳过 `.dsh-mkdir-*` 暂存目录并容忍项目目录消失；工作目录读取改经 Sessions 服务与投影订阅。
* **客户端与界面**：抽出只读 CodeMirror 的 `ui-code-viewer` 并成为侧栏代码预览唯一实现，统一 diff 高亮与查找/替换行为；PDF 预览改用 PDF.js viewer 组件并新增损坏页提示；`ui-chat` 默认折叠中间回复；插件管理器错误提示与侧栏滚动修复；文档预览包整体重构（`viewer.ts`、`PageNotice`、`WarningNotice`）。
* **桌面端**：新增凭据文档损坏恢复对话框（以“重置并重启”为主按钮，保留备份、重启后一次性提示）；启动时持久化更新通道；更新 feed 读取重试与发布收尾修复；macOS 安装包只随附目标架构的 CUA helper。
* **CUA**：macOS/Windows 支持相对鼠标移动与窗口/系统输入路由，按 provider 启用用户模拟并统计输入量，审批后聚焦/激活目标窗口。
* **工具与 PTC**：PTC 支持嵌套 sandbox 参数省略与升级继承；移除已废弃的 `agent-tool-presentation` 选择器包；系统提示词工具顺序校验移入服务层；pwsh 与后台任务结果修复。
* **Review Workbench**：新增独立的 PR/Stack 评审生成、文件夹树、按评审人过滤、连续文件视图与 review-workbench 工作流。
* **凭据与启动**：`app-boot` 启动要求凭据入口存在；凭据文档拒绝信息不再泄露文档文本；覆盖全部文档恢复分支。
* **破坏性变更**：移除子代理结构化输出协议（`subagent`）；移除 `agent-tool-presentation` 包。
* **CI**：`master` 校验与定时 standby 演练拆分（新增 `ci-standby.yml`），每次 push 独立调度不再互相取消，并发组按调用方与平台隔离。

### Fork 合并与保留

* **服务键重命名适配**：采用上游新的 Cordis 服务键（`remote:workspace`、`remote:session`、`remote:directoryPicker`、`connection:authentication`、`uiSession:sessionStatus`），并保留 fork 追加的注入与 `authenticationRegistry` 内部读取。
* **桌面端恢复对话框**：把 fork 的 profile 占用（`profile-in-use`，仅“退出/重启”）合并进上游新的 `RecoveryKind` / `recoveryChoices` 结构；欢迎页保留 fork 的 `LoginPanel` 布局，同时接入上游的 `credentials-reset` 一次性提示。
* **LLM 合并**：`llm-deepseek` 保留 fork 的截断工具参数按 `max-tokens` 结算逻辑，并叠加响应 `identity` 字段；`llm-pi-ai` 保留 relay compat / vendor code 与 `harnessApiKeyAuth` 抽取，同时跟进 pi-ai 1.11.0。
* **构建与测试**：`tsdown.client.ts` 的 `INLINE_SAFE` 取上游正则与 fork 额外入口（`host-apiproxy`、`client-sdkwork-office`、`sdkwork-skillhub/shared`、插件管理器 `source` 等）的并集；`base.spec.ts` 同时保留 OEM 配置测试与上游辅助模型测试；`session-persistence-jsonl` 同时保留 fork 的 `migrationQueue` 与上游的 `deletionOwner`；`locale.ts` 采用上游新增的凭据恢复文案并保留 BirdCoder 产品名。
* **生成物与记录**：重新生成持久化目录/schema、Host/Client Cordis 目录与客户端 slot 目录、文档图谱与双语配对记录；在 `gen-cordis-catalog` 中为 fork 的 `sdkwork-capability/*` 事件补充类型链接豁免与事件域页面映射；按合并后的 workspace 重新生成 `pnpm-lock.yaml`。
* **版本族与锚点**：86 个仅 fork 存在的 release 成员同步到 `0.4.0-alpha.1`；上游同步锚点推进到 `e018ed8b99`（最新上游 tag `dsh-v0.4.0-alpha.1`）。
* **发布与依赖门禁**：通用发布脚本 `scripts/workflow_release_packages.mjs`（`pnpm run release:workflow`）支持按 `package.json` 版本自动打 tag、仅重建失败的 desktop 目标并复用绿色平台与容器产物（`repair-targets`）、仅重跑失败的后置任务，以及本地构建与 `pnpm dsh web` 启动预检；submodule pin 更新至最新远端分支（`ds-harness-remote`、`dsh-better-sidebar 0.36.0`），远程插件开放 peer 范围兼容 `0.4.0-alpha.1` 预发布基线判定。

### 上游增量同步（`c6539ebc89` → `e018ed8b99`，144 个提交）

* **工作区与会话环境（project-env-model）**：新增 `session-environment` 包，Session 在加入工作区时记录并按 id 跟随环境，`environment/change` 事件按 id 命名环境；工作区改由 id 标识（schedules、webhooks、renames），每个工作区拥有默认环境与资源目录；新增客户端「编辑工作区」对话框（名称与目录），支持按目录查找多个工作区；`workspace-controller` 的 View 同时按环境记录日期。
* **辅助模型与模型选择**：插件页可配置辅助模型默认项与按任务覆盖，主/辅助模型成对展示、下拉菜单选择并支持按修订保存与加载失败恢复；Host catalog 提供自动辅助选择预览与每个槽位的推理策略；`pickerGroups` 保留提供方声明的 effort 顺序，连接 WebSocket 发送支持二进制载荷。
* **输出上限与压缩（compaction）**：`fitOutputCap` 下沉到 `LlmRuntime`，请求在窗口内放不下输出上限时调低上限，`max-tokens` 截断补救改在 `agent/request-finish` 判定并去掉 `LlmFailure.cutAtMaxTokens`；输出上限估算函数改为内部实现，调低后的上限随 `max-tokens` 结束原因带出；监听器只处理本实例范围内 Agent 的请求。
* **Agent / Jobs / Cordis**：新增 jobs 解除挂接生命周期与前台命令隐藏、Session 面板显示任务描述；简化 pause 事件与 `agent/paused`，移除 `agentCarrier` 导出；Cordis 监听器选项改为对象形式并同步 vendored Core，补充升级指南；`subagent` 移除 `parentAgentOptionsForDelegation` 并以 Zod 校验持久化子描述符。
* **CUA 与动画提示**：新增窗口边框提示 pill 与 Agent 暂停状态事件、250ms 边框/胶囊调色板渐变、10 秒自动隐藏、紧凑短文案与低断点；macOS/Windows 使用首选键名并限制别名与引导文案，Windows 冻结 hint 资源；macOS 提示用 `CAShapeLayer`/`CATextLayer` 渲染。
* **桌面端与 Windows ARM64**：新增 Windows ARM64 原生打包与更新车道，Windows x64/arm64 工作流拆分，按目标架构选择 pnpm 运行时包并限定安装器路径；接受任意 Windows 构建主机，打包前清理全部 CUA helper CPU；显式 `DSH_DESKTOP_TARGET_ARCH` 选择运行时目录。
* **界面与插件**：`ui-session-panel` 文件夹树末行样式重绘；Forge 以 Git 分支字形绘制分支与 worktree；加号菜单关闭后原位恢复焦点；插件推荐只列出 Plugins 页面实际列出的插件；俄语 UI 文案与插件描述修正。
* **持久化与文档**：新增 `environment/change`、`max-tokens-lowered-cap` 持久化变更记录与快照，刷新 Session 格式参考类型计数；新增 `v0.4.0-alpha.1` 升级指南（agent-carrier、cordis-event-options、job-registry-detach、subagent-parent-options、workspace-client-environments、workspace-environment、workspace-identity-by-id）与 Web Agent GUI 反馈回路复盘。
* **Vendor 发布**：cordis 4.2.2-alpha.3、cosmokit 1.10.2-alpha.3 等 19 个 vendored 包发布到 `alpha.3`。

### 本轮 Fork 合并与保留

* **品牌与自有组件**：保留 BirdCoder 图标、标语、`BirdLogo`/`BirdWordmark`/`LoginPanel`、OEM 品牌清单与 `apps/web/public/favicon.png` 规范；上游新增的 DeepSeek 鱼/鲸 SVG、upstream wordmark、上游 CI 拆分文件与 `dsh` CLI 垫片继续按 anchor 的 `deletedByFork` 决策不引入；安装程序俄语等文案保留 `{product}` 品牌占位符与 BirdCoder 命名。
* **冲突合并**：54 个冲突文件逐项双向合并——桌面打包脚本在保留 `DSH_DESKTOP_BUILD_ROOT`、OEM 品牌上下文、六目标发布（含 `linux-arm64`）、无签名发布与 `perUser` 安装模式的前提下吸收上游 Windows ARM64 与 `toolchainEnv` 架构选择；`ui-model-selection` 采用上游 `pickerGroups` 并保留 BirdCoder 提供方优先、`!mobile` 搜索隐藏与登录态提示；`ui-workspace` 同时保留 fork 的 `layout` 跳转与 `requestWorkspaceAction` 以及上游的 `requestProjectEdit`；`workspace-controller` 保留 fork 的 `ClientConnectionRpc` 并叠加环境资源能力；`tsdown.client.ts` 的 `INLINE_SAFE` 取上游 `catalog` 与 fork 额外入口的并集；俄语字典采用上游译文并恢复 fork 专有键与 BirdCoder 品牌词。
* **生成物与配对记录**：重跑 `gen-client-catalog` 与 `gen-cordis-catalog`，并用 `verify-translation-pairing --write` 重算合并后 11 组双语配对记录；`scripts/primary-runtime/prepare.ts` 采用上游 `win-` 前缀与架构校验，保留仓库依赖 pin 的 fork 侧配置。
* **破坏性变更适配**：`apiproxy` 改用 `workspaceRegistry.environments.mainDirectory(defaultEnvironmentId)` 投影 Workspace 路径；`ui-sdkwork-experts` 按上游 `subagent-parent-options` 指南移除已删除的 `parentAgentOptionsForDelegation` 导入并在本地复刻读取逻辑；`ui-workspace` 行菜单重命名接入上游「编辑工作区」对话框；桌面上传计划把 `linux-arm64` 收敛到 auto-update 五目标之外并去掉 `package-target.ts` 重复键；补齐俄语字典新键、Client 类型工程循环引用与测试 fixture 的 `defaultEnvironmentId`。
* **发布脚本**：`scripts/workflow_release_packages.mjs` 新增 `--refresh-tag`（同版本重发布保留本地审计 tag 并移动远端 tag 到已 push 的 main）、`--repair-only`（不移 tag 只修失败 lane）、失败桌面作业自动重试 2 次与本地构建日志落盘；ModelScope 镜像改为 `MODELSCOPE_SYNC_ENABLED=true` 显式 opt-in，默认不自动同步。`container-release.yml` 支持 `repair-desktop-runs` 按目标复用不同 run 的绿色产物并从 main dispatch 修复版本 tag release，避免 runner 侧取消导致已成功目标重复打包。`apps/desktop/scripts/prepare-runtime.ts` 的 Windows Electron 探针改用 `createRequire`；`@sdkwork/cloudrouter-open-sdk` 本地 pinned 优先、CI 相对 sibling 兜底。通用 OEM 发布入口一次调用即可完成本地构建/Web 启动验证、全平台打包跟踪、仅重跑失败作业、当前版本 release notes 校验与保留最近 10 个 release。
* **文件选择器与能力扩展**：`ui-sdkwork-capabilities` 新增 `FilePickerDialog`、`filePickerStore`、`fileSources` 及本地化与测试，打通 `ui-sdkwork-drive` 文件列表与 `ui-sdkwork-knowledge` 知识目录来源；`sdkwork-OpenMausBot` 等子模块同步至远端最新。
* **同步锚点**：上游同步锚点保持 `e018ed8b99`（最新上游 tag `dsh-v0.4.0-alpha.1`），上游 `master` 无新提交；本轮只更新当前版本 changelog，不叠加历史版本条目，当前 release tag `birdcoder-v0.4.0-alpha.1` 不变。
