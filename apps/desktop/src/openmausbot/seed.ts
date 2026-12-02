/**
 * BirdCoder as one of the embedded application's providers, in both of the ways
 * this product can be reached.
 *
 * BirdCoder's relay is an OpenAI-compatible service at
 * `https://api.birdcoder.com/v1` that accepts either an API key issued by the
 * relay or the signed-in IAM `authToken` as its bearer credential
 * (`packages/llm/llm-pi-ai/src/relay.ts`, `packages/credentials/birdcoder-account`).
 * The application takes a provider from its own configuration: an instance with
 * the `openai-compat` driver, a `url`, and the name of the environment variable
 * holding its key (`server/drivers/openai-compat.ts`). So both modes are written
 * as instances — one keyed by the relay API key, one by the login token — with
 * BirdCoder's own name and icon, ahead of everything else in the list.
 *
 * The agent engine is a third instance: the application also runs any ACP CLI,
 * which is how this product's own agent joins the same list.
 *
 * Entries are written once. An instance the person has since edited is left
 * alone, except an agent instance this module itself wrote in an earlier form.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BIRDCODER_MODEL_IDS } from './birdcoder-models.ts'
import { BIRDCODER_PROVIDER_ICON } from './birdcoder-icon.ts'

export { BIRDCODER_PROVIDER_ICON } from './birdcoder-icon.ts'
export { BIRDCODER_MODEL_IDS } from './birdcoder-models.ts'

/** Instance id of the relay API-key provider. */
export const BIRDCODER_API_INSTANCE_ID = 'birdcoder'

/** Instance id of the login-token provider. */
export const BIRDCODER_LOGIN_INSTANCE_ID = 'birdcoder-login'

/** Instance id of the agent (ACP) provider. */
export const BIRDCODER_AGENT_INSTANCE_ID = 'birdcoder-agent'

/** How long model discovery may take before the shipped catalog answers instead. */
const MODEL_DISCOVERY_TIMEOUT_MS = 4000

/** The relay's OpenAI-compatible endpoint. */
export const BIRDCODER_RELAY_URL = 'https://api.birdcoder.com/v1'

/**
 * The model a new bot starts on.
 *
 * DeepSeek Flash is this product's own default selection (`web-app` patch), so
 * the embedded application opens on the same model rather than on whichever
 * provider it happens to find first.
 */
export const BIRDCODER_DEFAULT_MODEL = 'deepseek/deepseek-flash'

/** Environment variable holding a relay API key. */
export const BIRDCODER_API_KEY_ENV = 'BIRDCODER_API_KEY'

/** Environment variable holding the signed-in session token. */
export const BIRDCODER_TOKEN_ENV = 'BIRDCODER_AUTH_TOKEN'

/** Environment variable naming the ACP command the agent instance runs. */
export const BIRDCODER_CLI_ENV = 'DSH_DESKTOP_OPENMAUSBOT_ACP_CLI'

/**
 * The command the application runs for BirdCoder when nothing overrides it.
 *
 * `dsh --profile acp` starts this product's own ACP server over stdio (see
 * `packages/acp/acp/README.md`); a deployment that ships a different launcher
 * names it with {@link BIRDCODER_CLI_ENV}.
 */
export const BIRDCODER_DEFAULT_CLI = 'dsh --profile acp'

/** The application's own default home; the desktop shell mirrors the session there. */
const BIRDCODER_HOME = '.birdcoder'

