# Agent Note: the Markets category row leads with Experts

Status: implemented

[English](2026-12-09-markets-category-order.md) | 中文

## Problem

Markets 页面的分类行是插件在前，而页面的四个分类在页面之外也被按同一顺序点名：侧边栏入口（`mode.markets`）、窗口标题（`appHeader` 的 `mode.markets`）与站内搜索目录（`search` 的 `catalog.markets`）都写作「插件·专家·技能·连接器」。行本身却以插件打头——那是本应用自己的插件名册，而不是读者来浏览的目录——并且打开时就落在那个 tab：为专家或技能而来的读者要先经过两个分类，而文案却声称目录分类在前。

## Decision

页面的分类行是 专家、技能、插件、连接器，页面打开时落在专家。`MarketsPage.tsx` 的 `TAB_IDS` 是这一顺序的唯一归属，落地的 `tab` 状态为 `'experts'`；插件 tab 仍以 `market` 作为子 tab 默认值，因此进入插件仍落在 SDKWork Plugins 目录。

页面之外所有按顺序点名这四个分类的地方都跟随该行：`markets` 命名空间的 `mode.markets` 与 `mode.markets.label`（侧边栏入口的标签与其可访问名称）、同命名空间的 `surface.auth.detail` 句子、`appHeader` 的 `mode.markets`（窗口标题），以及 `search` 的 `catalog.markets`。

## Alternatives considered

**只调行顺序，仍以插件落地。** 那样行会打开在第三个 chip 上。第一个 chip 才是分类行声称页面所属的那个，打开在别处读起来像有人忘了设置的状态。

**把上一次的分类持久化为落地 tab。** 这等于为一个表面加一条没有需求支撑的持久偏好，并让第一个 chip 对每个读者意味着不同的分类。行的顺序本身已经说明了产品以哪个分类打头。

**页面之外的文案维持原样。** 侧边栏入口、窗口标题与搜索目录就会与它们所描述的行互相矛盾，而入口正是该行在打开之前唯一的告知。

## Consequences

- 窗口标题的第四个分类现在写作「连接器」，与行和字典一致，取代它原先携带的「链接器」。
- 想要插件名册的读者只需一次点击。本地视图（`official`、`installed`）仍是该 tab 内的第二层，没有变化。
- `markets-page.client.spec.tsx` 在它的 `page()` 夹具中显式进入插件表面，因此以插件管理为对象的用例保持各自的对象；其中 `onLanding` 用例钉住落地行、落地分类的工具与该行的键盘导航。
- 验证：`pnpm exec vitest run packages/client/ui-sdkwork-markets/tests packages/client/ui-sdkwork-common-app-header/tests packages/client/ui-sdkwork-search/tests`。`window-title.client.spec.tsx` 钉住新标题，`catalog.client.spec.ts` 与搜索页规格钉住目录标题，`markets-page.client.spec.tsx` 钉住行顺序、落地分类与插件 tab 自己的 chrome。
