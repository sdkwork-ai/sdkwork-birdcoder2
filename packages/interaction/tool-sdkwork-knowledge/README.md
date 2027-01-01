---
description: "Model-facing sdkwork_knowledge_write and sdkwork_content_publish tools: validate an article or media request, relay it to the connected signed-in BirdCoder client, and return the Knowledge Base article or the media publish receipt."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-sdkwork-knowledge

English | [中文](README.zh.md)

## Summary

`sdkwork_knowledge_search` queries one or more SDKWork Knowledge Bases: RAG spaces return passages with the file citation each came from, OKF-bundle spaces return space-attributed knowledge answers, and external spaces are reported in warnings. When the browser attached a knowledge scope to the conversation, a prepended `agent/pre-step` listener also retrieves for every user question and appends a bounded context message with the cited files and OKF answers before the model request runs. `sdkwork_knowledge_write` writes or reads a Knowledge Base article. `sdkwork_content_publish` publishes to a selected media account through two paths: WeChat runs in the signed-in BirdCoder client over the `sdkwork-knowledge/request` relay because its accounts and secrets belong to the Knowledge Base tenant, while Facebook, Twitter / X and Douyin call their official HTTP APIs from this Host process with operator-configured accounts. Toutiao and Xiaohongshu expose no public creator-publishing API here and are reported unavailable. The tools validate each request, read local files where needed, and return the article identity, cited passages, or platform receipt.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount it in an agent's Cordis composition with `tools`, `fs`, and `workingDirectory` available. The Web app preset patches mount it for the standard, PTC, Cordis, chat, and minimal presets; the chat preset's native allow list admits `sdkwork_knowledge_search`.

`sdkwork_knowledge_search` takes a `query` and any of:

- `spaceIds` — the specific knowledge space ids to search. Omit it to search the knowledge bases the user attached to the conversation from the composer's 知识库 picker; the request carries the calling Session id so the browser resolves that per-conversation scope.
- `all: true` — search every knowledge base the signed-in user can access. The picker's 全部知识 scope uses the same target set for a conversation.
- `topK` — passages to return, from 1 to 20; defaults to 5.

The result carries `hits` (passage text plus `citation`: title, documentId, sourceUri, locator, score), `okfAnswers` (each with `spaceId`, optional `spaceName`, `answerMarkdown`, and optional `traceId`), `targets`, `retrievalId`/`retrievalIds`, `citationsAvailable`, and `warnings`. The browser partitions targets by the space's knowledge mode: RAG spaces retrieve through `knowledge.retrievals.create` in bounded batches of at most 16 bindings (merged by score and capped at `topK`), OKF-bundle spaces answer through `knowledge.okf.queries.create` at concurrency four, and external spaces are skipped with a warning. When only OKF spaces are selected and every query fails the browser reports `OKF_QUERY_FAILED`; when only external spaces remain it reports `UNSUPPORTED_KNOWLEDGE_MODE`. The model-facing text ends with a cited-files list plus the OKF answers and warnings, and the tool records `meta.knowledgeSearch` with the same distinct files, OKF answer attributions, and warnings without parsing prose.

Independently of the tool, every `agent/pre-step` whose admitted user message has text asks the same relay for the conversation's attached scope (`topK: 5`) and appends one `knowledge-rag` context message of at most 8,000 characters: up to five RAG passages (1,400 characters each) with their cited-files list, plus OKF answers (1,400 characters each) with space attribution and optional trace ids. Passages and answers share one 6,500-character content budget, and when both kinds exist half of it is reserved for OKF answers. The automatic retrieval has a 10-second silence guard; no scope, no connected browser, an empty result, or a reported/transport failure leaves the step's default decision untouched. The model can still call the tool for a different or follow-up query.

`sdkwork_knowledge_write` takes one `action`:

- `list_spaces` lists the knowledge bases the signed-in user can write to.
- `list_articles` takes a `spaceId` and lists its documents.
- `read_article` takes a `documentId` and returns the Markdown body.
- `create_article` takes `spaceId`, `title`, and `markdown` and ingests the article as a new document.
- `upsert_concept` takes `spaceId`, `title`, `markdown`, and optionally `conceptId` and `publishConcept`, and creates or updates a wiki concept page.

`sdkwork_content_publish` takes one `action`:

- `capabilities` reports every media platform, whether this deployment can publish to it, and what content each accepts.
- `accounts` takes a `platform` and lists the configured accounts.
- `publish` takes `platform`, `accountIds`, and the platform's content fields: `title`/`author`/`contentHtml`/cover for WeChat, or `text`/`link`/`imagePaths`/`videoPath` for the Host platforms.
- `preview` sends a WeChat preview to `wechatIds` from the first selected account.

