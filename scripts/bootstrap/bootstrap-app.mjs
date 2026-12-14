#!/usr/bin/env node
/**
 * `admin:bootstrap:app` — IAM application bootstrap for this product root:
 * provision the installation from the deploy application it serves,
 * enable it, and issue the access credential, reusing
 * `@sdkwork/iam-application-bootstrap` (provision → enable →
 * access-credential orchestration per IAM_APPLICATION_BOOTSTRAP_SPEC.md).
 * The issued credential is projected into the user-private bundle
 * `~/.sdkwork/<application-code>/credentials/<profile-id>.json`
 * (IAM_APPLICATION_BOOTSTRAP_SPEC.md section 5.4.1). No repository env file
 * carries a token: ENVIRONMENT_SPEC.md section 5.1.7 retires every composed
 * `.env.*` overlay, so the startup token ensure step
 * (dsh-sdkwork-env-bootstrap) reuses this bundle instead of registering or
 * signing a new token on every start.
 *
 * IAM application-bootstrap auth profiles live under `~/.sdkwork/iam-bootstrap/`
 * — for example `development.json` or the shared `default.json` — with legacy
 * fallback under `~/.sdkwork/users/`. Any principal with bootstrap permissions
 * may be stored there (development often uses the platform super-admin account).
 * Environment overrides: `SDKWORK_IAM_BOOTSTRAP_OPERATOR_USERNAME`,
 * `SDKWORK_IAM_BOOTSTRAP_OPERATOR_PASSWORD`, `SDKWORK_BACKEND_BASE_URL`.
 *
 * The deploy application anchor defaults to the manifest
 * (`backend.deployApplicationId`, else `backend.appId`). A deployment whose own
 * application id differs — the identity its access tokens must carry — passes
 * `--deploy-application-id <id>` or exports `SDKWORK_DEPLOY_APPLICATION_ID`.
 * Whatever the remote bootstrap returns as `deployApplicationId` is recorded
 * into this checkout's env layers afterwards ({@link ./record-deploy-anchor}),
 * so a later `pnpm build` or `pnpm desktop:prod` needs no repeated export.
 * @module scripts/bootstrap/bootstrap-app
 */

import { readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import {
  applySdkworkLaunchEnv,
  bootstrapCredentialBundlePath,
  readTokenTimestamps,
  resolveSdkworkBootstrapProfile,
  resolveSdkworkLaunchProfile,
  writeCredentialBundle,
} from '../../packages/boot/sdkwork-env-bootstrap/src/index.ts'
import { recordDeployAnchor } from './record-deploy-anchor.ts'
import {
  bootstrapApplicationFromManifest,
  createFetchIamApplicationBootstrapClient,
  hashManifestContent,
  loadBootstrapAuthProfileFromHome,
  resolveBootstrapAuth,
  resolveBootstrapEnvironmentFromEnv,
  resolveBootstrapAuthProfileCandidates,
  resolveBootstrapAuthProfileDir,
  resolveBootstrapAuthProfilePaths,
} from '@sdkwork/iam-application-bootstrap'

const NAME = 'admin:bootstrap:app'

const SDKWORK_GATEWAY_URL_KEYS = [
  'SDKWORK_BIRDCODER_PLATFORM_API_GATEWAY_HTTP_URL',
  'SDKWORK_BIRDCODER_APP_API_BASE_URL',
  'SDKWORK_BIRDCODER_APPLICATION_PUBLIC_HTTP_URL',
]

/** CLI overrides read from `--key value` pairs (and `--key=value`). */
function parseFlags(argv) {
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg?.startsWith('--')) continue
    const [name, inlineValue] = arg.slice(2).split('=')
    const value = inlineValue ?? argv[index + 1]
    if (name !== undefined && value !== undefined) {
      flags[name] = value
      if (inlineValue === undefined) index += 1
    }
  }
  return flags
}

