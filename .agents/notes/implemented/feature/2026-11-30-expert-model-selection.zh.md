# Agent Note: port the upstream per-task model selection for experts and teams

Status: implemented

[English](2026-11-30-expert-model-selection.md) | 中文

## Problem

本 fork 移植自上游 `@michengai/dsh-agency-agents` 的 `1.3.x` 线。此后上游先后发布 `1.4.0` 与 `1.4.1`：`1.4.0` 为单专家、专家批与专家团加入按任务的模型与推理强度选择，`1.4.1` 让插件适配 DeepSeek Harness `0.2.3-alpha.3`（按步的工具可见性、PTC 模式、提示词步上下文透传）。本仓的上游源码 checkout 现已停在 `v1.4.1`，两者因此确有差异：面对「SDKWork 专家插件是否与上游包一致」这个问题，只能回答「一致到 1.3.2，而不是当前发布」。差异之处是模型可见的——`summon_expert`、`summon_experts` 与 `summon_expert_team` 不接受模型路线，提示词也从不提到 `list_subagent_models`——所以落后对模型可见，对任何在对话里要求更省模型的人也可见。

## Decision

本 fork 以上游 `1.4.1` 的 Host 侧增量为准，仅在本仓约定与 SDKWork 身份要求处做适配：

- **`src/model-selection.ts` 作为单一模块移植。** 它归一化 `{ provider, model, reasoning_effort }`，把批默认值与逐项覆盖、团队默认值与 `member_models` 合并；经宿主的 `parentAgentOptionsForDelegation` 读取父路线（失败则回退代理自身 options）；只有在宿主授权时才解析子路线：provider 必须声明 `agentOptions`、`provider`/`model` 必须成对、`reasoning_effort` 需两者齐备，且路线必须出现在宿主的子智能体模型选择策略中——策略未开启时只能等于父路线。路线经 `llm.resolveCallConfig` 预检并检测预检期间的热替换；未传任何模型参数时短路返回 `undefined`，普通召唤继续沿用会话模型。
- **三个召唤工具携带这些参数。** `summon_expert` 增加 `provider`/`model`/`reasoning_effort`；`summon_experts` 增加整批默认值与逐项同名参数；`summon_expert_team` 增加团队默认值与 `member_models`。成员路线进入两个引擎：subagent 引擎把 `agentOptions` 传给每个成员运行；native 引擎把它传给 `startActivation`，并在复用已有原生队友时明确说明「沿用创建时模型」，而不是默默忽略覆盖。
- **提示词指引以宿主工具为条件。** 只有当 `list_subagent_models` 对调用代理可见时，`agency:experts` 与 `agency:teams` 才追加「传模型参数前先用它查询已授权路线」那句；可见性由新增的 `isHostToolVisible` 判定（同时支持老宿主的三参 `tools.get` 与 `0.2.3-alpha.3` 的两参 `get`/`registered`，并对意外查询失败按实例去重告警）。没有模型选择的宿主不会被要求调用它没有的工具。
- **工具可见性只有一处实现。** `resolveTeamEngine` 的原生就绪探测改用 `isHostToolVisible`，不再直接摸 `agent.ctx.tools.get`，因此团队模式与提示词指引对「代理能看见什么」的判断一致。
- **八种语言补齐文案。** 十个宿主错误键（zh/en 以及既有的 pt/es 宿主集）与每个团队语言的十四个键解释每一次拒绝——缺配对、路线不允许、宿主策略无效——而不是抛出原始错误。
- **`@deepseek-ai/dsh-subagent` 成为真实依赖。** `parentAgentOptionsForDelegation` 是纯宿主 helper，因此本包把它声明为 dependencies-only 的安全导出（在仓库依赖策略中登记 `parentAgentOptionsForDelegation`），既不复刻宿主的路由规则，也不宣称它并不需要的单例身份。

## Alternatives considered

**停在 1.3.x。** 那样就无法回答「是否与当前上游一致」，并且发出的召唤契约无法满足用户显式指定的模型请求——而这正是 1.4.0 新增的能力。

**在本地复刻路由规则。** 授权规则（允许路线、父路线回退、预检、provider 能力）属于宿主。本地副本会随每次宿主发布漂移，还可能接受宿主随后拒绝的路线。只有「宿主 helper + 其策略」这种读法能在跨宿主版本时保持正确。

**把子代理依赖放进 `peerDependencies`。** peer 边用于共享身份与模块状态；`parentAgentOptionsForDelegation` 是无状态 helper，依赖策略因此把它归类为安全宿主导出；用 peer 边只会让每个 profile 多出一份包副本而没有任何收益。

**无条件输出模型指引。** 没有子智能体模型选择的宿主没有 `list_subagent_models`；要求模型调用它会在此类会话的每一轮都产生失败的工具调用。决定因素是可见性，不是语言。

**请求的路线被拒时静默回退会话模型。** 这正是 1.4.0 明确拒绝的失败形态：用户要了一个模型，却悄悄得到另一个。

## Consequences

- 专家或专家团召唤现在可以运行在指定的 provider/model/推理强度上；省略请求则保持沿用当前会话模型的既有行为。
- 被拒的路线会用调用方语言说明原因（需成对提供、路线不允许、宿主策略无效、预检期间 provider 变化、provider 不支持 `agentOptions`），并且只在宿主授权后继续。
- 已在运行的原生队友保留创建时的模型；派发结果现在会说明这一点，而不是暗示覆盖已生效。
- 模型指引那句只在 `list_subagent_models` 可见时进入缓存前缀，因此获得或失去该工具时分节只移动一次；其余提示词不变。
- 仓库依赖策略新增一条分类（`@deepseek-ai/dsh-subagent#parentAgentOptionsForDelegation`），本包把该 peer 声明为 dependencies-only 边。
- 验证：`tests/model-selection.spec.ts` 移植上游 13 例套件（请求归一化、批与团队合并、父选项读取、策略授权、预检与热替换）。`tests/summon-expert.host.spec.ts` 用包内真实名册启动真实 Host `apply`，证明产品所称的「召唤」这条链路：十个工具与三个提示词分节完成注册；`summon_expert` 为被点名专家启动一次子代理（`delivery: 'caller'`、带专家显示名与任务 prompt、调用方未指定模型时 `agentOptions` 为空）；其结论作为工具结果返回；子代理失败以失败呈现而不是伪造结论；未知或未启用专家、只给半边模型参数都不会启动子代理；已授权路线抵达子代理，未授权路线不会。`markets + experts` 全量通过；包内 host/client 两个工程 `tsc -b` 通过；`pnpm --filter @deepseek-ai/dsh-client-ui-sdkwork-experts run bundle` 产出两个入口；`verify-package-dependencies` 报告 176 个包符合策略。
- 仍归上游所有：发布节奏。未来的上游发布需要同样做一次增量评审；本记录不会把 fork 自动钉在某个版本。

## Related

- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.zh.md) —— 本条令其保持最新的那次移植。
- [Summon an expert from its market card](2026-11-30-expert-card-summon.zh.md) —— 其工具现在接受模型路线的召唤表面。
