/**
 * Model-facing `sdkwork_deploy_app`: run one SDKWork application lifecycle
 * operation from the conversation — register the application, or publish a
 * new release of it.
 *
 * The Host owns request validation and result formatting only. Both operations
 * need the signed-in IAM session, the project's files through the Host
 * workspace bridge, and the generated deploy/drive clients — all of which live
 * in the BirdCoder browser client. The tool therefore relays a scoped
 * `sdkwork-deploy/request` waterfall to the connected client, which registers
 * the app or packs, uploads, cuts the release and creates the deployment, then
 * answers with the facts this tool returns.
 */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { scopeTarget } from '@deepseek-ai/dsh-scope'
import { ToolArgsError, ToolContextUnavailableError, defineTool } from '@deepseek-ai/dsh-tools'
import type { SdkworkDeployApp, SdkworkDeployRequestEvent, SdkworkDeployResult, SdkworkDeploySite } from './types.ts'
import {
  DEPLOY_PACKAGE_TYPE_BY_FORM,
  SDKWORK_APP_ACTIONS,
  SDKWORK_DEPLOY_ARTIFACT_FORMS,
  SDKWORK_DEPLOY_ENVIRONMENTS,
  SDKWORK_DEPLOY_KINDS,
  SDKWORK_DEPLOY_TARGETS,
  SDKWORK_ROLLOUT_STRATEGIES,
} from './types.ts'

export type {
  SdkworkAppAction,
  SdkworkDeployApp,
  SdkworkDeployArtifactForm,
  SdkworkDeployEnvironment,
  SdkworkDeployFailureStage,
  SdkworkDeployKind,
  SdkworkDeployRequestEvent,
  SdkworkDeployResult,
  SdkworkDeploySite,
  SdkworkDeployTarget,
} from './types.ts'

/** Stable Loader identity. */
export const name = 'tool-sdkwork-deploy'

/** Services used by the relay tool. */
export const inject = ['tools']

/** Upper bound of one relayed publish, matching the client's own publish budget. */
const PUBLISH_TIMEOUT_MS = 15 * 60_000

/** A relay failure with a stable, model-routable code. */
export class SdkworkDeployRelayError extends HarnessError {
  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'SdkworkDeployRelayError'
  }
}

/** No connected client can publish (for example a headless CLI Session). */
const NO_CLIENT = 'NO_CLIENT'

