---
description: "SDKWork Bot：内嵌 OpenMausBot 的主面板，以及打开它的模式栏图标与侧栏入口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-bot

[English](README.md) | 中文

## 概述

Bot 界面：产品的 Bot 页。模式栏在首页正下方有一个图标格，侧栏有一个快捷入口；两者都选中本包自己注册的 `main` 面板，由它把内容区交给 OpenMausBot 应用，而模式栏与侧栏保持当前布局不变。该应用是独立进程，因此面板以 iframe 嵌入它的 Web 界面，而不是把它当作模块加载。

## 目录

- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 实现说明

OpenMausBot 拥有自己的 Electron 主进程、`window.ogb` preload 桥、HTTP 服务与窗口。模块挂载不可行，理由与插件挂载相同：该桥的 IPC 属于它的主进程，而由本壳创建的视图会把 IPC 发给本壳的主进程，导致所有桥调用失效。它的渲染层正为这种情况定义了宿主模式——`app-host-context.ts` 仅在 `window.ogb` 存在时报告 `desktop`，否则报告 `web`——所以 iframe 是受支持的宿主，桌面专属能力（云账号、算力借出、companion 配对、CUA、浏览器窗格）在其中自动隐藏。

因此面板只管三件事：哪个回环源已应答、承载应用的 iframe、以及解释其缺席的文案。OpenMausBot 在 `8799`、`18799`、`28799` 中取第一个空闲端口提供界面，面板按该顺序以 `no-cors` 请求探测——响应是不透明的，因此请求的落定就是答案，不会读取应用的任何一个字节——并渲染第一个应答的源。

模式栏图标的选中态来自主面板选中态（`usePanelInfo`），而不是来自栏自身的 `active` 属性，因为框体的模式从不改变：该图标是模式组里的导航格，面板才是界面本身。

<a id="model-experience"></a>

## 模型体验

无。本包只负责人类可用的导航与内嵌：打开面板只改变浏览器的查看状态，不触及任何模型请求。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

<a id="known-limitations-and-deferred-work"></a>

## 已知限制与后续工作

- **被嵌入的应用运行在其 Web 宿主模式**——iframe 内没有 `window.ogb`，这正是它在 Electron 之外所预期的形态。因此桌面专属能力不会出现在该面板中；需要这些能力的部署应把 OpenMausBot 作为独立应用打开。
- **端口列表是已发布常量**——面板探测 `8799`、`18799`、`28799`，即 OpenMausBot 绑定的顺序。若某构建改变了这些端口，需要同步更新该列表；运行时不协商端口。
- **浏览器部署没有可嵌入的应用**——载荷随 Desktop 构建出货，因此 Web 构建显示「不可用」状态而不是空白界面；该状态会写明对应的打包变量，而不是静默失败。
- **iframe 未加 sandbox**——OpenMausBot 是需要自有源与存储的一方回环界面，因此面板不对其施加 sandbox。若要在此嵌入第三方内容，需要另设边界。
- **本仓库不构建该应用**——本仓库只暂存打包任务产出的载荷（见[运行时准备](../../../apps/desktop/packaging/README.zh.md#openmausbot-payload)）；面板只嵌入已经在服务的东西。

<a id="dev-note"></a>

### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

本集成有三处接缝：

1. **载荷**——Desktop 打包任务把应用暂存到 `resources/runtime/openmausbot`，壳以独立进程启动它并指定隔离的 `OMB_DATA_DIR`；面板从不启动它。
2. **发现**——端口列表只存在于 `surface.ts` 的 `BOT_ORIGIN_CANDIDATES`；探测把「`no-cors` 请求已落定」视为可达，把拒绝视为缺席。
3. **导航**——`apply` 一并注册面板、模式栏图标与侧栏入口；两个入口只调用 `ctx.layout.selectPanel(BOT_PANEL_ID)`，从不调用 `setMode`，这正是模式栏与侧栏保持原样的原因。

不要把 iframe 换成模块挂载：该应用的桥无法由本壳提供，模块挂载会让所有桌面能力悄悄消失，而不是被隐藏。

</details>
