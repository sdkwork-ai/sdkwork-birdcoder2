# Agent Note: summon an expert from its market card

Status: implemented

[English](2026-11-30-expert-card-summon.md) | 中文

## Problem

专家 tab 的卡片网格此前只能「立即体验」：动作在内置专家包里启用该 slug，然后把一个光秃秃的 `@<名称>` 作为新会话首条消息发出。这个点名说明了是谁，却不带任何任务，于是该包的召唤契约没有可委派的对象，主控模型只能回头问用户要专家做什么。产品实际在卖的能力——召唤，输入框按钮与专家团卡片的「召唤专家团」都用的这个词——在展示专家的那张卡片上根本触达不到；而一个「一开始就消失」的召唤（因为它是一条已发出的消息）让用户没有任何东西可看、可撤销、可限定范围。

目录背后还有两处维护缺口。`sdkwork-specs` 的目录生成器仍从 `src/team-contract.ts` 读取内置专家团文案，而本仓已把它移到 `src/locales/team-descriptions.ts`，导致漂移检查完全跑不起来：数据面与包之间是否对齐无法验证。该包设置面板传给汇总标签的宿主语言被收窄成 agency 子集，丢掉了 ru/ja/fr/de 的复数形式——那个标签正是用 `Intl.PluralRules` 选形的。

## Decision

专家卡片的主操作改为**召唤专家**：启用该专家、开一个新会话，并把它绑定到该会话。这条绑定——而不是一条已发出的消息——才是召唤：

- **绑定留在 Host。** `src/summon-binding.ts` 持有一张有上限、有校验的表：会话 id → 至多 8 位专家，每位带稳定 slug、告诉模型使用的显示名，以及 composer chip 绘制的卡片头像字形。浏览器经 `agencyAgents` Remote（`setSummoned`、`getSummoned`）写入，因此绑定存在提示词装配能读到的地方；头像只是展示，不进入提示词。
- **新增提示词分节负责委派。** `agency:summon`（order 119）在会话没有绑定时贡献空文本，有绑定时点名被绑定的专家，并规定该会话中携带任务的消息都用 `summon_expert`（绑定多位时用 `summon_experts`）委派。它还写明问候、关于专家本身的问题与其他非任务内容是被回答而不是被委派的——这些消息使用的说话身份由[召唤专家身份注记](../bug-fix/2026-12-13-summoned-expert-speaks-for-conversation.zh.md)拥有——写明用户加的绑定不归模型自己添加，以及消息里显式点名的专家优先。
- **composer 默认不挂常驻专家入口。** 插件不再把选择器注册到工具行：在召唤之前 composer 保持干净，召唤入口是专家 tab，`@` 选择器仍是会话内点名专家的方式。`AgentsButton` 仍然导出，供需要内嵌选择器的组合使用，但本产品不挂载它。
- **chip 就是可见状态。** `src/client/summon-store.ts` 只保留 Host 的答复，`src/client/summon-chip.tsx` 在工具行（`conversation.input.left`）把它渲染在权限控件旁：静止时显示专家卡片头像与姓名，hover 或键盘聚焦时在末尾展开叉号；触屏与粗指针设备常显叉号，因为手机没有 hover。没有头像的旧绑定回退为姓名的首字。叉号把该专家从会话中移除，绑定与委派随之消失。chip 挂载时从 Host 水合，因此刷新后的 composer 描述的是会话本身而不是这个标签页的记忆；写入被拒时 chip 保持原样。浏览器半边在读取专家目录之前就注册了 chip，因此一次缓慢或不可用的设置 Remote 不会让已绑定的会话失去它的 chip。
- **绑定优先于启用门禁。** 召唤工具仍拒绝部署未启用的专家，但本会话已绑定的那位除外。市场会先启用再绑定，但那次设置写入可能输掉 revision 竞争或被拒；绑定是用户明确表达的意图，chip 也把该专家展示为已生效，因此 Host 在该会话内兑现绑定，而不是让 chip 承诺的委派失败。
- **市场只负责请求。** `ui-sdkwork-markets` 启动启用专家的写入但不等待它，随后开会话并调用该包的 `agencyExpertSummon` 客户端服务；它不画 chip、不拥有绑定。开会话走 `uiWorkspace.openWorkspace`——Workspace 表面的导航能力——因为本插件同时注入的 runtime workspaces 读面没有会话流方法。`openWorkspace` 还会在打开之前给出它复用或新建的会话，绑定因此能指向正确的对话；旧的 `startSession` 等待只保留为更早 Workspace 表面的回退。启用是名册治理，不是召唤本身：等待那次设置写入会让一次缓慢或不可用的 Remote 决定会话是否打开。绑定会声明这是一次刚开的新会话，因此也跳过只会回答「还没有绑定」的初次 Host 读取。没有该包（两行关闭）的组合退回旧的交接方式——会话带着专家引用打开——而不宣称一条无人拥有的绑定。
- **任务在 composer 里输入。** 简报弹窗被移除：专家已绑定并显示在输入框控件旁，任务就写在用户一贯写的地方并发送。卡片不再替用户发送任何消息。

数据桥现在按该包当前的结构读取。`sdkwork-specs` 的生成器在该模块存在时从 `src/locales/team-descriptions.ts` 读取 `TEAM_DESCRIPTIONS` 与 `TEAM_CONSTRAINTS`，否则回退到 `team-contract.ts`，因此再次调整包内词典结构不会悄悄让漂移检查失效。`sdkwork-agents` 的 seed 生成器在每次读取时归一化行尾，因为 Windows 检出会把已提交的 LF seed 落成 CRLF，逐字节比较会报出并不存在的漂移。设置面板现在拿到的宿主原始语言（`getRawLocaleActive()`，依次回退到 `document.documentElement.lang` 与 `en`），汇总标签需要的复数形式因此恢复。

