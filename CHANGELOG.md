# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.3.0-rc.4（2026-12-18）

本版把 `deepseek-ai/deepseek-harness` 的 **0.3.0-rc.4 发布工作线**以真实 merge commit（非 squash，上游提交信息与注释原样保留）合入 fork，基底 `d87fa15ef2`（`0.3.0-rc.3` 同步点）→ 上游 tip `9e7a095561`（`0.3.0-rc.4`，73 个提交），合并提交 `171577072f`，相对 fork 父提交 2479 文件变更（+53463 −92287）；根 `package.json` 随上游到 `0.3.0-rc.4`，85 个 fork-only 成员版本同步对齐到 `0.3.0-rc.4`（444 个上游成员随上游到 `0.3.0-rc.4`）。

### 上游同步要点

* **执行主机策略与允许主机（`dfafee5fa3`、`dc07fc3f13`、`832c0d3a4f`、`f7eb6fa60f`、`15ea6f1ffc`、`4c046f5b77`、`ff7fcc96fe`、`43c7cca3ed`、`a1aeb8c731`、`607efd66ae`、`ddf57c3c1f`、`6fe41798d1`、`4fd1d53ba3`、`f5cd4c0f9d`、`906ca38355`）**：Session 可记录允许使用的执行主机（`tool-exec-host` → `exec-host-policy`），工具调用按允许主机限制并在越界时给出主机提示；子代理在父 Session 的执行主机上启动本地子代理；仅当 Session 位于 worktree 时拒绝其执行主机；执行主机策略文档与生成目录同步更新。
* **远程工作区文件夹（`a254622122`、`97baf90c63`、`099ca74356`、`1c71852b96`、`f36597a3b1`、`1008a86133`、`7a8ec8a571`）**：侧栏标题栏可添加其他机器上的文件夹，共享地球字形标题动作，连接对话框本地化，失败文件夹与打开尝试保留在添加流程中；`@` 文件候选与 `@` 路径解析按选定执行主机目录读取，`workingDirectory.ensure` 后重新检查执行主机（`0949109fcf`、`92f01b1cc8`、`9f668795a2`、`b5bd03d4f3`）。
* **Installed Plugins 工作区与 Connectors（`1cb475cb40`、`2c4419408e`、`b51c10f5b3`、`c3c60ebf86`、`0444326488`、`d79ca06d13`、`a272f10ba2`）**：插件管理 Installed 工作区重做并集成 Connectors 分区，My Plugins 侧栏可拖拽至 320px，升级后聚焦新插件并记住导航状态，去掉与全局不一致的拖拽把手描边；连接器新增 Antigravity MCP 导入源与滑块式来源切换，键盘焦点来源按钮保持可见（`64f6161e16`、`549f2b1da8`、`dd89c81370`、`1d94bf13c8`、`da6c682dcf`、`6956e7b674`、`45c7f1cb91`、`8cc60049e7`）。
* **工具集精简（`cfe24186a1`）**：移除 workflow 与 Ralph 工具（`packages/workflow/*`、`tool-ralph` 整体删除），工具目录与技能文档同步收敛。
* **共享包编译与类型工程（`6c323533c0`、`c424b200ca`、`20553a6a52`、`a0a5d0b15a`、`a303ddbb7f`、`8de0897840`）**：共享包改为通过各自 Host 与 Client 项目编译（拆分 `tsconfig.host.json` / `tsconfig.client.json`），共享声明与 boot 辅助函数迁移不改编译器项目；API 统一改用声明的服务类型与字面量 bundle 名；会话历史统一经 `session/events` 读取；长注释扫描与模块摘要链接整理。
* **界面与交互（`7ce6b48f36`、`d79ca06d13`、`0444326488`）**：开启智能体团队协作时模型按钮显示 Team 图标；插件侧栏金色快照与语音输入导航记忆期望刷新。
* **桌面、发布与 CI（`e8fe7c1f3b`、`61deb21272`、`6468a9c4ae`、`0b0fec5e2e`、`e993e12c6e`、`40a8f420f6`、`22a4c542a4`、`9822a819ba`、`8cf7820f06`、`d775c59e6c`、`8039a8d2a7`、`140960b16a`、`22a53e17f6`、`9e7a095561`）**：Linux AppImage 开启生产构建与渠道发布，补充 Linux 发布预设与网站上传指引；CI 保留待处理的 macOS 桌面与 CUA helper 构建；修复 `@` 引用远程路径、macOS 包队列与插件管理升级跳转；bash 工具回移可选运行时描述；发布 `0.3.0-rc.4`。

### fork 侧保留与适配

