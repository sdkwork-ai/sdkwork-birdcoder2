---
description: "Settings menu over the mode rail's settings gear plus the settings modal shell it owns, re-declaring every upstream settings seat so feature-owned sections mount unchanged."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-settings-menu

English | [中文](README.zh.md)

## Summary

The settings menu over the mode rail's settings gear, plus the settings modal shell it owns. The menu swaps the upstream General row's implementation behind the same loader id, re-declares every upstream settings seat so feature-owned sections, rows, and onboarding steps mount unchanged, and shows the account, wallet, and feature rows around a pinned sign-out footer. The modal provides the section nav over the `settings.section` ledger, the General section, and the onboarding coordinator.

## Table of Contents

- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Runtime invariants

No runtime invariant companion is published; the settings surface reads the authoritative settings service sections directly, and each toggle writes through the same service face the owning capability validates; scope agreement is covered directly by this package client behavior specs.

The dialog's visibility, active section, and reveal target live in the `mode.rail.settings` store, so a surface outside the rail opens the very dialog the shell renders: `ctx.settingsMenu.openSection(id, { focusProvider })` shows one registered section and hands it the provider row to reveal, while the shell clears that target on ordinary navigation and on close. The hover popover's own open state stays component-local.

## Understand the implementation

The settings menu over the mode rail's settings gear plus the settings modal shell it owns. The plugin occupies the `mode.rail.settings` seat that upstream's `ui-settings-general` used to hold; the web bundle patch keeps that upstream row's `id` — a profile-backed settings namespace *is* the live loader row id — and swaps only the implementation package behind it to this one, so the upstream shell never loads (its source is never touched, so upstream updates cannot conflict with this surface) while every namespace the fork re-declares stays addressable; this package re-declares every settings seat — `settings.trigger/header/action/close/section/onboarding/general.item`, the root-scoped account-card seat `settings.menu.account`, the account-wallet seat `settings.menu.plan`, the points purchase modal `settings.pointsRecharge` the wallet card's top-up action opens, plus the six root-scoped feature-modal seats `settings.apiKeys`, `settings.officialAccounts`, `settings.miniPrograms`, `settings.dns`, `settings.certificates`, and `settings.myDeployments` — so feature-owned sections, rows, and onboarding steps mount unchanged.

