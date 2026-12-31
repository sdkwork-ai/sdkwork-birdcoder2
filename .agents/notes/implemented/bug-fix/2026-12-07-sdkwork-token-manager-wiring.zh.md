# Agent Note: SDKWork 客户端 token-manager 接线

Status: implemented

[English](2026-12-07-sdkwork-token-manager-wiring.md) | 中文

## 问题

生成的 SDKWork 应用客户端只从自己的 `AuthTokenManager` 解析 `Access-Token`；没有绑定 manager 时，它在请求发出前抛出 `non-open-api request requires Access-Token before request dispatch`。各功能包让这些客户端共用一个 manager，而该 manager 通过 IAM 发布的 `ctx.sdkworkTokenManager` 服务到达它们。

三个缺口让功能包可以不带这个服务上线。包的 emit 工程设置了 `noCheck`，因为同级 SDKWork 源码无法在声明中可移植地命名，于是 `tsc -b` 会接受缺少必填 `tokenManager` 的构造调用。包本地的 `tsconfig.tests.json` 漂移检查存在，但没有任何门禁运行它，而且很多此类检查本来就是红的。单元测试用自己的 manager 构造服务，因此从不经过生产 apply 点。Token Plan 曾以一个三参数的 `TokenPlanService` 构造调用去调用四参数服务；目录、钱包和购买数据都在请求发出前失败。Collections 与模型价格分组也有同样的遗漏。

## 决策

IAM 拥有凭据传输，并将其发布为 `ctx.sdkworkTokenManager`；它的 `/client` 入口声明 `Context` 增强，因此导入 IAM 客户端类型的消费方能看到该服务。只有 IAM 写凭据；credential entry 可以拥有登录前的 bootstrap manager。

每个 SDKWork 客户端包在 `inject` 中列出 `sdkworkTokenManager`，读取 `ctx.sdkworkTokenManager`，并把该实例传给每个生成的客户端，以及每个构造函数或 options 需要 `tokenManager` 的服务。Token Plan、Collections 和模型价格分组遵守这条规则；Deploy、Message Center 与 About 也使用共享 manager：`DeployHost` 和 `MessageCenterService` 要求必填 `tokenManager`，About 安装信息客户端读取 `ctx.sdkworkTokenManager`。

commerce 客户端与 account、team 客户端使用同一条 app-API 源归一化规则：在构造生成的 Membership 与 Order 客户端之前，先去掉已配置的 `/app/v3/api` 后缀，避免客户端自己的路径前缀被重复拼接。

`scripts/verify-sdkwork-token-manager-wiring.ts` 以语法感知方式检查该规则。使用 `AuthTokenManager` 的包必须声明该服务并读取它；apply 入口中的 `new` 表达式在其类需要 token manager 时必须传入一个。检查通过 `pnpm run verify-sdkwork-token-manager-wiring`、`pnpm typecheck` 与 `check:architecture` 运行。

`check:architecture` 还会运行既有的 `sdkwork-specs` `check-token-manager-bootstrap-fallback.mjs` 门禁，它拥有会话 manager 的 bootstrap 规则。规范本身已经是权威；本仓库此前没有运行它的检查器。

`typecheck:sdkwork-contracts` 运行 IAM 与 Token Plan 这两个已转绿包的完整 `tsconfig.tests.json` 检查；每个检查覆盖该包组合的生成 SDK 源码。Token Plan 页面不再提供 `tierCompare` 目录组件：共享目录已移除该 host-components 键，并自己绘制不带产品标识的套餐对比。

## 备选方案

**每个功能保留私有 manager。** Deploy、Message Center 与 About 最初这样做。集成规范要求每个会话上下文只有一个 manager；私有 manager 会错过会话变更与组织切换。作为目标状态已否决；三者现在都使用 `ctx.sdkworkTokenManager`。

**依赖 emit 工程的 `noCheck`。** 在声明中覆盖同级闭包时它必不可少，但它不是检查。emit 工程保持 `noCheck`；不产出声明的 `tsconfig.tests.json` 才是门禁。

**立刻运行所有包的 `tsconfig.tests.json`。** 多数包因缺少 Context 增强和更早的 SDK 漂移而变红，全量门禁会被忽略。已转绿的集合随包修复逐步扩大。

**保留 Token Plan 的 `tierCompare` 覆盖。** 共享的 `SdkworkSubscriptionCatalogHostComponents` 没有 `tierCompare` 键；对象展开隐藏了多余属性，覆盖从未被渲染。已否决；删除死组件及其测试。

## 影响

- 缺少 manager 或缺少构造参数会在本地门禁失败，而不是到达一个读不到目录、钱包或购买记录的页面。
- 校验器只豁免 IAM（发布 manager）与 credential entry（拥有登录前的 bootstrap manager）；新的私有 manager 会立即被标记。
- `pnpm typecheck` 增加了两个针对同级 SDKWork 源码的 no-emit 检查。
- Token Plan 页面渲染共享的套餐对比，包括该共享分区自己的标识策略。

## 相关记录

- [SDKWork 客户端凭据接线](../../../../AGENTS.md#sdkwork-client-credential-wiring-merge-stable-contract)
- [Token Plan](../../../../packages/client/ui-sdkwork-token-plan/README.zh.md)
