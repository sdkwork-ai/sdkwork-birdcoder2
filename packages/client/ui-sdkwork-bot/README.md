---
description: "SDKWork bot: the Bot mode page that hosts the embedded OpenMausBot application, and the entries that open it."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-bot

English | [中文](README.zh.md)

## Summary

The bot surface: the product's Bot tab. The mode rail carries one cell directly below Home and the sidebar carries one quick entry; both select the `bot` mode, whose page fills the frame's centre column with the OpenMausBot application. Because Bot is a rail mode rather than a code-surface panel, the frame shows only the mode rail and this page — the workspace sidebar belongs to the code surface and is not rendered here.

## Table of Contents

- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Understand the implementation

OpenMausBot is a React application, but not a component library: its modules read the `window.ogb` preload bridge and its own server's API, and its styles, assets and routes are served from its own origin. Importing them here would fork that whole application into this bundle, so the page frames it, and this package owns only the mode, the states around the frame, and its copy.

Two facts decide that shape. The application's own document refuses framing (`Content-Security-Policy: frame-ancestors 'none'` plus `X-Frame-Options: DENY`), and its packaged server trusts exactly one client — the session carrying the owner capability its own main process hands it over IPC — while every other session lands on its pairing page. The desktop module therefore starts the application's server itself (`apps/desktop/src/openmausbot/`) and puts a loopback hop in front of it: the hop presents the owner capability on every request, answers without the two framing refusals, and forwards bodies and WebSocket upgrades untouched. The page frames the hop's origin.

The page never names that origin: it calls the shell's bridge, the module answers with the origin it mounted, and leaving the mode releases it. A browser build has no shell to place anything, so the page says so instead of rendering nothing.

## Model Experience

None, as the package is human-only navigation and hosting: opening the mode changes browser viewing state only, and nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends provider requests.

## Known Limitations and Deferred Work

- **The embedded application runs in its web host mode** — `window.ogb` is absent inside the frame, which is what its renderer expects outside its own Electron shell. Desktop-only capabilities therefore do not appear in this panel; the panel shows the application's own local surface.
- **The mode is desktop-only** — the application ships with the Desktop build and runs as a child of it, so a Web build states that the page is desktop-hosted rather than showing an empty column.
- **The frame is page content, so the shell's chrome draws over it** — the rail's tooltips, popovers and any dialog opened over this column stack above the application exactly as they do over any other mode page. That is the reason the application is framed rather than hosted in a native view, which always paints above the page.
- **The surface opens in advanced mode** — the application keeps its interface mode in its own origin's `localStorage` (`omb-advanced-mode`). The shell writes the advanced value once per launch, so the person's toggle holds for their session and the next launch opens advanced again; `DSH_DESKTOP_OPENMAUSBOT_ADVANCED=0` leaves the application's own default in place.
- **BirdCoder is one of its providers** — the application accepts a bring-your-own engine from `config.json` alone, so the module writes a first-position `birdcoder` instance carrying this product's icon: the relay at `https://api.birdcoder.com/v1`, keyed by an API key the person adds or, until then, by the signed-in session token read from the shell's mirrored session — which is why the row is ready instead of asking to be set up. The agent route (`dsh --profile acp`) joins only when its command resolves, because a row that cannot start would push the ready providers into the collapsed section. A new bot starts on `deepseek/deepseek-flash`, and the model list is the relay's own answer when it has one, else the shipped catalog.
- **Every name and address comes from the brand** — the product name, relay URL, icon, credential variable, home directory and default model are a `BotBrandProfile` the shell supplies from its own brand manifest and OEM profile, and a deployment may restate any of them through `DSH_DESKTOP_OPENMAUSBOT_BRAND` (a JSON object). A second OEM therefore ships a manifest, not a fork: no value of this product's is compiled into the module.
- **The provider list mirrors this product's own routes** — on every open the module reads the composition layers that declare them (`llm-pi-ai.providers`: the shipped bundle, then the active profile's `cordis.patch.yml`, which is where the Models page writes a newly added provider) and writes one `openai-compat` instance per chat route, under the brand's prefix. Adding a provider in SdkWork settings makes it appear in the Bot settings on the next open; removing it drops the instance and cycles the embedded server so the list changes immediately. Routes on protocols the application cannot drive (Anthropic Messages, Google, OpenAI Responses) are reported instead of half-mirrored. Credentials cross by variable *name*: an environment-provided key reaches the application unchanged, while a key held only in this product's credential plane still has to be entered once in the Bot settings.
- **A built UI can replace the installed one** — `DSH_DESKTOP_OPENMAUSBOT_UI` names the directory the embedded server serves as its `ui`. A build carrying this fork's changes (the mailbox provider picker among them) is served as-is, while an unset variable keeps the installed application's own UI.
- **The embedded instance shares the application's data directory** — the module resolves the same `~/.openmausbot` the installed application uses, so the panel shows the person's own bots and sessions rather than an empty workspace. A data directory is leased to one running instance, so an already-running OpenMausBot owns it; the panel then says to quit it. `DSH_DESKTOP_OPENMAUSBOT_DATA` points the module elsewhere.
- **The frame is not the application's own window** — it is a cross-origin document inside the product page, so `window.open` from the application follows the shell's own window-open policy rather than that application's, and the shell's page never reads its storage.
- **The application is not built here** — this repository stages a payload a packaging job produces ([runtime preparation](../../../apps/desktop/packaging/README.md#openmausbot-payload)); the module starts the server from that payload, or from an installed application.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The integration has three seams, and only the first lives in this package:

1. **Mode** — `apply` registers the `bot` mode page, the rail cell and the sidebar entry together. Both entries call `ctx.layout.setMode('bot')`; registering a rail mode (never a code-surface panel) is what keeps the workspace sidebar out of the frame.
2. **Frame** — `BotView` asks the bridge for the origin and renders one `<iframe>` filling the column; the browser lays it out, so no rectangle is reported and no resize is tracked here.
3. **Hosting** — `apps/desktop/src/openmausbot/` owns payload discovery, the server child, the loopback hop and the IPC channels. This package knows none of it.

Do not replace the frame with a module mount: the application's modules read its own origin's API and preload bridge. Do not reach for a native view either: it paints above the page, so every rail tooltip and popover over that column becomes invisible.

</details>
