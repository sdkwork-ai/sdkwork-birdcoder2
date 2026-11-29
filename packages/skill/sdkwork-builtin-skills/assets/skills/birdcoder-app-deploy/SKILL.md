---
name: birdcoder-app-deploy
description: Use when an SDKWork application must be created, registered, built, published, uploaded, updated, re-released or rolled back from the conversation - author or validate its spec-conformant agent.app.config.json, register the application, build and publish it with sdkwork_deploy_app on the account already signed in to this app, and report the app, the live site, the release, the deployment and the rollback reference.
---

# Deliver an SDKWork application

Run one SDKWork application's lifecycle from its project directory, end to end:
establish its governed identity and spec-conformant manifest, register the
application, build and package, upload the immutable artifact, cut the release,
create the deployment, verify it, update it, and roll it back when asked. The
application record, build declaration and environment facts stay in
`agent.app.config.json` and `etc/`; artifacts and releases stay on the SDKWork
deploy platform.

The work runs in this app's signed-in client against the account already signed
in here. The skill never asks for a password, token or second login, and never
calls the deploy API directly. A signed-out app stops with `signedOut`: sign in
in the app and retry. A terminal-only Session stops with `NO_CLIENT`: open the
Session in the app, or use the portable `sdkwork-app-deployments` skill, which
authenticates the same IAM account through its CLI session cache. Do not try to
recreate this tool's relay from a terminal. Login persistence belongs to the
BirdCoder app; this skill stores no credentials and does not refresh them.

This skill is a directory package, not a single file: it needs the `references/`
and `scripts/` beside this entrypoint. Installing only `SKILL.md` is incomplete;
`node scripts/selfcheck.mjs --strict` reports what is missing.

## When to use

Use this skill when the user asks to create, register or initialize an SDKWork
application, or to deploy, publish, release, ship, re-deploy, upload, update or
roll back one, and when one of those is the last step of another workflow (a new
page, a fixed bug, a rebuilt app). Creation is the first step of the same
lifecycle, not a separate job.

Do not use it for:

- publishing an app scaffold, or installing one into a project - those are
  separate deploy surfaces;
- platform domains, TLS, gateway administration or database migrations - those
  are control-plane operations, not an application operation;
- a project whose application type cannot be determined from its manifest even
  after the manifest work in `references/app-creation.md` - stop and ask which
  application the project is instead of guessing;
- a deployment this platform does not provide (page-view analytics, per-request
  serverless uploads) - say so instead of approximating it.

## Inputs

- The project directory, defaulting to the Session's working directory.
- `agent.app.config.json`: `app`, `runtime`, `publish.platforms`,
  `metadata.publishing`.
- The governed identity when the project has no manifest yet: `app.key`,
  `app.name`, `app.displayName`, `app.description`, `app.appType`,
  `runtime.family`, `runtime.framework` and `publish.platforms`.
- The project's own build command and its build output directory.
- The target lifecycle tier: `development`, `test`, `staging`, `demo` or
  `production`.
- A signed-in BirdCoder client. Every lifecycle operation needs the app's IAM
  session; a terminal-only Session cannot run one, and no other credential is
  accepted. See
  [references/authentication-and-hosts.md](references/authentication-and-hosts.md)
  for the sign-in/expiry states and the portable path for other agents.

Deeper material, read only when the task needs it. The paths are relative to this
skill's directory, which the skill catalog reports as an absolute path:

