# Application creation reference

Read this before registering an application, and whenever a project has no
`agent.app.config.json` or its manifest does not describe one publishable
application. Creation is the first lifecycle step owned by the skill's Workflow;
this file carries the field-level detail that step needs.

## One application per project

Read the project manifest before creating anything:

- `metadata.publishing.appIdByTarget["<standalone|cloud>.<environment>"]` is the
  canonical linkage; the legacy linkage fields and `backend.appId` are read for
  older projects.
- A recorded application id means the project already owns an application: read
  it back and reuse it. Never create a second application for one project.
- A recorded id whose application no longer resolves is stale. Replace it only
  when the request explicitly acknowledges the replacement; otherwise report it.

## Governed identity

`APP_MANIFEST_SPEC.md` §4 and `NAMING_SPEC.md` own these fields:

| Field | Rule |
|---|---|
| `app.key` | lower kebab-case, immutable after creation, unique on the platform; derive it from the product name, not a directory name with uppercase letters |
| `app.name` / `app.displayName` | registration name and display label; `app.description` is one sentence |
| `app.appType` | the backend `PlusProjectType` the project already uses (`APP_REACT`, `APP_VUE`, `APP_HTML`, `APP_FLUTTER`, `APP_UNIAPP`, `APP_HARMONY`, …) |
| `runtime.family` / `runtime.framework` | the architecture root's real delivery, from `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md` §2 |
| `publish.platforms` | the platforms the root actually ships; never describe a capability it does not ship |

Resolve the publishing console's type card from
[app-standards.md](app-standards.md), not from a guess. A manifest that resolves
to no card is ambiguous: fix `runtime` or `publish.platforms`; never invent a
card and never rewrite the manifest to fit one.

## Manifest contract

The entry file is `<app-root>/agent.app.config.json` with `schemaVersion: 3` and
`kind: "agent.app"`. The required top-level sections are `app`, `backend`,
`runtime`, `media`, `publish`, `artifacts`, `release` and `security`, plus
either `environments` or `metadata.deploymentConfig` (see
[standards/APP_MANIFEST_SPEC.md](standards/APP_MANIFEST_SPEC.md)).

Start from this minimum shape and fill real values; an existing manifest is
edited read-modify-write, keeping every section and linkage entry it carries:

```json
{
  "schemaVersion": 3,
  "kind": "agent.app",
  "app": { "key": "<app-key>", "name": "<name>", "displayName": "<label>", "appType": "<PlusProjectType>", "officialWebsiteUrl": "https://example.com" },
  "backend": { "platform": "WEB" },
  "runtime": { "family": "<family>", "framework": "<framework>", "supportedDeploymentProfiles": ["cloud"], "defaultDeploymentProfile": "cloud" },
  "media": { "icons": { "primary": { "id": "primary-icon", "url": "https://example.com/icon.png" }, "platform": [] }, "screenshots": [], "previews": [] },
  "publish": { "platforms": ["WEB"], "installPlatforms": ["WEB"] },
  "artifacts": { "installConfig": { "packages": [{ "id": "web-cloud-browser-zip", "name": "Web build", "sourceType": "BINARY_URL", "packageFormat": "ZIP", "platform": "WEB", "architecture": "x64", "profileBinding": "fixed", "deploymentProfile": "cloud", "runtimeTarget": "browser", "targetPlatform": "web", "clientArchitecture": "pc-web", "url": "https://example.com/app.zip" }], "defaultPackageId": "web-cloud-browser-zip" } },
  "release": { "currentVersion": "0.1.0", "defaultChannel": "STABLE", "latest": { "STABLE": "0.1.0" }, "notes": [{ "version": "0.1.0", "releaseChannel": "STABLE", "current": true, "packageIds": ["web-cloud-browser-zip"], "forceUpdate": false, "minSupportedVersion": "0.1.0" }] },
  "security": { "checksumRequired": false, "signatureRequired": false, "sbomRequired": false },
  "environments": { "development": { "accessUrl": "https://example.com/" } }
}
```

This sample is a cloud-only PC web root. A root that supports both
`standalone` and `cloud` ships one fixed package per profile, each id carrying
its profile token, and covers every profile the runtime declares. Every client
runtime target requires `targetPlatform` and `clientArchitecture` from the
canonical vocabularies; the deployment standard validates the pair
(`browser` → `web`/`h5` + `pc-web`/`h5`, and so on).

Unknown top-level fields are rejected. Keep the file under 1 MiB, keep media
asset ids unique, keep exactly one release note with `current: true`, and keep
`artifacts.installConfig.defaultPackageId` resolving to a declared package.
`security.checksumRequired: true` requires a real `checksum` and
`checksumAlgorithm` on every enabled direct package, so a placeholder package
keeps it false until the release pipeline records real digests. Creation
registers the application and its linkage; it never invents package sizes,
checksums, store URLs or screenshots.

## Validate before registering

From this skill's directory (the catalog reports its absolute path):

```bash
node scripts/preflight.mjs <project-directory>
```

It must exit 0 and report `identity.cardId`. Fix every `MANIFEST_*` finding
first. `BUILD_OUTPUT_MISSING` is expected before the first build: it is the next
lifecycle step, not a reason to skip registration, unless the request also asks
to publish now (`--build-output` documents the published directory).

## Register the application

Call `sdkwork_deploy_app` with:

- `action: "create"`;
- `directory`: the project root when it is not the Session working directory;
- `environment`: the tier the application should default to; absent uses the
  manifest profile's tier and then `development`, never the platform's
  production default.

The signed-in client creates the `deploy_app` record with that
`defaultEnvironment`, registers the platform target for the resolved type card,
writes the linkage into `agent.app.config.json`, declares the environment row
and activates it, and reads the application back. The create carries one stable
idempotency key per app key and tier, so retrying the same create returns the
existing application instead of a duplicate. It performs no build, upload,
release or deployment.

## Verify the registration

- `ok: true` with `status: "created"`;
- `app.appId`, `app.appName`, `app.appKind`, `app.environment`, `app.appStatus`;
- `app.platformTargetKey` names the card's target. When it is absent on a newly
  created application, the target registration failed: retry the same create
  (the idempotency key replays the application) or register the target in the
  console, and say so.
- `app.linkageRecorded` is true. When it is false, the application exists but the
  manifest does not record it: write
  `metadata.publishing.appIdByTarget["<profile>.<environment>"] = app.appId`
  into `agent.app.config.json` yourself (read-modify-write) and verify it; do not
  call create again just to repair the linkage.
- `app.environmentActive` is true. When it is false, the environment row is
  missing or not active: retry the same create (the idempotency key replays the
  application and retries the environment) or activate it in the console before
  promoting a release.
- `app.readinessStatus` and `app.readinessBlockingStep` report the derived
  factory gate. After creation a `PENDING` at `IDENTITY` is expected until the
  backend `apps.identityProvision` completes, and `SOURCE` stays blocked until a
  remix source exists; do not report the application as `READY` when the gate
  names a blocking step.
- `app.created` is true for a new registration and false when the project
  already owned the application.

The conversation shows the application card; selecting it opens the
application's **App details** tab in the right sidebar. Creation is not a
publish: never report the application as published, live or reachable.

## Continue the lifecycle

Creation is done; continue with the skill's Workflow: build (step 5), choose the
tier and form (step 6), publish (step 7), verify (step 8), update (step 10) or
roll back (step 11). When the request asks only to create the application, stop
here and report the registered facts.
