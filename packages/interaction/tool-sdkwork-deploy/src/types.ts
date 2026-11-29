/**
 * Cross-package vocabulary of the SDKWork app-lifecycle bridge.
 *
 * The Host tool only validates the request and relays it: registering and
 * publishing need the signed-in IAM session and the generated deploy/drive
 * clients, which live in the BirdCoder browser client.
 * `sdkwork-deploy/request` is a scoped waterfall forwarded to that client (see
 * `@deepseek-ai/dsh-api-remotes`), so the client performs the authenticated
 * operation and returns these facts.
 */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Scoped } from '@deepseek-ai/dsh-scope'

/**
 * Lifecycle operations one call may run: register the application, or publish
 * it. Registration is the step before any artifact exists; publishing uploads
 * the build output, cuts a release and creates a deployment.
 */
export const SDKWORK_APP_ACTIONS = ['create', 'publish'] as const

/** One lifecycle operation. */
export type SdkworkAppAction = typeof SDKWORK_APP_ACTIONS[number]

/** Lifecycle tiers a publish may target. */
export const SDKWORK_DEPLOY_ENVIRONMENTS = [
  'development',
  'test',
  'staging',
  'demo',
  'production',
] as const

/** One supported lifecycle tier. */
export type SdkworkDeployEnvironment = typeof SDKWORK_DEPLOY_ENVIRONMENTS[number]

/**
 * Artifact forms the deploy platform registers, with the `package_type` each
 * one stores. The names are the publishing console's own vocabulary so the
 * model can choose a form without knowing numeric wire codes.
 */
export const SDKWORK_DEPLOY_ARTIFACT_FORMS = [
  'static',
  'native',
  'mini-program',
  'server-bundle',
  'generic',
] as const

/** One artifact form. */
export type SdkworkDeployArtifactForm = typeof SDKWORK_DEPLOY_ARTIFACT_FORMS[number]

/** `package_type` behind each artifact form. */
export const DEPLOY_PACKAGE_TYPE_BY_FORM: Readonly<Record<SdkworkDeployArtifactForm, number>> = {
  'static': 1,
  'native': 2,
  'mini-program': 3,
  'server-bundle': 4,
  'generic': 5,
}

/**
 * Deployment kinds the platform accepts. Mirrors
 * `DeploymentKind` in `@sdkwork/deployments-app-sdk`; a value the platform
 * rejects is reported as the failed `createDeployment` stage.
 */
export const SDKWORK_DEPLOY_KINDS = [
  'ARTIFACT_RELEASE',
  'SITE_CONFIG',
  'TLS_CONFIG',
  'MINIPROGRAM_REVIEW',
  'STORE_SUBMISSION',
  'OTA_DISTRIBUTION',
  'ENTERPRISE_DISTRIBUTION',
  'CONTAINER_ROLLOUT',
] as const

/** One deployment kind. */
export type SdkworkDeployKind = typeof SDKWORK_DEPLOY_KINDS[number]

/**
 * Deployment targets the platform accepts. Mirrors `DeploymentTarget` in
 * `@sdkwork/deployments-app-sdk`.
 */
export const SDKWORK_DEPLOY_TARGETS = [
  'WEB_NODE',
  'CONTAINER',
  'WECHAT_REVIEW',
  'DOUYIN_REVIEW',
  'APP_STORE_CONNECT',
  'TESTFLIGHT',
  'OTA',
  'ENTERPRISE',
  'HARMONYOS_STORE',
] as const

/** One deployment target. */
export type SdkworkDeployTarget = typeof SDKWORK_DEPLOY_TARGETS[number]

/**
 * Rollout strategies the platform accepts for a deployment. `PERCENTAGE`
 * serves a share of traffic; `MANUAL_APPROVAL` holds the deployment until an
 * approval is granted.
 */
export const SDKWORK_ROLLOUT_STRATEGIES = ['IMMEDIATE', 'PERCENTAGE', 'MANUAL_APPROVAL'] as const

/** One rollout strategy. */
export type SdkworkRolloutStrategy = typeof SDKWORK_ROLLOUT_STRATEGIES[number]

