---
description: "SDKWork Bot：承载内嵌 OpenMausBot 应用的 Bot 模式页，以及打开它的两个入口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-bot

[English](README.md) | 中文

## 概述

Bot 界面：产品的 Bot 页。模式栏在首页正下方有一个图标格，侧栏有一个快捷入口；两者都选中 `bot` 模式，其页面把内容区交给 OpenMausBot 应用。因为 Bot 是模式栏模式而非 code 表面的面板，框架只渲染模式栏与这一页——工作区侧栏属于 code 表面，在这里不渲染。

## 目录

- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 实现说明

OpenMausBot 是 React 应用，但不是组件库：它的模块读取 `window.ogb` preload 桥与自己的服务端 API，样式、资源与路由都由它自己的 origin 提供。在此直接 import 等于把整个应用 fork 进本 bundle，因此壳按 Electron 承载第二个应用的方式来承载它——在本列上叠一个原生 `WebContentsView`——本包只负责模式、这一列的矩形与周边状态。

有两个事实决定了这个形态。该应用自己的文档拒绝被嵌入（`Content-Security-Policy: frame-ancestors 'none'` 加 `X-Frame-Options: DENY`），所以 `<iframe>` 只可能显示它的配对页或空白。而它打包后的 server 只信任一个客户端——携带其主进程经 IPC 下发的 owner 凭据的那个会话——其他会话一律被拒，配对页正是为此存在。因此桌面模块自己启动该应用的 server（`apps/desktop/src/openmausbot/`），使本壳成为 owner；而自托管的 server 信任它的回环调用方。

本页从不指定 origin：它带着自身矩形调用壳的桥，模块回答它挂载的 origin；窗口尺寸变化时重新上报矩形，原生视图便始终贴在这一列上。浏览器构建没有可放置视图的壳，页面会如实说明，而不是渲染空白。

## 模型体验

无。本包只负责人类可用的导航与承载：打开该模式只改变浏览器的查看状态，不触及任何模型请求。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与后续工作

- **内嵌应用运行在其 Web 宿主模式**——原生视图内没有 `window.ogb`，这正是它在自己 Electron 壳之外的预期形态。因此桌面专属能力不会出现在该面板中；面板展示的是该应用自身的本地界面。
- **该模式仅桌面可用**——应用随 Desktop 构建出货并作为其子进程运行，因此 Web 构建会说明该页面由桌面端承载，而不是给出一个空列。
- **产品弹窗会临时隐去视图**——原生视图永远绘制在页面之上，因此在本列打开的任何弹窗（例如移动端配对面板）都会被它遮住。页面监听 `[role="dialog"]`，在弹窗打开期间隐藏视图、关闭后恢复并重新应用矩形。
- **界面默认以高级模式打开**——应用把界面模式存在自己 origin 的 `localStorage`（`omb-advanced-mode`）。壳在每次启动时写入一次高级值，因此用户在本次会话内的切换会保持，下次启动仍为高级；`DSH_DESKTOP_OPENMAUSBOT_ADVANCED=0` 则保留应用自身的默认。
- **BirdCoder 是它的一个提供方**——应用允许仅凭 `config.json` 接入自带引擎，因此模块写入一个位于首位、带本产品图标的 `birdcoder` 实例：中转 `https://api.birdcoder.com/v1`，凭据是用户添加的 API Key，未添加前用桌面外壳镜像的登录令牌——这正是该行开箱即就绪、而不是提示「尚未设置」的原因。ACP 代理路由（`dsh --profile acp`）仅在命令可解析时加入，因为无法启动的行会把已就绪的提供方挤进折叠区。新建机器人默认使用 `deepseek/deepseek-flash`；模型清单优先取中转自身返回，没有则用随包目录。
- **所有名称与地址都来自品牌**——产品名、中转地址、图标、凭据变量名、home 目录与默认模型构成一个 `BotBrandProfile`，由外壳从自己的品牌清单与 OEM profile 传入；部署还可以用 `DSH_DESKTOP_OPENMAUSBOT_BRAND`（一个 JSON 对象）改写其中任意字段。因此第二个 OEM 只需一份清单，而不是一份 fork：本产品的任何取值都没有编译进模块。
- **内嵌实例与已安装应用共用同一份数据目录**——模块解析的是已安装应用所用的同一个 `~/.openmausbot`，因此面板展示的是你自己的机器人与会话，而不是空工作区。数据目录同一时间只租给一个运行中的实例，所以已在运行的 OpenMausBot 会占用它；此时面板会提示先退出它。用 `DSH_DESKTOP_OPENMAUSBOT_DATA` 可把模块指向别处。
- **该视图不是应用自己的窗口**——它是独立会话，启用 sandbox 偏好并把导航锁定在应用自身的 origin；应用自己打开的窗口改由系统浏览器打开。
- **本仓库不构建该应用**——本仓库只暂存打包任务产出的载荷（见[运行时准备](../../../apps/desktop/packaging/README.zh.md#openmausbot-payload)）；模块从该载荷或已安装应用中启动 server。

### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

本集成有三处接缝，其中只有第一处位于本包：

1. **模式**——`apply` 一并注册 `bot` 模式页、模式栏图标与侧栏入口。两个入口都调用 `ctx.layout.setMode('bot')`；注册的是模式栏模式（绝不是 code 表面面板），这正是工作区侧栏不出现的原因。
2. **矩形**——`BotView` 用 `getBoundingClientRect()` 测量自身并在尺寸变化时重新上报；壳的原生视图跟随这些上报。
3. **承载**——`apps/desktop/src/openmausbot/` 拥有载荷发现、server 子进程、原生视图与 IPC 通道；本包对此一无所知。

不要把原生视图换回 `<iframe>` 或模块挂载：该应用拒绝被嵌入，它的桥也无法由本壳提供。

</details>