| File | Read when |
|---|---|
| [references/app-creation.md](references/app-creation.md) | the project has no manifest, the manifest is not spec-conformant, or the request asks only to create/register the application |
| [references/lifecycle.md](references/lifecycle.md) | reporting post-deployment domain and deployment evidence, planning a first release, a re-release, a rollback, or an operation beside the publish (domains, environment variables, health, promotions) |
| [references/release-readiness.md](references/release-readiness.md) | planning a first launch, promoting between lifecycle tiers, or deciding whether the application is live: tier gates, pre-release checklist, post-release verification, approval and rollback readiness |
| [references/authentication-and-hosts.md](references/authentication-and-hosts.md) | the app is signed out, the Session has no connected client, or another agent (Codex, Claude Code, WorkBuddy, CI) must use the portable skill |
| [references/app-standards.md](references/app-standards.md) | the project's type, build output or publishing form is unclear, or the manifest family does not resolve to a console card |
| [references/deployment-targets.md](references/deployment-targets.md) | choosing or overriding `artifactForm`, `platformTarget`, `deploymentKind`, `deploymentTarget`, or reading a rejected deployment |
| [references/troubleshooting.md](references/troubleshooting.md) | an operation returned `ok: false`, this app build has no `sdkwork_deploy_app`, or the installation looks incomplete |
| [references/standards/](references/standards/) | you need the normative field/rule detail: manifest v3, packaging, env profiles, deploy layout, client architecture |
| [scripts/preflight.mjs](scripts/preflight.mjs) | before the first create or publish attempt of a project |
| [scripts/standards.mjs](scripts/standards.mjs) | you need to know whether a live `sdkwork-specs` checkout or the bundled contract is in force |
| [scripts/selfcheck.mjs](scripts/selfcheck.mjs) | a reference or script could not be read, or you are verifying an installation |

## Workflow

1. **Read the current registration.** Open `agent.app.config.json` and read
   `metadata.publishing.appIdByTarget` (keyed
   `"<standalone|cloud>.<environment>"`), the legacy linkage fields, and
   `backend.appId`. A recorded application id means the project already owns an
   application: reuse it and never create a second one. A recorded id whose
   application no longer resolves is stale; replace it only when the request
   explicitly acknowledges the replacement, otherwise report it.

2. **Create or repair the manifest.** When the project has no manifest, or its
   manifest does not describe one publishable application, author it per
   [references/app-creation.md](references/app-creation.md): governed identity,
   required sections, the minimum template and the console type card. An
   existing manifest is edited read-modify-write; every section and linkage entry
   it carries is preserved.

3. **Preflight the project.** From this skill's directory (the catalog reports its absolute path), run the offline checker:

   ```bash
   node scripts/preflight.mjs <project-directory> [--build-output <relative-path>]
   ```

   It reads the manifest, validates its required sections, derives the
   application family and console type card, resolves the build output (including
   the adaptive-web `dist/<profile>/<env>/` layout), and reports the project's own
   build command. When a `sdkwork-specs` checkout is reachable it also runs the
   official manifest checker; without one the bundled contracts are authoritative
   and the operation still proceeds. Exit code 0 means the manifest is usable; 1
   names what is missing. It makes no network call and holds no credential. Fix
   every `MANIFEST_*` finding. A `BUILD_OUTPUT_MISSING` finding is expected before
   the first build: it blocks a publish, not a registration.