/** The lifecycle request the Host relays to the connected client. */
export interface SdkworkDeployRequestEvent {
  /** Operation to run; absent publishes, which registers an unlinked application first. */
  action?: SdkworkAppAction
  /** Project directory holding `agent.app.config.json`; absent uses the Session cwd. */
  directory?: string
  /** Build output directory relative to the project root; absent resolves the conventional output. */
  buildOutput?: string
  /** Lifecycle tier; absent uses the manifest's deployment profile tier. */
  environment?: SdkworkDeployEnvironment
  /** Semantic version override; absent derives it from the manifest and the app's releases. */
  version?: string
  /** Release notes recorded with the release. */
  releaseNotes?: string
  /** Artifact form override; absent derives it from the manifest's application type. */
  artifactForm?: SdkworkDeployArtifactForm
  /** `package_type` the Host derived from {@link artifactForm}; the client never re-derives the wire code. */
  packageType?: number
  /** Deployment kind override; absent derives it from the application type. */
  deploymentKind?: SdkworkDeployKind
  /** Deployment target override; absent derives it from the application type. */
  deploymentTarget?: SdkworkDeployTarget
  /** Rollout strategy override; absent uses the platform's immediate rollout. */
  rolloutStrategy?: SdkworkRolloutStrategy
  /** Share of traffic for `PERCENTAGE` (1..100); absent for the other strategies. */
  rolloutPercentage?: number
  /** Platform target key override; absent matches the app's target for its type card. */
  platformTarget?: string
  /** Record the uploaded artifact as the application's source; defaults to true. */
  recordSource?: boolean
  /** Agent identity projected to the corresponding Client Context in transit. */
  agent?: Agent
  /** Cancellation lifetime of the pending request. */
  signal?: AbortSignal
}

/**
 * One published site, as the conversation card and the right-sidebar panel
 * present it. Field names are the panel's own vocabulary (`siteUrl`,
 * `environment`, …), not a restatement of the generated SDK response.
 */
export interface SdkworkDeploySite {
  /** `deploy_app` identity. */
  readonly appId: string
  /** Display name the card shows. */
  readonly appName: string
  /** Console application kind (`PC_WEB`, `H5_WEB`, …). */
  readonly appKind?: string
  /** Canonical public URL, when the platform assigned a hostname. */
  readonly siteUrl?: string
  /** Canonical hostname behind {@link siteUrl}. */
  readonly domain?: string
  /** The domain is the platform's default pattern; no canonical binding was read yet. */
  readonly domainDefault?: boolean
  /** Hostname kind: platform-provisioned `DEFAULT` or user-registered `CUSTOM`. */
  readonly domainKind?: 'DEFAULT' | 'CUSTOM'
  /** `deploy_app_binding.status`: PENDING / VERIFIED / ACTIVE / PAUSED / FAILED / ARCHIVED. */
  readonly domainBindingStatus?: string
  /** DNS ownership verification: NOT_REQUIRED / PENDING / VERIFIED / FAILED / EXPIRED. */
  readonly domainVerificationStatus?: string
  /** Custom hostname: the TXT record name the operator publishes to prove ownership. */
  readonly domainDnsRecordName?: string
  /** Custom hostname: the TXT record value the operator publishes. */
  readonly domainDnsRecordValue?: string
  /** Custom hostname: the platform hostname the operator points the domain at. */
  readonly domainCnameTarget?: string
  /** Product cover image (manifest preview, else screenshot, else icon). */
  readonly coverUrl?: string
  /** Lifecycle tier the deployment targets. */
  readonly environment: string
  /** Published semantic version. */
  readonly version?: string
  /** Release identity. */
  readonly releaseId?: string
  /** Platform release status at the moment the publish returned. */
  readonly releaseStatus?: string
  /** Deployment identity. */
  readonly deploymentId?: string
  /** Platform deployment status at the moment the publish returned. */
  readonly deploymentStatus?: string
  /** ISO timestamp the platform started the deployment. */
  readonly deploymentStartedAt?: string
  /** ISO timestamp the platform completed the deployment. */
  readonly deploymentCompletedAt?: string
  /** `app_status` at the moment the publish returned. */
  readonly appStatus?: string
  /** ISO timestamp the deployment was created. */
  readonly publishedAt?: string
  /** Package type the artifact was registered under (`1` static, `2` native, `3` mini program, `4` server bundle, `5` generic). */
  readonly packageType?: number
  /** Deployment kind this publish used, when it created a deployment. */
  readonly deploymentKind?: string
  /** Deployment target this publish used, when it created a deployment. */
  readonly deploymentTarget?: string
  /** Rollout strategy the deployment used (`IMMEDIATE`, `PERCENTAGE`, `MANUAL_APPROVAL`). */
  readonly deploymentStrategy?: string
  /** Share of traffic for a `PERCENTAGE` rollout (1..100). */
  readonly deploymentPercentage?: number
  /** Display name of the signed-in account that ran the publish. */
  readonly publishedBy?: string
  /** Whether the uploaded artifact was recorded as the application's source. */
  readonly sourceRecorded?: boolean
  /** The deployment that was serving before this publish, as the rollback reference. */
  readonly previousDeploymentId?: string
}

