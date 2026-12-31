# Brand manifests (OEM)

English | [中文](README.zh.md)

One JSON file per application brand. A brand is the complete identity of one
installed application: the Harness home it owns, the Electron product name, the
URL scheme, the desktop command, the updater cache directory and the artifact
spelling. Two brands built from this repository install, run, update and
uninstall side by side because none of those values is shared.

`birdcoder.json` is the shipped brand. Everything the packaging scripts and the
Electron shell derive by default comes from it. `aidaxuesheng.json` is the
second release brand; every brand claims disjoint installed identities and a
disjoint block of nine loopback ports, and packaging refuses a brand set whose
manifests collide (`brandSetCollisions` / `validateBrandSet`).

## Files

| File | Owner | Purpose |
|---|---|---|
| `brands/<key>.json` | this repository | Build-time source of one brand |
| `brands/<key>.oem.json` | deployment | Optional OEM profile shipped as `resources/oem.json` |
| `resources/brand.json` (inside a packaged app) | packaging | Runtime copy of the selected manifest |
| `resources/oem.json` (inside a packaged app) | packaging | Runtime copy of `<key>.oem.json`, when present |

## Selecting a brand

Highest precedence first:

1. `DSH_BRAND_CONFIG=/abs/path/brand.json` — an explicit manifest, for a packaging
   lane that keeps its brand files elsewhere.
2. `DSH_BRAND=<key>` — `brands/<key>.json`.
3. `birdcoder` — the shipped brand.

Packaging uses the same precedence, writes the selected file as
`resources/brand.json`, and copies `<key>.oem.json` beside it as `oem.json` when
it exists. At runtime the shell reads `resources/brand.json`; a source checkout
(`pnpm dev:desktop`) reads `brands/<key>.json` instead.

## Fields

| Field | Meaning | Example |
|---|---|---|
| `key` | Lower-case brand key; names the file and appears in logs | `birdcoder` |
| `displayName` | Product name for surfaces that read the manifest directly | `BirdCoder` |
| `companyName` | Vendor name for packaging metadata | `SDKWork` |
| `releaseRepository` | GitHub `<owner>/<repository>` the packaged update feed points at; packaging fails when `GITHUB_REPOSITORY` names another repository | `sdkwork-ai/sdkwork-birdcoder2` |
| `links.privacy` / `links.terms` | Product pages the signed-out welcome footer opens, and nothing else may be opened | `https://sdkwork.com/privacy` |
| `links.docs` | Documentation origin (no trailing slash) serving the network-proxy guide | `https://docs.sdkwork.com` |
| `home.dirName` | Harness home directory under the user's home; dot-prefixed and lower case so two brands cannot collide on a case-insensitive filesystem | `.birdcoder` |
| `desktop.appId` | Reverse-DNS identifier owned by the brand manifest; a packaging input naming another id is refused when a brand is selected | `com.sdkwork.birdcoder` |
| `desktop.productName` | Electron product name; names userData, the single-instance lock and logs | `BirdCoder` |
| `desktop.executableName` | Installed executable and macOS `MacOS/<name>` | `birdcoder` |
| `desktop.protocol` | Custom URL scheme the shell registers | `birdcoder` |
| `desktop.commandName` | Desktop command, launcher file name and ownership-receipt stem | `birdcoder` |
| `desktop.registryKey` | Windows PATH-ownership key and mutex stem | `BirdCoder` |
| `desktop.updaterCacheDirName` | electron-updater cache directory | `birdcoder-updater` |
| `desktop.artifactPrefix` | Artifact stem before `-<version>-<os>-<arch>` | `BirdCoder` |
| `desktop.webPort` | First of the brand's nine loopback ports; the packaged Desktop Host serves the Web application on it so two installed brands never fail with `EADDRINUSE` | `19387` |

`parseBrandManifest` rejects malformed values and the upstream identity
(`~/.dsh`, `DeepSeek Harness`, scheme and command `dsh`, `com.deepseek.harness`).
A typo fails the build instead of silently splitting one application's data
across two homes.

`desktop.protocol` also carries the SDKWork IAM browser-login callback: the
packaged shell registers that scheme with the operating system and reports it to
the Host, which resolves `sdkwork.iamClientId` and `sdkwork.iamRedirectUri` to
`<scheme>` and `<scheme>://auth/callback` for a profile that names neither (see
[the OEM profile](../packages/host/sdkwork-oem/README.md)). A profile that names
a different client or callback is rejected, because the shell can only receive
schemes the operating system was told about — so a brand derived from these
sources logs in with no profile of its own, and one brand's home never presents
another brand's login identity.

## Harness home

The launcher resolves the home before any plugin mounts and exports it as
`DSH_HOME`, which every consumer already reads:

1. An explicit `DSH_HOME` — tests, CI, portable installs.
2. `~/<home.dirName>` — the brand's own home, created when it is missing.

No brand reads, moves, links or writes the upstream `~/.dsh`, and
`parseBrandManifest` rejects it as a `home.dirName`. An installed DeepSeek Harness
and the npm `dsh` CLI keep the sessions, credentials, profiles and workspaces
there, so a brand home starts empty and holds only what this brand creates. A
bare Electron import (unit tests, a stray `electron .`) applies no home, so the
npm CLI's `~/.dsh` default still governs that process.

A shipped `resources/oem.json` becomes the default `DSH_OEM_CONFIG` only when the
home carries no `oem.json` of its own, so a deployment ships its endpoints
read-only and a user can still override them from `~/.<brand>/oem.json`.

## Adding a brand

1. Copy `brands/birdcoder.json` to `brands/<key>.json` and change `key`,
   `displayName`, `companyName`, `releaseRepository`, `links` and every
   `desktop` value.
2. Replace the build-time rasters for that brand: `build/icon.{ico,icns,png}`,
   `resources/icon{,-windows,-macos}.png`, the installer brand images
   (`pnpm --dir apps/desktop run generate-icons` and
   `generate-installer-brand` regenerate the shipped set), and the welcome
   lockup. The runtime never swaps images.
3. Ship the deployment profile `brands/<key>.oem.json` beside the manifest; it
   must name the brand's own `brand.name` and an SDKWork IAM client/callback on
   the brand's own scheme. Packaging refuses a non-shipped brand without it.
4. Build with `DSH_BRAND=<key>` (and the lane's `DSH_DESKTOP_UNSIGNED`, signing
   variables) using the `package:*` scripts. An OEM-hosting repository instead
   selects the binding explicitly with `--oem-domain <domain>` (or
   `SDKWORK_OEM_DOMAIN`); packaging resolves the binding, brand manifest and
   deployment profile, then materializes the domain's surface configuration.
5. Verify: `pnpm exec vitest run apps/desktop/tests/brand-manifest.spec.ts
   apps/desktop/tests/brand-home.spec.ts apps/desktop/tests/desktop-application-identity.spec.ts apps/desktop/tests/oem-packaging-context.spec.ts`,
   then install both brands and confirm two homes (`~/.birdcoder`, `~/.<key>`),
   two userData directories, two URL schemes and two commands.

## Not brand-scoped yet

- Installer copy and native window strings come from `apps/desktop/scripts/locale*`
  and the NSIS include; they carry the shipped brand until an OEM build replaces
  them the way it replaces the rasters.
- Icon and artifact artwork is generated from the canonical BirdCoder raster.
- `desktop.executableName` names the installed binary; an OEM build must ship a
  binary of that name, which electron-builder derives from the same field.
