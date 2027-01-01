# AGENTS.md — The documentation standard

This file defines document structure, Markdown tiers, writing rules, and `verify-doc-budgets` ceilings. Use [dsh-doc-writing](../.agents/skills/dsh-doc-writing/SKILL.md) for placement and validation, and [dsh-prose-standard](../.agents/skills/dsh-prose-standard/SKILL.md) for required coverage and editorial judgment; the [archived doc-tiers Agent Note](../.agents/notes/archived/process/2026-07-04-doc-tiers-and-budgets.md) records the historical rationale.

## Document structure

These rules apply to human-facing documentation; [Agent Notes](../.agents/notes/README.md) remain outside their scope. A [postmortem](postmortem/README.md) is an incident-scoped reference; chronology records evidence, not a teaching sequence. A document's subject and tree position fix its scope: describe its own subject at appropriate detail and direct children only by purpose, responsibility, and high-level behavior; link to the owning descendant for lower-level detail. Document type does not widen that scope. A reference may be exhaustive only about its own subject. Testing mechanisms, fixtures, and harnesses belong at the lowest owning level; higher documents link there.

Classify every in-scope document as a tutorial or reference. Tutorials follow an ordered path to an outcome and introduce only what each step needs. References define a lookup scope and current behavior without a teaching sequence. Separate substantial tutorial and reference content; label a section when either part is small.

Before writing a tutorial, privately classify the reader's starting knowledge and each concept as beginner, intermediate, or advanced. Establish prerequisites before dependent concepts, increase difficulty gradually, and move unnecessary advanced material to a later tutorial or reference.

Author in this order: locate the document in the tree; set its permitted detail; choose tutorial or reference; for a tutorial, order concepts by prerequisite and difficulty; relocate descendant-owned detail; replace lower-level explanations with links to their owners.

## The tier taxonomy: one home per fact

Each fact has one home: the tier whose job it is; elsewhere, link there.

