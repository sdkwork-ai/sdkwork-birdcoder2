---
description: "Model selection for the Web GUI: the /model popup and the composer model seat over one per-session provider-grouped directory; for users and maintainers of model routing."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-model-selection

English | [中文](README.zh.md)

Desktop and Web interactions follow the [product analytics policy](../product-analytics/README.md).

## Summary

The Web GUI lets users switch the model and reasoning effort for an existing session through either the `/model` popup or the composer's model control. Both surfaces present the same provider-grouped choices, and the selected model determines the available effort names and default. Local continuable subagents offer both controls without changing the parent or user default. A complete selection applies to the next request; a running step keeps the model and effort it started with.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

DeepSeek account and API-key routes appear as separate provider groups, each exposing the same configured model catalog.

When no model is selected or the saved selection is absent from the catalog, the composer shows “Select model” in regular weight and hides the reasoning effort caption. Clicking it opens the model list directly; Escape and Shift+Tab close it. An empty catalog hides the model menu from display and the accessibility tree and displays “No models available.” in a status region.

Mount this plugin alongside `ui-conversation` and the commands package; the composer then shows the model seat next to the pending indicator, and `/model` opens the same directory as a popup. While the seat's menu is open, `↑`/`↓` move focus through root and effort rows, or move the model-list highlight without leaving search. Enter and Tab settle the highlighted model or focused row; Escape and `Shift+Tab` leave a drilled pane first and otherwise close back to the trigger. Drilling focuses model search when shown on desktop devices; otherwise it focuses the current model or effort row, or the first enabled row when none is selected. Going back focuses the cell that opened the pane. Phones and tablets leave search unfocused until the user taps it or uses keyboard navigation. The composer shows the catalog name while the selected model is available. Removing a model or provider, including account sign-out, preserves the stored provider, model, and reasoning effort without displaying their IDs. Restoring the catalog entry restores its name and caption.

Mouse selection uses native browser clicks, including their cancellation behavior; a press alone never selects. Opening the root menu focuses its trigger, and clicking the trigger again closes the menu and returns focus there. Root rows and the search-clear button show the same fill for keyboard focus and hover, without a native outline. Selecting a model or effort returns focus to the trigger without a focus ring; leaving the trigger or reopening the menu restores its normal focus indication. While a selection from either entry is pending, focus stays on the trigger, the trigger shows a spinner in place of its chevron, and each row whose value the selection carries shows one in place of its check; a rejected selection leaves the menu open. Tab returns to model search with the current model highlighted when search is shown, otherwise to the current row.

### Model and effort

The button's model menu shows search only when its full catalog contains more than four models; smaller catalogs support keyboard navigation directly and focus the current model or first enabled row on all devices. The `/model` command always keeps its search field. Both search fields match model names case-insensitively, including nonconsecutive characters in order; leading and trailing spaces are ignored. Within each provider, prefix matches come first, followed by alignment score and then catalog order. Empty groups are hidden. Empty catalogs and queries without matches are announced through a status region. Search keeps focus while arrow keys cycle the highlighted result across provider groups; Enter or Tab selects it. Left and right arrows keep their native caret behavior. Opening highlights the current model or the first available row, and editing the query resets the highlight to the first result. Reopening the model pane clears the query.

Model and reasoning-effort names use weight 400 (regular) in the composer menu, including the selected item. The search field follows the command popup's compact treatment with transparent background and border in both palettes, with no leading icon and a caption-tone placeholder. Its text is 16px on devices with a coarse primary pointer to avoid Safari focus zoom; fine pointers retain 12px. The clear button appears for a nonempty query and restores the full list with focus in the search field.

