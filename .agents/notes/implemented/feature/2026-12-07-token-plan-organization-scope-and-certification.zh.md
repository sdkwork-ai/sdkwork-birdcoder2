# Agent Note: Token Plan 组织范围与企业认证

Status: implemented

[English](2026-12-07-token-plan-organization-scope-and-certification.md) | 中文

## 问题

Token Plan 的团队目录在买家还没选套餐时就展示了账号范围的组织头部（“所属组织 / 未选择组织”）和组织选择器。产品规则相反：页面只负责展示价格，组织只在购买发起订单时解析；没有组织的账号应被引导到企业认证，而不是被告知不能购买。

共享会员界面只要拿到 overview 就会渲染组织头部，购买步骤在存在多个组织时要求买家选择。Token Plan 之前没有提供企业认证回调，因此无组织分支没有可走的路径。

## 决策

Token Plan 用限定在 `[data-token-plan-catalog]` 下的选择器隐藏共享团队面的组织头部、组织选择器和 `organization_scope_required` 提示。保留“先购买后绑定”面板：该规则之前已付款但未绑定组织的团队订阅没有其他恢复入口。

团队端口把调用者的 IAM 成员关系收敛为一个计费范围：主组织，否则所有者/管理员组织，否则第一个。购买流程因此不会渲染多组织选择器。没有成员关系的调用者以空列表进入购买步骤，共享界面会调用 `startEnterpriseCertification`。

端口的 `switchOrganization` 故意不调用 IAM 的 `organizationSelection`。组织由服务端从已验证凭据解析，已登录会话本身已按其 token 限定范围；旧调用只在登录挑战仍开放时成功，否则返回 400，于是已认证买家反而看到登录按钮。订单调用本身就是检查：会话范围无法服务的订单会带着服务端给出的原因失败。

页面宿主 `EnterpriseCertificationDialog`。已有组织通过生成 IAM app SDK 上的宿主适配器创建 `sdkwork-iam` 认证 controller，并渲染 `SdkworkIamPcEnterpriseCertification`；没有组织的账号提交 `sdkwork-company` 的 `joinApplications.create` 入驻申请。两个客户端都使用注入的 `sdkworkTokenManager`。认证或入驻完成后重新挂载目录，使下一次成员关系读取看到新组织。

IAM 适配器以生成 SDK 为准，而不是 H5/小程序适配器：profiles 在 `items`，返回项已解包，请求选项是 `{ signal }`，证据通过 `iam.enterpriseCertificationEvidence` 上传并携带必需的 `organizationId` 查询参数，所有失败都映射为 `SdkworkEnterpriseCertificationError`。

## 备选方案

**保留组织头部和选择器。** 这会在买家选套餐前询问计费范围，并与服务端解析租户的规则冲突。已否决。

**基于 `SdkworkTeamPlanCards` 自建独立团队购买面。** 这样能完全去掉选择器，但也会丢掉坐席目录、坐席策略、订阅摘要、绑定步骤和共享结算弹窗，并重复支付生命周期。本次否决；这些账号功能仍由共享界面拥有。

**修改共享会员包来隐藏头部。** 该包对本仓库只读。已否决；宿主用自己的选择器作用域隐藏界面。

**让无组织分支什么都不做。** 购买无法完成，买家也得不到解释。已否决；对话框解释要求，并同时提供 IAM 向导和企业入驻申请。

## 影响

- 页面不再包含组织选择器；购买步骤是唯一解析计费范围的地方。
- 会话范围无法服务团队订单时，现在直接暴露该订单失败，而不是要求登录，因为客户端不会声称自己无法证明的范围。
- 企业入驻审批创建 IAM 组织是服务端依赖。客户端只提交申请并说明审核状态，无法通过 IAM app API 创建组织。
- 认证对话框由宿主拥有且可复用；以后抽取为独立客户端包时只需移动对话框及其 gateway。

## 相关记录

- [Token Plan](../../../../packages/client/ui-sdkwork-token-plan/README.zh.md)
- [SDKWork 客户端凭据接线](../../../../AGENTS.md#sdkwork-client-credential-wiring-merge-stable-contract)
