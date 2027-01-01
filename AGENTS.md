# AGENTS.md

DeepSeek Harness is an all-plugin Cordis agent harness. Read [docs/architecture.md](docs/architecture.md) before changing `packages/`; follow [docs/AGENTS.md](docs/AGENTS.md) for documentation.

## Coding standards

**Read and follow [DSH Core Guidelines](docs/core-guidelines/README.md) when coding.**

Read [docs/defensive-patterns/README.md](docs/defensive-patterns/README.md) before changing a package surface, remote service, client component or state, conversation or Session behavior, or lifecycle, concurrency, subprocess, and teardown code.

## Pre-stable APIs and released Session data

Public APIs are pre-stable; update every consumer. Follow [version/status](docs/session-format-status.md) and [type acknowledgements](docs/cookbook/reviewing-persistence-type-changes.md). [Adjacent migration](.agents/notes/implemented/architecture/2026-08-31-released-session-format-migrations.md) may add a version-named successor but never move, overwrite, or delete committed generations; predecessors imply neither fallback nor downgrade support. SQLite uses monotonic `SCHEMA_VERSION`.

Record each externally perceptible breaking change immediately in an [upgrade guide](.agents/skills/dsh-create-upgrade-guide/SKILL.md).

**Application launch.** Only `dsh` profiles launch supported Node apps; package bins, demos, and public SDK argv escapes are forbidden ([rule](docs/architecture.md#application-launch)).

## SDKWork fork naming contract

This repository is a fork of `deepseek-ai/deepseek-harness`; upstream keeps iterating and we merge it regularly. Every package or entry this fork adds or customizes MUST carry the `sdkwork` marker in its name so upstream syncs can never collide with or silently overwrite fork functionality:

- Client UI packages: `@deepseek-ai/dsh-client-ui-sdkwork-<name>`, directory `packages/client/ui-sdkwork-<name>/` (for example `ui-sdkwork-iam`, `ui-sdkwork-env`). Fork code must never live in a plain `ui-<name>` package — those names belong to upstream.
- Host, bundle, boot, and other packages: `@deepseek-ai/dsh-sdkwork-<name>`, directory `packages/host/sdkwork-<name>/` or `packages/bundle/sdkwork-<name>/` (for example `sdkwork-desktop-carrier`, `sdkwork-desktop-app`).
- Fork applications live under `apps/desktop` (npm `@deepseek-ai/dsh-desktop`) and stay out of upstream's `apps/` naming.
- Imports, tsconfig paths, cordis.yml rows, docs, tests, and the rename ledger in [2026-08-11-repository-naming-contract-and-rename-ledger.md](.agents/notes/archived/architecture/2026-08-11-repository-naming-contract-and-rename-ledger.md) use the `sdkwork` names exclusively; no alias or compatibility package is kept.

When merging upstream (`git fetch upstream && git merge upstream/master` — a real merge commit, never a squash, so upstream history and commit messages stay intact): resolve conflicts fork-first — SDKWork-only files keep our version, upstream files adopt upstream changes, and files both sides changed merge both behaviors (see [upstream sync procedure](.agents/notes/implemented/process/2026-08-21-upstream-sync-procedure.md)). Never resolve a conflict by overwriting a fork feature with upstream's version of the same surface.

## Upstream-derived checkouts are written only through Git sync

This repository may be the upstream of other checkouts: Sibling checkouts under the shared workspace root, for example one named `<this project>-<suffix>`, are separate repositories that follow this one. Another checkout is upstream to its downstream peers only. It is never a scratch copy: it belongs to the person working in it, and its own uncommitted changes and branch state are not ours to re-resolve.

- Treat every checkout outside this repository's own root as read-only, whatever its origin points at. A change belongs here, or it does not happen; there is no "copy it over for a quick check".
- A downstream checkout receives changes through its own `git fetch`/`git merge` sync, which also moves each upstream-owned `plugins/*` gitlink, not through an in-place edit and not through a hand-copied file, hand-edited `node_modules` artifact, or repointed workspace link. A local edit, copied build output, or direct file write makes the pin unreproducible: the next sync overwrites it or conflicts with it.
- Diagnosing a report in another checkout is read-only. When reaching the fix requires a change there, land it here first and say that the downstream sees it at its next sync.
- Read-only inspection of another checkout is fine and is not a change: `git -C <checkout> status`, `git log`, and reading a file, probe, or log to locate a symptom.
- A release artifact installed from this repository's build, such as the Desktop application's packaged copy, is a deployed build rather than a checkout; it follows that installation's own upgrade lane and is not patched by hand either.

Re-verify after a whole-task session that touched more than this repository (the first command must print nothing; review the rest for writes you did not intend):

```sh
git -C ../<downstream> status --porcelain
git -C ../<downstream> diff --stat
```

## BirdCoder brand assets (merge-stable contract)

The product mark of this fork is the **BirdCoder bird**, never the upstream DeepSeek fish/whale. Every upstream merge in history has reverted at least one logo surface; the rule below makes the branding merge-stable. The canonical raster lives in exactly one place and everything else derives from it:

- **Canonical raster:** `apps/web/public/favicon.png` (the BirdCoder bird). Every icon the fork ships derives from it, and no other file holds a copy of the artwork:
  - `pnpm --dir apps/desktop run generate-icons` → `apps/desktop/build/icon.{ico,icns,png}` (application, installer, uninstaller and window icon) and the About-panel rasters `apps/desktop/resources/icon{,-windows,-macos}.png`.
  - `pnpm --dir apps/desktop run generate-installer-brand` → the installer's `apps/desktop/installer/assets/{brand,brand-2x,brand-dark,brand-dark-2x,uninstaller-sidebar}.png`.
  - The same `generate-icons` run emits `apps/desktop/renderer/assets/welcome-bird.png` (the welcome-window lockup mark) and `welcome-bird-2x.png` (the signed-out landing hero); the window's **BirdCoder** wordmark beside it is display copy.
  - `website/public/favicon.png` is the docs site's copy of the same raster.
- **Fork-owned code surfaces:** `packages/client/ui-primitives/src/BirdLogo.tsx`, `BirdWordmark.tsx`, and `LoginPanel.tsx` — the ONLY brand art and the ONLY login surface fork surfaces may render. All three are new files upstream does not have, so merges can never overwrite them. `BirdLogo` renders the mark in the sidebar brand-mark fallback (`ui-sidebar`), the official brand mark (`ui-brand-official`) and the hero brand-mark fallback (`ui-conversation` EmptyHero). `BirdWordmark` renders the product *name* in the official name slot (`ui-brand-official` → `OfficialBrandName`), because upstream's `BrandWordmark` spells the upstream name inside its own glyph paths: the sidebar showed the fork's bird beside the upstream name, and no call site could fix that. `packages/client/web/src/boot-brand.ts` is the same contract for the pre-React interval: the framework-free boot page renders this lockup (mark above product name) instead of the upstream wordmark the shell shipped before plugins load. `LoginPanel` renders the one login surface: the desktop welcome window (`apps/desktop/src/client/WelcomePage.tsx`, `variant="landing"` for the signed-out entry and `variant="window"` for its method pages), the web account dialog (`ui-settings-account` `SignInDialog`, `variant="dialog"`), and the SDKWork IAM modal host (`ui-sdkwork-iam` `SignInOverlay` entry step) all render it, so no login entry grows a second design. A fork surface that offers a login must render `LoginPanel`; it supplies localized copy and action descriptors rather than its own brand header, welcome line, or action column. An account method form (password, phone code, QR) is a step behind that surface, never the surface itself.
- **Upstream surfaces we intentionally deviate from:** `FishLogo.tsx` (stays upstream-fish, untouched, for upstream-only consumers), the hero swim-morph fallback in `EmptyHero.tsx` (fork renders the static `BirdLogo` instead — the morph animates fish path geometry and is meaningless for the raster mark), `website/public/favicon.svg` (deleted; the docs site links `favicon.png`), `website/public/wordmark.svg` (deleted; its glyph paths spell the upstream name, so `website/.vitepress/config.ts` builds the navigation lockup from `brand-mark.png` plus the fork's product name as text — themeable, and no path set to redraw), `apps/desktop/resources/icon*.svg` (deleted; they were the upstream whale's designer originals, and the PNGs beside them are generated now, so keeping them is a path for the whale to come back), and the installer's own brand and path-row files (see [Windows installer brand and path row](#windows-installer-brand-and-path-row-merge-stable-contract)).

On every upstream merge, re-verify the branding before pushing (each grep must return matches only in the allowed places, and the first must return nothing):

```sh
grep -rn "FishLogo" packages/client --include="*.tsx" -l   # only ui-primitives src/tests and ui-brand-official README prose
grep -rn "BirdLogo" packages/client --include="*.tsx" -l   # ui-sidebar, ui-brand-official, ui-conversation, ui-primitives
grep -l "LoginPanel" apps/desktop/src/client/WelcomePage.tsx packages/client/ui-settings-account/src/client/SignInDialog.tsx packages/client/ui-sdkwork-iam/src/client/SignInOverlay.tsx   # every login surface renders the shared login panel
grep -c "return <BirdWordmark />" packages/client/ui-brand-official/src/client/Brand.tsx   # 1: the official name slot renders the fork wordmark, not upstream BrandWordmark
grep -c "createBootBrand()" packages/client/web/src/boot-page.ts   # 1: the startup page renders the fork lockup, not an upstream wordmark
git status --short website/ apps/web/public apps/desktop/build  # no fish favicon back, no deleted bird rasters
ls apps/desktop/resources/*.svg apps/desktop/installer/assets/*.svg 2>/dev/null  # nothing: no upstream artwork originals back
grep -c "resolveWindowIcon(app.getAppPath())" apps/desktop/src/main.ts  # 1: desktop windows carry the bird raster
grep -c "brandIcon(" apps/desktop/scripts/electron-builder-config.mjs   # 4: mac, win, linux and the shipped window icon (the .mjs config entry re-exports this factory)
grep -c 'class="dsh-mark"' website/.vitepress/config.ts   # 1: the docs nav lockup renders the bird mark
grep -rn "DeepSeek Harness" website/.vitepress/config.ts   # nothing: the site identity is the fork's name
ls website/public/wordmark.svg 2>/dev/null   # nothing: the upstream name is gone as glyph paths, not just restyled
pnpm --dir apps/desktop run generate-icons && git status --short apps/desktop/build apps/desktop/resources  # no output: the committed rasters are the generator's own output
pnpm exec vitest run apps/desktop/tests/app-icon.spec.ts                 # icon rasters and packaging wiring intact
```

If an upstream change reintroduces a fish fallback (new `FishLogo` call site, new favicon.svg, morph code back in `EmptyHero.tsx`), resolve fork-first: switch the call site to `BirdLogo` and drop the fish asset — this is the same "never overwrite a fork feature with upstream's version of the same surface" rule, applied to branding.

## Desktop shell display copy (merge-stable contract)

The desktop shell's user-visible copy — the fatal-recovery dialog, update dialog, and mandatory-update pages — names the product **BirdCoder** at the shipped default, never "DeepSeek Harness". Most of it lives in one fork-owned file, `apps/desktop/src/locale.ts`, which every upstream merge re-resolves onto upstream's key set with the product name re-applied (the 2026-09-17 sync replaced the old startup/plugin-window surfaces with upstream's native recovery and in-web plugin management; the fork's window icon, `sidebar.actions` seam, and settings-menu desktop rows are the surviving fork surfaces). An OEM profile's `brand.name` replaces that default at resolution time ([OEM profile](#oem-profile-merge-stable-contract)), so the dictionary literals stay `BirdCoder` while the rendered copy follows the deployment. The About panel is the exception to locale-file ownership: Electron takes its name from `app.setAboutPanelOptions()` in upstream-owned `apps/desktop/src/main.ts`, so that one line reads `desktopBrandName()` behind a `FORK DIVERGENCE` comment and is re-resolved on every merge like the installer strings. Re-verify after every upstream merge (must return nothing):

```sh
grep -rn "DeepSeek Harness" apps/desktop/src/locale.ts apps/desktop/src/main.ts apps/desktop/renderer   # nothing
grep -rn "DeepSeek Harness" apps/desktop/tests/expected   # nothing: the report fixture carries the fork's own userData path
grep -c "BirdCoder" apps/desktop/tests/expected/about-panel.json   # 8: both menu labels and both applicationName rows, darwin + win32
```

Upstream-owned source text keeps its upstream wording on purpose: the system-prompt identity and surface prompts, SDK runtime error strings, CLI help, profile descriptions, skill copy, and package metadata stay "DeepSeek Harness" so upstream syncs stay low-conflict. Do not rebrand those; only fork-owned display surfaces take the BirdCoder name — the same fork-first rule as the logo, applied to copy. The same "not display copy, so not rebranded" rule holds for identifiers the wire and the package graph agree on: package names (`@deepseek-ai/dsh-*`, `@deepseek-ai/dsh-client-ui-sdkwork-*`), the `dsh` binary, `DSH_*` environment variables, the `~/.dsh` home, the `deepseek-harness-*` wire identity, and the SDK protocol description in `packages/bundle/sdk-app` (it names the protocol family, not the product).

## Desktop application identity (merge-stable contract)

The packaged shell owns every OS resource Electron derives from `app.name` — userData, the Chromium single-instance lock inside it, logs, `keybindings.json`, the background-close marker, the updater cache — so an installed upstream desktop application and this one run, update and uninstall side by side. `productName` in `apps/desktop/package.json` decides it: Electron names a packaged application after the manifest inside `app.asar` and falls back to the shared scoped name `@deepseek-ai/dsh-desktop` when that field is absent, while electron-builder merges only `extraMetadata` into that manifest. Every value now comes from the selected [brand manifest](brands/README.md): shipped `brands/birdcoder.json` gives `BirdCoder` (application name, userData, logs, lock), `birdcoder-updater` (updater cache), `birdcoder://open` (URL scheme), the `birdcoder` command owned through `HKCU\Software\BirdCoder\Command`, `Global\BirdCoder.Command.<sid>` and `.birdcoder-command.json`, `%APPDATA%\${PRODUCT_NAME}` for uninstall data, and `~/.birdcoder` for the Harness home. `DSH_BRAND` selects another manifest and ships it as `resources/brand.json`, which the shell reads before anything resolves `DSH_HOME`; `apps/desktop/src/brand.ts` applies the home. `apps/desktop/scripts/brand-manifest.mjs` validates every field and rejects the upstream identity; the builder config refuses a manifest that lost the field and its `afterPack` reads the manifest back out of the built `app.asar`. Per-surface detail: `apps/desktop/README.md` and [brands/README.md](brands/README.md).

Re-verify after every upstream merge; the spec below also fails when any of them drifts:

```sh
grep -c '"productName": "BirdCoder"' apps/desktop/package.json   # 1
grep -rn "setAsDefaultProtocolClient('dsh')\|'dsh://\|DeepSeek Harness" apps/desktop/src apps/desktop/scripts/electron-builder-config.mjs apps/desktop/scripts/development-app.ts   # nothing
grep -rn "setAsDefaultProtocolClient('birdcoder')\|'birdcoder://\|/usr/local/bin/birdcoder\|'birdcoder.cmd'" apps/desktop/src   # nothing: the brand manifest owns them
grep -c 'to: .brand.json.' apps/desktop/scripts/electron-builder-config.mjs   # 1: every package carries its brand
pnpm exec vitest run apps/desktop/tests/desktop-application-identity.spec.ts apps/desktop/tests/brand-manifest.spec.ts apps/desktop/tests/brand-home.spec.ts
```

The Harness home is per brand: `~/.<home.dirName>` from the manifest, created when missing and exported as `DSH_HOME` before any plugin mounts. Two installed brands therefore keep separate sessions, credentials, profiles and workspaces, and no brand reads, renames, links or writes the upstream `~/.dsh`, which an installed DeepSeek Harness and the npm `dsh` CLI keep using.

## Linux desktop runtime (merge-stable contract)


- **sharp**: its prebuilt libvips statically links glib while the Electron binary exports the system copy, so the first decode binds `g_object_unref` to the wrong copy and kills the Host. `apps/desktop-host/src/sharp-platform.ts` refuses the bare `sharp` specifier on Linux under Electron and is installed by the Host entry (`apps/desktop-host/src/index.ts`) and by `runDesktopCli` (`apps/desktop-host/src/cli.ts`); the built-in IM plugin already keeps the original file when no codec loads, and `apps/desktop/tests/fixtures/runtime-payload-smoke.mjs` probes the same prebuilt under the bundled plain Node runtime instead. Windows and macOS are unaffected and keep sharp in-process.
- **mandatory update policy**: the policy client identifies installed clients as `desktop-win` / `desktop-mac` only, so a Linux manifest carrying `dshMandatoryUpdatePolicy` aborted the launch with `desktop policy: unsupported platform`. `apps/desktop/src/main.ts` ignores a configured policy on Linux, and `apps/desktop/scripts/electron-builder-config.mjs` embeds none in Linux packages; Windows and macOS still require it.

Re-verify after every upstream merge:

```sh
pnpm exec vitest run apps/desktop-host/tests/sharp-platform.spec.ts apps/desktop/tests/linux-package-policy.spec.ts apps/desktop/tests/caption-platform.spec.ts apps/desktop/tests/main-startup.spec.ts
grep -rn "installLinuxSharpGuard()" apps/desktop-host/src   # 2: Host entry and desktop CLI
grep -c "resolvedPlatform === 'linux'" apps/desktop/scripts/electron-builder-config.mjs   # 1
grep -c "policyPlatform" apps/desktop/src/main.ts   # 3
```

## Product name and slogans (merge-stable contract)

The fork ships **BirdCoder** — capital `B`, capital `C`. `Birdcoder` is a misspelling on any surface a person reads. The mark is covered by the brand-assets contract above and the desktop shell by the section above it; this section is the client display copy, the slogans, and the re-verification for both.

**Display copy.** Each file below is upstream-owned and patched in place behind a `FORK DIVERGENCE: BirdCoder product name (AGENTS.md, "BirdCoder brand assets").` comment, re-resolved onto upstream's key set on every merge:

| File | Copy it carries |
| --- | --- |
| `packages/client/locale/src/locales/{en,zh}.ts` | `brand.localBuild` — the local-build label `ui-sidebar` renders and the `ui-layout` product title falls back to |
| `packages/client/ui-settings-models/src/client/locales.ts` | the Internal Testing Notice body (内测声明 `welcomeBody`, en + zh) |
| `packages/client/ui-settings-account/src/client/locales.ts` | `backToHarness`, `settingsSignedOutTitle`, `settingsSignedOutDescription` |
| `packages/client/ui-plugin-manager/src/client/locales.ts` | `installGuideSafety` |
| `packages/client/ui-conversation/src/client/locales.ts`, `packages/client/ui-model-selection/src/client/locales.ts` | `error.sessionInUse` |
| `packages/client/ui-agent-preset/src/client/locales.ts` | `sectionIntro`, `presetCordisDescription` |
| `packages/client/ui-sidebar-browser/src/client/locales.ts` | `error.application-origin` |
| `apps/desktop/src/locale.ts` | the desktop shell's whole copy (section above) |

Rebranding must also reach the strings' mirrors in tests, which is where it rots silently. The mirrors are `packages/client/ui-settings-account/tests/expected/*.txt`, the inline owner-copy assertion in `packages/client/ui-settings-models/tests/welcome-notice.client.spec.tsx`, `apps/web/tests/scaffold.ts`'s `WELCOME_NOTICE_COPY` (hand-mirrored: the host-side e2e lane cannot import a browser package), and `apps/desktop/tests/expected/*.txt` plus `expected/about-panel.json`. Re-record them with the update flag **after** the positional filters — `-u` swallows the token that follows it, so `vitest run -u <file>` silently runs the whole suite instead:

```sh
node node_modules/vitest/vitest.mjs run apps/desktop/tests/fatal-recovery.spec.ts -u
node node_modules/vitest/vitest.mjs run packages/client/ui-settings-account/tests/account.client.spec.tsx -u
```

**Slogans.** Upstream's hero line is `探索未至之境` / `Into the Unknown`; the fork carries its own on purpose, so a merge that restores the upstream line is a regression, not a neutral change:

| Surface | zh | en |
| --- | --- | --- |
| conversation hero (`ui-conversation` `hero.headline`) | `你就是人工智能专家` | `You are the AI expert` |
| desktop welcome (`apps/desktop/src/locale.ts`) | `欢迎使用 BirdCoder` | `Welcome to BirdCoder` |
| docs site (`website/.vitepress/config.ts` `siteIdentity`) | `用于构建 Agent Harness 的插件化 SDK` | the same string serves both locales |

Three surfaces carry the name as a document title rather than locale copy: `apps/web/index.html`'s `<title>`, `apps/web/public/manifest.webmanifest`'s `name`/`short_name`, and `website/.vitepress/config.ts`'s `title`.

Re-verify after every upstream merge (the first three must return nothing; the last is named, not empty):

```sh
grep -rn "DeepSeek Harness\|Birdcoder" packages/client/locale/src/locales packages/client/ui-settings-models/src/client/locales.ts packages/client/ui-settings-account/src/client/locales.ts packages/client/ui-plugin-manager/src/client/locales.ts packages/client/ui-conversation/src/client/locales.ts packages/client/ui-model-selection/src/client/locales.ts packages/client/ui-agent-preset/src/client/locales.ts packages/client/ui-sidebar-browser/src/client/locales.ts apps/desktop/src/locale.ts   # nothing: no upstream name, no lower-case spelling on a display surface
grep -c "FORK DIVERGENCE" packages/client/locale/src/locales/en.ts packages/client/ui-settings-models/src/client/locales.ts packages/client/ui-settings-account/src/client/locales.ts packages/client/ui-plugin-manager/src/client/locales.ts packages/client/ui-conversation/src/client/locales.ts packages/client/ui-model-selection/src/client/locales.ts packages/client/ui-agent-preset/src/client/locales.ts packages/client/ui-sidebar-browser/src/client/locales.ts   # 1 2 2 1 2 1 1 1: every patched file still declares the divergence
grep -rn "探索未至之境\|Into the Unknown" packages/client/ui-conversation/src/client/locales.ts   # only the FORK DIVERGENCE comment that quotes it; no `hero.headline` value
grep -rn "DeepSeek Harness" apps/desktop/tests/expected packages/client/ui-settings-account/tests/expected packages/client/ui-settings-models/tests apps/web/tests/scaffold.ts   # nothing
```

**Deliberately not rebranded**, beyond the upstream source text above: the repository `README.md` H1 (it documents the upstream project the fork is forked from and declares the fork relationship in its own section, so renaming it makes "forked from what?" unanswerable) and the generated `packages/preset/agent-preset/skills/cordis-composition-reference/references/packages.md` (`scripts/gen-plugin-packages.ts` writes it from workspace manifests and `pnpm run verify-plugin-packages` checks it, so hand-editing fails the gate). The vendored `packages/client/ui-sdkwork-apikey/src/client/consoleApiKeysMessages.ts` spells the product `Birdcoder` in its `console.apiKeys.quickImport.birdcoder*` rows; it is a hand copy of `sdkwork-cloudrouter`'s console copy ("Re-sync by hand"), so the fix belongs in that source followed by a re-sync — never in the mirror alone. The Electron userData directory is no longer in this list: it is fork-owned and covered by [Desktop application identity](#desktop-application-identity-merge-stable-contract).

## OEM profile (merge-stable contract)

OEM mode keeps the official DeepSeek verification flow and moves only the origins and display brand into `$DSH_HOME/oem.json` (`DSH_OEM_CONFIG`): [`packages/host/sdkwork-oem`](packages/host/sdkwork-oem/README.md) resolves `ctx.oem`, base rows read it through `inject: [oem]`, and [`ui-sdkwork-oem`](packages/client/ui-sdkwork-oem/README.md) brands client copy. The home itself is per brand and comes from the [brand manifest](brands/README.md), not from this file: a profile cannot choose the directory it lives in. A deployment that ships `brands/<key>.oem.json` gets it packaged as `resources/oem.json`, which becomes the default `DSH_OEM_CONFIG` until the home carries its own `oem.json`; the home copy always wins. Defaults follow the SDKWork lifecycle: `development` uses `platform-dev` / `api-dev` over HTTP, `testing` / `staging` use `-test` / `-staging`, and `production` uses the bare domains; only development admits plain HTTP, and an `environments.<lifecycle>` block can override the shared root fields per tier. **The shipped application name and logo are BirdCoder, and the OEM profile's default brand is BirdCoder**; a future OEM may set `brand.name` to another display name, and must then replace the build-time logo rasters in the same build (the runtime profile never swaps images) and select that brand's manifest. It also carries `sdkwork.iamBaseUrl`, `sdkwork.iamAuthorizeBaseUrl`, `sdkwork.iamClientId`, and `sdkwork.iamRedirectUri` for the SDKWork IAM PC and desktop browser login; the OAuth client and deep-link callback ship as `birdcoder` and `birdcoder://auth/callback`; both are one brand identity, so the client id must equal the callback's scheme and the scheme must match the selected brand manifest's `desktop.protocol` — the shell exports that scheme as `DSH_BRAND_PROTOCOL`, and the Host rejects a profile that names another brand's client or callback instead of opening a login it cannot complete. The DeepSeek API-key vendor and its displayed endpoint never move. The merge rules, allowed endpoint literals, and re-verification commands live in the [host package's merge contract](packages/host/sdkwork-oem/README.md#merge-contract). Never add an OEM branch inside `deepseek-account`, and never spell a product name in display copy outside `LocaleRuntime.setBrand` or `resolveDesktopLocale`. `setBrand` replaces every display-name spelling one template can carry — the fork name `BirdCoder`, the upstream `DeepSeek Harness` and `DSH`, and the mis-cased `Birdcoder` — so an unpatched upstream dictionary still renders the deployment's brand without a source change; word boundaries keep `$DSH_HOME`, the `dsh` CLI and package ids intact, and the client reads the publisher from the same projection through `readOemCompanyName()`.

## Rail tooltip (merge-stable contract)

Every fork-registered rail entry (`mode.rail.entry` cells) renders its tooltip through the fork-owned `packages/client/ui-sdkwork-app-modes/src/client/RailTooltip.tsx`, imported via the platform-seed subpath `@deepseek-ai/dsh-client-ui-sdkwork-app-modes/sdkwork-rail-tooltip`. Upstream-owned sidebar controls (toggle, new session, search, add, settings) keep upstream `Tooltip` on purpose — their fixes belong upstream.

Why: the tooltip's stuck-bubble class of bugs can only be fixed inside the tooltip implementation, which upstream owns in `ui-primitives/src/Tooltip.tsx`; fixes parked there were reverted by every upstream merge. `RailTooltip` adds three defenses upstream does not have (document pointermove geometry sweep, pointerdown press dismissal, cross-bundle one-bubble rule over a DOM CustomEvent bus) and is a fork file, so merges can never overwrite it — the same contract as BirdLogo, applied to behavior. Its subpath is wired through the fork's shared four-part platform-module checklist.

On every upstream merge, re-verify the wiring before pushing (the first grep must return nothing):

```sh
grep -rn "dsh-client-ui-primitives" packages/client/ui-sdkwork-*/src/client/RailEntry.tsx   # no upstream Tooltip back in fork rail entries
grep -c "sdkwork-rail-tooltip" packages/client/web/src/platform.ts packages/client/web/src/seed.ts apps/web/vite-source-aliases.ts tsconfig.base.json   # 1 / 2 (import+map) / 1 / 1
```

## Submenu menus (merge-stable contract)

Every fork menu whose rows carry a `submenu` renders through the fork-owned `packages/client/ui-primitives/src/SubmenuMenu.tsx` (plus its DOM-free placement arithmetic in `submenu-placement.ts`), exported from ui-primitives' `src/index.ts` next to `BirdLogo`. Upstream's `Menu.tsx` stays untouched for upstream consumers, and so do `Menu.module.css` and `pointer-grace.ts`.

Why: upstream `Menu`'s nested card is unreachable at speed and is never measured against the viewport, and both live in files upstream owns — its own spec pins the instant-close behavior (`fireEvent.mouseLeave(wrap)` -> submenu gone), so a fix parked there is reverted by the next upstream merge. That is the `BirdLogo`-next-to-`FishLogo` and `RailTooltip`-next-to-`Tooltip` contract, applied to menus. Measured with real mouse input over CDP on a 1418x802 viewport with a 9-row flyout and the parent row at `top: 216`: upstream's card opened 108px above the viewport and 157px past its right edge, and died about 25ms after a 3px overshoot off the row; `SubmenuMenu` opened level with the row, flipped left of it, and survived. It adds what upstream does not have (the chevron indicator, a 200ms pointer grace plus a document `pointermove` geometry sweep over row, corridor and card as one region, and a portaled, measured, viewport-clamped flyout) and keeps `Menu`'s prop names and DOM roles, so a fork surface swaps the import only.

On every upstream merge, re-verify before pushing (the first must be empty):

```sh
git diff upstream/master -- packages/client/ui-primitives/src/Menu.tsx packages/client/ui-primitives/src/Menu.module.css packages/client/ui-primitives/src/pointer-grace.ts   # empty: upstream menu files stay byte-identical
grep -c "<SubmenuMenu" packages/client/ui-sdkwork-workspace-row-menus/src/client/RowMenus.tsx packages/client/ui-sdkwork-settings-menu/src/client/SettingsMenuRoot.tsx   # 2 / 1
grep -c "<Menu" packages/client/ui-sdkwork-workspace-row-menus/src/client/RowMenus.tsx packages/client/ui-sdkwork-settings-menu/src/client/SettingsMenuRoot.tsx   # 2 (SessionRowMenu, which has no submenu rows) / 0
grep -c "SubmenuMenu" packages/client/ui-primitives/src/index.ts   # 2: the component and its props type
pnpm exec vitest run packages/client/ui-primitives/tests/submenu-menu.client.spec.tsx packages/client/ui-primitives/tests/submenu-placement.client.spec.ts
```

## Third-party plugin submodules are read-only (merge-stable contract)

`plugins/*` are upstream plugins pinned as Git submodules and **never edited here**: no source edit, no local patch, no re-vendored copy, and no "fix it here first". A missing capability is fixed upstream, released, and pulled in by moving the gitlink; the workspace treats `plugins/*` as install-and-load members, so an in-place edit is overwritten by the next `git submodule update` and makes the pin unreproducible. Integrate only through public surfaces — a bundle patch row that mounts the plugin by name, its published `dsh.client` declarations, and its service API — and put fork behavior that must differ in a fork-owned package beside it. Pin a release tag where one exists and commit the gitlink with the refreshed `pnpm-lock.yaml` ([submodule workflow](plugins/README.md)). Re-verify (the first command must print nothing):

```sh
git -C plugins/dsh-better-sidebar status --porcelain --untracked-files=no
pnpm exec vitest run packages/client/ui-sdkwork-sidebar/tests/better-sidebar-contract.client.spec.ts
```

The vendored plugin mounts as the web-app `better-sidebar` row, so a shipped build offers it with no installer step; the fork's left column mirrors the same `TabDescriptor` page model through `ctx.sdkworkSidebar` ([package](packages/client/ui-sdkwork-sidebar/README.md)).

**Fork-owned exception.** A submodule whose URL points at an SDKWork-owned repository (`sdkwork-ai/*`) and whose `.gitmodules` entry says so is *not* a third-party plugin: that repository is the authority for the plugin's source, the fork edits and builds it there, and the gitlink pins the fork's own release commit. The read-only contract above covers the remaining upstream-owned submodules only; do not mix the two roles in one entry. The exception is `plugins/dsh-ui-usage-billing` → `sdkwork-ai/sdkwork-dsh-usage-billing` ([why](.agents/notes/implemented/architecture/2026-11-08-forked-usage-billing-settings-card.md), [workflow](plugins/README.md#dsh-ui-usage-billing--the-usage-and-cost-dashboard)). The expert market is no longer a submodule: it is the first-party `packages/client/ui-sdkwork-experts` package, and its roster, categories and teams are initialized from `sdkwork-specs` and owned by `sdkwork-agents` ([package](packages/client/ui-sdkwork-experts/README.md)). `plugins/sdkwork-OpenMausBot` is neither role: it is an SDKWork-owned *application* repository that mounts nothing, is excluded from the pnpm workspace, and is never packed into a release ([why](plugins/README.md#sdkwork-openmausbot--an-application-repository-not-a-plugin)).

## In-tree plugins ship generated halves (build-stable contract)

A `plugins/*` directory tracked as a plain tree (not a gitlink — the submodule case is above) is composed here, so its shipped halves are generated. Never hand-edit them:

- Vendored modules live in the plugin's `src/`; `lib/` is generated and gitignored. `scripts/build-<plugin>.mjs` copies the modules the halves need and bundles the rest; `postinstall --optional` and the `build:artifacts` gate both run it, so a fresh checkout, CI and a local packaging run produce the same bytes before tests and before packing.
- A shipped module reaching a `@sdkwork/*` workspace package must inline it at build time (the plugin's `tsdown.config.ts` sets `deps.alwaysBundle`, matching the repository bundle preset). Those siblings publish TypeScript entries, a packaged runtime installs none of them, and the Desktop package closure rejects a workspace-only runtime dependency (`apps/desktop/scripts/prepare-package-set.ts`): declare it in `devDependencies` only. `packages/bundle/web-app/tests/built-in-mcp-connector.spec.ts` pins both halves of that contract.
- The build stamp hashes the sources, the inputs and the resolved dependency closure (package bytes plus the sibling directories the link resolves through), so a version bump rebuilds instead of shipping a stale client. Never commit a hand-copied generated SDK; commit the refreshed `pnpm-lock.yaml` with the manifest edit.

Re-verify: `node scripts/build-sdkwork-mcp-connector.mjs`, `pnpm exec vitest run packages/bundle/web-app/tests/built-in-mcp-connector.spec.ts`, `pnpm run package:desktop:win:x64:unsigned --check`.

**Shared payload dependencies keep one exact version.** A second `@deepseek-ai/libreoffice-kit` pin nests a duplicate Office engine under `dsh-desktop-host/node_modules` and overruns the Windows install budget ([why](apps/desktop/scripts/windows-payload-depth.ts)); bump every exact pin with the engine release, refresh `pnpm-lock.yaml`, and prove it with `pnpm exec vitest run apps/desktop/tests/office-kit-version.spec.ts`.

## SDKWork client credential wiring (merge-stable contract)

Every SDKWork-backed client plugin shares the one `AuthTokenManager` IAM publishes as `ctx.sdkworkTokenManager`, per `sdkwork-specs/APP_SDK_INTEGRATION_SPEC.md`'s TokenManager closure rule. List `sdkworkTokenManager` in the plugin's `inject`, pass that instance to every generated client and to every service whose options require `tokenManager`, and never create a feature-private manager for authenticated app-api traffic. `ui-sdkwork-iam` is the only writer; `ui-sdkwork-access-token` owns pre-login bootstrap managers by design.

Why: generated SDK transports resolve `Access-Token` only from that manager and throw `non-open-api request requires Access-Token before request dispatch` before dispatch when it is absent. The package's emit project sets `noCheck` (the sdkwork closure cannot be named portably in declarations), and unit tests normally pass a manager the production apply site never passes, so the defect is invisible to both `tsc -b` and the unit suite and ships as a page that cannot read anything. The fork has already repeated this class in Token Plan, Collections, and the model price-group; the first two were live purchase/save failures.

Re-verify (both must pass):

```sh
node ../sdkwork-specs/tools/check-token-manager-bootstrap-fallback.mjs --root .
node --import tsx/esm scripts/verify-sdkwork-token-manager-wiring.ts
pnpm run typecheck:sdkwork-contracts
```

The first command is the `sdkwork-specs` bootstrap-fallback gate that already owns the session-manager rule. The local verifier is syntax-aware and rejects a package that uses a token manager without the shared injection or that constructs a required-token-manager service without `ctx.sdkworkTokenManager`; it runs in `pnpm typecheck` and `check:architecture`. Its exemption map names only `ui-sdkwork-iam` (publisher) and `ui-sdkwork-access-token` (pre-login bootstrap managers); every other SDKWork-backed package reads the shared manager.

Every package that consumes generated SDK source keeps a `tsconfig.tests.json` full-check project as its drift guard. `typecheck:sdkwork-contracts` currently runs IAM's, Token Plan's, and Knowledge Base's guards; when another package's guard is green, add it there. `noCheck` in the emit project is not a substitute for that check, and a missing-argument or renamed-export regression must fail the guard instead of reaching a release.

## Packaged SDKWork sibling dependencies (build-stable contract)

CI and release packaging resolve SDKWork sibling code from the commits pinned in `scripts/sdkwork-sources.manifest.json` and mirrored by `agent.workflow.json`; they do not consume a maintainer's newer local sibling checkout. Any dependency API, generated SDK, or inlined runtime contract that changes packaged behavior is therefore part of the release pin. When such a contract moves, advance both pins in the same change to a pushed commit that contains the updated source, regenerated SDK outputs, and consumer-facing package changes; refresh `pnpm-lock.yaml` when package metadata changes, and rebuild from the updated pin.

Every production package that inlines `@sdkwork/*` or another sibling SDK/runtime must have an executable dependency-contract gate that runs during the artifact build against the materialized pinned checkout or staged bundle. The gate must fail closed when the pinned revision lacks a required current operation or export, or still carries a retired operation or binding. A successful local build, a typecheck through declaration facades, or a unit test that resolved a newer sibling is not evidence that the release pin is current.

Why: a stale pin can still compile and package, then fail only in the installed artifact because local development and CI resolved different dependency commits. Do not patch generated `lib/client.js`, an installed `app.asar`, or a sibling's `node_modules` instead of updating the pin and rebuilding. The generic rules live in `sdkwork-specs/DEPENDENCY_MANAGEMENT_SPEC.md` §4, `sdkwork-specs/PACKAGING_SPEC.md` §6, and `sdkwork-specs/GITHUB_WORKFLOW_SPEC.md` §6/§10.2; the package-specific contract gates registered by `scripts/build.ts` are part of the artifact build and must remain green whenever their dependency pin moves.

Re-verify pin changes with `pnpm run verify-sdkwork-dependencies` plus the affected package's pinned-dependency contract gate.

## Windows installer install mode (merge-stable contract)

The Windows installer installs **for every user of the machine**. `apps/desktop/scripts/electron-builder-config.mjs` resolves `nsis.perMachine` from `DSH_DESKTOP_INSTALL_MODE` (`perMachine` by default; `perUser` only for lanes that must install into a private directory without elevation). The behavior itself lives in two upstream-owned NSIS files, which every upstream merge re-resolves onto upstream's text:

| file | fork divergence |
| --- | --- |
| `apps/desktop/scripts/installer.nsh` | `customInit` no longer refuses `/allusers` or an existing machine-wide registration, and no longer calls the per-user install-mode macro — undefined in a `perMachine` build, so keeping it fails makensis rather than shipping a per-user installer. `customInstallMode` keeps only its `Abort`, so the stock install-mode page never appears in the branded flow. |
| `apps/desktop/installer/path.nsh` | `InstallerPreflight` accepts the machine-wide (HKLM) registration as an owner of a directory instead of reading HKCU alone, so an existing all-users installation can be upgraded in place rather than rejected as a foreign non-empty directory. |

Why: upstream locks the installer to the current user ([native installer pages](.agents/notes/archived/architecture/2026-09-10-windows-native-installer-pages.md), "Installation is per-user") and aborts as soon as an all-users registration exists — the state the fork's own `birdcoder-v0.1.5-rc.2` installer produced. An all-users installation could then neither be upgraded in place nor replaced.

`perMachine: true` is what makes the installer elevate: electron-builder defines `INSTALL_MODE_PER_ALL_USERS`, which compiles the installer as `RequestExecutionLevel admin` — the built `.exe` carries `requireAdministrator` — and force-packs the elevate helper into `resources/elevate.exe`. It does **not** add `isAdminRightsRequired` to `latest.yml`, because electron-builder writes that flag only when `updateInfo != null && (oneClick || packElevateHelper)` and this fork satisfies neither operand (`differentialPackage: false` leaves `updateInfo` null). An in-app update still elevates through the installer's own admin manifest and electron-updater's `elevate.exe` fallback. Do not "restore" that flag by flipping `oneClick`; the assisted installer is the fork's whole installer UI.

The native installer checks stay on the per-user lane on purpose: they assert the HKCU registration, refuse `/allusers`, and install without elevation.

```sh
DSH_DESKTOP_INSTALL_MODE=perUser pnpm --dir apps/desktop run test:installer
```

On every upstream merge, re-verify before pushing (the first two must return nothing):

```sh
grep -rn '^ *!insertmacro setInstallModePerUser' apps/desktop/scripts/installer.nsh   # nothing: no per-user lock left in code
grep -rn "INSTALLER_PER_USER" apps/desktop/installer/strings.nsh   # nothing: the current-user-only copy is gone
grep -c "perMachine: installMode === 'perMachine'" apps/desktop/scripts/electron-builder-config.mjs   # 1
grep -c 'ReadRegStr $0 HKLM' apps/desktop/installer/path.nsh   # 1: the machine-wide registration counts as an owner
pnpm exec vitest run apps/desktop/tests/installer-packaging.spec.ts
```

After any Windows package, the installer itself must still be an elevating one — the shipped lane is `RequestExecutionLevel admin`, and only the `perUser` test lane compiles `asInvoker`:

```sh
grep -c -a requireAdministrator apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/BirdCoder-*-win-x64.exe   # 1
grep -c -a asInvoker apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/BirdCoder-*-win-x64.exe   # 0
```

On a machine that already carries the pre-lock all-users installation, the upgrade is recognized by the machine-wide registration, not by the per-user one (`APP_GUID` is `UUID.v5(appId, ELECTRON_BUILDER_NS_UUID)`, so it is stable across releases as long as `DSH_DESKTOP_APP_ID` stays `com.sdkwork.birdcoder`; `com.sdkwork.birdcoder` hashes to `44c2cd57-265d-5309-9712-979fe722529c`):

```sh
powershell -NoProfile -Command "(Get-ItemProperty 'HKLM:\SOFTWARE\44c2cd57-265d-5309-9712-979fe722529c').InstallLocation"   # the machine-wide InstallLocation `InstallerPreflight` now reads
```

## Windows installer brand and path row (merge-stable contract)

Three installer surfaces the fork owns live in upstream-owned NSIS files, so every upstream merge re-resolves them onto upstream's text.

**The artwork.** `installer/pages.nsh` blits a single bitmap and `prepare-windows-installer.ps1` only flattens each PNG onto an opaque background — the installer draws no brand text of its own. Upstream's `installer/assets/*.png` therefore baked the upstream whale *and* an upstream wordmark into the pixels, and no amount of NSIS code could rebrand them. All five rasters are generated from the canonical mark now (see [BirdCoder brand assets](#birdcoder-brand-assets-merge-stable-contract)), including `uninstaller-sidebar.png`: NSIS reserves that 164×314 area for the welcome pages, so it is branded even though this build never references it.

**The copy.** `installer/strings.nsh` is an install-time display surface, so it names the product — the rasters above are the only other text-bearing brand surface. The eight `installer/locales/*.json` resources spell the name as a `{product}` token, and `renderInstallerStrings()` fills it from the selected brand manifest's `desktop.productName` at generation time, so one translation set serves every brand; `readInstallerLocales()` rejects a locale that drops the token. The native `window-frame` helper draws the restart banner titles and the extraction and uninstall report headers from `DSH_INSTALLER_PRODUCT_NAME`, which packaging writes into a generated `installer-product.h` from the same manifest; the checked-in `installer-product-name.h` falls back to the shipped name when a compile carries no generated header.

**The path row.** Upstream sized the field to 360 logical pixels, which clips the *real* default per-user installation path. At 150% display scaling the full 52-character `C:\Users\<user>\AppData\Local\Programs\BirdCoder` measures 381 logical px of glyphs, so a 360 px field left about 8 px of padding and cut the tail: the shipped installer rendered `…\Programs\BirdCc`. The row now spans 504 px (48 px margins in the 600 px dialog) with a 404 px field, and every part of it derives from `installer/theme.nsh`, because a bitmap static *centres* its image instead of stretching it — a frame bitmap narrower than its control drifts off the field rather than failing loudly.

Re-verify after every upstream merge (the first grep must match, the second must return nothing, and the vitest run covers the artwork, the copy and the geometry):

```sh
grep -c "INSTALLER_PATH_FRAME_W" apps/desktop/installer/theme.nsh apps/desktop/installer/pages.nsh apps/desktop/installer/drawing.nsh   # 1 / 1 / 1
grep -rn "DeepSeek Harness" apps/desktop/installer/strings.nsh   # nothing
pnpm exec vitest run apps/desktop/tests/installer-packaging.spec.ts
```

To see the result rather than infer it, shoot the live installer: `apps/desktop/tests/windows-installer-ui.ps1` drives and captures a real window, and `pnpm --dir apps/desktop run test:installer` (which builds its own per-user test package) writes `light-welcome`, `light-path`, `dark-welcome` and `dark-path` captures under `apps/desktop/.desktop-build/installer-tests/run-*/`.

## Repository layout

```
vendor/      Vendored Cordis (vendor/README.md)
plugins/     Git-linked third-party plugins, shipped built-in (plugins/README.md)
packages/    @deepseek-ai/dsh-<pkg> workspaces at packages/<group>/<pkg>/ (authoritative group map: packages/README.md)
apps/        Shipped CLI, Web frontend, and Electron Desktop apps
python/      Python SDK/runtime (python/README.md)
native/      @deepseek-ai/node-addon-system source (native/README.md)
benchmarks/  Performance gates (benchmarks/AGENTS.md)
.agents/     Agent workflows and notes (.agents/notes/README.md)
docs/        Documentation (docs/AGENTS.md)
scripts/     Gates and generators (scripts/AGENTS.md)
website/     VitePress documentation projection (website/AGENTS.md)
```

Authoritative package-group map and release/experimental classification: [packages/README.md](packages/README.md).

## Commands

```sh
pnpm install            # install workspace deps (Node floor: package.json, docs/development.md)
pnpm run test           # unit tests (coverage gate: pnpm run test:coverage)
pnpm run test:snapshot  # keyless recorded-session replay; filter: -t <name>
pnpm run typecheck && pnpm run lint && pnpm run duplication
pnpm run build          # build:artifacts + build:check concurrently (or run separately)
pnpm run hygiene        # publint + workspace/package/dependency + NodeNext consumer checks
pnpm run test:docs      # quick doc gates (full doc + website build: pnpm run doc-sync)
pnpm run dev:web | dev:desktop  # build:artifacts then launch (start:* skips build; make web|dev-web|desktop|dev-desktop|build)
pnpm dsh --profile headless "task"  # run from source (needs DEEPSEEK_API_KEY)
```

Full script and test-tier inventories live in [`package.json`](package.json), [development.md](docs/development.md), and [testing.md](docs/testing.md). Run `pnpm run check:windows-wine` only when diagnosing a known Windows failure (needs wine; CI owns this signal).

### Host sandbox failures

If a required `gh`, `pnpm`, build, test, or generator command fails because the sandbox blocks credentials, network, IPC, watching, or nested `sandbox-exec`, retry unchanged with the narrowest host escalation. Require sandbox evidence; never bypass test failures or the product sandbox.

### Run relevant checks locally

Before pushing, follow [dsh-pre-push-checks](.agents/skills/dsh-pre-push-checks/SKILL.md); report only commands run. After `gh stack sync`, validate immediately; do not merge before checks pass.

- Match evidence to the surface: focused behavior tests, model/user-output snapshots, `doc-sync` for docs, built smokes for published paths, and real-API e2e for providers.
- Never default to the full suite or repeat a passing check for commit or push. CI owns exhaustive coverage and the platform matrix; rehearse all locally only by explicit request, for CI diagnosis, or for an irreducibly repository-wide change.
- `test:coverage`, not `test`, is the CI coverage gate ([why](docs/testing.md)).
- Develop with `build:artifacts`; before claiming completion, run `build:check` after the latest `build:artifacts`, or `build` ([layout](docs/development.md#typescript-project-layout)).
- **Web browser automation and GIF recording:** launch with `pnpm dsh web --patch apps/web/tests/pin-browse-picker.overlay.yml` to use the [in-page directory picker](apps/web/tests/pin-browse-picker.overlay.yml); omit this override only when testing native picker behavior explicitly.

## Secrets / .env

Windows packaging/signing: [required reading](apps/desktop/windows-signing/README.md).

The root `.env` materializes the default SDKWork profile (`.env.example`; gitignored `.env.*.local` overlays). Its loader rejects `DSH_*` and network-bootstrap names, which must be exported. Real-API tests and demos read `DEEPSEEK_API_KEY`, optional `DEEPSEEK_BASE_URL`, and `.env`. cordis.yml allows `!!js` (never `!js`) only under plugin `config` and entry `disabled`; other metadata stays literal, so use overlays for conditional composition ([primer](docs/cordis-primer.md#loader-configuration)). Provider keys and signing secrets are never committed; CI e2e skips without a key ([policy](docs/testing.md)). **FORK DIVERGENCE — the one tracked credential:** `.env.cloud.production` (with its standalone twin) carries this deployment's `SDKWORK_ACCESS_TOKEN`, because the Web build reads that file through Vite and bakes the value into the page the installed application loads, which is what lets an installed build dispatch IAM credential-entry requests without a machine-local provisioning step. That value is committed, is revocable, and is refreshed by editing the file, committing, and rebuilding; every other credential stays out of the repository.

## Conventions

- Packages use `@deepseek-ai/dsh-<name>`; vendor is [rescoped](docs/rescope.md) and published. Harness packages declare `@deepseek-ai/cordis` in `peerDependencies`/`devDependencies`. Workspace dependency sections use DSH `workspace:*`, vendor/native `workspace:~` ([rules](.agents/notes/implemented/process/2026-08-10-npm-release-sequences.md)).
- ESM everywhere (`"type": "module"`). Use package names across packages and `.ts` in local relative imports. Config subprocesses run built `lib/` under plain Node; source regressions use their declared launcher ([testing policy](docs/testing.md#test-subprocess-launch-modes)). The `dsh` CLI source launch runs through tsx's ESM-only hook (`node --import tsx/esm`); modules it reaches must stay ESM (no CJS-only exports) ([source-launch contract](.agents/notes/archived/architecture/2026-07-29-dsh-source-launch-tsx-esm.md)). Raw/Web `cordis.yml` bare plugins must appear in their resolver manifest's `dependencies`; `verify-cordis-config` enforces it.
- SDKWork source lives only in sibling `../sdkwork-*` Git checkouts; online builds fetch the full-SHA [pin manifest](scripts/sdkwork-sources.manifest.json). Never use `birdcoder-pinned-parent` or dirty siblings for release lockfiles ([policy](.agents/notes/implemented/process/2026-08-17-pinned-sdkwork-sibling-lockfiles.md)).
- **Registrations are effects**: every contribution goes through `ctx.effect()` / `ctx.on()`; a registry's `register()` returns the disposer, directly or through its documented registration handle.
- **Typed events use declaration merging** and merge-extensible maps. Event JSDoc needs `@mode` and payload `@param`. Public service methods document parameters and non-void returns. `SessionEventMap` members are required-on-read unless the envelope carries `ignorable: true`. Bump `SESSION_FORMAT_VERSION` only when existing discriminators cannot prevent unsafe interpretation; same-version changes require safe reader behavior ([review](.agents/notes/implemented/process/2026-10-08-session-reader-compatibility-review.md)).
- **Switch on discriminant tags.** Closed unions end in `assertNever`; merge-extensible unions fall through a documented default.
- **Waterfall listeners MUST call `next()`** to delegate ([cordis-primer.md](docs/cordis-primer.md#cordis-waterfall-semantics)).
- **Model-visible ⟺ logged**: anything that reaches a model request must be reconstructable from the session log; a new model-visible input requires a session event.
- **Session projections:** follow [dsh-session-projection](.agents/skills/dsh-session-projection/SKILL.md) when creating, extending, or reviewing one, or migrating a fold helper to one.
- **Plugins, not loop changes**: new behavior goes on documented extension points; changing `agent-loop` requires updating docs/architecture.md.
- **Design complete capability seams**; split roles only when they evolve independently ([glossary](docs/glossary.md#capability-seam)).
- **Prefer maintained dependencies over hand-rolling** when they genuinely delete owned code and tests ([policy](.agents/notes/implemented/process/2026-07-26-dependencies-over-hand-rolling.md)).
- **Explicit > implicit at package boundaries**: defaulting is an explicit `resolve(request): Spec` step in the owning implementation, never a hidden `?? default` inside `run()` (the `dsh-shell` request/spec split is the template).
- **No hardcoded tunables in plugins**: deployment-varying choices are validated `Config` fields changeable from cordis.yml; a `DEFAULT_*` constant or test hook is not configurability. Protocol constants, external specs, and security invariants stay fixed.
- **Misconfiguration fails loud** at load when self-contained, otherwise at the earliest resolvable point; never silently skip a missing referent. A value that a released version accepted is classified by its effect first ([G.9](docs/core-guidelines/general.md#g9)).
- **Opaque cross-boundary ids are branded** (`Branded<B>` from `dsh-brand`), never bare `string`.
- **Trust TypeScript at typed same-process boundaries.** Do not add runtime validation, fallback behavior, or hostile-input tests solely for values the static interface requires; validate at parser/config, queued, model/tool JSON, durable/file, worker, process, and wire boundaries.
- **No new assertions to `unknown`** (`as unknown` or `<unknown>`). Preserve or reduce the exact legacy baseline; use typed values or validation for replacements ([checker](scripts/verify-no-unknown-casts.ts)).
- **Source plane vs artifact plane, never mixed.** Static gates and tests resolve workspace imports through tsconfig `paths` to `src` and pass on a clean tree; gates consuming built `lib/` declare that dependency ([layout](docs/development.md#typescript-project-layout)).
- **Keep compiler faces explicit.** A package with both Host and Client programs exposes face-specific leaf configs and a solution-only root; repo-wide programs seed a face config, never the root solution ([layout](docs/development.md#typescript-project-layout)).
- **Error handling:** use typed, structured failures and localized, actionable reports. Coded errors and expected tool failures use `HarnessError`. Define handling ownership, containment, and failure guarantees; stop dependent work and visibly report untrusted state or unknown outcomes. Follow [dsh-error-handling](.agents/skills/dsh-error-handling/SKILL.md).
- **An empty `catch` names the error** and why; keep its `try` to one statement ([checker](scripts/verify-empty-catch.ts)).
- **Keep comments local.** Do not restate code, expand unrelated comments, or explain distant behavior without local need ([rationale](.agents/skills/dsh-prose-standard/SKILL.md)).
- **Ban `prove` + `nance`** ([checker](scripts/verify-concrete-terms.ts)).
- **Prefer symmetry for parallel values**; unexplained asymmetry usually signals a missed extraction.
- **Tests describe behavior, not correctness.** Change obsolete behavior with its tests; explain why in the PR.
- **Create Agent Notes only for durable decision rationale;** mechanical/local edits are exempt, including local UI changes ([scope](.agents/notes/README.md#when-to-write-one)). Archived notes are frozen: never edit or treat them as current authority ([archive policy](.agents/notes/README.md#archiving-and-deletion)).
- **Official plugin artwork:** use [dsh-official-plugin-artwork](.agents/skills/dsh-official-plugin-artwork/SKILL.md) for official and official experimental plugin icons; obtain designer approval before landing new glyphs.
- **Client UI copy is locale-owned.** Route product text through typed dictionaries and `t` or localized primitive props; `verify-client-ui-i18n` rejects hardcoded copy ([rules](packages/client/AGENTS.md#styling-and-localization)). English copy, including plugin titles, uses sentence case ([rule](.agents/skills/dsh-prose-standard/SKILL.md#required-coverage-by-prose-location)).
- **UI changes:** use [dsh-client-ui-ux](.agents/skills/dsh-client-ui-ux/SKILL.md) as the design and review entry point; load its references only as needed.
- **PR previews show the change:** when a PR changes Session content rendering, such as a message kind or a very long table, that the preview showcase lacks, add that content to [its generator](packages/experimental/webworker-runtime/tests/vfs-example-fixture.ts) and current fixture files.
- **Testing policy** — [docs/testing.md](docs/testing.md). Every non-trivial model- or product-user-visible change updates a keyless recorded-session snapshot; [snapshot ownership](snapshots/AGENTS.md) reserves the top-level tree for session-driven cases and keeps other expected output owner-local. Fixtures replay on macOS/Linux; fix fixtures, not normalizers.
- **Design each tool's UI presentation up front.** Host presenters stay pure; Web cards derive from raw events and persisted result metadata ([cookbook](docs/cookbook/adding-a-tool.md)).
- **Plan unit, e2e, and snapshot coverage** for capability seams, lifecycle paths, and transcript output; include missing snapshot-harness support in the same change.
- **Both SDKs project the loop.** Agent-loop, session-lifecycle, and `SessionEventMap` changes update the TypeScript and Python SDK expected outputs in the same PR; `pnpm run test` covers neither ([surfaces](docs/testing.md#when-a-snapshot-test-is-required)).
- **Choose PR history deliberately.** Split independent changes and fix the introducing PR before propagation. Rebase branches with `rerere.enabled`; merge-forward only on the PR author's explicit request, keeping in-progress checkpoints. Rewrites use `--force-with-lease`, abort on remote movement, never raw `--force`.
- **Labels:** one PR `kind/*`, all material `area/*`, and native Issue Type ([taxonomy](.agents/notes/implemented/process/2026-08-08-unified-github-label-taxonomy.md)).
- **PR descriptions:** write and update each with [dsh-pr-description](.agents/skills/dsh-pr-description/SKILL.md).
- **Public content:** apply [dsh-public-content-check](.agents/skills/dsh-public-content-check/SKILL.md) before committing.
- TODO markers: `FIXME`/`TODO`/`XXX` by urgency ([semantics](docs/development.md)).
- Files end with exactly one trailing newline; pre-commit and CI gate it with `git diff --check`.

## Type safety and documentation

Everything compiles under `strict: true` with `noImplicitAny`; every remaining `any` explains why narrowing is infeasible. Every module and export has concise JSDoc for its non-obvious contract; function-like exports include `@param`/`@returns`, as enforced by `verify-export-jsdoc`. Heritage-declared members, plugin-protocol slots, and constructors keep their docs at the declaring Service Definition, protocol, or class.

Comments and docs state complete contracts and context, not reasoning transcripts. Use direct, concrete terms. Do not use metaphors. Before writing `contract`, `boundary`, or `shape`, ask whether a more exact term names the subject: write `response fields`, `JSON validation`, or `ESM exports` instead of `response shape`, `validation boundary`, or `module shape`. Keep `contract` for preconditions, postconditions, invariants, compatibility promises, and other obligations that callers, callees, implementers, providers, producers, or consumers rely on. Keep a literal process, wire, security, transaction, or lifecycle boundary. Do not narrate control flow or tests, preserve review history, or restate code. Keep behavior, failure, timing, ownership, and safe-use facts; link the rationale. Use [dsh-prose-standard](.agents/skills/dsh-prose-standard/SKILL.md) for decisions. Wire mechanically checkable invariants into an executed top-level gate and prove each changed acceptance path rejects an invalid case. Use narrow, justified exceptions instead of disabling a rule globally.

Docs accompany every code change: update affected README and JSDoc contracts together. Routine bilingual work follows [docs/AGENTS.md](docs/AGENTS.md); only explicit user invocation may run `dsh-translate-docs`. Current-state prose, one physical line per paragraph, one home per fact, and word budgets live there.

## Editing these instructions

`CLAUDE.md` symlinks `AGENTS.md` at root and `packages/`; edit the real file. Keep each rule self-contained while linking high-level docs. Condense when clarity survives; raise a `verify-doc-budgets` ceiling when the required content needs more space.

## Vendoring policy

`vendor/` packages are pinned source copies (manifest with upstream SHAs in [vendor/README.md](vendor/README.md)). Update via the sync procedure there; re-apply or retire the logged local modifications; rerun `pnpm run test && pnpm run build`.

## SDKWORK Soul

Read `../sdkwork-specs/SOUL.md` before executing tasks in this root. Follow specs before memory, dictionary before context, stop on ambiguity, and evidence before completion.

## SDKWORK Standards

This root follows `../sdkwork-specs/README.md`, `../sdkwork-specs/SOUL.md`, and `../sdkwork-specs/AGENTS_SPEC.md`. Resolve only the task-specific standards selected by the README task matrix or this file; do not copy global standard bodies locally.

Canonical SDKWork specs paths:

- `../sdkwork-specs/README.md`
- `../sdkwork-specs/SOUL.md`
- `../sdkwork-specs/AGENTS_SPEC.md`
- `../sdkwork-specs/PNPM_SCRIPT_SPEC.md`
- `../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`
- `../sdkwork-specs/CODE_STYLE_SPEC.md`
- `../sdkwork-specs/NAMING_SPEC.md`

If these relative paths do not resolve, stop and report the broken workspace layout.

## Application Identity

Read `agent.app.config.json` only when changing application behavior, runtime config, SDK wiring, release metadata, package identity, or app-owned capabilities. Read `etc/` for deployable-root source configuration governed by `../sdkwork-specs/SOURCE_CONFIG_SPEC.md`.

## Local Dictionary Structure

- `AGENTS.md`: agent entrypoint and relative SDKWork spec index.
- `CLAUDE.md`, `GEMINI.md`, `CODEX.md`: compatibility shims pointing to `AGENTS.md`; they must not duplicate rules.
- `agent.app.config.json`: application identity and release metadata.
- `.sdkwork/`, `skills/`: local agent skills, plugins, and workspace metadata; load only for the owning module.
- `specs/`: module-local and repository/application contracts.
- `etc/`: source-controlled deployable-root configuration governed by `../sdkwork-specs/SOURCE_CONFIG_SPEC.md` when present.
- `docs/`: Canon documentation.
- `sdks/`, `packages/`, `src/`, `scripts/`, language manifests: authored packages, generated SDK output, and thin bootstrap; generated SDK output is generator-owned.

## Spec Resolution Order

Use dynamic progressive loading: read the nearest `AGENTS.md`, load `agent.app.config.json` and local `specs/` only when the task reaches those contracts, then read only the task-selected sections from `../sdkwork-specs/README.md`. Language-specific specs are on-demand and load only for the touched language/framework.

## Required Specs By Task Type

- Agent/workflow changes: `../sdkwork-specs/SOUL.md`, `../sdkwork-specs/AGENTS_SPEC.md`, `../sdkwork-specs/SDKWORK_WORKSPACE_SPEC.md`, `../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`, `../sdkwork-specs/TEST_SPEC.md`.
- Package script changes: `../sdkwork-specs/PNPM_SCRIPT_SPEC.md`, `../sdkwork-specs/CONFIG_SPEC.md`, `../sdkwork-specs/TEST_SPEC.md`. Packaging workflow changes: `../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`.
- Any code change: `../sdkwork-specs/CODE_STYLE_SPEC.md`, `../sdkwork-specs/NAMING_SPEC.md`, plus only the touched language/framework spec (`../sdkwork-specs/RUST_CODE_SPEC.md`, `../sdkwork-specs/JAVA_CODE_SPEC.md`, `../sdkwork-specs/TYPESCRIPT_CODE_SPEC.md`, `../sdkwork-specs/DART_CODE_SPEC.md`, `../sdkwork-specs/FRONTEND_CODE_SPEC.md`); language-specific specs are on-demand.
- Frontend/UI code: `../sdkwork-specs/FRONTEND_CODE_SPEC.md`, `../sdkwork-specs/FRONTEND_SPEC.md`, `../sdkwork-specs/UI_ARCHITECTURE_SPEC.md`, matching architecture-specific UI spec.
- Page-load performance, code splitting, bundle budgets, assets, SSR/edge, delivery security: `../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/PERFORMANCE_SPEC.md` §4, `../sdkwork-specs/SECURITY_SPEC.md` §4.
- List/search query, read models, row assembly, pagination: `../sdkwork-specs/LIST_QUERY_SPEC.md`, `../sdkwork-specs/PAGINATION_SPEC.md`; verify with `../sdkwork-specs/tools/check-pagination.mjs` and `../sdkwork-specs/tools/sync-agent-list-query-standard.mjs`. N+1 row fan-out is forbidden.
- Source configuration (`etc/`): `../sdkwork-specs/SOURCE_CONFIG_SPEC.md`, `../sdkwork-specs/CONFIG_SPEC.md`, `../sdkwork-specs/ENVIRONMENT_SPEC.md`.
- Runtime/deployment/release: `../sdkwork-specs/CONFIG_SPEC.md`, `../sdkwork-specs/ENVIRONMENT_SPEC.md`, `../sdkwork-specs/DEPLOYMENT_SPEC.md`, `../sdkwork-specs/RELEASE_SPEC.md`, `../sdkwork-specs/SUPPLY_CHAIN_SECURITY_SPEC.md`, `../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`.
- Security/auth: `../sdkwork-specs/IAM_SPEC.md`, `../sdkwork-specs/IAM_LOGIN_INTEGRATION_SPEC.md`, `../sdkwork-specs/SECURITY_SPEC.md`, `../sdkwork-specs/PRIVACY_SPEC.md`.
- User-facing copy/i18n: `../sdkwork-specs/I18N_SPEC.md`, `../sdkwork-specs/FRONTEND_SPEC.md`, `../sdkwork-specs/TEST_SPEC.md`.

## Code Style Rules

Read `../sdkwork-specs/CODE_STYLE_SPEC.md` and `../sdkwork-specs/NAMING_SPEC.md` before code changes. Language-specific code specs are on-demand: load `../sdkwork-specs/RUST_CODE_SPEC.md`, `../sdkwork-specs/JAVA_CODE_SPEC.md`, `../sdkwork-specs/TYPESCRIPT_CODE_SPEC.md`, `../sdkwork-specs/DART_CODE_SPEC.md`, or `../sdkwork-specs/FRONTEND_CODE_SPEC.md` only for touched files.

## Build, Test, and Verification

Run commands from the owning root unless a command explicitly targets the repository root; use package manifest scripts per `../sdkwork-specs/PNPM_SCRIPT_SPEC.md`. Record exact commands and outputs before reporting completion. Deletion and defect-recovery rules arrive as tool-owned managed blocks; do not restate them. Source config in `etc/` follows `../sdkwork-specs/SOURCE_CONFIG_SPEC.md` when present.

## Agent Execution Rules

Use dynamic progressive loading for the current task; treat indexes as discovery, not a startup bundle. Keep `../sdkwork-specs/SOUL.md` and task-selected standards authoritative; expand context only when evidence exposes a new contract boundary. Language-specific specs are on-demand. Record evidence before reporting completion and keep changes scoped to the owning package, surface, or app root.

## Human Review Rules

Request human review before breaking SDKWork standards, changing public naming, altering security/auth behavior, changing generated SDK ownership, changing database migrations, or changing production release/deployment governance. Surface unresolved spec paths, identity conflicts, or API authority ambiguity instead of guessing.

<!-- SDKWORK-NAMING-STANDARD: v1 -->
## Rust Naming And Dependency Declaration

Authority: `../sdkwork-specs/NAMING_SPEC.md` section 3.1 and section 3.2.

Two identifier planes exist in every Rust crate and they MUST NOT be mixed: the package plane (Cargo, filesystem, lock file) uses kebab-case, and the crate plane (lib target, modules, source imports) uses snake_case.

- `[package].name`, the crate directory, `[features]` keys, and `[[bin]].name` use kebab-case.
- `[lib].name`, module files, module directories, and Rust imports use snake_case.
- A crate whose `[package].name` contains a hyphen SHOULD declare `[lib].name` explicitly (default: package name with every `-` replaced by `_`). A shorter lib name is allowed only when declared explicitly and used consistently by every consumer.
- Cargo dependency keys, `[workspace.dependencies]` keys, and `Cargo.lock` entries use the dependency package name. Use `package = "..."` when an alias is required.
- Every external crate referenced by `src/` MUST be declared in that crate's `[dependencies]`. Test-only crates belong in `[dev-dependencies]`; `build.rs` crates belong in `[build-dependencies]`.
- Never delete a dependency line, and never demote one from `[dependencies]` to `[dev-dependencies]`, while `src/` still imports it. Verify manifest cleanups with the command below before committing them.
- Regenerate and commit `Cargo.lock` in the same change as any dependency table edit.

Verification:

```bash
node ../sdkwork-specs/tools/check-rust-crate-naming-standard.mjs --root .
```
<!-- /SDKWORK-NAMING-STANDARD: v1 -->

<!-- SDKWORK-RUST-CODE-STANDARD: v1 -->
## Rust Code Standard

Authority: `../sdkwork-specs/RUST_CODE_SPEC.md` (v2, industry-best baseline); package/crate
naming and dependency declaration are normative in `../sdkwork-specs/NAMING_SPEC.md` section 3.1
and 3.2.

- Crates are responsibility-shaped: service, repository-sqlx, routes, service-host, native-host,
  worker, assembly, gateway. No generic `core`/`common`/`backend`/`runtime` suffixes.
- Errors are typed enums (`thiserror`) implementing `std::error::Error` with a `source` chain.
  `anyhow` only at binary/CLI/test boundaries, never in lib `[dependencies]`.
- No `unsafe` without a `// SAFETY:` comment; crates default to `unsafe_code = "forbid"`.
  No `unwrap`/`expect`/`panic!`/`todo!`/`dbg!` in library code reachable from public API.
- No lock guard held across `.await`; every external await has a timeout; spawned tasks are
  awaited/detached with a documented owner; retries are bounded, jittered, and idempotent.
- Public API is minimal, documented, `#[must_use]` where applicable, and semver-clean. Leaking
  framework types (`sqlx::Row`, axum extractors) through public signatures is forbidden.
- Workspace root declares `[workspace.package]` (edition, rust-version) and `[workspace.lints]`
  (RUST_CODE_SPEC.md section 13 baseline); every member inherits both with
  `edition.workspace = true` and `[lints] workspace = true`.

### Internal HTTP Calls To SDKWork Surfaces

- When a Rust HTTP client (generated open-api SDK or raw `reqwest`) must call an SDKWork surface, resolve through `sdkwork_utils_rust::service_base_url` registry-first in **both** `standalone` and `cloud`; never derive a static loopback from bind/listener state. A declared in-process port stays the first choice when the composition root provides one.
- A `standalone` profile MUST NOT short-circuit an HTTP-only generated SDK to `EmbeddedInProcess`: the gateway registers every surface and SDK alias before dependency assemblies build clients, and a healthy registry target (this instance or another replica) is selected.
- Multi-replica deployments advertise a reachable endpoint per replica (host published port, never host LAN IP with the container listener port), report success/failure, and use a spreading strategy (`round_robin` default for gateway bundles, `weighted_random` when weights matter) in the best priority tier. See `APP_SDK_INTEGRATION_SPEC.md` §5.2.3 and §5.4, `DISCOVERY_SPEC.md` §12.1.
- Verify `node ../sdkwork-specs/tools/check-http-registry-resolution.mjs --workspace ..` and `check-embedded-self-loop.mjs --workspace ..`.

Verification:

```bash
node ../sdkwork-specs/tools/check-rust-crate-naming-standard.mjs --root .
node ../sdkwork-specs/tools/check-rust-manifest-standard.mjs --root .
# when service/repository/route/gateway dependencies change:
node ../sdkwork-specs/tools/check-rust-backend-composition.mjs --root .
```
<!-- /SDKWORK-RUST-CODE-STANDARD: v1 -->

<!-- SDKWORK-TYPESCRIPT-CODE-STANDARD: v1 -->
## TypeScript Code Standard

Authority: `../sdkwork-specs/TYPESCRIPT_CODE_SPEC.md` (v2, industry-best baseline).

- `tsconfig` runs `strict: true` and the strict family; public APIs are typed and `any`-free. `import type` is required for type-only imports (`verbatimModuleSyntax`).
- Errors are typed at package/service boundaries; no empty catches, no swallowed promise rejections, no bare `throw new Error('...')` for business failures.
- Async: every promise is settled; external awaits have timeouts; `AbortSignal` accepted for cancellable work; bounded concurrency; no unbounded `Promise.all`.
- Public API is minimal, JSDoc-documented, `@deprecated` where applicable, and semver-clean.
- Discriminated unions model closed variant sets; no `as`/`@ts-ignore` bypasses without a guard.
- Node/build runners verify build-critical sources and self-heal from git (CODE_STYLE_SPEC §7); `pnpm clean` never deletes git-tracked build-critical files.

Verification:

```bash
pnpm typecheck && pnpm test && pnpm lint
node ../sdkwork-specs/tools/check-application-layering.mjs --root .
```
<!-- /SDKWORK-TYPESCRIPT-CODE-STANDARD: v1 -->

<!-- SDKWORK-FRONTEND-CODE-STANDARD: v1 -->
## Frontend Code Standard

Authority: `../sdkwork-specs/FRONTEND_CODE_SPEC.md` (v2); language rules follow `../sdkwork-specs/TYPESCRIPT_CODE_SPEC.md` (React/TS) or `../sdkwork-specs/DART_CODE_SPEC.md` (Flutter).

- UI -> service -> injected SDK flow is preserved; components never construct SDK clients or assemble raw HTTP/auth headers.
- React: hooks rules clean (`react-hooks`), `useEffect` with full deps and cleanup, stable list keys, error boundaries at route/page level, derived state during render (not in effects).
- State: server state behind services/query layer; client state local or minimal typed store; no duplication of server state in client stores.
- Accessibility: accessible names, keyboard behavior, visible focus, color is never the only signal; error states announced.
- i18n for all user-facing copy in reusable/user-facing packages (I18N_SPEC §6.1).
- PC/H5 `outDir` uses `dist/{standalone,cloud}/{dev,test,staging,prod}`.

Verification:

```bash
pnpm typecheck && pnpm test && pnpm lint
node ../sdkwork-specs/tools/check-application-layering.mjs --root .
node ../sdkwork-specs/tools/check-browser-dist-layout.mjs --root .   # PC/H5 apps
```
<!-- /SDKWORK-FRONTEND-CODE-STANDARD: v1 -->

<!-- SDKWORK-PNPM-WORKSPACE-STANDARD: v1 -->
## pnpm Workspace Dependency And Package Import

Authority: `../sdkwork-specs/PNPM_WORKSPACE_DEPENDENCY_SPEC.md` (companion to `../sdkwork-specs/DEPENDENCY_MANAGEMENT_SPEC.md`).

Sibling SDKWork repositories are consumed through a dual-track model that MUST stay consistent:

- **Local development** (`pnpm dev`, `pnpm build`): pnpm workspace protocol. Each sibling package is declared ONCE in this repository root `pnpm-workspace.yaml` `packages:` as a `../sdkwork-*` relative path, and consumed with `workspace:*` in `package.json`. Never use `file:`/`link:`/git-URL specifiers for SDKWork sibling packages in any environment.
- **CI / release packaging**: git-repository dependency checkout. Every sibling referenced by the local workspace MUST have a matching `dependencies[]` entry in `agent.workflow.json` so CI clones the sibling into the same `../sdkwork-*` relative layout (`GITHUB_WORKFLOW_SPEC.md`). `package.json` is never rewritten for CI.

Import rules for sibling SDKWork packages:

- Import by package name only: `import { X } from "@sdkwork/package-name"`. The specifier MUST equal the target package's `package.json` `name` exactly - no shortening, renaming, or alias.
- Forbidden: relative imports that cross a package boundary into another SDKWork repository or another workspace package's `src/` (for example `import ... from "../../sdkwork-appbase/.../src/..."`).
- Consume only the public `exports` surface of a package; never deep-import sibling `src/` internals.
- Every non-relative import in a workspace member MUST resolve to that member's own `dependencies`/`devDependencies`/`peerDependencies` (import closure).
- Vite aliases MUST NOT rename or redirect `@sdkwork/*` packages, MUST NOT be added to make a resolution error pass, and are allowed only for documented bootstrap/SDK-generation entrypoints.
- Fix a resolution failure by correcting the workspace declaration or the package `exports`, not by adding an alias.

Verification:

```bash
node ../sdkwork-specs/tools/verify-repo.mjs --root .
node ../sdkwork-specs/tools/check-workspace-member-protocol.mjs --root .
node ../sdkwork-specs/tools/check-dependency-list-completeness.mjs --root .
```
<!-- /SDKWORK-PNPM-WORKSPACE-STANDARD: v1 -->

<!-- SDKWORK-SDK-GENERATION-STANDARD: v1 -->
## Generated SDK Output Is Generator-Owned

Authority: `../sdkwork-specs/SDK_SPEC.md` and `../sdkwork-specs/SDK_WORKSPACE_GENERATION_SPEC.md`.

Everything generated under `sdks/` — `generated/server-openapi/` trees, generated language workspaces, `dist/` build output, generated `sdkwork-sdk.json`, generated `.sdkwork/sdkwork-generator-*` reports, and standardizer-synced OpenAPI snapshots — is produced by the canonical SDK generator `../sdkwork-sdk-generator/bin/sdkgen.js` (`@sdkwork/sdk-generator`).

- Do not hand-edit generated SDK files, including type definitions, dist bundles, and generated package metadata. Manual edits are overwritten by the next generation run and break reproducibility and contract audits.
- When generated or compiled SDK output does not meet a contract or standard, fix the upstream source — authored API contract, route manifest, OpenAPI authority, derived `*.sdkgen.*` input, generator profile, or `custom/` runtime build scripts — then regenerate through the standard generation command. Do not patch generated output in place.
- Remove stale generated files by re-running the family generation command, which owns cleanup of disappeared routes and models; do not hand-prune generated trees.
- The only approved handwritten surfaces are `custom/` roots inside generated workspaces and authored `composed/` facades outside `generated/server-openapi`.

Verification:

```bash
node ../sdkwork-specs/tools/sync-agent-sdk-generation-standard.mjs --root . --check
```
<!-- /SDKWORK-SDK-GENERATION-STANDARD: v1 -->


## Deployment Standard (bin/)

Per `../sdkwork-specs/MODULE_BIN_SPEC.md`, this module ships the standardized nine-entrypoint `bin/` family; all build/package/deploy/installer work `MUST` go through them. See `bin/README.md` for the usage card and `bin/lib/module.sh` for the delegation wiring (hooks not yet wired to a canonical repository command fail fast with guidance).

- App types declared: see `SDKWORK_APP_TYPES` in `bin/lib/module.sh`; environments: `development`, `test`, `staging`, `demo`, `production`.
- Image reference: `registry.sdkwork.com/apps/<docker-name>:<version>` (`DOCKER_SPEC.md` §2.1; no `latest`, no env-suffixed tags).
- Authoritative specs: `MODULE_BIN_SPEC.md`, `DOCKER_SPEC.md`, `DEPLOYMENT_SPEC.md`, `OPERATIONS_SPEC.md`.
<!-- /SDKWORK-DEPLOYMENT-STANDARD: scaffolded -->

<!-- SDKWORK-DESTRUCTIVE-OPERATION-STANDARD: v1 -->
## Destructive Operation Safety

Authority: `../sdkwork-specs/DESTRUCTIVE_OPERATION_SPEC.md`.

Deletion must be explicit, enumerated, and reviewable. Deleting by pattern instead of by named
path is forbidden. Wildcards are for read-only commands only.

- `git rm -r`, `git rm` over a directory or pattern, and `git clean -f`/`-fd`/`-fdx` are
  FORBIDDEN. A recursive `git rm` stages many deletions in one index transaction; if the process
  is interrupted (SIGTERM, timeout, sandbox kill, crash) entries are already gone from disk while
  the index is only half-written, which is silent non-atomic mass data loss.
- Delete tracked files with `rm <exact/path>` on each named path, let `git status --short`
  record the `D` entries, then stage only the enumerated paths. Commit the deletion separately
  from functional changes.
- Shell and script deletion by wildcard is FORBIDDEN: `rm -rf`/`rm -r`/`rm -f` with
  `*`/`**`/`?`/`[...]`/brace expansion, `find ... -delete`, `find ... -exec rm`,
  `find ... | xargs rm`, `for f in *; do rm ...`, `del /S /Q`, `rd /S /Q`,
  `Remove-Item -Recurse -Force` on a glob, `shutil.rmtree`, `fs.rm(dir, { recursive: true })`,
  and `rimraf` over a glob.
- A deletion MUST NOT be combined in one shell invocation with a build, install, network, or
  publish step, and MUST NOT derive its targets from an unvalidated argument, environment
  variable, or configuration value.
- Permitted narrow deletion: `rm <exact/path>`; a short literal path list owned by the tool that
  declares it; the module's own generated artifacts through its owning tool
  (`pnpm clean`, `cargo clean`) per `CODE_STYLE_SPEC.md` §7; and
  `git restore --worktree --source=HEAD -- <exact paths>`.
- Required sequence before any deletion: enumerate exact paths; confirm every path resolves inside
  the active repository or module root; classify tracked/generated/cached/unknown; prefer `rm`
  plus tracked `git status`; delete in batches of 20 or fewer with a status check between
  batches; report the removed paths and the authorizing decision.
- Request explicit human confirmation before deleting any git-tracked path, any directory tree,
  any path resolving outside the active repository root, or more than 20 paths.
- Recovery after an accidental mass deletion: clear a stale `.git/index.lock`, write the path
  list to a file INSIDE the repository (never `/tmp` on Windows, where the Git Bash path space
  and the native tool path space disagree), and run a single
  `git restore --worktree --pathspec-from-file=<repo-relative-list>`. Never loop one
  version-control call per path; the same termination cause interrupts the loop part-way.

Verification (from the repository root):

```bash
node ../sdkwork-specs/tools/sync-agent-destructive-operation-standard.mjs --root . --check
```
<!-- /SDKWORK-DESTRUCTIVE-OPERATION-STANDARD: v1 -->

<!-- SDKWORK-ROLLBACK-RESTRICTION-STANDARD: v1 -->
## Rollback Restriction And Fix-Forward Discipline

Authority: `../sdkwork-specs/ROLLBACK_RESTRICTION_SPEC.md`.

Errors are fixed forward. Version-control history is never rewound to make an error disappear.

- A rollback is any operation that moves a ref, resets the index or the working tree to an earlier
  state, discards uncommitted or committed work, or rewrites published history. It is FORBIDDEN as
  the remedy for a defect — a build failure, a type error, a lint failure, a failing test, a merge
  conflict, a runtime regression, a bad refactor, or an unclear diff. Repair forward instead, by
  adding, editing, or restoring content through a new commit.
- FORBIDDEN by an agent or a human-issued command: `git reset --hard` in any form;
  `git reset --merge`/`--keep`; `git reset <ref>` that discards staged or working-tree content;
  `git checkout -f`, `git switch -f`, `git restore --source=<ref> --worktree .`;
  `git revert` as a reflex error remedy; `git stash drop`/`clear` and `git stash pop` over a
  conflict; `git branch -D` on a branch with unmerged work; `git update-ref -d` and direct
  `.git/refs/` edits; `git reflog expire`, `git gc --prune=now`, `git prune`;
  `git commit --amend` over a pushed commit; `git rebase`, `git rebase -i`, `git rebase --onto`;
  `git filter-branch`; `git push --force`, `git push --force-with-lease`, and
  `git push --delete`.
- A rollback is never inferred from context or tone. "Fix it", "it's broken", "this is a mess",
  "start over", "just revert it", and "退回" are not rollback instructions. If the intent is
  ambiguous, STOP and ask — including whether the instruction means to discard work or to restore
  lost work, because that distinction decides the permissible operation.
- Discarding work requires a separate, explicit, human-issued instruction that names the operation,
  the target ref, the discarded span, and the reason, and that acknowledges the loss. The
  authorization must be quoted in the commit message. A standing authorization is not accepted.
- Recovery is ADDITIVE: `git restore --worktree --source=<ref> -- <exact paths>`, or
  `git checkout <good-ref> --pathspec-from-file=<repo-relative-list>` with the list written inside
  the repository. The pathspec must be an explicit enumerated list — never a directory, glob, brace
  expansion, or the repository root — and a restore is never combined with a build, install,
  publish, or commit step in the same shell invocation.
- Before a bulk restore: commit any local modification as a checkpoint; create a backup branch AND a
  tag AND a patch file and verify they point at the pre-restore state; produce a written
  three-snapshot blob comparison (damaged revision vs its parent vs the candidate older snapshot)
  that separates REPLACED files from files the damaged revision legitimately AUTHORED; restore the
  relative complement, not the whole tree; and keep the files the damaged revision added.
- Never treat a local tracking ref as evidence about a remote. Confirm with
  `git ls-remote <remote> <branch>` and record the returned object id.
- After a restore, verify by content hash rather than by reading files, re-run the gates that cover
  the restored surface, and classify each remaining failure as caused-by-the-restore or
  pre-existing. A pre-existing claim must be proven by showing the same failure at the prior
  revision with `git show <ref>:<path>`, not reasoned about. Fix forward. Never un-restore.
- Never bypass a hook, signature, or gate with `--force`, `--no-verify`, or `--no-gpg-sign` to
  land a repair.

Verification (from the repository root):

```bash
node ../sdkwork-specs/tools/sync-agent-rollback-restriction-standard.mjs --root . --check
```
<!-- /SDKWORK-ROLLBACK-RESTRICTION-STANDARD: v1 -->

<!-- SDKWORK-MAIN-BRANCH-STANDARD: v1 -->
## Main-Branch Development

Authority: `../sdkwork-specs/REPOSITORY_BASELINE_SPEC.md` section 1.

Development happens on `main`. Everything authored in this repository is committed onto `main`.

- A working tree that receives authored content MUST have `main` checked out as its current branch
  for the whole time that work is in progress. Commit onto `main` directly; do not commit onto a
  branch a later merge is expected to bring in.
- A detached HEAD MUST NOT be used as a development venue. A commit created while HEAD is detached
  from every branch is reachable only through the reflog — absent from every branch history, from a
  fresh `git clone` of this repository, and from every other working tree — so the work it carries
  is one `git gc` away from being unrecoverable. Do not check out a bare commit, a tag, or an older
  ref in order to "get a clean starting point" and commit there.
- A side branch MUST NOT be used as a development venue either. There is no long-lived feature,
  release, maintenance, or personal branch, and this repository MUST NOT accumulate local commits
  that `main` cannot reach: making them findable would then depend on a merge that may never happen.
- A checkout off `main` is legitimate only while it stays read-only — a dependency or SDK pinned to
  an explicit commit, a release artifact checkout, or a bisect. No authored change is committed there.
- A working tree found detached, or on a branch other than `main`, with work in it is a STOP, not a
  cleanup. Do not move refs, do not rewrite history, and do not discard the commits. Report the
  branch, the commits, and the state, and let a human decide: moving commits onto `main` and
  discarding work are both governed by `../sdkwork-specs/DESTRUCTIVE_OPERATION_SPEC.md` and
  `../sdkwork-specs/ROLLBACK_RESTRICTION_SPEC.md`.

Verification (from the repository root):

```bash
node ../sdkwork-specs/tools/audit-repository-baseline.mjs --root . --only branch-main
node ../sdkwork-specs/tools/sync-agent-main-branch-standard.mjs --root . --check
```

The first fails when the current branch is anything other than `main`, and reports a detached HEAD
as `detached`. The second fails when this block is out of date.
<!-- /SDKWORK-MAIN-BRANCH-STANDARD: v1 -->

The Desktop Host is spawned with Electron's own executable in RunAsNode mode (`apps/desktop/src/host-process.ts` passes `process.execPath`), so a Linux Host is still the Electron binary. Three surfaces assume a real Node runtime or a Windows-shaped window and are patched here:
- **window caption**: upstream leaves a Linux window framed with Electron's own application menu, so Ubuntu stacked the window manager's title, Electron's `Application`/`Edit` row, and the page into two headers, and that native row kept its light GTK fill under a dark application theme. `apps/desktop/src/caption-platform.ts` widens the Windows caption to Linux (`usesProductCaption`): the main window takes `titleBarStyle: 'hidden'` with the native `titleBarOverlay`, `Menu.setApplicationMenu` keeps only hidden shortcut rows, and the application preload publishes the same `data-windows-titlebar` marker, caption entries, and measured palette it already publishes on Windows ([decision](.agents/notes/implemented/architecture/2026-11-01-linux-desktop-caption.md)). A framed Linux Welcome window calls `window.setMenu(null)` (`apps/desktop/src/welcome-window.ts`) so the hidden menu draws no empty native row, isolated update overlays start below the caption (`apps/desktop/src/update-overlay.ts`), and Linux relays fullscreen state. The marker keeps upstream's name so upstream's caption CSS keeps merging; macOS keeps `hiddenInset`. grep -c "usesProductCaption" apps/desktop/src/main.ts apps/desktop/src/preload-windows.ts apps/desktop/src/preload-platform.ts apps/desktop/src/update-overlay.ts   # 6 / 2 / 2 / 2: import plus every platform decision grep -rn "process.platform === 'win32'" apps/desktop/src/preload-windows.ts apps/desktop/src/preload-platform.ts   # nothing: both read the gate grep -c "window.setMenu(null)" apps/desktop/src/welcome-window.ts   # 1: the framed Linux Welcome window drops the empty menu row

<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v4 -->
## Tenant And Organization Login Scope Is Server-Resolved (API_SPEC §10.4, IAM_SPEC §5.1)

The caller's login scope, tenant, and organization are resolved by the server from the verified
credential. Two login scopes exist; every protected page and endpoint reachable under a scope
MUST behave correctly for it. An application MAY be organization-only by IAM login policy
(`requiredLoginScope`), enforced server-side rather than by a hard-coded client assumption:

| Login scope | Verified token claims | Resolved `organization_id` | Data rule |
| --- | --- | --- | --- |
| `TENANT` | `login_scope = "TENANT"`, organization absent or `0` | sentinel `0` (tenant-global bucket shared by every user of the tenant) | tenant-global rows (`organization_id = 0`) only; never every organization — except an explicitly declared cross-scope analytics read model (API_SPEC §10.4.1) |
| `ORGANIZATION` | `login_scope = "ORGANIZATION"`, positive `organization_id` bound to tenant/user membership | that organization id | only that organization's rows inside the verified tenant by default; tenant-global `0` rows only through an explicitly declared, allowlisted fallback (API_SPEC §10.4.2); never another organization |

- The verified `auth_token` decides whether this is a `TENANT` or an `ORGANIZATION` login; the
  matching `access_token` MUST carry the same `login_scope`, `organization_id`, `tenant_id`,
  subject, and session. Missing, unsupported, or contradictory claims fail `40103`. Never infer scope
  from the route, host, application mode, membership list, a request field, or a deployment default.
- Server: project the resolved scope once into
  `WebRequestContext.tenancy.organization_id` — `0` for a `TENANT` login and the positive claim
  id for an `ORGANIZATION` login. Every read, write, uniqueness check, join/CTE/subquery, aggregate,
  cache/idempotency/rate-limit key, queue partition, object-storage prefix, audit record, and
  database seed/initialization MUST bind both `tenant_id` and this organization scope. A
  NULL-optional predicate, a widening to all organizations, or an implicit fallback to a
  default organization or the tenant-global bucket is a defect. A target organization id in a
  path/body is a resource identifier
  authorized against the resolved scope, never an ambient selector; mismatches fail `40304`.
- A `TENANT` login is tenant-level isolation, not an unscoped admin credential. An operation
  contractually bound to one non-zero organization MUST reject a `TENANT` request with `40304`
  instead of degrading to tenant-level data or selecting an organization.
- The only exception to the tenant-level sentinel is a read-only analytics operation that the
  owning API contract explicitly declares as a cross-scope read model and registers in
  `API_SPEC.md` §10.4.1. For such an operation a `TENANT` login aggregates every organization
  row of its verified tenant while an `ORGANIZATION` login still binds only its own organization;
  the tenant predicate is always bound and no other operation inherits the exception. Any read or
  write not registered there follows the sentinel rule above.
- Tenant-global sharing and fallback: `organization_id = 0` is the tenant-global bucket shared by
  all users of the verified tenant, not a private scope for a `TENANT` login. An `ORGANIZATION`
  login MUST NOT include `0` rows (`IN (:organization_id, 0)`, `= :organization_id OR = 0`,
  or any equivalent predicate) unless the owning module/API contract explicitly declares the
  fallback in an allowlisted domain under `API_SPEC.md` §10.4.2: payment, storage, SMS, email,
  model pricing, base data, system role catalog. The system role catalog fallback covers only
  platform-defined system role definitions read through an organization-scoped binding; role
  bindings, grants, and assignments never fall back. Routing resources (account groups, upstream
  accounts, credentials, membership, quotas) are never fallback domains. Absence of a declaration
  means no fallback.
- Frontend: when the application login policy permits both scopes, the same page/service MUST work
  in both without sending its own tenant or organization as request context. A client MUST NOT
  decode a JWT to obtain scope, hard-code an organization id, pick the first membership, or append
  the caller's own id to make a request pass. An organization-only application relies on the
  server-enforced IAM login policy and MUST NOT emulate a tenant-level view.
  A server-projected `loginScope`/`organizationId` MAY drive display, copy, and cache namespacing
  only; it is not a credential. On `40304` under `TENANT`, render an honest organization-login-
  required/unavailable state — never silently fall back to tenant-level data, choose an
  organization, or render an empty list as success.
- A tenant/organization switch or a `40304` scope response MUST invalidate organization-derived
  caches and state and use only the newly issued token pair. The same rules apply to app-api,
  backend-api, and open-api credential records.
- The only permitted client-supplied tenant and organization ids are **target** ids of a
  `backend-admin` or platform-scoped administration operation (tenant/organization CRUD,
  cross-tenant membership, installation or application provisioning) verified server-side; a
  caller lacking the permission is rejected with `40301`/`40303`, never defaulted to a scope.
- When the client cannot resolve a tenant projection it MUST still send the request with its
  credential and let the server resolve or reject it. A client-side throw before dispatch is a
  defect.

Authority (load only the section the current task reaches):
`../sdkwork-specs/API_SPEC.md` §10.4-10.6 (including §10.4.1 and §10.4.2), `../sdkwork-specs/IAM_SPEC.md` §5.1,
`../sdkwork-specs/DATABASE_SPEC.md` §16, `../sdkwork-specs/FRONTEND_SPEC.md` §6.

Verification (from the repository root):

```bash
node ../sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace .
node ../sdkwork-specs/tools/check-tenant-isolation-sql.mjs --root .
node ../sdkwork-specs/tools/sync-agent-tenant-identity-standard.mjs --root . --check
```

The first fails when a protected contract declares a current-tenant selector, the second when an
executable SQL predicate makes tenant/organization scope optional or nullable, and the third when
this block is out of date.
<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v4 -->

<!-- SDKWORK-INT64-WIRE-STANDARD: v1 -->
## Int64/LONG Values Cross the JSON Boundary as Decimal Strings (API_SPEC §13.6)

Every 64-bit integer value — Rust `i64`/`u64`, Java `long`, Go `int64`/`uint64`, C# `long`/`ulong` —
MUST cross the HTTP JSON boundary as a decimal string. Native numeric types stay numeric
inside the server, the database, and domain code; only the wire representation is a string.
The rule is decided by the type's range, never by today's sample values: ids currently below
`Number.MAX_SAFE_INTEGER` (2^53) are still strings, because the next allocated id may pass 2^53
and silently round in every JavaScript client, replaying wrong ids into lookups. No frontend
change can recover digits already lost to JSON number parsing, so the backend owns this rule.

- OpenAPI `int64` properties and parameters MUST be `type: string`, `format: int64`, a decimal
  `pattern`, and `x-sdkwork-int64-string: true`. `type: integer, format: int64` is a contract
  violation: generated TypeScript SDKs then emit `number` and browsers round past 2^53.
- Generated TypeScript SDKs MUST keep `int64` as `string` (request bodies, responses, path and
  query parameters, arrays, maps). Frontend code MUST NOT convert ids, snowflake ids, versions,
  sequence numbers, byte counters, or monetary minor units to `number` for storage, comparison,
  formatting, or submission — round-tripping a string through `Number` is a violation even when
  the current sample survives it.
- Rust response DTOs MUST serialize 64-bit wire fields with
  `#[serde(with = "sdkwork_utils_rust::serde_int64")]` (`i64`) or
  `#[serde(with = "sdkwork_utils_rust::serde_uint64")]` (`u64`), or the `::option` variant; other
  languages' HTTP adapters MUST write the same decimal strings. Request boundaries MUST parse
  inbound int64 strings (accepting the legacy numeric form only where a lenient reader is
  documented) and pass native numerics into domain and database code.
- The only exemption is a document declared `x-sdkwork-int64-openai-compat: true` mirroring a
  third-party wire protocol whose values stay below 2^53 (API_SPEC §13.6); the marker MUST be
  present on the authority and every derived mirror.

Authority: `../sdkwork-specs/API_SPEC.md` section 13.6, `../sdkwork-specs/SDK_SPEC.md` (generated SDK int64 mapping).

Verification (from the repository root):

```bash
node ../sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace .
node ../sdkwork-specs/tools/sync-agent-int64-wire-standard.mjs --root . --check
```

The first fails when a contract declares `type: integer, format: int64` or omits the int64-string
marker; the second fails when this block is out of date.
<!-- /SDKWORK-INT64-WIRE-STANDARD: v1 -->

- Certificate/TLS/HTTPS changes: `../sdkwork-specs/CERTIFICATE_SPEC.md`, `../sdkwork-specs/NGINX_SPEC.md`, and `../sdkwork-specs/SDKWORK_WEBSERVER_SPEC.md`; generate and verify with `../sdkwork-specs/bin/cert-generate.sh` and `../sdkwork-specs/bin/cert-verify.sh`.

<!-- SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->
## OEM Deployment And Release (Progressive Loading)

An OEM/white-label build selects exactly one binding from `etc/oem/oem.catalog.json` and
`etc/oem/<key>/oem.json` by its registrable domain. `--oem-domain <domain>` and
`SDKWORK_OEM_DOMAIN` are the only OEM selection inputs on every user-facing entrypoint
(authoring, development, build, registration, gates, and deployment). The binding key and the
recorded `SDKWORK_OEM` value are provenance, never selectors; there is no `--oem <key>` alias.
Load the following authority sections only when the current task touches OEM binding, domain
selection, release/packaging, access-token generation, developer credentials, or deployment.
Do not eagerly load them for unrelated work.

1. `../sdkwork-specs/OEM_DEPLOYMENT_SPEC.md` §2-§9 — catalog/binding, selection, lifecycle origins,
   surface anchors and set validation.
2. `../sdkwork-specs/OEM_SURFACE_CONFIG_SPEC.md` §2-§7 — explicit `--oem-domain`, domain-named
   surface-config sets, build context and artifact readback.
3. `../sdkwork-specs/OEM_NATIVE_IDENTITY_SPEC.md` §1, §2, §2.8 — the domain-derived native
   application id, the application and surface segment, and the module packaging projection.
4. `../sdkwork-specs/APP_ACCESS_TOKEN_SPEC.md` §2.1, §8 — OEM token matrix and runtime API refresh.
5. `../sdkwork-specs/IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2 — domain-isolated local developer profile.
6. `../sdkwork-specs/PACKAGING_SPEC.md` §4.0, `../sdkwork-specs/RELEASE_SPEC.md` §4, and
   `../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md` §4 — access-token env hook, artifact identity, and
   release preflight.
7. `../sdkwork-specs/SDKWORK_DEPLOY_SPEC.md` §16 — OEM deployment and remote access.
8. `../sdkwork-specs/OEM_BRANDING_SPEC.md` — only when installed/desktop brand identity is touched.

Rules (the linked specs remain authoritative):

- Every OEM-resolving entrypoint MUST accept `--oem-domain <domain>` or
  `SDKWORK_OEM_DOMAIN` and MUST NOT accept a binding key as a selection (no `--oem <key>`
  compatibility alias and no selection from a recorded `SDKWORK_OEM` value). Release, package,
  and public-token generation MUST pass the domain explicitly; the catalog default is never a
  release input.
- The installed native application id MUST be derived from the selected domain by
  `../sdkwork-specs/tools/oem-native-identity.mjs` (base plus application/surface segment:
  `com.sdkwork.<application>[.<surface>]` for the family, `<oem-base>.<application>[.<surface>]`
  for an OEM build, bare `<oem-base>` for the OEM primary product). Never hand-type an
  `applicationId`, `bundleName`, `CFBundleIdentifier`, Tauri `identifier`, electron-builder
  `appId`, Capacitor `appId`, or `agent.app.config.json` identifier; null identifiers are
  required for surfaces with no native identity (mini-program, browser-only, SDK). Check with
  `node ../sdkwork-specs/tools/audit-oem-native-identity.mjs --root . --strict`.
- For a client architecture build, materialize/verify the selected domain's build context:
  `node ../sdkwork-specs/tools/oem-build-context.mjs --root . --oem-domain <domain>`
  (add `--check` in a read-only gate). This writes the canonical carriers and the
  domain-named OEM env set `etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.<env|json>`.
- For a server/container release, do not switch OEMs by rewriting tracked topology carriers. Use
  `oem-release-env.mjs --root . --oem-domain <domain>` to render binding-owned runtime env into
  isolated package inputs and run the binding gate with `--release-context`. The canonical
  container image is OEM-neutral; the domain-isolated install bundle carries and verifies the OEM
  identity.
- OEM-hosting container modules expose one idempotent release command:
  `bin/docker-release.sh --environment <env> --oem-domain <domain> [--version <v>] --yes`.
  The explicit domain selects one binding for preflight, image/package identity, backup, deploy,
  and health verification. Repeated execution for the same healthy identity reuses verified
  artifacts and is a no-op; mismatched source/OEM under an existing tag fails closed.
- OEM container pre-change backups contain Docker installer packages only, with no database dump
  or runtime volume archive, and retain the newest five verified packages.
- The OEM env file is the build input. It carries the selected binding's API base URL, application
  entry base URL, and public application token. Build, package, and deploy MUST use the file for
  the same domain; never build from the canonical default-brand env and rewrite its base URL or
  token after compilation. That pairs another brand's token with the customer IAM and fails with
  `40103 invalid or expired IAM access token`.
- Build and package wrappers MUST accept/forward `--oem-domain <domain>` (or export
  `SDKWORK_OEM_DOMAIN` to every child tool), including `sdkwork-app build`, browser/app builds,
  `bin/apps-build.sh`, `bin/apps-package.sh`, `bin/apps-pkg-installer.sh`, and
  `bin/docker-image.sh build`. A missing domain for an OEM-hosting module fails before output and
  names the OEM env path to use.
- The GitHub packaging entrypoint MUST pass the `oem_domain` input to the reusable
  `sdkwork-package.yml` workflow (falling back to the repository variable
  `SDKWORK_OEM_DOMAIN`). A reusable workflow run for a module with `etc/oem/oem.catalog.json`
  and no domain fails at the release-token preflight.
- Public application tokens are generated locally but require the OEM domain. A signed runtime
  token refresh MUST call the selected binding's `environments.<environment>.iamBaseUrl` at
  `appAccessTokens.create`; a missing local developer fails closed.
- Local developer profiles live only at `~/.sdkwork/iam-bootstrap/<domain>/<profile>.json`;
  issued credential bundles live only at
  `~/.sdkwork/oem/<domain>/<application-code>/credentials/<profile-id>.json`. Never read the
  flat/legacy profile or a sibling domain's credential.
- Packaging of every application architecture/OS runs `../sdkwork-specs/tools/release-access-token-hook.mjs`
  (or the reusable workflow's release-token preflight) before build, with anchor enforcement;
  a missing, stale, foreign or placeholder token env file blocks the run.
- Remote deployment for a selected OEM domain uses key-based non-interactive
  `ssh ubuntu@api.<brand.primaryDomain>` (production API role host; tier hosts use
  `api-<tier>.<brand.primaryDomain>`). Never deploy to another OEM's host, prompt for a password,
  or fall back when the key/developer is missing.
- Deployment entrypoints (`bin/apps-deploy.sh`, `bin/docker-deploy.sh`, and the bundle
  `deploy.sh`) MUST require `--oem-domain <domain>` for an OEM-hosting module, verify the built
  artifact/runtime document records that OEM key, binding digest, API origin, and application
  origin (and, for browser artifacts, that the dist embeds the selected OEM env token), and print
  the OEM env configuration paths they verified. A deployment without a domain or with an
  artifact from a sibling/default OEM fails before SSH or mutation.
- The server's default invite-free login (`login_required=false`) never substitutes for the
  domain-local developer credential.

Do not hand-edit this block; edit the owning sync tool or authority spec and rerun:
`node ../sdkwork-specs/tools/sync-agent-oem-standard.mjs --root . --apply`.
<!-- /SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->

<!-- SDKWORK-SINGLE-WORKSPACE-SCHEMA-STANDARD: v1 -->
## Single Workspace Schema Contract

Authority: `../sdkwork-specs/DATABASE_SPEC.md` §3.3 and
`../sdkwork-specs/DATABASE_FRAMEWORK_SPEC.md` §4.1.1, §7.4.

One deployed SDKWork workspace has one authoritative PostgreSQL database and exactly one active
business schema, whose name equals the database name. All bundled modules in that workspace share
that one schema.

- Request code, repositories, services, handlers, and workers MUST consume the current schema
  directly. They MUST NOT probe `pg_attribute`, `information_schema`, `to_regclass`, migration
  history, or equivalent metadata to choose between old and new schema generations.
- Cross-schema compatibility branches, legacy/mirror schemas, and per-request schema fallback are
  forbidden. `public` is not an alternate application schema; production keeps
  `SDKWORK_DATABASE_SCHEMA_FALLBACK_PUBLIC=false`.
- Repository SQL that references a new column, table, index, constraint, function, or type MUST
  land with the reviewed forward migration, the matching baseline end state, and the materialized
  database contract in the same change.
- Existing deployments converge only through ordered forward migrations. Fresh installs use the
  committed baseline, which MUST express the same end state as the migration chain.
- A missing or stale schema object is a migration/deployment defect. Startup and readiness MUST
  fail closed before serving traffic; request paths MUST NOT turn it into per-request 500/503
  errors or silently skip the missing SQL.
- Repository and migration tests MUST provision their schema from committed baseline and
  migration assets. Ad hoc production-column patches inside tests are forbidden because they hide
  missing migrations.
- Cross-application data access MUST use the owner's HTTP, SDK, RPC, or event contract rather
  than reading another application's database or schema.

Verification (from the repository root):

```bash
node ../sdkwork-specs/tools/sync-agent-single-schema-standard.mjs --root . --check
```
<!-- /SDKWORK-SINGLE-WORKSPACE-SCHEMA-STANDARD: v1 -->

<!-- SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->
## Application Architecture, Page-Load Performance, And Delivery Security

Every client/web application in this module is bound by the SDKWork page-load performance architecture and delivery security standard before any route, page, bundle, asset, SSR/edge, or client-renderer change. High-performance structure is the default at creation time: scaffold the route/service/SDK lazy boundaries, performance contract, and gates before implementing features.

- Authorities: `../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/PERFORMANCE_SPEC.md` §4, `../sdkwork-specs/SECURITY_SPEC.md` §4, `../sdkwork-specs/FRONTEND_CODE_SPEC.md` §6, and the matching root architecture spec (`../sdkwork-specs/APP_PC_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/APP_H5_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/APP_PAD_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/APP_STATIC_WEB_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/MINI_PROGRAM_APP_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/UNIAPP_APP_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/UNIAPP_X_APP_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/IOS_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/DESKTOP_APP_ARCHITECTURE_SPEC.md`, `../sdkwork-specs/UNITY_APP_ARCHITECTURE_SPEC.md`).
- **First screen must not download the application**: the initial graph is measured from the built HTML entry (entry script + module preloads + CSS + static import closure). Page-class budgets: `web-desktop` <= 400 KiB JS / 48 KiB CSS / 448 KiB total / 160 KiB largest chunk / 96 assets; `web-mobile` <= 260/40/300/150/64; `transactional` <= 120/10/130/32/32; `static-web` content readable without JS, JS <= 50 KiB, CSS <= 60 KiB, total <= 110 KiB. A home/landing/sign-in/payment first route MUST NOT fetch unrelated feature bundles, admin/console bundles, editors, charts, PDF/office engines, 3D/maps/media players, WASM runtimes, or generated SDKs of other routes.
- **Mandatory code splitting**: every PC/pad/H5/web route is a dynamic `import()`/lazy route boundary; entry and shell modules load only bootstrap, providers, shell layout, router, session/auth, i18n, and theme. Sign-in/registration/OAuth/QR pages are their own lazy boundary only for unauthenticated auth routes, separate from the authenticated shell and auth status/fallback component. Heavy libraries (charts, rich editors/Markdown/syntax highlighters, PDF/office, 3D, maps, media players, QR/barcode, WASM, admin SDKs, feature barrels) MUST load on demand at the point of use. Use narrow subpath/named imports; never `import * as` over large UI/icon barrel packages.
- **Route/service/SDK lazy boundary**: a data-backed route loads its page module, feature service module, and owning generated SDK clients together through a route-scoped lazy service registry/boundary with localized loading and accessible error-with-retry state. Generated SDK clients use memoized lazy getters scoped per session/auth composition (return `null` without importing when the app/backend base URL is unconfigured; release rejected promises for retry). Shells MUST NOT statically import all feature services, construct every admin service at boot, or issue a boot-time `Promise.all` over all generated SDK imports. Optional cross-domain aggregate ports (dashboards/overviews) load only when invoked and contain a lazy chunk failure as that section's limitation. Route/subroute or authorization-scope change resets the lazy boundary/registry so a previous route's service value is never reused.
- **Bundler and asset delivery**: explicit shared vendor chunks (react/router/i18n); lazy route chunks MUST NOT be swept into the entry vendor chunk; no broad `manualChunks` grouping of whole sibling repositories or all auth/admin/app feature directories into one catch-all chunk; preload helper isolated; build fails on static chunk cycles. Production output uses content-hashed assets, `.gz`/`.br` sidecars for payloads >= 1 KiB or declared equivalent edge compression, immutable `/assets/*` cache, revalidated HTML and `no-store`/no-cache runtime env, and no public source maps.
- **HTML boot, SSR, and rendering**: module entry with `crossorigin` + `fetchpriority="high"`, deferred non-critical bootstrap scripts, preload of `/runtime-env.json`, and a minimal loading fallback. SSR/SSG is bounded by timeout/concurrency with a static/CSR fallback; hydration is route/island-bounded. Cache P0 session/current-user/runtime/branding with invalidation on logout/tenant or organization switch/permission change. First-screen fetches are bounded, deduplicated/single-flight, cancellable (`AbortController`), with bounded jittered retries and `429`/`Retry-After` respect. Lists MUST follow `../sdkwork-specs/LIST_QUERY_SPEC.md`: no per-row query/SDK request fan-out or N+1, constant query/request count per page with batch hydration and owner-module list contracts; server pagination plus virtualisation beyond ~100 rows; no client-side slicing over fully downloaded arrays.
- **Images, media, fonts**: declare intrinsic dimensions/aspect ratio to prevent CLS; lazy-load below the fold; at most one `fetchpriority="high"` LCP image and never lazy-load the LCP image; use responsive modern formats and rendered-size thumbnails; system fonts or self-hosted WOFF2 subsets with `font-display: swap`; no oversized base64 payloads in HTML/entry chunks; icons tree-shaken per icon.
- **High concurrency and scale**: public pages and immutable artifacts are static-first, edge/CDN-cached so browser traffic does not scale origin application replicas. SSR/edge compute is bounded; request-storm amplification is prevented by single-flight refresh/session load, deduplicated mount fetches, bounded backoff/jitter, no unbounded polling. Claiming high-concurrency readiness requires load-test evidence (steady state, >= 3x peak headroom, p95 budgets) and cache-cold client load evidence on the declared device/network baseline.
- **Delivery security**: production edge emits CSP (`default-src 'self'`; `script-src 'self'` without `unsafe-inline`/`eval`; `object-src 'none'`; `base-uri 'self'`; bounded `connect-src`), HSTS, `X-Content-Type-Options: nosniff`, referrer/permissions policy. Only declared HTTPS third-party resources load (non-blocking, SRI + `crossorigin` where supported). Never ship secrets, session/auth/refresh tokens, private endpoints, or public source maps in artifacts; no `eval`/`new Function` in business code. Performance budgets never waive security controls.
- **Cross-architecture defaults** (`../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §9): PC/pad/H5 use route lazy + route service/SDK lazy boundaries + named vendor chunks + static cycle guard (H5 also dynamic feature runtime loaders and dedicated framework-free `transactional` entries). Static web puts primary content in HTML with progressive JS only. Flutter uses deferred components/lazy routes, AOT, `--tree-shake-icons`, split debug info, lazy lists and sized images, and no blocking UI-isolate work. Mini programs/uni-app/uni-app x use platform subpackages (root package target <= 1.5 MiB under 2 MiB platform limit, non-startup capabilities in subpackages), lazy component loading, bounded setData, no full-subpackage preload, and per-target contracts. Native Android/iOS/Harmony enable release shrinking, lazy feature modules, virtualised lists, downsampled images, off-main-thread work, and startup/jank evidence. Desktop renderers follow browser budgets with host/local work off the main thread (cold start <= 3 s). Unity uses a minimal boot scene, Addressables/on-demand asset bundles per feature/scene, stripping, and startup/scene-load evidence. Browser and non-browser roots record first-screen/startup evidence in `specs/performance.spec.json`.
- **Project contract and gates**: every client application root (browser and non-browser) records `specs/performance.spec.json` (schema `../sdkwork-specs/schemas/sdkwork.performance.spec.schema.v1.json`) with architecture-matching entry `kind`, `pageClass`, budgets (non-browser: `firstInteractiveMsP75`/`routeTransitionMs`/`jankFrameRatioPercent`/`coldStartMsP75`/`rootPackageBytesMax`/`startupAssetBytesMax` as applicable), non-empty `lazyBoundaries`, `gateCommand`, and `evidence`, and wires the bundle/startup budget gate into build/verification/release. Scaffold these defaults before feature work. Before completion run:
  - `node ../sdkwork-specs/tools/check-app-performance-standard.mjs --root .`
  - `node ../sdkwork-specs/tools/audit-web-app-bundle-budget.mjs --dist <dist-dir> --html <entry.html> --class <page-class>` (add `--no-sidecars` only when the edge compresses dynamically).
- **AGENTS alignment gate**: this block is tool-owned; refresh with `node ../sdkwork-specs/tools/sync-agent-app-performance-standard.mjs --workspace <workspace-root> --recursive --apply` (or `--root <repo-root> --recursive --apply` for one repository) and verify with `--recursive --check`. Repository/app verification/release automation MUST include the `--check` gate so implementation automatically aligns with the current standard.
- Exceptions follow `../sdkwork-specs/GOVERNANCE_SPEC.md`; an exception never waives route/service/SDK splitting, forbidden-eager-import rules, delivery security headers, or first-screen limits without a dated removal milestone.
<!-- /SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->

<!-- SDKWORK-LIST-QUERY-STANDARD: v1 -->
## List And Search Pagination

All L2+ list/search APIs and their backing services, repositories, projection/read models, generated SDKs, BFF adapters, and interactive frontend/desktop/mobile lists MUST follow `../sdkwork-specs/LIST_QUERY_SPEC.md` and `../sdkwork-specs/PAGINATION_SPEC.md`:

- **Row fan-out / N+1 is strictly forbidden:** serving or rendering a list of `N` rows MUST NOT issue `O(N)` queries, repository calls, external requests, or SDK calls. Never query detail, members, counts, status, usage, or any relation per row or per row-discovered id. Forbidden: backend `for row { repo.get_detail(row.id) }`, ORM lazy relation loads, per-row `COUNT(*)`/aggregate/external calls, BFF per-row module calls, frontend `Promise.all(rows.map(r => client.x.members.list(r.id)))`, and per-row `useEffect`/render fetches. Bounded-concurrency wrappers, semaphores, and cancellable legacy fallbacks do NOT make N+1 compliant.
- **Batch hydration is mandatory:** fetch the page once with store-level filtering/sorting/pagination (`PAGINATION_SPEC.md` §2/§5/§6), then hydrate related fields for the whole page with a constant number of set-based operations independent of row count (`JOIN`, batch `WHERE parent_id = ANY($ids)`, `GROUP BY`/CTE aggregate, or fixed batched lookups keyed by page ids). Preserve page order; a missing relation projects as `[]`/default, never as another per-row query. Nested collections in list items MUST be documented and bounded (`maxItems`), and counts MUST be precomputed in the owner projection.
- **High cohesion, low coupling, owner contract:** the owning independent module owns the list query, tenant/organization scope, authorization, batch hydration, aggregation, projection, and generated SDK DTO. List DTOs MUST expose every field the standard list view renders; if a field is missing, repair the owner module's API/backend/tests and regenerate its SDK — never orchestrate other modules' row-level endpoints from the page, use raw HTTP, mocks, or local business persistence. Row components receive hydrated rows and MUST NOT fetch their own detail/count/relation on mount/render.
- **Pagination and zero-debt wire contract:** standard `SdkWorkListQuery` or `page`/`page_size` or `cursor`/`page_size` per `API_SPEC.md` §14.1; default `page_size` 20, max 200 unless a documented exception exists; output `SdkWorkApiResponse.data.items` + `pageInfo` with `PageInfo.mode` per `API_SPEC.md` §16. No `pageSize`/`limit`/`page_no`/`pageNo`/`per_page`/`size` query aliases, no default `listAll*` on P0/P1 interactive paths, and no client `slice` pagination over full downloads.
- **High performance and concurrency:** query/statement/request count per list page MUST be `O(1)` with respect to row count (a documented constant `K`), never proportional to visible/total rows. Push filtering/sorting/aggregation to SQL or maintained indexes; batch all enrichment; bound nested payload by `page_size × documented bound`; use single-flight/dedupe, cancellation (`AbortSignal`), timeouts, and bounded concurrency only for fixed independent work — never an unbounded `Promise.all` or per-row fan-out. Meet `PERFORMANCE_SPEC.md` p95 budgets and index/plan evidence requirements.
- **Exceptions:** only an explicit single-row user action (detail drawer for one clicked row) or an explicit export/background batch job with progress, cancellation, rate limits, and idempotency may load child data row by row. A time-boxed legacy fallback for an old backend response MUST record owner, window, removal milestone, risk, and monitoring, must not be the default new-list path, and must be removed once the hydrated contract is released. Per-row hydration is NEVER an exception for a normal list page.

Before completing list/search API, repository, read-model, SDK list helper, or page work, run:

```bash
node ../sdkwork-specs/tools/check-pagination.mjs --workspace <workspace-root>
node ../sdkwork-specs/tools/sync-agent-list-query-standard.mjs --root . --check
```

Also add repository/service/UI regression tests proving the query or request count for a 1-row page and a many-row page is the same constant, that batch hydration returns every row's related data, and that opening the list never issues per-row detail/member/count requests.

Authority: `../sdkwork-specs/LIST_QUERY_SPEC.md`, `../sdkwork-specs/PAGINATION_SPEC.md`, `../sdkwork-specs/API_SPEC.md` §14.1/§16, `../sdkwork-specs/DATABASE_SPEC.md` §20.5, `../sdkwork-specs/WEB_BACKEND_SPEC.md` §12, `../sdkwork-specs/SDK_SPEC.md` §4.2/§6, `../sdkwork-specs/FRONTEND_SPEC.md`, `../sdkwork-specs/APP_SDK_INTEGRATION_SPEC.md` §9, `../sdkwork-specs/PERFORMANCE_SPEC.md`.
<!-- /SDKWORK-LIST-QUERY-STANDARD: v1 -->

<!-- SDKWORK-OPEN-LIBS-STANDARD: v1 -->
## Open Platform Integration

Third-party open platform work: OAuth/OIDC and social login, mini programs, official accounts/open-platform authorization, payments, cloud, messaging, storage, open APIs, webhooks, and media — MUST follow `../sdkwork-specs/OPEN_LIBS_SPEC.md`.

- Provider protocol definitions, endpoints/metadata, signing, cryptography, token exchange, userinfo parsing, and webhook verification live in `sdkwork-open-libs`; this repository MUST NOT reimplement them or call provider endpoints directly.
- Load `OPEN_LIBS_SPEC.md` only when the task reaches a third-party integration boundary, then load only the consumed capability crate/facade rules. Do not add provider endpoints to this block or AGENTS.md.
- Before completing such work, run `node ../sdkwork-specs/tools/check-open-libs-standard.mjs --root .`. A migration gap requires an entry in `specs/open-libs-exceptions.json` with owner and expiry.

Authority: `../sdkwork-specs/OPEN_LIBS_SPEC.md`.
<!-- /SDKWORK-OPEN-LIBS-STANDARD: v1 -->