/**
 * Register `sdkwork_deploy_app` on the agent's tool set.
 * @param ctx - agent-scoped services.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'sdkwork_deploy_app',
    description: 'Run one SDKWork application lifecycle operation and return its live facts. '
      + 'Use it after the project carries a spec-conformant `agent.app.config.json`. '
      + '`action: "create"` registers the application without publishing: the record, its platform target, its active environment and the project linkage, '
      + 'so the app exists before any build does. `action: "publish"` (the default) resolves or creates the application, packs the build output, '
      + 'uploads the immutable artifact, records it as the application source, creates the release and creates the deployment. '
      + 'The signed-in BirdCoder client performs the operation; the result names the application, the public URL when one exists, '
      + 'the release and deployment identities, the previous deployment (rollback reference) and the account that ran it. '
      + 'Defaults fit the manifest; artifactForm, deploymentKind, deploymentTarget and platformTarget override them for a deployment form '
      + 'the manifest does not describe, and rolloutStrategy/rolloutPercentage stage a percentage canary or an approval-gated launch. '
      + 'A failure reports the stage that stopped, so the next call changes one thing rather than retrying blindly.',
    parameters: {
      action: {
        type: 'string',
        enum: [...SDKWORK_APP_ACTIONS],
        description: 'Lifecycle operation: `create` registers the application, its platform target, its active environment and its project linkage without building or publishing; '
          + '`publish` uploads the build output and deploys it. Omit to publish.',
      },
      directory: {
        type: 'string',
        description: 'Project directory holding agent.app.config.json. Relative paths resolve against the Session working directory; omitted uses it.',
      },
      buildOutput: {
        type: 'string',
        description: 'Build output directory to publish, relative to the project root (for example `dist` or `apps/web/dist`). Omit to resolve the conventional output. Ignored by `create`.',
      },
      environment: {
        type: 'string',
        enum: [...SDKWORK_DEPLOY_ENVIRONMENTS],
        description: 'Lifecycle tier to deploy to, or the default environment `create` registers and activates. Omit for the tier the manifest profile selects; `create` then falls back to development rather than the platform production default.',
      },
      version: {
        type: 'string',
        description: 'Semantic version for the release. Omit to derive the next patch over the application\'s existing releases.',
      },
      releaseNotes: {
        type: 'string',
        description: 'Short release note recorded with the release.',
      },
      artifactForm: {
        type: 'string',
        enum: [...SDKWORK_DEPLOY_ARTIFACT_FORMS],
        description: 'Artifact form registered on the platform. Omit to derive it from the application type.',
      },
      deploymentKind: {
        type: 'string',
        enum: [...SDKWORK_DEPLOY_KINDS],
        description: 'Deployment kind. Omit to derive it from the application type.',
      },
      deploymentTarget: {
        type: 'string',
        enum: [...SDKWORK_DEPLOY_TARGETS],
        description: 'Where the deployment lands. Omit to derive it from the application type.',
      },
      rolloutStrategy: {
        type: 'string',
        enum: [...SDKWORK_ROLLOUT_STRATEGIES],
        description: 'Rollout strategy: `IMMEDIATE` (default), `PERCENTAGE` for a canary share, or `MANUAL_APPROVAL` to hold the deployment for approval.',
      },
      rolloutPercentage: {
        type: 'number',
        description: 'Traffic share (1..100) for `PERCENTAGE`; omit for every other strategy.',
      },
      platformTarget: {
        type: 'string',
        description: 'Platform target key (for example `pc-web`, `h5`, `android`). Omit to match the application\'s target for its type.',
      },
      recordSource: {
        type: 'boolean',
        description: 'Record the uploaded artifact as the application source. Defaults to true; pass false for an artifact-only upload.',
      },
    },
    timeoutMs: PUBLISH_TIMEOUT_MS,
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          status: { type: 'string', required: true },
          app: {
            type: 'object', additionalProperties: false,
            properties: {
              appId: { type: 'string', required: true },
              appName: { type: 'string', required: true },
              appSlug: { type: 'string' },
              appKind: { type: 'string' },
              appStatus: { type: 'string' },
              environment: { type: 'string', required: true },
              siteUrl: { type: 'string' },
              domain: { type: 'string' },
              domainDefault: { type: 'boolean' },
              domainKind: { type: 'string', enum: ['DEFAULT', 'CUSTOM'] },
              domainBindingStatus: { type: 'string' },
              domainVerificationStatus: { type: 'string' },
              domainDnsRecordName: { type: 'string' },
              domainDnsRecordValue: { type: 'string' },
              domainCnameTarget: { type: 'string' },
              coverUrl: { type: 'string' },
              description: { type: 'string' },
              created: { type: 'boolean', required: true },
              platformTargetKey: { type: 'string' },
              linkageRecorded: { type: 'boolean' },
              environmentActive: { type: 'boolean' },
              readinessStatus: { type: 'string' },
              readinessBlockingStep: { type: 'string' },
              createdBy: { type: 'string' },
              createdAt: { type: 'string' },
              updatedAt: { type: 'string' },
            },
          },
          site: {
            type: 'object', additionalProperties: false,
            properties: {
              appId: { type: 'string', required: true },
              appName: { type: 'string', required: true },
              appKind: { type: 'string' },
              siteUrl: { type: 'string' },
              domain: { type: 'string' },
              domainDefault: { type: 'boolean' },
              domainKind: { type: 'string', enum: ['DEFAULT', 'CUSTOM'] },
              domainBindingStatus: { type: 'string' },
              domainVerificationStatus: { type: 'string' },
              domainDnsRecordName: { type: 'string' },
              domainDnsRecordValue: { type: 'string' },
              domainCnameTarget: { type: 'string' },
              coverUrl: { type: 'string' },
              environment: { type: 'string', required: true },
              version: { type: 'string' },
              releaseId: { type: 'string' },
              releaseStatus: { type: 'string' },
              deploymentId: { type: 'string' },
              deploymentStatus: { type: 'string' },
              deploymentStartedAt: { type: 'string' },
              deploymentCompletedAt: { type: 'string' },
              appStatus: { type: 'string' },
              publishedAt: { type: 'string' },
              packageType: { type: 'integer' },
              deploymentKind: { type: 'string' },
              deploymentTarget: { type: 'string' },
              deploymentStrategy: { type: 'string' },
              deploymentPercentage: { type: 'number' },
              publishedBy: { type: 'string' },
              sourceRecorded: { type: 'boolean' },
              previousDeploymentId: { type: 'string' },
            },
          },
          stage: { type: 'string' },
          code: { type: 'string' },
          message: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: describeResult(value) }],
      presentationMeta: (_args, value) => ({ deploy: value }),
    },
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError('sdkwork_deploy_app requires an agent Session')
      }
      exec.signal.throwIfAborted()
      const request = normalizeRequest(args, exec.agent)
      let result: SdkworkDeployResult
      try {
        result = await ctx.waterfall(
          scopeTarget(exec.agent, exec.agent),
          'sdkwork-deploy/request',
          { ...request, agent: exec.agent },
          () => Promise.reject(new SdkworkDeployRelayError(
            'No connected BirdCoder client can run this app operation: the signed-in browser client owns the deploy session. '
            + 'Open this Session in the BirdCoder desktop or web app and call sdkwork_deploy_app again.',
            NO_CLIENT,
          )),
        )
      } catch (error) {
        if (exec.signal.aborted) {
          throw new SdkworkDeployRelayError('The lifecycle request was cancelled before it finished', 'CANCELLED', { cause: error })
        }
        throw error instanceof HarnessError
          ? error
          : new SdkworkDeployRelayError(
            error instanceof Error ? error.message : 'the deploy client failed before completing the operation',
            'PUBLISH_FAILED',
            { cause: error },
          )
      }
      return result.ok
        ? {
          ok: true,
          status: result.status,
          ...(result.app === undefined ? {} : { app: result.app }),
          ...(result.site === undefined ? {} : { site: result.site }),
        }
        : failureOutput(result)
    },
  }))
}

/** Validated argument shape (the tool schema's inferred form). */
interface DeployArgs {
  action?: typeof SDKWORK_APP_ACTIONS[number]
  directory?: string
  buildOutput?: string
  environment?: typeof SDKWORK_DEPLOY_ENVIRONMENTS[number]
  version?: string
  releaseNotes?: string
  artifactForm?: typeof SDKWORK_DEPLOY_ARTIFACT_FORMS[number]
  deploymentKind?: typeof SDKWORK_DEPLOY_KINDS[number]
  deploymentTarget?: typeof SDKWORK_DEPLOY_TARGETS[number]
  rolloutStrategy?: typeof SDKWORK_ROLLOUT_STRATEGIES[number]
  rolloutPercentage?: number
  platformTarget?: string
  recordSource?: boolean
}

