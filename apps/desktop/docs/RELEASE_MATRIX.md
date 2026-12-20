# BirdCoder release matrix and download catalog

One row per packaged target. A `birdcoder-v<version>` tag packages every target, publishes the GitHub Release, and mirrors the Desktop assets into the ModelScope dataset `sdkwork/birdcoder`, whose version-free URLs the seeds in `sdkwork-deployments/database/seeds/common` link.

## Targets

| Target | Package command (`apps/desktop`) | electron-builder artifact | Published name | Feed file |
| --- | --- | --- | --- | --- |
| `win-x64` | `pnpm run package:win:x64` | `BirdCoder-<v>-win-x64.exe` | `BirdCoder-win-x64.exe` | `feeds/win-x64/nightly.yml` |
| `win-arm64` | `pnpm run package:win:arm64:unsigned` (signed: see below) | `BirdCoder-<v>-win-arm64.exe` | `BirdCoder-win-arm64.exe` | `feeds/win-arm64/nightly.yml` |
| `mac-arm64` | `pnpm run package:mac:arm64` | `BirdCoder-<v>-mac-arm64.dmg` | `BirdCoder-mac-arm64.dmg` | `feeds/mac-arm64/nightly-mac.yml` |
| `mac-x64` | `pnpm run package:mac:x64` | `BirdCoder-<v>-mac-x64.dmg` | `BirdCoder-mac-x64.dmg` | `feeds/mac-x64/nightly-mac.yml` |
| `linux-x64` | `pnpm run package:linux:x64:unsigned` | `BirdCoder-<v>-linux-x86_64.AppImage` | `BirdCoder-linux-x64.AppImage` | `feeds/linux-x64/nightly.yml` |
| `linux-arm64` | `pnpm run package:linux:arm64:unsigned` | `BirdCoder-<v>-linux-arm64.AppImage` | `BirdCoder-linux-arm64.AppImage` | `feeds/linux-arm64/nightly.yml` |

`<v>` is the `apps/desktop/package.json` version. Linux release filenames spell the architecture the distributor does — `x86_64` for AppImage and rpm, `amd64` for deb, `aarch64` for arm64 rpm — while a published name keeps the `x64`/`arm64` spelling the catalog links. The `win-*` and `linux-*` builds need their native toolchains (Windows VS Build Tools; Linux `musl-tools`, `rpm`, `xz`), and macOS builds need a macOS host. A signed Windows ARM64 or macOS lane runs `pnpm run package -- <target>` with the signing environment configured (see `packaging/README.md` and `windows-signing/README.md`).

## Publishing a release

`.github/workflows/container-release.yml` calls `.github/workflows/modelscope-sync.yml` once its Release is published; the mirror step is `scripts/release/stage-release-mirror.ts` and the download check is `scripts/release/verify-release-mirror.mjs`. The stage script takes `--provider modelscope|huggingface` (default `modelscope`) and the verifier reads the provider the manifest records. The job needs the `MODELSCOPE_API_TOKEN` repository secret (write level) and reads `vars.MODELSCOPE_DATASET`, defaulting to `sdkwork/birdcoder`; `vars.MODELSCOPE_SYNC_ENABLED=false` turns it off, and `vars.MODELSCOPE_SYNC_RUNNER` moves it to a self-hosted runner when the upload from a hosted runner is too slow. The release resolve job passes the selected OEM domain into the mirror workflow.

Dispatch `Mirror release to ModelScope` with an explicit `oem_domain` to repair one version (`version`), to rehearse against a scratch dataset (`dataset`), or to stage the tree without uploading (`dry-run: true`). The domain is matched exactly against `etc/oem` and is never replaced by the catalog default. Leaving `version` empty selects the latest published (non-draft) `birdcoder-v*` Release; it does not assume that `package.json` has already been released. A `targets` selection stages a subset for inspection and is refused for an upload: refreshing some catalog names beside a checksum file listing others is worse than either. The upload is one commit, so a failed run leaves the dataset exactly as it was.

`.github/workflows/release-mirror.yml` is the manual entry point for both hubs. Dispatch `Mirror release to ModelScope or Hugging Face`, choose `provider` (`modelscope` by default, or `huggingface`), and optionally set `oem_domain`, `version`, `repo`, and `dry-run`. ModelScope publication requires `oem_domain`. Leaving `version` empty selects the latest published (non-draft) Release, as in the standalone workflow. The job reads only the `MODELSCOPE_API_TOKEN` or `HF_TOKEN` repository secret: this workflow has no token input, because this public repository stores dispatch inputs in the readable workflow-run event payload. `repo` overrides the destination dataset (`vars.MODELSCOPE_DATASET` / `vars.HUGGINGFACE_DATASET`, both defaulting to `sdkwork/birdcoder`). The ModelScope branch reuses the reusable workflow above; the Hugging Face branch stages the same tree and uploads it with the pinned `huggingface_hub` CLI into a dataset repo (created if missing) on `main`, at `https://huggingface.co/datasets/<repo>/resolve/main/<path>?download=true`. `vars.RELEASE_MIRROR_RUNNER` moves the Hugging Face job to a self-hosted runner.

### Triggering from a prompt with a ModelScope token

`scripts/release/dispatch-modelscope-sync.ts` lets an agent start the standalone workflow when the user supplies a ModelScope token in its prompt. Pipe the token on stdin; the helper sends it to `gh secret set MODELSCOPE_API_TOKEN` through stdin, then dispatches `modelscope-sync.yml` without any token input:

```bash
# Provide the token on stdin; do not put it in an argument, file, or workflow input.
pnpm run release:mirror:modelscope -- \
  --oem-domain birdcoder.com --version 0.3.0-rc.3 \
  --dataset sdkwork/birdcoder --token-stdin
```

