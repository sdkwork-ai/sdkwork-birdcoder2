# Agent Note: a sidebar entry is the selection of the surface it opens

Status: implemented

English | [中文](2026-11-30-sidebar-entry-selection.zh.md)

## Problem

The quick-entry rows in the left column carried no selected state. Pressing 定时任务 or 插件·专家·技能·连接器 opened its page in the center column through `ctx.layout.openPanel(mode)`, and nothing in that write said which sidebar row had asked for the page. The row looked identical before and after the press, the mode rail went on lighting Code, and a reader staring at the market page had no mark anywhere in the sidebar saying where they were. The panel rows above and below the stack already paint `aria-current` and the selected fill, so the two kinds of row disagreed about what selection means.

The write itself was also destructive of the little selection that existed. `openPanel` is the "open this page" contract, not "the sidebar lists this page": a page opened programmatically — a search hit whose destination is `markets`, the voice-input plugin's `pluginNavigation.openBundle`, a demand hall opened as a `mode.page` — has no sidebar row behind it, and a selected flag taken from the page mode alone would light the row for a navigation the row never performed.

## Decision

The row is selected, and the selection is a first-class layout fact keyed by the entry.

- **`ui-layout` names the opener.** `PanelInfo` — the navigation state the layout already publishes through `ctx.layout.panelInfo` and the standard `usePanelInfo` hook — gains `selectedEntryId: string | null`, the `sidebar.actions` registration id whose surface fills the center column, and `setPanelMode` takes the `{ id, mode }` source instead of a bare mode id. `ILayout.openPanel(mode, source?)` accepts the entry id, `openPanel` without one records no entry, and the new `ILayout.selectPanelSource(id, mode)` is the entry's own navigation: it returns the rail to `code`, closes any overlay, clears the main panel, and records the id. A repeat press of the row that is already showing the page writes nothing, so a demand hall keeps the detail route the reader navigated to instead of reloading its home.
- **Every other center-column destination clears it.** `setMode`, `selectPanel`, and therefore returning to the Conversation all set `selectedEntryId` to null: a rail mode, a `main` panel, and the Conversation each own the column outright, and no sidebar row may claim a column one of them is filling.
- **The sidebar hands each entry its own fact.** The `sidebar.actions` owner share gains `active: boolean`, and the fork shell reads the id from one `entryActive` source it derives from `ctx.layout.panelInfo` — the same subscription the mode rail uses to light its own cells. The entry paints its own selected chrome: the fill of a selected panel row, plus `aria-current="page"`.
- **Each entry names itself.** Markets, Automation, Pull Request, and Demand Hall register their ids as module constants and call `ctx.layout.selectPanelSource(ID, mode)` from their `setMode` injection. `openPanel(mode, id)` stays for a caller that opens a page on a row's behalf without being the row's own navigation.
- **The row is expanded while it is selected.** The 56px rail has no room for a selected row, so the fork column widens back to its expanded width whenever `entryActive` is set, exactly as it does for a selected global panel.

## Alternatives considered

**Derive the selection from the page mode.** `marketMode` is already in the store, so the market entry could compare `effectiveMode` with its own mode. The comparison cannot tell a row's press from a programmatic open of the same page, so a search hit on 插件·专家·技能·连接器 would light a row the reader never pressed. It also extends to nothing: a second entry opening the same page would light both.

**Put the selected id in the entry's own store.** Each entry would need a way to know it is the one that navigated last, and every later navigation (a rail mode, the Conversation) would have to tell all of them to clear — an N-way notification where the layout already owns the one fact.

**Keep opening through `openPanel(mode)` and add a separate select action.** Two writes for one press that must not disagree, and a caller that issues only the first leaves the page open and the row dark. Folding the source into the write makes the pair atomic.

**Collapse the sidebar rail instead of widening it while an entry is selected.** The rail is where the entry's own icon sits; hiding the column would replace a selection mark with a disappearance, which is the state this decision removes.

## Consequences

- A reader always sees which navigation row is showing, beside the pages those rows open, and the answer survives whatever happens inside the page (a tab switch, a detail route) because nothing inside it writes the layout.
- Programmatic opens stay honest: the market page opened by a search hit or by `openBundle` shows no row, while the same page opened from the sidebar does.
- Every quick entry that owns a destination must route its press through `selectPanelSource`; a plugin that still calls `openPanel` renders a page with no selected row. The four first-party entries do, and the fork sidebar's README states the rule.
- Coverage: `ui-layout`'s `layout-store.client.spec.ts` (the source recorded, cleared by a rail mode, a main panel, and the Conversation), `service.client.spec.ts` (the source travels with the write, the repeat press is a no-op), `ui-sdkwork-sidebar`'s `apply.client.spec.tsx` (the column follows the published selection) and `sidebar-pages.client.spec.tsx` (only the selected entry receives `active`), and each entry package's action and apply specs (the row renders `aria-current` and the selected fill when active, and the press calls `selectPanelSource` with the registration id).

## Related

- [The sidebar actions seat and the automation/market pages render beside the sidebar](2026-09-07-sdkwork-sidebar-actions-and-mode-pages.md) — owns the seat, the `openPanel` flow, and the sidebar-visible set this note extends.
- [The left sidebar page registry](2026-10-31-left-sidebar-page-registry.md) — the other navigation seat of the same column.
