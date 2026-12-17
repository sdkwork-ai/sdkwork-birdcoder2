# Agent Note: summon an expert from its market card

Status: implemented

[English](2026-11-30-expert-card-summon.md) | 中文

## Problem

专家 tab 的卡片网格此前只能「立即体验」：动作在内置专家包里启用该 slug，然后把一个光秃秃的 `@<名称>` 作为新会话首条消息发出。这个点名说明了是谁，却不带任何任务，于是该包的召唤契约没有可委派的对象，主控模型只能回头问用户要专家做什么。产品实际在卖的能力——召唤，输入框按钮与专家团卡片的「召唤专家团」都用的这个词——在展示专家的那张卡片上根本触达不到；而一个「一开始就消失」的召唤（因为它是一条已发出的消息）让用户没有任何东西可看、可撤销、可限定范围。

目录背后还有两处维护缺口。`sdkwork-specs` 的目录生成器仍从 `src/team-contract.ts` 读取内置专家团文案，而本仓已把它移到 `src/locales/team-descriptions.ts`，导致漂移检查完全跑不起来：数据面与包之间是否对齐无法验证。该包设置面板传给汇总标签的宿主语言被收窄成 agency 子集，丢掉了 ru/ja/fr/de 的复数形式——那个标签正是用 `Intl.PluralRules` 选形的。

## Decision

专家卡片的主操作与专家团卡片的操作都是**召唤**：启用所选对象、打开会话、聚焦输入框，并把它绑定到该会话。这条绑定——而不是一条已发出的消息——才是召唤：

- **绑定留在 Host。** `src/summon-binding.ts` 持有一张有上限、有校验的表：会话 id → 至多 8 个所选对象，包括专家与至多一个专家团，每个对象带类型、稳定 slug 或专家团 id、告诉模型使用的显示名，以及 composer chip 绘制的卡片头像字形。浏览器经 `agencyAgents` Remote（`setSummoned`、`getSummoned`）写入，因此绑定存在提示词装配能读到的地方；头像只是展示，不进入提示词。
- **新增提示词分节负责委派。** `agency:summon`（order 119）在会话没有绑定时贡献空文本，有绑定时点名被绑定的专家或专家团，并规定该会话中携带任务的消息都用 `summon_expert`（绑定多位专家时用 `summon_experts`）委派给专家，或用 `get_expert_team` 后接 `summon_expert_team` 委派给专家团。它还写明问候、关于所选对象本身的问题与其他非任务内容是被回答而不是被委派的——这些消息使用的说话身份由[召唤专家身份注记](../bug-fix/2026-12-13-summoned-expert-speaks-for-conversation.zh.md)拥有——写明用户加的绑定不归模型自己添加，以及消息里显式点名的对象优先。
- **composer 默认不挂常驻专家入口。** 插件不再把选择器注册到工具行：在召唤之前 composer 保持干净，召唤入口是专家 tab，`@` 选择器仍是会话内点名专家的方式。`AgentsButton` 仍然导出，供需要内嵌选择器的组合使用，但本产品不挂载它。
- **chip 就是可见状态。** `src/client/summon-store.ts` 只保留 Host 的答复，`src/client/summon-chip.tsx` 在 composer 工具行（`conversation.input.left`）把它渲染在权限控件右侧：静止时显示专家卡片头像或专家团图标与姓名，hover 或键盘聚焦时在末尾展开叉号；触屏与粗指针设备常显叉号，因为手机没有 hover。没有头像的旧绑定回退为姓名的首字。叉号把所选对象从会话中移除，绑定与委派随之消失。store 串行化同一会话的写入，使连续快速召唤合并而不是互相覆盖；新专家团替换旧专家团，而专家可累加。chip 挂载时从 Host 水合，因此刷新后的 composer 描述的是会话本身而不是这个标签页的记忆；写入被拒时 chip 保持原样。浏览器半边在读取专家目录之前就注册了 chip，因此一次缓慢或不可用的设置 Remote 不会让已绑定的会话失去它的 chip。
- **绑定优先于启用门禁。** 召唤工具仍拒绝部署未启用的专家或专家团，但本会话已绑定的对象除外。市场会先等待启用完成再绑定，并以 toast 报告启用失败；但已绑定的对象即使之后被名册写入停用，仍在该会话内可运行，因为绑定是用户明确表达的意图，chip 也把所选对象展示为已生效。
- **市场负责请求、报告与聚焦。** `ui-sdkwork-markets` 等待所选对象启用完成（因此启用被拒会带着原因使召唤失败），随后打开会话、聚焦其输入框，并调用该包的 `agencyExpertSummon` 客户端服务；它不画 chip、不拥有绑定。开会话走 `uiWorkspace.openWorkspace`——Workspace 表面的导航能力——因为本插件同时注入的 runtime workspaces 读面没有会话流方法。`openWorkspace` 还会在打开之前给出它复用或新建的会话，绑定因此能指向正确的对话；旧的 `startSession` 等待只保留为更早 Workspace 表面的回退。任何失败——启用、导航、缺少服务、绑定被拒——都会以带原因的 toast 呈现；不存在发送引用的降级路径。绑定总是读取并合并目标会话已有的 Host 绑定，而不是把复用会话声明为新会话，因此重复召唤保留之前的选择。
- **任务在 composer 里输入。** 简报弹窗被移除：所选对象已绑定并显示在权限控件旁，任务就写在用户一贯写的地方并发送。卡片不再替用户发送任何消息。

