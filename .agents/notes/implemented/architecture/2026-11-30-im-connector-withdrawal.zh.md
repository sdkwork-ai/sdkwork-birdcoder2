# Agent Note：撤除 IM 连接器与被链接的 IM 插件

Status: implemented

[English](2026-11-30-im-connector-withdrawal.md) | 中文

## 问题

产品不再希望客户端的导航中出现 IM 渠道入口。这一能力由两处已出货的表层承载：本 fork 自有的 **IM链接器** 模式栏快捷入口，它把被链接插件的管理面板当作 `im` 模式页打开（[IM 连接器模式栏入口](../feature/2026-10-20-im-connector-rail-entry.zh.md)）；以及第三方 `@xmanrui/dsh-im` 插件本身——它以 `plugins/dsh-im` git 子模块链接进本仓库，使每次构建都自带该插件及其设置页，无需安装步骤（[内置 IM 渠道](2026-10-09-built-in-im-plugin-via-git-submodule.zh.md)）。只移除其中一处，会留下一个失效的入口（快捷入口找不到可渲染的面板服务），或一个失去产品导航的插件。

## 决策

两处表层一并移除，默认组合中都不再有替代物。

- **第三方子模块已删除。** `.gitmodules` 不再列出 `plugins/dsh-im`；gitlink 已移除；Web bundle 不再包含 `xmanrui-dsh-im` Loader 行与 `@xmanrui/dsh-im` 清单依赖；发布输入集不再打包它；仅为它的依赖图存在的测试别名，以及提到它的内置 Cordis 别名注释，都一并删除。已有机器上残留的检出目录保持不动——它不再被跟踪，下一次 `pnpm install` 会清理它的工作区链接。
- **连接器表层已删除。** `packages/client/ui-sdkwork-im-connector`（模式栏快捷入口、`im` 模式页、字形与词典）、它在 Web bundle 中的行与清单依赖、它在 `tsconfig` 聚合与路径别名中的条目，以及 `dsh-doc` 的包参考，均已移除。该包存在的唯一理由就是渲染被链接插件的 `dshImClient.render()`。
- **移除本身有门禁。** `packages/bundle/web-app/tests/im-connector.spec.ts` 改为断言"不存在"而不是过去的存在：行与清单依赖都不再出现，并且在不再残留旧子模块目录的检出中，两个包都无法从 bundle 解析。

本 fork 自建的 IM 会话表层（`ui-sdkwork-im`、`-conversations`、`-chat`、`-contacts`，通过 SDKWork IM 自身的嵌入运行）与该插件无关，保持不变。

## 考虑过的替代方案

**保留插件安装、只移除它的导航。** 插件自己的 `settings.section` 行仍然存在，于是产品刚拿掉的入口后面仍留着 设置 → IM机器人；子模块、它的依赖闭包以及那个 `UNLICENSED` 连接器也仍会随包分发。用户要的是移除这个第三方插件，而不是把它藏起来。

**用 `disabled: true` 保留插件行，让 profile 可以重新开启。** 被禁用的行同样需要 gitlink、工作区成员与锁文件条目，而这正是本次移除的主要部分。需要这些渠道的部署可以像安装任何第三方插件一样，把它装进自己的 profile（`dsh plugin --profile <name> add @xmanrui/dsh-im`）。

**只移除 `im` 模式页、保留模式栏快捷入口。** 该包没有别的内容可展示：没有面板服务时快捷入口什么都不会注册；有服务时它又会重新打开本次要移除的表层。

## 影响

- 出货版本不再提供 IM 渠道导航，也不再提供该插件的设置页。模式栏底部依次是移动端连接快捷入口、消息中心、设置。
- 工作区安装不再安装该插件的依赖闭包，因此在全新检出中 `pnpm install` 更轻，`@xmanrui/dsh-im` 条目也从 `pnpm-lock.yaml` 中消失。
- `packages/bundle/web-app/tests/built-in-im.spec.ts` 已删除；"不存在"的断言现在位于 `im-connector.spec.ts`。
- `plugins/README.md` 把 `dsh-im` 记为已移除，并提醒后来的读者不要重新加入子模块。更早的两篇 Agent Note 保留各自的决策记录，并在文件头互相链接。
- 已经在 `$DSH_HOME` profile 中装有该插件的安装不会被迁移：profile 是用户自己的组合，而该插件已不再是本仓库的输入之一。

## 验证

`packages/bundle/web-app/tests/im-connector.spec.ts` 在组合后的 patch 与清单上通过；Web bundle 测试集（`packages/bundle/web-app/tests`）中不再包含被删除的插件规格。`pnpm run verify-module-graph`、`pnpm run verify-package-dependencies`、`pnpm run verify-plugin-packages` 与 `pnpm run verify-config-catalog` 报告重新生成的产物均为最新，`pnpm run verify-client-packages` 不再看到被移除的包，引用连接器模式栏位置的 `ui-sdkwork-token-plan` 与 app-modes 相关包均可构建并通过各自测试。
