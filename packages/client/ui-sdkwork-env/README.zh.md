---
description: "SDKWork deployment environment plugin: the shared ui-sdkwork-env settings scope (active environment plus one profile per environment) exposed as the ctx.env service."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-env

[English](README.md) | 中文

## 概述


SDKWork 部署环境插件：共享的 `ui-sdkwork-env` 设置作用域（活动环境 + 每环境一个 profile），以 `ctx.env` 服务暴露。每个 sdkwork 集成插件（ui-sdkwork-iam、ui-sdkwork-feedback、ui-sdkwork-appstore 及未来的插件）都从这个服务读取自身的部署值，因此部署切换环境只改一处，而不是逐个插件配置。

## 目录

- [配置](#configuration)
- [消费方](#consumers)
- [Model Experience](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="configuration"></a>
## 配置

`ui-sdkwork-env` 设置命名空间（本包 node 半部注册于 host 侧，经 api-proxy 的产品命名空间列表暴露给浏览器）携带：

| 字段 | 默认值 | 含义 |
|---|---|---|
| `environment` | `production` | 活动环境；其 profile 供给所有 sdkwork 集成 |
| `development` | 见下 | 开发环境 profile（API 网关 origin、app id、app key、access token） |
| `testing` | 见下 | 测试/预发环境 profile |
| `production` | 见下 | 生产环境 profile |

每个 profile 默认产品网关 origin（development 为 `http://api-dev.birdcoder.com`、testing 为 `https://api-test.birdcoder.com`、demo 为 `https://api-demo.birdcoder.com`、production 为 `https://api.birdcoder.com`），`appId: sdkwork-birdcoder`、`appKey: sdkwork-birdcoder`、`accessToken` 为空、`imApiBaseUrl` 为空（IM 与 profile 的 API 网关同源，遵循 `ENVIRONMENT_SPEC` 第 6 节）、`imEmbedUrl` 为空（IM 适配层加载本构建自带的嵌入包），`cloudRouterUrl` 默认为该层级的 CloudRouter 门户 origin（`http://platform-dev.birdcoder.com:3905`、`https://platform-test.birdcoder.com`、`https://platform-demo.birdcoder.com`、`https://platform.birdcoder.com`）。部署方只需覆盖确实运行方式不同的字段；`imApiBaseUrl` 与 `imEmbedUrl` 接受绝对 URL，`imEmbedUrl` 还接受由部署源站提供的根相对路径（脚本以页面权限执行，因此只接受可信部署地址）：

```yaml
ui-sdkwork-env:
  environment: testing
  development:
    apiBaseUrl: http://api-dev.birdcoder.com
    appKey: sdkwork-birdcoder-dev
  testing:
    apiBaseUrl: https://api-test.birdcoder.com
    appKey: sdkwork-birdcoder-test
    accessToken: <staging access token>
  production:
    apiBaseUrl: https://api.birdcoder.com
    appKey: sdkwork-birdcoder
```

### 启动环境投影

host 注册会把启动环境投影到命名空间的组合 `base` 层，因此 SDKWork env 文件可以直接驱动浏览器 SDK 配置，无需编辑设置文档。启动环境声明了 SDKWork profile（`SDKWORK_PROFILE_ID` 或 `SDKWORK_BIRDCODER_ENVIRONMENT`/`SDKWORK_ENVIRONMENT`）时，注册会设置 `environment` 为声明的层级（`development`、`test` / `staging` → `testing`、`demo`、`production`）；活动 profile 的 `apiBaseUrl` 取 `SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL` / `SDKWORK_BIRDCODER_APP_API_BASE_URL` / `SDKWORK_BIRDCODER_APPLICATION_PUBLIC_HTTP_URL` 中首个非空值；活动 profile 的 `appId` 取 `SDKWORK_BIRDCODER_APP_ID` / `SDKWORK_APP_ID`（构建依据部署锚点物化出的已注册部署应用 id；已提交的占位符会被忽略、绝不投影），`appKey` 取 `SDKWORK_BIRDCODER_APP_KEY` / `SDKWORK_APP_KEY`，`accessToken` 取 `SDKWORK_ACCESS_TOKEN`（`@deepseek-ai/dsh-sdkwork-env-bootstrap` 的启动 ensure 步骤会把生成的 token 物化进进程环境），`imApiBaseUrl` 取 `SDKWORK_IM_API_BASE_URL` / `SDKWORK_BIRDCODER_IM_API_BASE_URL`，`imEmbedUrl` 取 `SDKWORK_IM_EMBED_URL` / `SDKWORK_BIRDCODER_IM_EMBED_URL`，`cloudRouterUrl` 取 `SDKWORK_CLOUDROUTER_PUBLIC_HTTP_URL` / `SDKWORK_CLOUDROUTER_ROUTER_APPLICATION_PUBLIC_HTTP_URL` / `SDKWORK_BIRDCODER_CLOUDROUTER_URL`。在源码 checkout 里，launcher 会先尊重复制到仓库根目录的 `.env`，再用跟当前生命周期环境匹配的 `.env.standalone.<environment>` 物化文件补齐缺失的 SDKWork 键，因此 `pnpm dsh web`、`pnpm desktop:dev` 与直接 Vite 构建会落在同一个生命周期槽位。解析顺序是 schema 默认值 → base 层 → 用户设置文档：用户编辑过的 `ui-sdkwork-env:` 分区始终优先，因此 env 文件是部署默认值而非强制覆盖。

<a id="consumers"></a>
## 消费方

- **ui-sdkwork-iam** 以活动 profile 的 `apiBaseUrl` 作为 IAM app-api origin、`appId` 作为租户应用 id；其自身设置分区只保留展示与登录开关。`cloudRouterUrl` 为「个人主页」分区的管理中心链接提供地址。托管认证页——浏览器登录及其退出登录页——属于 OEM profile 的 `iamAuthorizeBaseUrl`，因此二者始终位于同一个 origin。
- **ui-sdkwork-about** 以 `appId` 作为本次构建所属的已注册部署应用 id，因此平台读取不可用时关于页仍能标识安装实例。每种应用方式（Web、桌面、H5、PC、Pad、小程序、Flutter 移动端）都有各自注册的部署应用，构建的部署锚点决定本页属于哪一个。
- **ui-sdkwork-feedback** 以 `apiBaseUrl` 作为收集端 origin、`appKey` 用于提交。提交在 profile 配置了 `accessToken` 时使用它（非交互式部署）；否则回退到已挂载 IAM 会话的 token。
- **ui-sdkwork-appstore** 以 `apiBaseUrl` 作为目录 origin，并让 profile 的 `accessToken` 优先于已挂载 IAM 会话的 token。
- **ui-sdkwork-im** 以 `imEmbedUrl` 作为每页加载一次的 SDKWork IM 嵌入包覆盖地址——为空时加载本构建自带的 `/sdkwork-im/im-pc-embed.js` 路由——以 `imApiBaseUrl`（为空时回退 `apiBaseUrl`）作为交给该嵌入包的 IM 网关 origin。IM SDK 会在其后追加 `/im/v3/api` 并由它派生实时 origin，因此每个环境都走自己的域名。

部署解析不会等待 Host 的设置作用域就绪：页面注入的 profile 与 schema 默认值已经提供活动网关，因此启动时的 IAM 会话恢复与登录可立即工作，缓慢或不可用的设置文档也不会把已配置部署报告为未配置。只有活动 profile 的 `apiBaseUrl` 实际为空时才表示未配置。

活动 profile 的 `apiBaseUrl` 为空即「未配置」：反馈行隐藏、IAM 模式栏条目关闭，应用商店显示配置提示；切换到未配置的环境即可关闭 sdkwork 表面，无需逐个插件设置。`imEmbedUrl` 为空并不意味着缺口——IM 适配层会从自身源站挂载构建自带的嵌入包，因此聊天页与通讯录页无需任何部署键即可工作。`imApiBaseUrl` 为空时复用 `apiBaseUrl`；配置了非空值即可把 IM 指向另一台主机，而不影响 IAM 与 API 网关。`cloudRouterUrl` 为空表示该部署不发布 CloudRouter 控制台：「个人主页」分区不再显示管理中心链接，而登录与退出登录仍使用 OEM 的 `iamAuthorizeBaseUrl` origin。

### 桌面外壳

在 Electron 桌面外壳（`dsh-app://app`）中，`apiBaseUrl()` 与 `imApiBaseUrl()` 返回与浏览器页面相同的 profile 网关：各 SDK 客户端自行拼接 `/app/v3/api`、`/backend/v3/api` 与 `/im/v3/api` 路径，而 `dsh-app://app` 是已登记的第一方 CORS 来源，网关会像处理普通浏览器页面一样应答外壳的预检。因此每个环境保持自己的域名（源码启动也可选用 loopback 地址），IM 嵌入包按收到的网关基址推导实时连接来源。

插件还会把活动 profile 发布到 SDKWork 浏览器运行时桥（`globalThis.SDKWORK_RUNTIME_ENV`：`SDKWORK_API_BASE_URL`、`SDKWORK_IM_API_BASE_URL`、`SDKWORK_ENVIRONMENT`），并在环境切换时更新，使共享 SDK 解析器访问当前网关，而不是 SDK 发布时内置的基址。

## 运行时不变量

不发布运行时不变量伴随检查；环境服务是纯 settings 镜像——所有消费插件都通过同一服务面读取激活 profile，profile 一致性直接由本包的客户端行为规格测试覆盖。

## Model Experience

无，因为环境服务是纯设置表面，这里的内容不会进入模型请求。

#### KV Cache effect

无；本包既不组装也不发送 provider 请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **access token 按环境共享**——profile 为所有 API 客户端携带一个静态 token；按消费者隔离凭据需要 credential-reference 集成。
- **环境切换是设置文档编辑**——暂无应用内环境选择器；切换在下一次作用域移动时生效，无需重载。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

解析顺序是 schema 默认值 → 启动环境 `base` 层 → 用户设置文档——用户编辑过的 `ui-sdkwork-env:` 分区始终优先，因此 env 文件是部署默认值而非强制覆盖。每个 sdkwork 集成插件都从这一个 `ctx.env` 服务读取部署值；新增消费方意味着在这里扩展 profile 语义，而不是再立一个设置命名空间。

</details>
