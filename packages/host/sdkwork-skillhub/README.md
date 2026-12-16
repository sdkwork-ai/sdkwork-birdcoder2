---
description: "Host half of the SDKWork Skills page: the SkillHub catalog proxy, the local skill installer (install, enable, disable, uninstall, upstream detail, category counts), local package imports and the favourites shelf, as owner-only webServer routes."
kind: "package-reference"
---

# @deepseek-ai/dsh-sdkwork-skillhub

English | [中文](README.zh.md)

## Summary

`dsh-sdkwork-skillhub` is the Host side of the SDKWork Skills page
([`dsh-client-ui-sdkwork-markets`](../../client/ui-sdkwork-markets/README.md)).
SkillHub sends no CORS headers and a browser cannot write the Harness skill
root, so both jobs live here: it proxies the upstream catalog reads the page's
detail drawer and category rail need, and it installs a catalog skill's real files into
`$DSH_HOME/skills` — the root the bundled skill provider already scans — using
the same rules as the SkillHub market: a version-pinned file manifest, a
per-file size and SHA-256 check, a staged directory swapped in only after every
file passes, and enable/disable as a directory move between the enabled root
and this package's disabled root.

Two more local surfaces sit beside the catalog flow, because the browser cannot
write them either: a package picked from disk (a folder, `.zip` or a single
`SKILL.md`) is validated here before it is installed, and the favourites shelf of
catalog records is a small durable document this package owns.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Mount it in a composition that carries `webServer`; the web-app bundle already
does, beside the Skills page's browser half. All routes require an owner Peer
and answer `403` to any other caller:

| Route | Method | Purpose |
| --- | --- | --- |
| `/sdkwork-skillhub/api/installed` | GET | Everything the enabled and disabled roots hold, with ledger metadata. |
| `/sdkwork-skillhub/api/install` | POST | `{ packageKey, version? }` — install or update one skill. |
| `/sdkwork-skillhub/api/uninstall` | POST | `{ packageKey }` or `{ id }` — remove the directory and its ledger row. |
| `/sdkwork-skillhub/api/enabled` | POST | `{ packageKey, enabled }` — move the directory between roots. |
| `/sdkwork-skillhub/api/detail` | GET | `?packageKey=&version=` — versions, security reports and the file list. |
| `/sdkwork-skillhub/api/import` | POST | `{ archive, fileName?, checksumSha256?, catalogKey?, version? }`, `{ archiveUrl, fileName?, checksumSha256?, catalogKey?, version? }`, or `{ files }` — base64 archive bytes, a short-lived HTTPS archive URL, or a picked folder's files; validates and installs one skill. |
| `/sdkwork-skillhub/api/import-git` | POST | `{ repositoryUrl, repositoryPath, gitRef?, catalogKey?, version? }` — shallow-clone one repository path, validate its SKILL.md, and install the skill. |
| `/sdkwork-skillhub/api/favorites` | GET / POST | The favourites shelf; POST takes `{ favorite, on }`. |
| `/sdkwork-skillhub/api/category-counts` | GET | `{ counts }` — records per upstream category, cached for ten minutes. |
| `/sdkwork-skillhub/api/file` | GET | `?packageKey=&version=&path=` or `?id=&path=` — one file's text for the drawer's overview and previews. |

`packageKey` is the catalog's `skillhub.<handle>/<slug>`. `/` cannot appear in
an upstream handle or slug, so the split is unambiguous; a key that does not
carry that shape is refused with `unsupported-coordinate` instead of guessing a
skill.

`id` is the directory id an install occupies (`<handle>--<slug>` for a catalog
install, `local--<skill-name>` for a local package). A local package has no
upstream coordinate, so its removal is addressed by that id.

```yaml
- name: '@deepseek-ai/dsh-sdkwork-skillhub'
  config:
    apiBaseUrl: https://api.skillhub.cn
```

Omitted roots resolve under the Harness home: enabled is `$DSH_HOME/skills`,
disabled, the ledger, the favourites document and the import staging directory
are under `$DSH_HOME/data/sdkwork-skillhub/`.

### When to choose it

Choose it wherever the Skills page must install skills instead of only adding
them to a cloud library. Do not mount it twice: two installers would race the
same ledger.

<a id="understand-the-implementation"></a>
## Understand the implementation

- `src/skillhub.ts` — upstream client. It bounds every read (per-file 16 MiB,
  per-version 64 MiB, 2,000 files), rejects paths that could escape the install
  directory, pins each file request to the manifest's version, and downloads six
  files concurrently. A download without `version` silently returns the latest
  file, which would mix versions inside one directory.
