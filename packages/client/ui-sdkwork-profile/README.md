---
description: "SDKWork 个人主页 plugin: the settings section presenting the signed-in SDKWork account (personal and enterprise) and the second sign-out entry point, both reading the ui-sdkwork-iam service."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-sdkwork-profile

English | [中文](README.zh.md)

## Summary

SDKWork 个人主页 plugin: one settings section (id `profile`, order `-190`, directly below General) that presents the signed-in account as a personal page — the personal account and the enterprise organization the session belongs to — lists the SDKWork products that share the account, and offers a sign-out button beside the settings popover's footer row. Account facts come from the `ui-sdkwork-iam` service's profile snapshot; the section owns no auth runtime and no settings namespace.

## Table of Contents

- [Surface](#surface)
- [Data](#data)
- [Sign-out](#sign-out)
- [Implementation notes](#implementation-notes)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Surface

The plugin registers one `settings.section` contribution and its dictionary:

- **Nav row `个人主页`** (`settings.section`, id `profile`, order `-190`): the settings panel's second nav entry, directly under `通用`. `ui-sdkwork-settings-menu` draws the rail glyph for the known id.
- **The section body**: an identity header (initials tile, display name, personal/enterprise badge, e-mail, enterprise organization name, certification state, seat allocation badge, management-center action), a `个人 / 企业` tab pair, an account-information card, a linked-accounts card, and a footer with the sign-out hint and button. The enterprise tab shows the organization name, certification state, organization/tenant ids the session was issued for, the seat allocation (allocated, unallocated, or unreadable) with seat number, state, source, and assignment date when allocated, and the seat pool balance, plan name, and expiry when readable, plus — while the organization is not certified — the action that opens the platform's hosted enterprise-certification page; a personal account gets the empty state that points at the management center.
- **Signed-out state**: an anonymous visitor gets the sign-in entry instead of a blank page, so the section is never a dead end.

## Data

`IamProfileSnapshot` (`ui-sdkwork-iam`) is the single value the section reads: display name, e-mail, username, account id, organization/tenant ids, account kind (`personal` or `enterprise`; the IAM login context reports `organizationId: '0'` for a personal session), the organization name and certification state, the hosted enterprise-certification URL, enterprise seat facts (`enterpriseSeats`: own occupancy, assignment details, and the readable seat pool), the active environment and app id, the CloudRouter management-center origin, whether sign-out is available, and the hosted sign-out URL on the login origin. The IAM service memoizes the snapshot by controller state, environment facts, and the loaded enterprise facts, so the `useProfile` hook observes a stable reference until a fact moves.

## Sign-out

The footer button calls `iam.requestSignOut()`, the same service entry the settings popover's footer row uses. The service raises its confirmation dialog; confirming ends the hosted session on the login origin — the desktop's OAuth logout (`<iamAuthorizeBaseUrl>/oauth/logout?client_id=<clientId>`) or, for a page-local session, the hosted sign-out page (`<iamAuthorizeBaseUrl>/oauth/sign-out`) — and clears this page's session. The section itself never opens a browser or clears tokens.

## Implementation notes

- The section is gated on the `iam` Cordis service: a composition without `ui-sdkwork-iam` leaves the plugin pending, so no account page renders without an account service.
- The package's tsc emit resolves the sdkwork auth imports to `ui-sdkwork-iam`'s declaration facades (`../ui-sdkwork-iam/sdkwork-types/`) instead of duplicating them; the type-only import of `IamProfileSnapshot` is the shared declaration, not a value dependency on the other plugin's implementation.

## Dev Note

The profile section reads the IAM snapshot; it keeps no account state beyond the declared store.

## Model Experience

None, as the profile section is browser-side account UI; it neither assembles nor sends model requests.

#### KV Cache effect

None; this package neither assembles nor sends provider requests.

## Known Limitations and Deferred Work

- **No profile editing** — the section presents the account and links to the management center; changing the display name, e-mail, or password stays a hosted-surface concern.
- **Organization membership is not listed here** — the section presents the organization name and certification state the IAM app SDK exposes; member roles, permissions, and other directory administration stay in the management center.
- **Linked accounts are static** — the card names the SDKWork products that share the account instead of querying a linkage ledger, because no such ledger is published to this surface today.
- **Seat facts are permission-scoped** — seat reads come from the membership app API and require the caller's seat read scope; a member without that scope sees an unreadable seat state, and a department-scoped reader sees only its in-scope count and the organization's remaining capacity instead of the full pool.
