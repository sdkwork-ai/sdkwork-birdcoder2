---
description: "Token Plan application mode: the SDKWork membership subscription catalog page composing Order checkout, compute-account recharge, and coupon redemption dialogs."
kind: "package-reference"
---

# Token Plan

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-client-ui-sdkwork-token-plan` 提供 `token-plan` 应用模式、其侧栏入口，以及设置菜单的账号钱包卡（显示已登录账号的套餐名与 Token Bank 余额，并提供升级套餐与购买积分操作）。它还提供 `ctx.membershipPurchase`——其它表面打开的购买入口：账号余额提示与 Chat 欠费失败行通过它进入本页，已持有会员的账号在这里看到积分购买弹窗，而不是再次购买订阅。余额是该账号「拥有的积分」——可用积分加上在途请求冻结的积分——因此模型调用开始或结算都不会被读成余额变化。页面渲染 SDKWork 会员订阅目录，并组合 SDKWork Order 的结算、算力账户充值与优惠券兑换对话框；同一服务还支撑「套餐与积分」设置分区，展示钱包拆分、Token Bank 流水与升级入口。

## 目录

- [运行要求](#runtime-requirements)
- [运行时不变量](#runtime-invariants)
- [理解实现](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="runtime-requirements"></a>
## 运行要求

插件依赖 `ctx.env`、`ctx.iam` 和 `ctx.theme`。它为当前 API 基础 URL 创建 SDKWork 客户端。IAM 会话令牌是已登录结账凭证；环境静态 access token 在 IAM 会话缺少 Access-Token 时补齐，未登录时作为匿名目录凭证。Membership 结账同时需要 Access-Token 和 authToken。环境和 IAM 订阅会刷新凭证，环境 URL 变化会使已组合的客户端失效。页面把 Membership/Order 的 Tailwind 工具类编进插件样式表，用宿主的 light/dark 方案挂上 `.dark` 和 `--sdk-color-*` 令牌，并沿用 Agents Token Plan 的布局（`max-w-7xl` 目录、套餐卡一行四列、深色画布 `#0e0e11`）。匿名用户可以浏览目录，需要账户的操作会打开 BirdCoder 已配置的登录界面；团队订阅只对已登录账号开放。

插件还会按自身产品应用标识读取公开的 SDKWork 应用运行时文档（`/app/v3/api/system/app/runtime?app_id=<appKey>`）中的 `membershipEnabled`。管理员关闭该应用的开关后，插件会移除侧栏入口、设置菜单钱包卡、「套餐与积分」设置分区和积分购买挂载位，阻止 `ctx.membershipPurchase` 与升级入口，并在 token-plan 模式被直接恢复时显示未开启状态。旧部署缺少该字段或运行时读取失败时会保持开启，避免因暂时故障隐藏已有功能。

算力积分购买、积分余额和兑换三个对话框采用 BirdCoder 自己的模态外观。积分余额和兑换使用 ui-primitives `Modal`；Order 拥有的充值对话框保留原有行为，其 SDKWork 调色板在 `pointsRechargeTheme.css` 中改指向 `--dsw-*` 语义别名。这些别名随 `body[data-ds-dark-theme]` 翻转，因此三个对话框在两种配色下都跟随外观设置，无需 light/dark 分支。

钱包卡的余额、购买弹窗头部的余额与设置页的总额是同一个数字：通过 SDKWork account 应用（`/token_bank/account`）读取已登录账号的 Token Bank 资产账户中「拥有」的积分。网关会为每次模型调用预扣：把预扣金额从 `availableAmount` 移到 `frozenAmount`，调用结算时再退回未用完的部分；因此只看 `availableAmount` 会在请求开始瞬间下降、请求结束时回升。各界面改为展示 `availableAmount + frozenAmount`，设置页与钱包卡还会另行标明可用/冻结拆分，于是运行中的调用不会被读成已消耗的余额。这些金额在线上以微积分（1 积分 = 1,000,000 微积分）传递，宿主先换算再显示，并保留到小数点后 4 位。Order 对话框会原样打印收到的数字，因此弹窗在把余额交给它之前先按 4 位小数取整。account 客户端独立于 Membership 和 Order 客户端缓存，读取余额不会构造后两者。

