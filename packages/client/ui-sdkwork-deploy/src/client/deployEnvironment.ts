/**
 * Application environment lifecycle shared by the conversation executor and
 * the in-app project create/publish flow.
 *
 * A created application has no `deploy_app_environment` row; factory readiness
 * keeps `ENVIRONMENT` pending without one, and promotions cannot target a tier
 * that has no row. This module owns the one implementation that declares the
 * row and activates it, plus the tier-name mapping both callers need.
 */
import type { DeployHostClients } from './deployHost.ts'

/** Lifecycle tiers the platform accepts. */
const ENVIRONMENTS = new Set(['development', 'test', 'staging', 'demo', 'production'])

/**
 * The lifecycle tier a `<mode>.<environment>` profile names.
 * @param profileId - canonical deployment profile id, when known.
 * @returns the tier, or undefined when the profile names none.
 */
export function environmentOfProfile(profileId: string | undefined): string | undefined {
  const environment = profileId?.split('.').at(-1)
  return environment !== undefined && ENVIRONMENTS.has(environment) ? environment : undefined
}

/** Display name for one lifecycle tier's environment row. */
function environmentName(environment: string): string {
  return environment.charAt(0).toUpperCase() + environment.slice(1)
}

/** The API's coarse promotion level for one lifecycle tier. */
function environmentLevel(environment: string): 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION' {
  return environment === 'production' ? 'PRODUCTION'
    : environment === 'staging' || environment === 'demo' ? 'STAGING'
      : 'DEVELOPMENT'
}

/**
 * Declare the application's target environment and make it active. Factory
 * readiness keeps `ENVIRONMENT` pending without an active row, and promotions
 * cannot target one; a create that stops before this leaves the lifecycle
 * incomplete. Best-effort: a failure is reported through the returned boolean
 * and retried by the next create or publish, never by duplicating the
 * application.
 * @param clients - the signed-in deploy/drive clients.
 * @param appId - application uuid.
 * @param environment - lifecycle tier key.
 * @returns true when the tier's row reads back ACTIVE.
 */
export async function ensureAppEnvironment(
  clients: DeployHostClients,
  appId: string,
  environment: string,
): Promise<boolean> {
  try {
    const listing = await clients.deployClient.appEnvironment.list(appId, { page: 1, pageSize: 50 })
    const existing = listing.items.find(row => row.envKey === environment)
    if (existing === undefined) {
      const created = await clients.deployClient.appEnvironment.create(appId, {
        envKey: environment,
        envName: environmentName(environment),
        envLevel: environmentLevel(environment),
        approvalRequired: environment === 'production',
      }, { idempotencyKey: `env:${appId}:${environment}` })
      if (created.envStatus === 'ACTIVE') return true
      const activated = await clients.deployClient.appEnvironment.update(appId, created.id, { envStatus: 'ACTIVE' }, {
        idempotencyKey: `env-active:${appId}:${environment}`,
      })
      return activated.envStatus === 'ACTIVE'
    }
    if (existing.envStatus === 'ACTIVE') return true
    const activated = await clients.deployClient.appEnvironment.update(appId, existing.id, { envStatus: 'ACTIVE' }, {
      idempotencyKey: `env-active:${appId}:${existing.id}`,
    })
    return activated.envStatus === 'ACTIVE'
  } catch {
    return false
  }
}