4. **Register the application when needed.** A project that records no
   application, or a request that asks only to create/register one, calls
   `sdkwork_deploy_app` with `action: "create"`, the project's `directory`, and
   `environment` when the request names a tier (absent uses the manifest
   profile's tier, then `development`). The signed-in client creates the
   `deploy_app` record with that default environment, registers the platform
   target, writes the project linkage, declares and activates the environment
   row, and reads the application back; it performs no build, upload, release or
   deployment. The create is idempotent per app key and tier, so a retry returns
   the same application. Verify the returned application id, kind, status,
   platform target, `linkageRecorded` and `environmentActive` (see
   [references/app-creation.md](references/app-creation.md)). A missing linkage
   is repaired by writing it from the returned `appId`, never by creating again.
   When the request asked only to create, report the registered facts and stop
   here. Otherwise the publish in step 7 creates the application when it is still
   missing.

5. **Build with the project's own command.** Use the command the preflight
   reports. Confirm the output directory it names exists afterwards. Publishing
   a directory that was never built ships stale bytes.

6. **Choose the tier, form and operation.** The manifest's default profile tier
   unless the user names one. Do not publish to `production` unless the request
   names production or the app already serves there. For a first launch or a
   promotion between tiers, satisfy the gates in
   [references/release-readiness.md](references/release-readiness.md) before
   publishing. The artifact form and deployment target follow the application
   type; override them only when the deployment form differs
   (`references/deployment-targets.md`), and say why. For a production launch,
   choose the rollout: `IMMEDIATE` (default), `PERCENTAGE` with a 1–100 share
   for a canary, or `MANUAL_APPROVAL` when the platform must approve before
   serving. `action` defaults to `publish`; pass `"create"` only for a
   registration-only operation.

7. **Publish.** Call `sdkwork_deploy_app` with:
   - `action` - `"publish"` (default) for upload, release and deploy; leave it
     out unless the operation is a registration only;
   - `directory` - the project root (omit for the Session's working directory);
   - `buildOutput` - the output path relative to the project root, when it is
     not the conventional `dist/`, `build/`, `out/`, `.output/` or `public/`.
     An adaptive PC+H5 web pair publishes one
     `dist/<standalone|cloud>/<dev|test|staging|prod>/` directory, never the
     whole `dist/`;
   - `environment` - the chosen tier;
   - `version` - only when the user names a version; otherwise the next patch is
     derived and an already-taken version is bumped;
   - `releaseNotes` - a short note for the release;
   - `artifactForm` / `platformTarget` / `deploymentKind` / `deploymentTarget` -
     only for a form the manifest does not describe;
   - `rolloutStrategy` / `rolloutPercentage` - only when a staged launch is
     requested; `PERCENTAGE` requires an integer share from 1 to 100, and
     `MANUAL_APPROVAL` takes no share;
   - `recordSource` - leave default (true) unless the user asks for an
     artifact-only upload.

8. **Verify.** On `ok: true`, read the result: application id, environment,
   site URL (canonical, or the platform's default hostname marked
   `domainDefault`), the hostname's kind, binding status and DNS verification
   status (plus any pending TXT/CNAME records for a custom name), the release
   version/id/status, the deployment id/status/kind/target, its rollout strategy and
   share, and its started and completed times, the previous deployment id, whether the source was
   recorded, and the publishing account. Read the status back instead of
   assuming it; a custom hostname is live only when its DNS verification and
   binding are both settled. A `create` result carries the application facts
   and no site. The conversation shows the published-site card, or the
   application card for a registration; selecting either opens the
   application's details tab for hostnames, releases, deployments and the latest
   deployment's facts. Read
   [references/lifecycle.md](references/lifecycle.md#domains-after-a-deployment)
   when reporting domain or deployment evidence in detail.

9. **Handle a failure.** `ok: false` names the stage and code
   (`references/troubleshooting.md`). Fix that stage and call the tool once
   more with a new version. Do not retry the same inputs, and do not report a
   publish as done from the release alone.

10. **Update by re-publishing.** A changed build is a new release: build again,
    publish with a new version, and verify the new deployment. Never overwrite a
    released version or re-upload the same bytes under it. An update that only
    re-applies an existing release belongs to the console's promotion surface,
    not to this skill.

11. **Roll back when asked.** A rollback is a new deployment of an older release:
    publish that version again, or use the console. The previous deployment id
    from the last publish is the reference; approval stays with the user.

## Rules

- **Standards.** The distilled contracts in `references/standards/` are the
  operational authority for this workflow and travel with the skill, so the
  operation works on a machine without a `sdkwork-specs` checkout. The full
  normative texts are `references/standards/APP_MANIFEST_SPEC.md`,
  `references/standards/APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`,
  `references/standards/APPLICATION_DEPLOY_LAYOUT_SPEC.md`,
  `references/standards/PACKAGING_SPEC.md`,
  `references/standards/SDKWORK_DEPLOY_SPEC.md` and
  `references/standards/ENVIRONMENT_SPEC.md`, plus
  `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md`, `DEPLOYMENT_SPEC.md` and
  `RELEASE_SPEC.md` for the lifecycle; read them only when `scripts/standards.mjs`
  reports a `checkout`, and never treat the bundled contract as redefining them.
  The reviewed revision is pinned in `references/standards.lock.json`.
- **One application per project.** A recorded application is reused or reported,
  never duplicated; a second application for one project is a defect. Creation
  refuses a project that already records another application.
- **The manifest is the source of truth.** Never rewrite it to fit a console
  card, never add a second manifest for one root, and never hand-write
  deployment, release or artifact state the platform has not accepted.
- **The lifecycle is five operations, not one.** Create/register, build, upload,
  release/deploy and verify each leave their own evidence: the application
  record and linkage, the build output, the artifact digest, the release id and
  the deployment status read back. Report only the operations whose evidence
  exists; a created application is not a published site.
- **Creation is not a publish.** `action: "create"` performs no build, upload,
  release or deployment, and its result never means the application is live.
- **Use the app's existing login.** Every operation reuses the IAM session the
  app is already signed in to and the configured SDKWork gateway. Never request
  credentials, never create a second login or token path, never print a token.
  Signed out means: ask the user to sign in through the app's own sign-in
  surface, then retry.
- Publish only what the project's build produced. Do not run a second build with
  different configuration to make the upload pass.
- Versions are immutable: a changed build gets a new version, never the same one
  re-uploaded. Never rebuild during a retry of the same release.
- A deployment target is a claim about where the app runs. Do not invent a
  type, target, environment or hostname the manifest and platform do not
  describe.
- Keep the user's production approval: a production registration or publish is a
  public action, not a default.
- Never invent an application kind, platform target, hostname, checksum,
  screenshot or store identity the manifest and platform do not describe.
- Trust the reported result. A failed stage is the truth of that attempt; a
  missing deployment id means nothing was deployed.
- If this app build has no `sdkwork_deploy_app` (an older installed build), say
  so and point at the in-app publish entry; do not call the deploy API directly.

## Verification

- `node scripts/selfcheck.mjs --strict` exits 0: every reference and script the
  entrypoint names is present.
- `node scripts/standards.mjs --check` reports `checkout` or `bundled` (never
  `none`) - the workflow does not require a `sdkwork-specs` checkout.
- `node scripts/preflight.mjs <project>` exits 0 with `identity.cardId` and the
  build command reported (`build.outputDir` may be missing before the first
  build).
- A registration reports `ok: true`, `status: "created"`, the application id,
  name, kind, environment and status, the platform target key,
  `environmentActive: true`, `linkageRecorded: true` (or the reported
  retry/repair), and the derived `readinessStatus` with its
  `readinessBlockingStep` (a pending identity or a missing remix source is
  expected at this stage). `app.created` is true for a new registration and
  false for a reused one; a registration-only result carries no site.
- The build output directory exists and its content is the release build.
- A publish reports `ok: true` with a deployment id whose status was read back,
  the release id, semantic version and release status, the deployment timeline,
  the environment, the domain (canonical or platform-default) with its kind,
  binding status and DNS verification status, and the previous deployment id.
  A custom domain that is still `PENDING`/unverified is reported as pending, not
  as live.
- The conversation shows the published-site card with the cover image and the
  domain, or the application card for a registration; selecting either opens
  the application's **App details** tab in the right sidebar with the
  application, hostnames, releases and deployments.

## Output

Report, in the user's language:

- for a creation: the application name, id and slug, whether it was created or
  already existed, its kind and console type card, environment and status, the
  platform target that was registered, whether the target environment is
  active, whether the project linkage was written, and which manifest file and
  sections were authored or repaired;
- for a publish: the tier, artifact form, version, release id and release
  status, the deployment id, its kind/target, rollout strategy/share, status and
  started/completed times, the public URL with the hostname's kind, binding status and DNS
  verification status (and any pending TXT/CNAME records for a custom name), the
  previous deployment id as the rollback reference, whether the source was
  recorded, and the account that published;
- the card in the conversation and the details tab it opens;
- the next lifecycle step when the request asked for more than registration;
- the stopping stage, code and message when an operation failed.