/**
 * One registered application, as the create card and the right-sidebar app
 * panel present it. It carries the application record and the project
 * linkage — the facts a `create` operation produces — not a deployment.
 */
export interface SdkworkDeployApp {
  /** `deploy_app` identity. */
  readonly appId: string
  /** Display name the card shows. */
  readonly appName: string
  /** URL-safe application slug the platform assigned. */
  readonly appSlug?: string
  /** Console application kind (`PC_WEB`, `H5_WEB`, …). */
  readonly appKind?: string
  /** `app_status` read back after the operation. */
  readonly appStatus?: string
  /** Lifecycle tier the application is registered under. */
  readonly environment: string
  /** Canonical public URL, when the platform already assigned a hostname. */
  readonly siteUrl?: string
  /** Canonical hostname behind {@link siteUrl}. */
  readonly domain?: string
  /** The domain is the platform's default pattern; no canonical binding was read yet. */
  readonly domainDefault?: boolean
  /** Hostname kind: platform-provisioned `DEFAULT` or user-registered `CUSTOM`. */
  readonly domainKind?: 'DEFAULT' | 'CUSTOM'
  /** `deploy_app_binding.status` of the chosen hostname. */
  readonly domainBindingStatus?: string
  /** DNS ownership verification of the chosen hostname. */
  readonly domainVerificationStatus?: string
  /** Custom hostname: the TXT record name the operator publishes to prove ownership. */
  readonly domainDnsRecordName?: string
  /** Custom hostname: the TXT record value the operator publishes. */
  readonly domainDnsRecordValue?: string
  /** Custom hostname: the platform hostname the operator points the domain at. */
  readonly domainCnameTarget?: string
  /** Product cover image (manifest preview, else screenshot, else icon). */
  readonly coverUrl?: string
  /** Product description from the manifest. */
  readonly description?: string
  /** True when this call created the application record. */
  readonly created: boolean
  /** Platform target registered for the application's type card, when known. */
  readonly platformTargetKey?: string
  /** Whether the project manifest now records the application linkage. */
  readonly linkageRecorded?: boolean
  /** Whether the application's target environment row is declared and ACTIVE. */
  readonly environmentActive?: boolean
  /** Derived factory readiness (`READY`, `PENDING`, `BLOCKED`), read back after the operation. */
  readonly readinessStatus?: string
  /** First stage keeping readiness from `READY`. */
  readonly readinessBlockingStep?: string
  /** Display name of the signed-in account that registered the application. */
  readonly createdBy?: string
  /** ISO timestamp the application record was created. */
  readonly createdAt?: string
  /** ISO timestamp the application record was last updated. */
  readonly updatedAt?: string
}

/** Stage that failed, mirroring the publisher's stage names. */
export type SdkworkDeployFailureStage =
  | 'resolveProject'
  | 'resolveApp'
  | 'createApp'
  | 'readApp'
  | 'resolveBuildOutput'
  | 'pack'
  | 'uploadArchive'
  | 'registerArtifact'
  | 'createRelease'
  | 'createDeployment'
  | 'readSite'
  | 'signedOut'
  | 'unavailable'

/**
 * The client's answer to one lifecycle request. `ok: false` is a reported
 * failure, not a transport failure: the Host still returns it so the card and
 * the model both see which stage stopped.
 */
export interface SdkworkDeployResult {
  readonly ok: boolean
  /** `created` or `published` after the platform facts were read back. */
  readonly status: 'created' | 'published' | 'failed'
  /** Registered application facts; present for a `create` result. */
  readonly app?: SdkworkDeployApp
  /** Published site facts; present when `ok` and the operation published. */
  readonly site?: SdkworkDeploySite
  /** Failed stage; present when not `ok`. */
  readonly stage?: SdkworkDeployFailureStage
  /** Stable machine code for the failure. */
  readonly code?: string
  /** Human-readable failure detail. */
  readonly message?: string
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Run one SDKWork application lifecycle operation from its project
     * directory, through the connected Client that owns the IAM session and the
     * deploy clients.
     * @param request - action, project directory, build output, tier and version.
     * @param next - delegate to the Host fallback when no Client answers.
     * @mode waterfall
     */
    'sdkwork-deploy/request'(
      this: Scoped<Agent>,
      request: SdkworkDeployRequestEvent,
      next: () => Promise<SdkworkDeployResult>,
    ): Promise<SdkworkDeployResult>
  }
}
