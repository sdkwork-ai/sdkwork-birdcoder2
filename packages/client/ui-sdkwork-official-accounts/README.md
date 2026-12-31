---
description: "SDKWork IAM official-account (公众号) management plugin (browser half): the settings-menu row and the 90%-viewport modal hosting the user-facing IAM official-account panel at the root-scoped settings.officialAccounts seat."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-official-accounts

English | [中文](README.zh.md)

## Summary

SDKWork IAM official-account (公众号) management plugin (browser half): registers the **Official Accounts** row in the settings-menu popover, directly above the relay API-key row, and the 90%-viewport modal it opens at the root-scoped `settings.officialAccounts` seat. The modal hosts the shared component `@sdkwork/iam-pc-official-accounts` in its self-service posture, which maintains the signed-in account's own official-account configuration over the IAM app API — no backend-admin surface and no tenant login resource.

## Table of Contents

- [How it works](#how-it-works)
- [Build](#build)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

<a id="how-it-works"></a>
## How it works

- `src/client/index.ts` registers the `officialAccounts` locale dictionaries, mounts the host adapter, and contributes the modal to the `settings.officialAccounts` seat (single seat; the runtime grant lives in `ui-sdkwork-settings-menu`'s `mode.rail.settings` children table).
- `src/client/officialAccountsHost.ts` builds the generated IAM **app** client (`@sdkwork/iam-app-sdk`, dual-token, `pc`) from the shared `ui-sdkwork-env` gateway origin and the shared SDKWork token manager (`ctx.sdkworkTokenManager`, kept current by `ui-sdkwork-iam`), adapts `client.iam.oauth.officialAccounts` through `createSelfServiceTransport`, and hands the `createOfficialAccountsController(...)` controller (with `DEFAULT_SELF_SERVICE_CAPABILITIES`) to the panel; an environment switch rebuilds the client and controller in place.
- The same adapter builds this application's Drive `DriveUploadImageService` from the declared upload intent in `specs/upload.declaration.json` (carried into code by `src/client/officialAccountLogoUpload.ts`) and hands it to the panel's logo field: edit uploads against the account id, create parks the pick and the panel flushes it after the account exists (`DRIVE_SPEC.md` section 18). The ambient `appId` is never an upload argument; the runtime token supplies it.
- The drawer's 服务器信息 tab lists the deployment's published server egress IPs so an operator can copy them into the 公众号 IP allowlist. The adapter reads them from the active environment profile, which projects `SDKWORK_OFFICIAL_ACCOUNT_SERVER_IPS`; an empty list states that the deployment publishes none.
- Each 域名配置 row uploads WeChat's `MP_verify_*.txt` through the Deploy app API: the adapter resolves the domain to its managed DNS zone and reads or replaces that zone's verification file (the edge serves it verbatim on every hostname of the zone). A domain outside the managed zones is reported as unmanaged rather than faked.
- `src/client/OfficialAccountsModal.tsx` is the modal frame: it decides gateway readiness, session presence, host locale, and host color scheme, then renders `SdkworkOfficialAccountsPanel` from `@sdkwork/iam-pc-official-accounts` with `DEFAULT_SELF_SERVICE_CAPABILITIES`. Account create/edit, enable/disable, message-push configuration, delete, and the custom-menu draft editor are that module's own controller calls. Its create/edit drawer is presented from the left above this modal. The panel is a workspace with no heading of its own, so this modal's title and description are the only copy on screen, and the panel's header is one toolbar row: the search field with its action on the left, refresh and add on the right. The account drawer itself mirrors the WeChat console in two tabs — 基础信息 (credentials) and 域名配置 (the three protected-domain sets plus server configuration) — and validates each value against the console rules it enforces.
- `SdkworkThemeProvider` supplies the SDKWork design tokens and the `.dark` class the panel's `dark:` variants bind to, and `SdkworkI18nProvider` scopes the module's zh-CN/en-US catalog to the host locale, because the modal lives in the harness (a CSS-module application with its own theme contract) rather than in an SDKWork application shell.
- The panel's Tailwind utilities are compiled by this package's own sheet (`src/client/officialAccountsView.css`) over the IAM app-tier module, `@sdkwork/ui-pc-react`, and the Drive image-upload shell's source roots; the sheet imports the Tailwind sub-sheets only and writes a scoped reset for the panel root, so it never restyles the harness. The compiled sheet is contained in the `dsh-sdkwork-official-accounts-embed` cascade layer, declared by `apps/web/src/index.css`, and scoped to the embed root plus the overlays the panel portals to `document.body`; `src/client/embedScope.ts` holds the attribute and selector names the component and the build share. That portal scope also seats the page's drawer and masks below the desktop caption strip, the way the harness primitives do: the strip is the window's native drag region, and a close control painted inside it never receives the click. The drawer paints the host's record-drawer surface alias, so a drawer opened from the IAM page and one opened by a harness workspace are one material.

<a id="build"></a>
## Build

```sh
pnpm --filter @deepseek-ai/dsh-client-ui-sdkwork-official-accounts bundle
```

<a id="dev-note"></a>
## Dev Note

The modal is browser-only and speaks two seams: the IAM app client built here, and the controller/panel port from `@sdkwork/iam-pc-official-accounts` (a workspace member joined for dependency resolution; the bundle inlines it through the `tsconfig.base.json` source alias). This host mounts the package's **self-service** posture, so it never reaches the operator-only menu publish / scan-login-default actions. The app-tier rows are scoped by the session's tenant and user and never participate in login — the backend-admin `iam.oauth.resourceAccounts.*` capability in `@sdkwork/iam-pc-admin-oauth` is a different surface and is not used here.

## Model Experience

None, as the official-account modal is browser-side SDKWork configuration UI and its business HTTP requests remain separate from Harness model requests.

#### KV Cache effect

None; this package neither assembles nor sends provider requests.

## Known Limitations and Deferred Work

- The embed's cascade-layer position is a contract with the shell: `apps/web/src/index.css` must declare `dsh-sdkwork-official-accounts-embed` after `utilities`, `dsh-sdkwork-embedded-app`, and `dsh-sdkwork-appstore-embed`. A shell that drops the statement leaves the position to bundle load order, which is the collision the containment exists to remove.
- The custom-menu editor saves the draft only. Pushing it to WeChat (and publishing articles) needs the provider call path and is deferred; the app API currently exposes list/create/retrieve/update/delete only.
- The account logo uploads through Drive and requires the injected `driveUploadImageService` (this modal builds it from `specs/upload.declaration.json`). Without it the panel keeps a stored logo visible and states that uploads are unavailable; there is no URL input.
- The modal requires a signed-in IAM session; the sign-in action raises the shared sign-in surface over the modal, and the panel mounts after the session appears.
