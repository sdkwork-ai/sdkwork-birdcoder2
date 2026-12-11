# AGENTS.md — Harness Packages

These package-specific rules supplement the repo-wide [conventions](../AGENTS.md#conventions).

- **Plugin exports:** service packages default-export their service class; function plugins named-export `name` / `inject` / `Config` / `apply` and have no default export. Mixing the forms makes the Loader discard the function plugin's namespace ([postmortem](../docs/postmortem/0001-acp-default-export-drops-inject.md)).
- **Optional services use `ctx.get(name)`.** Reserve `ctx.<name>` for declared injections; the property proxy is topology-sensitive, while strict `ctx.get` reads the global service store ([postmortem](../docs/postmortem/0001-acp-default-export-drops-inject.md)).
- **Product-visible plugins require a non-unit REAL-composition test.** Hand-built `ctx.plugin(...)` suites are insufficient. Boot test-only `cordis.yml` through the Loader and app/process; mock only external services or nondeterministic inputs and assert model-visible, durable, or user-visible output. Keep opt-ins out of shipped defaults. [Policy](../docs/testing.md).
- **Initiator-owned private chains derive, then capture.** Under `ctx.agents.withInitiator()`, recover the Agent at each orchestration entry, derive `agent.session`, and let operation-local helpers close over it. Keep `Agent` and `Session` explicit at lifecycle, session-log, service, authority, worker/process, persistence, and wire interfaces; do not widen a leaf helper from `Session` to `Context` merely to hide a parameter ([rationale](../.agents/notes/implemented/architecture/2026-07-15-agent-initiator-scope.md)).
- **Represent one asynchronous operation with one lifecycle controller or transaction.** Separate readiness, cancellation, disposal, reservation, or sentinel state requires an independent owner or settlement point; otherwise fold it while preserving rollback, callback containment, and quiescence.
- **Design Service Definitions for all current Consumers.** Keep tool-schema, Loader, UI, transport, and provider-specific behavior in the Consumer or provider; do not let one Consumer dictate the service contract ([capability-seam rationale](../.agents/notes/implemented/architecture/2026-06-13-capability-seams.md)). Inverse smell: a public service method with one internal caller — pass a private capability closure instead (`RunCodeBridgeOptions`).
- **Require a current owner and need.** Tie each abstraction, state machine, option, defensive copy, and compatibility path to a current contract or production consumer, and keep behavior in its owning plugin or service.
- **Require evidence for public choices.** Configurability does not justify an unsupported default, public operation set, format, or imported external concept. Use current-consumer evidence or relevant prior art; otherwise require an explicit value or defer the choice.
- **Give shared state an owner.** Hang shared state on a service or instance. A module-level cache, a singleton, a global `WeakMap`, or a `Symbol.for` / `globalThis` / `window.__X__` bypass hides that owner; add no new global `current`, `active`, or `selection` singleton, and derive context from the current scope instead.
- **Keep business rules in their own package.** A runtime, controller, manager, gateway, or API dispatch layer carries generic orchestration; a business branch belongs to an independent package and attaches through a registration surface or projected data ([where new behavior goes](../docs/architecture.md#where-new-behavior-goes)).
- **Write model-facing contracts from the model's perspective.** Prompts, tool schemas, results, and diagnostics contain only task-relevant concepts, not UI, transport, or implementation vocabulary. Pin stable model-visible text verbatim and dynamic behavior through snapshots or end-to-end coverage.
- **Enforce a decision in the operation that makes it.** Schema omission, prompt filtering, facades, wrappers, and listener order are not enforcement when direct or alternate callers can bypass them; test denial through the executor.
- **Publish state only at its commit point.** Emit each notification and update derived state only after the operation succeeds; derive caches, prompts, UI echoes, replay, and query views from one authoritative source.
- **User search follows the [Client search rule](client/AGENTS.md#search-and-filter),** including a Host search that supplies a Client list.
- **LLM provider configuration changes update the [models guide](../docs/user/guide/providers.md)** and its Chinese pair in the same PR, including Models-page behavior, diagnostics, and discovery.
- **Apply bounds to the complete result.** Enforce byte, token, item, and time limits where the complete emitted or retained value, including wrappers and metadata, is known; test tiny and exact limits, oversized single chunks, and multibyte byte limits.
- **Registry contributions prove disposal** through the HMR-safety test required by [testing policy](../docs/testing.md): dispose the fiber and observe removal.
- **Specs run concurrently** in forked workers beside other gate processes. Own each acquired port, path, and child process through teardown; a spec that passes only when run alone is a defect in the spec ([execution model](../docs/testing.md#how-specs-execute)).

[Naming rules](../docs/cookbook/adding-a-package.md#name-the-role-that-exists):

- **Package tsconfig:** extends `tsconfig.base.json` (Client: `tsconfig.base.client.json`), sets `rootDir: src` and `outDir: lib/types`, references workspace dependencies, and registers in one aggregate. Packages with distinct Host and Client compiler faces use `tsconfig.host.json` and `tsconfig.client.json` leaves plus a solution-only root; ordinary two-entry Client plugins do not split ([layout](../docs/development.md#typescript-project-layout)).
- `src/types.ts` contains only types — no runtime code.
- Tests live at package level under `tests/`, not `src/__tests__/`.
- Update package README and JSDoc contracts in the same commit as behavior, and verify them against code with [dsh-prose-standard](../.agents/skills/dsh-prose-standard/SKILL.md). Group READMEs declare subsystem ownership through a canonical English page link or justified [exemption](../scripts/verify-subsystem-pages.ts).
- Package READMEs document model, token, and KV-cache effects using the [canonical Model Experience format](../docs/cookbook/adding-a-package.md#4-write-the-package-readme).
- Package READMEs put durable consumer gaps and non-obvious maintainer constraints under `## Known Limitations and Deferred Work`; ordinary cleanup stays in its TODO or Agent Note. Packages with none use a justified [allowlist entry](../scripts/verify-package-readme-limitations.ts).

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

Authority: `../../sdkwork-specs/API_SPEC.md` section 10, `../../sdkwork-specs/FRONTEND_SPEC.md` section 6.

Verification (from the repository root):

```bash
node ../../sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace .
node ../../sdkwork-specs/tools/sync-agent-tenant-identity-standard.mjs --root . --check
```

The first fails when a protected contract declares a current-tenant selector; the second fails
when this block is out of date.
<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v1 -->
