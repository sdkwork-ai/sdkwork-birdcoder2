# BirdCoder 更新日志

本文件只记录**当前版本**——`##` 标题就是本次发布打的 tag，不累积历史版本条目；往期条目随各自版本的提交保留在 git 历史里（`git log -p CHANGELOG.md`）。Release notes 只取当前版本这一节，不含历史版本。

## 0.2.3-alpha.3（fork 同步 2026-11-28，本轮 2026-12-05 重建）

本版本把 `deepseek-ai/deepseek-harness` master 的 **0.2.3-alpha.3 发布工作线**完整合入 fork（合并提交 `dbc0e79e07`，上游 tip `841f76d3c5`；保真审计 DROPPED=0、冲突标记 0），并在此基线上纳入 fork 自有能力与同版本收口。本轮（2026-12-05）随 tag 前移把最新 `main` 全量重打六个桌面目标与两个容器镜像，Release 的 31 个资产按同版本整体替换。

### 本轮变更（2026-12-05，tag 前移到本轮 main HEAD）

* **ds-harness-remote 插件入场**：新增 `plugins/ds-harness-remote` git 子模块并接入 cordis 组合，配套 `verify-ds-harness-remote.mjs` 门禁与集成用例；设置菜单新增该插件入口，`SubmenuMenu` 的键盘与指针行为重做并有专项用例。
* **IAM preload 与 OpenMausBot 桥接扩展**：`apps/desktop` 的 IAM preload 与 OpenMausBot bridge 扩展——always-on 生命周期、`obg-bridge` 与独立 preload 入口、每通道视图与更新宿主对接，配套桥接用例；Bot 页补会话门（`useSignedIn` / `requestSignIn` / `authToken`）、叠层探测与登录面，rail 单元格按 owner `active` / `setMode` 契约绘制。
* **模型选择器**：`ui-model-selection` 新增 hover 详情面板（CSS anchor positioning，含翻转/夹取回退）与模型价格分组的 hover 快选 flyout；`ui-sdkwork-model-price-group` 的分组行迁入详情面板并支持会话目标投影，配套回归用例钉住宽度与位置。
* **技能与收藏**：`ui-sdkwork-markets` 的技能目录替换旧市场面板，`sdkwork-skillhub` 补收藏与导入能力，`ui-sdkwork-collections` 快照补 `notice` 字段；相关类型面与读屏文案同步。
* **类型门禁收口**：`pnpm run typecheck` 两面 0 错误——vite dev-server 断言对齐、built client source 先收窄再复用，DOMRect 桩补 `toJSON`、rail owner 桩补 `setMode`、注入 hook 保留泛型 `S`、`CollectionsSnapshot` 桩补 `notice`。
* **submodule 前移**：`plugins/dsh-better-sidebar` 前移到 v0.34.0-alpha.3（`f035f4bc`，增强版时间线 Tab、提交信息路由修复，已重建 lib/），`plugins/sdkwork-OpenMausBot` 前移到 `338ac53b`（docs: tenant identity standard）；`dsh-ui-usage-billing`、`ds-harness-remote` 已与远端对齐。
* **依赖规范**：本地仍走 `pnpm-workspace.yaml` 的 `../sdkwork-*` 相对路径与 `workspace:*`，release 仍按 `sdkwork-sources.manifest.json` + `agent.workflow.json` 双 pin 的 git 仓库依赖 checkout，遵循 sdkwork-specs；git 子模块只固定 gitlink，不作为 workspace 成员。
* **本地验证**：`pnpm run typecheck` 两面 0 错误；Windows x64 本地打包通过（`PACKAGE_EXIT=0`），运行时冒烟含 CLI 离线插件装卸、打包 Office 技能加载与 DOCX/XLSX/PPTX 转换、`dsh web` 启动。

### 版本背景（fork 同步 2026-11-28）

上游从基底 `dsh-v0.2.3-alpha.2` 推进到 `841f76d3c5`（约 1150 提交 / 6033 文件变更），涵盖 Sidechat 来源分类、SQLite 事件行式存储、客户端动态插件与 `/client` 子路径、Forge 审阅、MCP 连接器、帧转发预览与 CUA 等。fork 侧在合并中按 fork-first 保留 MCP Connector 一方化、一方 SkillHub 安装、专家/技能目录、桌面多开发实例与 BirdCoder 品牌/登录面；并补齐并集重复、生成物门禁、三方合并语法破坏、依赖清单与权限头等回归。三方并集在 6 个 JSON 清单里的缺分隔符与重复键已由 `fix(merge)` 修复。