## Alternatives considered

**弹窗收集任务简报后立即发送。** 这是该动作最初的形态，它把召唤变成一条在用户还没开始写之前就不可逆的消息：用户本想先追问一句，专家却已带着「审阅这个」到场。它也不留下任何可展示、可撤销的状态，而 chip 正是为此存在。

**通过 runtime workspaces 提供面开会话。** 那个提供面同时是本插件注入的读面，并没有 `startSession`；调用在点击时抛错，召唤根本到不了绑定。New Session 是导航能力，因此归 `uiWorkspace`。

**把专家引用插入草稿，让宿主的行内 chip 充当展示。** 行内 chip 位于文本区域内、工具行上方；移除它等于编辑消息。产品要求的是权限控件旁的一个控件——它管辖的是整个会话，而不是下一条消息里的一个词。

**绑定只放在客户端状态。** 刷新或重开的 composer 会丢掉 chip，而会话的提示词仍在委派——展示与指令互相矛盾。宿主要装配提示词，所以绑定必须由 Host 拥有，由浏览器读回。

**发送时由客户端补上引用。** 浏览器插件无法拦截 composer 的提交；提前把引用写进草稿又是行内 chip。模型只能靠提示词分节被指示，而那份权威在 Host。

**把启用写入作为绑定的前置条件。** 输掉 revision 竞争的一次设置写入会让会话里根本没有专家，尽管用户确实召唤了一位、提示词分节也已点名它。绑定是用户的决定，Host 不必把名册默认值当作更强的证据。

**把绑定存进 `agency-agents` 设置文档。** 设置是持久的部署数据；绑定是会话级的 composer 状态，随会话结束。写进去会在重启后变成过期的委派。

## Consequences

- 召唤现在有一个「持续到被移除」的状态，用户看得见也撤得掉，而那一段委派说明只在该状态存在时存在。由哪位专家处理这个会话，一眼可知，且按会话区分。
- chip 的移除动作不再与专家名争夺注意力：指针或键盘焦点到达时才出现，在没有 hover 的触屏上则保持可达。
- 召唤不再依赖启用设置写入落地，也不再依赖新会话的初次绑定读取：市场侧发起启用但不等待它，绑定直接写入刚开的会话，而已启用名册仍决定 `@` 选择器和 `sdkwork_list_experts` 在其他地方提供什么。
- 召唤或移除专家只改写 `agency:summon` 段落，缓存前缀从该分节起失效；没有绑定的会话不为该分节付出任何 token。
- 绑定是进程内的：重启会连 chip 一起丢掉绑定，会话回到主控。要持久化就得把临时的 composer 状态写进部署文档，这正是本决策拒绝的。
- 没有专家包时召唤会降级：会话仍带着专家引用打开，但不出现 chip、也没有东西去委派。页面不会伪造一条它无法拥有的绑定。
- 每张专家卡片都展示了可见的主操作；原先悬停才出现的「立即体验」移入详情弹窗，卡片底部不再把唯一动作藏到指针出现之前。
- 目录数据面重新可验证：`sdkwork-specs` 的 `expert-catalog:check` 报告 331 位专家、22 个分类、5 个专家团且无漂移；`sdkwork-agents` 的 `check:expert-catalog` 依据 manifest 校验 331 位专家、22 个分类、5 个专家团、15 位成员、6 个精选集合、331 条市场画像与两套语言 seed。Windows 检出不再仅因行尾差异让 seed 检查失败。
- 验证：`summon-binding.host.spec.ts` 覆盖 Host 绑定（替换、去重、上限、非法输入、防御性拷贝、保留或丢弃的头像字形）与零位/一位/多位专家的分节文本；`summon-chip.client.spec.tsx` 覆盖头像与姓名并列的 chip、从 Host 恢复、叉号移除、写入被拒时 chip 不变、初次 Host 读取一直不答复时的新会话绑定、store 的合并语义，以及「慢读不得覆盖更新的写入」；`summon-expert.host.spec.ts` 覆盖召唤回路、停用门禁与放行的已绑定专家；`summon-expert-action.client.spec.ts` 覆盖开会话 → 绑定、永不阻塞召唤的尽力启用、被挂起的启用写入与全部降级路径；`apply.client.spec.ts` 覆盖报告落点会话的导航器、复用已选中的空白成员，以及 `startSession` 回退；`experts-catalog-page.client.spec.tsx` 覆盖卡片与详情弹窗两个召唤入口；`markets-page.client.spec.tsx` 覆盖页面透传召唤。`packages/bundle/web-app/tests/built-in-expert-market.spec.ts` 仍钉住该包、面板 key 与两行组合。
- 不在此处归属：331 位专家的主题标签。上游名册与重新生成的目录都没有标签，因此卡片继续以分类兜底作为主题 chip，而不编造标签。

## Related

- [One cloud expert catalog for the Experts tab](2026-11-28-expert-market-one-cloud-catalog.zh.md) — 归属本记录扩展的目录与卡片动作。
- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.zh.md) — 归属卡片召唤所经的那个包。
- [The summoned expert speaks for the conversation](../bug-fix/2026-12-13-summoned-expert-speaks-for-conversation.zh.md) — 取代本记录对被绑定会话非任务消息由谁说话的回答。
