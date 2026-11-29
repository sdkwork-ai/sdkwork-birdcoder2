# Agent Note: 市场目录改为“登录后浏览”

Status: implemented

[English](2026-11-29-market-sign-in-gate.md) | 中文

## 问题

未登录打开市场时，页面直接显示网关自己的报文——`app-api and backend-api requests require Authorization: Bearer <auth_token>`——而不是引导登录。四个云端 tab（插件、专家、技能、连接器）都依据 `MarketsHostRenderSnapshot.authenticated` 判断“本机能否调用 app-api”，而该标志只要存在任意会话快照即为真。因此仅携带环境静态应用令牌的部署被判定为已登录：tab 挂载目录、每个请求因缺少用户 Bearer 被拒，拒绝报文被当作目录文案渲染。过期或被撤销的 IAM 会话同样是这条路径，因为闸门只在挂载时求值一次。

## 决策

闸门现在要求**用户 Bearer**，而不是任意凭据。`authenticated` 由 IAM 会话的 `authToken`/`accessToken` 计算；静态应用令牌仍随会话快照传给内嵌表面（它是应用凭据），但它本身不再满足闸门。只持有它的主机看到共享登录面（文案已覆盖四个目录），而不是一个无法加载的 tab。

通过闸门之后被拒，也走同一答案。本页自行加载的两个目录（专家、技能）用 `isAuthRequiredFailure` 识别凭据失败——401，或网关的 `require Authorization: Bearer <auth_token>` / `missing-auth-token` 措辞——并挂载登录面而不是失败行，因此令牌过期不会退化成错误页。

手势用弹窗入口。`requestSignIn` 优先调用 IAM 面的 `openSignInOverlay`：它在市场之上拉起登录面，登录后回到原 tab；且不会因为“存在会话”而短路。没有 overlay 的面回退到 `openSignIn`；设置菜单的 page/modal 呈现规则仍归它自己。

## 考虑过的替代方案

- **继续把静态令牌当作已登录并压掉错误。** 目录会显示空白或永久重试的页面；网关拒绝不是网络故障，重试不会成功。
- **让每个目录各自实现登录提示。** 同一表面与检测逻辑四份拷贝，而连接器 tab 渲染的是本包无法检查的 framed 页面——只有共享闸门加共享登录面能覆盖每个 tab。
- **把所有请求失败都当作需要登录。** 500 或断网会把已登录读者送去一个帮不上忙的登录表单。
- **在页面内部做闸门。** 页面渲染在表面的 key 之下；由表面升级可以让页面自己的失败状态不打扰读者，并在登录后无需额外状态即重挂目录。

## 后果

- 仅配置 `SDKWORK_ACCESS_TOKEN` 的部署现在会在四个市场 tab 上看到登录面。这是正确的产品答案——app-api 需要用户 Bearer——但对这类部署是可见变化。
- 失败升级只覆盖本包自行加载的目录。内嵌的 App Store 页面（连接器，以及插件 tab 内的市场）仍依赖挂载时闸门；那里的令牌过期由那些页面自己处理。
- 登录面沿用既有的 `MarketsAuthSurface`，其文案已覆盖插件、专家、技能与连接器，因此没有新增文案键。
- 验证：`packages/client/ui-sdkwork-markets/tests/markets-auth.client.spec.ts` 覆盖识别器与 Bearer 判定；`markets-host.client.spec.ts` 断言四个 tab 的闸门、弹窗手势及其回退，以及仅静态令牌时未认证；两个目录组件规格断言凭据拒绝会到达 `onAuthRequired` 且不渲染网关报文。包内套件 277 个用例、21 个文件通过。