「套餐与积分」设置页用同一个钱包读取总额与拆分，并通过 `/token_bank/ledger_entries` 读取最近流水，因此钱包卡、设置页与购买弹窗三者不会互相矛盾。Membership 的积分资产（`points.balance` / `points.history`）是另一个账户，任何积分界面都不再读取它。流水行携带网关的业务类型；设置页会本地化它认识的那些类型，其余回退为原始值。

Order 对话框的目录是平台固定 1 元 = 10 算力积分的档位表（10/50/100/200/300/500/1000/5000 元），既无赠送积分也无档位折扣；其「自定义金额」入口可购买 1.00 - 10000.00 元之间的任意金额，同样按该兑换规则计价。预计到账积分读取 `GET /app/v3/api/recharges/settings` 的兑换规则，订单本身始终由服务端计价。该界面（含自定义金额）的所有文案都来自 `tokenPlan` 字典。

充值下单与兑换码核销属于用户发起的写操作，需要 IAM 会话。`TokenPlanService` 用 `requireSignedInInPlace()` 把它们挡在登录之后：应用内登录浮层盖在当前对话框之上，不会离开工作区去打开桌面欢迎页；支付界面保持在场，登录完成后同一个请求带着新凭据继续执行。用户关闭登录浮层时，界面给出本地化的 `commerce.signInRequired` 提示，而不是网关的 Bearer Token 报错。

当前环境必须提供 API 基础 URL，页面才能发起目录或 commerce 请求。配置缺失时，页面会明确提示，而不会隐式选择其他部署。

<a id="runtime-invariants"></a>
## 运行时不变量

不发布运行时不变量伴随检查；token-plan 界面从所属控制器读取权威的用量与套餐事实并做无状态渲染；刷新一致性直接由本包的客户端行为规格测试覆盖。

<a id="understand-the-implementation"></a>
## 理解实现

`@deepseek-ai/dsh-client-ui-sdkwork-token-plan` 提供 `token-plan` 应用模式。其侧栏入口是最后一个模式入口，位于独立的 Settings 席位正上方。插件同时提供设置菜单的账号钱包卡（`settings.menu.plan`）：显示已登录账号的套餐名与 Token Bank 余额——套餐名取自页面读取的同一套 Membership 服务，余额取自购买弹窗充值的 Token Bank 资产账户并按「拥有总额」展示；升级套餐打开该模式，购买积分则打开算力积分购买弹窗（`settings.pointsRecharge`），不再跳转离开菜单。同一服务还支撑设置中心的「套餐与积分」分区（`settings.section` id `points`）：可用/冻结积分拆分、Token Bank 最近流水、概览进度条与升级入口。

页面渲染 SDKWork 会员订阅目录，并组合 SDKWork Order 的结算、算力账户充值和优惠券兑换对话框。Membership 负责目录和套餐行为，Order 负责支付和充值操作。插件还提供 `ctx.membershipPurchase`：账号余额提示与 Chat 欠费失败行通过它申请本页，而不是打开托管的计费页面；已持有会员的账号随后还会看到页面上的积分购买弹窗。

目录里的套餐对比分区由共享目录自身渲染。本包不再覆盖它：共享分区已不再绘制产品标识，目录的 `components` 契约也没有 `tierCompare` 键，本地覆盖会被静默忽略。页面只通过该属性提供 commerce 对话框。

## Model Experience

无，因为 Token Plan 页面是浏览器侧 SDKWork commerce UI，其业务 HTTP 请求与 Harness 模型请求相互独立。

#### KV Cache effect

无；本包既不组装也不发送 provider 请求。

## Known Limitations and Deferred Work

- **需要实时网关**——页面依赖已配置的 SDKWork API 环境以及 Membership 和 Order 网关的实时响应；没有离线目录。设置菜单的钱包卡同样如此：未登录时不渲染，摘要读取失败时显示重试。
- **无钱包集成**——不提供 CloudRouter 钱包路由或独立的持久化钱包模式。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

