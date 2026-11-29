# Release readiness and promotion gates

Read this before planning a first launch, moving an application between
lifecycle tiers, or deciding whether an application is live. It is the launch
checklist behind the skill's Workflow; it does not replace the platform's own
approval surface.

## Tier gates

| Tier | Purpose | Minimum evidence before the next tier |
|---|---|---|
| `development` | per-change iteration | a registered application, a successful deployment, a readable log |
| `test` | integration and regression | versioned release, artifact digest, green smoke checks, no open blocker |
| `staging` | production-like rehearsal | production-like environment values, custom domain/TLS verified, health checks green, rollback rehearsed |
| `demo` | stable customer demonstration | pinned version, verified domain, no unverified custom hostname |
| `production` | public launch | explicit user approval, release window agreed, rollback target identified, monitoring owner named |

Do not skip a tier silently. A request that names `production` directly is the
user's call only when they explicitly ask for production; otherwise publish the
tier the request or manifest selects.

## Pre-release checklist

- manifest passes `scripts/preflight.mjs`; the type card resolves;
- the build is the reviewed build, its output exists, and the artifact digest is
  recorded;
- the semantic version is new (never reuse a released version);
- release notes state what changed;
- environment variables, secrets, database profiles and migrations are prepared
  in the target tier (console operations, never conversation arguments);
- the target hostname is known: default hostnames need no DNS, custom hostnames
  must be `VERIFIED` and `ACTIVE` with TLS issued by the platform edge;
- a health endpoint or smoke URL exists and its expected result is known;
- the previous deployment id is recorded as the rollback target;
- for production, the user has approved the exact application, tier and version.

A checklist item that is unknown is a reason to stop and ask, not a reason to
invent a value.

## Post-release verification

1. Read the deployment status back; `PENDING`/accepted is not serving, while
   `ACTIVE`/`SUCCEEDED` is. A deployment can complete after the publish returns.
2. Run the declared health check or smoke request against the verified hostname.
3. Read the custom hostname's binding and DNS verification status; a deployment
   does not prove either.
4. Read the latest deployment's logs and the app panel's observation view.
5. Keep the previous deployment id; it is the rollback reference.
6. Watch the agreed window before calling the release stable; a later status
   change is a re-read, not a new publish.

Never report "live" from a release id or a card alone. The evidence set is:
application + environment, release version/id/status, deployment id/status/
timeline, hostname binding/verification, health result.

## Promotion and approval

- A promotion moves an existing immutable release to another tier; it creates a
  new deployment and never rebuilds the artifact.
- The target tier must have an active environment row; declare or activate it in
  the console when the platform reports `ENVIRONMENT: PENDING`.
- Production promotion usually requires an approval. Respect the platform's
  approval outcome; never bypass it by creating a deployment in another way.
- Channels (`channels.create`, `channels.rollouts.list`) and environment
  promotions (`appEnvironmentPromotions.create`) are console operations; report
  them as such instead of approximating them in the conversation.
- A production rollback uses the same approval path as a production deployment.

## Rollout strategy

- `IMMEDIATE` serves the deployment at once; it is the default for a
  low-risk tier.
- `PERCENTAGE` serves a 1–100 share of traffic. Treat it as a canary: verify
  health and logs before raising the share. Raising the share is another
  deployment of the same release, not an edit of the finished one.
- `MANUAL_APPROVAL` holds the deployment until the platform records approval.
  Do not report it as serving while it is pending.
- Report the strategy and share with the deployment; a 10% canary is not a
  completed production launch.
- A rollout that needs a rollback follows the same release-deployment path;
  do not mutate the percentage in place outside the platform.

## Rollback readiness

- The previous deployment id is the reference; a rollback is a **new deployment
  of the older release**, not a mutation.
- Rehearse the rollback path in staging when the application changes its data
  schema or hostname.
- After a rollback, verify the deployment status, the serving hostname and the
  health endpoint again, and report both the deployment id and the restored
  release version.

## Stop rules

- Stop at the first failed stage; preserve every id returned before it.
- Do not retry the same failed inputs; change the one thing the stage names.
- Do not claim a production launch from a pending deployment, an unverified
  custom domain, or a release record without a deployment.
