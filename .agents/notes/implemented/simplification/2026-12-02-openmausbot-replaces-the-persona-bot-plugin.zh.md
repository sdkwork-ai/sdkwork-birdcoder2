# Agent Note: The persona-bot plugin and its assistant surface leave the fork

Status: implemented

[English](2026-12-02-openmausbot-replaces-the-persona-bot-plugin.md) | 中文

## Problem

本 fork 此前把 persona-bot 层呈现为产品的助理（助理 / Assistant）：首页正下方一个模式栏图标格，加上侧栏一个快捷入口，两者都打开 `plugins/sdkwork-deepseekbot` 发布的主面板。随后产品要求用 [`sdkwork-ai/sdkwork-OpenMausBot`](https://github.com/sdkwork-ai/sdkwork-OpenMausBot) 替换该插件，并移除旧子模块。

这两个仓库并不等价。`sdkwork-OpenMausBot` 是 `milind-soni/OpenMausBot` 的逐字 fork——一个独立的 Electron + React 桌面聊天应用——而且是 DeepSeek Harness 的*消费方*，不是它的插件：它把 Harness 当作外部 ACP 引擎来驱动（`server/drivers/acp/`），它唯一需要的 DSH 插件是运行时以字符串生成的。它不声明 `dsh.bundle.patch`、不声明 cordis 插件清单、不依赖 `@deepseek-ai/dsh`，也没有 bundle 此前挂载的那三个包。其中没有任何东西能满足一行 `cordis.patch.yml`，因此助理界面无法改指向它——该界面是被放弃，而不是被迁移。

## Decision

助理从组合中移除，而产品指定的仓库只固定、不挂载。

`plugins/sdkwork-deepseekbot` 已不存在：子模块、它的三行组合、它的 workspace 依赖与成员、`scripts/build-deepseekbot.mjs` 产物构建及其 `postinstall` 与 `build:artifacts` 门、`update:deepseekbot` 维护命令、`built-in-assistant` 验收测试，以及其 tarball 的发布打包。

`plugins/sdkwork-OpenMausBot` 在 `.gitmodules` 与 `plugins/` 目录树中取代它，固定在该 fork 的 `main`。它不挂载任何东西，并且**刻意不是** pnpm workspace 成员：它自带 `pnpm-workspace.yaml` 与自己的 `packageManager` 固定版本，加入本工作区会嵌套第二个工作区根，并把它的 Electron/DuckDB 工具链拖进本仓库的每一次安装。`pnpm-workspace.yaml` 显式排除它，Desktop 打包器也跳过它，因此发布产物永不携带一个无关应用。

`packages/client/ui-sdkwork-bot`（由 `ui-sdkwork-assistant` 改名，模式栏 mode id 也从 `assistant` 改为 `bot`，文案随之更新）不再是导航器，而是自己拥有界面：`apply` 一并注册 `bot` 主面板、模式栏图标与侧栏入口。面板以 iframe 内嵌 OpenMausBot 的 Web 界面，依次探测该应用自己的回环端口，因此模式栏与侧栏保持原布局、只有内容区切换——未携带该应用的构建会显示已说明的状态，而不是一片空白。

## What the fork still ships

`scripts/release/pack-fork-plugins.ts` 取代了助理专用打包脚本中仍然成立的那部分：`dsh-ui-usage-billing` 与 `sdkwork-mcp-connector` 仍固定着 registry 不服务的版本，因此它们的 tarball 仍需随 `dsh` 家族一同打包，供 Desktop 包闭包与 `release:verify-packed-install` 解析。发布命令为 `release:pack:fork-plugins`；CI 工作流、两个 Dockerfile 与 Desktop 打包器都以该名称调用。

重新生成 `THIRD_PARTY_NOTICES.md` 会移除那些只经由已删插件安装闭包才可达的披露行——它的 UI 栈（`@stylexjs/stylex`、`dockview-react`、`css-tree`、`driver.js`、`blobatar`）、它的频道连接器（`dingtalk-stream`、`@tencent-connect/qqbot-connector`、`@wecom/aibot-node-sdk`、`@matrix-org/olm`），以及它的美术字光栅化库 `@resvg/resvg-js`——后者在 `gen-third-party-notices` 中的 MPL-2.0 例外因此失去唯一成员。已经出货过该插件的版本仍在各自的快照里披露它们。

被移除插件在 Desktop home 目录下的持久数据保留在磁盘上，只是不再被读取。

## Alternatives considered

**把既有行与 workspace 依赖改指向 `sdkwork-OpenMausBot`。** 不可行：它不导出 cordis 插件，三行会指向无法解析的包，bundle 启动即失败。这些行只能删除，不能改写。

**保留 `sdkwork-deepseekbot` 挂载，在旁边新增该仓库。** 这是安全形态，被否决是因为产品的明确指示，而非技术原因；它仍是回归路径（见下文）。代价是整个助理界面，目前没有其他插件提供它。

**把 `sdkwork-OpenMausBot` 加入本 pnpm 工作区，使其子包可解析。** 否决：它是自带工作区根与包管理器固定的应用仓库，其依赖闭包（Electron、DuckDB、Cloudflare Workers）不是本 fork 该安装的。只固定、不纳为成员，既记录了提交，又零安装成本。

**现在就由其他插件提供助理。** 没有这样的插件：该面板键属于已移除的插件，而本 fork 不自行编写替代界面。凭空造一个属于新增能力，不是迁移。

## Consequences

产品失去 Bot 花名册、频道、记忆、右侧 Dock 面板标签与 Bot agent preset。模式栏失去助理图标格，侧栏失去助理入口，两者如今都渲染为空。`preset-deepseekbot` 不再是可选的 agent preset，因此曾经运行它的已存会话会退回 preset 注册表的默认值（`standard`）。

这次移除换来的是：不再有仓库把「构建嵌套工作区的 gitignored 产物」作为 `pnpm install` 的前置条件；不再有发布输入集携带从 `link:` 源码重新打包的 `0.0.0` 私有 tarball；也不再有发布边界需要拿预构建的浏览器 bundle 去对照 Web 模块表校验。这三套机制只为让一个从未发布的子模块得以出货而存在。

**回归条件。** 该界面回归需要同时恢复三行 patch、workspace 成员与产物构建——只放一个 gitlink 提供不了任何可挂载之物，而 `pnpm install` 会因孤立的 `workspace:*` 范围而失败。对 `sdkwork-OpenMausBot` 的未来集成是另一项独立决定，有两个方向：把它当作通过 ACP 与 Harness 对话的外部桌面应用，或在其内部新增一个真正的 DSH 插件包，发布可挂载的面板。

**验证。** 当 `.gitmodules` 不再列出 `sdkwork-deepseekbot` 条目、不再存在 `plugins/sdkwork-deepseekbot` 路径、全仓搜索除本 Note 自身的历史叙述外找不到该插件任何包名或行 id、测试运行时不再为它的桥保留远程桩、`pnpm install --frozen-lockfile` 成功且锁文件无其包的 importer，并且组合解析后 Bot 相关行只剩 `ui-sdkwork-bot` 时，本次移除即为完整。