A cover image is required for a WeChat article. Pass `coverPath` for a local png, jpeg, gif, or bmp file (at most 5 MiB) and the Host embeds it as a data URI, or pass `coverDataUri` / `coverMediaId` directly; remote cover URLs are rejected because the platform never fetches caller-supplied links.

The Host platforms read their accounts from `SDKWORK_MEDIA_ACCOUNTS_FILE`, else `$DSH_HOME/media-accounts.json`:

```json
{
  "accounts": [
    { "id": "fb-page", "platform": "facebook", "name": "Product Page", "pageId": "123", "accessTokenEnv": "SDKWORK_MEDIA_FACEBOOK_TOKEN" },
    { "id": "x-brand", "platform": "twitter", "name": "@brand", "accessTokenEnv": "SDKWORK_MEDIA_X_TOKEN" },
    { "id": "dy-brand", "platform": "douyin", "name": "抖音号", "openId": "open-123", "accessTokenEnv": "SDKWORK_MEDIA_DOUYIN_TOKEN" }
  ]
}
```

Each account names the environment variable holding its access token; the token never enters a tool argument, a result, or a log. Facebook publishes a feed post, a Page photo, or a Page video; X publishes a text post of at most 280 characters; Douyin uploads a video and creates the post.

Both tools trim blank arguments (`INVALID_ARGS`), require an agent Session (`TOOL_CONTEXT_UNAVAILABLE`), and fail with `NO_CLIENT` when no Browser Client answers the forwarded request, which is the headless case.

The answer is a reported outcome, not a transport error: `ok: false` carries the stopping stage (`validate`, `readCover`, `signedOut`, `unavailable`, `spaces`, `documents`, `ingest`, `concept`, `accounts`, `publish`, `preview`, `retrieval`), a stable code, and a human-readable message. The tools never retry by themselves.

<a id="understand-the-implementation"></a>
## Understand the implementation

1. `execute` validates the arguments, and for a WeChat cover it resolves the path through `ctx.fs` in the Session working directory and encodes the bytes.
2. WeChat operations dispatch the scoped `sdkwork-knowledge/request` waterfall through `ctx.waterfall(scopeTarget(agent, agent), …)`; `@deepseek-ai/dsh-api-remotes` forwards it to the Browser Client, where `ui-sdkwork-knowledge` runs the Knowledge Base app client call.
3. Host-platform operations stay in this process: `src/media.ts` loads the account file, resolves the token from its environment variable, and calls the platform's official HTTP API (Graph API, X API v2, Douyin open platform). Local image and video files are read here and sent as multipart.
4. Knowledge search relays `retrieval.search` the same way. The Browser Client resolves the target spaces (explicit `spaceIds`, `all: true`, or the attached conversation scope), partitions them by `knowledgeMode`, calls `knowledge.retrievals.create` for RAG spaces and `knowledge.okf.queries.create` for OKF-bundle spaces, warns about skipped external spaces, and maps every hit to the shared search vocabulary with a required citation. The Host formats the returned passages, OKF answers, warnings, or receipt for the model and returns the structured value; the presentation metadata carries the distinct files, OKF answer attributions, and warnings for the conversation card.
5. `src/rag.ts` registers a prepended `agent/pre-step` listener. For a user message with text it calls the relay with the Session id, renders a bounded `knowledge-rag` context (passages plus cited files), and appends it as a durable `user/message` source; a timeout, missing scope, or failed retrieval returns the default decision unchanged.

`src/types.ts` owns the cross-package vocabulary: the request, the article, the account, the capability matrix, the failure stages, and the `Events` declaration the Remote allowlist imports. `src/media.ts` owns the Host adapters. `src/index.ts` owns the tool definitions, argument normalization, capability routing, cover embedding, and the model-facing text.

The Host owns no article state and no durable publish record: no session event, no projection. The media account file is operator configuration read at call time.

<a id="model-experience"></a>
## Model Experience

### sdkwork_knowledge_write

#### What the model sees

The schema asks for the operation, and the space, document, title, Markdown, concept, and visibility the operation needs. The description names the four article actions and states that a write needs a space id and that the tool reuses the signed-in account. Results render one line per space or article, one line naming the written article and its identity, or one failure line naming the stage, code, and detail.

#### Token effect

One tool schema per mounted agent and one short result per call. An article body is included only by `read_article`, which the caller requested.

#### KV Cache effect