* **品牌与 SDKWork 组件完整**：`packages/client/ui-sdkwork-*`、`packages/host/sdkwork-*`、`packages/bundle/sdkwork-*` 等 fork 包零删除（tracked sdkwork 路径 4365 → 4365）；`BirdLogo` / `BirdWordmark` / `LoginPanel` / `boot-brand`、`favicon.png` 派生图标、桌面品牌文案与安装器品牌资产全部保留；`verify` 品牌契约检查通过。
* **连接器内置视图保留**：上游在 Installed Plugins 重做中删除了独立 `ConnectorPage.tsx`、`ConnectorsTab.tsx`、`ConnectorsTab.module.css`，fork 按 `keptByFork` 决策保留并在新控制器（`CustomServersController`、overlay 打开器、`plugins.section.detail` / `shell.overlay` 注册）之上重写 `ConnectorsTab.tsx`，保留 `connectors.builtin` 槽位、内置连接器页、自定义 server 行与内联编辑器；`ConnectorPage` 仍由 `mount.ts` 在 fork 内置视图下渲染。
* **模型选择器工厂与 Team 图标并存**：`ModelSelect.tsx` 保留 fork 的 `ModelPicker` 可复用工厂与 `afterModel` / `details` / `detail.flyout` 槽位，同时吸收上游 `conversation.input.model.teamIcon` 扩展（`ModelTeamIconOwner`、`renderTeamIcon`、`teamEnabled` 投影），`ModelSelect` 包装层负责槽位渲染并传给工厂；README 双语同步（fork provider 顺序 + 上游 Team icon 段落）并重录配对。
* **专家/市场召唤体验（fork 更新）**：专家与专家团召唤 chip 改为渲染在 composer 工具行 `conversation.input.left`（权限控件右侧），新增 `SummonToast` 失败提示、composer 聚焦与召唤写入串行化；`summon-binding.ts`、`ui-sdkwork-experts` / `ui-sdkwork-markets` README 与 `.agents/notes/implemented/feature/2026-11-30-expert-card-summon` 双语说明同步更新；市场团队卡片改用 `summonButton` 样式并补样式回归用例。
* **工具链与文档（fork 更新）**：pnpm 升级到 `12.29.0`（Dockerfile / Dockerfile.debug 同步），根脚本与依赖收敛、lockfile 刷新；全仓 AGENTS.md 对齐 SDKWORK 租户身份标准 v4；`plugins/dsh-ui-usage-billing` pin 推进到 `9685cac`；`scripts/release/publish.ts` 等发布脚本已回到树中并移出 `deletedByFork`。
* **冲突与构建适配**：39 个冲突文件逐文件解决——`tsconfig.base.json` 合并 fork 别名与上游 `@deepseek-ai/dsh-host-webserver/types`；`packages/context/file-reference/tsconfig.{host,client}.json` 与 `packages/client/ui-settings-account/tsconfig.client.json` 注入 fork 的 `noCheck` / 宽松编译选项并记入 `modifiedByFork`；`ui-layout` / `ui-workspace` 注释冲突取上游并保留 fork Menu seam 说明；`llm-pi-ai`、`ui-cordis`、`pwsh-local` 等取上游；`scripts/gen-cordis-catalog.ts` 保留 fork SDKWork 条目并移除已删除的 `Workflow*` 条目；`dsh-doc/references/packages.md` 合并上游 `dsh-file-reference-local` 行并去重 fork 行；8 组 `.i18n.yaml` 双语配对按合并后正文重录。
* **生成物重算**：按合并后源码重跑 `gen-client-catalog`，恢复被上游生成版覆盖的 fork 槽位目录（含 `connectors.builtin`、`conversation.input.model.afterModel/details/detail.flyout` 等，`slot-catalog.ts` +2629 行）；`gen-cordis-catalog`、`gen-cordis-inspect-catalog`、`gen-tool-catalog` 校验通过；清理上游已删除包残留的未跟踪构建目录（`packages/workflow`、`packages/experimental/tool-ralph`、`packages/experimental/tool-exec-host` 仅含 `lib/`、`node_modules/`）。
* **合并保真修正**：合并提交中误带入的一次性全仓 `npm_config_` → `pnpm_config_` 替换与 `node-half.host.spec.ts` 非空断言清理已还原为上游原文（15 个上游自有文件逐字节对齐上游，修复 `ppnpm_config_` 双前缀错误）；`keptByFork` 补充记录 3 个连接器文件，`modifiedByFork` 补充记录 3 个 tsconfig。

### 合并审计

* **上游保真**：`sync-upstream.sh verify` 第 1/2/3 项通过——本轮 ceiling `9e7a095561` 全部包含（缺失提交 0）、冲突标记与未合并索引 0、相对回滚点删除的 166 个路径无上游仍存在文件；第 4 项上游自有且 fork 本轮未触碰的 24779 个文件中，除 3 个 `modifiedByFork` 豁免的 tsconfig 外全部与上游逐字节一致（修复后由 HEAD 覆盖合并提交）。
* **fork 侧完整**：`keptByFork` 37 条 / `deletedByFork` 25 条 / `modifiedByFork` 15 条与树一致；品牌契约、sdkwork 路径计数检查通过；上游删除的 3 个连接器文件已记录保留决策。
* **发布簿记**：根 `package.json` 版本 `0.3.0-rc.4` 与最新上游 tag `dsh-v0.3.0-rc.4` 一致，本 CHANGELOG 仅保留当前版本一节；85 个 fork-only 成员版本对齐到 `0.3.0-rc.4`。
* **已知遗留**：本轮以合并完整性、上游保真与 fork 功能保留为先，未运行全量 `typecheck` / 单测 / 桌面打包；合并后类型或快照差异按既有迭代流程在后续提交收敛。
