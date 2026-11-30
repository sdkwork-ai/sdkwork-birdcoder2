# Agent Note: a sidebar entry is the selection of the surface it opens

Status: implemented

[English](2026-11-30-sidebar-entry-selection.md) | 中文

## Problem

左栏的快捷入口行没有任何选中态。按下「定时任务」或「插件·专家·技能·连接器」，它的页面经 `ctx.layout.openPanel(mode)` 出现在中栏，而这次写入没有说明是侧边栏的哪一行请大家把页面打开。按下前后这一行长得一模一样，模式栏继续亮着 Code，盯着市场页的用户在侧边栏里找不到任何标记能说明自己身处何处。栈上下的全局面板行早已画出 `aria-current` 与选中填充，于是两类行对「选中」的含义各执一词。

这次写入还破坏性地覆盖了仅有的一点选中信息。`openPanel` 的语义是「打开这个页面」，而不是「侧边栏列出了这个页面」：由程序打开的页面——搜索结果命中 `markets`、语音输入插件经 `pluginNavigation.openBundle`、以 `mode.page` 打开的需求大厅——背后并没有一行侧边栏，若仅凭页面模式推出选中，就会点亮一行从未被按下的入口。

## Decision

行是被选中的，而且这个选中是第一等的布局事实，以入口为键。

- **`ui-layout` 记录「谁打开的」。** 布局本来就经 `ctx.layout.panelInfo` 与标准 `usePanelInfo` 钩子发布导航状态，`PanelInfo` 新增 `selectedEntryId: string | null`，即占据中栏的 `sidebar.actions` 注册 id；`setPanelMode` 改为接收 `{ id, mode }` 来源而不是裸模式 id。`ILayout.openPanel(mode, source?)` 接受入口 id，不带来源的 `openPanel` 不记录任何入口；新增的 `ILayout.selectPanelSource(id, mode)` 才是入口自己的导航：它把轨道退回 `code`、关闭覆盖层、清掉主面板，并记录 id。再次按下已经显示着该页面的那一行不写任何东西，因此需求大厅会保留用户已经进入的详情路由，而不是重新载回首页。
- **其他任何中栏目的地都会清掉它。** `setMode`、`selectPanel`，以及因此的回到会话，都把 `selectedEntryId` 置空：轨道模式、`main` 面板与会话各自独占中栏，任何侧边栏行都不得冒充它们占着的栏。
- **侧边栏把各自的这一事实分发给入口。** `sidebar.actions` 的 owner share 新增 `active: boolean`，fork 外壳从唯一的 `entryActive` 源读取 id，而该源由 `ctx.layout.panelInfo` 派生——正是模式栏点亮自己格子所用的同一条订阅。入口绘制自己的选中外观：与选中的面板行同样的填充，外加 `aria-current="page"`。
- **每个入口点名自己。** 市场、定时任务、Pull Request 与需求大厅把各自的 id 声明为模块常量，并在 `setMode` 注入里调用 `ctx.layout.selectPanelSource(ID, mode)`。`openPanel(mode, id)` 留给「代某一行动手打开页面」而不是该行自身导航的调用方。
- **被选中时该行是展开的。** 56px 轨道放不下选中行，因此只要 `entryActive` 有值，fork 列就恢复为它的展开宽度——与选中全局面板时完全一样。

## Alternatives considered

**从页面模式推出选中。** store 里已有 `marketMode`，市场入口只要拿 `effectiveMode` 与自己的模式比较即可。可这个比较分不清「行被按下」与「同一个页面被程序打开」，于是一次命中「插件·专家·技能·连接器」的搜索会点亮一行用户根本没按过的入口。它也延伸不到别处：第二个打开同一页面的入口会让两行同时点亮。

**把选中的 id 放进入口自己的 store。** 每个入口都得自己知道「我是最后导航的那个」，而之后每一次导航（轨道模式、回到会话）都要通知所有入口去清除——一个 N 向通知，而布局本来已经持有这一个事实。

**继续用 `openPanel(mode)` 打开，再加一个独立的选中动作。** 一次按键两次写入，二者还可能互相矛盾；只发了第一次的调用方会留下「页面开着、行是暗的」。把来源并入同一次写入就让这一对成为原子的。

**选中入口时把侧边栏收成轨道，而不是展开它。** 轨道上正放着该入口自己的图标；把列藏起来等于用「消失」取代「选中标记」，而这正是本决策要消除的状态。

## Consequences

- 用户总能看见是哪一行导航正在展示，右侧就是那一行打开的页面；页面内部的任何变化（切 tab、进详情路由）都不会改变这个答案，因为没有东西在页面内部写布局。
- 程序打开保持诚实：由搜索命中或 `openBundle` 打开的市场页不显示任何选中行，而从侧边栏打开同一个页面则显示。
- 每个拥有目的地的快捷入口都必须把按下路由到 `selectPanelSource`；仍然调用 `openPanel` 的插件会渲染出「页面开着但没有选中行」。四个第一方入口都已照此办理，fork 侧边栏的 README 也写明了这条规则。
- 验证：`ui-layout` 的 `layout-store.client.spec.ts`（记录的来源，以及被轨道模式、主面板、会话清除）、`service.client.spec.ts`（来源随写入一起传递，重复按下是空操作）、`ui-sdkwork-sidebar` 的 `apply.client.spec.tsx`（列跟随发布的选中）与 `sidebar-pages.client.spec.tsx`（只有被选中的入口收到 `active`），以及各入口包的 action 与 apply spec（激活时该行渲染 `aria-current` 与选中填充，按下时以注册 id 调用 `selectPanelSource`）。

## Related

- [The sidebar actions seat and the automation/market pages render beside the sidebar](2026-09-07-sdkwork-sidebar-actions-and-mode-pages.zh.md) — 拥有该席位、`openPanel` 流程与本记录扩展的侧边栏可见集合。
- [The left sidebar page registry](2026-10-31-left-sidebar-page-registry.zh.md) — 同一列上的另一个导航席位。
