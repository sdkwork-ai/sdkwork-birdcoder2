# Agent Note: the expert package publishes its Host bundle chunks

Status: implemented

English | [中文](2026-11-30-expert-package-chunks.zh.md)

## Problem

The installed Desktop build could not load the expert plugin at all. Its host log reported, on the composition's own rows:

```
agency-agents-remote (@deepseek-ai/dsh-client-ui-sdkwork-experts/remote): failed to import:
  ERR_MODULE_NOT_FOUND .../dsh-client-ui-sdkwork-experts/lib/types-CwQTi2h4.js
agency-agents (@deepseek-ai/dsh-client-ui-sdkwork-experts): failed to import:
  ERR_MODULE_NOT_FOUND .../dsh-client-ui-sdkwork-experts/lib/types-CwQTi2h4.js
```

The plugin's Host half is two entries (`lib/index.js`, `lib/remote.js`) that share one code-split chunk (`lib/types-<hash>.js`). The package manifest listed `lib/index.js`, `lib/client.js`, `lib/remote.js` and `lib/**/*.js.map`, but **not the chunk**: `files` omitted `lib/*.js`. Packaging and publishing therefore dropped a module the shipped entries import directly, so every deployment that installed the package from its payload — including the Desktop app — had no expert tools, no `summon_expert`, and no Experts panel. The same manifest also advertised `./remote` types at `./lib/remote.d.ts`, a path no step of the build produces (declarations land in `lib/types/remote.d.ts`).

The failure is silent at build time and invisible in the repository's own test suite: the workspace links the package from source, so a missing tarball file only appears after installation. A reader reporting "the expert plugin cannot summon anything" was describing exactly this.

## Decision

The manifest publishes its whole Host runtime output, and one regression spec pins both halves:

- `files` lists `lib/*.js`, which covers the two named entries and every content-hashed chunk the bundler emits, next to the existing declaration and source-map globs.
- `exports["./remote"].types` points at the declaration the build actually produces, `./lib/types/remote.d.ts`, instead of the never-written `./lib/remote.d.ts`.
- `tests/published-payload.spec.ts` reads the manifest, asserts the chunk-covering pattern exists, asserts the `./remote` type path exists and is published, and — when the package has been built — resolves every relative import of each exported entry and fails if any target is not matched by a `files` pattern. The third case skips when `lib/` is absent, so a source-only test run stays honest instead of passing vacuously.

## Alternatives considered

**List the current chunk by name.** The name carries a content hash that changes on every content change; the next edit reintroduces the bug with a green build.

**Point `files` at `lib/**/*.js`.** It also publishes chunks from other faces (for example a stale browser chunk) and hides which artifacts are intentionally shipped. `lib/*.js` names the one runtime directory the bundler writes chunks into.

**Teach the bundler to inline the shared chunk into both entries.** That duplicates the 330 KB module in each entry, and the split exists because two Host entries share the roster, contracts and locale tables. The payload should include what the bundler produced, not fight it.

**Rely on the existing publint pass.** publint validates the package's declared entry points; the chunk is reachable only through a relative import inside an entry, so the exact failure stays invisible to it. A payload-closure assertion is the check that matches the defect.

**Keep `lib/remote.d.ts` and add a copy step.** A build step that copies `lib/types/remote.d.ts` to another name publishes the same declaration twice and leaves a second path to keep correct. Pointing the export at the file the compiler writes has no second copy.

## Consequences

- A published or packaged expert plugin now imports successfully: the Host tools, the `agency-agents` settings namespace, the panel and the `agency-agents-remote` Typort row all load again, so summoning an expert works in a deployment that installs the package instead of the workspace.
- The `./remote` type surface resolves for consumers of the published package.
- The payload grows by the shared chunk (about 330 KB) that the entries already required.
- An installed app only receives this after a new build is packaged: the already-shipped app's archive lacks the chunk, so its composition stays broken until then. A Desktop profile that still names the removed third-party package (`@michengai/dsh-agency-agents`) is a separate residue; the row must name `@deepseek-ai/dsh-client-ui-sdkwork-experts`, which is what this repository's bundle declares.
- Verification: `tests/published-payload.spec.ts` passes (3 cases, including the built-entry import check); `npm pack --dry-run` lists `lib/types-*.js` and `lib/types/remote.d.ts`; `tsc -b` passes for the package's host and client projects; the `experts + markets` suite is 351 tests green.
- Not yet covered: a repository-wide payload-closure gate. Other packages with content-hashed chunks are outside this note's scope; the same spec shape applies to any package that ships a chunked Host face.

## Related

- [Ship the expert market as a first-party package](../architecture/2026-11-25-expert-market-first-party.md) — the migration whose installed-payload path this note repairs.
- [Summon an expert from its market card](../feature/2026-11-30-expert-card-summon.md) — the capability that was unreachable while the rows failed to import.
