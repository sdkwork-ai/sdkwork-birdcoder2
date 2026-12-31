---
description: "Knowledge Base app-mode plugin: the knowledge rail entry, center-column page, and SDKWork host adapter that mounts the SDKWork Knowledge Base PC application."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-knowledge

English | [中文](README.zh.md)

## Summary


The Knowledge Base app-mode plugin owns the `knowledge` rail entry, center-column page, the SDKWork host adapter, and the `ctx.knowledgeBases` catalog other browser surfaces read. It also owns the per-conversation RAG knowledge scope: the composer picker writes it, a composer chip shows and clears it, and the browser side of `sdkwork_knowledge_search` retrieves from it and returns file citations. The rail entry calls the layout store's existing `setMode('knowledge')` action; AppFrame then dispatches the keyed `mode.page` seat, where this package mounts the SDKWork Knowledge Base PC application. Returning to Code restores the conversation surface without URL routing or persisted mode state.

## Table of Contents

- [Runtime requirements](#runtime-requirements)
- [Knowledge Base catalog](#knowledge-base-catalog)
- [Conversation knowledge scope](#conversation-knowledge-scope)
- [Browser bundle](#browser-bundle)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Runtime requirements

The plugin requires `ctx.env`, `ctx.iam`, and `ctx.locale`. It configures its SDKWork host adapter before registering the page. The active environment supplies the API base URL and optional static access token; a configured static token takes precedence over IAM session credentials. The adapter initializes the host-managed SDKWork application runtime before the first knowledge operation (catalog listing, document access, or a relayed tool call), so the application's selection projection and shared API registries work before the Knowledge page is ever mounted; identity and environment changes rebuild that runtime and its session binding. Environment changes also rebuild the generated Knowledgebase and Drive clients and remount the SDKWork view, while IAM and locale changes propagate through SDKWork subscriptions without remounting it.

SDKWork navigation runs inside an isolated memory router, so navigation within the Knowledge Base does not modify BirdCoder's browser URL.

## Knowledge Base catalog

Applying the plugin provides `ctx.knowledgeBases`, the Knowledge Base capability browser surfaces reuse instead of speaking to SDKWork directly. `list` initializes the host-managed app runtime when needed, resolves the application's own selection projection (`knowledgeSelectionService.getBases`), and returns the knowledge bases the signed-in user can attach, ordered as the application lists them and labelled with their team or personal group; the projection's placeholder zero count is omitted rather than shown as a fact. `retrieve(query, spaceIds, signal)` calls the generated app client's `knowledge.retrievals.create` and returns the leading passages, dropping blank titles and contents and stopping at five.

The service reads the environment and IAM state on every call, so a re-authenticated or switched environment reaches the next request without re-mounting anything. Listing and retrieval both honour the caller's abort signal.

## Conversation knowledge scope

`ctx.knowledgeBases.rag` owns one knowledge scope per Session, either the all-knowledge scope or an ordered set of `{id, name}` spaces. The composer's 知识库 picker toggles a space or the 全部知识 row and stays open for repeated toggles; the `conversation.input.left` chip shows the live scope and clears it in one click. The store persists under the versioned `dsh.knowledgeRagSelection.v1` browser-local key, keeps the 100 most recently touched Sessions (a touch moves the Session to the newest position), and validates rehydrated entries before use. Changing the signed-in account clears the stored scopes so one tenant's space ids never reach another account, while the initial boot restore and same-identity token refreshes keep the persisted browser choice.

The Host's `sdkwork_knowledge_search` tool and its per-turn automatic RAG pre-step both forward `retrieval.search` with the calling Session id. The browser resolves the target spaces in precedence order: explicit `spaceIds`, then `all: true`, then the Session's attached scope (all accessible spaces or the selected spaces). With no attached scope and no explicit target it reports `NO_KNOWLEDGE_SCOPE` instead of searching unrelated bases. All-knowledge retrieval sends at most 16 bindings per request, merges the batches by score, deduplicates by chunk id, and returns at most `topK` passages. Every surviving hit carries a citation (`title`, `documentId`, `sourceUri`, `locator`, `score`), so a turn always states which files grounded it. The automatic path calls the relay with `topK: 5` before each user request and the Host appends a bounded `knowledge-rag` context message; an absent scope or a failed/slow retrieval leaves the turn unchanged.

The browser also registers the `sdkwork_knowledge_search` conversation card (`tool.call.toolview`). It renders the distinct cited files from `meta.knowledgeSearch` — title, document id, space, provenance, and passage count — without parsing model text or retaining passage bodies.

## Browser bundle

The client plugin emits one `client.js` closure because the BirdCoder client-module loader does not publish arbitrary sibling chunks. Its bundle face compiles the SDKWork Tailwind stylesheet, injects SDKWork CSS once, provides the PDF.js worker as a Blob URL, and resolves router and i18n context packages to one physical instance. Declaration emit skips strict checking of the sibling SDKWork implementation; `tsconfig.tests.json` checks the consumed source closure with a single React type identity.

## Runtime invariants

No runtime invariant companion is published; the mode state lives in the layout store declared action set, and the entry/page registrations follow the rail shell keyed dispatch; store/mode agreement is covered directly by this package client behavior specs.

## Model Experience

None, as the plugin renders a human-facing browser application and its catalog only returns knowledge bases and passages to browser callers, whose own draft text is what a user may send.

#### KV Cache effect

None; SDKWork HTTP requests are separate browser traffic and do not alter Harness provider requests.

## Known Limitations and Deferred Work

- **Sibling source requirement** — installing from source or rebuilding the browser closure requires the `../sdkwork-knowledgebase` workspace checkout and its generated Knowledgebase and Drive clients.
- **Single-file payload** — the complete SDKWork application, compiled styles, and PDF worker ship in one client-plugin closure, increasing the initial Knowledge plugin download compared with a chunked application.
- **Selection projection is application-owned** — the catalog lists what the Knowledge Base application offers to the signed-in user (`knowledgeSelectionService.getBases`); it does not expose a space directory of its own, so a deployment without that application projection yields an empty catalog.
- **The knowledge scope is a browser preference** — another browser profile starts with no attached scope; the conversation then reports `NO_KNOWLEDGE_SCOPE` until the user picks a base or 全部知识 again.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The bundle face provides the PDF.js worker as a Blob URL and resolves router and i18n context packages to one physical instance — duplicating those packages reintroduces subtle mount bugs. Local installs need the `../sdkwork-knowledgebase` sibling checkout, and the single `client.js` closure exists because the BirdCoder client-module loader does not publish sibling chunks.

</details>
