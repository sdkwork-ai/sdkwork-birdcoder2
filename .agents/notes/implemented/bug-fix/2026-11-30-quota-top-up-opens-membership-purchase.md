# Agent Note: the quota top-up gesture opens the in-app membership page

Status: implemented

English | [中文](2026-11-30-quota-top-up-opens-membership-purchase.zh.md)

## Problem

Both quota gestures — the frame-wide account balance notice and the Chat quota failure row — sent the reader to a hosted billing page: on Desktop through the shared native `PlatformPage` view loading `${platformOrigin}/top_up`, in a browser by opening the same URL in a new tab. That destination belongs to the platform site, not to this product's purchase surfaces. When the native view could not open — no Platform grant for the window, a deployment whose platform origin carries no `/top_up` route, or a failed storage cleanup — the account overlay replaced the whole window with its failure state, so the only visible outcome of "去充值" was a dead screen with a retry button. Even a hosted page that opens cannot sell what this product sells: subscriptions are SDKWork Membership products and the balance is a Token Bank compute-credit asset sold through SDKWork Order, both of which the in-app Token Plan mode already renders.

## Decision

The two gestures now open the in-app membership purchase page through an optional service, `ctx.membershipPurchase`, provided by `ui-sdkwork-token-plan`. The account plugin declares the one operation it needs and probes the service by name at gesture time (`ctx.get`), so activation order between the plugins does not matter and a composition without the provider renders the gesture without navigating anywhere it cannot supply.

The purchase page owns the choice, because it owns the membership facts. An account without an active membership lands on the subscription catalog — the page's own content. An account that already holds an active membership is offered the points purchase dialog instead: a second subscription is not what a member whose quota ran out needs, and the points dialog is the same surface the settings wallet card's 购买积分 action opens. A signed-out or failed membership read leaves the catalog in place, so the page is never blocked on a gateway answer.

Navigation is immediate and the read follows: the mode switch happens on the click, and the membership read settles behind the page. The dialog request travels through a small store the page consumes rather than through an argument, because a request that arrives after the page mounted still has to reach it. Closing the dialog, or leaving the mode, clears the request, so a stale one cannot reopen the dialog on a later visit.

The balance notice answers itself in the gesture: it dismisses before opening the page, because the purchase page is a mode of its own and a Modal left standing would cover it. It still defers to an opaque native Platform page the account feature's shared host is showing, since that view covers the document and the notice would be neither visible nor clickable.

## Alternatives considered

**Keep the hosted page and repair its route.** The destination is another product's page. It cannot sell SDKWork subscriptions or Token Bank points, and its route surface is not this repository's to keep in step with the purchase catalog.

**Let the account plugin read membership and decide.** The account plugin bills the DeepSeek platform account; membership and points are SDKWork Membership and Order assets read by the Token Plan plugin's service. The consumer would duplicate those reads, their partial-failure handling, and the mapping from status to a purchasable surface.

**Open the mode from the account plugin and let the page decide on every visit.** A member who came to the page from the rail would then get the points dialog on a visit that was about plans. The request has to come from the gesture that meant "repair my balance".

**Keep the `keepOpen()` hold and follow the page back.** The hold existed because the native page was a full-window overlay that outlived the notice. The purchase page is a mode; retaining the notice would leave a Modal over the page it opened. Dismissing is the correct answer, and a later failure publishes a new notice.

**Render the points dialog from a second seat in the page.** The page already composes the catalog host components (`pointsPurchaseModal`) for the catalog's own hero action; reusing that component keeps one dialog implementation and one wallet figure.

## Consequences

- "去充值" no longer produces the overlay failure state. The two quota gestures behave the same on Desktop and in a browser: both move to the membership page, and both stay available after a sign-out because the page carries its own sign-in.
- The native Platform view now serves usage, the account settings page's own links, and the Desktop onboarding recharge step. Its top-up return re-read stays for those callers; the quota gestures no longer request pages, so they no longer wait for or re-read after one.
- The balance notice no longer retains itself across the gesture and no longer suppresses later quota failures: a failure that arrives while the reader is on the membership page publishes a new notice. The chat-side `keepOpen()` contract remains available to any other entry that needs it.
- A composition that does not load the Token Plan plugin renders the gesture but leaves the app where it is; the account package's Known Limitations records that gap.
- Verification: `membership-purchase.client.spec.ts` covers the page-first membership read and the request store; `token-plan-page.client.spec.tsx` asserts the dialog follows a request, carries the settled wallet figure, and closes; `apply.client.spec.ts` in both packages asserts the provided service, the resolved page inject face, and the injected gestures; `quota-notice.client.spec.tsx`, `quota-notice-hold.client.spec.tsx` and `quota-top-up-action.client.spec.tsx` cover the new gestures, the native-page deferral, the first-snapshot wait and the sign-out paths.

## Related

- [A quota failure row keeps a top-up gesture](../feature/2026-11-23-quota-failure-row-top-up-seat.md) — owns the durable seat; this note owns the destination its gesture uses.
- [The settings menu's points purchase modal](../feature/2026-11-12-settings-menu-points-purchase.md) — the same points dialog the subscribed account is offered here.