- `src/installer.ts` — install engine. Files are written into
  `.staging-<uuid>` beside the target, verified against the manifest's size and
  SHA-256, and only then renamed over the previous directory, which is restored
  if the rename fails. Before the swap, the staged `SKILL.md` must parse as a
  skill the registry accepts (kebab-case `name`, non-empty `description`), so a
  broken package never lands in the skill root. The ledger (a JSON file under the
  Harness home) records the exact version, file count, byte count and install
  time; the enabled state is not stored — it is the directory's location, so the
  disk always states the fact.
- `src/registry.ts` — live publication. Installed skills are registered with
  `ctx.skills.register()` and withdrawn through the returned disposer, so
  install, enable and disable take effect in the running session instead of
  waiting for the next one. A profile without the registry still gets the files
  and the routes.
- `src/import.ts` — local packages. An archive is unzipped in memory under the
  route's body bound and a picked folder's files arrive in the same shape; every
  entry path is checked against the same traversal rule the catalog installer
  applies, the package root is the shallowest directory holding an instruction
  file, and the result is written into a staging directory before the swap, so a
  refused package never lands in the skill root. Re-importing the same skill
  replaces its directory. A bounded https archive URL is downloaded under the
  same size and SHA-256 checks, and a Git path is cloned into staging and read
  as the same package shape.
- `src/git.ts` — Git source validation and the shallow clone: credential-free
  https URLs only, safe repository paths and refs, branch/tag clones, and
  commit-id fetch/checkout, all through an explicit argument vector with no
  interactive credentials.
- `src/favorites.ts` — the favourites document. Catalog metadata only; a
  malformed row is dropped on read, an over-long one is refused on write, and
  the shelf is capped at 500 records.
- `src/index.ts` — the plugin: config schema, owner gate, bounded JSON bodies,
  one `skills/change` emission after every mutation, and a registry sync after
  every install, uninstall and toggle.
- `src/shared.ts` — route paths and wire types shared with the browser package
  through the `./shared` subpath.

<a id="model-experience"></a>
## Model Experience

None: the package adds no tools, prompt content or session events. It writes
ordinary skill directories and publishes them as runtime registrations, so the
model sees an installed skill exactly as it sees a hand-written one — from the
next step of the running session onwards.

#### KV Cache effect

None at install time: the registration changes the skill catalog between steps,
which is the same cache behavior as any skill appearing between sessions.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Installs are live, not restart-gated.** `src/registry.ts` registers every
  enabled install with `ctx.skills.register()` and disposes the registration when
  the skill is disabled or removed, so the running session's next step already
  sees it. The install response reports `restartRequired: false`.
- **Version choice is per install, not an upgrade policy.** The drawer lists
  upstream versions and installs the one a person picks (including older ones);
  nothing upgrades automatically.
- **Skills are fetched from SkillHub at install time.** The mirror in
  `sdkwork-skills` carries catalog metadata, not file content; an offline
  installation is not supported.
- **A sanitised package key is not installable.** A record whose upstream handle
  or slug needed sanitising (or whose key carries a collision suffix) is listed
  but refused with `unsupported-coordinate`; it is not guessed.
- **A copied directory and an imported package differ only in origin.** A
  directory a person copied into `$DSH_HOME/skills` and a package installed
  through `POST /api/import` both appear in the installed list. An imported
  package has no upstream version; re-importing the same skill name replaces it.
  Enable/disable applies to both, and removal addresses the directory id.
- **A favourite is metadata, not an installation.** Keeping a catalog record on
  the shelf downloads nothing.
- **Category counts are upstream probes.** One `pageSize=1` request per
  category, cached for ten minutes; a category the upstream refused answers no
  figure instead of failing the page.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The installer deliberately reuses the Harness skill root instead of a private
directory: the filesystem skill provider discovers a bundle by its `SKILL.md`
frontmatter, so a skill installed here appears beside hand-written skills and
stays after this plugin is disabled. Enable/disable therefore moves whole
directories between two roots under the same Harness home, and the ledger is a
cache of install metadata rather than the source of truth for state.

The routes are same-origin WebServer routes rather than Typert remote methods
because the browser side is a plain catalog page and the payloads are
file-shaped (detail, file lists); the shared path constants keep the two halves
from drifting, and `tests/installer.spec.ts` exercises the engine against a
fixture upstream, including the tampered-file and staging-cleanup paths.

</details>