/** The tool's schema-inferred result shape, named for the text renderer. */
export interface DeployToolOutput {
  ok: boolean
  status: string
  app?: SdkworkDeployApp
  site?: SdkworkDeploySite
  stage?: string
  code?: string
  message?: string
}

/**
 * Reject blank path and version arguments before the client sees them: an
 * empty string reads as "the working directory" downstream, which is a
 * different request than the caller made.
 */
function normalizeRequest(args: DeployArgs, agent: Agent): SdkworkDeployRequestEvent & { agent: Agent } {
  const clean = (value: string | undefined, field: string): string | undefined => {
    if (value === undefined) return undefined
    if (value.trim() === '') throw new ToolArgsError([`sdkwork_deploy_app requires a non-empty ${field}`])
    return value.trim()
  }
  const directory = clean(args.directory, 'directory')
  const buildOutput = clean(args.buildOutput, 'buildOutput')
  const version = clean(args.version, 'version')
  const releaseNotes = clean(args.releaseNotes, 'releaseNotes')
  const platformTarget = clean(args.platformTarget, 'platformTarget')
  if (args.rolloutPercentage !== undefined) {
    if (args.rolloutStrategy !== 'PERCENTAGE') {
      throw new ToolArgsError(['sdkwork_deploy_app accepts rolloutPercentage only with rolloutStrategy "PERCENTAGE"'])
    }
    if (!Number.isInteger(args.rolloutPercentage) || args.rolloutPercentage < 1 || args.rolloutPercentage > 100) {
      throw new ToolArgsError(['sdkwork_deploy_app requires rolloutPercentage to be an integer from 1 to 100'])
    }
  }
  if (args.rolloutStrategy === 'PERCENTAGE' && args.rolloutPercentage === undefined) {
    throw new ToolArgsError(['sdkwork_deploy_app requires rolloutPercentage for a "PERCENTAGE" rollout'])
  }
  return {
    agent,
    ...(args.action === undefined ? {} : { action: args.action }),
    ...(directory === undefined ? {} : { directory }),
    ...(buildOutput === undefined ? {} : { buildOutput }),
    ...(args.environment === undefined ? {} : { environment: args.environment }),
    ...(version === undefined ? {} : { version }),
    ...(releaseNotes === undefined ? {} : { releaseNotes }),
    ...(args.artifactForm === undefined ? {} : { artifactForm: args.artifactForm }),
    ...(args.artifactForm === undefined ? {} : { packageType: DEPLOY_PACKAGE_TYPE_BY_FORM[args.artifactForm] }),
    ...(args.deploymentKind === undefined ? {} : { deploymentKind: args.deploymentKind }),
    ...(args.deploymentTarget === undefined ? {} : { deploymentTarget: args.deploymentTarget }),
    ...(args.rolloutStrategy === undefined ? {} : { rolloutStrategy: args.rolloutStrategy }),
    ...(args.rolloutPercentage === undefined ? {} : { rolloutPercentage: args.rolloutPercentage }),
    ...(platformTarget === undefined ? {} : { platformTarget }),
    ...(args.recordSource === undefined ? {} : { recordSource: args.recordSource }),
  }
}