/** Every instance this module writes, in the order they lead the application's list. */
export async function birdCoderInstances(options: {
  readonly environment: NodeJS.ProcessEnv
  readonly home?: string
  readonly fetch?: typeof fetch
}): Promise<Record<string, unknown>> {
  const token = resolveLoginToken(options.environment, options.home)
  const cli = (options.environment[BIRDCODER_CLI_ENV] ?? '').trim() || BIRDCODER_DEFAULT_CLI
  const models = await resolveBirdCoderModels(options)
  const api: Record<string, unknown> = {
    driver: 'openai-compat',
    displayName: 'BirdCoder',
    icon: { kind: 'custom', dataUrl: BIRDCODER_PROVIDER_ICON },
    access: 'api',
    config: {
      url: BIRDCODER_RELAY_URL,
      apiKeyEnv: BIRDCODER_API_KEY_ENV,
      // The relay answers `/v1/models` with an empty list for a valid session, so
      // the list this product ships stands in when discovery returns nothing.
      managedModels: [...models],
    },
  }
  const login: Record<string, unknown> = {
    driver: 'openai-compat',
    displayName: 'BirdCoder（登录）',
    icon: { kind: 'custom', dataUrl: BIRDCODER_PROVIDER_ICON },
    access: 'api',
    config: {
      url: BIRDCODER_RELAY_URL,
      apiKeyEnv: BIRDCODER_TOKEN_ENV,
      managedModels: [...models],
    },
    // The token travels as the instance's own environment, so the application
    // reads it as this provider's key without the person pasting it.
    ...(token === undefined ? {} : { environment: { [BIRDCODER_TOKEN_ENV]: token } }),
  }
  const agent: Record<string, unknown> = {
    driver: 'customAcp',
    displayName: 'BirdCoder（Agent）',
    icon: { kind: 'custom', dataUrl: BIRDCODER_PROVIDER_ICON },
    access: 'custom',
    config: { cli },
  }
  return {
    [BIRDCODER_API_INSTANCE_ID]: api,
    [BIRDCODER_LOGIN_INSTANCE_ID]: login,
    [BIRDCODER_AGENT_INSTANCE_ID]: agent,
  }
}

/**
 * The models the provider offers: the relay's own answer first, else the catalog.
 *
 * `sdkwork-models` is the catalog this product ships as
 * `relay-models.generated.ts`; the relay currently answers `/v1/models` with an
 * empty list, so the catalog is what keeps the picker useful.
 * @param options - launch environment, home directory, and an injectable fetch.
 * @returns the model ids the provider should list, in picker order.
 */
export async function resolveBirdCoderModels(options: {
  readonly environment: NodeJS.ProcessEnv
  readonly home?: string
  readonly fetch?: typeof fetch
}): Promise<readonly string[]> {
  const credential = (options.environment[BIRDCODER_API_KEY_ENV] ?? '').trim()
    || resolveLoginToken(options.environment, options.home)
  if (credential === undefined || credential === '') return BIRDCODER_MODEL_IDS
  const send = options.fetch ?? fetch
  try {
    const response = await send(`${BIRDCODER_RELAY_URL}/models`, {
      headers: { authorization: `Bearer ${credential}` },
      signal: AbortSignal.timeout(MODEL_DISCOVERY_TIMEOUT_MS),
    })
    if (!response.ok) return BIRDCODER_MODEL_IDS
    const body: unknown = await response.json()
    const data = (body as { data?: unknown }).data
    if (!Array.isArray(data)) return BIRDCODER_MODEL_IDS
    const ids = data
      .map(entry => (entry !== null && typeof entry === 'object' ? (entry as { id?: unknown }).id : undefined))
      .filter((id): id is string => typeof id === 'string' && id !== '')
    return ids.length > 0 ? ids : BIRDCODER_MODEL_IDS
  } catch {
    // Unreachable or slow: the shipped catalog is the answer, not an error.
    return BIRDCODER_MODEL_IDS
  }
}

/**
 * The signed-in session token, from the shell's plaintext projection.
 *
 * The desktop shell mirrors the IAM session to `<home>/iam/relay-session.json`
 * beside its encrypted copy (`packages/credentials/birdcoder-account`), which is
 * the only readable form outside the credential plane.
 * @param environment - launch environment; an explicit token wins.
 * @param home - the person's home directory; defaults to the OS home.
 * @returns the token, or `undefined` when no session is mirrored.
 */
export function resolveLoginToken(environment: NodeJS.ProcessEnv, home?: string): string | undefined {
  const explicit = (environment[BIRDCODER_TOKEN_ENV] ?? '').trim()
  if (explicit !== '') return explicit
  const roots = [
    (environment.DSH_HOME ?? '').trim(),
    join(home ?? homedir(), BIRDCODER_HOME),
    join(home ?? homedir(), '.dsh'),
  ]
  for (const root of roots) {
    if (root === '') continue
    const file = join(root, 'iam', 'relay-session.json')
    if (!existsSync(file)) continue
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed === null || typeof parsed !== 'object') continue
      const token = (parsed as { authToken?: unknown }).authToken
      if (typeof token === 'string' && token.trim() !== '') return token.trim()
    } catch {
      // An unreadable mirror is treated as no session; the person can still
      // paste the token into the provider the application shows.
    }
  }
  return undefined
}

