---
description: "SDKWork IM host adapter: loads the deployment's IM embed bundle, hands it the gateway origin, IAM session, and frame language, and provides ctx.im (surface mounts, unread total, conversation selection and navigation)"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-im

English | [中文](README.zh.md)

## Summary

The IM host adapter owns the boundary between BirdCoder and the SDKWork IM product UI. The IM UI is built and deployed by sdkwork-im (`pnpm --dir apps/sdkwork-im-pc run build:embed` emits `dist-embed/im-pc-embed.js`), so this plugin compiles no IM sources and declares no IM dependencies: it injects the bundle script once, then mounts the requested surface into a host-owned container with the active gateway origin, IAM session, and frame language.

## Table of Contents

- [Runtime requirements](#runtime-requirements)
- [Initialization and failure reporting](#initialization-and-failure-reporting)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Runtime requirements

The adapter requires `ctx.env`, `ctx.iam`, `ctx.layout`, and `ctx.locale`. Nothing else is configured per deployment: every Web build copies the IM embed bundle into its own dist (`apps/web/public/sdkwork-im/im-pc-embed.js`), so an unset `imEmbedUrl` loads `SHIPPED_EMBED_ROUTE` (`/sdkwork-im/im-pc-embed.js`) resolved against the page — a browser page, the `dsh-app://` desktop shell, and a hosted deployment all mount IM from their own origin. `imEmbedUrl` is an override for a bundle served elsewhere, and the tracked environment profiles name the same route so their env file states the contract explicitly. The bundle receives the profile's `imApiBaseUrl` (falling back to `apiBaseUrl`, the default for every tier) as its gateway origin, so an environment that runs one gateway names it once and a tier that serves IM elsewhere overrides that field; the realtime origin is derived from the same value. The embed script is loaded through a `<script>` tag rather than a dynamic import because client-module bundles are closure factories with no importing context of their own.

`imEmbedUrl` and the shipped route it defaults to accept an absolute HTTP(S)/application URL or a root-relative path served by the deployment origin; any other scheme and a URL carrying credentials are rejected, because the script runs with the host page's privileges. The bundle API is versioned: it publishes `version` (currently `1`) with `mountSurface`, and the adapter refuses a bundle that declares another contract version instead of mounting surfaces against an incompatible API (a bundle predating the field is treated as version 1). Bump the version on both sides when the mount options or handle semantics change.

## Initialization and failure reporting

`mountSurface` reports one of these codes, which the pages translate into a transient toast; the product shell stays on screen in every case:

- `unconfigured` — either the configured `imEmbedUrl` override is not a trusted http(s)/application URL, or the profile resolves no gateway origin at all (`imApiBaseUrl` and `apiBaseUrl` both empty). An unset `imEmbedUrl` is not this case: the adapter loads the bundle the build ships. Without a usable gateway the surface still mounts and the SDK failure is announced; an untrusted override leaves the page on its product-shaped placeholder.
- `mount-failed` — the IAM session has no dual tokens to authenticate with; the surface mounts signed out and the toast explains why.
- `load-failed` — the bundle script could not load or did not publish `SdkworkImEmbed`; the page keeps its placeholder shell.
- `init-failed` — the bundle loaded but the IM runtime reported a degraded initialization (bad gateway origin, malformed session, SDK construction error). The bundle still mounts its surfaces, the host announces the code as a toast, and the console names the gateway and bundle.

The bundle initializes the IM SDK client once per host-fact change (gateway origin or rotated tokens) without opening the realtime socket. The WebSocket connects when a mounted surface subscribes, survives short mode switches, and is closed when the runtime is disposed.

## Understand the implementation

`ctx.im` is the only surface the chat and contacts plugins see:

- `mountSurface(container, request)` — mounts `conversation-list`, `conversation`, or `contacts`; returns `update`/`dispose`.
- `selectConversation(id)` / `openConversation(id)` — the chat page's selection and the contacts page's "send message" navigation.
- `getSnapshot()` / `subscribe()` — selected conversation and the inbox unread total the rail entry badges.

## Dev Note

The IM surface mounts an external embed bundle; the package owns the host adapter, not the messaging state inside the bundle.

## Model Experience

None, as the plugin renders a human-facing messaging surface and does not add prompt content, tools, or session events.

#### KV Cache effect

None; IM traffic is separate browser traffic and does not alter Harness provider requests.

## Known Limitations and Deferred Work

- **One IM runtime per page** — the embed bundle owns process-global IM state, so one page hosts one IM runtime. Reconfiguring replaces the previous session.
- **Single script payload** — the bundle is not code-split (≈3.3 MB raw, ≈850 KB gzip) and carries the whole chat surface.
- **Portals escape the shadow root** — IM modals that portal to `document.body` render unstyled outside the bundled stylesheet.
- **Unread badge needs a mounted list** — the embed reports unread totals only while a list or contacts surface is mounted; the rail badge stays at its last value otherwise.
