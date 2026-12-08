# Agent Note: the Markets category row leads with Experts

Status: implemented

English | [中文](2026-12-09-markets-category-order.zh.md)

## Problem

The Markets page read Plugins first, and the page's four categories are named outside the page in that same order: the sidebar entry (`mode.markets`), the window title (`appHeader`'s `mode.markets`) and the in-app search directory (`search`'s `catalog.markets`) all spell out 插件·专家·技能·连接器. The row behind that copy led with Plugins — this application's own plugin roster rather than a catalog a reader browses — and it opened on that tab, so a reader who came for an expert or a skill passed two categories to reach one while the copy claimed the catalog categories came first.

## Decision

The page's category row is Experts, Skills, Plugins, Connectors, and the page opens on Experts. `TAB_IDS` in `MarketsPage.tsx` is the row's single order owner, and the landing `tab` state is `'experts'`; the Plugins tab keeps its `market` sub-tab default, so entering Plugins still lands on the SDKWork Plugins catalog.

Every place that names the four categories in order follows the row: the `markets` namespace's `mode.markets` and `mode.markets.label` (the sidebar entry's label and its accessible name), that namespace's `surface.auth.detail` sentence, `appHeader`'s `mode.markets` (the window title), and `search`'s `catalog.markets`.

## Alternatives considered

**Reorder the row and keep Plugins as the landing tab.** The row would then open on its third chip. The first chip is the one a category row claims the page is about, and a row that opens elsewhere reads as a state someone forgot to set.

**Persist the last category as the landing tab.** That adds a durable preference for one surface with no request behind it, and it makes the first chip mean a different category per reader. The row's order already states which category the product leads with.

**Leave the copy outside the page as it was.** The sidebar entry, the window title and the search directory would then contradict the row they name, and the entry is the row's only advertisement before it opens.

## Consequences

- The window title's fourth category reads 连接器, matching the row and the dictionaries, in place of the 链接器 it carried.
- A reader who wants the plugin roster takes one click. The local views (`official`, `installed`) stay a second level inside that tab, unchanged.
- `markets-page.client.spec.tsx` enters the Plugins surface explicitly in its `page()` fixture, so the cases whose subject is plugin management keep their subject; its `onLanding` case pins the landing row, the landing category's tools and the row's keyboard navigation.
- Verification: `pnpm exec vitest run packages/client/ui-sdkwork-markets/tests packages/client/ui-sdkwork-common-app-header/tests packages/client/ui-sdkwork-search/tests`. `window-title.client.spec.tsx` pins the new title, `catalog.client.spec.ts` and the search-page spec pin the directory title, and `markets-page.client.spec.tsx` pins the row order, the landing category and the Plugins tab's own chrome.
