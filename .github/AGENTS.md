# AGENTS.md — GitHub Actions

Run jobs on Windows runners (`windows-*` labels) under native `pwsh`. Native Windows pull-request jobs live in `ci-windows.yml` and Python pull-request jobs in `ci-python.yml`, so each PR workflow can be re-run independently; their checks feed the required `windows checks passed` and `python checks passed` verdicts, as Linux jobs in `ci.yml` feed `all checks passed`; Wine runs Windows Node on hosted Linux only in `ci-master.yml`. Python runtime CI checks Linux/Windows x64 on pull requests and Linux ARM64 plus both macOS architectures on master pushes; releases retain all five targets ([platform policy](workflows/ci-master.yml)). `ci.yml`, `ci-windows.yml`, and `ci-python.yml` are pull-request-only. Master-only platform checks, Linux/Windows self-hosted standbys, and manual runner benchmarks live in `ci-master.yml`, which listens to master pushes and `workflow_dispatch`, not `pull_request`; separating workflow triggers keeps master-only jobs out of PR check panels. The master standbys validate the self-hosted failover targets; preserve the existing per-platform switches (values `selfhosted` for the in-house standbys and `blacksmith` for Blacksmith's hosted runners) and the Dependabot hosted fallback under the `selfhosted` values ([failover runbook](../.agents/notes/implemented/process/2026-07-26-ci-failover-runbook.md), [archived Blacksmith failover leg note](../.agents/notes/archived/process/2026-09-09-blacksmith-failover-leg.md)).

The manual [Windows packaging workflow](workflows/windows-package.yml) uses the dedicated self-hosted Windows x64 label `dsh-win-package-trial` under native `pwsh`; preserve this routing separately from the automatic CI lanes.

The tagged Desktop release keeps one target table in [desktop-release.yml](workflows/desktop-release.yml) and packages each entry through [desktop-package-target.yml](workflows/desktop-package-target.yml): every target is its own job, so a failure names the target that produced it and "re-run failed jobs" retries that target alone. `resolve` validates the optional `targets` selection against `desktop-build-paths.mjs`; a partial selection is a repackaging and diagnosis tool, because `assemble-github-release.ts` accepts only the complete six-target asset set. Preserve the per-target runner labels and the Windows short build roots — those are the MAX_PATH conversions documented in that table, and `scripts/desktop-release-workflow.spec.ts` pins both.

The merge checks run from three workflows named `Policy`, which run on `pull_request_target` and cover pull requests into master or a `release/dsh-x.y.z` branch, so their definitions come from the base branch, and call the `deepseek-harness-check` action directly: `pr-check-on-head-branch.yml` on pull-request updates gives `Policy / Master Change` and `Policy / Pre-Merge Check`, `pr-check-after-approve.yml` on pull-request updates and submitted or dismissed reviews gives `Policy / Approve Check`, which runs the action's `head-diff` mode so every file changed after a current approval must be allowed by an enforced approval allow rule; it publishes no separate check run, and `pr-check-on-base-branch.yml` on pushes to master or a release branch re-runs the head-branch checks as `Policy / Recheck`. Keep the job names and the workflow name because existing rules and workflow dependencies refer to them. Each job reads its mode from a repository variable: `MERGE_POLICY_MASTER_DIFF`, `MERGE_POLICY_PRE_MERGE`, and `MERGE_POLICY_HEAD_DIFF`, each `off` (skip), `report` (run without failing the job), or `block` (fail the job); a missing value or an unknown one counts as `report`. For `Policy / Approve Check`, `report` keeps the job successful while a failed head-diff check is annotated, and `block` fails the job; whether a failing job blocks merging depends on the repository's required-check configuration. `Policy / Pre-Merge Check` merges the commit `Policy / Master Change` reports, so it runs only after that job and stays off while `MERGE_POLICY_MASTER_DIFF` is `off`; a merge it cannot do and a build that fails both follow its own mode, so `report` warns and skips the build while `block` fails the job. `Policy / Pre-Merge Check` runs `scripts/pre-merge-check.ts` under plain Node with the merged base commit in `BASE_SHA` and knows nothing else about the merged tree: that script checks the released manifests against the root version, installs, rejects upgrade guides added outside the root version's directory, and builds the Host and Client contracts, so change it in one pull request together with the build it orchestrates.


The [weighted-approval machine](workflows/weighted-approval-machine.yml) runs the check action's `review` mode in a separate read-only coverage job without the approval PAT on every non-draft evaluation, then renders its `review_result` Markdown in the status comment. That advisory result never changes the approval decision and publishes no check run; the [approval policy](review-ownership/README.md) owns the comment and approval behavior.

The advisory plugin compatibility workflows `plugin-compat.yml` and `plugin-compat-publish.yml` keep the events, permissions, runners, and secrets here; each job is one call of the `deepseek-harness-check` repository's `plugin-compat` action at `master` with a job command, and the analyzer, its sample, and every step of those jobs live in that repository (`packages/plugin-compat/README.md`). Only the `types` jobs run the pull request's code, with a read-only token. The plugin index URL, its GitLab host, and a read-only GitLab token live in the default-branch-only `plugin-compat-internal` environment and reach only the `internal` job, on the in-house runner; a leading `false` in that job's condition disables it and its publisher. Change an action input in both repositories together; `scripts/ci-workflow.spec.ts` pins the calls.

The manual Desktop publication workflow selects the original successful `package` job attempt independently of `upload-artifact` archival status, then routes each retained build through `DESKTOP_PUBLISH_RUNNERS` to its original machine's unique label. Keep Windows run steps on native PowerShell and Mac run steps on the default POSIX shell; shared entrypoints are Node scripts. The credential-free preparation job selects the deployment Environment. A production package built for nightly and published only to nightly with website upload disabled uses `desktop-production-nightly` without required reviewers. Other production publications use `desktop-production`; test publications use `desktop-test`. Both require reviewers.

`Publish Desktop · Rollout & Website` reuses the same original-machine routing and approval Environments. Its preparation reads retained metadata and initial publication evidence without revalidating package binaries; it does not create release tags. Cache-only recovery validates the prepared website approval digest and upload journal without another Environment approval. Rollout installs only publisher production dependencies in `desktop-rollout` and `website-rollout` checkouts; do not reuse the full-install publication checkouts. Both publication workflows run dependency-free preflights from `apps/desktop-publisher/src`. The required CI verdicts include isolated publisher installation checks: Linux/macOS in `ci.yml`, native Windows in `ci-windows.yml`.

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
