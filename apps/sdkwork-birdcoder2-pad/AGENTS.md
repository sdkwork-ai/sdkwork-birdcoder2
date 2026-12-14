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

<!-- SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->
## OEM Deployment And Release (Progressive Loading)

An OEM/white-label build selects exactly one binding from `etc/oem/oem.catalog.json` and
`etc/oem/<key>/oem.json`. Load the following authority sections only when the current task
touches OEM binding, domain selection, release/packaging, access-token generation, operator
credentials, or deployment. Do not eagerly load them for unrelated work.

1. `../../../sdkwork-specs/OEM_DEPLOYMENT_SPEC.md` §2-§9 — catalog/binding, selection, lifecycle origins,
   surface anchors and set validation.
2. `../../../sdkwork-specs/OEM_SURFACE_CONFIG_SPEC.md` §2-§7 — explicit `--oem-domain`, domain-named
   surface-config sets, build context and artifact readback.
3. `../../../sdkwork-specs/APP_ACCESS_TOKEN_SPEC.md` §2.1, §8 — OEM token matrix and runtime API refresh.
4. `../../../sdkwork-specs/IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2 — domain-isolated local operator profile.
5. `../../../sdkwork-specs/PACKAGING_SPEC.md` §4.0, `../../../sdkwork-specs/RELEASE_SPEC.md` §4, and
   `../../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md` §4 — access-token env hook, artifact identity, and
   release preflight.
6. `../../../sdkwork-specs/SDKWORK_DEPLOY_SPEC.md` §16 — OEM deployment and remote access.
7. `../../../sdkwork-specs/OEM_BRANDING_SPEC.md` — only when installed/desktop brand identity is touched.

Rules (the linked specs remain authoritative):

- Release, package, and public-token generation MUST pass `--oem-domain <domain>` or
  `SDKWORK_OEM_DOMAIN`; the catalog default is never a release input.
- Before building, packaging, creating an image/installer, or deploying, materialize/verify the
  selected domain's build context:
  `node ../../../sdkwork-specs/tools/oem-build-context.mjs --root . --oem-domain <domain>`
  (add `--check` in a read-only gate). This writes the canonical carriers and the
  domain-named OEM env set `etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.<env|json>`.
- The OEM env file is the build input. It carries the selected binding's API base URL, application
  entry base URL, and public application token. Build, package, and deploy MUST use the file for
  the same domain; never build from the canonical default-brand env and rewrite its base URL or
  token after compilation. That pairs another brand's token with the customer IAM and fails with
  `40103 invalid or expired IAM access token`.
- Build and package wrappers MUST accept/forward `--oem-domain <domain>` (or export
  `SDKWORK_OEM_DOMAIN` to every child tool), including `sdkwork-app build`, browser/app builds,
  `bin/apps-build.sh`, `bin/apps-package.sh`, `bin/apps-pkg-installer.sh`, and
  `bin/docker-image.sh build`. A missing domain for an OEM-hosting module fails before output and
  names the OEM env path to use.
- The GitHub packaging entrypoint MUST pass the `oem_domain` input to the reusable
  `sdkwork-package.yml` workflow (falling back to the repository variable
  `SDKWORK_OEM_DOMAIN`). A reusable workflow run for a module with `etc/oem/oem.catalog.json`
  and no domain fails at the release-token preflight.
- Public application tokens are generated locally but require the OEM domain. A signed runtime
  token refresh MUST call the selected binding's `environments.<environment>.iamBaseUrl` at
  `appAccessTokens.create`; a missing local operator fails closed.
- Local operator profiles live only at `~/.sdkwork/iam-bootstrap/<domain>/<profile>.json`;
  issued credential bundles live only at
  `~/.sdkwork/oem/<domain>/<application-code>/credentials/<profile-id>.json`. Never read the
  flat/legacy profile or a sibling domain's credential.
- Packaging of every application architecture/OS runs `../../../sdkwork-specs/tools/release-access-token-hook.mjs`
  (or the reusable workflow's release-token preflight) before build, with anchor enforcement;
  a missing, stale, foreign or placeholder token env file blocks the run.
- Remote deployment for a selected OEM domain uses key-based non-interactive
  `ssh ubuntu@api.<brand.primaryDomain>` (production API role host; tier hosts use
  `api-<tier>.<brand.primaryDomain>`). Never deploy to another OEM's host, prompt for a password,
  or fall back when the key/operator is missing.
- Deployment entrypoints (`bin/apps-deploy.sh`, `bin/docker-deploy.sh`, and the bundle
  `deploy.sh`) MUST require `--oem-domain <domain>` for an OEM-hosting module, verify the built
  artifact/runtime document records that OEM key, binding digest, API origin, and application
  origin (and, for browser artifacts, that the dist embeds the selected OEM env token), and print
  the OEM env configuration paths they verified. A deployment without a domain or with an
  artifact from a sibling/default OEM fails before SSH or mutation.
- The server's default invite-free login (`login_required=false`) never substitutes for the
  domain-local operator credential.

Do not hand-edit this block; edit the owning sync tool or authority spec and rerun:
`node ../../../sdkwork-specs/tools/sync-agent-oem-standard.mjs --root . --apply`.
<!-- /SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->
