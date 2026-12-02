---
description: "SDKWork bot: the main panel that embeds OpenMausBot, and the rail cell and sidebar entry that open it."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-bot

English | [中文](README.zh.md)

## Summary

The bot surface: the product's Bot tab. The mode rail carries one cell directly below Home and the sidebar carries one quick entry; both select this package's own keyed `main` panel, which fills the frame's centre column with the OpenMausBot application while the mode rail and the sidebar keep exactly their current layout. The application itself is a separate process, so the panel embeds its web UI in a frame rather than loading it as a module.

## Table of Contents

- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Understand the implementation

OpenMausBot owns its Electron main process, its `window.ogb` preload bridge, its HTTP server and its windows. A module mount is impossible for the same reason a plugin mount is: the bridge's IPC belongs to that main process, and a view created by this shell would address the shell's main process instead, leaving every bridge call dead. The application's renderer does define a host mode for exactly that situation — `app-host-context.ts` reports `desktop` only when `window.ogb` exists and `web` otherwise — so a frame is a supported host, with the desktop-only capabilities (cloud accounts, computer lending, companion pairing, CUA, browser panes) hidden there.

The panel therefore owns three things: which loopback origin answered, the frame that shows the application, and the copy that explains its absence. OpenMausBot serves its UI on the first free of `8799`, `18799` and `28799`, so the panel probes them in order with a `no-cors` request — the response is opaque, so the settlement of that request is the answer and no byte of the application is read — and renders the first origin that answers.

The rail cell paints its selection from the main-panel selection (`usePanelInfo`) rather than from the rail's own `active` owner prop, because the frame's mode never changes: the cell is a navigation cell in the mode group and the panel is the surface.

<a id="model-experience"></a>

## Model Experience

None, as the package is human-only navigation and embedding: opening the panel changes browser viewing state only, and nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends provider requests.

<a id="known-limitations-and-deferred-work"></a>

## Known Limitations and Deferred Work

- **The embedded application runs in its web host mode** — `window.ogb` is absent inside the frame, which is what its renderer expects outside Electron. Desktop-only capabilities therefore do not appear in this panel; a deployment that needs them opens OpenMausBot as its own application instead.
- **The origins are a published port list** — the panel probes `8799`, `18799` and `28799`, the order OpenMausBot binds them in. A build that moves those ports needs this list updated; nothing negotiates them at runtime.
- **A browser deployment has no application to embed** — the payload ships with the Desktop build, so the Web build shows the unavailable state instead of a surface. The state names the packaging variable rather than failing silently.
- **The frame is not sandboxed** — OpenMausBot is a first-party loopback surface that needs its own origin and storage, so the panel does not sandbox it. Embedding third-party content here would need a different boundary.
- **The application is not built here** — this repository stages the payload a packaging job produces ([runtime preparation](../../../apps/desktop/packaging/README.md#openmausbot-payload)); the panel only embeds what is already serving.

<a id="dev-note"></a>

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The integration has three seams:

1. **Payload** — the Desktop packaging job stages the application under `resources/runtime/openmausbot` and the shell launches it as its own process with an isolated `OMB_DATA_DIR`; the panel never starts it.
2. **Discovery** — `BOT_ORIGIN_CANDIDATES` in `surface.ts` is the only place the port list lives; the probe treats a settled `no-cors` request as reachable and a rejection as absent.
3. **Navigation** — `apply` registers the panel, the rail cell and the sidebar entry together; the entries call `ctx.layout.selectPanel(BOT_PANEL_ID)` and never `setMode`, which is what leaves the rail and the sidebar untouched.

Do not replace the frame with a module mount: the application's bridge cannot be served from this shell, and a module mount would silently lose every desktop capability instead of hiding it.

</details>