数据桥现在按该包当前的结构读取。`sdkwork-specs` 的生成器在该模块存在时从 `src/locales/team-descriptions.ts` 读取 `TEAM_DESCRIPTIONS` 与 `TEAM_CONSTRAINTS`，否则回退到 `team-contract.ts`，因此再次调整包内词典结构不会悄悄让漂移检查失效。`sdkwork-agents` 的 seed 生成器在每次读取时归一化行尾，因为 Windows 检出会把已提交的 LF seed 落成 CRLF，逐字节比较会报出并不存在的漂移。设置面板现在拿到的宿主原始语言（`getRawLocaleActive()`，依次回退到 `document.documentElement.lang` 与 `en`），汇总标签需要的复数形式因此恢复。

## Alternatives considered

**弹窗收集任务简报后立即发送。** 这是该动作最初的形态，它把召唤变成一条在用户还没开始写之前就不可逆的消息：用户本想先追问一句，专家却已带着「审阅这个」到场。它也不留下任何可展示、可撤销的状态，而 chip 正是为此存在。

**通过 runtime workspaces 提供面开会话。** 那个提供面同时是本插件注入的读面，并没有 `startSession`；调用在点击时抛错，召唤根本到不了绑定。New Session 是导航能力，因此归 `uiWorkspace`。

**把专家引用插入草稿，让宿主的行内 chip 充当展示。** 行内 chip 位于文本区域内、工具行上方；移除它等于编辑消息。产品要求的是 composer 工具行内、权限控件旁的一个控件——它管辖的是整个会话，而不是下一条消息里的一个词。

**绑定只放在客户端状态。** 刷新或重开的 composer 会丢掉 chip，而会话的提示词仍在委派——展示与指令互相矛盾。宿主要装配提示词，所以绑定必须由 Host 拥有，由浏览器读回。

**发送时由客户端补上引用。** 浏览器插件无法拦截 composer 的提交；提前把引用写进草稿又是行内 chip。模型只能靠提示词分节被指示，而那份权威在 Host。

**把启用当作尽力而为并退回发送引用。** 这会掩盖启用失败，并可能在用户写下任务之前就发送消息，也不留下可见、可撤销的状态。启用失败现在会以带原因的 toast 呈现并终止召唤；Host 仍会在实际委派时兑现该会话已有的绑定。

**把绑定存进 `agency-agents` 设置文档。** 设置是持久的部署数据；绑定是会话级的 composer 状态，随会话结束。写进去会在重启后变成过期的委派。