async function main() {
  const flags = parseFlags(process.argv.slice(2))
  const { cwd: repoRoot } = applySdkworkLaunchEnv({
    cwd: process.cwd(),
    profile: resolveSdkworkLaunchProfile(process.cwd()),
    env: process.env,
  })
  const manifestPath = resolve(repoRoot, flags.config ?? 'agent.app.config.json')
  const credentialsOut = flags['credentials-out'] === undefined
    ? undefined
    : resolve(repoRoot, flags['credentials-out'])

  let raw
  try {
    raw = readFileSync(manifestPath, 'utf8')
  } catch (error) {
    throw new Error(`${NAME}: failed to read manifest ${manifestPath}: ${String(error)}`)
  }
  let manifest
  try {
    manifest = JSON.parse(raw)
  } catch (error) {
    throw new Error(`${NAME}: ${manifestPath} is not valid JSON: ${String(error)}`)
  }

  const environment = resolveBootstrapEnvironmentFromEnv(process.env, {
    backendApiBaseUrl: flags['backend-base-url'] ?? resolveBackendApiBaseUrlFromEnv(process.env),
    environment: flags.environment ?? mapLifecycleFlag(flags.profile),
    instanceKey: flags['instance-key'],
    organizationId: flags['organization-id'],
    primaryDomain: flags.domain ?? resolveBootstrapPrimaryDomainFromEnv(process.env),
    tenantId: flags['tenant-id'],
  })
  const envRecord = process.env
  const bootstrapAuthProfile = await loadBootstrapAuthProfileFromHome({
    env: envRecord,
    profileName: flags['bootstrap-profile'] ?? flags['operator-profile'] ?? flags['super-admin-profile'],
    lifecycleEnvironment: mapLifecycleForProfile(envRecord, flags.profile),
    profileId: envRecord.SDKWORK_PROFILE_ID ?? envRecord.SDKWORK_BIRDCODER_PROFILE_ID,
  })
  const auth = resolveBootstrapAuth({ env: envRecord, profile: bootstrapAuthProfile?.profile ?? null })
  if (!hasBootstrapAuthCredentials(auth)) {
    const candidates = resolveBootstrapAuthProfileCandidates({
      env: envRecord,
      profileName: flags['bootstrap-profile'] ?? flags['operator-profile'] ?? flags['super-admin-profile'],
      lifecycleEnvironment: mapLifecycleForProfile(envRecord, flags.profile),
      profileId: envRecord.SDKWORK_PROFILE_ID ?? envRecord.SDKWORK_BIRDCODER_PROFILE_ID,
    })
    const profileDir = resolveBootstrapAuthProfileDir(envRecord)
    const expectedPaths = resolveBootstrapAuthProfilePaths({
      env: envRecord,
      profileName: flags['bootstrap-profile'] ?? flags['operator-profile'] ?? flags['super-admin-profile'],
      lifecycleEnvironment: mapLifecycleForProfile(envRecord, flags.profile),
      profileId: envRecord.SDKWORK_PROFILE_ID ?? envRecord.SDKWORK_BIRDCODER_PROFILE_ID,
    })
    throw new Error(
      `${NAME}: no IAM bootstrap auth credentials — write ${expectedPaths[0] ?? `${profileDir}/${candidates[0] ?? 'development'}.json`} `
      + `(candidates: ${candidates.join(', ')}) or export SDKWORK_IAM_BOOTSTRAP_OPERATOR_USERNAME/SDKWORK_IAM_BOOTSTRAP_OPERATOR_PASSWORD`,
    )
  }

  const client = createFetchIamApplicationBootstrapClient({
    baseUrl: environment.backendApiBaseUrl,
  })
  // The deployment's own application id wins over the manifest fallback: the
  // access token's `app_id` claim is this anchor, not the IAM runtime id.
  const deployApplicationId = (flags['deploy-application-id']
    ?? process.env.SDKWORK_DEPLOY_APPLICATION_ID
    ?? '').trim()
  const result = await bootstrapApplicationFromManifest({
    manifest,
    manifestHash: hashManifestContent(raw),
    environment,
    auth,
    client,
    ...(deployApplicationId === '' ? {} : { provision: { deployApplicationId } }),
    profile: bootstrapAuthProfile?.profile ?? null,
  })

  const token = result.env.SDKWORK_ACCESS_TOKEN?.trim()
  if (token === undefined || token === '') {
    throw new Error(`${NAME}: IAM application bootstrap did not return SDKWORK_ACCESS_TOKEN`)
  }
  const resolved = resolveSdkworkBootstrapProfile(envRecord)
  const deploymentProfile = resolved?.deploymentProfile
    ?? (process.env.SDKWORK_DEPLOYMENT_PROFILE === 'cloud' ? 'cloud' : 'standalone')
  const lifecycle = resolved?.environment ?? mapLifecycleForProfile(envRecord, flags.profile)
  const profile = {
    environment: lifecycle,
    deploymentProfile,
    profileId: `${deploymentProfile}.${lifecycle}`,
  }
  const bundlePath = credentialsOut ?? bootstrapCredentialBundlePath({ cwd: repoRoot, profile })
  const timestamps = readTokenTimestamps(token)
  const appId = typeof manifest?.backend?.appId === 'string' ? manifest.backend.appId : undefined
  writeCredentialBundle(bundlePath, {
    accessToken: token,
    environment: profile.environment,
    deploymentProfile: profile.deploymentProfile,
    backend: environment.backendApiBaseUrl,
    ...appId === undefined ? {} : { appId },
    ...timestamps,
    source: 'iam-application-bootstrap',
  })
  const appKey = typeof manifest?.app?.key === 'string' ? manifest.app.key : 'app'
  // The remote bootstrap just returned the installation's deploy application id;
  // record it where this checkout's builds read it, so the Web build and the
  // desktop lanes resolve the same anchor without a per-shell export.
  const recorded = typeof result.deployApplicationId === 'string' && result.deployApplicationId.trim() !== ''
    ? recordDeployAnchor({
      repoRoot,
      appId: result.deployApplicationId,
      surfaceRoot: dirname(manifestPath),
      surfaceId: typeof manifest?.app?.key === 'string' ? manifest.app.key : undefined,
    })
    : []
  const recordedSummary = recorded.length === 0
    ? ''
    : `; recorded ${recorded.map((write) => `${relative(repoRoot, write.file).replaceAll('\\', '/')} (${write.variables.join(', ')})`).join(', ')}`
  process.stdout.write(
    `${NAME}: registered ${appKey} for ${environment.environment} at ${environment.backendApiBaseUrl}; `
    + `installation ${result.installationId}; deploy application ${result.deployApplicationId}; `
    + `wrote ${bundlePath}${recordedSummary}\n`,
  )
}