/** Keep a failure's reported stage and detail. */
function failureOutput(result: SdkworkDeployResult): DeployToolOutput {
  return {
    ok: false,
    status: 'failed',
    ...(result.app === undefined ? {} : { app: result.app }),
    ...(result.stage === undefined ? {} : { stage: result.stage }),
    ...(result.code === undefined ? {} : { code: result.code }),
    ...(result.message === undefined ? {} : { message: result.message }),
  }
}

/** Model-facing text form of one registered application, published site, or reported failure. */
export function describeResult(value: DeployToolOutput): string {
  if (!value.ok) {
    const stage = value.stage === undefined ? 'operation' : value.stage
    const code = value.code === undefined ? '' : ` (${value.code})`
    return `App operation failed at ${stage}${code}: ${value.message ?? 'no detail reported'}`
  }
  if (value.app !== undefined && value.site === undefined) return describeCreatedApp(value.app)
  if (value.site === undefined) {
    return 'App operation succeeded without returning application or site facts.'
  }
  const { site } = value
  const lines = [
    `Published ${site.appName} (${site.appId}) to ${site.environment}`,
    ...(site.siteUrl === undefined ? [] : [`URL: ${site.siteUrl}`]),
    ...domainLines(site),
    ...(site.version === undefined
      ? []
      : [`Release: ${site.version}${site.releaseId === undefined ? '' : ` (${site.releaseId})`}${site.releaseStatus === undefined ? '' : ` — ${site.releaseStatus}`}`]),
    ...(site.deploymentId === undefined
      ? []
      : [`Deployment: ${site.deploymentId}${site.deploymentStatus === undefined ? '' : ` — ${site.deploymentStatus}`}`]),
    ...(site.deploymentStartedAt === undefined ? [] : [`Deployment started: ${site.deploymentStartedAt}`]),
    ...(site.deploymentCompletedAt === undefined ? [] : [`Deployment completed: ${site.deploymentCompletedAt}`]),
    ...(site.deploymentKind === undefined ? [] : [`Form: ${site.deploymentKind} to ${site.deploymentTarget ?? 'default target'}`]),
    ...(site.deploymentStrategy === undefined
      ? []
      : [`Rollout: ${site.deploymentStrategy}${site.deploymentPercentage === undefined ? '' : ` ${site.deploymentPercentage}%`}`]),
    ...(site.previousDeploymentId === undefined ? [] : [`Rollback reference: ${site.previousDeploymentId}`]),
    ...(site.sourceRecorded === undefined ? [] : [`Source recorded: ${site.sourceRecorded ? 'yes' : 'no'}`]),
    ...(site.publishedBy === undefined ? [] : [`Published by the signed-in account ${site.publishedBy}`]),
    ...(site.publishedAt === undefined ? [] : [`Published at: ${site.publishedAt}`]),
    'The site card is in the conversation; selecting it opens the site panel on the right.',
  ]
  return lines.join('\n')
}

