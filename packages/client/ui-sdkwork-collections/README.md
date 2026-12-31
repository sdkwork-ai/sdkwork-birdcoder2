# @deepseek-ai/dsh-client-ui-sdkwork-collections

English | [中文](README.zh.md)

SDKWork Collections: a WeChat-style favorites surface for prompts, links,
files, images, videos and documents, stored remotely by the
[`sdkwork-collections`](https://github.com/sdkwork-ai/sdkwork-collections)
service.

## What it contributes

| Surface | Seat | Behavior |
| --- | --- | --- |
| Collections page | `mode.page` (key `collections`) | Three-column browsing: category rail, item list, detail pane. |
| Inline editor | the detail pane's Edit control, or a double-click on the title or body | Edits a prompt or document item's title and Markdown body in place through the shared Markdown editor and saves it through `collections.update` with the loaded `version`; the detail pane renders the stored Markdown. |
| Tag filter | the button at the right of the search field | Opens a searchable multi-select menu of the caller's tags with carrying-item counts. Selected tags narrow the list server-side to items carrying every tag; active filters stay visible as removable chips under the search field. |
| Tag editor | the new-collection dialog, the inline editor, and the detail pane's tag control | Adds an existing tag from the suggestion list or creates a new one with Enter or comma. Both keyboards and pointer selection are supported; tags are trimmed, lower-cased and de-duplicated so casing variants stay one group. |
| Detail header | the detail pane's New task, Send to session, Copy content, Duplicate and Remove controls | For a prompt, New task opens a blank conversation with the prompt in its composer through the Workspace new-session flow, and Send to session opens a modal hosting the reusable `workspace.sessionPicker` Factory from ui-workspace, whose Workspace/Session tree and selected-row treatment match the sidebar browser. Selecting a Session highlights it in the dialog; the dialog's Send control then opens that Session, appends the prompt to its composer and focuses the composer without sending the message, so the reader can review and send it manually. The remaining controls copy a link's address or a text item's body through the shared clipboard helper (the label confirms for one second), duplicate the open item as a new capture and open the copy, and remove the open item. |
| Prompt versions | the detail pane's version selector and `New version` action on prompt items | Prompts keep monotonic version snapshots (`v1`, `v2`, ...) on the Collections service. `New version` opens the Markdown editor prefilled from the active version and commits a new numbered snapshot only after the remote update succeeds; the version menu switches the active snapshot and updates the remote body with the loaded optimistic-concurrency version, so concurrent edits are rejected instead of overwriting history. |
| New-collection dialog | the page's own `New` control | Creates any of the six kinds: prompt, link, file, image, video, document. Prompt and document bodies use the shared Markdown editor with its formatting toolbar; the editor loads on demand when a text field opens. |
| Left-column row | `ctx.sdkworkSidebar.registerPage` | Opens the Collections mode. |
| Message save control | `conversation.chat.message.leading` | Renders **before** the copy control on finalized assistant turns; bookmark outline → filled once saved, and reports a failed capture instead of swallowing it. |
| Composer entry | `conversation.input.left` | **Hidden by default**; the Collections settings card enables it. |
| Settings card | `settings.section` | Owns the composer-entry switch. |

## Remote storage

Every call goes through `CollectionsPort`, implemented by `RemoteCollectionsPort`
over `@sdkwork/collections-app-sdk`. The adapter builds the generated client
from the `ctx.env` gateway origin and authenticates through the shared SDKWork
token manager (`ctx.sdkworkTokenManager`, kept current by `ui-sdkwork-iam`), so
the surface never mints an HTTP request or an auth header itself.

The service API (`/app/v3/api/collections`) exposes `collections.items.list`,
`collections.items.create`, `collections.items.retrieve`,
`collections.items.update`, `collections.items.delete`,
`collections.items.check` and `collections.tags.list`. A capture that repeats
the same `sourceMessageId` returns the existing item, so a double-clicked save
is idempotent. A duplicate goes through `collections.items.create` without
the source ids, so the service stores a new row instead of returning the
already-captured item.

The inline editor is limited to the two text kinds (`prompt` and `document`),
whose body is the user's own Markdown. The shared Markdown editor serializes
every edit back to Markdown, keeps the editor runtime in a lazy chunk, and the
detail pane renders stored Markdown through `MarkdownText`. Its save carries
`expectedVersion`, so an item changed on another device fails the write instead
of overwriting the newer text. A failure keeps the draft on screen and reports
beside it.

Up to 20 tags of up to 32 characters each can be assigned to one item. The tag
catalog is scoped to the caller's active items; the filter popover searches it
locally, while tag filtering itself is applied by the service with conjunctive
`tag` query parameters. A list request already in flight is discarded when a
newer facet, query or tag filter starts, so fast changes never paint stale
results.

The item list pages at 20 rows. A footer after the last row is watched inside
the list's own scroll viewport, and reaching the bottom appends the next page
automatically; a browser without `IntersectionObserver` keeps the footer's
explicit load-more control. A filter change returns the list to the top.
Appended rows are de-duplicated by id, a page that adds no new row ends paging,
and a failed append stays in the footer with its own retry while the loaded
rows remain on screen.

## Hidden by default

The composer entry is the one surface that ships off: `readComposerPreference()`
returns `true` only for an explicit stored `'true'`, so a fresh profile, a
corrupt value and unavailable storage all resolve to hidden. The Collections
settings card is where a user turns it on; the choice persists in
`localStorage` under `dsh.ui-sdkwork-collections.composerEntry`.

## Security

The service enforces authentication and authorization on every route: the
router is wrapped in the platform `WebFrameworkLayer`, so handlers receive a
verified `WebRequestContext` and call `authenticated_actor(&ctx, permission)`.
Caller-supplied scope headers are **never** trusted — a test proves a request
carrying `x-sdkwork-tenant-id` and friends but no bearer token is refused.

Permissions: `collections.items.read`, `collections.items.write`,
`collections.items.delete`.

## Model Experience

This package contributes **no model-facing surface**: no tool, no system-prompt
section, no session event. Saving an item writes one row to the remote service;
it adds no tokens to any prompt and does not alter the KV cache.

## Known Limitations and Deferred Work

- **Binary kinds store references, not bytes.** File, image and video items
  carry `driveNodeId` + `driveSpaceId` entered in the new-collection dialog;
  the Drive upload flow itself is not wired into this dialog yet.
- **The message save control covers assistant turns.** The user-side row has no
  equivalent leading seat, so saving a user message waits on one being declared.
- **The rich Markdown editor covers the StarterKit subset.** Headings, emphasis,
  links, quotes, lists, code and dividers are editable in the toolbar. Tables,
  task lists and images render in the detail pane but are not preserved while a
  text item is edited with the rich editor.
- **No backend-admin surface.** The service exposes only `app-api`; operator
  listing, audit and quota management are not implemented.
- **Cross-package gate failures are pre-existing.** `ui-layout`, `ui-sdkwork-sidebar`,
  `web-app bundle` and `ui-sdkwork-experts` tests fail on this checkout before
  and after this package's changes.
