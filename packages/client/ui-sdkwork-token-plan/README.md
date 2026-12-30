---
description: "Token Plan application mode: the SDKWork membership subscription catalog page composing Order checkout, compute-account recharge, and coupon redemption dialogs."
kind: "package-reference"
---

# Token Plan

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-client-ui-sdkwork-token-plan` contributes the `token-plan` application mode, its rail entry, and the settings-menu wallet card that shows the signed-in account's plan name and Token Bank balance with upgrade and top-up actions. It also provides `ctx.membershipPurchase`, the purchase entry other surfaces open: the account balance notice and the Chat quota failure row reach this page through it, and an account that already holds a membership is offered the points purchase dialog there rather than a second subscription. The balance is the points the account owns — spendable plus the points an in-flight request holds — so a model call starting or settling never reads as a changed balance. The page renders the SDKWork membership subscription catalog and composes SDKWork Order checkout, compute-account recharge, and coupon redemption dialogs, and the same service backs a `套餐与积分` settings section with the wallet split, the Token Bank ledger, and the upgrade route. The plugin also provides `ctx.membershipPurchase`: the account balance notice and the Chat quota failure row ask for this page instead of a hosted billing page, and the page's points dialog follows for an account that already holds a membership.

## Table of Contents

- [Runtime requirements](#runtime-requirements)
- [Runtime invariants](#runtime-invariants)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Runtime requirements

The plugin requires `ctx.env`, `ctx.iam`, and `ctx.theme`. It creates SDKWork clients for the active API base URL. IAM session tokens are the signed-in checkout credentials; a static environment access token fills Access-Token when the IAM session omits it, and is the anonymous catalog credential when signed out. Membership checkout requires both Access-Token and authToken. Environment and IAM subscriptions refresh credentials, and an environment URL change invalidates the composed clients. The page compiles Membership/Order Tailwind utilities into the plugin stylesheet, applies the host light/dark scheme with `.dark` and `--sdk-color-*` tokens, and uses the Agents Token Plan layout (`max-w-7xl` catalog, one row of four plan cards, `#0e0e11` dark canvas). Anonymous users may browse the catalog. Account-required actions open BirdCoder's configured sign-in surface.

The plugin also reads `membershipEnabled` from the public SDKWork app-runtime document for its own product application key (`/app/v3/api/system/app/runtime?app_id=<appKey>`). When the operator turns it off for that application, the plugin removes the rail entry, settings wallet card, points settings section, and points purchase seat, blocks `ctx.membershipPurchase` and upgrade gestures, and shows an unavailable state if the token-plan mode was restored directly. A missing field or a failed runtime read keeps the feature enabled for older deployments and transient failures.

The points purchase, points balance, and redemption dialogs render in BirdCoder's own modal material. Points balance and redemption use the ui-primitives `Modal`; the Order-owned recharge dialog keeps its behavior and its SDKWork palette is re-pointed at the `--dsw-*` semantic aliases in `pointsRechargeTheme.css`. Because those aliases flip with `body[data-ds-dark-theme]`, every dialog follows the appearance setting in both color schemes without a light/dark branch.

The settings-menu top-up opens that same Order recharge dialog from a seat the settings shell owns (`settings.pointsRecharge`), not from the wallet card: the popover unmounts its content when it closes, so a payment surface hosted inside the card would disappear mid-payment. The card closes the menu and asks the shell for the modal, which reads the wallet for its header balance and re-reads it once a payment settles. Neither surface caches the balance: the card re-reads the wallet every time the popover mounts it, so the next menu open shows the credited points, and a deployment without an API environment is reported in the modal instead of opening a dead surface.

The card's balance, the purchase modal's header balance, and the settings page's total are the same figure: the points the signed-in account's Token Bank asset account owns, read through the SDKWork account app (`/token_bank/account`). The gateway precharges every model call by moving the reserved amount from `availableAmount` into `frozenAmount` and returning the unused remainder when the call settles, so `availableAmount` alone drops whenever a request starts and comes back when it ends. The surfaces therefore show `availableAmount + frozenAmount`, and the settings page and the card additionally name the available/frozen split, so a running call never looks like a spent balance. Those amounts are carried as micro-points (1 point = 1,000,000 micro), so the host converts before displaying and shows four decimal places. The Order dialog prints the number it is handed, so the modal rounds the balance to those four decimals before passing it across. The account client is cached independently of the Membership and Order clients, so a balance read constructs neither.

The `套餐与积分` settings page reads the same wallet for its total and split and `/token_bank/ledger_entries` for its recent activity, so the menu card, the page, and the purchase dialog cannot disagree. The Membership points asset (`points.balance` / `points.history`) is a different account and is not read by any points surface. Ledger rows carry the gateway's business type; the page names the types it has copy for and falls back to the raw value otherwise.

The Order dialog's catalog is the platform's fixed 1 CNY = 10 compute-point tier list (10/50/100/200/300/500/1,000/5,000 CNY) with no bonus and no per-tier discount, and its free-amount tile buys any amount from 1.00 to 10,000.00 CNY priced by the same exchange rule. The credited-points preview reads that rule from `GET /app/v3/api/recharges/settings`; the order itself is always priced server-side. Every string of that surface, the free-amount tile included, comes from the `tokenPlan` dictionary.

Recharge orders and coupon redemptions are user-initiated mutations and require an IAM session. `TokenPlanService` holds each one behind `requireSignedInInPlace()`, which raises the in-app sign-in overlay over the open dialog instead of leaving the workspace for the desktop welcome page: the payment surface stays on screen, the overlay covers it, and the same request resumes with the credentials the finished login installed. A dismissed overlay answers with the localized `commerce.signInRequired` notice rather than the gateway's bearer-token failure.