Both entries group models by provider, with BirdCoder first, then DeepSeek Account and DeepSeek API; third-party providers retain their catalog order. Both use the shared, asynchronously observed sticky headings from [ui-primitives](../ui-primitives/README.md#understand-the-implementation): transparent at rest, with the theme's 94%-opaque fill only while pinned, and `md` corners outside macOS Desktop. The composer menu shows model and effort names only. For the DeepSeek Account and DeepSeek API providers it omits `off` unless `off` is the model's default effort, because conversations with thinking disabled give poor results; a saved `off` keeps its name wherever the effort appears. Navigation chevrons share the foreground color of their associated model or effort value. The `/model` popup shows provider names as group headings and model names as rows, without repeating the provider on each row or showing catalog descriptions. Its search placeholder, no-match text, and empty-catalog text use the same localized labels as the composer model menu. The popup applies the selected model's default effort; the composer can then choose any advertised effort. An adapter without reasoning metadata leaves the Effort row absent; there is no arbitrary effort input.

With [agent teamwork](../ui-agent-team/README.md#use-this-package) enabled, the model button shows the Agents icon before the effort caption or beside “Select model” when the saved model is absent from the catalog. The icon and caption use the send button's color. A long model name truncates before a short effort caption. A long effort name also truncates so the icon stays visible and the send button remains accessible. The menu still lets you change the effort when the model supports it. Turning teamwork off removes the icon and accent color.

When the controls cannot fit on one line, the button replaces the text with the Agents icon if teamwork is enabled and the icon is available. Otherwise it uses the Models icon. The tooltip and accessible name retain the full model name and effort caption, plus Team when enabled. The text returns when space permits.

### Model label extensions

`conversation.input.model.label` is a session-scoped, inline `single` slot for the composer trigger (`placement: 'trigger'`), the root menu's current value (`'menu'`), and each model option (`'option'`). Its owner props provide `provider: { id, name }`, the exact catalog `model`, `placement`, and `selected`. Provider names are localized display names; match channels by `provider.id`, and identify a model by the provider/model ID pair. Connection URLs and credentials are not passed to the slot.

Contributions must render non-interactive inline content, such as a colored name or badge. The selector owns clicks, search, focus, disabled states, check marks, reasoning effort, and trigger accessibility text. An absent contribution, including after plugin disposal, displays the catalog name with its optional `model.badge` before the name in the trigger and after it in menus: a `Tag` in the badge's tone whose text is resolved for the active locale. Long catalog names ellipsize within the available width while the badge remains visible. A contribution replaces both and receives the badge in its owner props. The trigger and root-menu value use the slot only when the selected model is present in the displayed catalog; otherwise they keep the built-in placeholder. During refresh, retained catalog entries continue to use the slot. The composer menu uses CSS anchors to follow its trigger and label size changes within the layout viewport. Pinch zoom scales the menu with the page; it may extend beyond the visual viewport, including while the keyboard is open. `/model` command rows use the command popup's separate rendering API.

Import this package's `/client` declarations type-only, then register through `ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({ name: 'conversation.input.model.label' }, ModelLabel))`. Derive `ModelLabel` props from `PropsRuntime<'conversation.input.model.label'>`; use provider IDs to choose CSS Module classes and retain `model.name` as the text. Registration follows the declaration and contributing plugin lifetimes. Without a component replacement, styles can target the enclosing label's `data-provider-id` and `data-model-id` attributes in all three placements.

### Team icon extension

`conversation.input.model.teamIcon` is a session-scoped, inline `single` slot for the icon shown before the effort caption and as the compact trigger while teamwork is enabled. Its owner props provide `size` in CSS pixels. The model seat owns visibility, color, and placement. Contributions must render a non-interactive icon in the current color. The [agent teamwork UI](../ui-agent-team/README.md#use-this-package) contributes the Agents icon. Without a contribution, the expanded button omits the icon and the compact button shows the Models icon.

### Reusable picker factory

The composer picker is also registered as the root-scoped `model.select` Component Factory. A surface that already owns a compatible directory snapshot (the assistant's chat composer) renders it with `renderFactorySlot('model.select', { state, load, select, available?, locked?, requestSignIn?, waitForSignedInModel? }, { fallback })` instead of re-implementing the trigger, menu, search, grouping, badges or effort rows. `state` is the snapshot shape the composer seat renders (`current`, `groups`, `failures`, `status`, `pending`, `error`, `routable`); `select` returns the `RemoteResult` the caller's own submission produced. The factory carries the `model` dictionary and resolves badge text for the active locale, so the caller supplies data and verbs only. It is presentation-only: it never reads a session directory and never calls `session.selectModel`. Compositions without this plugin render the `fallback` passed at the call site.

### Sign-in preview

A provider group the Host marks `requiresSignIn` documents models for a route no credential reaches yet, because the product can obtain one by signing in. Both entries list those models with a localized "Sign in" tag (the `/model` popup carries the same tag as each row's detail), and choosing one asks the mounted sign-in surface for a session before the selection is submitted. Once the login completes, the selector re-reads the shared catalog until the route appears as an ordinary group and then applies the picked model; a dismissed sign-in leaves the current model unchanged and reports it. The same short wait also covers a sign-in surface that stores a provider credential instead of a session, so the pick becomes selectable as soon as the Host republishes the catalog.

### Unroutable sessions

Catalog availability does not block sending with a saved selection; request execution reports missing credentials or unavailable models. Refreshes and refresh failures retain the last displayed selection and groups. A Host reset clears that display. Sign-out hides the account provider from the picker while preserving the saved provider/model ID and reasoning effort. Signing in restores the catalog name when that model is available again. Existing session logs remain unchanged.

### Selection failures

When another writer owns the Session, model-selection failures tell the user to quit other running DSH instances and retry.

The session-scoped `conversation.input.model.afterModel` list renders root controls directly below the model row and above reasoning. Its entries receive the same `ModelMenuOptions` face as the options list, so a setting bound to the selected model can sit next to the model it applies to without changing the model or effort rows.

The session-scoped `conversation.input.model.details` list renders rows in the model list's detail panel: pointing at a model row — or highlighting one with ↑/↓ while searching — opens a card beside the list with that model's name, badge, catalog description, provider and ID, followed by these rows. Each entry receives the previewed row's `provider` and `model` in its owner share, so it answers for the model being previewed rather than for the Session's current selection. `openPane({ key, title, target })` opens the keyed pane for that same model: pass the owner's `provider`/`model` as `target`, and the pane receives it back as `props.target` (absent means the Session's current selection). Phones and tablets have no hover, so they render these rows in the root menu for the current selection instead, which keeps them reachable on touch.

A detail row can also carry a quick pick next to it. Mark the element the pointer enters with `data-model-flyout="<key>"` — usually the row's own `button` — and the picker opens the session-scoped keyed `conversation.input.model.detail.flyout` contribution registered under that key in a flyout beside that row, so a one-of-N choice costs a hover and a click instead of a drill. The flyout is docked to the panel's trailing edge, on the model list's side, and top-aligned with the panel; its height follows its content up to the room it has. It carries the detail panel's own width, so it lines up with the panel edge to edge and reads as a second column of the same card. When the window has no room on that side — the card and the panel already reach the window's end — the pick moves under the panel instead, and over it when there is no room below either; it never takes the panel's leading side, which would cover the model list being browsed.

That place is measured, not anchored. The picker reads the panel's own box and the pick's natural size, then resolves fixed-position coordinates with `placePick`: the trailing side while the pick fits there, otherwise below the panel, otherwise above it, and a pick too tall for either side is capped to it so its rows scroll. A CSS anchor name would be the cheaper way to say the same thing, but an anchor this deep in the tree can fail to resolve — the panel's own rules scope anchor names to its subtree — and an unresolved anchor leaves the box at the viewport's corner for as long as it is open. Until the measurement lands the pick is not painted, so no frame ever shows it misplaced; the measurement is refreshed when the window resizes or anything scrolls, because the panel itself moves with the list it hangs off.

What keeps the flyout open is the pointer's position, not the element it names: the row that opened it, the panel, the flyout, and the band the flyout's nearest edge projects across the gap to the panel form one region, and a capture-phase sweep reads every pointer interaction against it. Leaving the row therefore starts a short grace instead of a close — the browser reports no destination when the pointer moves from one box to the next — and entering the region again cancels it. A move that passes over model rows on the way does not hand the panel to those rows either, so the pick does not unmount under a pointer that is heading for it. The flyout still closes when the pointer comes to rest outside the region, when the previewed model changes, when another marker takes over, and on any press outside. The row still drills into the pane on click for the long form of the same choice.

The detail rows receive `flyout` — the key of the open flyout, or `''` when none is open — so a row can tell whether its own flyout is the open one (`aria-expanded`). The flyout contribution receives a pane's owner share (`target`, `locked`, `dismiss`, `reportFailure`) plus the described model's `provider`/`model`, the `flyout` key, and `openPane`, so a flyout that offers more than a quick pick can drill into the full pane for the same model. The flyout's markup is a plain surface with no heading: the contribution owns its own `role` (for example `menu` with `menuitemradio` rows), its loading and failure states, and dismissal through `dismiss()`. Mobile renders no flyout.

The session-scoped `conversation.input.model.options` list appends root controls below model and reasoning options. Render each interactive entry as a `button` with role `menuitem`, `menuitemradio`, or `switch`; Arrow keys and Tab reach only those rows. Entries call `openPane({ key, title })` to show content registered in the session-scoped keyed `conversation.input.model.pane` slot; the invoking button's `data-model-menu-pane` must match the key. Root and detail entries receive `locked`, `reportFailure(message)`, and `dismiss()`: the lock includes model or effort saves, failures use the menu owner's toast, and dismissal focuses its trigger synchronously before another overlay opens. Contributing plugins own settings and confirmation logic. Root and detail panes share a 240px width within 12px viewport insets; model and effort lists remain content-sized. The menu exposes a detail pane as a group named by `title`; the pane places its own initial focus, and focus otherwise stays on the menu surface. Escape returns focus to the invoking row; Tab closes a detail pane without activating its switch.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

Menus use the shared `MenuSurface` material, including the macOS backing for background blur; custom content follows the [menu rules](../../../docs/web-styling.md#component-rules). The composer menu uses a fixed body portal and CSS Anchor Positioning, which requires browser support for `anchor-name`, `position-anchor`, and `anchor()`. The trigger and menu share a unique anchor name. CSS prefers the position above the trigger with right edges aligned and an 8px gap, and keeps the menu within the layout viewport's 12px insets and desktop frame clearance. The trigger gap is preserved when desktop page zoom reflows the sticky composer. No JavaScript reads the trigger rectangle or tracks viewport changes for this placement. Pinch zoom scales the menu with the page; it may extend beyond the visual viewport, including while the keyboard is open. Model names ellipsize within the panel width while badges stay visible. Model and reasoning-effort lists scroll vertically within the panel height limit.

<details>
<summary>Implementation internals — click to expand</summary>

The composer, `/model` and settings selectors share [provider grouping and localized labels](src/client/provider-order.ts). The composer and command both use [text search](../../util/text-search/README.md) within each provider. The command supplies optional groups through the [popupSelect API](../ui-commands/README.md#use-this-package); both entries use `MenuGroup` and rebuild its sticky observer when the rendered groups change. The command popup fills the composer overlay, while the button retains its compact menu.

Plugin settings observe `ctx.modelDirectories.catalogState` for available models and active tasks. They call `pickerGroups()` for the same provider order, labels and reasoning capabilities as the composer, including levels that the composer hides for conversations. The Models page calls `readCatalog()` to reuse the same result or join a pending read. A change to task declarations refreshes this catalog without selecting a model for any Session. `refreshCatalog()` resolves when the latest read publishes its result or error, even if a newer read replaces the original request.

Two entries over ONE per-session directory owned by `ModelDirectoryResolver` (`ctx.modelDirectories`): the `/model` popupSelect contribution (registered through `ctx.commandUi`) and the composer's named `conversation.input.model` seat both load the session's available directory through `session.models` and submit through `session.selectModel` via the same `ModelDirectory` instance, so a switch made in either entry is what the other shows next. Directory loads and selections share a generation counter so an older response never overwrites a newer one. The directory publishes the latest submitted selection as `pending` until it settles or a connection reset invalidates it; a connection reset drops every resident projection and repulls the Host-restored selection before display. Directories are per-session, resolved lazily, and disposed with the session scope; addressed subagent sessions expose neither entry. Every resident directory refetches directly on forwarded `llm/adapters-updated`, `llm/models-updated`, `settings/document-updated`, and credential update events. The sign-in gate ([`src/client/sign-in.ts`](src/client/sign-in.ts)) turns a `requiresSignIn` group into one session request through `ctx.iam` and then polls `directory.refresh()` until the Host stops marking the route; both entries call it before submitting. Both entries render `ModelSelect`, which the plugin also registers as the root-scoped `model.select` Factory; that Factory renders the same picker over caller-supplied data and is not bound to a session directory.
Two entries over ONE per-session directory owned by `ModelDirectoryResolver` (`ctx.modelDirectories`): the `/model` popupSelect contribution (registered through `ctx.commandUi`) and the composer's named `conversation.input.model` seat both load the session's available directory through `session.modelCatalog` and submit through the same `ModelDirectory` instance, so a switch made in either entry is what the other shows next. Directory loads and selections share a generation counter so an older response never overwrites a newer one. The directory publishes the latest submitted selection as `pending` until it settles or a connection reset invalidates it; a connection reset drops every resident projection and repulls the Host-restored selection before display. Directories are per-session, resolved lazily, and disposed with the session scope; ordinary Sessions call `session.selectModel`, while local continuable subagents call `subagents.selectModelByUser` with the child Session id and read the child’s own `modelSelection` projection. Every resident directory refetches directly on forwarded `llm/adapters-updated`, `llm/models-updated`, `settings/document-updated`, and credential update events.

Both entries subscribe to `modelSelection` updates on the Session control stream. A cold child's choice is recorded through a briefly restored child Agent, so every open Client receives it without another projection request. Disposal or reconnection invalidates pending selections.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the model surface is not enough. They move from the browser surfaces to the command popup shell and the selection contract.

- [ui-commands](../ui-commands/README.md) — the popupSelect shell the `/model` contribution registers into.
- [ui-conversation](../ui-conversation/README.md) — declares the composer's `conversation.input.model` seat.
- [dsh-agent-default-model](../../core/agent-default-model/README.md) — the default-model service for sessions that never choose.
- [Client package map](../README.md) — adjacent browser UI packages.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the model choice both entries submit: the Host snapshots the complete `ModelSelection` at the next prompt-assembly boundary and owns the model-visible effect, while a running step keeps its assembled selection.

#### KV Cache effect

Switching the route can reduce or invalidate provider-side cache reuse for subsequent requests; the prompt prefix itself is untouched.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define the current model surface. They are current package constraints, not a general model-router comparison or a task backlog.

- **Selection requires an existing conversation** — ordinary Sessions and local continuable children support it; one-shot, unknown-mode, and external subagents remain read-only. A child choice requires access to a resumable local child Session.
- **Directory names are presentation-only** — selection and persistence use provider/model/effort ids; a provider whose catalog or exact-model metadata lookup fails lists as an unselectable failure row until reload.
- **No arbitrary effort input** — the composer offers only the exact model's adapter-advertised levels; an adapter without reasoning metadata leaves the Effort row absent.
- **Badges label the composer seat only** — `/model` popup rows, the trigger's accessible name, and its tooltip keep the plain catalog name.
- **Browser sign-in does not provision a preview route** — a plain browser page has no desktop-mirrored IAM session, so a signed-in browser user still needs the provider credential (stored from the welcome page or the Models page); until then the pick reports the model unavailable.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