The schema and the result vocabulary are static for the mount lifetime; a result extends the conversation without rewriting its prompt prefix.

### sdkwork_knowledge_search

#### What the model sees

The schema asks for the retrieval query, optional knowledge space ids, an all-knowledge flag, and the passage bound. The description says an attached conversation scope already brings an automatic knowledge context per user question, that this tool is for a more specific or follow-up query, how `spaceIds` and `all: true` select targets, that RAG spaces return cited passages while OKF-bundle spaces return a space-attributed answer and external spaces are reported in warnings, and that each used file is cited by title and document id while OKF answers are attributed to their space. Results render numbered passages, their document and space identity, a distinct cited-files list, the OKF knowledge answers, and any warnings; a reported failure names its stage and code. A user turn with an attached scope also carries one `knowledge-rag` context message as a `<system-reminder>`.

#### Token effect

One tool schema per mounted agent and one result per call, bounded by `topK` (at most 20 passages), with OKF answers and warnings. Passage and OKF answer bodies come only from this explicitly requested call (or the automatic pre-step context); the conversation card's metadata carries source and answer identity metadata, never passage or answer text.

#### KV Cache effect

The schema and the result vocabulary are static for the mount lifetime; a result extends the conversation without rewriting its prompt prefix.

### sdkwork_content_publish

#### What the model sees

The schema asks for the operation, the platform, the account ids, the platform content fields, the cover, and the mode. The description names the capability check, the account selection requirement, the WeChat cover requirement, the three Host platforms and their official-API content, and the unavailable platforms. Results render the capability matrix, the account list, a receipt with the platform ids and detail, or one failure line.

#### Token effect

One tool schema per mounted agent and one short result per call. The capability matrix is six rows of text; no media bytes enter model messages.

#### KV Cache effect

The schema and the result vocabulary are static for the mount lifetime; a publish result extends the conversation without rewriting its prompt prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Three live Host adapters, no more.** Facebook, Twitter / X and Douyin publish through their official HTTP APIs. Toutiao exposes no public creator-publishing API and Xiaohongshu content APIs need merchant/service-provider qualification, so both stay `account-required`.
- **WeChat external publication is opt-in.** The Knowledge Base deployment enables WeChat publishing with `SDKWORK_KNOWLEDGEBASE_WECHAT_PUBLISH_ENABLED`; without it, the client reports the platform's `Disabled` error and nothing is published.
- **WeChat cover only.** The WeChat publish contract carries a cover image and no other media field; video is outside it. Facebook and Douyin consume local image/video files through this tool.
- **X is text-only here.** The X adapter uses API v2 with a user-context bearer token; media upload needs OAuth 1.0a and is not implemented.
- **Platform tokens are operator configuration.** Accounts live in `SDKWORK_MEDIA_ACCOUNTS_FILE` / `$DSH_HOME/media-accounts.json` and reference their token by environment variable; the tool never accepts a token in an argument.
- **Asynchronous publication.** WeChat returns `accepted`; the article is not live when the tool answers. Douyin owns review of a submitted video.
- **No conversation card.** The tools return text and a structured value only; there is no dedicated tool view for an article or a receipt.
- **Signed-in client required for WeChat.** A headless Session can publish to the three Host platforms but reports `NO_CLIENT` for WeChat, because the Knowledge Base API rejects the public application token for user-owned writes.
- **The Host cannot see the browser's per-conversation knowledge scope.** Each `agent/pre-step` asks the connected browser through the relay; when no browser answers within 10 seconds, no scope is attached, or the retrieval fails, the turn proceeds without automatic context and `sdkwork_knowledge_search` remains the explicit fallback. The 10-second guard is a silence guard, not a guarantee that the browser will answer.
- **A citation is not a quotation guarantee.** The tool returns the service's cited file metadata and passage text, and OKF answers are attributed to their space; the model is instructed to name the files it used and never invent sources, but callers should still treat generated prose as untrusted.
- **External spaces are reported, not queried.** A space whose `knowledgeMode` is `external` is skipped and listed in `warnings`; selecting only external spaces fails with `UNSUPPORTED_KNOWLEDGE_MODE`.

<a id="dev-note"></a>
### Dev Note

The platform matrix lives in `src/types.ts` because both paths need it: the Host answers `capabilities` from it, and the client no longer carries a copy. The WeChat accounts still come from the Knowledge Base client; the Host platforms come from the account file. `src/media.ts` is deliberately a small provider-shaped adapter layer, so the same contract can move into the Knowledge Base backend when that deployment owns these platforms.