Hovering (or focusing, or clicking) the gear opens the popover menu to its right: a header row with the account identity — the signed-in username with a personal/enterprise badge, plus the organization name and certification state for enterprise sessions, and, when the account provider publishes `enterpriseSeats`, a compact seat badge (`席位已分配` / `席位未分配` / `席位暂不可见`) whose hover or click popover shows the assignment detail, compact pool balance, and plan name —, the account card contributed through `settings.menu.account` directly under that row (the fork's usage/cost card; the seat receives `close` so content that opens a wider surface takes the menu with it), the account-wallet card contributed through `settings.menu.plan` immediately below it (the Token Plan plugin's membership plan and compute-point balance with upgrade/top-up actions; upgrade keeps the same `close` contract and leaves for the mode, top-up closes the menu and then asks the shell for the points purchase modal through the owner share's `openPointsRecharge`, so the payment surface stays on screen after the popover is gone), and the membership/points group when the account provider publishes facts. An enterprise session whose organization is not certified also gets the enterprise-certification row, which opens the platform's hosted certification flow for that organization through the account provider.

Below the account group the card stays one screen tall whatever the deployment installs, because destinations are grouped into families whose rows open a card to the right (the shared `SubmenuMenu` nests levels): two ungrouped destinations — 设置 opens the modal, and 角色与兴趣 opens the persona picker through the persona seam and names the chosen role — then 账号与平台 (公众号账号 opens the official-account dialog, 小程序账号 opens the mini-program account dialog directly below it, 中转站 API Key 管理 opens the relay API-key dialog), 业务与部署 (域名管理 opens the domain dialog, 证书管理 opens the certificate dialog, 我的应用 opens the app-and-template drawer, whose tabs list the account's applications and app templates), and 偏好与支持 (外观 switches the real theme through the Appearance submenu, 帮助 shows a placeholder toast, 反馈 opens the feedback dialog through the feedback seam, 关于 opens the About dialog while that service is mounted). 检查更新 drives the desktop updater where the preload surface exists, and the pinned sign-out footer row is disabled while signed out. The row (and the `个人主页` section's own button) reaches the account provider's `logout()`, which the IAM provider implements as a confirmation-first gesture: the question opens, and only its confirmation ends the session. The menu closes on pointer-leave grace, Escape, outside click, and row selection; Escape peels one card at a time, innermost first.

The plugin provides `ctx.account` — a snapshot source (`{ signedIn, username?, membership?, points?, accountKind?, organizationId?, organizationName?, enterpriseVerificationStatus?, enterpriseCertificationAvailable?, enterpriseSeats? }`) plus `logout()`, `signIn()`, and `openEnterpriseCertification()` — `ctx.feedback` — a snapshot source (`{ available }`) plus `open()` — and `ctx.persona` — a snapshot source (`{ available, roleLabel? }`) plus `open()`. The shipped account provider is the anonymous state: no account identity header (the header and the sign-in row are mutually exclusive), membership/points stay hidden, and sign-out is disabled. A future account backend replaces the provider behind the same face; the menu never changes. The shipped feedback provider is the unavailable state: the 反馈 row stays hidden and opening no-ops. The ui-sdkwork-feedback plugin replaces that source behind the same face, so the row appears and opens its dialog only when a feedback channel is mounted. The shipped persona provider is the same unavailable state; the ui-sdkwork-persona plugin replaces it, and its disposer restores the default when that plugin unloads — which is why the row can never outlive its picker.

The settings modal is the package's own shell: the section nav over the `settings.section` ledger, the General section over `settings.general.item`, the loopback open-document action, and the onboarding coordinator over `settings.onboarding`. The nav opens with `通用` (this package's General section, order `-200`), followed by the `个人主页` section `ui-sdkwork-profile` contributes at order `-190`, so the deployment preferences and the account page lead the rail. The Token Plan plugin adds the `套餐与积分` section through that same ledger, so the account's plan and points ledger live beside the other settings pages without shell changes. The welcome-notice acknowledgement is a volatile field of the host half's own Config, and the loader entry's id is the settings namespace — so because this package occupies upstream's `ui-settings-general` row, that field lands in the very namespace the welcome step's reader resolves, and persisted acknowledgements survive the swap.

## Model Experience

None, as the package is human-only settings chrome and navigation whose theme and account providers never touch a model request.

#### KV Cache effect

None; the package never assembles or sends provider requests.

## Known Limitations and Deferred Work

- **Anonymous account default** — no account identity header (the header and the sign-in row are mutually exclusive), membership/points rows are hidden, and sign-out is disabled until a real account provider replaces `ctx.account`.
- **Wallet card is provider-gated** — `settings.menu.plan` renders only while the Token Plan plugin is mounted and the session is signed in; without that contribution the menu keeps its usage card and rows unchanged.
- **Seat facts are provider- and permission-gated** — the identity block renders the seat badge only when the account provider publishes `enterpriseSeats`; a member without membership seat read scope sees an unreadable seat state, and a department-scoped reader sees only its in-scope count and the organization's remaining capacity.
- **The purchase modal is a seat, not card content** — it renders on `settings.pointsRecharge`, so it survives the popover that asked for it; keeping it inside the card would let the menu's own dismissal unmount a payment in progress.
- **Help placeholder** — the row shows a "coming soon" toast; no help center exists yet.
- **Feedback row is provider-gated** — the row renders only while the feedback seam's source reports `available` (the ui-sdkwork-feedback plugin over its configured base URL); without it the row stays hidden.
- **Persona row is provider-gated** — the row renders only while the persona seam reports `available` (the ui-sdkwork-persona plugin with a served, writable settings section); the row label carries that seam's localized role name, so this package owns no role vocabulary.
- **Check for updates is desktop-only** — the row renders only where `window.desktopBridge.updates` exists; the web composition hides it.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This package re-declares every settings seat (`settings.trigger/header/action/close/section/onboarding/general.item`) so feature-owned sections mount unchanged; a new seat must mirror upstream's vocabulary or existing consumers stop mounting. `ctx.account`, `ctx.feedback`, and `ctx.persona` ship anonymous and unavailable providers behind stable faces — consumers must cope with both states rather than assuming a real backend, and the host half registers `ui-onboarding` under the replaced shell's id so persisted acknowledgements survive.

</details>
