# Application lifecycle reference

Read this when the task covers more than "build and publish once": a first
release, a re-release, a rollback, or an operation beside the publish.

The deploy **platform** lifecycle has four persisted facts, in order:

1. the **application** (`deploy_app`) and its platform target;
2. the **artifact** (an immutable archive or binary) and the **source** that
   produced it;
3. the **release** (an immutable version of one artifact for one target);
4. the **deployment** (a release applied to one environment).

This model is owned by `APPLICATION_FACTORY_DEPLOYMENT_SPEC.md` §2–§3
(five concepts, `deploy_app` status DRAFT → ACTIVE → PAUSED → ARCHIVED, durable
stage state), `DEPLOYMENT_SPEC.md` §1.4 (development/release/deploy side-effect
boundaries) and `RELEASE_SPEC.md` §2.1/§4/§5 (immutable artifacts, per-target
evidence, rollback). The repository's own
`deployments/deploy.yaml` apply procedure is a different, host-level operation
(see `standards/SDKWORK_DEPLOY_SPEC.md`); this skill's publish never edits it.

`deployments` accepts a deployment; it does not make a release live by itself.
Read the deployment back before reporting success.

## Stage map

| Stage | Persisted result | Owner in the conversation flow |
|---|---|---|
| Resolve or create the application | `deploy_app` record, project linkage | `sdkwork_deploy_app` `action: "create"`, or the publish's own resolve step |
| Register the platform target | one target for the console type card | the same create step |
| Record the source | `app.source` (archive artifact or Git repository) | `sdkwork_deploy_app` (archive), console (Git) |
| Build and package | local build output, ZIP or binary | the model runs the project's own command |
| Upload and register the artifact | `deploy_artifact` + Drive node | `sdkwork_deploy_app` |
| Create the release | `deploy_release` with a semantic version | `sdkwork_deploy_app` |
| Create the deployment | `deploy_deployment` for one environment | `sdkwork_deploy_app` |
| Verify | deployment status, hostname binding, health checks | `sdkwork_deploy_app` reads it once; the app panel re-reads it |
| Roll back | a new deployment of an older release | a new `sdkwork_deploy_app` call with that version, or the console |

A registration-only call stops after the first two rows: the application and
its target exist, the project linkage is written, and no artifact, release or
deployment does. That state is **created**, not **published**.

## Updating an existing application

An update is a new release, never an edit of a past one:

| Change | How to apply it |
|---|---|
| New build of the same app | build, then publish a new semantic version |
| New environment tier | publish the same version to that tier (a new deployment) |
| New metadata, icon or screenshot | edit the manifest and publish; creation never rewrites identity |
| Domain, TLS, environment variable, health check | the app panel's management view or the console - not a publish |
| Another store review or OTA drop | publish again with the deployment kind/target override |
| Roll back | publish the older release's version again |

The application record itself (identity, kind) is stable: an update that needs a
different application kind is a new application, not a mutation of the old one.

## Domains after a deployment

Every application answers on at least one platform-provisioned hostname per
environment, and may additionally carry custom hostnames. Read them from the
deployment facts or the app panel's management view; never invent one.

| Fact | Meaning | What to report |
|---|---|---|
| `hostname` | the fully-qualified name | the URL, `https://<hostname>/` |
| `kind` | `DEFAULT` platform pattern (`<label>.app[-<env>].<suffix>`) or `CUSTOM` | whether the operator owns the name |
| `environment` | the lifecycle tier the hostname serves | the tier the URL serves |
| `bindingStatus` | `deploy_app_binding.status`: `PENDING`, `VERIFIED`, `ACTIVE`, `PAUSED`, `FAILED`, `ARCHIVED` | whether the platform is serving the name |
| `verificationStatus` | DNS ownership: `NOT_REQUIRED` (default), `PENDING`, `VERIFIED`, `FAILED`, `EXPIRED` | whether the operator's DNS proof is accepted |
| `isCanonical` | the app's canonical hostname in that environment | the canonical URL versus an alias |
| `dnsRecordName` / `dnsRecordValue` | a custom name's TXT proof while unverified | the exact TXT record to publish |
| `cnameTarget` | a custom name's platform target | the exact CNAME target to point at |