main().catch((error) => {
  process.stderr.write(`${NAME}: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})

/** Map `--profile development` style flags to IAM bootstrap environment codes. */
function mapLifecycleFlag(profile) {
  switch ((profile ?? '').trim().toLowerCase()) {
    case 'development':
    case 'dev':
      return 'dev'
    case 'production':
    case 'prod':
      return 'prod'
    case 'test':
    case 'staging':
    case 'demo':
      return profile.trim().toLowerCase()
    default:
      return undefined
  }
}

/** Resolve lifecycle name for operator-profile lookup. */
function mapLifecycleForProfile(env, profileFlag) {
  const fromFlag = (profileFlag ?? '').trim().toLowerCase()
  if (fromFlag === 'dev') return 'development'
  if (fromFlag === 'prod') return 'production'
  if (fromFlag === 'development' || fromFlag === 'test' || fromFlag === 'staging' || fromFlag === 'demo' || fromFlag === 'production') {
    return fromFlag
  }
  const fromEnv = (env.SDKWORK_ENVIRONMENT ?? env.SDKWORK_BIRDCODER_ENVIRONMENT ?? '').trim().toLowerCase()
  if (fromEnv === 'dev') return 'development'
  if (fromEnv === 'prod') return 'production'
  if (fromEnv === 'development' || fromEnv === 'test' || fromEnv === 'staging' || fromEnv === 'production') {
    return fromEnv
  }
  const profileId = (env.SDKWORK_PROFILE_ID ?? env.SDKWORK_BIRDCODER_PROFILE_ID ?? '').trim()
  const lifecycle = profileId.split('.')[1]
  if (lifecycle === 'dev') return 'development'
  if (lifecycle === 'prod') return 'production'
  if (lifecycle) return lifecycle
  return 'development'
}

function hasBootstrapAuthCredentials(auth) {
  if (auth.authToken?.trim()) return true
  const username = auth.username ?? auth.email
  return Boolean(username?.trim() && auth.password?.trim())
}

function firstDefinedEnv(env, names) {
  for (const name of names) {
    const value = env[name]?.trim()
    if (value) return value
  }
  return undefined
}

function resolveBackendApiBaseUrlFromEnv(env) {
  const configured = env.SDKWORK_BACKEND_BASE_URL?.trim()
  if (configured) return configured
  const gateway = firstDefinedEnv(env, SDKWORK_GATEWAY_URL_KEYS)
  if (gateway === undefined) return undefined
  try {
    return new URL(gateway).origin
  } catch {
    return undefined
  }
}

function resolveBootstrapPrimaryDomainFromEnv(env) {
  const configured = env.SDKWORK_APP_DOMAIN?.trim()
  if (configured) return configured
  const gateway = firstDefinedEnv(env, SDKWORK_GATEWAY_URL_KEYS)
  if (gateway !== undefined) {
    try {
      return new URL(gateway).hostname
    } catch {
      /* fall through */
    }
  }
  const backend = env.SDKWORK_BACKEND_BASE_URL?.trim()
  if (backend !== undefined) {
    try {
      return new URL(backend).hostname
    } catch {
      return undefined
    }
  }
  return undefined
}
