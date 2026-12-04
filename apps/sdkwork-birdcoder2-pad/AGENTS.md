# AGENTS.md — sdkwork-birdcoder2-pad

Tablet-first application root of BirdCoder2 (iPadOS and Android tablets).

- Follow `APP_PAD_ARCHITECTURE_SPEC.md` before creating or moving files here.
- Root `src/` stays thin: bootstrap, providers, tablet layout entry, route assembly,
  AuthGate, environment selection, SDK client construction, IAM runtime wiring, host
  adapter registration, and window-class detection.
  Business screens, services, routes, i18n, and state live in `packages/`.
- Package names must carry the `pad` segment: `@sdkwork/birdcoder2-pad-*`,
  `@sdkwork/birdcoder2-pad-console-*`, `@sdkwork/birdcoder2-pad-admin-*`.
- Exactly one tablet host package is allowed: `@sdkwork/birdcoder2-pad-tauri`.
- App/console packages consume app SDKs; only `pad-admin-*` packages (the `backend-admin`
  boundary) may consume backend SDKs.
- Runtime targets are limited to `tablet-ipados` and `tablet-android`. Never declare
  browser, desktop, server, container, Electron, or Capacitor as a pad runtime target.
- All four window classes (`compact`, `medium`, `expanded`, `large`) are supported.
  Never branch layout on device model, user agent, or a fixed orientation.
- Tokens and refresh tokens use the tablet host secure-storage adapter backed by the
  iOS Keychain or Android Keystore. Never persist them in Web storage or plain files.
- Never hand-edit generated release artifacts or commit secrets, tokens, signing keys,
  provisioning profiles, database URLs, or Redis credentials.

<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->
## Tenant Identity Is Server-Resolved (API_SPEC §10, FRONTEND_SPEC §6)

The caller's tenant and organization are resolved by the server from the verified credential.
A client does not choose them.

- A client MUST NOT supply `tenantId`, `organizationId`, `tenant_id`, `organization_id`,
  `X-Tenant-Id`, or an equivalent value to identify **the caller's own** tenant or organization.
  Ordinary business traffic is authenticated by `Authorization` and `Access-Token` alone; the
  server resolves ambient scope from those credentials. Passing the caller's own tenant id is a
  defect even when the server would verify it, because it creates a second tenant authority that
  disagrees across surfaces — a desktop WebView and a browser tab hold separate token stores — and
  then fails closed for reasons unrelated to the request.
- A client MUST NOT decode a JWT to obtain `tenant_id`, `organization_id`, `user_id`, or any
  authorization-bearing claim and send it as request context. A tenant value the server
  *projected* into a session response MAY be read for display, but it is not a credential.
- The only permitted client-supplied tenant and organization ids are **target** ids of an
  administration operation: tenant or organization CRUD, cross-tenant membership, installation or
  application provisioning, or an organization-scoped business resource the caller is explicitly
  authorized to act in. Those operations are `backend-admin` or platform scoped, declare a
  platform/cross-tenant permission, and are verified server-side; a caller lacking the permission
  is rejected with `40301`/`40303`, never silently defaulted to a scope.
- When a client cannot resolve a tenant projection, it MUST still send the request with its
  credential and let the server resolve scope or reject it. A client-side throw before dispatch is
  a defect: it makes routing, account-group selection, and mock accounts unreachable and surfaces
  as "the request was never sent".

Authority: `../../../sdkwork-specs/API_SPEC.md` section 10, `../../../sdkwork-specs/FRONTEND_SPEC.md` section 6.

Verification (from the repository root):

```bash
node ../../../sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace .
node ../../../sdkwork-specs/tools/sync-agent-tenant-identity-standard.mjs --root . --check
```

The first fails when a protected contract declares a current-tenant selector; the second fails
when this block is out of date.
<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->