## Consequences

- 召唤现在有一个「持续到被移除」的状态，用户看得见也撤得掉，而那一段委派说明只在该状态存在时存在。由哪位专家处理这个会话，一眼可知，且按会话区分。
- chip 的移除动作不再与专家名争夺注意力：指针或键盘焦点到达时才出现，在没有 hover 的触屏上则保持可达。
- 召唤会等待启用写入完成，并在被拒时以 toast 报告原因；绑定合并目标会话已有的选择，而不是把会话当作没有绑定，而已启用名册仍决定 `@` 选择器和 `sdkwork_list_experts` 在其他地方提供什么。
- 召唤或移除专家或专家团只改写 `agency:summon` 段落，缓存前缀从该分节起失效；没有绑定的会话不为该分节付出任何 token。
- 绑定是进程内的：重启会连 chip 一起丢掉绑定，会话回到主控。要持久化就得把临时的 composer 状态写进部署文档，这正是本决策拒绝的。
- 没有专家包或任一步骤被拒时，召唤会以带原因的 toast 明确失败。页面不会退回发送引用，也不会伪造一条它无法拥有的绑定。
- 每张专家卡片都展示了可见的主操作；原先悬停才出现的「立即体验」移入详情弹窗，卡片底部不再把唯一动作藏到指针出现之前。
- 目录数据面重新可验证：`sdkwork-specs` 的 `expert-catalog:check` 报告 331 位专家、22 个分类、5 个专家团且无漂移；`sdkwork-agents` 的 `check:expert-catalog` 依据 manifest 校验 331 位专家、22 个分类、5 个专家团、15 位成员、6 个精选集合、331 条市场画像与两套语言 seed。Windows 检出不再仅因行尾差异让 seed 检查失败。
- 验证：`summon-binding.host.spec.ts` 覆盖 Host 绑定（替换、去重、上限、非法输入、防御性拷贝、保留或丢弃的头像字形、单一专家团与提示词文本）以及零位、一位与多位专家/专家团的分节文本；`summon-chip.client.spec.tsx` 覆盖专家与专家团 chip、从 Host 恢复、叉号移除任一对象、写入被拒时 chip 不变、串行化合并的快速召唤、专家团替换，以及「慢读不得覆盖更新的写入」；`summon-expert.host.spec.ts` 与 `expert-capabilities.host.spec.ts` 覆盖召唤回路、停用门禁与放行的已绑定专家/专家团；`summon-expert-action.client.spec.ts` 覆盖专家与专家团的启用 → 打开 → 聚焦 → 绑定以及每个失败阶段与原因；`summon-toast.client.spec.tsx` 覆盖失败 toast；`composer-focus.client.spec.ts` 覆盖仅在会话卡片挂载后、且该会话仍为当前会话时聚焦输入框；`apply.client.spec.ts` 覆盖报告落点会话的导航器、复用已选中的空白成员、不发送消息的专家团绑定、失败 toast 与 `startSession` 回退；`experts-catalog-page.client.spec.tsx` 覆盖卡片与详情弹窗两个召唤入口；`markets-page.client.spec.tsx` 覆盖页面透传召唤。`packages/bundle/web-app/tests/built-in-expert-market.spec.ts` 仍钉住该包、面板 key 与两行组合。
- 不在此处归属：331 位专家的主题标签。上游名册与重新生成的目录都没有标签，因此卡片继续以分类兜底作为主题 chip，而不编造标签。

## Related

- [One cloud expert catalog for the Experts tab](2026-11-28-expert-market-one-cloud-catalog.zh.md) — 归属本记录扩展的目录与卡片动作。
- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.zh.md) — 归属卡片召唤所经的那个包。
- [The summoned expert speaks for the conversation](../bug-fix/2026-12-13-summoned-expert-speaks-for-conversation.zh.md) — 取代本记录对被绑定会话非任务消息由谁说话的回答。