The supplied token becomes the repository secret, so later triggers can omit `--token-stdin` and use the stored credential. Without stdin, the helper reads `MODELSCOPE_API_TOKEN` from its own environment when present; with neither source it dispatches using the existing repository secret. The OEM domain comes from `--oem-domain` or `SDKWORK_OEM_DOMAIN` and has no catalog-default fallback. The helper validates the OEM domain, version, dataset, channel, targets, and ref before changing the secret, and requires a `gh` login allowed to set repository secrets and run workflows. Omit `--version` to let the workflow select the latest published Release. Never add a token as a workflow dispatch input: on a public repository the run event retains it.

### Publishing the download catalog after a successful mirror

After upload and link verification succeed, the same workflow logs in with the publisher username and password and calls the protected Deploy app-api `POST /app/v3/api/download_publications/{catalogKey}`. That command upserts the `birdcoder-desktop` catalog, its `desktop` card, and the six installers from the verified manifest, publishes the catalog, and reads the public downloads projection back. The admin page at `/admin/applications/downloads` reads exactly these Deploy download tables.

OEM publication is isolated per domain. For each OEM, create a GitHub Environment named `oem-<primary-domain>` (the workflow uses `oem-<oem_domain>`) and add the environment secret `SDKWORK_APP_PUBLISHER_PASSWORD`; `SDKWORK_APP_PUBLISHER_USERNAME` is optional and defaults to `publisher`. The workflow resolves the exact domain binding from `etc/oem`, calls that binding's `iamBaseUrl` for password login, and sends the resulting domain-issued `Access-Token` and `Authorization` auth token only to that binding's `apiBaseUrl`. Tokens and credentials are never reused across OEM domains. The corresponding IAM database boots the `publisher` account from its own `SDKWORK_IAM_PUBLISHER_PASSWORD` (seed the role, never the password); use a different password per OEM deployment. Dry runs neither require nor use the publisher credential.

| Dataset path | Contents | Written by |
| --- | --- | --- |
| `BirdCoder-<os>-<arch>.<ext>` | the installers the download catalog links | stable versions only |
| `nightly/BirdCoder-<os>-<arch>.<ext>` | the same names | prereleases only |
| `releases/<v>/` | every Desktop release asset, `SHA256SUMS.github`, `mirror.json` | every mirrored version |
| `SHA256SUMS`, `mirror.json` | checksums and provenance for the version-free installers | stable versions only |
| `latest-<channel>.json`, `README.md` | provenance for the latest mirrored version of each channel and the dataset card | every mirrored version |

Only a stable version overwrites the version-free installer names, so a release candidate never reaches a download link. Every mirrored release checks itself: the sync job follows the dataset redirect to the CDN and compares HTTP status, byte length, and the staged SHA-256. ModelScope uses the CDN's `X-Linked-ETag` when present and otherwise checks the committed file's SHA-256 and size through the dataset tree API, because some CDN points omit the hash header; Hugging Face carries the hash on the resolve redirect, so the check collects the headers of every hop.

The updater feeds (`feeds/<target>/<channel>.yml`) are published to COS by `Publish Desktop · COS`, not to this dataset — the mirror serves installers.

## Publishing one target by hand

```bash
# electron-builder output: dist/ (or your --config output dir)
pnpm --dir apps/desktop run publish:release -- \
  --target win-x64 \
  --input dist \
  --out release/win-x64 \
  --channel nightly \
  --base-url https://www.modelscope.cn/datasets/sdkwork/birdcoder/resolve/master
```

The script (`apps/desktop/scripts/publish-release-artifacts.mjs`):

1. copies `BirdCoder-<v>-<os>-<arch>.<ext>` to `BirdCoder-<os>-<arch>.<ext>` (plus `.blockmap` when present);
2. rewrites the updater metadata so `files[].url` and `path` point at that version-free URL;
3. writes `feeds/<target>/<channel>.yml` (mac: `<channel>-mac.yml`).

Upload `release/<target>/BirdCoder-<os>-<arch>.<ext>` and the feeds directory to the destination that channel publishes to.

## Download links

Catalog download links use the raw dataset URL with `?view=false`, for example `https://www.modelscope.cn/datasets/sdkwork/birdcoder/resolve/master/BirdCoder-win-x64.exe?view=false`. The dataset answers that URL with a redirect to the domestic CDN, which serves the object with HTTP Range support. Feed documents are fetched without the query so electron-updater can derive the blockmap URL. On Hugging Face the same file is at `https://huggingface.co/datasets/<repo>/resolve/main/BirdCoder-win-x64.exe?download=true` (on `main`, not `master`).

## Update feeds are seeded paused

`deploy_download_update.enabled` is `FALSE` in the seeds: an enabled feed whose channel document has not been uploaded turns every check into a visible failure. After uploading a feed, enable it in the Deploy console (`/admin/downloads/downloadCatalog`) by switching the provider to `deployments`/`generic`, setting the feed directory, and enabling the row.

## Seed profiles

| Environment (`etc/topology/*.env`) | Seed profile | Channel | Version | Check interval | Rollout |
| --- | --- | --- | --- | --- | --- |
| `*.test` | `test` | nightly | `0.2.2-rc.1` | 10 min | 100% |
| `*.development` | `development` | nightly | `0.2.2-rc.1` | 5 min | 100% |
| `*.staging` | `staging` | stable | `0.2.2` | 10 min | 100% |
| `*.production` | `production` | stable | `0.2.2` | 30 min | 20% |
| `*.demo` | `standard` | stable | `0.2.2` | 30 min | 20% |

`minimal` seeds nothing (schema only). Profiles are selected through `SDKWORK_DATABASE_SEED_PROFILE`, which each topology env file already sets; the database manifest default stays `standard`.