The active environment must provide an API base URL before the page can issue catalog or commerce requests. The page reports the missing configuration instead of selecting another deployment implicitly.

## Runtime invariants

No runtime invariant companion is published; the token-plan surface reads the authoritative usage and plan facts from the owning controller and renders them statelessly; refresh agreement is covered directly by this package client behavior specs.

## Understand the implementation

`@deepseek-ai/dsh-client-ui-sdkwork-token-plan` contributes the `token-plan` application mode. Its rail entry is the final mode entry, immediately above the independent Settings seat. It also contributes the settings-menu wallet card (`settings.menu.plan`): the signed-in account's plan name and Token Bank balance (plan from Membership, balance from the Token Bank account the purchase modal tops up, reported as the owned total), with an upgrade action that opens the mode and a top-up action that opens the points purchase modal (`settings.pointsRecharge`) instead of navigating away. The same service backs a `套餐与积分` settings section (`settings.section` id `points`) with the available/frozen wallet split, the Token Bank ledger as recent activity, overview progress, and an upgrade route.

The page renders the SDKWork membership subscription catalog and composes SDKWork Order checkout, compute-account recharge, and coupon redemption dialogs. Membership owns catalog and plan behavior; Order owns payment and recharge operations.

The catalog's tier-comparison section is the shared catalog's own. This package no longer overrides it: the shared section carries no product mark, and the catalog's `components` contract has no `tierCompare` key, so a local override would be silently ignored. The page supplies only the commerce dialogs through that prop.

## Model Experience

None, as the Token Plan page is browser-side SDKWork commerce UI and its business HTTP requests remain separate from Harness model requests.

#### KV Cache effect

None; this package neither assembles nor sends provider requests.

## Known Limitations and Deferred Work

- **Live gateway required** — the page depends on a configured SDKWork API environment and live Membership and Order gateway responses; there is no offline catalog. The settings wallet card and its purchase modal have the same dependency: the card hides while signed out and shows a retry when the summary read fails, and the modal reports a missing API environment in place of the package picker.
- **No wallet integration** — CloudRouter wallet routes and a separate persistent wallet mode are not offered.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

IAM session tokens are the checkout credentials; the static environment token only fills Access-Token when the IAM session omits it and is the anonymous catalog credential when signed out, while Membership checkout requires both Access-Token and authToken. The page fails loud on a missing API base URL rather than implicitly selecting another deployment.

Every SDKWork client in this package reads the one shared `AuthTokenManager` injected as `ctx.sdkworkTokenManager`; `TokenPlanService` takes it as its fourth constructor argument. Constructing the service without it makes every generated client throw `non-open-api request requires Access-Token before request dispatch` before the request leaves the browser, so the apply site and the page both thread that instance through.

The team port reads organization-scoped endpoints only when the session carries an organization scope, and it latches the platform's `organization_scope_required` (`40301`) answer so the rejected request is never repeated: a personal-scope login cannot satisfy it, and retrying only paints an error over the catalog. The `memberships/team/subscription` read stays graceful in that state (it answers `hasSubscription: false`), while `memberships/team/seats` refuses — a spec-level asymmetry the client absorbs rather than exposing.

The configured API base URL is normalized to the gateway origin before any generated client is built: a configured `/app/v3/api` suffix is removed once, so the clients' own path prefix is not doubled.

All four audiences render the shared `SdkworkSubscriptionCatalogPlanCard`: the same title, price, description, highlight block and action areas; fixed heights above the action keep the purchase buttons on one horizontal line across a row. The audience tone only changes the accent color, while audience-specific controls stay in their slots (team seat stepper and total, angel/board capacity and places, benefit list under the action). Team plan benefits are read from the membership app API by plan rank, matching the personal, angel and board lists.

The team catalog is public; the team account is not. The page always hands the shared catalog its team port (the `team` prop) and adds `signedIn`, so a guest sees the same plan cards, per-seat prices, discount labels, seat steppers, and totals a signed-in buyer sees — those come from the public `packages` and `package_groups` reads. The surface never requests `team/subscription` or the IAM membership list for a guest (both answer 401), and a guest's purchase hands off to the sign-in surface instead of the order service, because an order needs an owner. The plan button reads `登录后订阅` in that state.

**Organization scope and enterprise certification.** The page never asks which organization pays. The shared team surface's organization header, organization selector, and the `organization_scope_required` notice are hidden in this surface, and the purchase step never opens an organization picker: the order is created with the signed-in session as-is and the server resolves the billing scope from the verified credential (`API_SPEC.md` §10, `FRONTEND_SPEC.md` §6). The port therefore does not force an IAM organization-selection login challenge — a signed-in buyer is never sent back to a login button — and a scope the platform cannot serve comes back as the order's own failure. An account with no organization opens the host certification gate: an existing organization runs the `sdkwork-iam` PC enterprise certification wizard, while an account with none submits a `sdkwork-company` onboarding application. Both paths use the shared `sdkworkTokenManager` and the generated app clients; the page never builds a private credential transport. A successful certification or onboarding remounts the catalog so the next read sees the new organization.

The dictionary names every team-surface string the shared package asks for by key, in both locales: an unlisted key fell back to the package's Chinese default, so an English host rendered a Chinese team page. A client spec rejects any `token_plan.team.*` value whose English text still contains CJK.

The catalog's sign-in handoff uses `openSignInOverlay`, not the settings-menu `openSignIn` gesture: that gesture can be configured to present a full account page, which unmounts the catalog and drops the plan a guest had chosen. The overlay keeps the catalog mounted, so a guest returns to the team page with their choice intact.

</details>
