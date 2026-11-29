# Agent Note: Deploy from the conversation

Status: implemented

English | [中文](2026-11-24-deploy-from-conversation.zh.md)

## Problem

The deploy plugin's publish flows were all UI surfaces: the user opened the app library or a session
row menu and filled a dialog. The conversation could describe a deploy but never run one, so "deploy
this and publish it" ended with the user doing the last step by hand. The deployment API needs the
signed-in IAM session, which is per-browser state; a Host process cannot call it, and the public
application access token is rejected for user-owned writes. Showing the site after a publish was
also impossible: nothing recorded the site facts anywhere the transcript could read.

## Decision

The conversation lifecycle is a Host tool that relays to the client, plus a client executor with a
create path and a publish path, result cards and a right-Sidebar app panel.

- `@deepseek-ai/dsh-tool-sdkwork-deploy` registers the model-facing `sdkwork_deploy_app` tool. Its
  `action` selects the operation: `create` registers the application, its platform target and the
  project linkage without building or publishing; `publish` (the default) runs the artifact-to-
  deployment path. The tool validates the arguments, dispatches the scoped
  `sdkwork-deploy/request` waterfall, and returns the app or site facts or the stopping stage and
  code. It owns no credentials and no layout.
- `sdkwork-deploy/request` is a forwarded waterfall in `@deepseek-ai/dsh-api-remotes`, so the Host
  event reaches the connected Browser Client that carries the same Agent. The client answers it with
  `ui-sdkwork-deploy`'s executor. The `create` path reads the manifest's draft, creates the
  application record with the requested default environment (`development` when unspecified),
  registers the platform target for the type card, writes the project linkage, declares and
  activates the environment row, and reads the application and its derived readiness back. A stable
  idempotency key per app key and tier makes a retry replay the existing application; an application
  the manifest already records is read back and has its target and environment ensured, never
  duplicated. The `publish` path runs sign-in gate, project read, application resolution or
  creation, build-output resolution, packaging, next version, platform target, the four-stage
  `createDeployApplicationPublisher` call, source recording, a deployment read-back and the site
  read; it ensures the deployment's environment is active before creating the deployment. The
  request may override the artifact form, platform target and deployment kind/target, so a
  publishing form the manifest does not describe (a store submission, an OTA drop, a container
  rollout) is expressible without a second flow. The result reports the previous deployment id as
  the rollback reference and the signed-in account that ran the operation. A headless Session
  answers `NO_CLIENT`; a signed-out client answers `signedOut` and opens the app's sign-in surface. Authentication has two carriers for the same IAM account: the BirdCoder browser session used here (the skill stores no credentials), and the portable sdkwork-app-deployments CLI session under `~/.sdkwork/agent-skills/` for Codex, Claude Code, WorkBuddy, terminal and CI hosts. The CLI refreshes its saved session within 60 seconds of expiry and never retries a 401 as a transport error.
- The tool records the structured result as presentation metadata, and the client registers a
  `tool.call.toolview` card under the tool's name. A `create` result renders one compact row: the
  application's cover image (manifest preview, else screenshot, else icon), name, type, environment,
  lifecycle status and a linkage warning when the manifest write failed. A `publish` result renders
  the published site with its cover image, copy control and panel affordance, or the reported
  failure; the card shows the canonical hostname, or the platform's default `<label>.app.<suffix>`
  (marked `domainDefault`) before a binding is read. Selecting either card calls
  `ctx.sidebarRight.openContent('sdkwork-deploy-site', { site }, { key: appId })`, where a create
  card synthesizes the site facts from the application it registered.
- The `sdkwork-deploy-site` tab type renders the app panel: header, observation metrics and health
  checks, application/hostnames/platform targets, deployment and release history, and the latest
  deployment's log facts. The panel re-reads the live dashboard through the same host adapter on
  open and on refresh, so it is the application details page before the first deployment exists.
