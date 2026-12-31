---
description: "Composer capability rows: add an expert, insert a skill or MCP directive into the draft, or choose the conversation's knowledge scope for RAG."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-capabilities

English | [中文](README.zh.md)

## Summary

Adds four rows to the composer's Add section — 专家, 技能, MCP, and 知识库 — each opening the shared popupSelect shell: the Experts row leads with a fixed roster of expert-adding entries that hand the pick to the expert center; the other three load the session's user-invocable skills, the managed MCP servers, or the signed-in user's knowledge bases. A skill pick inserts a `/name` gesture the Host expands; an MCP pick inserts a directive naming the server whose tools the message should use; a knowledge pick toggles the conversation's RAG scope (one or more knowledge bases, or 全部知识) instead of editing the draft. The popup, search, keyboard, and focus behavior belong to `ui-commands`; this package owns only what each row means.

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

Mount the plugin alongside `ui-commands` and `ui-conversation`; the four rows then appear in the composer's Add section, between 文件 and 目标, with 专家 ahead of 技能, and stay out of the way everywhere else. Each row is also a typed command (`/experts`, `/skills`, `/mcp`, `/knowledge`), so the same picker opens from the composer's `+` button or from the slash menu. Rows are available in ordinary sessions with a retained binding; subagent sessions never offer them.

The four rows read one capability each:

- **专家** opens three fixed expert-adding entries: create an expert (the expert center's guided conversation), the expert market (the cloud catalog), and My experts (the roster where experts are created and managed). The optional `ctx.marketsExperts` service published by `ui-sdkwork-markets` executes the pick. The row stays visible when that service is absent and reports a localized unavailability notice at pick time instead of failing silently. It writes no draft text.
- **技能** lists the session's user-invocable skills from `skills/list` and settles the pick as the `/name ` gesture. The Host's tool-skill pre-step recognizes that gesture and injects the skill's instruction body, so the pick has the same effect as typing the skill's command; the row additionally marks a skill the draft already invokes.
- **MCP** lists every server `ctx.remote.mcpManager` reports, with its live state (connected tool count, connecting, reconnecting, waiting for credentials, disabled, unavailable) and the `mcp__server__` tool prefix. The pick inserts a sentence naming that server and prefix, which steers the turn toward those tools; it never changes server configuration.
- **知识库** lists 全部知识 and the signed-in user's knowledge bases through the SDKWork Knowledge Base catalog (`ctx.knowledgeBases`, provided by `ui-sdkwork-knowledge`), grouped into team and personal bases, marking the rows already in the conversation's scope. The picker stays open after each pick and reloads its check marks, with a hint to press Esc or click outside when finished. Picking 全部知识 or a base toggles that scope on the Session; picking several bases builds one multi-base scope, and a base picked from the all-knowledge scope narrows to just that base. The composer chip shows and clears it, and the agent's `sdkwork_knowledge_search` tool searches it. The row is hidden when the deployment mounts no Knowledge Base capability.

Skill and MCP insertions are plain draft text the user can edit or delete, and nothing reaches the Agent until the user sends the message. A knowledge pick writes no draft text: it updates the per-conversation scope owned by `ui-sdkwork-knowledge`.

### Pick behavior

The Experts picker is a fixed roster that does not vary by session. The other pickers load options once per popup opening; search filters them locally. Skills use fuzzy label ranking, connector and knowledge base rows use substring matching over label and detail. A failed catalog load shows the row's retryable failure copy, and a superseded opening (the popup closed or reopened) settles to an empty list instead of surfacing an abort.

The knowledge picker's `options` reads the live scope from `catalog.rag.get(sessionId)`, so every in-place reload and every reopening shows the current selection. `onSelect` calls `catalog.rag.toggleAll(sessionId)` for 全部知识 and `catalog.rag.toggleSpace(sessionId, { id, name })` for a base; the row sets `keepOpen: true` so a multi-base scope takes several clicks in one opening. The knowledge row resolves the catalog lazily on every availability check and opening, so it hides until `ui-sdkwork-knowledge` applies and appears immediately afterwards. The knowledge file picker classifies signed-out, expired-session, offline, and service failures with the same localized knowledge copy instead of the generic load-failure line.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`src/client/rows.ts` builds the four rows as `CommandContribution`s over an injected {@link CapabilityRowDeps} face: availability, the optional expert center service, catalog loaders, draft reads and appends, and the knowledge catalog. `src/client/options.ts` maps catalog snapshots to rows (experts are a fixed roster; skills filter out model-only entries because this surface is human-facing; knowledge rows carry `active` for the conversation scope). `src/client/insertion.ts` owns the skill and MCP draft text. `src/client/index.ts` wires the rows to `ctx.commandUi`, the optional `ctx.marketsExperts`, `ctx.remote.skills.list`, the `mcpManager/watch` stream (first frame, then disposed), and `ctx.conversation.input`.

The skill and MCP draft appends go through `requestDraftInitialization({ whenDraftExists: 'append' })`, which adds the capability text as a new paragraph and leaves existing reference chips intact; a busy composer reports its localized refusal instead of dropping the pick. A knowledge pick never touches the draft; it only mutates the selection store.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-commands](../ui-commands/README.md) — the composer menu, the popupSelect shell, and the contribution contract.
- [ui-conversation](../ui-conversation/README.md) — the composer draft machine these rows append to.
- [ui-sdkwork-knowledge](../ui-sdkwork-knowledge/README.md) — the SDKWork Knowledge Base catalog and retrieval capability.
- [ui-sdkwork-markets](../ui-sdkwork-markets/README.md) — the `ctx.marketsExperts` service and the expert page landings.
- [Client package map](../README.md) — adjacent browser UI packages.

-----

<a id="model-experience"></a>
## Model Experience

None, as the rows only insert reviewable text into the unsent draft and never submit, so the user decides what reaches a request.

#### KV Cache effect

None; the package sends no provider request and changes no prompt section. Inserted draft text reaches a request only as part of a user message the user sends, which appends to the conversation and therefore invalidates the cached prefix from that message onward like any other user input.

## Known Limitations and Deferred Work

- **MCP selection steers rather than scopes.** MCP tools are registered globally by `dsh-mcp-client`, so the row can only tell the model which server's tools a message is meant to use; per-session tool filtering would need a Host-side restriction the client cannot apply.
- **No expert catalog is embedded here.** Adding an expert is three fixed destinations, not a searchable roster of experts; the expert market and My experts pages own the catalog and roster surfaces.
- **Knowledge scope is conversation state, not a draft edit.** A knowledge pick changes the Session's RAG scope owned by `ui-sdkwork-knowledge`; the composer chip shows it, the Host's automatic RAG pre-step retrieves with it for each user question, and `sdkwork_knowledge_search` can search it explicitly. Retrieval is not a compose-time footnote.
- **Only knowledge has per-conversation state.** Skill and MCP picks still insert per-message draft text; there is no per-conversation binding that re-applies those capabilities to later turns.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The knowledge base row resolves `ctx.knowledgeBases` lazily on every availability check and opening, because `ui-sdkwork-knowledge` may apply after this plugin. That keeps the row hidden until the capability exists and visible immediately afterwards, without a cross-plugin value import. The Experts row resolves the optional `ctx.marketsExperts` at pick time for the same reason: the service comes from `ui-sdkwork-markets`, and this package depends only on a locally declared interface. A composition without that plugin keeps the row and reports a localized refusal on selection.

</details>
