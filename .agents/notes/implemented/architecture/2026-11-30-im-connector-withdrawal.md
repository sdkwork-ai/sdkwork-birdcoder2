# Agent Note: Withdrawing the IM connector and the linked IM plugin

Status: implemented

English | [中文](2026-11-30-im-connector-withdrawal.zh.md)

## Problem

The product no longer wants IM-channel navigation inside the client. Two shipped surfaces carried it: the fork's own **IM链接器** rail shortcut, which opened the linked plugin's management panel as an `im` mode page ([IM connector rail entry](../feature/2026-10-20-im-connector-rail-entry.md)), and the third-party `@xmanrui/dsh-im` plugin itself, which was linked into this repository as the `plugins/dsh-im` git submodule so every build shipped the plugin and its settings page without an installer step ([built-in IM channels](2026-10-09-built-in-im-plugin-via-git-submodule.md)). Removing only one of them leaves a dead entry (a shortcut with no panel service to render) or a plugin with no product navigation.

## Decision

Both surfaces are removed, and neither is replaced in the default composition.

- **The third-party submodule is gone.** `.gitmodules` no longer lists `plugins/dsh-im`; the gitlink is removed; the Web bundle no longer carries the `xmanrui-dsh-im` Loader row or the `@xmanrui/dsh-im` manifest dependency; the release input set no longer packs it; and the testing aliases and the vendored-Cordis alias comment that existed only for its dependency graph are deleted with it. A leftover checkout directory on an existing machine is untouched — it is no longer tracked, and the next `pnpm install` prunes its workspace link.
- **The connector surface is gone.** `packages/client/ui-sdkwork-im-connector` (the rail shortcut, the `im` mode page, its glyph and dictionaries), its Web bundle row, its manifest dependency, its `tsconfig` aggregate and path aliases, and its `dsh-doc` package reference are removed. The package's only reason to exist was to render `dshImClient.render()` from the linked plugin.
- **The removal is pinned.** `packages/bundle/web-app/tests/im-connector.spec.ts` now asserts the absence instead of the old presence: neither row, neither manifest dependency, and — in a checkout that no longer carries the old submodule directory — neither package resolving from the bundle.

The IM conversation surfaces the fork builds itself (`ui-sdkwork-im`, `-conversations`, `-chat`, `-contacts`, which run SDKWork IM through its own embed) are unrelated to this plugin and stay.

## Alternatives considered

**Keep the plugin installed and remove only its navigation.** The plugin's own `settings.section` row would remain, so 设置 → IM机器人 would still exist behind an entry the product just took away, and the submodule, its closure and its `UNLICENSED` connector would keep shipping. The request was to remove the third-party plugin, not to hide it.

**Ship the plugin behind `disabled: true` so a profile can turn it back on.** A disabled row still requires the gitlink, the workspace member and the lockfile entry, which is most of what the removal is for. A deployment that wants these channels installs the plugin into its own profile (`dsh plugin --profile <name> add @xmanrui/dsh-im`), exactly like any other third-party plugin.

**Remove only the `im` mode page and keep the rail shortcut.** The package has nothing else to show: without a panel service the shortcut would register nothing, and with the service the shortcut would reopen the surface this change removes.

## Consequences

- No shipped build offers IM-channel navigation or the plugin's settings page. The rail's bottom cluster is the mobile-connection shortcut above the message center, then Settings.
- The workspace install no longer materializes the plugin's dependency closure, so `pnpm install` in a fresh checkout is lighter and the `@xmanrui/dsh-im` entry leaves `pnpm-lock.yaml`.
- `packages/bundle/web-app/tests/built-in-im.spec.ts` is deleted; the absence assertions live in `im-connector.spec.ts`.
- `plugins/README.md` records `dsh-im` as removed and tells the next reader not to re-add the submodule. The two earlier Agent Notes keep their decision record and are cross-linked from their headers.
- An installation that already has the plugin inside its `$DSH_HOME` profile is not migrated: the profile is the user's own composition, and the plugin is no longer one of this repository's inputs.

## Verification

`packages/bundle/web-app/tests/im-connector.spec.ts` passes on the composed patch and manifest, and the Web bundle suite (`packages/bundle/web-app/tests`) no longer contains the deleted plugin spec. `pnpm run verify-module-graph`, `pnpm run verify-package-dependencies`, `pnpm run verify-plugin-packages` and `pnpm run verify-config-catalog` report the regenerated artifacts as current, `pnpm run verify-client-packages` no longer sees the removed package, and the `ui-sdkwork-token-plan` and app-mode packages that referenced the connector's rail position build and pass their suites.
