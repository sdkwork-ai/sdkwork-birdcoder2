# Agent Note: sign in to browse the market catalogs

Status: implemented

English | [中文](2026-11-29-market-sign-in-gate.zh.md)

## Problem

Opening the market while signed out showed the gateway's own sentence — `app-api and backend-api requests require Authorization: Bearer <auth_token>` — instead of a way to sign in. The four cloud tabs (插件, 专家, 技能, 连接器) each decided "can this host call app-api" from `MarketsHostRenderSnapshot.authenticated`, and that flag was true whenever a session snapshot existed at all. A deployment that only carries the environment's static application token therefore counted as authenticated: the tab mounted its catalog, every request was rejected for the missing user bearer, and the rejection was rendered as catalog copy. An expired or revoked IAM session took the same path, because the gate is evaluated once at mount.

## Decision

The gate now asks for a **user bearer**, not for a credential of any kind. `authenticated` is computed from the IAM session's `authToken`/`accessToken`; the static application token still travels on the session snapshot for the embedded surfaces, because it is the application credential, but it no longer satisfies the gate on its own. A host that only holds it sees the shared sign-in face, whose copy already names all four catalogs, instead of a tab that cannot load.

A rejection after the gate passed is the same answer. The two catalogs this page loads itself (专家 and 技能) report a credential failure through `isAuthRequiredFailure` — a 401, or the gateway's `require Authorization: Bearer <auth_token>` / `missing-auth-token` wording — and mount the sign-in face instead of a failure line, so an expired token does not degrade into an error page.

The gesture is the modal entry. `requestSignIn` prefers the IAM face's `openSignInOverlay`, which raises the login surface over the market and returns to the tab afterwards; it also does not short-circuit on a session that merely exists. `openSignIn` remains the fallback for a face without the overlay, and the settings-menu presentation rule stays its own setting.

## Alternatives considered

- **Keep the static token as authentication and suppress the error.** The catalogs would render an empty or permanently retrying page; the gateway rejection is not a network problem and cannot be retried into success.
- **Let each catalog build its own sign-in prompt.** Four copies of the same surface, four copies of the detection, and the connector tab renders a framed page this package cannot inspect — one shared gate plus the shared face is the only version that reaches every tab.
- **Treat every request failure as a sign-in prompt.** A 500 or a network drop would send a signed-in reader to a login form that cannot help.
- **Gate inside the pages instead of the surface.** The pages render under the surface's key; promoting from the surface keeps the page's own failure state out of the user's way and remounts the catalog after login with no extra state.

## Consequences

- A deployment with only `SDKWORK_ACCESS_TOKEN` now shows the sign-in face on all four market tabs. That is the correct product answer — app-api requires the user bearer — but it is a visible change for such deployments.
- The failure promotion only covers the catalogs this package loads itself. The embedded App Store pages (连接器, and the marketplace inside 插件) still rely on the mount-time gate; an expired token there is handled by those pages, not here.
- The sign-in face is the existing `MarketsAuthSurface`; its copy is unchanged and already names plugins, experts, skills and connectors, so no new locale keys were needed.
- Verification: `packages/client/ui-sdkwork-markets/tests/markets-auth.client.spec.ts` covers the detector and the bearer test; `markets-host.client.spec.ts` asserts the gate for all four tabs, the modal gesture and its fallback, and that a static-token host is unauthenticated; both catalog component specs assert that a credential rejection reaches `onAuthRequired` without rendering the gateway's sentence. The package suite is 277 tests across 21 files.