/** The `config` object an instance carries, or an empty one. */
function ownConfig(instance: Record<string, unknown>): Record<string, unknown> {
  const config = instance.config
  return config !== null && typeof config === 'object' && !Array.isArray(config)
    ? config as Record<string, unknown>
    : {}
}

/** A parsed configuration file, or `undefined` when it is absent. */
function readConfig(file: string): Record<string, unknown> | undefined {
  if (!existsSync(file)) return undefined
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('openmausbot: the data directory holds a configuration that is not an object')
  }
  return parsed as Record<string, unknown>
}

/**
 * Write BirdCoder's providers into the application's list.
 *
 * Runs before the server starts, because the application reads its instances at
 * boot. An instance already present is kept, unless it is the agent entry an
 * earlier version of this module wrote as `birdcoder`.
 * @param options - data directory, launch environment, home directory, and the report channel.
 * @returns whether this call changed the configuration.
 */
export async function seedBirdCoderProvider(options: {
  readonly dataDirectory: string
  readonly environment: NodeJS.ProcessEnv
  readonly home?: string
  readonly report: (message: string) => void
  readonly fetch?: typeof fetch
}): Promise<boolean> {
  const file = join(options.dataDirectory, 'config.json')
  let config: Record<string, unknown>
  try {
    config = readConfig(file) ?? {}
  } catch (error) {
    // A configuration this module cannot parse is the application's to repair;
    // leaving it untouched keeps the surface working with its own settings.
    options.report(`openmausbot: left config.json alone (${error instanceof Error ? error.message : String(error)})`)
    return false
  }
  const existing = config.instances
  // The agent provider this module first wrote under the API provider's id.
  const instances: Record<string, unknown> = {}
  if (existing !== null && typeof existing === 'object' && !Array.isArray(existing)) {
    for (const [id, instance] of Object.entries(existing as Record<string, unknown>)) {
      const legacyAgent = id === BIRDCODER_API_INSTANCE_ID
        && instance !== null
        && typeof instance === 'object'
        && (instance as { driver?: unknown }).driver === 'customAcp'
      if (!legacyAgent) instances[id] = instance
    }
  }
  const wanted = await birdCoderInstances({
    environment: options.environment,
    ...(options.home === undefined ? {} : { home: options.home }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  })
  const missing: Record<string, unknown> = {}
  let upgraded = false
  for (const [id, instance] of Object.entries(wanted)) {
    const current = instances[id]
    if (current === undefined) {
      missing[id] = instance
      continue
    }
    // Ours already, in an older shape: keep what the person set, take what this
    // version adds (a fixed model list, for one), and never drop their key.
    if (current === null || typeof current !== 'object' || Array.isArray(current)) continue
    const before = current as Record<string, unknown>
    const ours = instance as Record<string, unknown>
    const oursConfig = ownConfig(ours)
    const beforeConfig = ownConfig(before)
    // The model list is this module's data and always refreshes; everything else
    // the person may have changed — a URL, a key — stays theirs.
    const next: Record<string, unknown> = {
      ...ours,
      ...before,
      config: { ...oursConfig, ...beforeConfig, managedModels: oursConfig.managedModels },
    }
    if (JSON.stringify(next) === JSON.stringify(before)) continue
    instances[id] = next
    upgraded = true
  }
  // The provider and model a new bot starts on: this product's own default,
  // which is DeepSeek Flash on the relay. A selection the person made stays.
  const needsDefault = config.defaultModelSelection === undefined
  if (Object.keys(missing).length === 0 && !upgraded && !needsDefault) return false
  // Our providers lead the list the application renders.
  config.instances = { ...missing, ...instances }
  if (needsDefault) {
    config.defaultModelSelection = {
      instanceId: BIRDCODER_LOGIN_INSTANCE_ID,
      model: BIRDCODER_DEFAULT_MODEL,
    }
  }
  const temporary = `${file}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
  const noted = [Object.keys(missing).join(', '), upgraded ? 'updated' : ''].filter(part => part !== '').join('; ')
  options.report(`openmausbot: BirdCoder providers ${noted}`)
  return true
}
