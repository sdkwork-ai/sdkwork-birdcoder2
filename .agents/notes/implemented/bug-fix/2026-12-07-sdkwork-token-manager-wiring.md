# Agent Note: SDKWork client token-manager wiring

Status: implemented

English | [中文](2026-12-07-sdkwork-token-manager-wiring.zh.md)

## Problem

A generated SDKWork app client resolves `Access-Token` only from its `AuthTokenManager` and throws `non-open-api request requires Access-Token before request dispatch` when none is bound. Feature packages construct those clients behind one shared manager, and that manager reaches them through `ctx.sdkworkTokenManager`, the service IAM publishes.

Three gaps let a package ship without it. The package emit project sets `noCheck` because the sibling SDKWork sources cannot be named portably in declarations, so `tsc -b` accepts a call that omits a required `tokenManager`. The package-local `tsconfig.tests.json` drift guard exists but no gate runs it, and many such guards are pre-existing red. Unit tests construct the service with their own manager, so they never exercise the production apply site. Token Plan shipped a three-argument `TokenPlanService` construction against a four-argument service; its catalog, wallet, and purchase reads failed before dispatch. Collections and the model price-group carried the same omission.

## Decision

IAM owns the credential transport and publishes it as `ctx.sdkworkTokenManager`; its `/client` entry declares the `Context` augmentation, so a consumer that imports IAM's client types sees the service. Only IAM writes credentials; credential entry may own pre-login bootstrap managers.

Every SDKWork-backed client package lists `sdkworkTokenManager` in `inject`, reads `ctx.sdkworkTokenManager`, and passes that instance to every generated client and to every service whose constructor or options require `tokenManager`. Token Plan, Collections, and the model price-group follow that rule, and Deploy, Message Center, and About use the shared manager as well: `DeployHost` and `MessageCenterService` take a required `tokenManager`, and the About installation client reads `ctx.sdkworkTokenManager`.

Commerce clients receive the same app-API origin normalization as the account and team clients: a configured `/app/v3/api` suffix is removed before the generated Membership and Order clients are built, so the clients' own path prefix is not doubled.

`scripts/verify-sdkwork-token-manager-wiring.ts` checks the rule syntactically. A package that uses an `AuthTokenManager` must declare the service and read it, and a `new` expression in the apply entry must pass a token manager when its class requires one. The check runs through `pnpm run verify-sdkwork-token-manager-wiring`, `pnpm typecheck`, and `check:architecture`.

`check:architecture` also runs the existing `sdkwork-specs` `check-token-manager-bootstrap-fallback.mjs` gate, which owns the session-manager bootstrap rule. The spec rule was already authoritative; the repository had not been running its checker.

`typecheck:sdkwork-contracts` runs the full `tsconfig.tests.json` guards for IAM and Token Plan, the two green guards. Each covers the generated SDK source its package composes. The Token Plan page no longer supplies a `tierCompare` catalog component: the shared catalog removed that host-components key and draws its own tier comparison without a product mark.

## Alternatives considered

**Keep a private manager per feature.** Deploy, Message Center, and About originally did this. The integration spec requires one manager per session context, and a private manager misses session changes and organization switches. Rejected as the target state; all three now use `ctx.sdkworkTokenManager`.

**Rely on `noCheck` for the emit project.** It is necessary to emit declarations over the sibling closure, but it is not a check. The emit project stays `noCheck`; the no-emit `tsconfig.tests.json` is the gate.

**Run every package's `tsconfig.tests.json` now.** Most are red on missing Context augmentations and older SDK drift, so a gate over all of them would be ignored. The curated green set grows as packages are repaired.

**Keep the Token Plan `tierCompare` override.** The shared `SdkworkSubscriptionCatalogHostComponents` has no `tierCompare` key; a spread hid the excess property and the override was never rendered. Rejected; the dead component and its test are deleted.

## Consequences

- A missing manager or a missing constructor argument fails a local gate instead of reaching a page that cannot read its catalog, wallet, or purchase history.
- The verifier exempts only IAM (which publishes the manager) and credential entry (which owns pre-login bootstrap managers); a new private manager is flagged immediately.
- `pnpm typecheck` grows by two focused no-emit checks over the sibling SDKWork sources.
- The Token Plan page renders the shared tier comparison, including whatever mark policy that shared section owns.

## Related

- [SDKWork client credential wiring](../../../../AGENTS.md#sdkwork-client-credential-wiring-merge-stable-contract)
- [Token Plan](../../../../packages/client/ui-sdkwork-token-plan/README.md)
