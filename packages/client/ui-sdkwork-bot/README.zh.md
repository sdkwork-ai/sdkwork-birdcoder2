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

OpenMausBot 是 React 应用，但不是组件库：它的模块读取 `window.ogb` preload 桥与自己的服务端 API，样式、资源与路由都由它自己的 origin 提供。在此直接 import 等于把整个应用 fork 进本 bundle，因此本页用 iframe 承载它，本包只负责模式、页面周边状态与文案。

有两个事实决定了这个形态。该应用自己的文档拒绝被嵌入（`Content-Security-Policy: frame-ancestors 'none'` 加 `X-Frame-Options: DENY`），而它打包后的 server 只信任一个客户端——携带其主进程经 IPC 下发的 owner 凭据的那个会话——其他会话一律落到它的配对页。因此桌面模块自己启动该应用的 server（`apps/desktop/src/openmausbot/`），并在它前面加一层回环中转：中转在每次请求上呈现 owner 凭据、去掉那两条拒绝嵌入的响应头，并原样转发响应体与 WebSocket 升级。页面嵌入的是中转的 origin。

本页从不指定这个 origin：它调用壳的桥，模块回答它挂载的 origin；离开该模式即释放。浏览器构建没有可承载的壳，页面会如实说明，而不是渲染空白。

## 模型体验

无。本包只负责人类可用的导航与承载：打开该模式只改变浏览器的查看状态，不触及任何模型请求。

#### KV Cache 影响

无；本包既不组装也不发送 provider 请求。

## 已知限制与后续工作

- **内嵌应用运行在其 Web 宿主模式**——iframe 内没有 `window.ogb`，这正是它在自己 Electron 壳之外的预期形态。因此桌面专属能力不会出现在该面板中；面板展示的是该应用自身的本地界面。
- **该模式仅桌面可用**——应用随 Desktop 构建出货并作为其子进程运行，因此 Web 构建会说明该页面由桌面端承载，而不是给出一个空列。
- **iframe 是页面内容，壳自身的界面绘制在它之上**——模式栏的 tooltip、弹出菜单以及本列上打开的任何对话框，都会像盖在其它模式页上一样盖在这层 iframe 之上。这正是用 iframe 而不是原生视图承载应用的原因：原生视图永远绘制在页面之上。
- **界面默认以高级模式打开**——应用把界面模式存在自己 origin 的 `localStorage`（`omb-advanced-mode`）。壳在每次启动时写入一次高级值，因此用户在本次会话内的切换会保持，下次启动仍为高级；`DSH_DESKTOP_OPENMAUSBOT_ADVANCED=0` 则保留应用自身的默认。
- **BirdCoder 是它的一个提供方**——应用允许仅凭 `config.json` 接入自带引擎，因此模块写入一个位于首位、带本产品图标的 `birdcoder` 实例：中转 `https://api.birdcoder.com/v1`，凭据是用户添加的 API Key，未添加前用桌面外壳镜像的登录令牌——这正是该行开箱即就绪、而不是提示「尚未设置」的原因。ACP 代理路由（`dsh --profile acp`）仅在命令可解析时加入，因为无法启动的行会把已就绪的提供方挤进折叠区。新建机器人默认使用 `deepseek/deepseek-flash`；模型清单优先取中转自身返回，没有则用随包目录。
- **所有名称与地址都来自品牌**——产品名、中转地址、图标、凭据变量名、home 目录与默认模型构成一个 `BotBrandProfile`，由外壳从自己的品牌清单与 OEM profile 传入；部署还可以用 `DSH_DESKTOP_OPENMAUSBOT_BRAND`（一个 JSON 对象）改写其中任意字段。因此第二个 OEM 只需一份清单，而不是一份 fork：本产品的任何取值都没有编译进模块。
- **提供方列表镜像本产品自己的路由**——每次打开时，模块读取声明这些路由的组合层（`llm-pi-ai.providers`：出厂 bundle，再到当前 profile 的 `cordis.patch.yml`，模型设置页新增的提供方正是写在这里），为每条对话路由写入一个带品牌前缀的 `openai-compat` 实例。在 SdkWork 设置里新增提供方，下次打开 Bot 即可看到；移除后对应实例被删除，并重启内嵌服务让列表立即生效。应用无法驱动的协议（Anthropic Messages、Google、OpenAI Responses）会被如实报告，而不是半套映射。凭据按**变量名**穿透：环境变量里已有的 Key 原样生效，而只存在本产品凭据面里的 Key 仍需在 Bot 设置里填一次。
- **可用自建 UI 替换安装版 UI**——`DSH_DESKTOP_OPENMAUSBOT_UI` 指定内嵌服务作为 `ui` 提供的目录。带上本 fork 改动（例如邮箱服务商选择器）的构建会被原样提供；不设置该变量则沿用已安装应用自带的 UI。
- **内嵌实例与已安装应用共用同一份数据目录**——模块解析的是已安装应用所用的同一个 `~/.openmausbot`，因此面板展示的是你自己的机器人与会话，而不是空工作区。数据目录同一时间只租给一个运行中的实例，所以已在运行的 OpenMausBot 会占用它；此时面板会提示先退出它。用 `DSH_DESKTOP_OPENMAUSBOT_DATA` 可把模块指向别处。
- **这层 iframe 不是应用自己的窗口**——它是产品页面里的跨源文档：应用里的 `window.open` 走壳自己的窗口打开策略，壳页面也读不到它的存储。
- **本仓库不构建该应用**——本仓库只暂存打包任务产出的载荷（见[运行时准备](../../../apps/desktop/packaging/README.zh.md#openmausbot-payload)）；模块从该载荷或已安装应用中启动 server。

### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

本集成有三处接缝，其中只有第一处位于本包：

1. **模式**——`apply` 一并注册 `bot` 模式页、模式栏图标与侧栏入口。两个入口都调用 `ctx.layout.setMode('bot')`；注册的是模式栏模式（绝不是 code 表面面板），这正是工作区侧栏不出现的原因。
2. **框架**——`BotView` 向桥询问 origin，并渲染一个填满本列的 `<iframe>`；布局由浏览器完成，因此本包既不上报矩形也不跟踪 resize。
3. **承载**——`apps/desktop/src/openmausbot/` 拥有载荷发现、server 子进程、回环中转与 IPC 通道；本包对此一无所知。

不要把 iframe 换成模块挂载：该应用的模块读取它自己 origin 的 API 与 preload 桥。也不要换回原生视图：它绘制在页面之上，本列上的模式栏 tooltip 与弹出菜单都会被它遮住。

</details>
