# Agent Note: The persona-bot plugin and its assistant surface leave the fork

Status: implemented

English | [中文](2026-12-02-openmausbot-replaces-the-persona-bot-plugin.zh.md)

## Problem

The fork presented a persona-bot layer as the product's assistant (助理 / Assistant): a rail cell directly below Home and a sidebar quick entry, both opening the main panel that `plugins/sdkwork-deepseekbot` published. The product then asked for that plugin to be replaced by [`sdkwork-ai/sdkwork-OpenMausBot`](https://github.com/sdkwork-ai/sdkwork-OpenMausBot) and for the old submodule to be removed.

The two repositories are not interchangeable. `sdkwork-OpenMausBot` is a verbatim fork of `milind-soni/OpenMausBot` — a standalone Electron + React desktop chat application — and it is a *consumer* of DeepSeek Harness, not a plugin for it: it drives the Harness as an external ACP engine (`server/drivers/acp/`), and the one DSH plugin it needs it generates at runtime as a string. It declares no `dsh.bundle.patch`, no cordis plugin manifest, no `@deepseek-ai/dsh` dependency, and none of the three packages the bundle mounted. Nothing in it can satisfy a `cordis.patch.yml` row, so the assistant surface cannot be repointed at it — the surface is given up rather than migrated.

## Decision

The assistant is removed from the composition, and the requested repository is pinned without being mounted.

`plugins/sdkwork-deepseekbot` is gone: submodule, its three composition rows, its workspace dependencies and members, the `scripts/build-deepseekbot.mjs` artifact build with its `postinstall` and `build:artifacts` gate, the `update:deepseekbot` maintenance command, the `built-in-assistant` acceptance spec, and the release packing of its tarballs.

`plugins/sdkwork-OpenMausBot` replaces it in `.gitmodules` and in the `plugins/` tree, pinned to the fork's `main`. It mounts nothing and is deliberately **not** a pnpm workspace member: it carries its own `pnpm-workspace.yaml` and its own `packageManager` pin, so joining this workspace would nest a second workspace root and pull its Electron/DuckDB toolchain into every install here. `pnpm-workspace.yaml` excludes it explicitly, and the Desktop packer skips it so a release never carries an unrelated application.

`packages/client/ui-sdkwork-bot` (renamed from `ui-sdkwork-assistant`, together with its rail mode id `assistant` → `bot` and its copy) stops being a navigator and owns the surface: `apply` registers the `bot` main panel, the rail cell and the sidebar entry together. The panel embeds OpenMausBot's web UI in a frame, probing the application's own loopback origins, so the mode rail and the sidebar keep their layout and only the centre column swaps — and a composition without the application shows an explained state instead of a blank column.

## What the fork still ships

`scripts/release/pack-fork-plugins.ts` replaces the assistant-specific packer for the part that outlives it: `dsh-ui-usage-billing` and `sdkwork-mcp-connector` still pin versions no registry serves, so their tarballs still have to ride beside the `dsh` family for the Desktop package closure and `release:verify-packed-install`. The release command is `release:pack:fork-plugins`; the CI workflow, both Dockerfiles and the Desktop packer call it under that name.

Regenerating `THIRD_PARTY_NOTICES.md` drops the disclosure rows that only the removed plugin's install closure reached — its UI stack (`@stylexjs/stylex`, `dockview-react`, `css-tree`, `driver.js`, `blobatar`), its channel connectors (`dingtalk-stream`, `@tencent-connect/qqbot-connector`, `@wecom/aibot-node-sdk`, `@matrix-org/olm`), and its artwork rasterizer `@resvg/resvg-js`, whose MPL-2.0 allowance in `gen-third-party-notices` therefore loses its only member. Releases that already shipped the plugin keep disclosing them in their own snapshots.

The removed plugin's durable data under the Desktop home directory stays on disk and is simply not read.

## Alternatives considered

**Repoint the existing rows and workspace dependencies at `sdkwork-OpenMausBot`.** Impossible: it exports no cordis plugin, so the three rows would name packages that do not resolve and the bundle would fail to boot. The rows had to be removed, not rewritten.

**Keep `sdkwork-deepseekbot` mounted and add the new repository beside it.** This is the safe shape and it was rejected on the product's explicit instruction, not on technical grounds; it remains the way back (see below). The cost is the whole assistant surface, which no other plugin currently supplies.

**Join `sdkwork-OpenMausBot` to this pnpm workspace so its sub-packages resolve.** Rejected: it is an application repository with its own workspace root and package-manager pin, and its dependency closure (Electron, DuckDB, Cloudflare Workers) is not this fork's to install. Pinning it without membership keeps the commit recorded at no install cost.

**Supply the assistant from some other plugin now.** None exists: the panel key belonged to the removed plugin, and the fork authors no replacement surface. Inventing one would be a new capability, not a migration.

## Consequences

The product loses the Bot roster, channels, memory, the right-hand Dock panel tabs and the Bot agent preset. The mode rail loses its assistant cell and the sidebar its assistant entry, both of which now render nothing. `preset-deepseekbot` is no longer a selectable agent preset, so a stored session that ran it falls back to the preset registry's default (`standard`).

What the removal buys: no repository builds a nested workspace's gitignored artifacts as a precondition of `pnpm install`, no release input set carries `0.0.0`-versioned private tarballs re-packed from `link:` sources, and no release boundary has to vet a prebuilt browser bundle against the Web module table. Those three mechanisms existed only to make one un-released submodule ship.

**Reintroduction.** The surface returns by restoring the three rows, the workspace members and the artifact build together — a bare gitlink ships nothing mountable, and `pnpm install` fails on the orphaned `workspace:*` ranges. A future integration of `sdkwork-OpenMausBot` is a separate decision with two directions: treat it as an external desktop application that talks to the Harness over ACP, or add a genuine DSH plugin package to it that publishes a mountable panel.

**Verification.** The removal is complete when `.gitmodules` lists no `sdkwork-deepseekbot` entry, no `plugins/sdkwork-deepseekbot` path exists, a repository-wide search finds none of the removed plugin's package names or row ids outside this note's own history, the test runtime carries no remote stub for its bridge, `pnpm install --frozen-lockfile` succeeds with no importer for its packages, and the composition parses with `ui-sdkwork-bot` as the only Bot row.