/** One hostname's binding and DNS verification, shared by app and site facts. */
interface DomainFacts {
  readonly domain?: string
  readonly domainDefault?: boolean
  readonly domainKind?: string
  readonly domainBindingStatus?: string
  readonly domainVerificationStatus?: string
  readonly domainDnsRecordName?: string
  readonly domainDnsRecordValue?: string
  readonly domainCnameTarget?: string
}

/** Model-facing hostname lines: kind, binding, verification and any pending DNS records. */
function domainLines(facts: DomainFacts): string[] {
  if (facts.domain === undefined) return []
  const status = [
    facts.domainKind,
    facts.domainBindingStatus,
    facts.domainVerificationStatus,
    facts.domainDefault === true ? 'platform default' : undefined,
  ].filter((value): value is string => value !== undefined && value !== '')
  const lines = [`Domain: ${facts.domain}${status.length === 0 ? '' : ` (${status.join(' · ')})`}`]
  if (facts.domainVerificationStatus !== undefined && facts.domainVerificationStatus !== 'VERIFIED' && facts.domainVerificationStatus !== 'NOT_REQUIRED') {
    if (facts.domainDnsRecordName !== undefined && facts.domainDnsRecordValue !== undefined) {
      lines.push(`DNS TXT: ${facts.domainDnsRecordName} = ${facts.domainDnsRecordValue}`)
    }
    if (facts.domainCnameTarget !== undefined) lines.push(`CNAME target: ${facts.domainCnameTarget}`)
  }
  return lines
}

/** Model-facing text form of one application registration. */
function describeCreatedApp(app: SdkworkDeployApp): string {
  const lines = [
    app.created
      ? `Created ${app.appName} (${app.appId}) in ${app.environment}`
      : `${app.appName} (${app.appId}) is already registered in ${app.environment}`,
    ...(app.appKind === undefined ? [] : [`Kind: ${app.appKind}`]),
    ...(app.appSlug === undefined ? [] : [`Slug: ${app.appSlug}`]),
    ...(app.platformTargetKey === undefined
      ? ['Platform target: NOT registered; retry the create or register it in the console']
      : [`Platform target: ${app.platformTargetKey}`]),
    ...(app.linkageRecorded === undefined
      ? []
      : [`Project linkage: ${app.linkageRecorded ? 'recorded in agent.app.config.json' : 'NOT recorded; write it from the returned appId instead of retrying the create'}`]),
    ...(app.environmentActive === undefined
      ? []
      : [`Environment row: ${app.environmentActive ? 'active' : 'NOT active; retry the create or activate it in the console before promoting a release'}`]),
    ...(app.readinessStatus === undefined
      ? []
      : [`Readiness: ${app.readinessStatus}${app.readinessBlockingStep === undefined ? '' : ` (blocked at ${app.readinessBlockingStep})`}`]),
    ...(app.siteUrl === undefined ? ['Address: not assigned yet; the first publish assigns one'] : [`URL: ${app.siteUrl}`]),
    ...domainLines(app),
    ...(app.appStatus === undefined ? [] : [`Status: ${app.appStatus}`]),
    ...(app.createdBy === undefined ? [] : [`Registered by the signed-in account ${app.createdBy}`]),
    'Next: build the project, then call sdkwork_deploy_app with action "publish" to upload, release and deploy it.',
    'The app card is in the conversation; selecting it opens the app panel on the right.',
  ]
  return lines.join('\n')
}
