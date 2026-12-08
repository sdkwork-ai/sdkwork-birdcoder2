# Agent Note: sync the expert capability surface with agency-agents 1.4.5

Status: implemented

[English](2026-12-09-expert-capability-1-4-5-sync.md) | 中文

## Problem

本仓内置专家包于 2026-11-25 从 `@michengai/dsh-agency-agents` 移植过来，随后又加入了召唤绑定、SDKWork 目录覆盖层与按专家选择模型。上游此后发布了 v1.4.5（main `80e3689`，2026-12-08）：为三个名册条目补上了中英文描述对，完成了八语界面收尾，并重新验证了对 DeepSeek Harness `0.2.3-alpha.4` 的兼容。

SDKWork 产品保留自己的市场页与 composer，所以「同步上游最新」不能等同于照搬上游面板。需要判断的是：这次同步应该带上专家能力与数据，还是连上游的展示层一起带上。

## Decision

专家能力与数据对齐上游 `v1.4.5`；SDKWork 界面保持现状。这是功能对齐，不是界面移植。

- **名册数据以上游为准。** 上游 1.4.5 改动的三个条目在英文资产与生成的 `src/client/roster.ts` 中同时带中文描述与英文 `descriptionEn`（`engineering-knowledge-graph-engineer`、`research-synthesist`、`specialized-master-plan-architect`）。英文与中文两套资产现在与上游 v1.4.5 逐字节一致，因此 Host 人设加载、设置页画廊与市场兜底看到的是同一位专家、同一段描述。
- **Host 能力面在 1.4.5 上已是最新。** 1.4.0/1.4.1 加入按任务的模型与推理强度选择、PTC/按步骤的工具发现以及去重的工具查询诊断；1.3.0 加入原生 Agent Team 路径；1.3.1 完成创建流程本地化；1.2.32 提高简报上限并让 `summonTaskMaxChars` 同时约束工具描述与校验。这些都在本包中，而 1.4.2 到 1.4.5 不再包含 Host 代码变更（1.4.4 只重新验证宿主版本，其余都是面板 UI）。
- **上游的界面改动明确不跟进。** 紧凑选择器（1.4.2）、移动端弹层几何（1.4.3）与八语面板词典（1.4.5）属于本产品并不挂载的上游面板。市场页、composer chip 与 `@` 选择器保持现有界面；只有会改变「专家能做什么」的行为才在范围内。
- **DSH 接缝保持显式。** `sdkwork_list_experts`、单个/批量召唤、三个专家团工具与四个 AI 创建工具经 `ctx.tools.register` 注册；召唤与专家团提示词分节经 `ctx.systemPrompt.section` 注册；子代理经 `ctx.subagents.startActivation` 启动，会话级设置存于 `sdkwork-experts` 命名空间，原生专家团通过 `agentTeams`/`subagents` 服务对解析。能力回归用真实 `apply` 加一个 Cordis 假上下文跑这些接缝，而不是测面板。

## Alternatives considered

**连界面一起照搬上游发布。** 上游面板、弹层几何与文案都不是本仓出货的产品；用它们替换市场页与 composer，会丢掉 SDKWork 的导航、目录覆盖层与召唤 chip，却换不来任何能力。

**冻结在 1.4.1，把 1.4.5 当作纯 UI。** 这样会漏掉三条名册描述：中文宿主下，兜底名册与设置页画廊仍会显示只有英文的描述；那是专家内容，不是装饰。

**直接以上游源码替换 Host 半边。** 上游工具名没有 `sdkwork_` 前缀，也没有 SDKWork 目录覆盖层、召唤绑定与设置兼容层；原样替换会打断所有调用现有工具的市场、IM 与 OpenMausBot 消费方。

## Consequences

- 每位内置专家在英文资产里都有英文描述，在中文资产里都有中文描述；此前只有英文的三条不再回退到错误语言。
- 功能面由一套能力回归钉住：专家团列表/读取、三人团召唤、带部分失败的批量召唤、自定义专家与专家团草案存储、原生 Agent Team 解析，另加原有的单专家召唤、模型选择与绑定测试。
- 界面不动：本次同步不触及市场、composer、选择器或设置页布局。
- 后续上游 UI 发布仍不在范围内，除非它改变专家能做什么；后续名册、提示词或工具发布应像本记录一样同时更新资产与 `roster.ts`。
- 验证：`expert-capabilities.host.spec.ts` 覆盖能力矩阵；现有 `summon-expert.host.spec.ts`、`model-selection.host.spec.ts`、`summon-binding.host.spec.ts`、`summon-chip.client.spec.tsx` 与 `apply.client.spec.ts` 覆盖召唤、模型、绑定与市场交接；两套资产与上游 v1.4.5 逐字节比对一致。

## Related

- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.zh.md) — 拥有本记录同步的包，以及它所替代的子模块移除。
- [Summon an expert from its market card](2026-11-30-expert-card-summon.zh.md) — 拥有召唤绑定与 chip，本记录保留其 Host 门禁。