| Tier | Job | Does NOT belong there |
|---|---|---|
| Root `AGENTS.md` | Standing orders: rules an agent needs in context in every session, one to three lines each, linking its home | Stories, worked examples, situational procedures, anything restated from a linked home |
| Subtree `AGENTS.md` (`packages/`, `docs/`, `.agents/notes/`) | Orders specific to that subtree | Repo-wide rules the root file already carries |
| [architecture.md](architecture.md) | Ordered map: composition, core packages, loop, seams, extension points; read before changing `packages/` | Type definitions (→ subsystems), per-package detail (→ package READMEs), decision rationale (→ Agent Notes), implementation-status annotations |
| [subsystems/](subsystems/README.md) | One reference page per subsystem: type definitions, semantics, and the generated Cordis API | Behavior narration (→ architecture.md) |
| [Agent Notes](../.agents/notes/README.md) | Active decision records: the why, what-was-given-up, and required verification; `implemented/` notes describe shipped reality in present tense | Migration plans, acceptance-task checklists, fixture walkthroughs, and spec-speak ("should…") once the decision has shipped; archived notes are frozen history, never current authority |
| [defensive-patterns/](defensive-patterns/README.md) | Rules this repository enforces in review, split by artifact: one general bug-class page plus per-domain pages | Type definitions and semantics (→ subsystems), decision rationale (→ Agent Notes), design rules for writing code (→ core-guidelines/) |
| [core-guidelines/](core-guidelines/README.md) | Numbered design rules for writing code, one file per area (general, frontend, backend, data exchange, prompt), in the format its rule G.1 defines | Business-domain rules (→ package READMEs, subsystems/, Agent Notes); artifact bug-class checks (→ defensive-patterns/) |
| [postmortem/](postmortem/README.md) | Incident stories — the only tier where war-story narrative belongs | — |
| [Persistence history](persistence-changes/README.md) and [format references](persistence-changes/historical-formats/README.md) | Type-change acknowledgements, release comparisons, and complete historical format schemas | Behavior-only changes; current runtime contracts |
| [cookbook/](cookbook/adding-a-package.md) | Step-by-step how-tos with numbered verify steps | Design rationale (→ the Agent Note each guide links) |
| [user/](user/index.md) | Product-facing guides published by the documentation website | Generated reference tables, contributor procedures, decision history |
| Package README | The per-package contract: config, semantics, limitations, extension points, and [Model Experience](cookbook/adding-a-package.md#4-write-the-package-readme) | JSDoc restatement, generated-catalog restatement (event/tool tables), other packages' concerns |
| [development.md](development.md) | Contributor setup, daily workflow, and a summary of CI; a bilingual pair under the [i18n contract](i18n/README.md) | Runtime/version rationale (→ Agent Notes), check-by-check lists that drift from `package.json` scripts |
| Generated reference: the per-page `cordis-surface` regions in [subsystems/](subsystems/README.md), the [Cordis core API + inherited tier](cordis-api/context.md), [tool-catalog](tool-catalog.md), [config-catalog](config-catalog.md), [persistence-catalog](persistence-catalog.md), [cli-help](cli-help.md) | Exhaustive English sources regenerated from source and freshness-gated; reviewed Chinese counterparts follow the [pairing workflow](i18n/README.md#scope-and-exclusions) | Hand edits to generated English sources or regions; Chinese counterparts update through pairing only |
| Skills (`.agents/skills/`) | Reusable workflows and specialized decision standards | Product and runtime contracts (→ docs or source) |

Placement: bugs → postmortems; rationale → Agent Notes; procedures → cookbooks; type definitions → subsystems; package contracts → READMEs; standing orders → root `AGENTS.md` with a rationale link; artifact-specific review rules → `defensive-patterns/`; design rules for writing code → `core-guidelines/`.

## Writing rules

- **Document current state.** Keep history in commits, PRs, Agent Notes, postmortems, or scoped persistence records. Other prose names live mechanisms, not changes or stack positions. General Session-format prose links [version/status authority](session-format-status.md); retain numbers for version-specific contracts, examples, or evidence.
- **Apply the Agent Note creation criteria.** Mechanical/local edits are exempt, including local UI changes; keep existing owning notes accurate ([scope](../.agents/notes/README.md#when-to-write-one)).
- **One physical line per paragraph** (`verify-md-wrap`): use editor soft-wrap. Code blocks, tables, and list structure keep their formatting; code comments stay under the linter's column limit.
- **Fenced `ts` blocks must compile** (`doc-typecheck`); a pasted type declaration and its original JSDoc use ` ```ts type-equiv `, while a body-stripped public class declaration uses ` ```ts public-api `; register either in the manifest so neither can drift ([mechanics](development.md#documenting-types-verbatim-ts-type-equiv)).
- **The owning [subsystems page](subsystems/README.md) updates in the same change** that reshapes a documented type. `verify-type-equiv` catches drifted pastes, not never-documented new types; a type is documented on its declaring package group's page ([page scoping](../scripts/verify-subsystem-pages.ts)).
- **Pairs update together**: [Terminology-guided](i18n/terminology.md), single-pass active-agent work repositions first-use annotations, preserves untouched prose, and re-records; `dsh-translate-docs` remains user-invoked ([contract](i18n/README.md)).
- **Comments and JSDoc state complete contracts, not reasoning transcripts.** Preserve behavior, failure, timing, ownership, modality, exceptions, consequences, and non-obvious orientation; delete narration, test walkthroughs, review analysis, and code restatement. Keep the local contract and link its rationale. Use [dsh-prose-standard](../.agents/skills/dsh-prose-standard/SKILL.md) for details.
- Write directly: name actors and facts ([reference](../.agents/skills/dsh-prose-standard/SKILL.md)). Reserve `seam` for the defined capability. Name the exact check, type, API, operation, or behavior instead of metaphorical "gate", "vocabulary", or "surface".

## Wordcount Budgets

[scripts/doc-budgets.manifest.json](../scripts/doc-budgets.manifest.json) is the single home for standing-doc targets and ceilings (`{ "target", "ceiling" }`); `pnpm run verify-doc-budgets` rejects over-ceiling, missing, invalid, or unbudgeted `AGENTS.md` files.

When the gate goes red:

1. **Relocate** content that belongs in another tier; leave a one-line link if needed.
2. **Condense** content that belongs here but can be shorter.
3. **Raise** the ceiling only when the words need the space; justify the manifest diff in the PR. A too-low ceiling is a budget bug.

Ceilings are guardrails, not reduction targets. At or below target, retain at least 5% headroom; above target, freeze the ceiling until relocation or condensation brings the document under target. Lower a ceiling only when the document still has room. Other standing docs (such as subsystem pages and cookbooks) are not discovered by this check; review governs their size.
The root `AGENTS.md` manifest ceiling is 9,800: it is the single instruction authority for a continuously merged fork, so its merge-stability contracts cannot move without splitting instruction ownership.

## The slop checklist

Hunt these in any doc; [dsh-doc-writing](../.agents/skills/dsh-doc-writing/SKILL.md) runs this list as an audit:

- Duplicated rules: search a distinctive phrase; keep one home and link the rest.
- History outside its permitted tier: state current facts and link the historical owner.
- Implementation-status annotations in prose or diagrams ("implemented!", "future: …"). Status rots; the repo layout and package manifests carry it.
- Hand-restated catalogs, JSDoc, or inventories of tests, packages, and status when source or a generator is authoritative.
- Reasoning transcripts: step-by-step implementation narration, proof of obvious branches, test walkthroughs, or rejected local alternatives. Keep the resulting contract or durable rationale; delete the path used to derive it.
- Rationale repeated beside sibling methods instead of once at the owning capability or helper.
- Paragraph walls: one paragraph carrying several rules and parenthetical asides. Split it or demote the detail to its home.
- Emphasis inflation: bold, CAPS, or "critically" everywhere means nothing stands out. Reserve emphasis for the clause that changes behavior.
- Spec-speak in `implemented/` Agent Notes: "should", migration plans, acceptance checklists. An implemented Agent Note describes what is, per the [implemented-note instructions](../.agents/notes/implemented/AGENTS.md).

## Repository references

Use relative Markdown links without line numbers for current files and tags or PR numbers for historical references. `verify-md-links` checks local targets and rejects line references. [Reference validation](../scripts/verify-repository-references.ts) rejects hex-letter commit ids and disallowed organization URLs in maintained files; decimal-only tokens are ignored to avoid numeric collisions.

## SDKWORK Soul

Read `../../sdkwork-specs/SOUL.md` before executing tasks in this root. Follow specs before memory, dictionary before context, stop on ambiguity, and evidence before completion.

## SDKWORK Standards

This root follows `../../sdkwork-specs/README.md`, `../../sdkwork-specs/SOUL.md`, and `../../sdkwork-specs/AGENTS_SPEC.md`. Resolve only the task-specific standards selected by the README task matrix or this file; do not copy global standard bodies locally.

Canonical SDKWork specs paths:

- `../../sdkwork-specs/README.md`
- `../../sdkwork-specs/SOUL.md`
- `../../sdkwork-specs/AGENTS_SPEC.md`
- `../../sdkwork-specs/PNPM_SCRIPT_SPEC.md`
- `../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`
- `../../sdkwork-specs/CODE_STYLE_SPEC.md`
- `../../sdkwork-specs/NAMING_SPEC.md`

If these relative paths do not resolve, stop and report the broken workspace layout.

## Application Identity

Read `agent.app.config.json` only when changing application behavior, runtime config, SDK wiring, release metadata, package identity, or app-owned capabilities.

## Local Dictionary Structure

- `AGENTS.md`: agent entrypoint and relative SDKWork spec index.
- `CLAUDE.md`, `GEMINI.md`, `CODEX.md`: compatibility shims pointing to `AGENTS.md`; they must not duplicate rules.
- `agent.app.config.json`: application identity and release metadata.
- `.sdkwork/`, `skills/`: local agent skills, plugins, and workspace metadata; load only for the owning module.
- `specs/`: module-local and repository/application contracts.
- `etc/`: source-controlled deployable-root configuration governed by `../../sdkwork-specs/SOURCE_CONFIG_SPEC.md` when present.
- `docs/`: Canon documentation.
- `sdks/`, `packages/`, `src/`, `scripts/`, language manifests: authored packages, generated SDK output, and thin bootstrap; generated SDK output is generator-owned.

## Spec Resolution Order

Use dynamic progressive loading: read the nearest `AGENTS.md`, load `agent.app.config.json` and local `specs/` only when the task reaches those contracts, then read only the task-selected sections from `../../sdkwork-specs/README.md`. Language-specific specs are on-demand and load only for the touched language/framework.

## Required Specs By Task Type

- Agent/workflow changes: `../../sdkwork-specs/SOUL.md`, `../../sdkwork-specs/AGENTS_SPEC.md`, `../../sdkwork-specs/SDKWORK_WORKSPACE_SPEC.md`, `../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`, `../../sdkwork-specs/TEST_SPEC.md`.
- Package script changes: `../../sdkwork-specs/PNPM_SCRIPT_SPEC.md`, `../../sdkwork-specs/CONFIG_SPEC.md`, `../../sdkwork-specs/TEST_SPEC.md`. Packaging workflow changes: `../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`.
- Any code change: `../../sdkwork-specs/CODE_STYLE_SPEC.md`, `../../sdkwork-specs/NAMING_SPEC.md`, plus only the touched language/framework spec (`../../sdkwork-specs/RUST_CODE_SPEC.md`, `../../sdkwork-specs/JAVA_CODE_SPEC.md`, `../../sdkwork-specs/TYPESCRIPT_CODE_SPEC.md`, `../../sdkwork-specs/DART_CODE_SPEC.md`, `../../sdkwork-specs/FRONTEND_CODE_SPEC.md`); language-specific specs are on-demand.
- Frontend/UI code: `../../sdkwork-specs/FRONTEND_CODE_SPEC.md`, `../../sdkwork-specs/FRONTEND_SPEC.md`, `../../sdkwork-specs/UI_ARCHITECTURE_SPEC.md`, matching architecture-specific UI spec.
- Page-load performance, code splitting, bundle budgets, assets, SSR/edge, delivery security: `../../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/PERFORMANCE_SPEC.md` §4, `../../sdkwork-specs/SECURITY_SPEC.md` §4.
- List/search query, read models, row assembly, pagination: `../../sdkwork-specs/LIST_QUERY_SPEC.md`, `../../sdkwork-specs/PAGINATION_SPEC.md`; verify with `../../sdkwork-specs/tools/check-pagination.mjs` and `../../sdkwork-specs/tools/sync-agent-list-query-standard.mjs`. N+1 row fan-out is forbidden.
- Source configuration (`etc/`): `../../sdkwork-specs/SOURCE_CONFIG_SPEC.md`, `../../sdkwork-specs/CONFIG_SPEC.md`, `../../sdkwork-specs/ENVIRONMENT_SPEC.md`.
- Runtime/deployment/release: `../../sdkwork-specs/CONFIG_SPEC.md`, `../../sdkwork-specs/ENVIRONMENT_SPEC.md`, `../../sdkwork-specs/DEPLOYMENT_SPEC.md`, `../../sdkwork-specs/RELEASE_SPEC.md`, `../../sdkwork-specs/SUPPLY_CHAIN_SECURITY_SPEC.md`, `../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md`.
- Security/auth: `../../sdkwork-specs/IAM_SPEC.md`, `../../sdkwork-specs/IAM_LOGIN_INTEGRATION_SPEC.md`, `../../sdkwork-specs/SECURITY_SPEC.md`, `../../sdkwork-specs/PRIVACY_SPEC.md`.
- User-facing copy/i18n: `../../sdkwork-specs/I18N_SPEC.md`, `../../sdkwork-specs/FRONTEND_SPEC.md`, `../../sdkwork-specs/TEST_SPEC.md`.

## Code Style Rules

Read `../../sdkwork-specs/CODE_STYLE_SPEC.md` and `../../sdkwork-specs/NAMING_SPEC.md` before code changes. Language-specific code specs are on-demand: load `../../sdkwork-specs/RUST_CODE_SPEC.md`, `../../sdkwork-specs/JAVA_CODE_SPEC.md`, `../../sdkwork-specs/TYPESCRIPT_CODE_SPEC.md`, `../../sdkwork-specs/DART_CODE_SPEC.md`, or `../../sdkwork-specs/FRONTEND_CODE_SPEC.md` only for touched files.

## Build, Test, and Verification

Run commands from the owning root unless a command explicitly targets the repository root; use package manifest scripts per `../../sdkwork-specs/PNPM_SCRIPT_SPEC.md`. Record exact commands and outputs before reporting completion. Deletion and defect-recovery rules arrive as tool-owned managed blocks; do not restate them. Source config in `etc/` follows `../../sdkwork-specs/SOURCE_CONFIG_SPEC.md` when present.

## Agent Execution Rules

Use dynamic progressive loading for the current task; treat indexes as discovery, not a startup bundle. Keep `../../sdkwork-specs/SOUL.md` and task-selected standards authoritative; expand context only when evidence exposes a new contract boundary. Language-specific specs are on-demand. Record evidence before reporting completion and keep changes scoped to the owning package, surface, or app root.

## Human Review Rules

Request human review before breaking SDKWork standards, changing public naming, altering security/auth behavior, changing generated SDK ownership, changing database migrations, or changing production release/deployment governance. Surface unresolved spec paths, identity conflicts, or API authority ambiguity instead of guessing.

<!-- SDKWORK-TENANT-IDENTITY-STANDARD: v4 -->
## Tenant And Organization Login Scope Is Server-Resolved (API_SPEC §10.4, IAM_SPEC §5.1)

The caller's login scope, tenant, and organization are resolved by the server from the verified
credential. Two login scopes exist; every protected page and endpoint reachable under a scope
MUST behave correctly for it. An application MAY be organization-only by IAM login policy
(`requiredLoginScope`), enforced server-side rather than by a hard-coded client assumption:

| Login scope | Verified token claims | Resolved `organization_id` | Data rule |
| --- | --- | --- | --- |
| `TENANT` | `login_scope = "TENANT"`, organization absent or `0` | sentinel `0` (tenant-global bucket shared by every user of the tenant) | tenant-global rows (`organization_id = 0`) only; never every organization — except an explicitly declared cross-scope analytics read model (API_SPEC §10.4.1) |
| `ORGANIZATION` | `login_scope = "ORGANIZATION"`, positive `organization_id` bound to tenant/user membership | that organization id | only that organization's rows inside the verified tenant by default; tenant-global `0` rows only through an explicitly declared, allowlisted fallback (API_SPEC §10.4.2); never another organization |

- The verified `auth_token` decides whether this is a `TENANT` or an `ORGANIZATION` login; the
  matching `access_token` MUST carry the same `login_scope`, `organization_id`, `tenant_id`,
  subject, and session. Missing, unsupported, or contradictory claims fail `40103`. Never infer scope
  from the route, host, application mode, membership list, a request field, or a deployment default.
- Server: project the resolved scope once into
  `WebRequestContext.tenancy.organization_id` — `0` for a `TENANT` login and the positive claim
  id for an `ORGANIZATION` login. Every read, write, uniqueness check, join/CTE/subquery, aggregate,
  cache/idempotency/rate-limit key, queue partition, object-storage prefix, audit record, and
  database seed/initialization MUST bind both `tenant_id` and this organization scope. A
  NULL-optional predicate, a widening to all organizations, or an implicit fallback to a
  default organization or the tenant-global bucket is a defect. A target organization id in a
  path/body is a resource identifier
  authorized against the resolved scope, never an ambient selector; mismatches fail `40304`.
- A `TENANT` login is tenant-level isolation, not an unscoped admin credential. An operation
  contractually bound to one non-zero organization MUST reject a `TENANT` request with `40304`
  instead of degrading to tenant-level data or selecting an organization.
- The only exception to the tenant-level sentinel is a read-only analytics operation that the
  owning API contract explicitly declares as a cross-scope read model and registers in
  `API_SPEC.md` §10.4.1. For such an operation a `TENANT` login aggregates every organization
  row of its verified tenant while an `ORGANIZATION` login still binds only its own organization;
  the tenant predicate is always bound and no other operation inherits the exception. Any read or
  write not registered there follows the sentinel rule above.
- Tenant-global sharing and fallback: `organization_id = 0` is the tenant-global bucket shared by
  all users of the verified tenant, not a private scope for a `TENANT` login. An `ORGANIZATION`
  login MUST NOT include `0` rows (`IN (:organization_id, 0)`, `= :organization_id OR = 0`,
  or any equivalent predicate) unless the owning module/API contract explicitly declares the
  fallback in an allowlisted domain under `API_SPEC.md` §10.4.2: payment, storage, SMS, email,
  model pricing, base data, system role catalog. The system role catalog fallback covers only
  platform-defined system role definitions read through an organization-scoped binding; role
  bindings, grants, and assignments never fall back. Routing resources (account groups, upstream
  accounts, credentials, membership, quotas) are never fallback domains. Absence of a declaration
  means no fallback.
- Frontend: when the application login policy permits both scopes, the same page/service MUST work
  in both without sending its own tenant or organization as request context. A client MUST NOT
  decode a JWT to obtain scope, hard-code an organization id, pick the first membership, or append
  the caller's own id to make a request pass. An organization-only application relies on the
  server-enforced IAM login policy and MUST NOT emulate a tenant-level view.
  A server-projected `loginScope`/`organizationId` MAY drive display, copy, and cache namespacing
  only; it is not a credential. On `40304` under `TENANT`, render an honest organization-login-
  required/unavailable state — never silently fall back to tenant-level data, choose an
  organization, or render an empty list as success.
- A tenant/organization switch or a `40304` scope response MUST invalidate organization-derived
  caches and state and use only the newly issued token pair. The same rules apply to app-api,
  backend-api, and open-api credential records.
- The only permitted client-supplied tenant and organization ids are **target** ids of a
  `backend-admin` or platform-scoped administration operation (tenant/organization CRUD,
  cross-tenant membership, installation or application provisioning) verified server-side; a
  caller lacking the permission is rejected with `40301`/`40303`, never defaulted to a scope.
- When the client cannot resolve a tenant projection it MUST still send the request with its
  credential and let the server resolve or reject it. A client-side throw before dispatch is a
  defect.

Authority (load only the section the current task reaches):
`../../sdkwork-specs/API_SPEC.md` §10.4-10.6 (including §10.4.1 and §10.4.2), `../../sdkwork-specs/IAM_SPEC.md` §5.1,
`../../sdkwork-specs/DATABASE_SPEC.md` §16, `../../sdkwork-specs/FRONTEND_SPEC.md` §6.

Verification (from the repository root):

```bash
node ../../sdkwork-specs/tools/check-api-operation-patterns.mjs --workspace .
node ../../sdkwork-specs/tools/check-tenant-isolation-sql.mjs --root .
node ../../sdkwork-specs/tools/sync-agent-tenant-identity-standard.mjs --root . --check
```

The first fails when a protected contract declares a current-tenant selector, the second when an
executable SQL predicate makes tenant/organization scope optional or nullable, and the third when
this block is out of date.
<!-- /SDKWORK-TENANT-IDENTITY-STANDARD: v4 -->

<!-- SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->
## Application Architecture, Page-Load Performance, And Delivery Security

Every client/web application in this module is bound by the SDKWork page-load performance architecture and delivery security standard before any route, page, bundle, asset, SSR/edge, or client-renderer change. High-performance structure is the default at creation time: scaffold the route/service/SDK lazy boundaries, performance contract, and gates before implementing features.

- Authorities: `../../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/PERFORMANCE_SPEC.md` §4, `../../sdkwork-specs/SECURITY_SPEC.md` §4, `../../sdkwork-specs/FRONTEND_CODE_SPEC.md` §6, and the matching root architecture spec (`../../sdkwork-specs/APP_PC_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/APP_H5_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/APP_PAD_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/APP_STATIC_WEB_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/MINI_PROGRAM_APP_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/UNIAPP_APP_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/UNIAPP_X_APP_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/IOS_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/DESKTOP_APP_ARCHITECTURE_SPEC.md`, `../../sdkwork-specs/UNITY_APP_ARCHITECTURE_SPEC.md`).
- **First screen must not download the application**: the initial graph is measured from the built HTML entry (entry script + module preloads + CSS + static import closure). Page-class budgets: `web-desktop` <= 400 KiB JS / 48 KiB CSS / 448 KiB total / 160 KiB largest chunk / 96 assets; `web-mobile` <= 260/40/300/150/64; `transactional` <= 120/10/130/32/32; `static-web` content readable without JS, JS <= 50 KiB, CSS <= 60 KiB, total <= 110 KiB. A home/landing/sign-in/payment first route MUST NOT fetch unrelated feature bundles, admin/console bundles, editors, charts, PDF/office engines, 3D/maps/media players, WASM runtimes, or generated SDKs of other routes.
- **Mandatory code splitting**: every PC/pad/H5/web route is a dynamic `import()`/lazy route boundary; entry and shell modules load only bootstrap, providers, shell layout, router, session/auth, i18n, and theme. Sign-in/registration/OAuth/QR pages are their own lazy boundary only for unauthenticated auth routes, separate from the authenticated shell and auth status/fallback component. Heavy libraries (charts, rich editors/Markdown/syntax highlighters, PDF/office, 3D, maps, media players, QR/barcode, WASM, admin SDKs, feature barrels) MUST load on demand at the point of use. Use narrow subpath/named imports; never `import * as` over large UI/icon barrel packages.
- **Route/service/SDK lazy boundary**: a data-backed route loads its page module, feature service module, and owning generated SDK clients together through a route-scoped lazy service registry/boundary with localized loading and accessible error-with-retry state. Generated SDK clients use memoized lazy getters scoped per session/auth composition (return `null` without importing when the app/backend base URL is unconfigured; release rejected promises for retry). Shells MUST NOT statically import all feature services, construct every admin service at boot, or issue a boot-time `Promise.all` over all generated SDK imports. Optional cross-domain aggregate ports (dashboards/overviews) load only when invoked and contain a lazy chunk failure as that section's limitation. Route/subroute or authorization-scope change resets the lazy boundary/registry so a previous route's service value is never reused.
- **Bundler and asset delivery**: explicit shared vendor chunks (react/router/i18n); lazy route chunks MUST NOT be swept into the entry vendor chunk; no broad `manualChunks` grouping of whole sibling repositories or all auth/admin/app feature directories into one catch-all chunk; preload helper isolated; build fails on static chunk cycles. Production output uses content-hashed assets, `.gz`/`.br` sidecars for payloads >= 1 KiB or declared equivalent edge compression, immutable `/assets/*` cache, revalidated HTML and `no-store`/no-cache runtime env, and no public source maps.
- **HTML boot, SSR, and rendering**: module entry with `crossorigin` + `fetchpriority="high"`, deferred non-critical bootstrap scripts, preload of `/runtime-env.json`, and a minimal loading fallback. SSR/SSG is bounded by timeout/concurrency with a static/CSR fallback; hydration is route/island-bounded. Cache P0 session/current-user/runtime/branding with invalidation on logout/tenant or organization switch/permission change. First-screen fetches are bounded, deduplicated/single-flight, cancellable (`AbortController`), with bounded jittered retries and `429`/`Retry-After` respect. Lists MUST follow `../../sdkwork-specs/LIST_QUERY_SPEC.md`: no per-row query/SDK request fan-out or N+1, constant query/request count per page with batch hydration and owner-module list contracts; server pagination plus virtualisation beyond ~100 rows; no client-side slicing over fully downloaded arrays.
- **Images, media, fonts**: declare intrinsic dimensions/aspect ratio to prevent CLS; lazy-load below the fold; at most one `fetchpriority="high"` LCP image and never lazy-load the LCP image; use responsive modern formats and rendered-size thumbnails; system fonts or self-hosted WOFF2 subsets with `font-display: swap`; no oversized base64 payloads in HTML/entry chunks; icons tree-shaken per icon.
- **High concurrency and scale**: public pages and immutable artifacts are static-first, edge/CDN-cached so browser traffic does not scale origin application replicas. SSR/edge compute is bounded; request-storm amplification is prevented by single-flight refresh/session load, deduplicated mount fetches, bounded backoff/jitter, no unbounded polling. Claiming high-concurrency readiness requires load-test evidence (steady state, >= 3x peak headroom, p95 budgets) and cache-cold client load evidence on the declared device/network baseline.
- **Delivery security**: production edge emits CSP (`default-src 'self'`; `script-src 'self'` without `unsafe-inline`/`eval`; `object-src 'none'`; `base-uri 'self'`; bounded `connect-src`), HSTS, `X-Content-Type-Options: nosniff`, referrer/permissions policy. Only declared HTTPS third-party resources load (non-blocking, SRI + `crossorigin` where supported). Never ship secrets, session/auth/refresh tokens, private endpoints, or public source maps in artifacts; no `eval`/`new Function` in business code. Performance budgets never waive security controls.
- **Cross-architecture defaults** (`../../sdkwork-specs/APP_PERFORMANCE_ARCHITECTURE_SPEC.md` §9): PC/pad/H5 use route lazy + route service/SDK lazy boundaries + named vendor chunks + static cycle guard (H5 also dynamic feature runtime loaders and dedicated framework-free `transactional` entries). Static web puts primary content in HTML with progressive JS only. Flutter uses deferred components/lazy routes, AOT, `--tree-shake-icons`, split debug info, lazy lists and sized images, and no blocking UI-isolate work. Mini programs/uni-app/uni-app x use platform subpackages (root package target <= 1.5 MiB under 2 MiB platform limit, non-startup capabilities in subpackages), lazy component loading, bounded setData, no full-subpackage preload, and per-target contracts. Native Android/iOS/Harmony enable release shrinking, lazy feature modules, virtualised lists, downsampled images, off-main-thread work, and startup/jank evidence. Desktop renderers follow browser budgets with host/local work off the main thread (cold start <= 3 s). Unity uses a minimal boot scene, Addressables/on-demand asset bundles per feature/scene, stripping, and startup/scene-load evidence. Browser and non-browser roots record first-screen/startup evidence in `specs/performance.spec.json`.
- **Project contract and gates**: every client application root (browser and non-browser) records `specs/performance.spec.json` (schema `../../sdkwork-specs/schemas/sdkwork.performance.spec.schema.v1.json`) with architecture-matching entry `kind`, `pageClass`, budgets (non-browser: `firstInteractiveMsP75`/`routeTransitionMs`/`jankFrameRatioPercent`/`coldStartMsP75`/`rootPackageBytesMax`/`startupAssetBytesMax` as applicable), non-empty `lazyBoundaries`, `gateCommand`, and `evidence`, and wires the bundle/startup budget gate into build/verification/release. Scaffold these defaults before feature work. Before completion run:
  - `node ../../sdkwork-specs/tools/check-app-performance-standard.mjs --root .`
  - `node ../../sdkwork-specs/tools/audit-web-app-bundle-budget.mjs --dist <dist-dir> --html <entry.html> --class <page-class>` (add `--no-sidecars` only when the edge compresses dynamically).
- **AGENTS alignment gate**: this block is tool-owned; refresh with `node ../../sdkwork-specs/tools/sync-agent-app-performance-standard.mjs --workspace <workspace-root> --recursive --apply` (or `--root <repo-root> --recursive --apply` for one repository) and verify with `--recursive --check`. Repository/app verification/release automation MUST include the `--check` gate so implementation automatically aligns with the current standard.
- Exceptions follow `../../sdkwork-specs/GOVERNANCE_SPEC.md`; an exception never waives route/service/SDK splitting, forbidden-eager-import rules, delivery security headers, or first-screen limits without a dated removal milestone.
<!-- /SDKWORK-APP-PERFORMANCE-STANDARD: v1 -->

<!-- SDKWORK-LIST-QUERY-STANDARD: v1 -->
## List And Search Pagination

All L2+ list/search APIs and their backing services, repositories, projection/read models, generated SDKs, BFF adapters, and interactive frontend/desktop/mobile lists MUST follow `../../sdkwork-specs/LIST_QUERY_SPEC.md` and `../../sdkwork-specs/PAGINATION_SPEC.md`:

- **Row fan-out / N+1 is strictly forbidden:** serving or rendering a list of `N` rows MUST NOT issue `O(N)` queries, repository calls, external requests, or SDK calls. Never query detail, members, counts, status, usage, or any relation per row or per row-discovered id. Forbidden: backend `for row { repo.get_detail(row.id) }`, ORM lazy relation loads, per-row `COUNT(*)`/aggregate/external calls, BFF per-row module calls, frontend `Promise.all(rows.map(r => client.x.members.list(r.id)))`, and per-row `useEffect`/render fetches. Bounded-concurrency wrappers, semaphores, and cancellable legacy fallbacks do NOT make N+1 compliant.
- **Batch hydration is mandatory:** fetch the page once with store-level filtering/sorting/pagination (`PAGINATION_SPEC.md` §2/§5/§6), then hydrate related fields for the whole page with a constant number of set-based operations independent of row count (`JOIN`, batch `WHERE parent_id = ANY($ids)`, `GROUP BY`/CTE aggregate, or fixed batched lookups keyed by page ids). Preserve page order; a missing relation projects as `[]`/default, never as another per-row query. Nested collections in list items MUST be documented and bounded (`maxItems`), and counts MUST be precomputed in the owner projection.
- **High cohesion, low coupling, owner contract:** the owning independent module owns the list query, tenant/organization scope, authorization, batch hydration, aggregation, projection, and generated SDK DTO. List DTOs MUST expose every field the standard list view renders; if a field is missing, repair the owner module's API/backend/tests and regenerate its SDK — never orchestrate other modules' row-level endpoints from the page, use raw HTTP, mocks, or local business persistence. Row components receive hydrated rows and MUST NOT fetch their own detail/count/relation on mount/render.
- **Pagination and zero-debt wire contract:** standard `SdkWorkListQuery` or `page`/`page_size` or `cursor`/`page_size` per `API_SPEC.md` §14.1; default `page_size` 20, max 200 unless a documented exception exists; output `SdkWorkApiResponse.data.items` + `pageInfo` with `PageInfo.mode` per `API_SPEC.md` §16. No `pageSize`/`limit`/`page_no`/`pageNo`/`per_page`/`size` query aliases, no default `listAll*` on P0/P1 interactive paths, and no client `slice` pagination over full downloads.
- **High performance and concurrency:** query/statement/request count per list page MUST be `O(1)` with respect to row count (a documented constant `K`), never proportional to visible/total rows. Push filtering/sorting/aggregation to SQL or maintained indexes; batch all enrichment; bound nested payload by `page_size × documented bound`; use single-flight/dedupe, cancellation (`AbortSignal`), timeouts, and bounded concurrency only for fixed independent work — never an unbounded `Promise.all` or per-row fan-out. Meet `PERFORMANCE_SPEC.md` p95 budgets and index/plan evidence requirements.
- **Exceptions:** only an explicit single-row user action (detail drawer for one clicked row) or an explicit export/background batch job with progress, cancellation, rate limits, and idempotency may load child data row by row. A time-boxed legacy fallback for an old backend response MUST record owner, window, removal milestone, risk, and monitoring, must not be the default new-list path, and must be removed once the hydrated contract is released. Per-row hydration is NEVER an exception for a normal list page.

Before completing list/search API, repository, read-model, SDK list helper, or page work, run:

```bash
node ../../sdkwork-specs/tools/check-pagination.mjs --workspace <workspace-root>
node ../../sdkwork-specs/tools/sync-agent-list-query-standard.mjs --root . --check
```

Also add repository/service/UI regression tests proving the query or request count for a 1-row page and a many-row page is the same constant, that batch hydration returns every row's related data, and that opening the list never issues per-row detail/member/count requests.

Authority: `../../sdkwork-specs/LIST_QUERY_SPEC.md`, `../../sdkwork-specs/PAGINATION_SPEC.md`, `../../sdkwork-specs/API_SPEC.md` §14.1/§16, `../../sdkwork-specs/DATABASE_SPEC.md` §20.5, `../../sdkwork-specs/WEB_BACKEND_SPEC.md` §12, `../../sdkwork-specs/SDK_SPEC.md` §4.2/§6, `../../sdkwork-specs/FRONTEND_SPEC.md`, `../../sdkwork-specs/APP_SDK_INTEGRATION_SPEC.md` §9, `../../sdkwork-specs/PERFORMANCE_SPEC.md`.
<!-- /SDKWORK-LIST-QUERY-STANDARD: v1 -->

<!-- SDKWORK-DESTRUCTIVE-OPERATION-STANDARD: v1 -->
## Destructive Operation Safety

Authority: `../../sdkwork-specs/DESTRUCTIVE_OPERATION_SPEC.md`.

Deletion must be explicit, enumerated, and reviewable. Deleting by pattern instead of by named
path is forbidden. Wildcards are for read-only commands only.

- `git rm -r`, `git rm` over a directory or pattern, and `git clean -f`/`-fd`/`-fdx` are
  FORBIDDEN. A recursive `git rm` stages many deletions in one index transaction; if the process
  is interrupted (SIGTERM, timeout, sandbox kill, crash) entries are already gone from disk while
  the index is only half-written, which is silent non-atomic mass data loss.
- Delete tracked files with `rm <exact/path>` on each named path, let `git status --short`
  record the `D` entries, then stage only the enumerated paths. Commit the deletion separately
  from functional changes.
- Shell and script deletion by wildcard is FORBIDDEN: `rm -rf`/`rm -r`/`rm -f` with
  `*`/`**`/`?`/`[...]`/brace expansion, `find ... -delete`, `find ... -exec rm`,
  `find ... | xargs rm`, `for f in *; do rm ...`, `del /S /Q`, `rd /S /Q`,
  `Remove-Item -Recurse -Force` on a glob, `shutil.rmtree`, `fs.rm(dir, { recursive: true })`,
  and `rimraf` over a glob.
- A deletion MUST NOT be combined in one shell invocation with a build, install, network, or
  publish step, and MUST NOT derive its targets from an unvalidated argument, environment
  variable, or configuration value.
- Permitted narrow deletion: `rm <exact/path>`; a short literal path list owned by the tool that
  declares it; the module's own generated artifacts through its owning tool
  (`pnpm clean`, `cargo clean`) per `CODE_STYLE_SPEC.md` §7; and
  `git restore --worktree --source=HEAD -- <exact paths>`.
- Required sequence before any deletion: enumerate exact paths; confirm every path resolves inside
  the active repository or module root; classify tracked/generated/cached/unknown; prefer `rm`
  plus tracked `git status`; delete in batches of 20 or fewer with a status check between
  batches; report the removed paths and the authorizing decision.
- Request explicit human confirmation before deleting any git-tracked path, any directory tree,
  any path resolving outside the active repository root, or more than 20 paths.
- Recovery after an accidental mass deletion: clear a stale `.git/index.lock`, write the path
  list to a file INSIDE the repository (never `/tmp` on Windows, where the Git Bash path space
  and the native tool path space disagree), and run a single
  `git restore --worktree --pathspec-from-file=<repo-relative-list>`. Never loop one
  version-control call per path; the same termination cause interrupts the loop part-way.

Verification (from the repository root):

```bash
node ../../sdkwork-specs/tools/sync-agent-destructive-operation-standard.mjs --root . --check
```
<!-- /SDKWORK-DESTRUCTIVE-OPERATION-STANDARD: v1 -->

<!-- SDKWORK-ROLLBACK-RESTRICTION-STANDARD: v1 -->
## Rollback Restriction And Fix-Forward Discipline

Authority: `../../sdkwork-specs/ROLLBACK_RESTRICTION_SPEC.md`.

Errors are fixed forward. Version-control history is never rewound to make an error disappear.

- A rollback is any operation that moves a ref, resets the index or the working tree to an earlier
  state, discards uncommitted or committed work, or rewrites published history. It is FORBIDDEN as
  the remedy for a defect — a build failure, a type error, a lint failure, a failing test, a merge
  conflict, a runtime regression, a bad refactor, or an unclear diff. Repair forward instead, by
  adding, editing, or restoring content through a new commit.
- FORBIDDEN by an agent or a human-issued command: `git reset --hard` in any form;
  `git reset --merge`/`--keep`; `git reset <ref>` that discards staged or working-tree content;
  `git checkout -f`, `git switch -f`, `git restore --source=<ref> --worktree .`;
  `git revert` as a reflex error remedy; `git stash drop`/`clear` and `git stash pop` over a
  conflict; `git branch -D` on a branch with unmerged work; `git update-ref -d` and direct
  `.git/refs/` edits; `git reflog expire`, `git gc --prune=now`, `git prune`;
  `git commit --amend` over a pushed commit; `git rebase`, `git rebase -i`, `git rebase --onto`;
  `git filter-branch`; `git push --force`, `git push --force-with-lease`, and
  `git push --delete`.
- A rollback is never inferred from context or tone. "Fix it", "it's broken", "this is a mess",
  "start over", "just revert it", and "退回" are not rollback instructions. If the intent is
  ambiguous, STOP and ask — including whether the instruction means to discard work or to restore
  lost work, because that distinction decides the permissible operation.
- Discarding work requires a separate, explicit, human-issued instruction that names the operation,
  the target ref, the discarded span, and the reason, and that acknowledges the loss. The
  authorization must be quoted in the commit message. A standing authorization is not accepted.
- Recovery is ADDITIVE: `git restore --worktree --source=<ref> -- <exact paths>`, or
  `git checkout <good-ref> --pathspec-from-file=<repo-relative-list>` with the list written inside
  the repository. The pathspec must be an explicit enumerated list — never a directory, glob, brace
  expansion, or the repository root — and a restore is never combined with a build, install,
  publish, or commit step in the same shell invocation.
- Before a bulk restore: commit any local modification as a checkpoint; create a backup branch AND a
  tag AND a patch file and verify they point at the pre-restore state; produce a written
  three-snapshot blob comparison (damaged revision vs its parent vs the candidate older snapshot)
  that separates REPLACED files from files the damaged revision legitimately AUTHORED; restore the
  relative complement, not the whole tree; and keep the files the damaged revision added.
- Never treat a local tracking ref as evidence about a remote. Confirm with
  `git ls-remote <remote> <branch>` and record the returned object id.
- After a restore, verify by content hash rather than by reading files, re-run the gates that cover
  the restored surface, and classify each remaining failure as caused-by-the-restore or
  pre-existing. A pre-existing claim must be proven by showing the same failure at the prior
  revision with `git show <ref>:<path>`, not reasoned about. Fix forward. Never un-restore.
- Never bypass a hook, signature, or gate with `--force`, `--no-verify`, or `--no-gpg-sign` to
  land a repair.

Verification (from the repository root):

```bash
node ../../sdkwork-specs/tools/sync-agent-rollback-restriction-standard.mjs --root . --check
```
<!-- /SDKWORK-ROLLBACK-RESTRICTION-STANDARD: v1 -->

<!-- SDKWORK-MAIN-BRANCH-STANDARD: v1 -->
## Main-Branch Development

Authority: `../../sdkwork-specs/REPOSITORY_BASELINE_SPEC.md` section 1.

Development happens on `main`. Everything authored in this repository is committed onto `main`.

- A working tree that receives authored content MUST have `main` checked out as its current branch
  for the whole time that work is in progress. Commit onto `main` directly; do not commit onto a
  branch a later merge is expected to bring in.
- A detached HEAD MUST NOT be used as a development venue. A commit created while HEAD is detached
  from every branch is reachable only through the reflog — absent from every branch history, from a
  fresh `git clone` of this repository, and from every other working tree — so the work it carries
  is one `git gc` away from being unrecoverable. Do not check out a bare commit, a tag, or an older
  ref in order to "get a clean starting point" and commit there.
- A side branch MUST NOT be used as a development venue either. There is no long-lived feature,
  release, maintenance, or personal branch, and this repository MUST NOT accumulate local commits
  that `main` cannot reach: making them findable would then depend on a merge that may never happen.
- A checkout off `main` is legitimate only while it stays read-only — a dependency or SDK pinned to
  an explicit commit, a release artifact checkout, or a bisect. No authored change is committed there.
- A working tree found detached, or on a branch other than `main`, with work in it is a STOP, not a
  cleanup. Do not move refs, do not rewrite history, and do not discard the commits. Report the
  branch, the commits, and the state, and let a human decide: moving commits onto `main` and
  discarding work are both governed by `../../sdkwork-specs/DESTRUCTIVE_OPERATION_SPEC.md` and
  `../../sdkwork-specs/ROLLBACK_RESTRICTION_SPEC.md`.

Verification (from the repository root):

```bash
node ../../sdkwork-specs/tools/audit-repository-baseline.mjs --root . --only branch-main
node ../../sdkwork-specs/tools/sync-agent-main-branch-standard.mjs --root . --check
```

The first fails when the current branch is anything other than `main`, and reports a detached HEAD
as `detached`. The second fails when this block is out of date.
<!-- /SDKWORK-MAIN-BRANCH-STANDARD: v1 -->

<!-- SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->
## OEM Deployment And Release (Progressive Loading)

An OEM/white-label build selects exactly one binding from `etc/oem/oem.catalog.json` and
`etc/oem/<key>/oem.json` by its registrable domain. `--oem-domain <domain>` and
`SDKWORK_OEM_DOMAIN` are the only OEM selection inputs on every user-facing entrypoint
(authoring, development, build, registration, gates, and deployment). The binding key and the
recorded `SDKWORK_OEM` value are provenance, never selectors; there is no `--oem <key>` alias.
Load the following authority sections only when the current task touches OEM binding, domain
selection, release/packaging, access-token generation, operator credentials, or deployment.
Do not eagerly load them for unrelated work.

1. `../../sdkwork-specs/OEM_DEPLOYMENT_SPEC.md` §2-§9 — catalog/binding, selection, lifecycle origins,
   surface anchors and set validation.
2. `../../sdkwork-specs/OEM_SURFACE_CONFIG_SPEC.md` §2-§7 — explicit `--oem-domain`, domain-named
   surface-config sets, build context and artifact readback.
3. `../../sdkwork-specs/APP_ACCESS_TOKEN_SPEC.md` §2.1, §8 — OEM token matrix and runtime API refresh.
4. `../../sdkwork-specs/IAM_APPLICATION_BOOTSTRAP_SPEC.md` §5.2 — domain-isolated local operator profile.
5. `../../sdkwork-specs/PACKAGING_SPEC.md` §4.0, `../../sdkwork-specs/RELEASE_SPEC.md` §4, and
   `../../sdkwork-specs/GITHUB_WORKFLOW_SPEC.md` §4 — access-token env hook, artifact identity, and
   release preflight.
6. `../../sdkwork-specs/SDKWORK_DEPLOY_SPEC.md` §16 — OEM deployment and remote access.
7. `../../sdkwork-specs/OEM_BRANDING_SPEC.md` — only when installed/desktop brand identity is touched.

Rules (the linked specs remain authoritative):

- Every OEM-resolving entrypoint MUST accept `--oem-domain <domain>` or
  `SDKWORK_OEM_DOMAIN` and MUST NOT accept a binding key as a selection (no `--oem <key>`
  compatibility alias and no selection from a recorded `SDKWORK_OEM` value). Release, package,
  and public-token generation MUST pass the domain explicitly; the catalog default is never a
  release input.
- For a client architecture build, materialize/verify the selected domain's build context:
  `node ../../sdkwork-specs/tools/oem-build-context.mjs --root . --oem-domain <domain>`
  (add `--check` in a read-only gate). This writes the canonical carriers and the
  domain-named OEM env set `etc/oem/<key>/config/<domain>/<domain>.<surfaceId>.<profileId>.<env|json>`.
- For a server/container release, do not switch OEMs by rewriting tracked topology carriers. Use
  `oem-release-env.mjs --root . --oem-domain <domain>` to render binding-owned runtime env into
  isolated package inputs and run the binding gate with `--release-context`. The canonical
  container image is OEM-neutral; the domain-isolated install bundle carries and verifies the OEM
  identity.
- OEM-hosting container modules expose one idempotent release command:
  `bin/docker-release.sh --environment <env> --oem-domain <domain> [--version <v>] --yes`.
  The explicit domain selects one binding for preflight, image/package identity, backup, deploy,
  and health verification. Repeated execution for the same healthy identity reuses verified
  artifacts and is a no-op; mismatched source/OEM under an existing tag fails closed.
- OEM container pre-change backups contain Docker installer packages only, with no database dump
  or runtime volume archive, and retain the newest five verified packages.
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
- Packaging of every application architecture/OS runs `../../sdkwork-specs/tools/release-access-token-hook.mjs`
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
`node ../../sdkwork-specs/tools/sync-agent-oem-standard.mjs --root . --apply`.
<!-- /SDKWORK-OEM-DEPLOYMENT-STANDARD: v1 -->

<!-- SDKWORK-SINGLE-WORKSPACE-SCHEMA-STANDARD: v1 -->
## Single Workspace Schema Contract

Authority: `../../sdkwork-specs/DATABASE_SPEC.md` §3.3 and
`../../sdkwork-specs/DATABASE_FRAMEWORK_SPEC.md` §4.1.1, §7.4.

One deployed SDKWork workspace has one authoritative PostgreSQL database and exactly one active
business schema, whose name equals the database name. All bundled modules in that workspace share
that one schema.

- Request code, repositories, services, handlers, and workers MUST consume the current schema
  directly. They MUST NOT probe `pg_attribute`, `information_schema`, `to_regclass`, migration
  history, or equivalent metadata to choose between old and new schema generations.
- Cross-schema compatibility branches, legacy/mirror schemas, and per-request schema fallback are
  forbidden. `public` is not an alternate application schema; production keeps
  `SDKWORK_DATABASE_SCHEMA_FALLBACK_PUBLIC=false`.
- Repository SQL that references a new column, table, index, constraint, function, or type MUST
  land with the reviewed forward migration, the matching baseline end state, and the materialized
  database contract in the same change.
- Existing deployments converge only through ordered forward migrations. Fresh installs use the
  committed baseline, which MUST express the same end state as the migration chain.
- A missing or stale schema object is a migration/deployment defect. Startup and readiness MUST
  fail closed before serving traffic; request paths MUST NOT turn it into per-request 500/503
  errors or silently skip the missing SQL.
- Repository and migration tests MUST provision their schema from committed baseline and
  migration assets. Ad hoc production-column patches inside tests are forbidden because they hide
  missing migrations.
- Cross-application data access MUST use the owner's HTTP, SDK, RPC, or event contract rather
  than reading another application's database or schema.

Verification (from the repository root):

```bash
node ../../sdkwork-specs/tools/sync-agent-single-schema-standard.mjs --root . --check
```
<!-- /SDKWORK-SINGLE-WORKSPACE-SCHEMA-STANDARD: v1 -->

<!-- SDKWORK-OPEN-LIBS-STANDARD: v1 -->
## Open Platform Integration

Third-party open platform work: OAuth/OIDC and social login, mini programs, official accounts/open-platform authorization, payments, cloud, messaging, storage, open APIs, webhooks, and media — MUST follow `../../sdkwork-specs/OPEN_LIBS_SPEC.md`.

- Provider protocol definitions, endpoints/metadata, signing, cryptography, token exchange, userinfo parsing, and webhook verification live in `sdkwork-open-libs`; this repository MUST NOT reimplement them or call provider endpoints directly.
- Load `OPEN_LIBS_SPEC.md` only when the task reaches a third-party integration boundary, then load only the consumed capability crate/facade rules. Do not add provider endpoints to this block or AGENTS.md.
- Before completing such work, run `node ../../sdkwork-specs/tools/check-open-libs-standard.mjs --root .`. A migration gap requires an entry in `specs/open-libs-exceptions.json` with owner and expiry.

Authority: `../../sdkwork-specs/OPEN_LIBS_SPEC.md`.
<!-- /SDKWORK-OPEN-LIBS-STANDARD: v1 -->