IAM 会话令牌是结账凭证；环境静态 access token 只在 IAM 会话缺少 Access-Token 时补齐，未登录时作为匿名目录凭证，而 Membership 结账同时需要 Access-Token 和 authToken。API 基础 URL 缺失时页面响亮失败，而不会隐式选择其他部署。

本包里的每个 SDKWork 客户端都读取注入为 `ctx.sdkworkTokenManager` 的同一个共享 `AuthTokenManager`；`TokenPlanService` 把它作为第四个构造参数。缺少它时，所有生成的客户端都会在请求发出前抛出 `non-open-api request requires Access-Token before request dispatch`，因此 apply 注册点和页面都必须把这个实例传下去。

团队端口只在会话携带组织范围时读取组织级接口，并会记住平台返回的 `organization_scope_required`（`40301`），不再重复该请求：个人范围的登录无法满足它，重试只会在目录上覆盖一层错误。该状态下 `memberships/team/subscription` 仍能优雅降级（返回 `hasSubscription: false`），而 `memberships/team/seats` 会拒绝——这一规范层面的不对称由客户端吸收，而不是暴露给用户。

构造任何生成客户端之前，已配置的 API 基础 URL 会先归一化为网关源：已配置的 `/app/v3/api` 后缀会被去掉一次，避免客户端自己的路径前缀被重复拼接。

四个受众的套餐卡片都渲染共享的 `SdkworkSubscriptionCatalogPlanCard`：标题、价格、说明、亮点区和购买按钮区域一致，按钮上方的区块使用固定高度，使同一行卡片的购买按钮保持在同一水平线上；受众主题只改变强调色，受众差异保留在各自的功能槽位中（团队席位步进器与合计、天使/私董会名额信息、按钮下方的权益列表）。团队套餐权益按计划等级从会员应用接口读取，与个人、天使与私董会权益列表一致。

团队套餐目录是公开的，团队账号数据不是。页面始终把团队端口（`team` 属性）连同 `signedIn` 一起交给共享目录页：未登录访客能看到与登录买家相同的套餐卡片、按席位价格、折扣标签、席位步进器与合计，这些都来自公开的 `packages` 与 `package_groups` 读取。访客态下界面不会请求 `team/subscription` 与 IAM 成员关系（两者都会返回 401），购买动作交给登录界面而不是订单服务，因为订单必须有归属。此时套餐按钮文案为「登录后订阅」。只有当字典为共享包按 key 请求的每条团队界面文案都给出中英两种取值时，英文宿主才不会渲染出中文团队页；缺失的 key 会回落到共享包的中文默认值。客户端规格会拒绝任何英文取值仍含中日韩字符的 `token_plan.team.*` 条目。目录页的登录交接使用 `openSignInOverlay` 而不是设置菜单的 `openSignIn` 手势：后者可被配置为整页账号页，会卸载目录页并丢掉访客已选的套餐；登录浮层让目录页保持挂载，访客登录后会带着原来的选择回到团队页。

**组织范围与企业认证。** 页面不再询问由哪个组织支付。本界面隐藏了共享团队面的组织头部、组织选择器和 `organization_scope_required` 提示，购买步骤也不再打开组织选择器：订单直接使用当前已登录会话创建，计费范围由服务端从已验证凭据解析（`API_SPEC.md` §10、`FRONTEND_SPEC.md` §6）。因此端口不会强制走 IAM 的登录时组织选择挑战——已登录买家不会再被送回登录按钮——平台无法服务的范围会作为订单自身的失败返回。没有组织的账号会打开宿主认证入口：已有组织运行 `sdkwork-iam` 的 PC 企业认证向导，没有组织则提交 `sdkwork-company` 的企业入驻申请。两条路径都使用共享的 `sdkworkTokenManager` 和生成的 app 客户端；页面不会自建凭据传输。认证或入驻成功后重新挂载目录，使下一次读取能看到新组织。

</details>
