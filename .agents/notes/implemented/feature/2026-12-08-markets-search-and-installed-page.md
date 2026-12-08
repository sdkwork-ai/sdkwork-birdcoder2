# Agent Note: one search field and an installed page of its own in the markets

Status: implemented

English | [中文](2026-12-08-markets-search-and-installed-page.zh.md)

## Problem

The Markets page carried two different search implementations. The category row's field was inline JSX over `MarketsPage.module.css`; the Connectors row rebuilt the same markup — icon, `type="search"` input, aria label — from its own copy, so a change to one never reached the other. Neither offered a clear control: the only cross was the bundled Chromium's native search marker, which carries no accessible name and cannot be styled. The field also sat inside a plain `div` while the connector copy sat inside a `label`, so the two rows disagreed about what clicking the glyph does.

The Skills catalog answered a search with three blocks at once: the curated 精选技能 shelf, the 已在本机 shelf, and the result grid. The shelves are browsing aids. After a query the featured row repeated rows the grid already showed, and the machine shelf could not match the query at all — it is the Host ledger minus the catalog, so it listed every local install for every query.

The installed skills shelf was the opposite problem: it was a sub-view of the catalog, so the page's category row (tabs, search, favourites, installed count, add menu) stayed on screen above it. Pressing the installed count did not read as opening a page; it read as toggling a filter, and the two headers competed for the same column.

## Decision

**One search component.** `MarketsSearch` owns the field's anatomy: the leading glyph, the input, and a clear button that appears once there is something to clear (Escape clears from the keyboard without leaving the field). The page passes the localized label and the clear label; the component owns no copy and no filter semantics. The category row and the Connectors row both mount it, and `MarketsPage.module.css` no longer carries search styles.

**A query shows only results.** While the debounced query is non-empty, `SkillsCatalogPage` drops the featured shelf and the local shelf and renders the result grid alone. Clearing the query restores both, with their own state untouched.

**The installed shelf is its own page.** The switch moved up to `MarketsPage` (`skillsInstalledOpen`, passed down as `installedOpen` with `onCloseInstalled`), because the surface that hides the category row is the one that draws it. While the shelf is open the header row is hidden — not removed — so the catalog underneath keeps its rows, query and scroll, and the shelf's own back control is the only exit. The page only steps aside when it has a page to step aside for: a deployment with no host environment, or a signed-out reader, keeps the row, because those surfaces are the sign-in face and carry no back control of their own. A credential rejected after the gate passed reports up through the surface's `onAuthRequired` and restores the row for the same reason. The publish control on the installed page now mounts the same import dialog the market's add menu opens; before this change the dialog existed only in the market body, so the shelf's publish press updated state nothing rendered.

## Alternatives considered

- **Hide the category row from inside the catalog with CSS.** The catalog could have marked itself open and a `:has()` rule could have hidden the header, but the row would still be in the accessibility tree's authoring model, the catalog would know how its owner draws itself, and no test could assert the decision without a real browser.
- **Render the shelf as a separate registration or route.** A second `mode.page` entry per category is forbidden by the one-surface rule, and a route would need the same ledger reads plus the catalog's enrichment of each row — two owners of one list.
- **Unmount the catalog while the shelf is open and remount it on back.** Simpler to write, but it discards the reader's query, page depth and scroll position and refetches the catalog on every return. Keeping the row mounted and hidden preserves all three.
- **Let the shelf own the whole page and hide the header only after the catalog confirms it is open.** That ordering cannot be expressed without an effect pushing render-derived state to the parent, which the client rules forbid; the owner deciding and the child rendering from a prop is the same information in one direction.

## Consequences

- The installed shelf no longer depends on a counter that had to tick on every press: the owner holds a boolean, so pressing the chip twice, or returning and pressing again, is one state each.
- `SkillsCatalogSurface` passes `installedOpen`, `onCloseInstalled` and `onAuthRequired` through to `SkillsCatalogPage`; `installedRequest` is gone from both the page and the surface. The markets' host spec asserts the forwarding.
- `packages/client/AGENTS.md` now names the full-column management view (My-experts, installed skills) as the one second level that hides the category row, since the old wording described My-experts inaccurately and would have rejected the installed page.
- Verification: `skills-catalog-page.client.spec.tsx` covers the results-only search state, the installed page rendering from `installedOpen`, its back control reporting to the owner, and the publish flow; `markets-page.client.spec.tsx` covers the hidden header and its restoration; `markets-page-styles.client.spec.ts` pins the search sheet and the hidden-header rule; `markets-host.client.spec.ts` covers the surface forwarding. The package suite is 436 tests across 28 files.
