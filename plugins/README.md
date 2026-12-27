# Git-linked plugins

Third-party DSH plugins this fork ships **inside the repository** rather than
asking the user to install them. Each entry is a pnpm workspace member, so
`pnpm install` links the plugin and installs its own runtime dependencies, and a
bundle patch can mount it by name like any other package. An entry is either a
Git submodule pinned to an upstream commit or a first-party fork committed in
tree ([`sdkwork-mcp-connector`](./sdkwork-mcp-connector)).

This directory is deliberately neither of the two neighbours it resembles:

| Directory | What it holds | Owned by |
|---|---|---|
| `vendor/` | Source copies of the Cordis framework, rescoped to `@deepseek-ai/*` | This fork (edited here) |
| `packages/` | Packages this repository authors | This fork (edited here) |
| `plugins/` | Whole external plugins, pinned to an upstream commit, plus first-party forks that own their surface here | The upstream project (submodules are never edited here) |

Nothing here is rescoped or edited. A local fix belongs upstream, followed by a
pin bump; the [naming contract](../AGENTS.md#sdkwork-fork-naming-contract)
applies to fork-authored packages, and these keep their upstream names on
purpose so `git submodule update` stays a fast-forward.

**Fork-owned exception.** `dsh-ui-usage-billing` is the entry whose `url` points
at an SDKWork-owned repository. That repository *is* the plugin's upstream: its
source is edited there, built there, and pinned here, so the frozen-read-only
rule and the "fix it upstream" workflow above describe the remaining entries,
not this one
([usage billing](../.agents/notes/implemented/architecture/2026-11-08-forked-usage-billing-settings-card.md)).

**The expert market left this directory.** `sdkwork-dsh-agents` (the
`@michengai/dsh-agency-agents` mirror) was the third fork-owned entry until it
became a first-party package: the expert market is now
[`packages/client/ui-sdkwork-experts`](../packages/client/ui-sdkwork-experts/README.md),
built by this repository like every other `packages/*` member, and its expert
data, categories and teams are initialized from `sdkwork-specs` and owned by
`sdkwork-agents`. Do not re-add the submodule: a second link would ship a second
expert market whose data does not come from `sdkwork-agents` (the bundle
acceptance spec fails if `.gitmodules` or the working tree mentions it again).

**The skill market left this directory too.** `dsh-skill-market` was the
SkillHub market until the fork grew its own: the catalog is now the Skills tab of
[`ui-sdkwork-markets`](../packages/client/ui-sdkwork-markets/README.md) over
[`sdkwork-skillhub`](../packages/host/sdkwork-skillhub/README.md), which owns
the proxy, the installer and the live registrations. Its submodule is removed
from `.gitmodules`, so nothing here pins it any more.

`plugins/*` is outside tsdown's build globs (`vendor/*`, `packages/*/*`): each
plugin ships its own build, and its artifacts are committed upstream instead of
being produced by this repository's build — except `dsh-better-sidebar`, whose
upstream gitignores its artifacts and which this repository builds on install
(see its section below).

**One entry is not a plugin.** `sdkwork-OpenMausBot` is a whole Electron
application repository, so it is the single `plugins/` entry that is not a pnpm
workspace member and mounts nothing (see [its section](#sdkwork-openmausbot--an-application-repository-not-a-plugin)).

## dsh-im — removed

`dsh-im` ([upstream](https://github.com/xmanrui/dsh-im)) was the
third-party IM-channel plugin: Feishu, WeChat, WeCom, DingTalk, QQ, Slack,
Telegram, Discord, WhatsApp, iMessage and Matrix channel connections behind one
`设置 → IM机器人` settings page, mounted by the `xmanrui-dsh-im` row. This
repository no longer links it: the third-party submodule, its bundle row, its
manifest dependency, and the fork's own IM connector surface
(`packages/client/ui-sdkwork-im-connector`, the rail shortcut and `im` mode page
that opened the plugin's management panel) are gone. A deployment that still
wants those channels installs the plugin into its profile
(`dsh plugin --profile <name> add @xmanrui/dsh-im`) instead of shipping it here.

Do not re-add the submodule: `.gitmodules` no longer lists it, the web-app
composition must stay free of both packages, and
`packages/bundle/web-app/tests/im-connector.spec.ts` fails when either row or
dependency comes back.

## dsh-better-sidebar — the right-sidebar workbench and the left-column page model

[`dsh-better-sidebar`](https://github.com/omdsh-dev/DSH-better-sidebar) is the
open sidebar foundation this fork ships: a plugin contributes a page through a
service (`{ id, title, icon, order }`) and the host draws the row and the page
body. It is **mounted by default** as the `better-sidebar` row in
`packages/bundle/web-app/cordis.patch.yml`, so a shipped build offers its file
tree, Git, changes, tasks, side chat, editor and terminal pages in the right
Sidebar with no installer step. Its host half serves the `/sidebar/*` routes
(file tree, streaming reads, uploads, Git, bundles, side-chat push).

The package's own `dsh.bundle.patch` is deliberately **not** added to the
profile's bundle list: the web-app row is the single mount, so the plugin's
`disabled` double-mount guard never has to reason about a second instance.

The fork's left column (`packages/client/ui-sdkwork-sidebar`) mirrors the same
page model through `ctx.sdkworkSidebar`, and
`packages/client/ui-sdkwork-sidebar/tests/better-sidebar-contract.client.spec.ts`
fails when the submodule's tracked files are modified or when upstream's
`TabDescriptor` stops declaring `id`, `title`, `icon` or `order`.

**Read-only.** Nothing in this repository edits, patches or re-vendors this
submodule; a missing capability is fixed upstream, released and pulled in by
moving the pin ([root rule](../AGENTS.md#third-party-plugin-submodules-are-read-only-merge-stable-contract)).
The workspace installs it as a member (`plugins/*`), which runs its own
`prepare` build and produces the gitignored `lib/` artifacts the row loads;
`pnpm --dir plugins/dsh-better-sidebar run build` (or the root
`build:better-sidebar` script) rebuilds them from the pinned source.

**Surface overlap.** The fork's right Sidebar already ships its own workspace
file tree, terminal, browser and document-preview tabs, and this plugin adds
its own file tree, Git, changes, tasks, side chat and editor beside them. Both
sets are live by default; a deployment that wants only one side removes the
other's rows rather than editing either package.

**Turning it off.** Disable the row from a later patch layer
(`- id: better-sidebar` with `disabled: true`) or delete it from the web-app
patch. Every page, route and service it owns goes with it; the left column's
`ctx.sdkworkSidebar` registry is independent and keeps working.

**Pin.** The gitlink is `b0e0fab`, the `v0.28.2` release commit (`dev` merged for
the cold-cwd read fix). Upstream does not commit `lib/`, so the pin must be a
revision whose tagged source this repository's install builds successfully —
prefer a release tag over a `dev` tip.

**Update.**

```sh
git submodule update --remote plugins/dsh-better-sidebar   # follows `branch = dev`
cd plugins/dsh-better-sidebar && git checkout vX.Y.Z       # prefer a release tag
cd ../.. && pnpm install                                   # relink, rebuild, refresh the lockfile
pnpm exec vitest run packages/client/ui-sdkwork-sidebar/tests packages/bundle/web-app/tests
```

Then commit the new gitlink with the refreshed `pnpm-lock.yaml`. If the release
renames a descriptor field, update
`packages/client/ui-sdkwork-sidebar/src/client/service.ts` in the same commit —
the contract spec fails until it matches.

## dsh-skill-market — retired (superseded by the SDKWork skill market)

[`dsh-skill-market`](https://github.com/montersy123/dsh-skill-market) used to
be mounted here as the `montersy-skill-market` row: a full-page SkillHub
market with its own `/skill-market/api/*` host routes, its own storage domain
and its own `skill-market` `main` panel. It is **retired from this repository**.
The submodule, its `.gitmodules` entry, its gitlink, its web-app row and its
`workspace:*` dependency rows are gone, and the market it provided is now the
fork's own stack so one implementation owns the whole flow:

| Former `dsh-skill-market` responsibility | Owner now |
|---|---|
| Catalog browse/search, categories, sort, featured shelves, version history, security reports, install/update/uninstall to the local skill root, enable/disable by moving the directory | [`ui-sdkwork-markets`](../packages/client/ui-sdkwork-markets/README.md) Skills tab + [`sdkwork-skillhub`](../packages/host/sdkwork-skillhub/README.md) routes |
| Live publication of an installed skill into the running session | `sdkwork-skillhub` runtime registrations (`provider: 'skillhub'`) |
| Per-skill enable state in Settings → 技能 | [`ui-sdkwork-skills`](../packages/client/ui-sdkwork-skills/README.md) suppression provider (rank 0) |

Do not re-add the submodule. An installed skill keeps living under
`$DSH_HOME/skills/<namespace>--<slug>` and is discovered by the filesystem
provider, so nothing an earlier version installed is lost; only the retired
plugin's own settings data (`$DSH_HOME/storages/@montersy123/dsh-skill-market`)
becomes dead weight and can be deleted.

## dsh-market — removed

`dsh-market` was the fork's own plugin-market submodule
(`sdkwork-ai/sdkwork-dsh-market`, consumed as the `dshmarket` npm package and
mounted by the `dsh-market` composition row): a full-page community market with
its own `/dsh-market/api/*` host routes, `market` control service and browser
panel. This repository no longer links it: in `cc2b8fcf6d` the submodule, its
`.gitmodules` entry and gitlink, its `workspace:*` dependency and Web
composition row, the `market` control service, and the host routes that served
its update provider were all removed. The Plugins tab now reads categories,
plugin records and install targets from the SDKWork Plugins database and API
through [`ui-sdkwork-markets`](../packages/client/ui-sdkwork-markets/README.md);
see the [upgrade guide](../docs/upgrade-guide/v0.2.3-alpha.2/sdkwork-plugins-marketplace/guide.md).

Do not re-add the submodule, the `dshmarket` dependency, the `dsh-market`
composition row, or the `/dsh-market/api/v1/capabilities` update provider:
`packages/bundle/web-app/tests/dsh-market-removed.spec.ts` fails when they come
back. The `provider: 'dsh-market'` marker in imported catalog metadata is
different — it is the recorded source of the seeded SDKWork Plugins catalog
entries and stays so their install targets keep resolving.

## sdkwork-mcp-connector — the MCP connector market, connections and tool workbench

`plugins/sdkwork-mcp-connector` brings MCP server setup, authorization,
cross-connection tool search and connection troubleshooting into one surface:
the connector market, the connection records and their OAuth 2.0 PKCE /
API-key / `mcpServers`-JSON authorization, the tool workbench with
per-connector diagnostics, connection scopes (project/global), three-level
governance rules, and session-scoped tool injection. It is **mounted by
default** as the `sdkwork-mcp-connector` row in
`packages/bundle/web-app/cordis.patch.yml`, so a shipped build — and the desktop
layer patched over it — offers the surface with no installer step.

Unlike the `dsh-*` entries above, this one is **first-party**: it is a fork of
[`duhu2000/dsh-mcp-connector`](https://github.com/duhu2000/dsh-mcp-connector)
(v0.2.120, MIT) taken in-tree and renamed with the `sdkwork` marker, and it is
**not** a git submodule. Its `lib/` and `ui/` artifacts are committed here, the
same way the third-party plugins ship theirs, so nothing pins it to an upstream
repository and no submodule pointer has to advance.

One row carries both halves. The host half owns the connection records and OAuth
grants (its own storage domain), the scopes and governance rules, and the managed
`@deepseek-ai/dsh-mcp-client` loader entries a live connection becomes — the
Host's own MCP client still owns the transport, the stdio subprocess, tool
registration, execution and the approval chain. It also loads the **connector
market** from the `sdkwork-mcp` application: `lib/sdkwork-catalog.js` resolves the
deployment environment (`ui-sdkwork-env` settings, then the SDKWork host
environment variables, with `catalogApiBaseUrl` / `catalogAccessToken` overrides
for ops), calls `mcp.listCatalogEntries` through that application's generated App
SDK (`@sdkwork/mcp-app-sdk`), and maps the records onto connector descriptors.
The plugin therefore ships **no bundled catalog and no CDN registry fallback**:
the shelf is whatever the deployment's `sdkwork-mcp` service publishes, and the
bundle acceptance spec fails if a `catalog/` directory ever comes back. The host
half also serves the whole connector interface as a same-origin page at
`/mcp-connector/ui/`, whose CSP `frame-ancestors` follows the plugin's
`frameAncestors` config (`['self']` by default). The browser half registers the
`mcp-connector` main panel plus its sidebar row, and the panel draws that page in
an iframe. The panel page's stylesheet is token-first and flat (no card stroke,
no card shadow, fill-only hover), reading `--dsw-*` aliases with `light-dark()`
fallbacks; `ui-sdkwork-markets`' `connectorTheme.ts` projects the host's computed
alias values and resolved `color-scheme` into the frame on load and on theme
change, so the panel follows the application theme (OEM brand included) rather
than the operating system's preference.

**Header-owned toolbar.** The page ships its own toolbar (market / installed / tools views, search, add, refresh, language, quick start) for the stand-alone panel, but the tab does not show a second row: `ui-sdkwork-markets` draws those controls in its category header row — the Skills tab's arrangement — and drives the page through the frame protocol (`mcp-connector:host-view`, `host-search`, `host-add`, `host-refresh`, `host-locale`), while the page reports its view and counts back (`mcp-connector:host-state`). In that mode the page hides `.toolbar` (`html[data-host-toolbar='true']`) and keeps only the category rail.

**Connectors tab integration.** The fork's market page
(`packages/client/ui-sdkwork-markets`) embeds the connector as its Connectors
tab — the tab *is* the plugin's panel page, with no separate cloud-catalog chip
in front of it: the tab frames the page and answers the two messages that page
asks its host frame for — the Workspace scope a new connection defaults to, and
the conversation an example Prompt opens (through the Workspace surface's own
`uiWorkspace.startSession`) — and it declares the plugin's sidebar row embedded
through `ctx.sdkworkSidebar`, so the connector keeps one navigation entry. The
strings the two packages share (the `mcp-connector` panel key, the
`/mcp-connector/ui/` page path, and the frame's message names) live in
`packages/client/ui-sdkwork-markets/src/client/mcpConnectorPanel.ts`;
`packages/bundle/web-app/tests/built-in-mcp-connector.spec.ts` fails if the
shipped artifacts stop declaring any of them.

**Dependencies.** `pnpm install` links the workspace's own
`@deepseek-ai/dsh-mcp-client`, `@deepseek-ai/dsh-storage-domain`,
`@deepseek-ai/schemastery`, `@deepseek-ai/cordis` and the sibling
`../sdkwork-mcp` checkout's `@sdkwork/mcp-app-sdk` into
`plugins/sdkwork-mcp-connector/node_modules`, and installs its three runtime
dependencies (`cross-spawn`, `undici`, `zod`). Browsing the market needs network
access to the deployment's `sdkwork-mcp` service. Connecting needs whatever the
chosen provider requires, and its credentials never leave this machine. The row
activates only in a profile that provides `tools`, `storageDomain`, `loader` and
`workspaceRegistry`; the panel page exists only where the Host also serves
`ctx.webServer`, so a pure-conversation deployment keeps the tools but has no
page to frame.

**Verification.**

```sh
pnpm exec vitest run packages/bundle/web-app/tests/built-in-mcp-connector.spec.ts
pnpm exec vitest run packages/client/ui-sdkwork-markets/tests
pnpm exec vitest run packages/test-support/client-runtime/tests/assembly-bundle-roster.client.spec.ts
```

Then boot `pnpm dsh web` once to confirm the row activates, `/mcp-connector/ui/`
answers, and the Connectors tab frames it with the market loaded from the
deployment's `sdkwork-mcp` service.

**Turning it off.** Disable the row from a later patch layer
(`- id: sdkwork-mcp-connector` with `disabled: true`) or delete it from the
web-app patch. The connector market, its routes, the managed mcp-client entries
and the panel page go with it, so the Connectors tab states that the connector is
unavailable instead of framing a missing route. Existing connection records stay
on disk under `$DSH_HOME`, and the `mcp`-prefixed loader entries the row created
disappear with the row's composition. The plugin's own `showSidebarEntry`
config is unrelated to this page: the tab embeds the panel and suppresses the
row, so the row's stand-alone page is not a second entry either way.

## ds-harness-remote — P2P remote access to this Harness

[`ds-harness-remote`](https://github.com/sdkwork-ai/sdkwork-dsh-harness-remote) is
SDKWork's mirror of [`liguobao/ds-harness-remote`](https://github.com/liguobao/ds-harness-remote)
(MIT): remote access to the Harness running on your own machine from the web and
the mobile clients, over a bidirectional end-to-end encrypted channel that needs
no public port or public IP — P2P first, with TURN relay nodes and Server Relays
as fallbacks. It is **mounted by default** as the `ds-harness-remote` row in
[`packages/bundle/web-app/cordis.patch.yml`](../packages/bundle/web-app/cordis.patch.yml),
so a shipped build — and the desktop layer patched over it — offers remote
access with no installer step.

One row carries both halves. The host half opens the remote-access channel, the
pairing surface and the relay connection, and serves the routes remote clients
call; the browser half registers the remote sidebar over the slots its
`dsh.client.inject` list names. The row declares `inject: [webServer]` exactly as
the plugin's own patch does. The package's own `dsh.bundle.patch` is deliberately
**not** added to the profile's bundle list: the web-app row is the single mount.

**The pin is the plugin's own source.** This is the `plugins/` entry whose *code*
this repository ships: `packages/plugin` upstream owns the Host entry, the
browser bundle and the `dsh.bundle.patch`, and its `.gitignore` excludes `dist/`
while re-including exactly `dist/index.js` and `dist/client.github.js`. Every
upstream commit therefore carries the build it shipped with, and this repository
runs those committed artifacts instead of rebuilding them — the same shape as
`dsh-ui-usage-billing`, and the reason an upgrade here is a pin bump rather than
a merge of source changes.

**Pin.** The gitlink is `2e674801`, the `0.6.10` line's head on `main`. Its peer
ranges name this fork's harness line explicitly — every `@deepseek-ai/dsh-*`
alternative admits `>=0.3.0-0 <0.4.0-0`, the line `2e674801` added because the
`0.2.x` boundaries alone stopped the pin from loading against a `0.3.0-alpha.1`
harness.

**Identity is host-owned and headless.** This pin removes every visual surface
the plugin used to contribute (settings card, sidebar panel, mode dialog, header
and workspace actions, QR panel), together with `client.account.*` and
`host.account.login`. The browser half is now a headless bridge: it injects the
shared Cordis service `ctx.sdkworkTokenManager`, reads that global
`AuthTokenManager`'s `authToken` + `accessToken`, and forwards the pair over the
loopback control route `account.tokens.set`. The Host uses it once for
`POST /api/v1/devices/register` and then keeps only the returned device token
pair for the Control WebSocket and rotation. BirdCoder's account plane is
`ui-sdkwork-iam` behind the desktop shell's `TokenManager`; that already-signed-in
identity owns the session, so the Remote Host receives a device authorization
rather than a second login entry point. What stays is the **device** domain —
pairing, device registration codes, token rotation, membership and routing —
because it is remote access plumbing, not account sign-in. Do not reintroduce an
account form or plugin-rendered UI here.

**Connection diagnostics in the page console.** The same pin prints connection
diagnostics where the headless plugin has no UI of its own: each page WebSocket's
open/close/error (origin plus path only, never the query string), Remote status
transitions, and a polled mirror of the Host plugin log tail, so the Server
control channel and client-mode gateway events are visible from the page. Lines
keep the `[ds-harness-remote]` prefix and redaction, and `?dshRemoteDebug=1` stays
the browser-side verbose switch.

**What holds the pin to this checkout.**
`scripts/verify-ds-harness-remote.mjs` asserts the contract a pin bump can
silently break, and it runs from `postinstall` (`--optional`) and from the
`build:artifacts` gate graph:

- the submodule's root and npm packages are both named `ds-harness-remote` and
  agree on a version;
- both committed artifacts exist, and the manifest's `.` export still resolves
  through its `index.js` shim to `packages/plugin/dist/index.js`, with `./client`
  at `packages/plugin/dist/client.github.js`;
- the package still declares `dsh.bundle.patch` and a `web` client platform, and
  its own patch still inserts a `ds-harness-remote` row that this repository's
  row id matches;
- **every `@deepseek-ai/dsh-*` peer range admits this repository's harness
  version**, evaluated with the repository's `semver` — the check that fails when
  an upgrade starts targeting a harness this fork does not run;
- `@deepseek-ai/dsh-web-app` still declares the package as a `workspace:*`
  dependency.

`packages/bundle/web-app/tests/built-in-ds-harness-remote.spec.ts` covers the
composition half — the enabled row, its `webServer` injection, the linked
manifest's two halves, both shipped artifacts, the Host bundle's own entry
contract, and that neither desktop override layer disables or re-points the row
— and proves the check rejects each incomplete form.

**Dependencies.** `plugins/*` joins `pnpm-workspace.yaml`, so `pnpm install` links
the host-half peers into `plugins/ds-harness-remote/node_modules` and installs its
runtime closure (`qrcode`, `zod`, `ws`, `@xterm/headless`,
`@xterm/addon-serialize`) plus the optional `@roamhq/wrtc` native peer. The
submodule ships its own `pnpm-workspace.yaml` (packages only, no settings), so
pnpm reports that it is ignored in favour of the root; that notice is expected
and harmless. Connecting needs network access to the relay the row configures,
and every credential stays on this machine.

**Developing it.** Source changes belong in the plugin repository, not in the
submodule directory as a local edit: commit there, push, then advance the gitlink
here. To work on a change locally inside the submodule, its own build is
`pnpm --dir plugins/ds-harness-remote/packages/plugin run build` (typecheck plus
an esbuild bundle of both entries, rewriting absolute `node_modules` paths so the
committed JS stays identical across installs); its suite is
`pnpm --dir plugins/ds-harness-remote/packages/plugin run test`. Commit the
rebuilt `dist/` there — that committed artifact is what this repository ships.

**Update.**

```sh
git submodule update --remote plugins/ds-harness-remote   # follows `branch = main`
cd ../.. && pnpm install                                  # relink and refresh the lockfile
node scripts/verify-ds-harness-remote.mjs                 # contract + harness compatibility
pnpm exec vitest run packages/bundle/web-app/tests/built-in-ds-harness-remote.spec.ts
```

Then commit the new gitlink with the refreshed `pnpm-lock.yaml`. If the verifier
reports that a peer range no longer admits this harness version, the upgrade has
moved past this fork's line: either take the release that still declares
compatibility, or bring that plugin repository's peer ranges along in the same
iteration — never relax the check here. If it reports a renamed export, artifact
path or row id, update this repository's row and the artifact expectations in the
same commit as the pin.

**Turning it off.** Disable the row from a later patch layer
(`- id: ds-harness-remote` with `disabled: true`) or delete it from the web-app
patch. The remote channel, the pairing surface and the browser half's sidebar go
with it; the plugin's identity, session and log files already written under
`$DSH_HOME` stay on disk and are simply not read.

## dsh-ui-usage-billing — the usage and cost dashboard

[`dsh-ui-usage-billing`](https://github.com/sdkwork-ai/sdkwork-dsh-usage-billing)
turns what the harness already records into a ledger you can audit: real usage
folded from every persisted session log, priced from a live multi-provider
catalog (with DeepSeek's peak/off-peak split), plus provider balances,
subscription quotas, relay-site quotas, per-session and per-turn cost, a
low-peak task queue, and CSV/JSON export. It is **mounted by default** as the
`ui-usage-billing` row in `packages/bundle/web-app/cordis.patch.yml`, so a
shipped build — and the desktop layer patched over it — offers the dashboard
with no installer step. This is the one **fork-owned** entry in this directory:
the repository above is forked from `kenz1117/dsh-ui-usage-billing` and is the
authority for the plugin's source, build, and product defaults
([why](../.agents/notes/implemented/architecture/2026-11-08-forked-usage-billing-settings-card.md)).

One row carries both halves. The host half registers the same-origin
`/api/billing/*` routes on `ctx.webServer` (`usage-stats`, `balance`,
`subscriptions`, `relay-quotas`, `pricing`, `task-queue`, `notify-claim`,
`usage-tool`) and injects `sessionPersistence`, `credentials` and `settings`;
its `usage_stats` model tool exists but stays unregistered until the user turns
it on, so the default composition adds no model-facing surface. The browser half
registers the cost card into the fork sidebar's `sidebar.footer.action` seat and
the account card into the settings menu's `settings.menu.account` seat under the
user name, adds a `settings.section` page (the in-settings recovery entry), the
composer cost chips into `conversation.composer.dock` / `conversation.input.*`,
and the `/usage` command; it binds the locale service, so 中文/English follows
设置 → 常规. The package's own `dsh.bundle.patch` is deliberately **not** added
to the profile's bundle list: the web-app row is the single mount.

**Shipped defaults.** The sidebar cost card is **hidden by default** (`mode:
'hidden'`): the fork's product decision is that the settings menu answers
"what did I spend today" under the account identity row, and the card there
opens the full dashboard. A stored preference counts only when it names a mode
explicitly — `full` or `compact` is respected, and a preference object without
`mode` (the pre-fork shape) resolves to hidden — so an upgraded profile cannot
carry the old visible default back in. The plugin's Settings page (用量与费用)
restores the full or compact sidebar entry at any time. The account card is
drawn by the plugin into `settings.menu.account` — a seat the fork's
`ui-sdkwork-settings-menu` owns and renders directly under the account identity
label. It is a slot contribution, not a settings-menu feature: the shell knows
nothing about billing, and a host that does not declare the seat simply shows
no card.

The composer footer is quiet by default too: both capsules — 低谷队列 (the
off-peak queue entry and its enqueue controls) and 价格 (the live cost capsule)
— are **off** (`DEFAULT_QUICK_QUEUE_PREFS.showEntry` /
`DEFAULT_LIVE_COST_BAR_PREFS.show`). The settings center's first group,
「输入框底部内容」, owns one card with both switches; turning the price switch on
expands its position control (inside / above / below the composer).
`show`/`showEntry` are opt-in: only an explicit `true` shows a capsule, so a
preference object that predates the fork (or is corrupt) stays hidden. Because
older builds wrote the then-default `true` into storage whenever any preference
was saved, the client also runs a one-time migration
(`dsh.ui-usage-billing.composer-footer-hidden`) that switches both display
fields off once per browser, preserving the position, queue-enable, draft-clear,
and source-session fields. A switch the user turns on afterwards is stored and
respected; the migration never runs twice.

**Module table.** The browser half externalizes the platform seed —
`react`, `react-dom`, `react/jsx-runtime`,
`@deepseek-ai/dsh-client-ui-primitives` and `@deepseek-ai/dsh-client-store` —
and inlines everything else. The first four were already in the in-process
assembly's require table; `@deepseek-ai/dsh-client-store` was not, so
`packages/test-support/client-runtime/src/assembly/modules.ts` now lists it.
A third-party bundle needing one more seed key fails that suite with the
specifier named; the fix is to add the module there, never to inline a second
copy in the plugin.

**Pin.** The gitlink is `9cba33d`, the fork's `1.8.4-sdkwork.3` commit (the
default-hidden card plus the settings-menu account card, built in the same
commit). Unlike the upstream-owned entries above, the pinned repository is the
fork's own: it commits `lib/` here too — `lib/index.js`, `lib/client.js`,
`lib/invariant.js` and the `lib/types` declarations — and this repository runs
those artifacts rather than rebuilding them, so the pin must be a revision where
the committed build and the sources agree. The plugin's own `dsh.compatibility`
declares every host release through `0.2.2-rc.1`, which is this fork's version.

**Dependencies.** `plugins/*` joins `pnpm-workspace.yaml`, so `pnpm install`
links the host-half peers (the `@deepseek-ai/dsh-*` packages this repository
already builds) into `plugins/dsh-ui-usage-billing/node_modules` and installs
its one runtime dependency, `clsx`; the browser bundle inlines `clsx`, so the
shipped page needs nothing from that directory. The package also declares its
own developer closure (`tsdown`, `vitest`, `@playwright/test`, `shiki`, `katex`,
…), which a workspace install also materializes — that is the cost of shipping
it as a member rather than as a rebuild-from-source plugin, and it is why the
lockfile changes when the pin moves. Browsing the dashboard needs no network
beyond the host itself; live pricing, balances and quotas reach the providers'
public endpoints from the **host**, and a failed fetch falls back to the built-in
catalog instead of showing zero.

**Developing it.** Source changes belong in the fork repository, not in the
submodule directory as a local edit: commit there, push, then advance the
gitlink here.

```sh
cd plugins/dsh-ui-usage-billing
pnpm run build          # tsc -b + tsdown: rebuild lib/ before committing
pnpm exec vitest run    # plugin suite (the three POSIX-permission assertions fail on Windows)
cd ../.. && git add plugins/dsh-ui-usage-billing
```

**Update.**

```sh
git submodule update --remote plugins/dsh-ui-usage-billing   # follows `branch = main`
cd ../.. && pnpm install                                     # relink and refresh the lockfile
pnpm exec vitest run packages/bundle/web-app/tests/built-in-usage-billing.spec.ts
pnpm exec vitest run packages/client/ui-sdkwork-settings-menu/tests
pnpm exec vitest run packages/test-support/client-runtime/tests
```

Then commit the new gitlink, and boot `pnpm dsh web` once to confirm the row
activates, the sidebar shows no card by default, and the settings menu renders
the card under the identity row.

**Verification.** `packages/bundle/web-app/tests/built-in-usage-billing.spec.ts`
asserts the composed row, the linked manifest's `dsh.client` web declaration and
`dsh.bundle.patch`, both shipped entry artifacts, the host half's four injected
services and its `/api/billing/usage-stats` route, the client half's
`sidebar.footer.action`, `settings.section` and `settings.menu.account`
registrations, and that neither desktop override layer disables or re-points the
row, and proves the check rejects each incomplete form.
`packages/client/ui-sdkwork-settings-menu/tests/settings-menu-root.client.spec.tsx`
covers the account-card seat's placement under the identity row (and that it is
not a selectable row), `packages/client/ui-primitives/tests/submenu-menu.client.spec.tsx`
covers the block entry the menu renders it through, and
`packages/test-support/client-runtime/tests/assembly-bundle-roster.client.spec.ts`
plus `assembly-test-client.client.spec.ts` boot the whole web roster with the
plugin's shipped client bundle in the module table.

**Turning it off.** Disable the row from a later patch layer
(`- id: ui-usage-billing` with `disabled: true`) or delete it from the web-app
patch. The dashboard, its settings page, its composer chips, the `/usage`
command and every `/api/billing/*` route go with it; the ledger, snapshot,
reconcile and task-queue files already written under `$DSH_HOME` stay on disk
and are simply not read.

## sdkwork-deepseekbot — removed

`sdkwork-deepseekbot` ([mirror](https://github.com/sdkwork-ai/sdkwork-deepseekbot)
of DeepSeekBot) was the persona-bot layer this fork once presented as the
assistant: the Bot roster, channels, memory, the right-hand Dock panel tabs and
the Bot settings behind its own main panel. Every trace of that implementation is
gone — the third-party submodule, its three `cordis.patch.yml` rows, its
workspace dependencies and members, the artifact build with its `build:artifacts`
gate and `postinstall` step, the maintenance command, its acceptance spec, the
remote stubs the test runtime carried for its bridge, and the disclosure rows only
its install closure reached.

**What this leaves.** `packages/client/ui-sdkwork-bot` now owns its surface
outright: it registers the `bot` main panel, which embeds OpenMausBot's web UI,
plus the rail cell and the sidebar entry that select it. Nothing waits for a
plugin that no longer exists. The removed plugin's data directory stays on disk
under the home directory and is simply not read.

**Do not re-add the submodule** without restoring the rows, the workspace
members and the artifact build together: a bare gitlink ships nothing the bundle
can mount, and `pnpm install` fails on the orphaned `workspace:*` ranges.

## sdkwork-OpenMausBot — an application repository, not a plugin

[`sdkwork-OpenMausBot`](https://github.com/sdkwork-ai/sdkwork-OpenMausBot) is a
verbatim fork of [`milind-soni/OpenMausBot`](https://github.com/milind-soni/OpenMausBot)
(Apache-2.0): a standalone Electron + React desktop chat application that runs a
team of agents, not a DeepSeek Harness plugin. It ships no `dsh.bundle.patch`, no
cordis plugin manifest and no `@deepseek-ai/dsh` dependency, and it consumes DSH
rather than extending it — its `server/drivers/acp/` drives the Harness as an
external ACP engine and writes the approval plugin it needs as a generated
string (`DSH_APPROVAL_PLUGIN` in `server/drivers/acp/dsh-approval-plugin.ts`).

**It is pinned here and shipped as a Desktop payload, never mounted as a plugin.**
No `packages/bundle/*` row names it and no bundle manifest depends on it: the
Desktop shell carries its packaged application and launches it as its own process
([packaging](../apps/desktop/packaging/README.md#desktop-runtime-preparation)),
with an isolated data directory so the two applications share no sessions, locks
or update consent. The gitlink only records the fork's commit; the payload comes
from that checkout's own packaging job through `DSH_DESKTOP_OPENMAUSBOT_APP`, and
a build that supplies none ships nothing extra.

**It is the one non-member.** The repository carries its own
`pnpm-workspace.yaml` and its own `packageManager` pin (`pnpm@10.33.0`, Node
`>=24`), so joining this workspace would nest a second workspace root and pull
its Electron/DuckDB toolchain into every install of this repository.
`pnpm-workspace.yaml` therefore excludes it explicitly
(`!plugins/sdkwork-OpenMausBot`), and `apps/desktop/scripts/package-target.ts`
skips it when packing `plugins/*` so the Desktop package set never carries an
unrelated application.

**To integrate it for real,** decide the direction first: either treat it as an
external desktop application that talks to DSH over ACP (its own repository, no
Harness change), or add a genuine DSH plugin package to it that publishes a
mountable panel. Neither is a submodule rename, and neither can reuse the plugin
package this fork removed.