Rules:

- A `DEFAULT` hostname is platform-owned: its verification is `NOT_REQUIRED`, and
  TLS is terminated by the platform edge. Report it as the live address; do not
  ask the user to publish DNS for it.
- A `CUSTOM` hostname is ready only when `verificationStatus` is `VERIFIED` and
  `bindingStatus` is `ACTIVE`. Until then, report the pending state and the TXT
  record (or CNAME target) the platform returned. DNS propagation and
  certificate issuance are asynchronous; re-read the domain list or the panel
  instead of polling in one turn.
- Never claim a custom domain is live, verified or TLS-secured from a deployment
  result alone. A deployment can succeed before the hostname binding does.
- The app panel's domain rows show kind, environment, verification status and
  the pending DNS records; the deployments console owns changing them. Adding or
  removing a custom domain is a management operation, not a publish.

## Deployment and release evidence

One publish records three immutable identities and one applied state:

| Fact | Fields | Meaning |
|---|---|---|
| Release | `releaseId`, `version`, `releaseStatus` | the immutable artifact version |
| Deployment | `deploymentId`, `deploymentStatus`, `deploymentKind`, `deploymentTarget`, `deploymentStrategy`, `deploymentPercentage` | the release applied to one environment |
| Timeline | `deploymentStartedAt`, `deploymentCompletedAt`, `publishedAt` | when the platform started, finished or accepted it |
| Rollback | `previousDeploymentId` | the deployment that served before this one |
| Surface | `siteUrl`, `domain`, hostname statuses | where the deployment is reachable |

- Report the raw status read back. A `PENDING`/accepted deployment is not yet
  serving; a `SUCCEEDED`/`ACTIVE` deployment is. Never upgrade a status from the
  release alone.
- The deployment list and the release history live in the app panel's history
  view; the latest deployment's recorded facts and logs live in its log view.
  Use them for a later re-read instead of republishing.
- Channels, promotions and approval-gated environment moves are console
  operations. A promotion creates another deployment; it is not a second
  artifact and not a rewrite of the release.
- A rollback is a new deployment of an older release; report both the deployment
  id and the release version, and keep the previous deployment id as lineage.

## Operations beside the publish

These are management operations, not part of one publish attempt. Do them in the
site panel or the deployments console unless the request also asks for tool
coverage:

| Operation | Surface | Note |
|---|---|---|
| Activate, pause, archive the application | deployments console | a lifecycle transition, not a deploy |
| Custom domains, TLS, bindings | site panel → 站点管理, or the console | verification is asynchronous |
| Environment variables, database profiles, migrations | console | secrets never travel through the conversation |
| Health checks | site panel → 观测数据 | probes run on the platform, not in the Session |
| Environments and promotions | console | a promotion is its own deployment |
| Git source binding | console or the app library's 源码 action | an archive source is recorded by the publish |
| Usage and metering | console | tenant-wide, not traffic analytics |
| Web traffic and page views | not provided by this platform | do not fabricate them; the panel shows deployments and health instead |
| Host `deployments/deploy.yaml` apply/rollback | the repository's pipeline or console | a host deployment, not a platform publish |

## Versions

Semantic versions are immutable and unique per application. The flow derives the
next patch over the newest release; an explicitly requested version that already
exists is bumped until it is free. Never rebuild or re-upload the same version to
"update" it — cut a new version.

## Rollback

There is no rollback endpoint. A rollback is a **new deployment of the release
you want to serve**: create the release's deployment again for the same target
and environment. The previous deployment id the publish reports is the
reference; the console owns the operation and its approval.

## Verification evidence

- for a registration: the application id, kind, environment and status, the
  platform target key, whether the environment is active, the derived readiness
  status/blocking stage, and the project linkage read back;
- the artifact id and its SHA-256;
- the release id, semantic version and release status;
- the deployment id, its kind and target, the status and timeline read back;
- the environment;
- the canonical hostname (or the platform's default hostname before a binding
  is read), its kind, binding status, DNS verification status, and any pending
  TXT/CNAME records for a custom hostname;
- the previous deployment id that remains the rollback reference.