- One product skill ships in the builtin skill catalog (mirrored at `.agents/skills/` and named by
  both scene projections). `birdcoder-app-deploy` owns the whole lifecycle: read the existing
  registration, author or repair the spec-conformant `agent.app.config.json` (progressive detail in
  `references/app-creation.md`), run the preflight, register the application with
  `action: "create"`, build, choose the tier and form, publish, verify, update and roll back. A
  registration-only request stops after the created application; every other request continues into
  publish. The skill loads progressively: `SKILL.md` carries the workflow and a table of the
  references it opens only when the task needs them (`app-creation.md`, `lifecycle.md`, `release-readiness.md`,
  `app-standards.md`, `deployment-targets.md`, `troubleshooting.md`, and the six distilled
  `standards/` contracts), plus `scripts/preflight.mjs` (offline manifest/build checker),
  `scripts/standards.mjs` (checkout or bundled resolution) and `scripts/selfcheck.mjs` (package
  completeness). The package ships `skill.manifest.json` and
  `references/standards.lock.json`, so it works on a machine without a `sdkwork-specs` checkout and
  proves its own completeness; see
  [portable skill packages](../architecture/2026-11-24-portable-skill-packages.md).

## Related

- The UI publish entry, its app linkage and its dialogs stay owned by
  [the project publish entry note](2026-10-23-project-publish-entry-and-canonical-app-linkage.md);
  this note adds the conversation path beside them.

## Alternatives considered

- **Open the existing publish dialog from the conversation.** Rejected: the dialog's selection
  steps are the work the request asked the agent to do, and the result never reaches the transcript
  as a site the panel can open.
- **Publish from the Host with an operator credential.** Rejected: the deploy API rejects the
  public application token for user-owned writes, and `DeployHost` derives its dual-token clients
  from the IAM session that only the browser holds. A host-side path would need a second credential
  contract that the product does not have.
- **Rewrite the publish sequence in a second implementation.** Rejected: the composed
  `createDeployApplicationPublisher` already runs upload, artifact, release and deployment in one
  order with idempotency keys, and `packScaffoldApp` already packs bounded project bytes with
  sensitive-file exclusion. The conversation executor composes those instead of copying them.
- **Put the skill at the repository root `skills/`.** Rejected: the user Workspace is never this
  repository, so a checkout-local directory cannot serve the product's conversations. The builtin
  catalog is the shipped container; the root `skills/` location is for repository-wide maintenance
  workflows, which this is not.

## Consequences

The capability requires a connected, signed-in Browser Client; a CLI or headless Session can only
report `NO_CLIENT`. An installed app build that predates this package still serves the skill, so the
skill states the degraded path instead of promising a tool that build lacks: use the in-app publish
entry and never call the deploy API directly. The executor reads the deployment once right after
creation, so a deployment still rolling out shows its accepted status on the card while the panel's
refresh reads the live record. A `create` registers an application without an artifact, release or
deployment: the app card and the app panel show that state honestly, and the first publish fills the
deployment sections. The per-card artifact form and deployment plan (web to `WEB_NODE`, API services
to `CONTAINER`, store cards to their review or store target) are defaults; a form the manifest does
not describe is expressed through the request overrides, and the deployments console still owns
targets and transitions the platform rejects. In exchange, the agent can complete a
create-build-publish-verify lifecycle end to end on the account already signed in, the transcript
keeps a durable app or site card, and the right Sidebar carries the application's live records
without a second console.

## Verification

- `pnpm exec vitest run packages/interaction/tool-sdkwork-deploy packages/client/ui-sdkwork-deploy`
  covers the tool relay, its action and form overrides, the executor's create and pre-network
  failures, the dashboard read, the registered-application and published-site cards, and the panel.
- `pnpm exec vitest run packages/skill/sdkwork-builtin-skills scripts/verify-skill-portability.spec.ts`
  covers the packaged skill set, the preflight script, the standards resolver, the selfcheck and the
  portability gate.
- `pnpm run verify-skill-portability` and `pnpm run verify-skill-package` prove every product skill
  is self-contained and the package lock is current.
- `pnpm run verify-builtin-scene-skills` proves the shipped skills and both projections agree.
- `pnpm exec tsc -b packages/interaction/tool-sdkwork-deploy packages/api/remotes/tsconfig.host.json
  packages/api/remotes/tsconfig.client.json` proves the relay type face.
