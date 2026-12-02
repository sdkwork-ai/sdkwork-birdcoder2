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

OpenMausBot is a React application, but not a component library: its modules read the `window.ogb` preload bridge and its own server's API, and its styles, assets and routes are served from its own origin. Importing them here would fork that whole application into this bundle, so the shell hosts it the way Electron hosts any second application — a native `WebContentsView` over this column — and this package owns only the mode, the column's rectangle, and the states around it.

Two facts decide that shape. The application's own document refuses framing (`Content-Security-Policy: frame-ancestors 'none'` plus `X-Frame-Options: DENY`), so an `<iframe>` can only ever show its pairing page or nothing. And its packaged server trusts exactly one client — the session carrying the owner capability its own main process hands it over IPC — while every other session is refused, which is what the pairing page is for. The desktop module therefore starts the application's server itself (`apps/desktop/src/openmausbot/`), which makes this shell the owner, and a self-hosted server trusts its loopback caller.

The page never names an origin: it calls the shell's bridge with the rectangle it occupies, the module answers with the origin it mounted, and a resize re-reports the rectangle so the native view stays on its column. A browser build has no shell to place a view, so the page says so instead of rendering nothing.

## Model Experience

None, as the package is human-only navigation and hosting: opening the mode changes browser viewing state only, and nothing here reaches a model request.

#### KV Cache effect

None; this package neither assembles nor sends provider requests.

## Known Limitations and Deferred Work

- **The embedded application runs in its web host mode** — `window.ogb` is absent inside the native view, which is what its renderer expects outside its own Electron shell. Desktop-only capabilities therefore do not appear in this panel; the panel shows the application's own local surface.
- **The mode is desktop-only** — the application ships with the Desktop build and runs as a child of it, so a Web build states that the page is desktop-hosted rather than showing an empty column.
- **Product overlays conceal the view** — a native view always paints above the page, so a dialog opened over this column (the mobile pairing sheet, for one) would sit behind it. The page watches for `[role="dialog"]`, hides the view while one is open, and restores it — with its rectangle reapplied — once it closes.
- **The surface opens in advanced mode** — the application keeps its interface mode in its own origin's `localStorage` (`omb-advanced-mode`). The shell writes the advanced value once per launch, so the person's toggle holds for their session and the next launch opens advanced again; `DSH_DESKTOP_OPENMAUSBOT_ADVANCED=0` leaves the application's own default in place.
- **BirdCoder is one of its providers** — the application accepts a bring-your-own engine from `config.json` alone, so the module writes a first-position `birdcoder` instance carrying this product's icon: the relay at `https://api.birdcoder.com/v1`, keyed by an API key the person adds or, until then, by the signed-in session token read from the shell's mirrored session — which is why the row is ready instead of asking to be set up. The agent route (`dsh --profile acp`) joins only when its command resolves, because a row that cannot start would push the ready providers into the collapsed section. A new bot starts on `deepseek/deepseek-flash`, and the model list is the relay's own answer when it has one, else the shipped catalog.
- **Every name and address comes from the brand** — the product name, relay URL, icon, credential variable, home directory and default model are a `BotBrandProfile` the shell supplies from its own brand manifest and OEM profile, and a deployment may restate any of them through `DSH_DESKTOP_OPENMAUSBOT_BRAND` (a JSON object). A second OEM therefore ships a manifest, not a fork: no value of this product's is compiled into the module.
- **The embedded instance shares the application's data directory** — the module resolves the same `~/.openmausbot` the installed application uses, so the panel shows the person's own bots and sessions rather than an empty workspace. A data directory is leased to one running instance, so an already-running OpenMausBot owns it; the panel then says to quit it. `DSH_DESKTOP_OPENMAUSBOT_DATA` points the module elsewhere.
- **The view is not the application's own window** — it is a separate session with sandboxed preferences and navigation locked to the application's origin; a window opened by the application itself opens in the OS browser instead.
- **The application is not built here** — this repository stages a payload a packaging job produces ([runtime preparation](../../../apps/desktop/packaging/README.md#openmausbot-payload)); the module starts the server from that payload, or from an installed application.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The integration has three seams, and only the first lives in this package:

1. **Mode** — `apply` registers the `bot` mode page, the rail cell and the sidebar entry together. Both entries call `ctx.layout.setMode('bot')`; registering a rail mode (never a code-surface panel) is what keeps the workspace sidebar out of the frame.
2. **Rectangle** — `BotView` measures its own box with `getBoundingClientRect()` and re-reports it on resize; the shell's view follows those reports.
3. **Hosting** — `apps/desktop/src/openmausbot/` owns payload discovery, the server child, the native view and the IPC channels. This package knows none of it.

Do not replace the native view with an `<iframe>` or a module mount: the application refuses framing, and its bridge cannot be served from this shell.

</details>
